// The verifier end to end, in one process: a stand-in Didit, an embedder that knows people by name, a
// real SQLite file, real HTTP, and signatures checked the way the standard checks them, a verification
// proof made and checked against the key `GET /` publishes. One test runs the stand-in Didit
// (test/fake-didit.ts) itself, with the stand-in embedding.
//
//   npm test

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import { canonical, folderIdOf, parseCanonical } from '@foundationforest/hosts'
import { mainKey, profileId } from '@foundationforest/keys'
import {
  VERIFICATION_PATH,
  type VerifierSignature,
  checkFactsProof,
  checkSignature,
  checkVerificationProof,
  factsNumber,
  factsProof,
  signPerson,
  verificationProof,
  verifierKey,
} from '@foundationforest/verifiers'
import { base58, base64urlnopad } from '@scure/base'

import { giftReference, newSalt, redeemGift } from '../../host/client/client.ts'
import { Host } from '../../host/src/host.ts'

import { PAYMENT_DONE } from '../src/codes.ts'
import { DiditClient, DiditUnavailable, type Decision, numberHash } from '../src/didit.ts'
import { ID_FACTS, PHOTO, RECIPE, faceList, idList, saltsOf } from '../src/facts.ts'
import { referenceHash } from '../src/gift.ts'
import { INFO, SECRET_FILE, parseSecret, secretFrom } from '../src/secret.ts'
import type { Hold } from '../src/stripe.ts'
import { ADULT_AGE, ASK_AFTER_MS, DELETED_KEPT_MS, FACE_CLOSED_FOR_MS, FACE_KEPT_MS, HOLD_FOR_MS, HOLDS_EVERY_MS, FACE_AGE, ID_CHECK_FOR_MS, OPEN_FOR_MS, PAYMENT_KEPT_MS, PAYS_FOR_MS, SAME_FACE, SIGNED_FOR_MS, SWEEP_EVERY_MS, USER_KEPT_MS, USERS_EVERY_MS, faceUntil, keepDays, lockPayment } from '../src/server.ts'
import { AGREE, CANCEL_RIGHT, CONSENT, DELETION, FACE_CONSENT, readConfig, startVerifier, type Verifier } from '../src/service.ts'
import { fromBytes32 } from '../src/number.ts'
import { FACE_TRIES, ID_TRIES, Store, ownerOf } from '../src/store.ts'
import { type Payments, PaymentUnavailable, StripeClient } from '../src/stripe.ts'
import {
  FACE_WORKFLOW,
  FakeApplication,
  FakeFaceCheck,
  FakePayments,
  ID_WORKFLOW,
  OTHER,
  PRICE,
  SAME,
  STRONG_WORKFLOW,
  VERIFIER_NAME,
  aNumber,
  argentine,
  assertKept,
  checkoutOf,
  doc,
  faceOf,
  namedFaces,
  numberFor,
  passed,
  passedId,
  passedStrong,
  person,
  refusedWith,
  register,
  secretJson,
  selfie,
  wallet,
} from './fakes.ts'

const here = dirname(fileURLToPath(import.meta.url))
/** A circuit's setup files, committed in the new standard. */
const setupOf = (circuit: string) => ({
  wasm: join(here, `../../standard/verifiers/proof/${circuit}/setup/${circuit}.wasm`),
  zkey: join(here, `../../standard/verifiers/proof/${circuit}/setup/${circuit}.zkey`),
})
const ARTIFACTS = setupOf('verification')
/** ways.json, as the file says it. */
const WAYS_FILE = JSON.parse(readFileSync(join(here, '../ways.json'), 'utf8'))

/** What the verifier's secret derives under `text`: HKDF-SHA512, an empty salt, 32 bytes, the standard's recipe as secret.ts says, written here again. */
const derived = (secret: Uint8Array, text: string) => new Uint8Array(hkdfSync('sha512', secret, new Uint8Array(0), text, 32))
/** The verifier key the secret derives under `text`, as `GET /` names it. */
const keyFrom = (secret: Uint8Array, text: string) => verifierKey(derived(secret, text)).key

const dirs: string[] = []
after(async () => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  // snarkjs keeps its curve, and the worker threads it runs on, for the next proof; ended here, the
  // test ends by itself.
  await (globalThis as { curve_bn128?: { terminate(): Promise<void> } | null }).curve_bn128?.terminate()
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forest-verifier-'))
  dirs.push(dir)
  return dir
}

/** How an ID session is opened: its way, its country and, when sent, its document type. */
type Opening = { way?: 'photo' | 'strong'; country?: string; documentType?: string }

type Harness = {
  verifier: Verifier
  /** Didit's application, which the three checks share: its sessions and the face templates it kept. */
  application: FakeApplication
  /** The face recipe's Didit, in the application it shares with the other two. */
  faces: FakeFaceCheck
  /** The ID recipe's Didit, the photo way. */
  ids: FakeFaceCheck
  /** The strong recipe's Didit, the strong way. */
  strongs: FakeFaceCheck
  /** Stripe. */
  payments: FakePayments
  /** The payment each ID session was opened with, as the verifier answered it. */
  paidFor: Map<string, string>
  /** The ID sessions a payment opened, in order. */
  sessionsOf(payment: string): string[]
  dbPath: string
  logs: string[]
  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any }>
  /** A new face session for number `n`, whose check came to `decision`; returns its id. */
  session(decision: Decision, n: bigint): Promise<string>
  /** A payment for number `n`, as `POST /id/payment` answers it, paid at Stripe, not yet sent to the verifier's other routes. */
  paid(n: bigint): Promise<string>
  /** A payment that opened an ID session, for a number of its own, so the verifier knows it was paid, and gave no signature. */
  knownPayment(): Promise<string>
  /**
   * A new ID session for number `n`, whose check came to `decision`, opened with `payment`, which must
   * be `n`'s, or a new one; on the strong way when the decision is the strong recipe's, else the photo
   * way, for its document's country, unless `opening` says otherwise; returns its id.
   */
  idSession(decision: Decision, n: bigint, payment?: string, opening?: Opening): Promise<string>
  /** `POST /id/session`'s body for this payment, on the photo way for GBR unless `opening` says otherwise. */
  opening(payment: string, opening?: Opening): Record<string, string>
  /**
   * Forgets every number's free face tries, by hand, in the file: the tries are their own test, and
   * the judging tests run many refused face checks on one number.
   */
  forgetTries(): void
  /** Moves the verifier's clock on. */
  later(ms: number): void
  /** The verifier's clock. */
  now(): number
}

/**
 * The verifier, with `secret` in its secret's file beside the database when given; with none there,
 * it makes one. Its ID check is for sale, through a stand-in Stripe (its Price unknown while
 * `priceDown`), unless `forSale` is false: then through `payments` if given, and otherwise not. It
 * sends people back to https://app.example unless `env` says otherwise. Didit is a new application
 * unless `application` is one from before, as for a verifier started again.
 */
async function start(options: { env?: Record<string, string | undefined>; secret?: string; dbPath?: string; forSale?: boolean; payments?: Payments; priceDown?: boolean; application?: FakeApplication } = {}): Promise<Harness> {
  const dbPath = options.dbPath ?? join(tempDir(), 'verifier.sqlite')
  if (options.secret) writeFileSync(join(dirname(dbPath), SECRET_FILE), options.secret, { mode: 0o600 })
  const config = readConfig({
    VERIFIER_NAME,
    DIDIT_API_KEY: 'not-used',
    DIDIT_FACE_WORKFLOW_ID: FACE_WORKFLOW,
    DIDIT_ID_WORKFLOW_ID: ID_WORKFLOW,
    DIDIT_STRONG_WORKFLOW_ID: STRONG_WORKFLOW,
    DATABASE_PATH: dbPath,
    PORT: '0',
    APP_ORIGINS: 'https://app.example',
    ...options.env,
  })
  let clock = Date.now()
  const application = options.application ?? new FakeApplication()
  application.clock = () => clock
  const faces = new FakeFaceCheck(application)
  const ids = new FakeFaceCheck(application)
  const strongs = new FakeFaceCheck(application)
  const payments = new FakePayments(() => clock)
  payments.priceDown = options.priceDown ?? false
  const paidFor = new Map<string, string>()
  const logs: string[] = []
  const verifier = await startVerifier(config, {
    faceCheck: faces,
    idCheck: ids,
    strongCheck: strongs,
    embedder: namedFaces(),
    ...(options.forSale !== false ? { payments } : options.payments && { payments: options.payments }),
    log: (line) => logs.push(line),
    now: () => clock,
  })
  const post = async (path: string, body: unknown = {}, headers: Record<string, string> = {}) => {
    const res = await fetch(verifier.url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }
  const session = async (decision: Decision, n: bigint) => {
    const { status, body } = await post('/face/session', { number: n.toString() })
    assert.equal(status, 201, JSON.stringify(body))
    faces.set(body.sessionId, decision)
    return body.sessionId as string
  }
  const paid = async (n: bigint) => {
    const { status, body } = await post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/paid' })
    assert.equal(status, 201, JSON.stringify(body))
    payments.pay(checkoutOf(body.payment))
    return body.payment as string
  }
  const opening = (payment: string, how: Opening = {}) => ({
    payment,
    way: how.way ?? 'photo',
    country: how.country ?? 'GBR',
    ...(how.documentType !== undefined && { documentType: how.documentType }),
  })
  const idSession = async (decision: Decision, n: bigint, payment?: string, how: Opening = {}) => {
    payment ??= await paid(n)
    const way = how.way ?? (decision.workflowId === STRONG_WORKFLOW ? 'strong' : 'photo')
    const { status, body } = await post('/id/session', opening(payment, { ...how, way, country: how.country ?? decision.document?.issuing_state ?? 'GBR' }))
    assert.equal(status, 201, JSON.stringify(body))
    ;(way === 'strong' ? strongs : ids).set(body.sessionId, decision)
    paidFor.set(body.sessionId, payment)
    return body.sessionId as string
  }
  const knownPayment = async () => {
    const n = await aNumber()
    const payment = await paid(n)
    await idSession(passedId('nobody'), n, payment)
    return payment
  }
  const forgetTries = () => {
    const db = new DatabaseSync(dbPath)
    db.exec('DELETE FROM face_tries')
    db.close()
  }
  const sessionsOf = (payment: string) => [...paidFor].filter(([, p]) => p === payment).map(([id]) => id)
  return { verifier, application, faces, ids, strongs, payments, paidFor, sessionsOf, dbPath, logs, post, session, paid, knownPayment, idSession, opening, forgetTries, later: (ms) => void (clock += ms), now: () => clock }
}

const faceSignature = (h: Harness, sessionId: string, n: bigint) => h.post('/face/signature', { sessionId, number: n.toString() })
/** A face session for `n` whose check came to `decision`, asked for its signature. */
const faceCheck = async (h: Harness, decision: Decision, n: bigint) => faceSignature(h, await h.session(decision, n), n)
/** An ID check's signatures asked with `payment`, or else the one its session was opened with. */
const idSignature = (h: Harness, sessionId: string, n: bigint, payment = h.paidFor.get(sessionId)) => h.post('/id/signature', { sessionId, number: n.toString(), payment })
const about = async (h: Harness) => (await fetch(h.verifier.url + '/')).json()
/** A signature's own fields: what the verifier keeps of it, and hands back, without its list. */
const own = ({ key, name, number, facts, signature }: Record<string, unknown>) => ({ key, name, number, facts, signature })
const signatureBack = (h: Harness, n: bigint) => h.post('/signature', { number: n.toString() })
/** The keyed hash every session of a number carries, from the verifier's secret. */
const hashOf = (secret: Uint8Array, n: bigint) => numberHash(derived(secret, 'vendor-data'), n)

/** A face signature for `person`, as an app gets one. */
async function face(h: Harness, who: string, n: bigint, over: Partial<Decision> = {}) {
  return faceFrom(h, await h.session(passed(who, over), n), n)
}

/**
 * A face session's signature for `n`, which it gives. A number's sessions after its first signed one
 * are opened before it, while its free try is left: after it, the number opens none.
 */
async function faceFrom(h: Harness, sessionId: string, n: bigint) {
  const res = await faceSignature(h, sessionId, n)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return { sessionId, signature: res.body.signature }
}

/** A verification proof made from `signature` for one profile, and its check, with the key its path names, or another's. */
async function proofOf(seed: Uint8Array, signature: VerifierSignature, label: string) {
  const { path, body } = await verificationProof({ seed, signature, label, artifacts: ARTIFACTS })
  const folder = folderIdOf((await mainKey(seed, label)).publicKey)
  return { path, profileId: await profileId(seed, label), check: (key = path.slice(VERIFICATION_PATH.length + 1)) => checkVerificationProof({ path: `${VERIFICATION_PATH}/${key}`, body, folder, label }) }
}

test('GET /: the name; for each key, face, ID and strong, its verifier key and the names of its facts; the face check’s consent and deletion texts; the ID check’s sale, price and tries; the strong way’s countries; the recipe, the line the person ticks, and the right to cancel', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const res = await fetch(h.verifier.url + '/')
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
    const text = await res.text()
    assert.equal(canonical(parseCanonical(text)), text, 'canonical JSON')
    // New keys under texts never used: `face-key`, `id-key` and `strong-key`, never the texts the old verifier's keys, or the ones before them, came from.
    const keys = { face: keyFrom(secret.bytes, 'face-key'), id: keyFrom(secret.bytes, 'id-key'), strong: keyFrom(secret.bytes, 'strong-key') }
    for (const old of ['face', 'id', 'id-fields', 'face-facts', 'id-facts']) assert.ok(!Object.values(keys).includes(keyFrom(secret.bytes, old)), old)
    assert.deepEqual(JSON.parse(text), {
      name: VERIFIER_NAME,
      face: { key: keys.face, facts: ['model', 'embedding'], consent: FACE_CONSENT, deletion: DELETION, open: true },
      id: { key: keys.id, facts: [...ID_FACTS], forSale: true, testPayments: true, price: PRICE, tries: ID_TRIES, cancelRight: CANCEL_RIGHT },
      strong: { key: keys.strong, facts: [...ID_FACTS], ways: Object.keys(WAYS_FILE).sort().map((country) => ({ country, ...WAYS_FILE[country] })) },
      recipe: "the standard's facts list (verifiers/README.md, The facts list): factsNumber of the list beside the signature, under factList",
      consent: CONSENT,
      agree: 'I am 18 or older and I agree',
    })
    assert.equal(ID_TRIES, 3)
    // The ID check's consent screen stays where today's app reads it; each check has its own.
    assert.notEqual(FACE_CONSENT, CONSENT)
    // The texts, word for word as the legal chat wrote them with Carlos: the two consent screens, a
    // row a line, each row's label its text up to its first full stop and the last row none (Dec 14);
    // the deletion (Dec 13).
    assert.deepEqual(FACE_CONSENT.split('\n'), [
      'What we take. A selfie and a short video.',
      'Why. To count each person once. Didit, our provider, checks that you are a live person, compares your face with the faces it keeps, and estimates your age: a face it estimates under 16 is refused.',
      'Who has it. Didit, for the Open Forest Foundation, which runs Forest. Our verifier makes 128 numbers from your selfie and signs them: they stay only with you. It keeps your number and a record of your signature, with no end date, and no face.',
      'How long. Usually an hour after you pass, Didit deletes the photos and the video. It keeps a template of your face (numbers, no photo) for up to five years. You can take back this yes at any time: delete your face in the app.',
      'The privacy notice has the full detail.',
    ])
    assert.deepEqual(CONSENT.split('\n'), [
      'What we take. Photos of your government ID, a selfie and a short video.',
      "Why. To count each person and each ID once. Didit, our provider, reads your ID and matches your face to its photo. On the strong way, your government's register, or the identity app you sign in with, also confirms your name and birth date. Anyone whose ID says under 18 is refused, with nothing charged.",
      'Who has it. Didit, for the Open Forest Foundation, which runs Forest. Our verifier signs what was read from your ID into your signature. It keeps your number and a record of each signature, with no end date, and scrambled copies of your first name, first last name, birth date and ID numbers, which cannot be read back.',
      'How long. Didit usually deletes the photos and the video an hour after you pass, and what it read within about a day. It keeps a template of your face (numbers, no photo) for up to five years. You can take back this yes at any time: delete your face in the app. The scrambled copies stay until five years after Didit first kept your face.',
      'One ID, one seed. Until then no other seed can get an ID signature with the same ID, even if you delete your face. Keep your 24 words safe.',
      'The price. Held on your card through Stripe and taken only if the check gives you a new signature. One payment covers up to three tries in the 22 hours after you pay, and a hold that is not taken is usually released within 24 hours of paying.',
      'The privacy notice has the full detail.',
    ])
    for (const text of [FACE_CONSENT, CONSENT]) {
      const rows = text.split('\n')
      for (const row of rows.slice(0, -1)) assert.match(row, /^[^.]+\. \S/, 'a label, then more')
      assert.match(rows.at(-1)!, /^[^.]+\.$/, 'the last row one sentence, no label')
    }
    assert.equal(DELETION, "Deleting your face cannot be undone. Didit erases the template of your face and anything else it still holds of your checks, usually that day. Your signatures keep working. The scrambled copies from an ID check stay until five years after Didit first kept your face, so until then a new seed still cannot get an ID signature with the same ID, the same as if you had kept your face.")
    for (const text of [CONSENT, FACE_CONSENT, DELETION]) {
      // In the new standard's words: a signature, never a stamp; and it claims nothing of a changed name.
      assert.equal(/stamp/i.test(text), false)
      assert.equal(/name change|changed name|new name|changes? (of )?(your )?name/i.test(text), false)
      // The seed is what a person loses, never a passkey; 18 or older is said once, in the line the person ticks.
      assert.equal(/passkey|under 21|too young|18 (and|or) older/i.test(text), false)
    }
    assert.equal(AGREE, 'I am 18 or older and I agree')
    assert.equal(JSON.parse(text).recipe, RECIPE)
    assert.deepEqual(JSON.parse(text).id.facts.slice(0, 4), ['model', 'embedding', 'address', 'date_of_birth'])
    assert.equal(JSON.parse(text).id.facts.at(-1), 'confirmed_by', 'how the identity was confirmed, last')
    assert.deepEqual(h.verifier.keys, keys)
    assert.equal(new Set(Object.values(keys)).size, 3, 'three keys')
    assert.equal((await fetch(h.verifier.url + '/', { method: 'POST' })).status, 405)
  } finally {
    await h.verifier.close()
  }
})

test('GET /: whether the ID check is for sale, and whether its payments run on a test key, as its Stripe key says, before anyone asks Stripe', async () => {
  for (const [key, forSale, testPayments] of [
    [undefined, false, false],
    ['sk_test_51standin', true, true],
    ['rk_test_51standin', true, true],
    ['sk_live_51standin', true, false],
    ['rk_live_51standin', true, false],
  ] as const) {
    // Stripe at an address on this machine that answers nothing, so nothing here reaches Stripe itself.
    const payments = key && new StripeClient({ secretKey: key, publishableKey: key.includes('_test_') ? 'pk_test_51standin' : 'pk_live_51standin', price: 'price_1standin', baseUrl: 'http://127.0.0.1:9' })
    const h = await start({ forSale: false, payments })
    try {
      const { id } = await about(h)
      assert.deepEqual({ forSale: id.forSale, testPayments: id.testPayments }, { forSale, testPayments }, key ?? 'no key')
      assert.equal(id.price, null, 'no price before Stripe has said it')
    } finally {
      await h.verifier.close()
    }
  }
})

test('GET /: the price, once Stripe has said it; the verifier starts without it, asks at every sweep, and makes no payment before; the face check never waits for Stripe', async () => {
  const h = await start({ priceDown: true })
  try {
    assert.equal((await about(h)).id.price, null)
    assert.deepEqual(h.logs, ["verifier: Stripe has not said the ID check's price, asked again at the next sweep (Error)"], 'logged, by its kind')
    const n = await aNumber()
    assert.deepEqual(await h.post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/paid' }), { status: 502, body: { error: 'payment_unavailable' } }, 'no payment before the person can be shown its price')
    assert.equal(h.payments.returnUrls.size, 0, 'nor a page at Stripe')
    assert.equal((await face(h, 'alice', n)).signature.key, h.verifier.keys.face, 'the face check, as ever')
    await h.verifier.sweep()
    assert.equal(h.logs.length, 2, 'asked again at the sweep, and still unknown')

    // Stripe answers: the next sweep has it, GET / says it, still canonical, and the payment is made.
    h.payments.priceDown = false
    await h.verifier.sweep()
    const text = await (await fetch(h.verifier.url + '/')).text()
    assert.equal(canonical(parseCanonical(text)), text)
    assert.deepEqual(JSON.parse(text).id.price, PRICE)
    assert.equal((await h.post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/paid' })).status, 201)
    // Known, it is never asked again.
    h.payments.priceDown = true
    await h.verifier.sweep()
    assert.equal(h.logs.length, 2)
  } finally {
    await h.verifier.close()
  }
})

test('a face signature: the standard’s, signed by the face key for the number at the verifier, its facts the facts list of the face model and the embedding, and a verification proof from it holds for that key only', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const p = await person()
    const { sessionId, signature: json } = await face(h, 'alice', p.number)
    assert.deepEqual(Object.keys(json).sort(), ['factList', 'facts', 'key', 'name', 'number', 'signature'])
    const published = await about(h)
    assert.equal(json.number, p.number.toString(), 'the number as decimal text')
    assert.equal(json.name, VERIFIER_NAME, 'under its name')
    assert.equal(json.key, published.face.key, 'the face key GET / publishes')
    assert.ok(checkSignature(json), "the standard's check: the verifier signed it")
    // The list beside it: the model, and alice's face as base64url text.
    const list = json.factList
    assert.deepEqual(list.map(({ name, value }: { name: string; value: string }) => ({ name, value })), [{ name: 'model', value: 'test-model' }, { name: 'embedding', value: base64urlnopad.encode(faceOf('alice')) }])
    assert.equal(json.facts, factsNumber(list).toString())
    // Each salt is the session's, derived from the verifier's secret (facts.ts).
    assert.deepEqual(list, faceList('test-model', faceOf('alice'), saltsOf(derived(secret.bytes, 'fact-salt'), sessionId)))
    // Exactly what the standard's signPerson makes, field for field.
    assert.deepEqual(json, signPerson(verifierKey(derived(secret.bytes, 'face-key')), { name: VERIFIER_NAME, number: p.number, facts: factsNumber(list), factList: list }))

    // The signature does what it is for: a verification proof, made with the standard's own code, that holds for its key.
    const proof = await proofOf(p.seed, json, 'lessons/seller')
    assert.equal(proof.path, `${VERIFICATION_PATH}/${published.face.key}`)
    assert.deepEqual(await proof.check(), { key: published.face.key, name: VERIFIER_NAME, profileId: proof.profileId })
    assert.equal(await proof.check(published.id.key), null, 'a face signature is no ID signature')
    assert.equal(await proof.check(published.strong.key), null, 'nor a strong one')
    assert.deepEqual(h.logs, [], 'nothing is logged')

    // Asked again within its hour, the same session gives the same signature, list and all.
    assert.deepEqual((await faceSignature(h, sessionId, p.number)).body.signature, json)
  } finally {
    await h.verifier.close()
  }
})

test('an ID signature, the photo way: signed by the ID key, its facts the list of the model, the embedding, every field Didit read and how it was confirmed, `photo`, which the facts proof shows to one reader; and a face signature beside it when the number holds none', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const p = await person()
    const read = doc('Lovelace', { first_name: ' ADA ', last_name: 'LoveLace', 'extra_fields.profession': 'Mathematician' })
    const sessionId = await h.idSession(passedId('ada', read), p.number)
    const res = await idSignature(h, sessionId, p.number)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.deepEqual(Object.keys(res.body).sort(), ['face', 'id', 'strong'])
    assert.equal(res.body.strong, null, 'the photo way gives no strong signature')
    const json = res.body.id
    assert.deepEqual(Object.keys(json).sort(), ['factList', 'facts', 'key', 'name', 'number', 'signature'])
    const published = await about(h)
    assert.equal(json.key, published.id.key, 'the ID key GET / publishes')
    assert.ok(checkSignature(json))
    const list = json.factList
    assert.deepEqual(Object.fromEntries(list.slice(2, -1).map(({ name, value }: { name: string; value: string }) => [name, value])), read, "every field Didit read, as it read it, by Didit's names")
    assert.deepEqual(list.map((f: { name: string }) => f.name), ['model', 'embedding', ...Object.keys(read).sort(), 'confirmed_by'], 'the model and the embedding, the fields in the order of their names, and how it was confirmed')
    assert.deepEqual(list.at(-1).value, PHOTO)
    assert.deepEqual(list, idList('test-model', faceOf('ada'), read, 'photo', saltsOf(derived(secret.bytes, 'fact-salt'), sessionId)))
    assert.equal(json.facts, factsNumber(list).toString())

    const label = 'lessons/buyer'
    const proof = await proofOf(p.seed, json, label)
    assert.deepEqual(await proof.check(), { key: published.id.key, name: VERIFIER_NAME, profileId: proof.profileId })
    assert.equal(await proof.check(published.face.key), null, 'an ID signature is no face signature')

    // An ID check is a face check and a document: the number held no face signature, so the same
    // selfie gives it one from the face key, its list the face key's own, the same salts as the ID
    // signature's first two facts.
    const faceJson = res.body.face
    assert.deepEqual([faceJson.key, faceJson.number], [published.face.key, p.number.toString()])
    assert.ok(checkSignature(faceJson))
    assert.deepEqual(faceJson.factList, list.slice(0, 2), 'the model and the embedding, as the ID signature has them')
    const both = await proofOf(p.seed, faceJson, label)
    assert.deepEqual(await both.check(), { key: published.face.key, name: VERIFIER_NAME, profileId: both.profileId }, 'both')
    assert.deepEqual((await signatureBack(h, p.number)).body.face, own(faceJson), 'the one POST /signature gives')

    // What the list is for: the standard's facts proof shows two of its facts, and nothing else, to one reader.
    const reader = 'a reader’s folder id'
    const body = await factsProof({ seed: p.seed, signature: json, label, show: [{ name: 'last_name', value: 'LoveLace' }, { name: 'confirmed_by', value: 'photo' }], time: Date.now(), to: reader, artifacts: setupOf('facts') })
    const shown = await checkFactsProof({ body, folder: folderIdOf((await mainKey(p.seed, label)).publicKey), label, to: reader, oldest: Date.now() - 60_000 })
    assert.ok(shown && 'key' in shown)
    assert.equal(shown.key, published.id.key)

    // A field Didit did not read is simply absent: the person is not turned away.
    const { address: _, ...homeless } = doc('Krasniqi')
    const m = await aNumber()
    const without = await idSignature(h, await h.idSession(passedId('besa', homeless), m), m)
    assert.equal(without.status, 200, JSON.stringify(without.body))
    assert.equal(without.body.id.factList.some((f: { name: string }) => f.name === 'address'), false)
    assert.equal(without.body.id.factList.length, 2 + Object.keys(homeless).length + 1)
    // But for what the scrambled copies need (copies.ts): without it, it would count nobody, or no document.
    const { date_of_birth: ___, ...undated } = doc('Hoxha')
    const { document_number: ____, ...numberless } = doc('Berisha')
    for (const read of [undated, doc('', { first_name: ' - ', full_name: '' }), doc('Gashi', { date_of_birth: '1990-02-30' }), numberless]) {
      const o = await aNumber()
      assert.deepEqual(await idSignature(h, await h.idSession(passedId('besa', read), o), o), { status: 403, body: { error: 'id_unclear' } }, JSON.stringify(read))
    }
  } finally {
    await h.verifier.close()
  }
})

test('a strong signature, the strong way: signed by the strong key, its facts the ID key’s list with the government step as Didit names it; an ID signature and a face signature beside it from the same list when the number holds none of those keys', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const p = await person()
    const read = argentine('Borges', { first_name: 'Jorge' })
    const sessionId = await h.idSession(passedStrong('jorge', read), p.number)
    assert.equal(h.strongs.vendorData.get(sessionId), hashOf(secret.bytes, p.number), 'on the strong recipe, under the number’s keyed hash')
    assert.deepEqual(h.strongs.expected.get(sessionId), { country: 'ARG' }, 'Didit is told the country picked')
    const res = await idSignature(h, sessionId, p.number)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const published = await about(h)
    const { strong, id, face: faceJson } = res.body
    assert.equal(strong.key, published.strong.key, 'the strong key GET / publishes')
    assert.ok(checkSignature(strong))
    const salts = saltsOf(derived(secret.bytes, 'fact-salt'), sessionId)
    assert.deepEqual(strong.factList, idList('test-model', faceOf('jorge'), read, 'arg_renaper', salts), 'confirmed by the register ways.json names for Argentina')
    // The strong way is the photo way and the government: the number held no ID signature, so one from the ID key, of the same list.
    assert.equal(id.key, published.id.key)
    assert.ok(checkSignature(id))
    assert.deepEqual([id.factList, id.facts], [strong.factList, strong.facts])
    assert.deepEqual(faceJson.factList, strong.factList.slice(0, 2))
    assert.equal(faceJson.key, published.face.key)
    const proof = await proofOf(p.seed, strong, 'lessons/tutor')
    assert.deepEqual(await proof.check(), { key: published.strong.key, name: VERIFIER_NAME, profileId: proof.profileId })
    assert.equal(await proof.check(published.id.key), null, 'a strong signature is no ID signature: each key, its own proof')
    assert.equal(h.payments.state(h.paidFor.get(sessionId)!), 'taken', 'a new strong signature takes the hold')
    assert.deepEqual((await signatureBack(h, p.number)).body, { face: own(faceJson), id: [own(id)], strong: [own(strong)], faceTriesLeft: FACE_TRIES, deletion: null })

    // A wallet country: confirmed by the wallet the person signed in with, as Didit names it.
    const q = await aNumber()
    const danish = doc('Jensen', { issuing_state: 'DNK' })
    const signed = await idSignature(h, await h.idSession(passedStrong('mette', danish, [wallet('mitid', danish)]), q), q)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.equal(signed.body.strong.factList.at(-1).value, 'mitid')
    // A country with two wallets: whichever the person used.
    const r = await aNumber()
    const estonian = doc('Tamm', { issuing_state: 'EST' })
    const mobile = await idSignature(h, await h.idSession(passedStrong('kadri', estonian, [wallet('mobile_id', estonian)]), r), r)
    assert.equal(mobile.body.strong.factList.at(-1).value, 'mobile_id')

    // A number that holds an ID signature and a face signature: the strong way gives the strong one alone.
    const s = await aNumber()
    const first = await idSignature(h, await h.idSession(passedId('ines', doc('Ines')), s), s)
    assert.equal(first.status, 200)
    const strongOnly = await idSignature(h, await h.idSession(passedStrong('ines', argentine('Ines')), s), s)
    assert.equal(strongOnly.status, 200, JSON.stringify(strongOnly.body))
    assert.deepEqual([strongOnly.body.face, strongOnly.body.id, strongOnly.body.strong.key], [null, null, published.strong.key])
    // And a later photo ID check, its own ID signature alone.
    const photo = await idSignature(h, await h.idSession(passedId('ines', doc('Ines', { issuing_state: 'IRL' })), s), s)
    assert.deepEqual([photo.body.face, photo.body.strong, photo.body.id.key], [null, null, published.id.key])
    const back = (await signatureBack(h, s)).body
    assert.deepEqual([back.id.length, back.strong.length], [2, 1])
  } finally {
    await h.verifier.close()
  }
})

test('the strong way refused: no government answer, or one whose name or birth date is not the document’s, or a step ways.json does not name, is government_mismatch, kept and deleted in Didit at once as every refusal is; a refused strong session uses one try, and the next may be on the photo way', async () => {
  const h = await start()
  try {
    const refusedAs = async (decision: Decision) => {
      const k = await aNumber()
      const sessionId = await h.idSession(decision, k)
      return [(await idSignature(h, sessionId, k)).body.error, h.payments.state(h.paidFor.get(sessionId)!)]
    }
    const read = argentine('Sabato')
    const mismatch = ['government_mismatch', 'held']
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [])), mismatch, 'Didit approved with no government step')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [register(read, { status: 'Declined' })])), mismatch, 'the register had no such person')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [register(read, { name: 'Ada Otra' })])), mismatch, 'another name')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [register(read, { birth: '1991-04-01' })])), mismatch, 'another birth date')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [register(read, { birth: '' })])), mismatch, 'no birth date')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', read, [wallet('mitid', read)])), mismatch, 'a wallet, where ways.json names Argentina’s register')
    const danish = doc('Holm', { issuing_state: 'DNK' })
    assert.deepEqual(await refusedAs(passedStrong('ernesto', danish, [wallet('bankid_se', danish)])), mismatch, 'another country’s wallet')
    assert.deepEqual(await refusedAs(passedStrong('ernesto', danish, [register(danish)])), mismatch, 'a register, where ways.json names wallets')
    // Didit's own refusal with no reason of its own, its government step not passed: the same code.
    assert.deepEqual(await refusedAs(refusedWith([], { workflowId: STRONG_WORKFLOW, document: read, government: [register(read, { status: 'Declined' })] })), mismatch)
    // A session Didit approved and the verifier refused is kept like Didit's refusals: asked again, the
    // same code with no question to Didit, and the next sweep deletes it in Didit, face and all.
    const k = await aNumber()
    const otherName = await h.idSession(passedStrong('ernesto', read, [register(read, { name: 'Ada Otra' })]), k)
    assert.deepEqual(await idSignature(h, otherName, k), { status: 403, body: { error: 'government_mismatch' } })
    const asked = h.strongs.asked
    assert.deepEqual(await idSignature(h, otherName, k), { status: 403, body: { error: 'government_mismatch' } })
    assert.equal(h.strongs.asked, asked, 'Didit is not asked again')
    await h.verifier.sweep()
    assert.ok(h.strongs.deleted.includes(otherName) && !h.strongs.keptFaces.includes(otherName), 'deleted in Didit at once, face and all')
    // A name the register writes without a second given name, or with one the document leaves out, still matches; so does its case and its marks.
    // Three people, so none is the face of another's number.
    for (const [who, name] of [['ada', 'Ada Sabato'], ['ana', 'ADA MARÍA SÁBATO'], ['ava', 'ada sabato']]) {
      const ok = argentine('Sábato', { full_name: 'Ada Sábato', document_number: numberFor(name!) })
      const k = await aNumber()
      assert.equal((await idSignature(h, await h.idSession(passedStrong(who!, ok, [register(ok, { name })]), k), k)).status, 200, name)
    }

    // One payment: a strong session refused is one try; the next, on the photo way, gives the ID signature, and takes the hold.
    const n = await aNumber()
    const payment = await h.paid(n)
    const strong = await h.idSession(passedStrong('ernesto', read, []), n, payment)
    assert.deepEqual(await idSignature(h, strong, n), { status: 403, body: { error: 'government_mismatch' } })
    assert.equal(h.payments.state(payment), 'held')
    const photo = await h.idSession(passedId('ernesto', read), n, payment)
    const signed = await idSignature(h, photo, n)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.deepEqual([signed.body.strong, signed.body.id.factList.at(-1).value], [null, 'photo'])
    assert.equal(h.payments.state(payment), 'taken')
  } finally {
    await h.verifier.close()
  }
})

test('an ID check opens on the way and for the country picked, and Didit is told them: `expected_details`, its country and, when sent, the document type; the strong way only for a country ways.json lists', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const open = (how: Opening) => h.post('/id/session', h.opening(payment, how))
    // The photo way, for any country Didit reads documents of; the type, when sent, one of Didit's four.
    const japan = await open({ way: 'photo', country: 'JPN', documentType: 'P' })
    assert.equal(japan.status, 201, JSON.stringify(japan.body))
    assert.deepEqual(h.ids.expected.get(japan.body.sessionId), { country: 'JPN', documentType: 'P' })
    const kenya = await open({ way: 'photo', country: 'KEN' })
    assert.deepEqual(h.ids.expected.get(kenya.body.sessionId), { country: 'KEN' }, 'no type sent, none asked')
    // The strong way, on its own recipe, for a country ways.json lists.
    const sweden = await open({ way: 'strong', country: 'SWE', documentType: 'ID' })
    assert.equal(sweden.status, 201, JSON.stringify(sweden.body))
    assert.deepEqual(h.strongs.expected.get(sweden.body.sessionId), { country: 'SWE', documentType: 'ID' })
    assert.deepEqual([h.ids.created, h.strongs.created, h.faces.created], [2, 1, 0])
    assert.deepEqual(await open({ way: 'photo', country: 'FRA' }), { status: 409, body: { error: 'payment_used' } }, 'three sessions, of either way')

    // Every country ways.json lists opens the strong way; any other is refused before Stripe or Didit is asked.
    for (const country of Object.keys(WAYS_FILE)) {
      const k = await aNumber()
      assert.equal((await h.post('/id/session', h.opening(await h.paid(k), { way: 'strong', country }))).status, 201, country)
    }
    const fresh = await h.paid(await aNumber())
    const asked = h.payments.asked
    const created = h.strongs.created + h.ids.created
    for (const [how, error] of [
      [{ way: 'strong', country: 'GBR' }, 'no_strong_way'],
      [{ way: 'strong', country: 'USA' }, 'no_strong_way'],
      [{ way: 'id' as 'photo', country: 'GBR' }, 'bad_way'],
      [{ way: 'Photo' as 'photo', country: 'GBR' }, 'bad_way'],
      [{ way: 'strong', country: 'arg' }, 'bad_country'],
      [{ way: 'photo', country: 'GB' }, 'bad_country'],
      [{ way: 'photo', country: 'GBRX' }, 'bad_country'],
      [{ way: 'photo', country: 'GBR', documentType: 'HIC' }, 'bad_document_type'],
      [{ way: 'photo', country: 'GBR', documentType: 'p' }, 'bad_document_type'],
    ] as const) {
      assert.deepEqual(await h.post('/id/session', h.opening(fresh, how)), { status: 400, body: { error } }, JSON.stringify(how))
    }
    assert.deepEqual([h.payments.asked, h.strongs.created + h.ids.created], [asked, created], 'nothing asked of Stripe or Didit')
    assert.equal((await h.post('/id/session', h.opening(fresh, { way: 'strong', country: 'ZAF' }))).status, 201, 'the payment still has its tries')
  } finally {
    await h.verifier.close()
  }
})

test('South Africa’s strong way: at most one try of a payment’s three; its other tries on the photo way, or another country’s strong way', async () => {
  const h = await start()
  try {
    assert.equal(WAYS_FILE.ZAF.tries, 1)
    const n = await aNumber()
    const payment = await h.paid(n)
    const open = (how: Opening) => h.post('/id/session', h.opening(payment, how))
    const first = await open({ way: 'strong', country: 'ZAF' })
    assert.equal(first.status, 201)
    const asked = h.strongs.created
    assert.deepEqual(await open({ way: 'strong', country: 'ZAF' }), { status: 409, body: { error: 'strong_tries_used' } }, 'a second strong session of South Africa on one payment')
    assert.equal(h.strongs.created, asked, 'Didit is not asked')
    assert.equal((await open({ way: 'photo', country: 'ZAF' })).status, 201, 'the photo way, for the same country')
    assert.equal((await open({ way: 'strong', country: 'NGA' })).status, 201, 'another country’s strong way')
    assert.deepEqual(await open({ way: 'photo', country: 'ZAF' }), { status: 409, body: { error: 'payment_used' } }, 'three in all')
    // Didit not opening the strong session gives its country's try back too.
    const m = await aNumber()
    const other = await h.paid(m)
    h.strongs.down = true
    assert.deepEqual(await h.post('/id/session', h.opening(other, { way: 'strong', country: 'ZAF' })), { status: 502, body: { error: 'face_check_unavailable' } })
    h.strongs.down = false
    // Opened, the try is used whatever the session comes to: refused, the next strong session of South Africa is refused, the photo way is not.
    const zaf = doc('Mokoena', { issuing_state: 'ZAF' })
    const refused = await h.idSession(passedStrong('thabo', zaf, [register(zaf, { status: 'Declined' })]), m, other, { way: 'strong', country: 'ZAF' })
    assert.deepEqual(await idSignature(h, refused, m), { status: 403, body: { error: 'government_mismatch' } })
    assert.deepEqual(await h.post('/id/session', h.opening(other, { way: 'strong', country: 'ZAF' })), { status: 409, body: { error: 'strong_tries_used' } })
    const photo = await h.idSession(passedId('thabo', zaf), m, other, { country: 'ZAF' })
    assert.equal((await idSignature(h, photo, m)).status, 200, 'the photo way, for the same document')
    assert.equal(h.payments.state(other), 'taken')
  } finally {
    await h.verifier.close()
  }
})

test('Didit answers an unfinished session of the same user again, with its own presets: the same payment and presets get the same session and their try back; another payment or other presets, a new one, the old deleted in Didit', async () => {
  const h = await start()
  try {
    h.ids.reuse = h.strongs.reuse = true
    const n = await aNumber()
    const payment = await h.paid(n)
    const open = (how: Opening, p = payment) => h.post('/id/session', h.opening(p, how))
    const first = await open({ country: 'GBR', documentType: 'P' })
    const again = await open({ country: 'GBR', documentType: 'P' })
    assert.equal(again.body.sessionId, first.body.sessionId, 'Didit’s own answer')
    assert.equal(h.ids.opened, 1)
    // Its try given back: three more sessions of other presets can still be asked.
    const other = await open({ country: 'IRL' })
    assert.notEqual(other.body.sessionId, first.body.sessionId)
    assert.ok(h.ids.deleted.includes(first.body.sessionId), 'the old one deleted in Didit, so the person’s page takes the country they picked')
    assert.deepEqual(h.ids.expected.get(other.body.sessionId), { country: 'IRL' })
    const typed = await open({ country: 'IRL', documentType: 'DL' })
    assert.deepEqual(h.ids.expected.get(typed.body.sessionId), { country: 'IRL', documentType: 'DL' })
    assert.deepEqual(await open({ country: 'IRL' }), { status: 409, body: { error: 'payment_used' } }, 'three tries, the answered-again one not counted')
    // Another payment for the same number: its own session, the one the first payment opened deleted.
    const second = await h.paid(n)
    const mine = await open({ country: 'IRL', documentType: 'DL' }, second)
    assert.notEqual(mine.body.sessionId, typed.body.sessionId)
    assert.ok(h.ids.deleted.includes(typed.body.sessionId))
    // The strong way is its own recipe: a strong session and a photo one of one number stand side by side.
    const strong = await open({ way: 'strong', country: 'ARG' }, second)
    assert.ok(!h.ids.deleted.includes(mine.body.sessionId))
    assert.equal(h.strongs.expected.get(strong.body.sessionId)?.country, 'ARG')
  } finally {
    await h.verifier.close()
  }
})

test('wrong country: a document of another country than the one picked is refused, wrong_country, as Didit’s own warning is; a try like any other', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const irish = doc('Lovelace', { issuing_state: 'IRL' })
    const picked = await h.idSession(passedId('ada', irish), n, payment, { country: 'GBR' })
    assert.deepEqual(await idSignature(h, picked, n), { status: 403, body: { error: 'wrong_country' } })
    assert.equal(h.payments.state(payment), 'held', 'its hold stays for the next try')
    // Didit's own: an expected country it found otherwise, refused with its warning.
    const warned = await h.idSession(refusedWith(['COUNTRY_MISMATCH_WITH_PROVIDED'], { workflowId: ID_WORKFLOW, document: irish }), n, payment, { country: 'GBR' })
    assert.deepEqual(await idSignature(h, warned, n), { status: 403, body: { error: 'wrong_country' } })
    // On the strong way too.
    const strong = await h.idSession(passedStrong('ada', irish, [register(irish)]), n, payment, { way: 'strong', country: 'ARG' })
    assert.deepEqual(await idSignature(h, strong, n), { status: 403, body: { error: 'wrong_country' } })
    assert.equal(h.payments.state(payment), 'cancelled', 'the last try refused ends the payment')
    // The country picked, the same document passes.
    const right = await h.idSession(passedId('ada', irish), n, undefined, { country: 'IRL' })
    assert.equal((await idSignature(h, right, n)).status, 200)
    // Kept as refused, so the sweep deletes each in Didit at once.
    await h.verifier.sweep()
    assert.ok([picked, warned].every((id) => h.ids.deleted.includes(id)) && h.strongs.deleted.includes(strong))
  } finally {
    await h.verifier.close()
  }
})

test('the same face: a number whose face Didit holds gets another signature only for a selfie found like that face, at 90 or more: the template Didit keeps, named in the session’s own list once the number’s Didit user is gone, else a face search’s find of a session it signed or the template on its user; no other number’s; a refusal is a try that ends no payment', async () => {
  const h = await start()
  try {
    assert.equal(SAME_FACE, 90, 'Didit’s strong match')
    assert.ok(SAME >= SAME_FACE && OTHER < SAME_FACE, 'the stand-in’s two likenesses, either side of the threshold')
    const [n, m] = [await aNumber(), await aNumber()]
    // Two face sessions of n's with another face, opened before n's own face check and finished
    // later: anyone who knows the number can open one while its free try is left.
    const [planted, plantedToo] = [await h.session(passed('mallory'), n), await h.session(passed('mallory'), n)]
    await face(h, 'alice', n)
    await face(h, 'bob', m)
    assert.deepEqual(h.faces.searched, [], 'a face check of a number whose face Didit does not hold: no search')

    // n's ID check with her own selfie: found by a face search, in the session that signed n's face,
    // which the session's own list leaves out, as it is n's user's.
    const own = await idSignature(h, await h.idSession(passedId('alice', doc('Liddell')), n), n)
    assert.equal(own.status, 200, JSON.stringify(own.body))
    assert.deepEqual(h.faces.searched, ['alice'])
    // With another person's selfie, of no number or of m's: different_face. It uses its try, and ends
    // no payment: the next session of the same payment opens, and its last try refused ends it.
    const payment = await h.paid(n)
    for (const who of ['mallory', 'bob']) {
      const k = await h.idSession(passedId(who, doc('Liddell', { issuing_state: 'IRL' })), n, payment)
      assert.deepEqual(await idSignature(h, k, n), { status: 403, body: { error: 'different_face' } }, who)
      assert.equal(h.payments.state(payment), 'held', 'the hold stays for the next try')
    }
    // Her own face in bad light, found only a possible match, 89: refused the same, its last try, which ends the payment.
    h.faces.likeness = SAME_FACE - 1
    const dim = await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'IRL' })), n, payment)
    assert.deepEqual(await idSignature(h, dim, n), { status: 403, body: { error: 'different_face' } })
    assert.equal(h.payments.state(payment), 'cancelled', 'its last try')
    // In good light, at 90, on a new payment: hers.
    h.faces.likeness = SAME_FACE
    assert.equal((await idSignature(h, await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'IRL' })), n), n)).status, 200)
    h.faces.likeness = SAME
    // A session of n's that gave no signature is not n's face.
    assert.ok(planted)
    const sneaky = await h.idSession(passedId('mallory', doc('Liddell', { issuing_state: 'FRA' })), n)
    assert.deepEqual(await idSignature(h, sneaky, n), { status: 403, body: { error: 'different_face' } })
    // The face check the same: another face of n's is refused.
    assert.deepEqual(await faceSignature(h, plantedToo, n), { status: 403, body: { error: 'different_face' } })
    assert.equal((await signatureBack(h, n)).body.faceTriesLeft, 0)

    // An hour on, the sessions deleted in Didit, which keeps n's face as a template on n's user: the
    // session's list leaves it out, and a face search finds it, by its id.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    const searched = h.faces.searched.length
    assert.equal((await idSignature(h, await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'DEU' })), n), n)).status, 200)
    assert.equal(h.faces.searched.length, searched + 1)
    // Didit not answering the search: a 502, and nothing used.
    h.faces.searchDown = true
    const waiting = await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'PRT' })), n)
    assert.deepEqual(await idSignature(h, waiting, n), { status: 502, body: { error: 'face_check_unavailable' } })
    h.faces.searchDown = false
    assert.equal((await idSignature(h, waiting, n)).status, 200)

    // A day on, n's Didit user deleted, its face kept with no user: the session's own list names it,
    // by the id the file keeps, and decides, with no face search.
    h.later(OPEN_FOR_MS + SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.ok(h.faces.keptUsers.includes(h.faces.vendorData.get(planted)!), 'n’s Didit user deleted, its face kept')
    assert.ok([...h.application.templates.values()].every((template) => template.vendorData === null), 'the template under no user')
    const before = h.faces.searched.length
    const later = await idSignature(h, await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'ESP' })), n), n)
    assert.equal(later.status, 200, JSON.stringify(later.body))
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('bob', doc('Liddell', { issuing_state: 'ITA' })), n), n), { status: 403, body: { error: 'different_face' } }, 'another face: her template not named, and a search finds none of hers')
    h.faces.likeness = SAME_FACE - 1
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('alice', doc('Liddell', { issuing_state: 'AUT' })), n), n), { status: 403, body: { error: 'different_face' } }, 'her template named at 89: refused from the list alone')
    h.faces.likeness = SAME
    assert.equal(h.faces.searched.length, before + 1, 'one face search, for the face the list did not name')

    // A number whose person deleted the face holds none to compare: its next check passes, though no
    // face of its own is found (README.md, FAQ), and no face search is run.
    assert.equal((await h.post('/delete', { number: m.toString() })).status, 200)
    const after = h.faces.searched.length
    assert.equal((await idSignature(h, await h.idSession(passedId('bob', doc('Marley')), m), m)).status, 200)
    assert.equal(h.faces.searched.length, after)
  } finally {
    await h.verifier.close()
  }
})

test('a known document: an ID check whose document shows a number another number holds, with its country, is refused, known_document, its hold cancelled; the same number of another country, or the person’s own document again, is not', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const [n, m, k] = [await aNumber(), await aNumber(), await aNumber()]
    const ada = doc('Lovelace', { personal_number: 'PN-1815' })
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', ada), n), n)).status, 200)
    // Another person, another name and face, the same document number: refused.
    const forged = doc('Smith', { first_name: 'Eve', document_number: ada.document_number! })
    const refused = await h.idSession(passedId('eve', forged), m)
    assert.deepEqual(await idSignature(h, refused, m), { status: 403, body: { error: 'known_document' } })
    assert.equal(h.payments.state(h.paidFor.get(refused)!), 'cancelled', 'no try of the payment can pass')
    // The personal number counts the same way.
    const personal = doc('Smith', { first_name: 'Eve', personal_number: 'PN-1815' })
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('eve', personal), m), m), { status: 403, body: { error: 'known_document' } })
    // The same number, issued by another country: another document.
    assert.equal((await idSignature(h, await h.idSession(passedId('eve', doc('Smith', { first_name: 'Eve', document_number: ada.document_number!, issuing_state: 'NZL' })), k), k)).status, 200)
    // Ada's own document again, for her own number: not refused.
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', ada), n), n)).status, 200)
    await h.verifier.close()
    const db = new DatabaseSync(h.dbPath, { readOnly: true })
    const rows = db.prepare("SELECT owner, key, count(*) AS n FROM copies WHERE kind = 'number' GROUP BY owner, key").all()
    db.close()
    assert.deepEqual(
      rows.map((r) => [Buffer.from(r.owner as Uint8Array).toString('hex'), r.key, r.n]).sort(),
      [[hashOf(secret.bytes, n), 'id', 2], [hashOf(secret.bytes, k), 'id', 1]].sort(),
      'each number of a signed document once, under its key: none of a refused one',
    )
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('the hold is taken only for a new signature: a document already signed for the number under the same key gives its signature, the hold cancelled and no gift; under the other key it is new', async () => {
  const secret = secretJson()
  const sponsor = (await secretFrom(secret.bytes).ed25519(INFO.sponsor)).publicKey
  const host = await hostNext(sponsor)
  const h = await start({ secret: secret.json, env: { HOST_URL: host.origin } })
  try {
    const n = await aNumber()
    const ask = async (decision: Decision, how: Opening = {}) => {
      const sessionId = await h.idSession(decision, n, undefined, how)
      const res = await h.post('/id/signature', { sessionId, number: n.toString(), payment: h.paidFor.get(sessionId), gift: (await host.gift()).reference })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      return { ...res.body, hold: h.payments.state(h.paidFor.get(sessionId)!) }
    }
    const read = argentine('Cortazar')
    const first = await ask(passedId('julio', read))
    assert.deepEqual([first.hold, typeof first.gift.ticket], ['taken', 'string'])
    const again = await ask(passedId('julio', read))
    assert.deepEqual([again.hold, again.gift], ['cancelled', { error: 'given' }], 'the same document under the ID key: not new')
    assert.equal(again.id.key, h.verifier.keys.id, 'still signed')
    const strong = await ask(passedStrong('julio', read))
    assert.deepEqual([strong.hold, typeof strong.gift.ticket, strong.id], ['taken', 'string', null], 'under the strong key, new')
    const strongAgain = await ask(passedStrong('julio', read))
    assert.deepEqual([strongAgain.hold, strongAgain.gift], ['cancelled', { error: 'given' }])
    const back = (await signatureBack(h, n)).body
    assert.deepEqual([back.id.length, back.strong.length], [2, 2])
  } finally {
    await h.verifier.close()
    await host.close()
  }
})

test('one free face check a number: a face session Didit finished that an app asked a signature of, signed or refused, is its try, once; then no more face sessions, and the ID check; none either while Didit keeps the number’s face', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const left = async (k: bigint) => (await signatureBack(h, k)).body.faceTriesLeft
    assert.equal(await left(n), FACE_TRIES, 'none used')
    // A session opened before the tries are used, finished later.
    const early = await h.session(passed('cleo', { status: 'In Progress' }), n)

    // Never finished, never asked about, or not this number's: no try.
    for (const status of ['Not Started', 'In Progress', 'Expired', 'Abandoned']) {
      assert.equal((await faceCheck(h, passed('cleo', { status }), n)).status, 403, status)
    }
    await h.session(passed('cleo', { status: 'Declined' }), n)
    assert.deepEqual(await faceSignature(h, await h.session(passed('cleo', { status: 'Declined' }), await aNumber()), n), { status: 409, body: { error: 'session_used' } })
    assert.equal(await left(n), FACE_TRIES)

    // Declined, asked twice: its one try, once.
    const declined = await h.session(passed('cleo', { status: 'Declined' }), n)
    assert.equal(FACE_TRIES, 1)
    for (let i = 0; i < 2; i++) assert.deepEqual(await faceSignature(h, declined, n), { status: 403, body: { error: 'other' } })
    assert.equal(await left(n), 0)
    // In Review is refused as Declined is, and is a try too.
    const k = await aNumber()
    assert.deepEqual(await faceCheck(h, refusedWith(['LOW_LIVENESS_SCORE'], { status: 'In Review' }), k), { status: 403, body: { error: 'face_unclear' } })
    assert.equal(await left(k), 0)

    // No more face sessions for n, with a return page or not, and Didit is not asked.
    const created = h.faces.created
    for (const body of [{ number: n.toString() }, { number: n.toString(), returnUrl: 'https://app.example/back' }]) {
      assert.deepEqual(await h.post('/face/session', body), { status: 409, body: { error: 'face_tries_used' } })
    }
    assert.equal(h.faces.created, created)
    // One opened before still gives its signature, and gives no try back.
    h.faces.set(early, passed('cleo'))
    assert.equal((await faceSignature(h, early, n)).status, 200)
    assert.equal(await left(n), 0)

    // A face check signed is the try too: its number opens no more face sessions, and gets its
    // signature back by number. Asked again within its hour, the same signature, and no second try.
    const p = await aNumber()
    const signed = await h.session(passed('ines'), p)
    const first = await faceSignature(h, signed, p)
    assert.equal(first.status, 200)
    assert.equal(await left(p), 0)
    assert.deepEqual(await faceSignature(h, signed, p), first)
    assert.deepEqual(await h.post('/face/session', { number: p.toString() }), { status: 409, body: { error: 'face_tries_used' } })
    assert.deepEqual((await signatureBack(h, p)).body.face, own(first.body.signature))

    // Another number, as a new seed has, starts over; after its try, the ID check gives it
    // its ID signature and a face signature from the same selfie.
    const m = await aNumber()
    assert.equal(await left(m), FACE_TRIES)
    assert.deepEqual(await faceCheck(h, passed('dov', { faceImage: null }), m), { status: 403, body: { error: 'face_unclear' } })
    assert.equal(await left(m), 0)
    const id = await idSignature(h, await h.idSession(passedId('dov', doc('Dov')), m), m)
    assert.equal(id.status, 200, JSON.stringify(id.body))
    assert.deepEqual((await signatureBack(h, m)).body, { face: own(id.body.face), id: [own(id.body.id)], strong: [], faceTriesLeft: 0, deletion: null })

    // A number whose face Didit keeps, from an ID check, opens no face session, its free try left:
    // Didit keeps that face with no user, so its face workflow would find it as another's and refuse
    // it, the try spent for nothing. Once the face is deleted, it opens one again.
    const q = await aNumber()
    assert.equal((await idSignature(h, await h.idSession(passedId('eli', doc('Eli')), q), q)).status, 200)
    assert.equal(await left(q), FACE_TRIES)
    const before = h.faces.created
    for (const body of [{ number: q.toString() }, { number: q.toString(), returnUrl: 'https://app.example/back' }]) {
      assert.deepEqual(await h.post('/face/session', body), { status: 409, body: { error: 'face_kept' } })
    }
    assert.equal(h.faces.created, before, 'Didit is not asked')
    assert.equal((await h.post('/delete', { number: q.toString() })).status, 200)
    assert.equal((await h.post('/face/session', { number: q.toString() })).status, 201)
  } finally {
    await h.verifier.close()
  }
})

test('free face checks close: Didit refusing a new face session for want of credits answers face_closed, and GET / says so, for FACE_CLOSED_FOR_MS without asking Didit again; then the next asks it, and they open once Didit opens one; closed, a face session already open is signed, a signature handed back, a face deleted and an ID check opened; FACE_CLOSED closes them whatever Didit says', async () => {
  const closed = { status: 409, body: { error: 'face_closed' } }
  const h = await start()
  try {
    const openFor = (n: bigint) => h.post('/face/session', { number: n.toString() })
    assert.equal((await about(h)).face.open, true)
    // Before Didit runs out: a face session opened, and a face signed, which Didit keeps after its hour.
    const ada = await aNumber()
    const opened = await h.session(passed('ada'), ada)
    const bo = await aNumber()
    const { signature } = await face(h, 'bo', bo)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()

    // Didit out of credits, as its client reads its answer to a new session (test/didit.test.ts).
    h.faces.down = true
    h.faces.fail = new DiditUnavailable('Didit answered 400 to a new session', { status: 400, noCredits: true })
    const cy = await aNumber()
    assert.deepEqual(await openFor(cy), closed)
    assert.equal(h.logs.at(-1), 'verifier: free face checks closed for 5 minutes, Didit has no credits (DiditUnavailable 400)')
    const text = await (await fetch(h.verifier.url + '/')).text()
    assert.equal(canonical(parseCanonical(text)), text, 'still canonical JSON')
    assert.equal(JSON.parse(text).face.open, false)

    // Topped up meanwhile: closed till the wait is over, and Didit not asked.
    h.faces.down = false
    const asked = h.faces.created
    h.later(FACE_CLOSED_FOR_MS - 1)
    assert.deepEqual(await openFor(cy), closed)
    assert.equal(h.faces.created, asked, 'Didit not asked')
    assert.equal((await about(h)).face.open, false)
    // A number that could take no free face check anyway is told so first.
    assert.deepEqual(await openFor(bo), { status: 409, body: { error: 'face_tries_used' } })

    // Closed, nothing else is: the session opened before is signed, the signature handed back, the
    // face deleted, and an ID check opened and signed.
    assert.equal((await faceSignature(h, opened, ada)).status, 200)
    assert.deepEqual(own((await signatureBack(h, bo)).body.face), own(signature))
    assert.equal((await h.post('/delete', { number: bo.toString() })).body.deletion.state, 'done')
    assert.equal((await idSignature(h, await h.idSession(passedId('cy'), cy), cy)).status, 200)

    // The wait over, Didit still out: GET / says open, the next asks Didit, and they close again.
    h.later(1)
    assert.equal((await about(h)).face.open, true)
    h.faces.down = true
    const dy = await aNumber()
    assert.deepEqual(await openFor(dy), closed)
    assert.equal(h.logs.filter((line) => line.startsWith('verifier: free face checks closed')).length, 2, 'Didit asked once a wait')
    assert.equal((await about(h)).face.open, false)
    // Topped up, the wait over: Didit opens one, they stay open, and the refused asks took no try.
    h.faces.down = false
    h.later(FACE_CLOSED_FOR_MS)
    const sessionId = (await openFor(dy)).body.sessionId
    assert.equal((await about(h)).face.open, true)
    h.faces.set(sessionId, passed('dy'))
    assert.equal((await faceSignature(h, sessionId, dy)).status, 200)

    // Any other refusal closes nothing, and neither does an ID session refused for want of credits: a
    // balance may cover a face check and not an ID check.
    h.faces.down = true
    h.faces.fail = new DiditUnavailable('Didit answered 503 to a new session', { status: 503 })
    assert.deepEqual(await openFor(await aNumber()), { status: 502, body: { error: 'face_check_unavailable' } })
    h.faces.down = false
    h.ids.down = true
    h.ids.fail = new DiditUnavailable('Didit answered 400 to a new session', { status: 400, noCredits: true })
    const payment = await h.paid(await aNumber())
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), { status: 502, body: { error: 'face_check_unavailable' } })
    h.ids.down = false
    assert.equal((await about(h)).face.open, true)
  } finally {
    await h.verifier.close()
  }

  // By hand: closed whatever Didit says, Didit never asked, and no wait opens them; an ID check still
  // opens, and gives a face signature beside its own.
  const shut = await start({ env: { FACE_CLOSED: 'true' } })
  try {
    assert.equal((await about(shut)).face.open, false)
    const n = await aNumber()
    assert.deepEqual(await shut.post('/face/session', { number: n.toString() }), closed)
    shut.later(FACE_CLOSED_FOR_MS)
    assert.deepEqual(await shut.post('/face/session', { number: n.toString() }), closed)
    assert.equal(shut.faces.created, 0, 'Didit never asked')
    const res = await idSignature(shut, await shut.idSession(passedId('eve'), n), n)
    assert.equal(res.status, 200)
    assert.notEqual(res.body.face, null)
  } finally {
    await shut.verifier.close()
  }
})

test('one Didit user a number: every session, face or ID, under its keyed hash alone; it gives its signature, and its refusal, to no other', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const [n, m] = [await aNumber(), await aNumber()]
    const key = derived(secret.bytes, 'vendor-data')
    const face = await h.session(passed('alice'), n)
    const id = await h.idSession(passedId('alice', doc('Lovelace')), n)
    const another = await h.session(passed('alice'), n)
    assert.deepEqual([h.faces.vendorData.get(face), h.ids.vendorData.get(id), h.faces.vendorData.get(another)], [numberHash(key, n), numberHash(key, n), numberHash(key, n)], 'the keyed hash of the number and nothing else, for both checks')
    assert.equal(h.faces.vendorData.get(await h.session(passed('bob'), m)), numberHash(key, m), 'another number, another hash')

    // Asked for another number: refused, the session left for its own, and no payment ended.
    assert.deepEqual(await faceSignature(h, face, m), { status: 409, body: { error: 'session_used' } })
    assert.deepEqual(await idSignature(h, id, m), { status: 409, body: { error: 'session_used' } })
    assert.equal(h.payments.state(h.paidFor.get(id)!), 'held')
    assert.equal((await faceSignature(h, face, n)).status, 200, 'its own number')
    assert.equal((await idSignature(h, id, n)).status, 200, 'and its ID check, the same Didit user')
    // A refusal the same: its code goes to its own number alone, asked before or after it is kept.
    const refused = await h.session(refusedWith(['DUPLICATED_FACE']), m)
    assert.deepEqual(await faceSignature(h, refused, n), { status: 409, body: { error: 'session_used' } })
    assert.deepEqual(await faceSignature(h, refused, m), { status: 403, body: { error: 'known_face' } })
    assert.deepEqual(await faceSignature(h, refused, n), { status: 409, body: { error: 'session_used' } }, 'kept, for m alone')

    // A session under any other vendor_data, as every session carried before: no signature for anyone.
    const c = await aNumber()
    const old = await h.session(passed('carol', { vendorData: `face-${numberHash(key, c)}-${randomUUID()}` }), c)
    assert.deepEqual(await faceSignature(h, old, c), { status: 409, body: { error: 'session_used' } })

    // Nothing of it is kept: no number's hash is in the file.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    await h.verifier.close()
    const file = readFileSync(h.dbPath)
    for (const text of [numberHash(key, n), numberHash(key, m), numberHash(key, c)]) assert.equal(file.includes(Buffer.from(text)), false, text.slice(0, 24))
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('Didit decides who is the same person: a signature only for what it approved; its refusal, Declined or In Review, one code by its risks, kept, and the session deleted at once', async () => {
  const h = await start()
  try {
    const refused = (error: string) => ({ status: 403, body: { error } })
    // Each code, from the risks that set the status, the first in order when several apply.
    const codes: [string[], string][] = [
      [['POSSIBLE_DUPLICATED_USER'], 'other'],
      [['DUPLICATED_FACE'], 'known_face'],
      // No age check: should a workflow still estimate one, it is no reason of the verifier's.
      [['AGE_BELOW_MINIMUM'], 'other'],
      [['LOW_FACE_MATCH_SIMILARITY'], 'face_mismatch'],
      [['DOCUMENT_EXPIRED'], 'id_unclear'],
      [['LOW_LIVENESS_SCORE'], 'face_unclear'],
      [['FACE_IN_BLOCKLIST'], 'other'],
      [[], 'other'],
      [['LOW_LIVENESS_SCORE', 'DUPLICATED_FACE', 'POSSIBLE_DUPLICATED_USER'], 'known_face'],
    ]
    for (const status of ['Declined', 'In Review']) {
      for (const [risks, error] of codes) assert.deepEqual(await faceCheck(h, refusedWith(risks, { status }), await aNumber()), refused(error), `${status} ${risks}`)
    }
    // Approved is a signature, whatever Didit's warnings say: the verifier keeps no rule of its own.
    assert.equal((await faceCheck(h, passed('twin', { risks: ['DUPLICATED_FACE'] }), await aNumber())).status, 200)

    // An ID check refused as a person or a face Didit has seen ends its payment on its first try, its
    // hold cancelled; any other refusal leaves the hold for the next try.
    const idRefused = async (risks: string[], status = 'Declined', document: Record<string, string> | null = null) => {
      const k = await aNumber()
      const sessionId = await h.idSession(refusedWith(risks, { workflowId: ID_WORKFLOW, status, document }), k)
      return [(await idSignature(h, sessionId, k)).body.error, h.payments.state(h.paidFor.get(sessionId)!)]
    }
    assert.deepEqual(await idRefused(['DUPLICATED_FACE']), ['known_face', 'cancelled'])
    assert.deepEqual(await idRefused(['FRONT_CAMERA_DUPLICATED_FACE'], 'In Review'), ['known_face', 'cancelled'])
    // Didit's own name check is no known_person, and ends no payment: it is another refusal, and the tries go on.
    assert.deepEqual(await idRefused(['POSSIBLE_DUPLICATED_USER']), ['other', 'held'])
    // No age check: a birth date Didit read under 18, should a workflow still refuse it, is another refusal, and the tries go on.
    assert.deepEqual(await idRefused(['MINIMUM_AGE_NOT_MET'], 'Declined', doc('Young', { date_of_birth: '2015-06-01' })), ['other', 'held'])
    for (const [risks, error] of [[['LOW_FACE_MATCH_SIMILARITY'], 'face_mismatch'], [['IMAGE_TOO_BLURRY'], 'id_unclear'], [['NO_FACE_DETECTED'], 'face_unclear'], [[], 'other']] as const) {
      assert.deepEqual(await idRefused([...risks]), [error, 'held'], error)
    }

    // A refusal is kept: asked again, the same code, with no question to Didit, and one try, once.
    const m = await aNumber()
    const seen = await h.session(refusedWith(['DUPLICATED_FACE']), m)
    assert.deepEqual(await faceSignature(h, seen, m), refused('known_face'))
    const asked = h.faces.asked
    assert.deepEqual(await faceSignature(h, seen, m), refused('known_face'))
    assert.equal(h.faces.asked, asked, 'Didit is not asked again')
    assert.equal((await signatureBack(h, m)).body.faceTriesLeft, 0, 'its one try')
    // A selfie Didit approved in which the face model finds no face: refused the same way, face_unclear.
    const b = await aNumber()
    const blank = await h.session(passed('none'), b)
    assert.deepEqual(await faceSignature(h, blank, b), refused('face_unclear'))
    // The next sweep deletes both in Didit, face and all; the app still gets their codes.
    await h.verifier.sweep()
    assert.ok([seen, blank].every((sessionId) => h.faces.deleted.includes(sessionId) && !h.faces.keptFaces.includes(sessionId)))
    assert.deepEqual(await faceSignature(h, seen, m), refused('known_face'))
    assert.deepEqual(await faceSignature(h, blank, b), refused('face_unclear'))
  } finally {
    await h.verifier.close()
  }
})

test('a session gives its signature to one number, and again only within the hour after, on either check', async () => {
  const h = await start()
  try {
    const [n1, n2] = [await aNumber(), await aNumber()]
    const { sessionId, signature } = await face(h, 'alice', n1)
    const id = await h.idSession(passedId('alice', doc('Byron')), n1)
    const idFirst = await idSignature(h, id, n1)
    assert.equal(idFirst.status, 200)
    assert.deepEqual(await faceSignature(h, sessionId, n2), { status: 409, body: { error: 'session_used' } }, 'for another number')
    assert.deepEqual(await idSignature(h, id, n2), { status: 409, body: { error: 'session_used' } })

    // A retry within the hour: Didit's same decision, the same signature.
    h.later(SIGNED_FOR_MS - 1)
    const faceAgain = await faceSignature(h, sessionId, n1)
    assert.deepEqual([faceAgain.status, faceAgain.body.signature], [200, signature], 'a lost answer, asked again')
    assert.deepEqual((await idSignature(h, id, n1)).body.id, idFirst.body.id)
    // The hour counts from the first signing: a retry gives no more time.
    h.later(1)
    // Didit down: had it been asked, the answer would be 502.
    h.faces.down = h.ids.down = true
    assert.deepEqual(await faceSignature(h, sessionId, n1), { status: 409, body: { error: 'session_used' } }, 'after the hour, used, before Didit is asked')
    assert.deepEqual(await idSignature(h, id, n1), { status: 409, body: { error: 'session_used' } })
    assert.deepEqual([h.faces.deleted, h.ids.deleted], [[], []], 'the sweep deletes it, not the request')
  } finally {
    await h.verifier.close()
  }
})

test('two requests for one session at once, with two numbers: one signature, the other refused', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const sessionId = await h.session(passed('erin'), n)
    const release = h.faces.hold()
    const both = [faceSignature(h, sessionId, n), faceSignature(h, sessionId, await aNumber())]
    while (h.faces.waiting < 2) await new Promise((r) => setImmediate(r))
    release()
    const statuses = (await Promise.all(both)).map((r) => r.status).sort()
    assert.deepEqual(statuses, [200, 409])
  } finally {
    await h.verifier.close()
  }
})

/** Holds the first photo `didit` is asked for till `go`, so the request that asked waits there while another runs. */
function slowPhoto(didit: FakeFaceCheck): { go: () => void; waiting: () => boolean } {
  const photo = didit.photo.bind(didit)
  let go!: () => void
  const gate = new Promise<void>((resolve) => (go = resolve))
  let calls = 0
  didit.photo = async (url: string) => {
    if (calls++ === 0) await gate
    return photo(url)
  }
  return { go, waiting: () => calls > 0 }
}

test('one session asked twice at once by its own number, as from two tabs: the one that waits gets the same signatures and the same gift, never different_face, and takes and cancels nothing', async () => {
  const h = await start({ env: { HOST_URL: 'https://host.example' } })
  try {
    const gift = base58.encode(randomBytes(32))
    // A first face check: the first ask waits for its selfie while the second is signed, which gives n its face.
    const n = await aNumber()
    const sessionId = await h.session(passed('erin'), n)
    const slow = slowPhoto(h.faces)
    const body = { sessionId, number: n.toString(), gift }
    const waiting = h.post('/face/signature', body)
    while (!slow.waiting()) await new Promise((r) => setImmediate(r))
    const signed = await h.post('/face/signature', body)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.ok(signed.body.gift.ticket)
    slow.go()
    assert.deepEqual(await waiting, signed, 'its face is the one this session gave n: the same signature, and the same ticket')

    // An ID check the same way: its hold taken once and never cancelled, and the same ticket.
    const m = await aNumber()
    const id = await h.idSession(passedId('ada', doc('Lovelace')), m)
    const slowId = slowPhoto(h.ids)
    const idBody = { sessionId: id, number: m.toString(), payment: h.paidFor.get(id), gift }
    const waitingId = h.post('/id/signature', idBody)
    while (!slowId.waiting()) await new Promise((r) => setImmediate(r))
    const signedId = await h.post('/id/signature', idBody)
    assert.equal(signedId.status, 200, JSON.stringify(signedId.body))
    assert.ok(signedId.body.gift.ticket)
    slowId.go()
    assert.deepEqual(await waitingId, signedId, 'the same signatures, and the same ticket')
    assert.equal(h.payments.state(h.paidFor.get(id)!), 'taken')
  } finally {
    await h.verifier.close()
  }
})

/** Holds the first decision `didit` is asked for till `go`, so the request that asked waits on Didit while another runs. */
function slowDecision(didit: FakeFaceCheck): { go: () => void; waiting: () => boolean } {
  const decision = didit.decision.bind(didit)
  let go!: () => void
  const gate = new Promise<void>((resolve) => (go = resolve))
  let calls = 0
  didit.decision = async (sessionId: string) => {
    if (calls++ === 0) await gate
    return decision(sessionId)
  }
  return { go, waiting: () => calls > 0 }
}

test('one session asked twice at once, the first still waiting on Didit’s decision when the second is signed: the same signatures and gift, never wrong_country, and no second face search', async () => {
  const h = await start({ env: { HOST_URL: 'https://host.example' } })
  try {
    const gift = base58.encode(randomBytes(32))
    const n = await aNumber()
    const sessionId = await h.session(passed('erin'), n)
    const slow = slowDecision(h.faces)
    const body = { sessionId, number: n.toString(), gift }
    const waiting = h.post('/face/signature', body)
    while (!slow.waiting()) await new Promise((r) => setImmediate(r))
    const signed = await h.post('/face/signature', body)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    const searched = h.faces.searched.length
    slow.go()
    assert.deepEqual(await waiting, signed, 'the same signature, and the same ticket')
    assert.equal(h.faces.searched.length, searched, 'the session holds its signature: its face is not searched again')

    const m = await aNumber()
    const id = await h.idSession(passedId('ada', doc('Lovelace')), m)
    const slowId = slowDecision(h.ids)
    const idBody = { sessionId: id, number: m.toString(), payment: h.paidFor.get(id), gift }
    const waitingId = h.post('/id/signature', idBody)
    while (!slowId.waiting()) await new Promise((r) => setImmediate(r))
    const signedId = await h.post('/id/signature', idBody)
    assert.equal(signedId.status, 200, JSON.stringify(signedId.body))
    const searchedId = h.faces.searched.length
    slowId.go()
    assert.deepEqual(await waitingId, signedId, 'the same signatures and the same ticket, not wrong_country')
    assert.equal(h.faces.searched.length, searchedId, 'no second paid face search: m holds the face the first request gave it')
    assert.equal(h.payments.state(h.paidFor.get(id)!), 'taken')
  } finally {
    await h.verifier.close()
  }
})

test('the sweep: after its hour, a session that gave a signature deleted in Didit, face or ID, keeping its face template when Didit held none of its number’s; a refused one deleted at once once the app asks, or once the sweep asks Didit an hour after it opened; any other a day after it opened, face and all', async () => {
  const h = await start()
  try {
    const [n, r, t, u] = [await aNumber(), await aNumber(), await aNumber(), await aNumber()]
    // Refused, and the app asked: a face check Declined, an ID check Declined.
    const declined = await h.session(passed('gone', { status: 'Declined' }), r)
    assert.deepEqual(await faceSignature(h, declined, r), { status: 403, body: { error: 'other' } })
    const idDeclined = await h.idSession(refusedWith(['DOCUMENT_EXPIRED'], { workflowId: ID_WORKFLOW }), r)
    assert.deepEqual(await idSignature(h, idDeclined, r), { status: 403, body: { error: 'id_unclear' } })
    // Refused, and the app never asks: a face check In Review, an ID check Declined.
    const unasked = await h.session(refusedWith(['DUPLICATED_FACE'], { status: 'In Review' }), t)
    const idUnasked = await h.idSession(refusedWith(['DUPLICATED_FACE'], { workflowId: ID_WORKFLOW }), r)
    // Unfinished, and approved but never asked about.
    const unfinished = await h.session(passed('known', { status: 'In Progress' }), u)
    assert.deepEqual(await faceSignature(h, unfinished, u), { status: 403, body: { error: 'not_approved' } })
    const lost = await h.session(passed('lost'), n)

    const signed = await face(h, 'ana', n)
    const id = await h.idSession(passedId('ana', doc('Pfeiffer')), n)
    assert.equal((await idSignature(h, id, n)).status, 200)
    assert.deepEqual([h.faces.deleted, h.ids.deleted], [[], []], 'a request deletes nothing')

    // The next sweep deletes each the app was refused, face and all, and asks Didit about none yet.
    const before = h.faces.asked + h.ids.asked
    await h.verifier.sweep()
    assert.deepEqual([h.faces.deleted, h.ids.deleted], [[declined], [idDeclined]])
    assert.equal(h.faces.asked + h.ids.asked, before, 'no question to Didit within the hour')
    assert.deepEqual([h.faces.keptFaces, h.ids.keptFaces], [[], []])

    h.later(SIGNED_FOR_MS - 1)
    await h.verifier.sweep()
    assert.deepEqual([h.faces.deleted.length, h.ids.deleted.length], [1, 1], 'nothing more within the hour')
    // An hour after they opened, the sweep asks Didit about each session open that gave no signature,
    // and deletes each it refused, face and all; and each that gave a signature goes, its hour over.
    h.later(1)
    await h.verifier.sweep()
    assert.equal(h.faces.asked + h.ids.asked, before + 4, 'each session open that gave no signature, once')
    assert.deepEqual([h.faces.deleted.toSorted(), h.ids.deleted.toSorted()], [[declined, unasked, signed.sessionId].toSorted(), [idDeclined, idUnasked, id].toSorted()])
    assert.deepEqual([h.faces.keptFaces, h.ids.keptFaces], [[signed.sessionId], []], 'keeping its face template: Didit held none of n’s, and an ID session keeping none: Didit holds n’s')
    await h.verifier.sweep()
    assert.equal(h.faces.asked + h.ids.asked, before + 4, 'asked once at the hour')
    // The app asking later gets the code the sweep read, for that number alone, with no question to Didit.
    const asked = h.faces.asked + h.ids.asked
    assert.deepEqual(await faceSignature(h, unasked, t), { status: 403, body: { error: 'known_face' } })
    assert.deepEqual(await idSignature(h, idUnasked, r), { status: 403, body: { error: 'known_face' } })
    assert.equal(h.faces.asked + h.ids.asked, asked)
    assert.equal(h.payments.state(h.paidFor.get(idUnasked)!), 'cancelled', 'its hold cancelled once the app asks with its payment')
    assert.deepEqual(await faceSignature(h, unasked, n), { status: 409, body: { error: 'session_used' } })
    assert.deepEqual(h.logs, [], 'Didit kept each face template: nothing to say')
    assert.deepEqual(await faceSignature(h, signed.sessionId, n), { status: 409, body: { error: 'session_used' } })
    assert.deepEqual(await idSignature(h, id, n), { status: 409, body: { error: 'session_used' } }, 'its hour over, forgotten')

    // A day after they opened: every other session, unfinished or never asked about, face and all.
    h.later(OPEN_FOR_MS - SIGNED_FOR_MS - 1)
    await h.verifier.sweep()
    assert.equal(h.faces.deleted.length, 3, 'not before the day is over')
    assert.equal(h.faces.asked + h.ids.asked, asked + 2, 'the two still open asked about once more, six hours after they opened')
    h.later(1)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.deleted.slice(3).toSorted(), [unfinished, lost].toSorted())
    assert.deepEqual(h.ids.deleted.toSorted(), [idDeclined, idUnasked, id].toSorted(), 'each once')
    assert.deepEqual([h.faces.keptFaces, h.ids.keptFaces], [[signed.sessionId], []], 'keeping nothing of them')
    await h.verifier.sweep()
    assert.equal(h.faces.deleted.length, 5, 'each once')
    assert.deepEqual(await faceSignature(h, unasked, t), { status: 403, body: { error: 'unknown_session' } }, 'a refusal forgotten with its day')

    // Didit not answering a deletion: the session stays for the next sweep.
    const m = await aNumber()
    const [secondOpen, piaOpen] = [await h.session(passed('lena'), m), await h.session(passed('lena'), m)]
    const later = await face(h, 'lena', m)
    h.later(SIGNED_FOR_MS)
    h.faces.deleteDown = true
    await h.verifier.sweep()
    assert.deepEqual(h.logs, ['verifier: 1 session could not be deleted in Didit, kept for the next sweep (Error)'], 'logged, without the session')
    h.faces.deleteDown = false
    await h.verifier.sweep()
    assert.equal(h.faces.deleted.at(-1), later.sessionId)

    // Didit not saying what a session came to, an hour after it opened: asked again at the next sweep.
    // m's two still open were asked at their hour, the sweep before.
    const q = await aNumber()
    const quiet = await h.session(refusedWith(['DUPLICATED_FACE']), q)
    h.later(ASK_AFTER_MS[0]!)
    h.faces.down = true
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: Didit did not say what 1 session came to, asked again at the next sweep (Error)')
    h.faces.down = false
    await h.verifier.sweep()
    assert.equal(h.faces.deleted.at(-1), quiet)

    // m's second face signature keeps no face: its first does, so m's own kept faces stay few.
    const second = await faceFrom(h, secondOpen, m)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.deepEqual([h.faces.deleted.at(-1), h.faces.keptFaces.at(-1)], [second.sessionId, later.sessionId], 'deleted, its face with it')

    // Didit deleting a session without keeping the face template it was asked to keep: logged, by
    // Didit's outcome only, and o holds no face, as after a deletion.
    h.faces.outcome = 'deleted'
    const o = await aNumber()
    const otto = await face(h, 'otto', o)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: Didit kept no face template for a deleted session (deleted)')
    h.faces.outcome = 'retained_with_user'

    // The file names a session in clear only until its day: signed within its hour, open, or refused.
    const pia = await faceFrom(h, piaOpen, m)
    const open = await h.session(passed('quinn'), await aNumber())
    const s = await aNumber()
    const payment = await h.paid(s)
    const idOpen = await h.idSession(passedId('rui', doc('Rui')), s, payment)
    await h.verifier.close()
    assertKept(h.dbPath, {
      sessions: [[signed.sessionId, n, 'face'], [id, n, 'id'], [later.sessionId, m, 'face'], [second.sessionId, m, 'face'], [otto.sessionId, o, 'face'], [pia.sessionId, m, 'face']],
      toDelete: [pia.sessionId],
      opened: [[quiet, null], [open, null], [idOpen, payment]],
      refused: [[quiet, 'known_face']],
      // A face check signed is a try, as one refused is, once a session.
      faceTries: [[r, 1], [t, 1], [n, 1], [m, 3], [o, 1]],
      payments: [[h.paidFor.get(idDeclined)!, 1, false], [h.paidFor.get(idUnasked)!, ID_TRIES, true], [h.paidFor.get(id)!, ID_TRIES, true], [payment, 1, false]],
      // One face a number, each its first signature's: n's and m's; o's, which Didit kept no template of, is no face.
      faces: [signed.sessionId, later.sessionId].map((sessionId) => h.faces.vendorData.get(sessionId)!),
      deletedFaces: [h.faces.vendorData.get(otto.sessionId)!],
      names: [[h.ids.vendorData.get(id)!, 1]],
      documents: [[h.ids.vendorData.get(id)!, 1]],
      never: [],
    })
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('what Didit says it did with a face it was asked to keep is logged only when shaped as a code, as every code from Didit or Stripe is: never its words, or what looks like a key', async () => {
  const h = await start()
  try {
    for (const [who, said] of [['uma', 'Deleted, see session 4c5c7f3a'], ['vic', 'sk_live_51Hx']]) {
      h.faces.outcome = said!
      await face(h, who!, await aNumber())
      h.later(SIGNED_FOR_MS)
      await h.verifier.sweep()
      assert.equal(h.logs.at(-1), 'verifier: Didit kept no face template for a deleted session (no code)', said)
    }
  } finally {
    await h.verifier.close()
  }
})

test('the hourly pass: each Didit user whose newest session opened 25 hours ago or more goes, every session of it with it; while Didit holds its number’s face, its other templates are purged first, then that face stays, with no user, for the days left, and is still known as the number’s; a user whose number has a signed session not yet deleted waits; Didit not answering is tried again', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const user = (k: bigint) => numberHash(key, k)
    const t0 = h.now()
    // n, an ID check signed; r, a face check refused; u, an ID check left unfinished; w, a face check signed.
    const [n, r, u, w] = [await aNumber(), await aNumber(), await aNumber(), await aNumber()]
    const ruiz = doc('Ruiz')
    assert.equal((await idSignature(h, await h.idSession(passedId('ana', ruiz), n), n)).status, 200)
    const refused = await h.session(refusedWith(['LOW_LIVENESS_SCORE']), r)
    await h.idSession(passedId('uli', doc('Uli'), { status: 'In Progress' }), u)
    await face(h, 'wim', w)
    assert.equal((await faceSignature(h, refused, r)).status, 403)
    await h.verifier.sweep()
    assert.ok(h.faces.deleted.includes(refused), 'a refused session goes at once')
    assert.equal(h.faces.deletedUsers.length, 0, 'its user, not before its 25 hours')

    // Didit not deleting w's session: it stays in the file, so w's user waits for it.
    h.faces.deleteDown = true
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    const [template] = [...h.application.templates.keys()]
    const faces = () => [...h.application.templates].map(([id, { vendorData, person }]) => [id, { vendorData, person }])
    assert.deepEqual(faces(), [[template, { vendorData: user(n), person: 'ana' }]], 'n’s session deleted, its face kept under its user')
    h.later(USER_KEPT_MS - 2 * SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.faces.deletedUsers.length, 0, 'nobody’s newest session opened 25 hours ago yet')

    // Didit keeping a second template of n’s, which a number never needs; Didit not answering its
    // purge: n's user waits, and no template of n's is kept with no user.
    const extra = randomUUID()
    h.application.templates.set(extra, { vendorData: user(n), person: 'ana', expiresAt: h.now() + FACE_KEPT_MS })
    h.later(SIGNED_FOR_MS)
    h.faces.purgeDown = true
    await h.verifier.sweep()
    assert.equal(h.now() - t0, USER_KEPT_MS)
    assert.deepEqual(h.faces.deletedUsers.toSorted(), [r, u].map(user).toSorted(), 'n waits for its purge; w waits: its signed session is not yet deleted')
    assert.equal(h.logs.at(-1), 'verifier: 1 Didit user could not be deleted, tried again in an hour (Error)')
    assert.deepEqual(faces(), [[template, { vendorData: user(n), person: 'ana' }], [extra, { vendorData: user(n), person: 'ana' }]])
    h.faces.purgeDown = false
    h.later(USERS_EVERY_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.deletedUsers.toSorted(), [n, r, u].map(user).toSorted())
    assert.deepEqual(h.faces.keptUsers, [user(n)], 'n’s face kept, as Didit holds it; r’s and u’s users go with all they hold')
    assert.deepEqual(h.faces.keepDays, [keepDays(faceUntil(t0), h.now())], 'for the days left till its day')
    assert.deepEqual(faces(), [[template, { vendorData: null, person: 'ana' }]], 'under no user, the one the file knows; the other purged first')
    assert.deepEqual(h.application.purged, [extra])
    assert.deepEqual([...h.application.users.keys()], [user(w)])
    assert.equal([...h.application.held.values()].some((owner) => owner !== user(w)), false, 'every session of theirs with them')

    // w’s session deleted, keeping its face; within the hour, no pass; then its user, keeping it too.
    h.faces.deleteDown = false
    h.later(60_000)
    await h.verifier.sweep()
    assert.equal(h.faces.deletedUsers.includes(user(w)), false)
    h.later(USERS_EVERY_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.read, [n, r, u, w, n, w, w].map(user), 'each old user read again just before it goes or waits, each hour')
    assert.deepEqual(h.faces.keptUsers, [user(n), user(w)])
    assert.deepEqual([...h.application.users.keys()], [])

    // n’s face, with no user, is still n’s: the session’s own list names it by the template the file keeps.
    const k = await aNumber()
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('ana', { ...ruiz, document_number: 'RZ0000002' }), k), k), { status: 403, body: { error: 'known_person' } }, 'another number, her face and her name')
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('bob', doc('Bob')), n), n), { status: 403, body: { error: 'different_face' } }, 'n, another face')
    assert.equal((await idSignature(h, await h.idSession(passedId('ana', doc('Ruiz', { issuing_state: 'IRL', document_number: 'RZ0000003' })), n), n)).status, 200, 'n, her own')
    assert.deepEqual(await h.post('/face/session', { number: n.toString() }), { status: 409, body: { error: 'face_kept' } }, 'and n opens no face check while Didit keeps its face')

    // Didit not deleting a user, or not listing them: logged, without a user, and tried again.
    const x = await aNumber()
    await h.session(passed('xia', { status: 'In Progress' }), x)
    h.later(USER_KEPT_MS)
    h.faces.usersDown = true
    await h.verifier.sweep()
    assert.deepEqual([...h.application.users.keys()].toSorted(), [k, n, x].map(user).toSorted())
    assert.equal(h.logs.at(-1), 'verifier: 3 Didit users could not be deleted, tried again in an hour (Error)')
    h.faces.usersDown = false
    h.faces.listDown = true
    h.later(USERS_EVERY_MS)
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: Didit did not list its users, asked again at the next sweep (Error)')
    h.faces.listDown = false
    h.later(60_000)
    await h.verifier.sweep()
    assert.ok(h.faces.deletedUsers.includes(user(x)), 'the next sweep lists them again')
    assert.deepEqual([...h.application.users.keys()], [])
  } finally {
    await h.verifier.close()
  }
})

test('the hourly pass reads each Didit user again, and asks the file again, just before it goes: a check opened after the list, or a signature given after Didit’s read, keeps the user; a template Didit keeps beside the face unasked is kept by its id and purged at the next sweep', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const user = (k: bigint) => numberHash(key, k)
    const t0 = h.now()
    // a, b and c: an ID check each, their faces kept on their Didit users an hour on.
    const [a, b, c] = [await aNumber(), await aNumber(), await aNumber()]
    for (const [k, who] of [[a, 'abe'], [b, 'bea'], [c, 'cal']] as const) assert.equal((await idSignature(h, await h.idSession(passedId(who, doc(who)), k), k)).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    // b's next check, opened an hour before the pass; Didit's own answer for b's user lags, still at b's first check.
    h.later(USER_KEPT_MS - 2 * SIGNED_FOR_MS)
    const late = await h.idSession(passedId('bea', doc('bea', { issuing_state: 'IRL', document_number: 'BEA0002' })), b)
    h.application.users.set(user(b), t0)
    h.later(SIGNED_FOR_MS)
    const extra = randomUUID()
    h.faces.meanwhile = async (call, vendorData) => {
      // a's person opens an ID check once Didit has listed its users.
      if (call === 'list') await h.idSession(passedId('abe', doc('abe'), { status: 'In Progress' }), a)
      // b's check gives its signature once Didit has read b's user again.
      if (call === 'user' && vendorData === user(b)) assert.equal((await idSignature(h, late, b)).status, 200)
      // Didit keeps a second template on c's user after the verifier listed them.
      if (call === 'deleteUser' && vendorData === user(c)) h.application.templates.set(extra, { vendorData: user(c), person: 'cal', expiresAt: h.now() + FACE_KEPT_MS })
    }
    await h.verifier.sweep()
    h.faces.meanwhile = undefined
    assert.deepEqual(h.logs.filter((line) => line.includes('could not')), [], 'each step in `meanwhile` went through')
    assert.deepEqual(h.faces.deletedUsers, [user(c)], 'a’s user is younger than the list said, and b’s number has a signed session not yet deleted: both wait')
    assert.ok(h.application.users.has(user(a)) && h.application.users.has(user(b)))
    assert.ok(h.application.held.has(late), 'b’s session, signed, still in Didit for its hour')
    // c's face kept, and the template Didit kept beside it, with no user, kept by its id, purged at the next sweep.
    assert.deepEqual([...h.application.templates.values()].filter((t) => t.person === 'cal').map((t) => t.vendorData), [null, null])
    h.faces.purgeDown = true
    h.later(60_000)
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: 1 face template Didit kept unasked could not be purged, tried again at the next sweep (Error)')
    h.faces.purgeDown = false
    h.later(60_000)
    await h.verifier.sweep()
    assert.deepEqual(h.application.purged, [extra])
    assert.deepEqual([...h.application.templates.values()].filter((t) => t.person === 'cal').length, 1, 'c keeps one template')
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('cal', doc('cal', { issuing_state: 'IRL', document_number: 'CAL0002' })), c), c).then((r) => r.status), 200, 'still known as c’s')
  } finally {
    await h.verifier.close()
  }
})

test('a face is held only while Didit keeps its template: one kept fewer days than asked ends on the day Didit said, and a session deleted keeping none, or gone already, leaves none; such a number counts as one whose face was deleted, a national number telling a namesake apart, its copies kept their five years, and its next check keeps its face again, till the first one’s date', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const user = (k: bigint) => numberHash(key, k)
    const t0 = h.now()
    const ana = (over: Record<string, string> = {}) => doc('Ruiz', { first_name: 'Ana', date_of_birth: '1990-05-12', personal_number: 'NAT0001', ...over })
    const ask = async (read: Record<string, string>, who: string, k?: bigint) => {
      const number = k ?? (await aNumber())
      const res = await idSignature(h, await h.idSession(passedId(who, { ...read, document_number: `D${number.toString(16).slice(0, 12)}` }), number), number)
      return [res.status, res.body.error ?? null]
    }
    // n, Ana: Didit keeps her face ten days, whatever it is asked.
    const n = await aNumber()
    assert.deepEqual(await ask(ana(), 'ana', n), [200, null])
    h.ids.retention = h.faces.retention = 10
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.ids.keepDays, [keepDays(faceUntil(t0), h.now())], 'asked for the days left till its day')
    h.later(USER_KEPT_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.keptUsers, [user(n)])
    const [{ expiresAt }] = [...h.application.templates.values()]
    // Till the day Didit said: held, so Didit names her face, and n opens no face check.
    h.later(expiresAt - h.now() - 1)
    assert.deepEqual(await ask(ana({ personal_number: '' }), 'ana'), [403, 'known_person'])
    assert.deepEqual(await h.post('/face/session', { number: n.toString() }), { status: 409, body: { error: 'face_kept' } })
    // On it, Didit purged it: n holds no face, as after a deletion.
    h.later(1)
    assert.equal(h.application.live().length, 0)
    assert.deepEqual(await h.post('/delete', { number: n.toString() }), { status: 409, body: { error: 'nothing_to_delete' } })
    assert.deepEqual(await ask(ana({ personal_number: '' }), 'ana'), [403, 'known_name'], 'no face to compare: a match alone')
    assert.deepEqual(await ask(ana({ personal_number: 'NAT0002' }), 'eva'), [200, null], 'another national number on an ID of the same country and type: two people')
    // n's next check keeps its face again, till the first one's date. A moment after eva's, so the
    // sweep, which goes by when each was signed, reaches n's session last: at the same moment the order
    // was by chance, and eva's new face, five years from now, could come last.
    h.later(1)
    assert.deepEqual(await ask(ana({ issuing_state: 'IRL' }), 'ana', n), [200, null])
    h.ids.retention = h.faces.retention = undefined
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.ids.keepDays.at(-1), keepDays(faceUntil(t0), h.now()))
    assert.deepEqual(await ask(ana({ personal_number: '' }), 'ana'), [403, 'known_person'], 'held again')

    // m: Didit keeps no template of m's session; o: its session is gone from Didit when the sweep comes,
    // as when its Didit user went meanwhile. Each holds no face.
    const [m, o] = [await aNumber(), await aNumber()]
    const lena = (over: Record<string, string> = {}) => doc('Lena', { first_name: 'Lena', date_of_birth: '1985-02-03', ...over })
    const otto = (over: Record<string, string> = {}) => doc('Otto', { first_name: 'Otto', date_of_birth: '1980-07-09', ...over })
    assert.deepEqual(await ask(lena(), 'lena', m), [200, null])
    const gone = await h.idSession(passedId('otto', otto()), o)
    assert.equal((await idSignature(h, gone, o)).status, 200)
    h.application.held.delete(gone)
    h.ids.outcome = 'deleted'
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    h.ids.outcome = 'retained_with_user'
    assert.deepEqual(h.logs.slice(-2).toSorted(), ['verifier: Didit kept no face template for a deleted session (deleted)', 'verifier: Didit kept no face template for a deleted session (gone)'])
    assert.deepEqual(await ask(lena(), 'lia'), [403, 'known_name'])
    assert.deepEqual(await ask(otto(), 'oz'), [403, 'known_name'])
    for (const k of [m, o]) assert.equal((await h.post('/face/session', { number: k.toString() })).status, 201, 'a face check opens: Didit keeps no face of it')

    // Five years after Didit first kept each, the copies go, as for a face deleted.
    h.later(faceUntil(t0) - h.now())
    await h.verifier.sweep()
    assert.deepEqual(await ask(ana({ personal_number: '' }), 'ana'), [200, null], 'n’s copy gone with its date')
  } finally {
    await h.verifier.close()
  }
})

test('the scrambled copy: an ID check whose first name, first last name and birth date match another number’s copy is refused, known_person, when the session’s own list names its face, from any country, or known_name when its person deleted that face; a stranger who shares them, and the same number again, pass', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const [a, b, c, d, e] = [await aNumber(), await aNumber(), await aNumber(), await aNumber(), await aNumber()]
    const ada = doc('Lovelace')
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', ada), a), a)).status, 200)

    // Another seed of hers, b: Didit names her face, in the session signed for a. Refused, its payment ended at once, as no try can pass.
    const again = await h.idSession(passedId('ada', ada), b)
    assert.deepEqual(await idSignature(h, again, b), { status: 403, body: { error: 'known_person' } })
    assert.equal(h.payments.state(h.paidFor.get(again)!), 'cancelled')
    // Her ID from a second country, another type, a second given and family name, its own numbers: the same first name, first last name and birth date, and her face.
    const abroad = doc('Lovelace Byron', { first_name: 'Ada Augusta', issuing_state: 'IRL', document_type: 'Identity Card', personal_number: '1234567TA', document_number: 'CD7654321' })
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('ada', abroad), b), b), { status: 403, body: { error: 'known_person' } })
    assert.deepEqual((await signatureBack(h, b)).body.id, [], 'b holds no ID signature')
    // Kept as refused, so the sweep deletes the session in Didit at once.
    await h.verifier.sweep()
    assert.ok(h.ids.deleted.includes(again))

    // A stranger who shares her details: Didit names no face of a's, so c gets its signature, and both are kept; her ID has its own number.
    assert.equal((await idSignature(h, await h.idSession(passedId('eve', { ...ada, document_number: 'EV1234567' }), c), c)).status, 200)
    // a adding another ID: always fine, whatever Didit names.
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', abroad), a), a)).status, 200)

    // Two checks of one person at once, under two numbers, each list naming the other's session: one passes,
    // as the other's owners are read in the queue, once the first session is signed.
    const [f, g] = [await aNumber(), await aNumber()]
    const zoe = doc('Zed', { first_name: 'Zoe' })
    const fs = await h.idSession(passedId('zoe', zoe), f)
    const gs = await h.idSession(passedId('zoe', zoe), g)
    assert.deepEqual((await Promise.all([idSignature(h, fs, f), idSignature(h, gs, g)])).map((r) => r.status).sort(), [200, 403])

    // a deletes her face: Didit holds none of hers, and the file keeps that she deleted it...
    assert.equal((await h.post('/delete', { number: a.toString() })).status, 200)
    assert.ok(h.faces.deletedUsers.includes(numberHash(key, a)))
    // ...so a match alone refuses d, whose face Didit names as nobody's, though c, the stranger, was never matched: its own numbers, and none national,
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace', { document_number: 'DL0000001' })), d), d), { status: 403, body: { error: 'known_name' } })
    // her own ID's numbers, a document already counted, come first,
    assert.deepEqual(await idSignature(h, await h.idSession(passedId('ada', abroad), d), d), { status: 403, body: { error: 'known_document' } })
    // and one that does not match passes: another birth date.
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace', { date_of_birth: '1990-04-02', document_number: 'LB1990402' })), e), e)).status, 200)

    // Each number with an ID signature keeps its copy of who the person is: a's two IDs, one row, as they give the same three details; c's, e's, and one of f's and g's.
    await h.verifier.close()
    const db = new DatabaseSync(h.dbPath, { readOnly: true })
    const rows = db.prepare("SELECT owner, count(*) AS n FROM copies WHERE kind = 'name' GROUP BY owner").all().map((r) => [Buffer.from(r.owner as Uint8Array).toString('hex'), r.n as number] as const)
    db.close()
    const passedOne = [f, g].find((k) => rows.some(([owner]) => owner === numberHash(key, k)))!
    assert.deepEqual(new Map(rows), new Map([[numberHash(key, a), 1], [numberHash(key, c), 1], [numberHash(key, passedOne), 1], [numberHash(key, e), 1]]))
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('the match rule: a match of the copy is refused while Didit holds the earlier face and the session’s own list names it, a different face passes; once its person deleted the face, known_name, unless a national number tells them apart; a changed name matches nothing; a number that holds an ID signature is never refused; the face check is open to a person refused the ID check', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const face = (k: bigint) => numberHash(key, k)
    const ana = (over: Record<string, string> = {}) => doc('Ruiz Peña', { first_name: 'Ana Sofía', date_of_birth: '1990-05-12', issuing_state: 'MEX', ...over })
    const passport = (over: Record<string, string> = {}) => doc('RUIZ', { first_name: 'ANA', date_of_birth: '1990-05-12', issuing_state: 'ESP', document_type: 'Passport', ...over })
    // Each check's document its own number, so no check here is refused for a known document; `who` is the person its selfie shows.
    const check = async (read: Record<string, string>, who: string) => {
      const k = await aNumber()
      const res = await idSignature(h, await h.idSession(passedId(who, { ...read, document_number: `D${k.toString(16).slice(0, 12)}` }), k), k)
      return [res.status, res.body.error ?? null, k] as const
    }
    const status = async (read: Record<string, string>, who: string) => (await check(read, who)).slice(0, 2)
    const REFUSED = [403, 'known_person']
    const PASSED = [200, null]

    // The earlier person, n, Ana; Didit holds her face, in the session signed for n.
    const [, , n] = await check(ana(), 'ana')
    assert.deepEqual(await status(passport(), 'ana'), REFUSED, 'Didit names her face: the same face, from another country')
    assert.deepEqual(await status(passport(), 'bo'), PASSED, 'a different face: a stranger with the same name and birth date')
    // Another first name, first last name or birth date matches nothing, though Didit names her face.
    for (const other of [passport({ first_name: 'ANIA' }), passport({ last_name: 'RUIS' }), passport({ date_of_birth: '1990-05-13' })]) assert.deepEqual(await status(other, 'ana'), PASSED, JSON.stringify(other))
    // A changed name matches no copy: her face is never compared, and she gets a second ID signature.
    assert.deepEqual(await status(passport({ last_name: 'PENA RUIZ' }), 'ana'), PASSED)

    // Didit's own list is the bar: a face it names counts, however like it says it is.
    const bea = doc('Ortiz', { first_name: 'Bea', date_of_birth: '1985-02-03' })
    await check(bea, 'bea')
    h.faces.likeness = 71
    assert.deepEqual(await status(bea, 'bea'), REFUSED, 'named, at 71')
    h.faces.likeness = SAME

    // She deletes her face: Didit holds none of n's; the file keeps that she deleted it.
    assert.equal((await h.post('/delete', { number: n.toString() })).status, 200)
    assert.ok(h.faces.deletedUsers.includes(face(n)))
    // Refused with no face to compare, whatever the new ID shows besides the name and the birth date, and whoever the person is:
    // her ID showed no national number, so none tells them apart.
    const NAME = [403, 'known_name']
    assert.deepEqual(await status(passport(), 'cy'), NAME, 'a match')
    assert.deepEqual(await status(ana({ personal_number: 'ANOTHER', document_number: 'OTHER1' }), 'cy'), NAME, 'another number on the new ID makes no difference')
    // The match is of the name and the birth date alone: another of either passes.
    assert.deepEqual(await status(passport({ date_of_birth: '1990-05-13' }), 'cy'), PASSED)
    assert.deepEqual(await status(passport({ last_name: 'PENA RUIZ' }), 'cy'), PASSED, 'a changed name')

    // A person refused the ID check can still get a face signature: the face check compares faces, and Didit holds none of theirs.
    const k = await aNumber()
    const refused = await h.idSession(passedId('dee', passport()), k)
    assert.deepEqual(await idSignature(h, refused, k), { status: 403, body: { error: 'known_name' } })
    assert.equal((await faceCheck(h, passed('dee'), k)).status, 200)

    // A number that holds an ID signature is never refused, whatever matches: her own passport, an added ID.
    const added = await h.idSession(passedId('ana', passport()), n)
    assert.equal((await idSignature(h, added, n)).status, 200, 'her own copy matches, and her face is deleted: still not refused')
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('a national number tells a namesake from a person who deleted their face: two IDs of one country and one type with different national numbers are two people, both kept, on either way; the same national number is a document already counted; anything else is refused, known_name, a try that ends no payment', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const card = (over: Record<string, string> = {}) => doc('Ruiz Peña', { first_name: 'Ana Sofía', date_of_birth: '1990-05-12', issuing_state: 'MEX', document_type: 'Identity Card', ...over })
    const ask = async (read: Record<string, string>, k?: bigint) => {
      const n = k ?? (await aNumber())
      // A person of their own each time, so no check is refused as another's face.
      const res = await idSignature(h, await h.idSession(passedId(randomUUID(), read), n), n)
      return [res.status, res.body.error ?? null]
    }
    const deleteFace = async (n: bigint) => {
      assert.equal((await h.post('/delete', { number: n.toString() })).status, 200)
      assert.ok(h.faces.deletedUsers.includes(numberHash(key, n)))
    }
    const NAME = [403, 'known_name']
    const PASSED = [200, null]

    // Ana's ID card shows her national number; she deletes her face.
    const ana = await aNumber()
    assert.deepEqual(await ask(card({ personal_number: 'RUPA900512MDFZXN09', document_number: 'IDMEX0000001' }), ana), PASSED)
    await deleteFace(ana)

    // Another Ana, her card of the same country and type showing another national number: two people, both kept.
    const other = await aNumber()
    assert.deepEqual(await ask(card({ personal_number: ' RUPA900512MDFZXN07 ', document_number: 'IDMEX0000002' }), other), PASSED)
    // The same national number on another card: a document already counted, whatever else differs.
    assert.deepEqual(await ask(card({ personal_number: 'RUPA900512MDFZXN09', document_number: 'IDMEX0000003' })), [403, 'known_document'])
    // Nothing tells them apart: no national number, another country, or another type of ID.
    assert.deepEqual(await ask(card({ document_number: 'IDMEX0000004' })), NAME, 'no national number')
    assert.deepEqual(await ask(card({ personal_number: '   ', document_number: 'IDMEX0000005' })), NAME, 'a national number of spaces is none')
    assert.deepEqual(await ask(card({ issuing_state: 'GTM', personal_number: 'GT1234', document_number: 'GT0000006' })), NAME, 'another country')
    assert.deepEqual(await ask(card({ document_type: 'Passport', personal_number: 'RUPA900512MDFZXN05', document_number: 'G00000007' })), NAME, 'another type')

    // A try like any other, so the app says another ID may pass: the hold stays, and the next session on the same payment, a card with a national number, passes.
    const k = await aNumber()
    const payment = await h.paid(k)
    const bare = await h.idSession(passedId('kay', card({ document_number: 'IDMEX0000008' })), k, payment)
    assert.deepEqual(await idSignature(h, bare, k), { status: 403, body: { error: 'known_name' } })
    assert.equal(h.payments.state(payment), 'held', 'the hold stays')
    const shown = await h.idSession(passedId('kay', card({ personal_number: 'RUPA900512MDFZXN03', document_number: 'IDMEX0000009' })), k, payment)
    assert.equal((await idSignature(h, shown, k)).status, 200)
    assert.equal(h.payments.state(payment), 'taken')

    // The strong way follows the same rule: Juan's Argentine card, then his face deleted.
    const dni = (over: Record<string, string>) => argentine('Quiroga', { first_name: 'Juan', date_of_birth: '1985-01-02', ...over })
    const juan = await aNumber()
    assert.deepEqual(await ask(dni({ personal_number: '20-11111111-3', document_number: 'AR11111111' }), juan), PASSED)
    await deleteFace(juan)
    const strong = async (read: Record<string, string>) => {
      const n = await aNumber()
      return [n, (await idSignature(h, await h.idSession(passedStrong(randomUUID(), read), n), n)).body.error ?? null] as const
    }
    const [juan2, passed2] = await strong(dni({ personal_number: '20-22222222-3', document_number: 'AR22222222' }))
    assert.equal(passed2, null, 'another national number: two people')
    assert.equal((await strong(dni({ document_number: 'AR33333333' })))[1], 'known_name', 'none')

    // Each mark is its own number's, one each for those signed with a national number, no two alike.
    await h.verifier.close()
    const db = new DatabaseSync(h.dbPath, { readOnly: true })
    const marks = db.prepare("SELECT owner, value FROM copies WHERE kind = 'personal'").all()
    db.close()
    const hex = (bytes: unknown) => Buffer.from(bytes as Uint8Array).toString('hex')
    assert.deepEqual(marks.map((r) => hex(r.owner)).sort(), [ana, other, k, juan, juan2].map((n) => numberHash(key, n)).sort())
    assert.equal(new Set(marks.map((r) => hex(r.value))).size, 5)
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('a face deleted: POST /delete deletes it at once, its Didit user with every session of it, then its template purged by its id, the signatures and scrambled copies kept, and POST /signature says so for 90 days; nothing undoes it', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const day = (at: number) => new Date(at).toISOString().slice(0, 10)
    const n = await aNumber()
    const mine = numberHash(key, n)
    const ask = (path: string, k = n) => h.post(path, { number: k.toString() })
    // Nothing to delete for a number with no signature; a body of anything else refused; no route undoes a deletion.
    assert.deepEqual(await ask('/delete'), { status: 409, body: { error: 'nothing_to_delete' } })
    assert.deepEqual(await h.post('/delete', { number: n.toString(), now: true }), { status: 400, body: { error: 'bad_request' } })
    assert.deepEqual(await h.post('/delete', { number: '-1' }), { status: 400, body: { error: 'bad_number' } })
    assert.deepEqual(await ask('/delete/undo'), { status: 404, body: { error: 'not_found' } })

    const signed = await face(h, 'ada', n)
    const idSession = await h.idSession(passedId('ada', doc('Lovelace')), n)
    const id = await idSignature(h, idSession, n)
    assert.equal(id.status, 200)
    // A day on, Didit keeps n's face: its Didit user went in the hourly pass, its face kept with no user.
    h.later(USER_KEPT_MS)
    await h.verifier.sweep()
    const [template] = [...h.application.templates.keys()]
    assert.deepEqual([...h.application.templates.values()].map(({ vendorData, person }) => ({ vendorData, person })), [{ vendorData: null, person: 'ada' }])
    assert.deepEqual([h.faces.keptUsers, h.application.purged], [[mine], []], 'nothing purged before it is asked')
    // A session of n's that the verifier does not know of, as one opened by hand, made its Didit user again; and one of someone else's.
    const unknown = randomUUID()
    const theirs = randomUUID()
    for (const [sessionId, vendorData, who] of [[unknown, mine, 'ada'], [theirs, 'b'.repeat(64), 'bob']] as const) {
      h.faces.sessions.set(sessionId, passed(who, { vendorData }))
      h.application.held.set(sessionId, vendorData)
      h.application.users.set(vendorData, h.now())
    }
    // Deleted with the request: done, that day.
    assert.deepEqual(await ask('/delete'), { status: 200, body: { deletion: { state: 'done', doneOn: day(h.now()) } } })
    assert.deepEqual(h.application.purged, [template], 'its template purged, by its id')
    assert.equal(h.faces.deletedUsers.at(-1), mine)
    assert.deepEqual(h.faces.keptUsers, [mine], 'its user deleted keeping nothing')
    assert.deepEqual([h.application.held.has(unknown), h.application.held.has(theirs)], [false, true], 'every session of n with it, and nobody else’s')
    assert.equal(h.application.templates.size, 0)
    await h.verifier.sweep()
    assert.equal(h.faces.deletedUsers.filter((user) => user === mine).length, 2, 'once, besides the hourly pass: the sweep finds nothing left to run')
    const back = (await signatureBack(h, n)).body
    assert.deepEqual([back.face, back.id], [own(signed.signature), [own(id.body.id)]], 'the signatures stay')
    assert.deepEqual(back.deletion, { state: 'done', doneOn: day(h.now()) })
    assert.deepEqual(await ask('/delete'), { status: 409, body: { error: 'nothing_to_delete' } }, 'asked again: nothing left')

    // Its next check, an ID check, as its free face check is used, keeps a template again: Didit holds none of n's.
    const next = await h.idSession(passedId('ada', doc('Lovelace')), n)
    assert.equal((await idSignature(h, next, n)).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.ids.keptFaces.at(-1), next)

    // Didit not answering a user's deletion, or a purge: the answer says it is asked, logged without
    // the number, and the sweep finishes it.
    const m = await aNumber()
    const bob = await face(h, 'bob', m)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    h.faces.usersDown = true
    assert.deepEqual(await ask('/delete', m), { status: 200, body: { deletion: { state: 'requested', runsOn: day(h.now()) } } })
    h.faces.usersDown = false
    h.faces.purgeDown = true
    h.later(60_000)
    await h.verifier.sweep()
    assert.equal((await signatureBack(h, m)).body.deletion.state, 'requested')
    assert.deepEqual(h.logs, [
      'verifier: a face deletion could not be finished in Didit, tried again at the next sweep (Error)',
      'verifier: 1 face deletion could not be finished in Didit, tried again at the next sweep (Error)',
    ])
    h.faces.purgeDown = false
    await h.verifier.sweep()
    assert.equal(h.faces.deletedUsers.at(-1), numberHash(key, m))
    assert.equal([...h.application.templates.values()].some((t) => t.person === 'bob'), false)
    assert.equal((await signatureBack(h, m)).body.deletion.state, 'done')

    // A deletion kept with a later day runs at the next sweep all the same: none waits.
    const p = await aNumber()
    const cy = await face(h, 'cy', p)
    h.verifier.store.deleteFaceNow(numberHash(key, p), h.now() + 28 * OPEN_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.faces.deletedUsers.at(-1), numberHash(key, p))
    assert.equal((await signatureBack(h, p)).body.deletion.state, 'done')

    // 90 days after it ran, the deletion is forgotten; and every payment, 30 days after its first session.
    h.later(DELETED_KEPT_MS)
    await h.verifier.sweep()
    assert.equal((await signatureBack(h, n)).body.deletion, null)
    await h.verifier.close()
    assertKept(h.dbPath, {
      sessions: [[signed.sessionId, n, 'face'], [idSession, n, 'id'], [next, n, 'id'], [bob.sessionId, m, 'face'], [cy.sessionId, p, 'face']],
      faceTries: [[n, 1], [m, 1], [p, 1]],
      // n's new face, held again; m's and p's, deleted, kept so for good; the deletions, and the payment, forgotten.
      faces: [mine],
      deletedFaces: [numberHash(key, m), numberHash(key, p)],
      names: [[mine, 1]],
      documents: [[mine, 1]],
      never: [],
    })
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('a person who deletes their face and makes a new seed takes the free face check again as a new person, and passes: Didit holds nothing of that face, kept with no user, on its Didit user, or not kept yet', async () => {
  const h = await start()
  try {
    // A day on, an hour on, or in its hour: the face kept with no user, on its Didit user, or still in its session.
    let pending = ''
    for (const wait of [USER_KEPT_MS, SIGNED_FOR_MS, 0]) {
      const who = `carlos-${wait}`
      const old = await aNumber()
      const first = await face(h, who, old)
      if (wait === 0) pending = first.sessionId
      h.later(wait)
      await h.verifier.sweep()
      assert.equal((await h.post('/delete', { number: old.toString() })).body.deletion.state, 'done')
      // Nothing of that face is left at Didit for its face workflow to find.
      assert.equal([...h.application.templates.values()].some((t) => t.person === who), false, `${wait}: no template`)
      assert.deepEqual(h.faces.listed(passed(who)), [], `${wait}: no face listed like it`)
      // A new seed, a new number: its free face check passes, and its face is the one kept now.
      const fresh = await aNumber()
      assert.equal((await faceCheck(h, passed(who), fresh)).status, 200, `${wait}: passes`)
      assert.equal((await signatureBack(h, fresh)).body.faceTriesLeft, 0)
    }
    // The session deleted with its user, in its hour, keeps no face at the end of that hour.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.faces.keptFaces.includes(pending), false)
  } finally {
    await h.verifier.close()
  }
})

test('a face deleted as the hourly pass keeps its template with no user: the template’s id is read once its Didit user is gone, so it is purged, never left at Didit', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const n = await aNumber()
    const vd = numberHash(derived(secret.bytes, 'vendor-data'), n)
    await face(h, 'eve', n)
    // In its hour the file knows no template; as Didit takes the request's user deletion, the hourly
    // pass has just kept one with no user, its id in the file first, as the pass keeps it.
    const template = randomUUID()
    h.faces.meanwhile = async (call) => {
      if (call !== 'deleteUser') return
      h.faces.meanwhile = undefined
      h.application.templates.set(template, { vendorData: null, person: 'eve', expiresAt: h.now() + OPEN_FOR_MS })
      h.verifier.store.setTemplate(vd, template, null)
    }
    assert.equal((await h.post('/delete', { number: n.toString() })).body.deletion.state, 'done')
    assert.deepEqual(h.application.purged, [template])
    assert.equal(h.application.templates.size, 0)
  } finally {
    await h.verifier.close()
  }
})

test('a face’s five years over, on their UTC day: its template, its number’s scrambled copy and its row all go together, tried again if Didit does not answer; a match of them is then no match', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const [n, m] = [await aNumber(), await aNumber()]
    const first = await h.idSession(passedId('ada', doc('Lovelace')), n)
    const signedAt = h.now()
    assert.equal((await idSignature(h, first, n)).status, 200)
    // The file keeps the day the years end, never the time the face was kept: the start of that UTC day, up to a day early.
    const until = faceUntil(signedAt)
    assert.equal(until % OPEN_FOR_MS, 0)
    assert.ok(until <= signedAt + FACE_KEPT_MS && until > signedAt + FACE_KEPT_MS - OPEN_FOR_MS)
    const kept = new DatabaseSync(h.dbPath, { readOnly: true })
    assert.deepEqual(kept.prepare('SELECT until FROM faces').all().map((r) => r.until), [until])
    kept.close()
    const copies = () => {
      const db = new DatabaseSync(h.dbPath, { readOnly: true })
      try {
        return [db.prepare('SELECT count(*) AS n FROM copies').get()!.n, db.prepare('SELECT count(*) AS n FROM faces').get()!.n]
      } finally {
        db.close()
      }
    }
    assert.deepEqual(copies(), [2, 1], 'a copy of who the person is, one of the document’s number, and a face')
    h.later(until - h.now() - 1)
    await h.verifier.sweep()
    // Its Didit user went in the hourly pass, keeping its face till its day: a day at least.
    assert.deepEqual([h.faces.keptUsers, h.faces.keepDays.at(-1)], [[numberHash(key, n)], 1])
    const [template] = [...h.application.templates.keys()]
    assert.deepEqual(h.application.purged, [], 'not before')
    assert.deepEqual(copies(), [2, 1])
    // Till then a match of n's copy, the search finding n's face, is refused.
    const before = await h.idSession(passedId('ada', doc('Lovelace')), m)
    assert.deepEqual(await idSignature(h, before, m), { status: 403, body: { error: 'known_person' } })
    h.later(1)
    h.faces.purgeDown = true
    await h.verifier.sweep()
    assert.deepEqual(h.logs, ['verifier: 1 face past its five years could not be purged in Didit, tried again at the next sweep (Error)'])
    assert.deepEqual(copies(), [2, 1], 'the copies stay while its template does')
    h.faces.purgeDown = false
    await h.verifier.sweep()
    await h.verifier.sweep()
    assert.deepEqual(h.application.purged, [template], 'once')
    assert.deepEqual(copies(), [0, 0], 'its copies and its row go with its template')
    // The same check now: there is no copy of n's to match, and m gets its signature.
    const later = await h.idSession(passedId('ada', doc('Lovelace')), m)
    assert.equal((await idSignature(h, later, m)).status, 200)
    await h.verifier.close()
    // m's face and copy kept, as Didit held none of m's; n's gone, its signatures kept.
    assertKept(h.dbPath, {
      sessions: [[first, n, 'id'], [later, m, 'id']],
      toDelete: [later],
      // The refused check, deleted in Didit at once and its code kept till its day.
      opened: [[before, null]],
      refused: [[before, 'known_person']],
      payments: [[h.paidFor.get(later)!, ID_TRIES, true], [h.paidFor.get(before)!, ID_TRIES, true]],
      faces: [numberHash(key, m)],
      names: [[numberHash(key, m), 1]],
      documents: [[numberHash(key, m), 1]],
      never: [],
    })
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('a face kept again after its person deleted it keeps the first one’s date: five years after Didit first kept a face, its template, its copies and its row go, as the consent says', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const n = await aNumber()
    const vd = numberHash(derived(secret.bytes, 'vendor-data'), n)
    const until = faceUntil(h.now())
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace')), n), n)).status, 200)
    const kept = () => {
      const db = new DatabaseSync(h.dbPath, { readOnly: true })
      try {
        return { faces: db.prepare('SELECT until, deleted FROM faces').all().map((r) => [r.until, r.deleted]), copies: db.prepare('SELECT count(*) AS n FROM copies').get()!.n }
      } finally {
        db.close()
      }
    }
    assert.deepEqual(kept(), { faces: [[until, 0]], copies: 2 })
    // Its session's hour over, Didit keeps its template; deleted by its person, its template and Didit's user go at once, the date stays.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal((await h.post('/delete', { number: n.toString() })).status, 200)
    assert.deepEqual([h.faces.deletedUsers, h.application.purged.length, h.application.templates.size], [[vd], 1, 0])
    assert.deepEqual(kept(), { faces: [[until, 1]], copies: 2 })
    // Its next check, a month on, keeps a face again, held till the first one's date, not five years from now.
    h.later(30 * OPEN_FOR_MS)
    const again = await h.idSession(passedId('ada', doc('Lovelace', { issuing_state: 'IRL' })), n)
    assert.equal((await idSignature(h, again, n)).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal(h.ids.keptFaces.at(-1), again)
    assert.ok(faceUntil(h.now()) > until)
    assert.deepEqual(kept(), { faces: [[until, 0]], copies: 3 })
    // At that date, all of it goes: its template, its copies and its row; and its Didit user, its last check long over, in the hourly pass.
    h.later(until - h.now())
    for (let i = 0; i < 2; i++) await h.verifier.sweep()
    assert.deepEqual([h.application.purged.length, h.application.templates.size], [2, 0])
    assert.deepEqual(h.faces.deletedUsers, [vd, vd])
    assert.deepEqual(kept(), { faces: [], copies: 0 })
  } finally {
    await h.verifier.close()
  }
})

test('the five-year end wins: a face kept again in the hour before its date is not kept past it, its session deleted in Didit after the date, keeping no template', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const n = await aNumber()
    const vd = numberHash(derived(secret.bytes, 'vendor-data'), n)
    const until = faceUntil(h.now())
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace')), n), n)).status, 200)
    assert.equal((await h.post('/delete', { number: n.toString() })).status, 200)
    // Half an hour before the date, a new check keeps the face again.
    h.later(until - h.now() - SIGNED_FOR_MS / 2)
    const again = await h.idSession(passedId('ada', doc('Lovelace', { issuing_state: 'IRL' })), n)
    assert.equal((await idSignature(h, again, n)).status, 200)
    // At the date, its row goes; half an hour on, its session goes too, and Didit keeps no face of it.
    h.later(SIGNED_FOR_MS / 2)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.deletedUsers, [vd], 'its user, with a check half an hour old, stays till the hourly pass a day on')
    h.later(SIGNED_FOR_MS / 2)
    await h.verifier.sweep()
    assert.ok(h.ids.deleted.includes(again))
    assert.equal(h.ids.keptFaces.includes(again), false, 'no template kept past the date')
    assert.equal(h.application.templates.size, 0)
    // n holds no face now: its next check keeps one, for five years from then.
    const next = await h.idSession(passedId('ada', doc('Lovelace', { issuing_state: 'FRA' })), n)
    assert.equal((await idSignature(h, next, n)).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.ids.keptFaces.at(-1), next)
  } finally {
    await h.verifier.close()
  }
})

test('a lost seed stays locked out until five years after Didit first kept the face, whether or not the face was deleted; then the mark that it was deleted goes with the copies, and a new seed counts as new', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const key = derived(secret.bytes, 'vendor-data')
    const [kept, gone] = [await aNumber(), await aNumber()]
    // Two people, both signed at once: one keeps their face, one deletes it.
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace')), kept), kept)).status, 200)
    assert.equal((await idSignature(h, await h.idSession(passedId('bob', doc('Byron', { first_name: 'George' })), gone), gone)).status, 200)
    // Their sessions' hour over, Didit keeps both faces; then one is deleted, and a day on the other's user goes.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal((await h.post('/delete', { number: gone.toString() })).status, 200)
    h.later(USER_KEPT_MS)
    await h.verifier.sweep()
    assert.deepEqual(h.faces.deletedUsers, [numberHash(key, gone), numberHash(key, kept)], 'its user went with the deletion; the other’s in the hourly pass')
    assert.deepEqual(h.faces.keptUsers, [numberHash(key, kept)], 'keeping its face')
    // The mark of the deletion keeps the date its years end, and nothing is kept "for good".
    const db = () => new DatabaseSync(h.dbPath, { readOnly: true })
    const rows = () => {
      const d = db()
      try {
        return d.prepare('SELECT deleted, until FROM faces ORDER BY deleted').all().map((r) => [r.deleted, r.until])
      } finally {
        d.close()
      }
    }
    assert.deepEqual(rows().map(([deleted]) => deleted), [0, 1])
    assert.equal(rows()[0]![1], rows()[1]![1], 'both end on the same day: five years after the checks were signed')

    // Locked out, a new seed for either: the held face's by the search finding it, the deleted one's with no face to find.
    h.later((rows()[0]![1] as number) - h.now() - 1)
    await h.verifier.sweep()
    const attempt = async (read: Record<string, string>, who: string) => {
      const k = await aNumber()
      return (await idSignature(h, await h.idSession(passedId(who, read), k), k)).status
    }
    assert.equal(await attempt(doc('Lovelace'), 'ada'), 403, 'the face Didit holds, found')
    assert.equal(await attempt(doc('Byron', { first_name: 'George' }), 'bob'), 403, 'the face its person deleted')
    // The day: the kept face's template is purged, the deleted one's went with its deletion; each copy and row go.
    h.later(1)
    await h.verifier.sweep()
    assert.deepEqual([h.application.purged.length, h.application.templates.size], [2, 0])
    assert.deepEqual(rows(), [])
    const d = db()
    assert.equal(d.prepare('SELECT count(*) AS n FROM copies').get()!.n, 0)
    d.close()
    // A new seed now counts as new, for either.
    assert.equal(await attempt(doc('Lovelace'), 'ada'), 200)
    assert.equal(await attempt(doc('Byron', { first_name: 'George' }), 'bob'), 200)
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('a payment’s hash is kept 30 days after its first session, then forgotten; forgotten, it opens nothing, as Stripe says when it was made', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    await h.idSession(passedId('ada', doc('Lovelace'), { status: 'In Progress' }), n, payment)
    h.later(PAYMENT_KEPT_MS - 1)
    await h.verifier.sweep()
    const kept = () => {
      const db = new DatabaseSync(h.dbPath, { readOnly: true })
      try {
        return db.prepare('SELECT count(*) AS n FROM payments').get()!.n
      } finally {
        db.close()
      }
    }
    assert.equal(kept(), 1)
    h.later(1)
    await h.verifier.sweep()
    assert.equal(kept(), 0)
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), { status: 402, body: { error: 'not_paid' } })
  } finally {
    await h.verifier.close()
  }
})

test('a session the verifier did not open never reaches Didit; one whose time is over is deleted before the sweep asks about any', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const asked = h.faces.asked + h.ids.asked
    assert.deepEqual(await faceSignature(h, randomUUID(), n), { status: 403, body: { error: 'unknown_session' } })
    assert.equal(h.faces.asked + h.ids.asked, asked, 'a made-up session id: Didit not asked')
    // Opened, never asked about by the app: at its time's end, deleted with no question to Didit.
    const open = await h.session(passed('nia', { status: 'In Progress' }), n)
    h.later(OPEN_FOR_MS)
    await h.verifier.sweep()
    assert.ok(h.faces.deleted.includes(open))
    assert.equal(h.faces.asked + h.ids.asked, asked, 'deleted first, so never asked about')
  } finally {
    await h.verifier.close()
  }
})

test('refusals, malformed requests, and Didit not answering', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const refused: [ReturnType<typeof passed>, string][] = [
      [passed('g', { workflowId: ID_WORKFLOW }), 'wrong_workflow'],
      [passed('g', { status: 'Declined' }), 'other'],
      [passed('g', { status: 'Declined', risks: ['DUPLICATED_FACE'] }), 'known_face'],
      [passed('g', { status: 'In Review', risks: ['LOW_FACE_LUMINANCE'] }), 'face_unclear'],
      [passed('g', { status: 'Expired' }), 'expired'],
      [passed('g', { status: 'Abandoned' }), 'expired'],
      [passed('g', { status: 'Not Started' }), 'not_approved'],
      [passed('g', { status: 'In Progress' }), 'not_approved'],
      [passed('g', { liveness: [] }), 'wrong_workflow'],
      [passed('g', { liveness: [{ status: 'Declined' }] }), 'wrong_workflow'],
      [passed('g', { faceImage: null }), 'face_unclear'],
      [passed('none'), 'face_unclear'],
    ]
    for (const [decision, error] of refused) {
      assert.deepEqual(await faceCheck(h, decision, await aNumber()), { status: 403, body: { error } }, error)
    }
    assert.deepEqual(await faceSignature(h, '4c5c7f3a-1f82-4f3b-8d8e-1a8d2d2f9b7a', n), { status: 403, body: { error: 'unknown_session' } })

    const idRefused: [Partial<ReturnType<typeof passed>>, string][] = [
      [{ workflowId: FACE_WORKFLOW }, 'wrong_workflow'],
      [{ status: 'Declined', documents: [{ status: 'Declined' }] }, 'other'],
      [{ status: 'Declined', risks: ['LOW_FACE_MATCH_SIMILARITY'] }, 'face_mismatch'],
      [{ status: 'Expired' }, 'expired'],
      [{ documents: [] }, 'wrong_workflow'],
      [{ documents: [{ status: 'Declined' }] }, 'wrong_workflow'],
      [{ faceMatches: [] }, 'wrong_workflow'],
      [{ faceMatches: [{ status: 'In Review' }] }, 'wrong_workflow'],
      [{ document: null }, 'wrong_workflow'],
      [{ faceImage: null }, 'face_unclear'],
    ]
    for (const [over, error] of idRefused) {
      const person = `p-${randomBytes(4).toString('hex')}`
      const k = await aNumber()
      assert.deepEqual(await idSignature(h, await h.idSession(passedId(person, doc(person), over), k), k), { status: 403, body: { error } }, error)
    }
    // A face session is not an ID session, and no payment opened it; and the other way round, one application's sessions on another workflow.
    assert.deepEqual(await idSignature(h, await h.session(passed('alice'), n), n, await h.knownPayment()), { status: 402, body: { error: 'not_paid' } })
    assert.deepEqual(await faceSignature(h, await h.idSession(passedId('alice'), n), n), { status: 403, body: { error: 'wrong_workflow' } })

    const sessionId = await h.session(passed('gina'), n)
    h.faces.down = true
    assert.deepEqual(await faceSignature(h, sessionId, n), { status: 502, body: { error: 'face_check_unavailable' } })
    h.faces.down = false
    h.faces.photoDown = true
    assert.deepEqual(await faceSignature(h, sessionId, n), { status: 502, body: { error: 'face_check_unavailable' } })
    h.faces.photoDown = false

    const bad: [unknown, number, string][] = [
      ['nope', 400, 'bad_request'],
      [[1], 400, 'bad_request'],
      [{ sessionId }, 400, 'bad_request'],
      [{ sessionId, number: 5 }, 400, 'bad_request'],
      [{ sessionId, number: '5', more: 1 }, 400, 'bad_request'],
      [{ sessionId: 'x', number: '5' }, 400, 'bad_session_id'],
      [{ sessionId, number: '05' }, 400, 'bad_number'],
      [{ sessionId, number: '-5' }, 400, 'bad_number'],
      [{ sessionId, number: (2n ** 254n).toString() }, 400, 'bad_number'],
      [{ sessionId, number: 'x'.repeat(5000) }, 413, 'too_large'],
    ]
    for (const [body, status, error] of bad) assert.deepEqual(await h.post('/face/signature', body), { status, body: { error } }, error)
    // The ID signature takes the payment too.
    const payment = await h.knownPayment()
    const idBad: [unknown, number, string][] = [
      ['nope', 400, 'bad_request'],
      [[1], 400, 'bad_request'],
      [{ sessionId, number: '5' }, 400, 'bad_request'],
      [{ sessionId, number: '5', payment: 5 }, 400, 'bad_request'],
      [{ sessionId, number: '5', payment, more: 1 }, 400, 'bad_request'],
      [{ sessionId: 'x', number: '5', payment }, 400, 'bad_session_id'],
      [{ sessionId, number: '05', payment }, 400, 'bad_number'],
      [{ sessionId, number: '5', payment: 'pi_3Mtw' }, 400, 'bad_payment'],
      [{ sessionId, number: '5', payment: checkoutOf(payment) }, 400, 'bad_payment'],
      [{ sessionId, number: '5', payment: 'x'.repeat(5000) }, 413, 'too_large'],
    ]
    for (const [body, status, error] of idBad) assert.deepEqual(await h.post('/id/signature', body), { status, body: { error } }, error)
    // A session is opened for a number, and nothing else.
    const opening: [unknown, string][] = [
      [{}, 'bad_request'],
      [{ x: 1 }, 'bad_request'],
      [{ number: 5 }, 'bad_request'],
      [{ number: '5', x: 1 }, 'bad_request'],
      [{ number: '05' }, 'bad_number'],
      [{ number: (2n ** 254n).toString() }, 'bad_number'],
    ]
    for (const [body, error] of opening) assert.deepEqual(await h.post('/face/session', body), { status: 400, body: { error } }, error)
    assert.deepEqual(await h.post('/nowhere'), { status: 404, body: { error: 'not_found' } })
    assert.deepEqual(await h.post('/verifier.json'), { status: 404, body: { error: 'not_found' } })
    assert.equal((await fetch(h.verifier.url + '/face/signature')).status, 405)
    h.faces.down = true
    assert.deepEqual(await h.post('/face/session', { number: n.toString() }), { status: 502, body: { error: 'face_check_unavailable' } })
  } finally {
    await h.verifier.close()
  }
})

test('the ID check is paid through Stripe: a Checkout page for a number, sending the person back to an app; the payment carries the number, locked, and opens sessions for it alone', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const n = await aNumber()
    const made = await h.post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/paid?for=id' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    assert.deepEqual(Object.keys(made.body).sort(), ['payment', 'url'])
    const { payment } = made.body
    // Its Checkout Session's id, a dot, and the number locked under the key the text `payment` derives: Stripe never sees it.
    assert.match(payment, /^cs_test_[A-Za-z0-9]+\.[A-Za-z0-9_-]{80}$/)
    assert.equal(made.body.url, `https://checkout.stripe.example/c/pay/${checkoutOf(payment)}`)
    assert.equal(payment.includes(n.toString()), false)
    assert.equal(h.payments.returnUrls.get(checkoutOf(payment)), 'https://app.example/paid?for=id', 'Stripe is told where to send the person back')
    for (const returnUrl of ['https://other.example/', 'not a url']) {
      assert.deepEqual(await h.post('/id/payment', { number: n.toString(), returnUrl }), { status: 400, body: { error: 'bad_return_url' } }, returnUrl)
    }
    for (const [body, code] of [
      [{}, 'bad_request'],
      [{ number: n.toString(), x: 1 }, 'bad_request'],
      [{ returnUrl: 'https://app.example/' }, 'bad_request'],
      [{ number: n.toString(), returnUrl: 3 }, 'bad_request'],
      [{ number: n.toString(), returnUrl: 'https://app.example/', x: 1 }, 'bad_request'],
    ] as const) {
      assert.deepEqual(await h.post('/id/payment', body), { status: 400, body: { error: code } }, JSON.stringify(body))
    }
    assert.deepEqual(await h.post('/id/payment', { number: '05', returnUrl: 'https://app.example/' }), { status: 400, body: { error: 'bad_number' } })

    // Not paid yet: no session, and Stripe is asked again next time.
    const session = (p: string) => h.post('/id/session', h.opening(p))
    assert.deepEqual(await session(payment), { status: 402, body: { error: 'not_paid' } })
    const key = derived(secret.bytes, 'payment')
    assert.deepEqual(await session(lockPayment(key, 'cs_test_unknown', n)), { status: 402, body: { error: 'not_paid' } }, 'one Stripe does not have')
    h.payments.pay(payment)
    const opened = await session(payment)
    assert.equal(opened.status, 201)
    assert.equal(opened.body.triesLeft, ID_TRIES - 1, 'it says how many tries the payment has left')
    assert.deepEqual([h.ids.created, h.faces.created], [1, 0], 'on the ID check’s Didit, and only there')
    assert.equal(h.ids.vendorData.get(opened.body.sessionId), numberHash(derived(secret.bytes, 'vendor-data'), n), 'for the payment’s own number')
    assert.equal(h.payments.state(payment), 'held', 'paying only holds the price')
    const asked = h.payments.asked
    assert.equal((await session(payment)).status, 201)
    assert.equal(h.payments.asked, asked + 1, 'Stripe is asked each time whether it still holds the money')

    // Didit not answering gives the try back.
    h.ids.down = true
    assert.deepEqual(await session(payment), { status: 502, body: { error: 'face_check_unavailable' } })
    h.ids.down = false
    const last = await session(payment)
    assert.equal(last.status, 201, `the try given back: ${ID_TRIES} sessions in all`)
    assert.equal(last.body.triesLeft, 0)
    const asking = h.payments.asked
    assert.deepEqual(await session(payment), { status: 409, body: { error: 'payment_used' } }, 'no more tries')
    assert.equal(h.payments.asked, asking, 'nor a question to Stripe')
    assert.equal(h.ids.created, ID_TRIES)

    // One clock: a payment opens sessions only in its first 22 hours; a hold cancelled at Stripe opens none.
    const slow = await h.paid(n)
    assert.equal((await session(slow)).status, 201)
    h.later(PAYS_FOR_MS - 1)
    assert.equal((await session(slow)).status, 201, 'within its 22 hours')
    h.later(1)
    assert.deepEqual(await session(slow), { status: 402, body: { error: 'not_paid' } }, '22 hours after it was held')
    const dropped = await h.paid(n)
    await h.payments.cancel(checkoutOf(dropped))
    assert.deepEqual(await session(dropped), { status: 402, body: { error: 'not_paid' } }, 'its hold cancelled')
    assert.equal(h.ids.created, ID_TRIES + 2)

    // The payment alone; one the verifier did not make, or altered, opens nothing.
    const fresh = await h.paid(n)
    const [id, locked] = fresh.split('.') as [string, string]
    const other = await h.paid(await aNumber())
    const flipped = `${locked.slice(0, 20)}${locked[20] === 'A' ? 'B' : 'A'}${locked.slice(21)}`
    const preset = { way: 'photo', country: 'GBR' }
    const FIELDS = 'bad_request'
    const bad: [unknown, string][] = [
      [{}, FIELDS],
      [{ payment: fresh }, FIELDS],
      [{ payment: fresh, way: 'photo' }, FIELDS],
      [{ payment: 5, ...preset }, FIELDS],
      [{ payment: fresh, ...preset, country: 5 }, FIELDS],
      [{ payment: fresh, ...preset, x: 1 }, FIELDS],
      [{ payment: fresh, ...preset, number: n.toString() }, FIELDS],
      [{ payment: fresh, ...preset, documentType: 5 }, FIELDS],
      [{ payment: fresh, ...preset, returnUrl: 5 }, FIELDS],
      [{ payment: fresh, ...preset, documentType: 'P', returnUrl: 5 }, FIELDS],
      [{ returnUrl: 'https://app.example/' }, FIELDS],
      [{ payment: fresh, ...preset, returnUrl: 'https://other.example/' }, 'bad_return_url'],
      [{ payment: 'pi_3Mtw', ...preset }, 'bad_payment'],
      [{ payment: id, ...preset }, 'bad_payment'],
      [{ payment: `${id}.${flipped}`, ...preset }, 'bad_payment'],
      [{ payment: `${checkoutOf(other)}.${locked}`, ...preset }, 'bad_payment'],
      [{ payment: lockPayment(new Uint8Array(32), id, n), ...preset }, 'bad_payment'],
      [{ payment: `cs_test_a/b.${locked}`, ...preset }, 'bad_payment'],
    ]
    for (const [body, error] of bad) assert.deepEqual(await h.post('/id/session', body), { status: 400, body: { error } }, JSON.stringify(body))

    const unasked = await h.paid(n)
    h.payments.down = true
    assert.deepEqual(await h.post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/' }), { status: 502, body: { error: 'payment_unavailable' } })
    assert.deepEqual(await session(unasked), { status: 502, body: { error: 'payment_unavailable' } })
    assert.equal(h.ids.created, ID_TRIES + 2, 'a refused request never reaches Didit')
  } finally {
    await h.verifier.close()
  }
})

test('one payment, one ID check’s signatures, from a session it opened: a try that will never pass leaves the hold for the next, the last ends it, and a new signature takes it', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    // Declined, then expired: two tries, and the payment still gives its signatures.
    const declined = await h.idSession(passedId('ada', doc('Lovelace'), { status: 'Declined' }), n, payment)
    assert.deepEqual(await idSignature(h, declined, n), { status: 403, body: { error: 'other' } })
    const expired = await h.idSession(passedId('ada', doc('Lovelace'), { status: 'Expired' }), n, payment)
    assert.deepEqual(await idSignature(h, expired, n), { status: 403, body: { error: 'expired' } })
    assert.equal(h.payments.state(payment), 'held', 'its hold stays for the next try')
    const third = await h.idSession(passedId('ada', doc('Lovelace')), n, payment)
    const signed = await idSignature(h, third, n)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.equal(h.payments.state(payment), 'taken', 'a new signature takes it')

    // Used up: no more sessions, and no signature for any other session.
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), { status: 409, body: { error: 'payment_used' } })
    const b = await aNumber()
    const other = await h.idSession(passedId('bea', doc('Brontë')), b)
    assert.deepEqual(await idSignature(h, other, b, payment), { status: 409, body: { error: 'payment_used' } }, 'one check a payment')
    // Sent again within its hour, the session gives the same signatures, and uses nothing.
    assert.deepEqual((await idSignature(h, third, n)).body, signed.body)

    // A payment Stripe was never asked about, or one that did not open the session: no signature, and Didit is not asked.
    const sibling = await h.idSession(passedId('cy', doc('Twombly')), await aNumber())
    h.ids.down = true
    assert.deepEqual(await idSignature(h, other, b, await h.paid(b)), { status: 402, body: { error: 'not_paid' } })
    assert.deepEqual(await idSignature(h, other, b, h.paidFor.get(sibling)), { status: 402, body: { error: 'not_paid' } }, 'a session another payment opened')
    h.ids.down = false
    assert.equal((await idSignature(h, other, b)).status, 200, 'with its own')

    // The last try refused ends the payment: its hold cancelled, at once.
    const d = await aNumber()
    const last = await h.paid(d)
    for (let i = 0; i < ID_TRIES; i++) {
      const session = await h.idSession(passedId('dee', doc('Dee'), { status: 'Declined' }), d, last)
      assert.deepEqual(await idSignature(h, session, d), { status: 403, body: { error: 'other' } })
      assert.equal(h.payments.state(last), i < ID_TRIES - 1 ? 'held' : 'cancelled', `try ${i + 1}`)
    }
    // Only its newest session ends it: an older one refused after the last was opened leaves the hold
    // for that one, which may still pass.
    const f = await aNumber()
    const late = await h.paid(f)
    const lateTries = []
    for (let i = 0; i < ID_TRIES; i++) lateTries.push(await h.idSession(passedId('fay', doc('Fay'), { status: 'Declined' }), f, late))
    h.ids.set(lateTries.at(-1)!, passedId('fay', doc('Fay')))
    for (const older of lateTries.slice(0, -1)) assert.deepEqual(await idSignature(h, older, f), { status: 403, body: { error: 'other' } })
    assert.equal(h.payments.state(late), 'held', 'an older try ends nothing')
    assert.equal((await idSignature(h, lateTries.at(-1)!, f)).status, 200, 'and the newest gives its signatures')
    assert.equal(h.payments.state(late), 'taken')

    // An unfinished try, or a session that is none of the ID check's, ends nothing.
    const e = await aNumber()
    const unfinished = await h.paid(e)
    const sessions = []
    for (let i = 0; i < ID_TRIES; i++) sessions.push(await h.idSession(passedId('eli', doc('Eli'), { status: 'In Progress' }), e, unfinished))
    assert.deepEqual(await idSignature(h, sessions.at(-1)!, e), { status: 403, body: { error: 'not_approved' } })
    h.ids.set(sessions.at(-1)!, passedId('eli', doc('Eli'), { workflowId: FACE_WORKFLOW }))
    assert.deepEqual(await idSignature(h, sessions.at(-1)!, e), { status: 403, body: { error: 'wrong_workflow' } })
    // Asked for another number than the one it was opened for: no try of the payment's either.
    h.ids.set(sessions.at(-1)!, passedId('eli', doc('Eli'), { status: 'Declined' }))
    assert.deepEqual(await idSignature(h, sessions.at(-1)!, n), { status: 409, body: { error: 'session_used' } })
    assert.equal(h.payments.state(unfinished), 'held')
    h.ids.set(sessions[0]!, passedId('eli', doc('Eli')))
    assert.equal((await idSignature(h, sessions[0]!, e)).status, 200, 'and its first session, once done, gives its signatures')
  } finally {
    await h.verifier.close()
  }
})

test('the price is taken only after the signature is kept: Stripe failing to take it, once, the signature is still kept and given, and the search for old holds releases the hold', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const session = await h.idSession(passedId('kai', doc('Kai')), n, payment)
    // Stripe fails every time it is asked to take the hold, as if the verifier stopped right after the keep.
    const capture = h.payments.capture.bind(h.payments)
    let tries = 0
    h.payments.capture = async () => {
      tries++
      throw new PaymentUnavailable('Stripe answered 500 to a capture', { status: 500, codes: ['api_error'] })
    }
    const asked = h.payments.asked
    const signed = await idSignature(h, session, n)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.equal(tries, 1, 'asked once, inside the queue every check shares')
    assert.equal(h.payments.asked, asked + 1, 'Stripe asked for the payment once: the look, carried into the taking')
    assert.equal(h.logs.at(-1), 'verifier: a hold could not be taken at Stripe after its signature was kept, left for the search for old holds (PaymentUnavailable 500 api_error)')
    assert.equal(own(signed.body.id).facts, own((await signatureBack(h, n)).body.id[0]).facts, 'kept')
    assert.equal(h.payments.state(payment), 'held', 'nothing taken')
    h.payments.capture = capture
    // The same session, asked again within its hour, gives the same signature and takes nothing.
    const again = await idSignature(h, session, n)
    assert.equal(again.status, 200)
    assert.equal(own(again.body.id).facts, own(signed.body.id).facts)
    assert.equal(h.payments.state(payment), 'held')
    // The payment is used up: it opens no other check.
    assert.equal((await h.post('/id/session', h.opening(payment))).status, 409)
    // The search for old holds releases the hold once it is old enough.
    h.later(HOLD_FOR_MS + 1)
    await h.verifier.sweep()
    assert.equal(h.payments.state(payment), 'cancelled')
  } finally {
    await h.verifier.close()
  }
})

test('closing waits for a check between keeping its signature and taking its hold, so a deploy leaves none untaken', async () => {
  const h = await start()
  const n = await aNumber()
  const payment = await h.paid(n)
  const session = await h.idSession(passedId('mia', doc('Mia')), n, payment)
  // Stripe answers the taking only after the verifier is told to close.
  const capture = h.payments.capture.bind(h.payments)
  let atStripe!: () => void
  const reached = new Promise<void>((resolve) => (atStripe = resolve))
  let answer!: () => void
  const answered = new Promise<void>((resolve) => (answer = resolve))
  h.payments.capture = async (hold: Hold) => {
    atStripe()
    await answered
    return capture(hold)
  }
  const signing = idSignature(h, session, n)
  await reached
  const closing = h.verifier.close()
  await new Promise((resolve) => setTimeout(resolve, 50))
  answer()
  await closing
  assert.equal(h.payments.state(payment), 'taken', 'taken before the verifier closed')
  assert.equal((await signing).status, 200)
})

test('the price is taken only after the signature is kept: a hold cancelled before it could be taken leaves the signature kept and the check free', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const session = await h.idSession(passedId('lea', doc('Lea')), n, payment)
    // Stripe cancels the hold between the look and the take.
    const capture = h.payments.capture.bind(h.payments)
    h.payments.capture = async (hold: Hold) => {
      await h.payments.cancel(hold.intent)
      return capture(hold)
    }
    const signed = await idSignature(h, session, n)
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.equal(h.logs.at(-1), 'verifier: a hold was found cancelled when its signature took it, so that check was free')
    assert.equal(h.payments.state(payment), 'cancelled')
    assert.equal(own(signed.body.id).facts, own((await signatureBack(h, n)).body.id[0]).facts)
  } finally {
    await h.verifier.close()
  }
})

test('a payment’s last try sent while an older session of it has its hold taken: the payment is used up, and the older one keeps its signatures for the money taken', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const older = await h.idSession(passedId('gus', doc('Grant')), n, payment)
    for (let i = 1; i < ID_TRIES; i++) await h.idSession(passedId('gus', doc('Grant'), { status: 'Declined' }), n, payment)
    const last = h.sessionsOf(payment).at(-1)!
    // Stripe takes the older session's hold, and its answer comes back only after the last try is refused.
    const capture = h.payments.capture.bind(h.payments)
    let taken!: () => void
    const atStripe = new Promise<void>((resolve) => (taken = resolve))
    let answer!: () => void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    h.payments.capture = async (hold: Hold) => {
      const outcome = await capture(hold)
      taken()
      await answered
      return outcome
    }
    const signing = idSignature(h, older, n)
    await atStripe
    // The older session's signature is kept before its hold is taken, so the payment is used up by now.
    const refusing = idSignature(h, last, n)
    // Long enough for the refusal to end the payment, were it not in the same queue.
    await new Promise((resolve) => setTimeout(resolve, 200))
    answer()
    const [signed, refused] = await Promise.all([signing, refusing])
    assert.equal(signed.status, 200, JSON.stringify(signed.body))
    assert.deepEqual(refused, { status: 409, body: { error: 'payment_used' } })
    assert.equal(h.payments.state(payment), 'taken')
    assert.equal(own(signed.body.id).facts, own((await signatureBack(h, n)).body.id[0]).facts, 'kept for the money taken')
  } finally {
    await h.verifier.close()
  }
})

test('Stripe or Didit failing a request: a 502, and one log line saying why by its status and codes alone, never its words, a key or an id', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const unasked = await h.paid(n)
    const payment = await h.knownPayment()
    const sessionId = await h.session(passed('gina'), n)
    const unavailable = (error: string) => ({ status: 502, body: { error } })

    // Stripe refusing a new payment, as it refuses `payment_method_types`.
    h.payments.down = true
    h.payments.fail = new PaymentUnavailable('Stripe answered 400 to a new payment', { status: 400, codes: ['invalid_request_error', 'payment_method_types_no_longer_supported', 'payment_method_types'] })
    assert.deepEqual(await h.post('/id/payment', { number: n.toString(), returnUrl: 'https://app.example/' }), unavailable('payment_unavailable'))
    // Stripe refusing the key, asked about a payment: of what it sent, only what is a code.
    const sent = ['invalid_request_error', 'Invalid API Key provided: sk_test_****ndin', 'sk_test_51standin', `sk_test_${'a'.repeat(99)}`, checkoutOf(unasked), unasked, sessionId, 'X', 'a'.repeat(65), { code: 'x' }]
    h.payments.fail = new PaymentUnavailable('Stripe answered 401 to a payment', { status: 401, codes: sent })
    assert.deepEqual(await h.post('/id/session', h.opening(unasked)), unavailable('payment_unavailable'))
    // Stripe not reached: the error's kind alone.
    h.payments.fail = new PaymentUnavailable('Stripe could not be reached')
    assert.deepEqual(await h.post('/id/session', h.opening(unasked)), unavailable('payment_unavailable'))
    h.payments.down = false

    // Didit refusing to open a session, then to say what one decided; the photo's address refusing.
    h.faces.down = true
    h.faces.fail = new DiditUnavailable('Didit answered 503 to a new session', { status: 503, codes: ['query_timeout'] })
    assert.deepEqual(await h.post('/face/session', { number: n.toString() }), unavailable('face_check_unavailable'))
    h.faces.fail = new DiditUnavailable('Didit answered 401 to a decision', { status: 401, codes: [sessionId] })
    assert.deepEqual(await faceSignature(h, sessionId, n), unavailable('face_check_unavailable'))
    h.faces.down = false
    h.faces.photoDown = true
    h.faces.fail = new DiditUnavailable("the photo's address answered 403", { status: 403 })
    assert.deepEqual(await faceSignature(h, sessionId, n), unavailable('face_check_unavailable'))
    h.faces.photoDown = false
    // Anything else thrown: its kind alone.
    h.ids.down = true
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), unavailable('face_check_unavailable'))
    h.ids.down = false

    assert.deepEqual(h.logs, [
      'verifier: payment_unavailable (PaymentUnavailable 400 invalid_request_error payment_method_types_no_longer_supported payment_method_types)',
      'verifier: payment_unavailable (PaymentUnavailable 401 invalid_request_error)',
      'verifier: payment_unavailable (PaymentUnavailable)',
      'verifier: face_check_unavailable (DiditUnavailable 503 query_timeout)',
      'verifier: face_check_unavailable (DiditUnavailable 401)',
      'verifier: face_check_unavailable (DiditUnavailable 403)',
      'verifier: face_check_unavailable (Error)',
    ], 'one line for each')

    // The sweep says why the last deletion Didit refused failed, the same way.
    h.faces.fail = new DiditUnavailable('Didit answered 503 to a deletion', { status: 503 })
    await face(h, 'hana', await aNumber())
    h.later(SIGNED_FOR_MS)
    h.faces.deleteDown = true
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: 1 session could not be deleted in Didit, kept for the next sweep (DiditUnavailable 503)')
    h.faces.deleteDown = false

    // Stripe failing to say whether the hold is still there: a 502, and nothing kept or used; the same
    // session, asked again, is kept and takes it.
    const m = await aNumber()
    const held = await h.paid(m)
    const taking = await h.idSession(passedId('ivo', doc('Ivo')), m, held)
    h.payments.down = true
    h.payments.fail = new PaymentUnavailable('Stripe answered 500 to a look', { status: 500, codes: ['api_error'] })
    assert.deepEqual(await idSignature(h, taking, m), unavailable('payment_unavailable'))
    assert.equal(h.logs.at(-1), 'verifier: payment_unavailable (PaymentUnavailable 500 api_error)')
    assert.equal(h.payments.state(held), 'held')
    assert.deepEqual((await signatureBack(h, m)).body.id, [], 'nothing kept')
    h.payments.down = false
    assert.equal((await idSignature(h, taking, m)).status, 200)
    assert.equal(h.payments.state(held), 'taken')
    // Failing to cancel one: the refusal still answered, and the hold left for the search for old holds.
    const o = await aNumber()
    const again = await h.idSession(refusedWith(['DUPLICATED_FACE'], { workflowId: ID_WORKFLOW }), o)
    h.payments.down = true
    assert.deepEqual(await idSignature(h, again, o), { status: 403, body: { error: 'known_face' } })
    assert.equal(h.logs.at(-1), 'verifier: a hold could not be cancelled at Stripe, left for the search for old holds (PaymentUnavailable 500 api_error)')
    // Failing the search for old holds: logged, and tried again at the next sweep, not an hour later.
    h.later(HOLDS_EVERY_MS)
    const searched = h.payments.searched.length
    await h.verifier.sweep()
    assert.equal(h.logs.at(-1), 'verifier: the search for old holds failed, tried again at the next sweep (PaymentUnavailable 500 api_error)')
    h.payments.down = false
    await h.verifier.sweep()
    assert.equal(h.payments.searched.length, searched + 1)
  } finally {
    await h.verifier.close()
  }
})

test('an ID check ends 23 hours after its payment was held: refused after, deleted at Didit, and its hold cancelled within 24 hours of paying, never before', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const heldAt = h.now()
    // Its last session, opened at the end of its 22 hours, may give a signature till the 23rd hour ends.
    h.later(PAYS_FOR_MS - 1)
    const last = await h.idSession(passedId('ada', doc('Lovelace')), n, payment)
    h.later(heldAt + ID_CHECK_FOR_MS - h.now())
    assert.deepEqual(await idSignature(h, last, n), { status: 409, body: { error: 'check_ended' } }, '23 hours after paying')
    assert.deepEqual((await signatureBack(h, n)).body.id, [], 'nothing kept')
    assert.equal(h.payments.state(payment), 'held', 'nothing taken')
    await h.verifier.sweep()
    assert.ok(h.ids.deleted.includes(last), 'and its session deleted at Didit, though its day is not over')
    assert.deepEqual(await idSignature(h, last, n), { status: 409, body: { error: 'check_ended' } }, 'the same once it is deleted')
    // Not cancelled in the half hour after its check ended; then by the search every 15 minutes, within 24 hours.
    h.later(heldAt + HOLD_FOR_MS - 1 - h.now())
    await h.verifier.sweep()
    assert.equal(h.payments.state(payment), 'held', 'not before HOLD_FOR_MS')
    while (h.payments.state(payment) === 'held' && h.now() < heldAt + 24 * 3_600_000) {
      h.later(SWEEP_EVERY_MS)
      await h.verifier.sweep()
    }
    assert.equal(h.payments.state(payment), 'cancelled')
    assert.ok(h.now() >= heldAt + HOLD_FOR_MS && h.now() <= heldAt + HOLD_FOR_MS + HOLDS_EVERY_MS, 'within the quarter hour after HOLD_FOR_MS')
    assert.ok(HOLD_FOR_MS + HOLDS_EVERY_MS < 24 * 3_600_000 && HOLD_FOR_MS > ID_CHECK_FOR_MS)

    // A check signed just before its end takes the hold.
    const m = await aNumber()
    const paid = await h.paid(m)
    const paidAt = h.now()
    h.later(PAYS_FOR_MS - 1)
    const late = await h.idSession(passedId('bea', doc('Bea')), m, paid)
    h.later(paidAt + ID_CHECK_FOR_MS - 1 - h.now())
    assert.equal((await idSignature(h, late, m)).status, 200)
    assert.equal(h.payments.state(paid), 'taken')
    // Asked again within its hour, after its check's end, it gives the same signature.
    h.later(1)
    assert.equal((await idSignature(h, late, m)).status, 200, 'a session signed before is not over')
  } finally {
    await h.verifier.close()
  }
})

test('an ID check whose end passes during the look at Stripe takes nothing and keeps nothing; a refused one keeps its code after its end', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const heldAt = h.now()
    const session = await h.idSession(passedId('cal', doc('Cal')), n, payment)
    h.later(heldAt + ID_CHECK_FOR_MS - 1 - h.now())
    // Stripe answers the look a moment after the check's end.
    const held = h.payments.held.bind(h.payments)
    h.payments.held = async (p: string) => {
      const hold = await held(p)
      h.later(1)
      return hold
    }
    assert.deepEqual(await idSignature(h, session, n), { status: 409, body: { error: 'check_ended' } })
    h.payments.held = held
    assert.deepEqual((await signatureBack(h, n)).body.id, [], 'nothing kept')
    assert.equal(h.payments.state(payment), 'held', 'nothing taken, left for the search')

    // A refused session answers its own code after its check's end.
    const m = await aNumber()
    const paid = await h.paid(m)
    const paidAt = h.now()
    const refused = await h.idSession(passedId('dan', doc('Dan'), { status: 'Declined' }), m, paid)
    const code = await idSignature(h, refused, m)
    assert.equal(code.status, 403)
    h.later(paidAt + ID_CHECK_FOR_MS - h.now())
    await h.verifier.sweep()
    assert.deepEqual(await idSignature(h, refused, m), code, 'its code kept, as before')
  } finally {
    await h.verifier.close()
  }
})

test('an ID session whose payment is used up, which can give no signature, is deleted at Didit at the next sweep', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const payment = await h.paid(n)
    const open = await h.idSession(passedId('eve', doc('Eve'), { status: 'In Progress' }), n, payment)
    const signed = await h.idSession(passedId('eve', doc('Eve')), n, payment)
    assert.equal((await idSignature(h, signed, n)).status, 200)
    await h.verifier.sweep()
    assert.ok(h.ids.deleted.includes(open), 'the other try, though its day is not over')
    assert.deepEqual(await idSignature(h, open, n), { status: 409, body: { error: 'payment_used' } }, 'answered as before')
  } finally {
    await h.verifier.close()
  }
})

/**
 * The payment page's own script, run as a browser would run it inside an app's frame, with `hash` its
 * address after the `#`: a stand-in for Stripe's script and for the app around it. What it gave
 * Stripe, where it mounted the Checkout, and each message it posted, with the origin it was posted to.
 */
async function runPage(html: string, hash: string) {
  const script = /<script>\n([\s\S]*?)<\/script>/.exec(html)![1]!
  const seen = { key: '', options: {} as Record<string, any>, mounted: '', posted: [] as [unknown, string][] }
  runInNewContext(script, {
    location: { hash },
    parent: { postMessage: (message: unknown, origin: string) => seen.posted.push([message, origin]) },
    Stripe: (key: string) => {
      seen.key = key
      return {
        createEmbeddedCheckoutPage: async (options: Record<string, any>) => {
          seen.options = options
          return { mount: (where: string) => (seen.mounted = where) }
        },
      }
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  return seen
}

test('the payment page: the same payment, made to embed, answered with its client secret; the one page Stripe’s script loads on, which only the apps may frame, and which posts one message, to the apps alone, once the person has paid; the verifier still asks Stripe', async () => {
  const secret = secretJson()
  const h = await start({ secret: secret.json })
  try {
    const n = await aNumber()
    const made = await h.post('/id/payment', { number: n.toString() })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    assert.deepEqual(Object.keys(made.body).sort(), ['clientSecret', 'payment'])
    const { payment, clientSecret } = made.body
    assert.match(payment, /^cs_test_[A-Za-z0-9]+\.[A-Za-z0-9_-]{80}$/, 'the payment as the hosted page’s is: its number locked in it')
    assert.equal(h.payments.clientSecrets.get(checkoutOf(payment)), clientSecret, 'Stripe’s client secret, as Stripe answered it')
    assert.equal(h.payments.returnUrls.get(checkoutOf(payment)), undefined, 'made to embed, with no page to send the person back to')

    // The page's message is no proof: the app sends the payment, and the verifier asks Stripe.
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), { status: 402, body: { error: 'not_paid' } })
    h.payments.pay(payment)
    const opened = await h.post('/id/session', h.opening(payment))
    assert.equal(opened.status, 201, JSON.stringify(opened.body))
    assert.equal(h.ids.vendorData.get(opened.body.sessionId), numberHash(derived(secret.bytes, 'vendor-data'), n), 'for the payment’s own number')
    h.ids.set(opened.body.sessionId, passedId('ada', doc('Lovelace')))
    assert.equal((await idSignature(h, opened.body.sessionId, n, payment)).status, 200)
    assert.equal(h.payments.state(payment), 'taken', 'the signature takes the hold, as for the hosted page')

    // The page: the same for every payment, whose client secret comes after its `#`, never to the verifier.
    const res = await fetch(h.verifier.url + '/id/pay')
    assert.equal(res.status, 200)
    assert.deepEqual(
      Object.fromEntries(['content-type', 'cache-control', 'content-security-policy', 'permissions-policy', 'access-control-allow-origin'].map((name) => [name, res.headers.get(name)])),
      {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': 'frame-ancestors https://app.example',
        'permissions-policy': 'payment=(self "https://js.stripe.com" "https://checkout.stripe.com")',
        'access-control-allow-origin': null,
      },
    )
    const html = await res.text()
    assert.deepEqual([...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src), ['https://js.stripe.com/endive/stripe.js'], 'Stripe’s script, of the release STRIPE_VERSION is in, and no other')
    assert.equal(/"\*"|'\*'/.test(html), false, 'no message to any origin')
    const page = await runPage(html, '#' + clientSecret)
    assert.equal(page.key, 'pk_test_standin', 'the key’s publishable key')
    assert.deepEqual(Object.keys(page.options).sort(), ['fetchClientSecret', 'onComplete'])
    assert.equal(await page.options.fetchClientSecret(), clientSecret, 'the client secret from after the #')
    assert.equal(page.mounted, '#checkout')
    assert.deepEqual(page.posted, [], 'no message before the person has paid')
    page.options.onComplete()
    page.options.onComplete()
    assert.deepEqual(page.posted, [[PAYMENT_DONE, 'https://app.example']], 'one message, to the app’s origin alone')
    assert.equal(PAYMENT_DONE, 'payment_done')

    // Stripe's script is on that page alone, and the client secret in no log.
    assert.equal((await (await fetch(h.verifier.url + '/')).text()).includes('js.stripe.com'), false)
    assert.equal(h.logs.some((line) => line.includes(clientSecret) || line.includes(checkoutOf(payment))), false)
    assert.deepEqual(await h.post('/id/pay'), { status: 405, body: { error: 'get_only' } })
    assert.equal((await fetch(h.verifier.url + '/id/pay?x')).status, 404, 'nothing comes in its address')
  } finally {
    await h.verifier.close()
  }
})

test('the payment page may be framed by each app in APP_ORIGINS and posts to each, so only the one framing it gets the message; with none, nobody may frame it', async () => {
  for (const [origins, ancestors, posted] of [
    ['https://app.example, http://localhost:5173', 'frame-ancestors https://app.example http://localhost:5173', ['https://app.example', 'http://localhost:5173']],
    [undefined, "frame-ancestors 'none'", []],
  ] as const) {
    const h = await start({ env: { APP_ORIGINS: origins } })
    try {
      const res = await fetch(h.verifier.url + '/id/pay')
      assert.equal(res.headers.get('content-security-policy'), ancestors)
      const page = await runPage(await res.text(), '#cs_test_a1_secret_b2')
      page.options.onComplete()
      assert.deepEqual(page.posted, posted.map((origin) => [PAYMENT_DONE, origin]))
    } finally {
      await h.verifier.close()
    }
  }
})

test('POST /id/cancel: a payment that gave no signature, or only one that was not new, has its hold cancelled, and opens no more sessions; one whose price was taken, or that holds nothing, is not', async () => {
  const h = await start()
  try {
    const cancel = (body: unknown) => h.post('/id/cancel', body)
    // Paid, a session open: the hold cancelled, the payment used up, its session giving no signature.
    const n = await aNumber()
    const payment = await h.paid(n)
    const sessionId = await h.idSession(passedId('ada', doc('Lovelace')), n, payment)
    assert.deepEqual(await cancel({ payment }), { status: 200, body: { cancelled: true } })
    assert.equal(h.payments.state(payment), 'cancelled')
    assert.deepEqual(await cancel({ payment }), { status: 200, body: { cancelled: true } }, 'cancelled before: the same answer')
    assert.deepEqual(await h.post('/id/session', h.opening(payment)), { status: 409, body: { error: 'payment_used' } })
    assert.deepEqual(await idSignature(h, sessionId, n), { status: 409, body: { error: 'payment_used' } })
    // Paid and no session yet: cancelled too, and Stripe holding nothing, it opens none.
    const m = await aNumber()
    const unused = await h.paid(m)
    assert.deepEqual(await cancel({ payment: unused }), { status: 200, body: { cancelled: true } })
    assert.deepEqual(await h.post('/id/session', h.opening(unused)), { status: 402, body: { error: 'not_paid' } })
    // A payment that gave a signature: its price taken, nothing to cancel.
    const k = await aNumber()
    const signed = await h.idSession(passedId('kim', doc('Kim')), k)
    assert.equal((await idSignature(h, signed, k)).status, 200)
    assert.deepEqual(await cancel({ payment: h.paidFor.get(signed) }), { status: 409, body: { error: 'payment_used' } })
    assert.equal(h.payments.state(h.paidFor.get(signed)!), 'taken')
    // One that gave a signature that was not new, the same document again: its hold already cancelled, so cancelled.
    const same = await h.idSession(passedId('kim', doc('Kim')), k)
    assert.equal((await idSignature(h, same, k)).status, 200)
    assert.equal(h.payments.state(h.paidFor.get(same)!), 'cancelled')
    assert.deepEqual(await cancel({ payment: h.paidFor.get(same) }), { status: 200, body: { cancelled: true } })
    // Not paid yet, or not this verifier's.
    const { body: made } = await h.post('/id/payment', { number: (await aNumber()).toString() })
    assert.deepEqual(await cancel({ payment: made.payment }), { status: 402, body: { error: 'not_paid' } })
    for (const [body, error] of [[{}, 'bad_request'], [{ payment, x: 1 }, 'bad_request'], [{ payment: checkoutOf(payment) }, 'bad_payment'], [{ payment: 5 }, 'bad_request']] as const) {
      assert.deepEqual(await cancel(body), { status: 400, body: { error } }, JSON.stringify(body))
    }
    // Stripe not answering: a 502, logged by its kind, and nothing used.
    const p = await aNumber()
    const held = await h.paid(p)
    h.payments.down = true
    assert.deepEqual(await cancel({ payment: held }), { status: 502, body: { error: 'payment_unavailable' } })
    h.payments.down = false
    assert.equal(h.payments.state(held), 'held')
    assert.equal((await fetch(h.verifier.url + '/id/cancel')).status, 405)
  } finally {
    await h.verifier.close()
  }
})

test('without Stripe the ID check is not for sale; the face check is free', async () => {
  const h = await start({ forSale: false })
  try {
    for (const [path, body] of [
      ['/id/payment', { number: '5', returnUrl: 'https://app.example/' }],
      ['/id/session', { payment: 'cs_test_a1', way: 'photo', country: 'GBR' }],
      ['/id/signature', { sessionId: '4c5c7f3a-1f82-4f3b-8d8e-1a8d2d2f9b7a', number: '5', payment: 'cs_test_a1' }],
      ['/id/cancel', { payment: 'cs_test_a1' }],
    ] as const) {
      assert.deepEqual(await h.post(path, body), { status: 503, body: { error: 'not_for_sale' } }, path)
    }
    const page = await fetch(h.verifier.url + '/id/pay')
    assert.deepEqual([page.status, await page.json()], [503, { error: 'not_for_sale' }], 'and no payment page')
    assert.equal(h.ids.created, 0)
    assert.equal((await face(h, 'alice', await aNumber())).signature.key, h.verifier.keys.face)
  } finally {
    await h.verifier.close()
  }
})

test('the file keeps which session gave which number and which check it was, and the signatures it signed: nothing of who the person is', async () => {
  const h = await start()
  try {
    const [n1, n2] = [await aNumber(), await aNumber()]
    const a = await face(h, 'alice', n1)
    const b = await face(h, 'bob', n2)
    const id = await h.idSession(passedId('alice', doc('Lovelace', { 'extra_fields.profession': 'Analyst' })), n1)
    const res = await idSignature(h, id, n1)
    assert.equal(res.status, 200)
    // A later check for the same number, another document, gives its own ID signature, and writes nothing of its document either: its numbers kept only as scrambled copies.
    const later = await h.idSession(passedId('alice', doc('Lovelace', { document_number: 'CD7654321', place_of_birth: 'Marylebone' })), n1)
    const added = await idSignature(h, later, n1)
    assert.equal(added.status, 200)
    const open = await h.knownPayment()
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    await h.verifier.close()

    assertKept(h.dbPath, {
      sessions: [[a.sessionId, n1, 'face'], [b.sessionId, n2, 'face'], [id, n1, 'id'], [later, n1, 'id']],
      faceTries: [[n1, 1], [n2, 1]],
      // A payment beside the session it opened only while it is open, and that session not yet deleted.
      opened: [[h.sessionsOf(open)[0]!, open]],
      // Of a payment, its hash, its tries and whether it is used up: nothing beside a number.
      payments: [[h.paidFor.get(id)!, ID_TRIES, true], [h.paidFor.get(later)!, ID_TRIES, true], [open, 1, false]],
      // Each number's face, its first; and n1's scrambled copy, one row for both its IDs, as they read the same details.
      faces: [a.sessionId, b.sessionId].map((s) => h.faces.vendorData.get(s)!),
      names: [[h.ids.vendorData.get(id)!, 1]],
      // n1's two documents, one scrambled copy each.
      documents: [[h.ids.vendorData.get(id)!, 2]],
      // A signature's facts and signature are kept; the list beside it is not, nor any of its names, values or salts, nor any vendor_data as Didit writes it, nor a face: the selfies as the stand-in Didit gives them.
      never: [
        selfie('alice'),
        selfie('bob'),
        ...['Lovelace', 'lovelace', '1990-04-01', numberFor('Lovelace'), 'CD7654321', '12 St James Square', 'Marylebone', 'Analyst', 'date_of_birth', 'document_number', 'embedding'],
        // All but the country, which `opened` keeps for the session still open, the country picked, a day at most.
        ...['test-model', ...[a.signature, res.body.id, added.body.id].flatMap((signature) => signature.factList.flatMap((f: { value: string; salt: string }) => [f.value, f.salt]))].filter((text) => text !== 'GBR'),
        ...[a.sessionId, b.sessionId, id, later].map((s) => (h.faces.vendorData.get(s) ?? h.ids.vendorData.get(s))!),
      ],
    })
    assert.equal(readFileSync(h.dbPath).includes(Buffer.from(faceOf('alice'))), false, 'no embedding')
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('the signatures asked back by their number are the ones signed, without their lists, for each key, with the free face tries left, and after their sessions are deleted in Didit', async () => {
  const dbPath = join(tempDir(), 'verifier.sqlite')
  let h = await start({ dbPath })
  try {
    const [n, m] = [await aNumber(), await aNumber()]
    const laterOpen = await h.session(passed('alice'), n)
    const signedFace = await face(h, 'alice', n)
    const id = await h.idSession(passedId('alice', doc('Lovelace')), n)
    const signedId = await idSignature(h, id, n)
    assert.equal(signedId.status, 200)
    const back = await signatureBack(h, n)
    assert.equal(back.status, 200)
    assert.deepEqual(back.body, { face: own(signedFace.signature), id: [own(signedId.body.id)], strong: [], faceTriesLeft: 0, deletion: null }, 'each the one signed, without the list beside it, its free face check used')
    for (const signature of [back.body.face, ...back.body.id]) assert.deepEqual(Object.keys(signature).sort(), ['facts', 'key', 'name', 'number', 'signature'])
    const published = await about(h)
    assert.deepEqual([back.body.face.key, back.body.id[0].key], [published.face.key, published.id.key])
    assert.ok(checkSignature(back.body.face) && checkSignature(back.body.id[0]), 'each checks, with no list beside it')

    // A number with a face signature only: no ID signature.
    const bob = await face(h, 'bob', m)
    assert.deepEqual((await signatureBack(h, m)).body, { face: own(bob.signature), id: [], strong: [], faceTriesLeft: 0, deletion: null })
    // A later check for the same number, opened before, with its own face, answers its own signature; the first stays the one handed back.
    const later = await faceFrom(h, laterOpen, n)
    assert.notEqual(later.signature.facts, signedFace.signature.facts)
    assert.deepEqual((await signatureBack(h, n)).body, back.body)

    // The sessions deleted in Didit, face and ID, and the verifier started again on the same file: the signatures still come back.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.deepEqual([h.faces.deleted.sort(), h.ids.deleted], [[signedFace.sessionId, bob.sessionId, later.sessionId].sort(), [id]])
    assert.deepEqual(h.logs, [], 'nothing is logged')
    await h.verifier.close()
    h = await start({ dbPath })
    assert.deepEqual(await signatureBack(h, n), back)
    assert.deepEqual(h.logs, [])
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('at start, a kept signature its key did not sign is forgotten, for each key: its number gets its free face try back, can still delete the face Didit holds, and its next ID check signs new ones, of that face, as its face check is closed while Didit keeps it', async () => {
  const secret = secretJson()
  const dbPath = join(tempDir(), 'verifier.sqlite')
  let h = await start({ secret: secret.json, dbPath })
  const application = h.application
  try {
    // Signed the way an app gets them: a face check, which uses n's free try, then an ID check; an hour
    // on, the sweep deletes both sessions in Didit, which keeps the face.
    const n = await aNumber()
    await face(h, 'ada', n)
    assert.equal((await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace')), n), n)).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.equal((await signatureBack(h, n)).body.faceTriesLeft, 0)
    await h.verifier.close()

    // The keys change: each kept signature is now one the running keys did not sign, as from keys an
    // older recipe derived, `face-facts` and `id-facts`.
    const db = new DatabaseSync(dbPath)
    for (const [key, text] of [['face', 'face-facts'], ['id', 'id-facts']] as const) {
      for (const row of db.prepare('SELECT facts FROM signatures WHERE key = ?').all(key)) {
        const other = signPerson(verifierKey(derived(secret.bytes, text)), { name: VERIFIER_NAME, number: n, facts: fromBytes32(row.facts as Uint8Array) })
        db.prepare('UPDATE signatures SET signature = ? WHERE key = ? AND facts = ?').run(base64urlnopad.decode(other.signature), key, row.facts as Uint8Array)
      }
    }
    db.close()

    h = await start({ dbPath, application })
    assert.deepEqual((await signatureBack(h, n)).body, { face: null, id: [], strong: [], faceTriesLeft: FACE_TRIES, deletion: null }, 'both forgotten, and the free face try back')
    // Another face on n is still compared with that face, though n holds no face signature now.
    const bob = await h.idSession(passedId('bob', doc('Byron')), n)
    assert.deepEqual(await idSignature(h, bob, n), { status: 403, body: { error: 'different_face' } })
    // Its free face check is closed while Didit keeps its face, which Didit's face workflow would refuse as seen before.
    assert.deepEqual(await h.post('/face/session', { number: n.toString() }), { status: 409, body: { error: 'face_kept' } })
    // The same ID again gets a new ID signature, its document already counted: no price, no gift; and a new face signature beside it.
    const res = await idSignature(h, await h.idSession(passedId('ada', doc('Lovelace')), n), n)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.deepEqual([res.body.id.key, res.body.face.key], [h.verifier.keys.id, h.verifier.keys.face])
    assert.ok(checkSignature(res.body.id) && checkSignature(res.body.face))

    // Started again: the signatures its own keys signed stay.
    await h.verifier.close()
    h = await start({ dbPath, application })
    assert.deepEqual((await signatureBack(h, n)).body, { face: own(res.body.face), id: [own(res.body.id)], strong: [], faceTriesLeft: FACE_TRIES, deletion: null })
  } finally {
    await h.verifier.close().catch(() => {})
  }
})

test('at start, the old verifier’s file is refused, not moved: its numbers and keys are not these', () => {
  const dbPath = join(tempDir(), 'verifier.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE stamps (stamp_number BLOB NOT NULL, verifier TEXT NOT NULL, facts BLOB NOT NULL, signature BLOB NOT NULL)')
  db.close()
  assert.throws(() => new Store(dbPath), /stamps/)
})

test('a number nothing was kept for holds no signature and its free face try, and a body with any other field is refused', async () => {
  const h = await start()
  try {
    assert.deepEqual(await signatureBack(h, await aNumber()), { status: 200, body: { face: null, id: [], strong: [], faceTriesLeft: FACE_TRIES, deletion: null } })
    const bad: [unknown, number, string][] = [
      ['nope', 400, 'bad_request'],
      [{}, 400, 'bad_request'],
      [{ number: 5 }, 400, 'bad_request'],
      [{ number: '5', sessionId: '4c5c7f3a-1f82-4f3b-8d8e-1a8d2d2f9b7a' }, 400, 'bad_request'],
      [{ number: '05' }, 400, 'bad_number'],
      [{ number: (2n ** 254n).toString() }, 400, 'bad_number'],
    ]
    for (const [body, status, error] of bad) assert.deepEqual(await h.post('/signature', body), { status, body: { error } }, error)
    assert.equal((await fetch(h.verifier.url + '/signature')).status, 405)
  } finally {
    await h.verifier.close()
  }
})

test('the configuration names what is missing', () => {
  assert.throws(() => readConfig({}), /missing environment variables: DIDIT_API_KEY, DIDIT_FACE_WORKFLOW_ID, DIDIT_ID_WORKFLOW_ID, DIDIT_STRONG_WORKFLOW_ID$/)
  assert.throws(() => readConfig({ DIDIT_FACE_API_KEY: 'kf', DIDIT_ID_API_KEY: 'ki', DIDIT_FACE_WORKFLOW_ID: 'f', DIDIT_ID_WORKFLOW_ID: 'i', DIDIT_STRONG_WORKFLOW_ID: 's' }), /missing environment variables: DIDIT_API_KEY$/, 'one key, for the one application the three recipes run in')
  const base = { DIDIT_API_KEY: 'k', DIDIT_FACE_WORKFLOW_ID: 'f', DIDIT_ID_WORKFLOW_ID: 'i', DIDIT_STRONG_WORKFLOW_ID: 's' }
  const config = readConfig(base)
  assert.equal(config.diditApiKey, 'k')
  assert.deepEqual([config.diditFaceWorkflowId, config.diditIdWorkflowId, config.diditStrongWorkflowId], ['f', 'i', 's'])
  assert.equal(config.verifierName, 'verifier.forest.foundation', 'the name, unless told otherwise')
  assert.equal(readConfig({ ...base, VERIFIER_NAME }).verifierName, VERIFIER_NAME)
  assert.equal(config.diditBaseUrl, 'https://verification.didit.me')
  assert.equal(config.faceModel, 'sface')

  // The stand-in embedding is for a stand-in Didit on this machine, and nowhere else.
  assert.throws(() => readConfig({ ...base, FACE_MODEL: 'stand-in' }), /FACE_MODEL=stand-in is for a stand-in Didit on this machine only/)
  assert.throws(() => readConfig({ ...base, FACE_MODEL: 'stand-in', DIDIT_BASE_URL: 'https://didit.example' }), /stand-in/)
  assert.equal(readConfig({ ...base, FACE_MODEL: 'stand-in', DIDIT_BASE_URL: 'http://127.0.0.1:8090' }).faceModel, 'stand-in')
  assert.throws(() => readConfig({ ...base, FACE_MODEL: 'other' }), /FACE_MODEL is sface or stand-in/)
  // Free face checks are open unless FACE_CLOSED says true; any other word is refused, so a typo never leaves them open.
  assert.equal(config.faceClosed, false)
  assert.equal(readConfig({ ...base, FACE_CLOSED: 'false' }).faceClosed, false)
  assert.equal(readConfig({ ...base, FACE_CLOSED: 'true' }).faceClosed, true)
  assert.throws(() => readConfig({ ...base, FACE_CLOSED: 'yes' }), /FACE_CLOSED is true or false/)

  // The gifts: none unless the host is named; ten credits with a face signature and a hundred with each
  // new ID or strong signature unless set; none at 0.
  const host = { ...base, HOST_URL: 'https://host.example' }
  assert.equal(config.gift, undefined)
  assert.deepEqual(readConfig(host).gift, { origin: 'https://host.example', credits: { face: 10, id: 100 } })
  assert.deepEqual(readConfig({ ...host, FACE_CREDITS: '20', ID_CREDITS: '0' }).gift, { origin: 'https://host.example', credits: { face: 20, id: 0 } })
  assert.equal(readConfig({ ...host, FACE_CREDITS: '0', ID_CREDITS: '0' }).gift, undefined)
  assert.throws(() => readConfig({ ...base, HOST_URL: 'https://host.example/' }), /HOST_URL is an origin/)
  // A ticket names an https host, or one on this machine: any other would start and fail every gift.
  assert.throws(() => readConfig({ ...base, HOST_URL: 'http://host.example' }), /HOST_URL is an origin: https:\/\/host/)
  assert.equal(readConfig({ ...base, HOST_URL: 'http://127.0.0.1:8080' }).gift?.origin, 'http://127.0.0.1:8080')
  assert.throws(() => readConfig({ ...host, FACE_CREDITS: '-1' }), /FACE_CREDITS/)
  assert.throws(() => readConfig({ ...host, ID_CREDITS: 'many' }), /ID_CREDITS/)

  // The apps a person may be sent back to: none unless named, each an origin.
  assert.deepEqual(config.appOrigins, [])
  assert.deepEqual(readConfig({ ...base, APP_ORIGINS: 'https://app.example, http://localhost:5173' }).appOrigins, ['https://app.example', 'http://localhost:5173'])
  assert.throws(() => readConfig({ ...base, APP_ORIGINS: 'https://app.example/' }), /APP_ORIGINS is an origin/)
  assert.throws(() => readConfig({ ...base, APP_ORIGINS: 'app.example' }), /APP_ORIGINS is an origin/)

  // Stripe: with its key the ID check is for sale, either way, for the one Price named, with its
  // publishable key, of the same mode, for the payment page; the Price alone sells nothing; no key is
  // ever quoted.
  const price = 'price_1UXRbDILoxkbMfX4cfwRfCOI'
  const prices = { STRIPE_ID_PRICE: price }
  const test = { ...prices, STRIPE_PUBLISHABLE_KEY: 'pk_test_51pub' }
  assert.equal(config.stripe, undefined)
  assert.equal(readConfig({ ...base, ...test }).stripe, undefined)
  for (const key of ['sk_test_51abc', 'rk_test_51abc', 'sk_live_51abc', 'rk_live_51abc']) {
    const publishableKey = key.includes('_test_') ? 'pk_test_51pub' : 'pk_live_51pub'
    assert.deepEqual(readConfig({ ...base, STRIPE_SECRET_KEY: key, ...prices, STRIPE_PUBLISHABLE_KEY: publishableKey }).stripe, { secretKey: key, publishableKey, price })
  }
  assert.throws(() => readConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_51abc', STRIPE_PUBLISHABLE_KEY: 'pk_test_51pub' }), /STRIPE_SECRET_KEY needs STRIPE_ID_PRICE, the Price the ID check sells/)
  assert.throws(() => readConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_51abc', ...prices }), /STRIPE_SECRET_KEY needs STRIPE_PUBLISHABLE_KEY/)
  for (const [secretKey, publishableKey] of [['sk_test_51abc', 'pk_live_51pub'], ['rk_live_51abc', 'pk_test_51pub']]) {
    assert.throws(
      () => readConfig({ ...base, STRIPE_SECRET_KEY: secretKey, ...prices, STRIPE_PUBLISHABLE_KEY: publishableKey }),
      (error: Error) => /STRIPE_PUBLISHABLE_KEY is of another mode than STRIPE_SECRET_KEY/.test(error.message) && !error.message.includes('51abc') && !error.message.includes('51pub'),
    )
  }
  assert.throws(
    () => readConfig({ ...base, STRIPE_PUBLISHABLE_KEY: 'sk_test_51secret' }),
    (error: Error) => /STRIPE_PUBLISHABLE_KEY is a Stripe publishable key/.test(error.message) && !error.message.includes('51secret'),
  )
  assert.throws(
    () => readConfig({ ...base, STRIPE_SECRET_KEY: 'pk_test_51secret', ...prices }),
    (error: Error) => /STRIPE_SECRET_KEY is a Stripe secret key/.test(error.message) && !error.message.includes('51secret'),
  )
  assert.throws(() => readConfig({ ...base, STRIPE_ID_PRICE: 'prod_VYYiTk7BVWOSdv' }), /STRIPE_ID_PRICE is a Stripe Price/)
})

/**
 * A host on loopback that takes the verifier's sponsor key; `gift` is what an app makes for a
 * gift (a folder, a salt and their reference), and `redeem` takes a ticket into that folder.
 */
async function hostNext(sponsor: string) {
  const host = new Host({ dataDir: tempDir(), money: { sponsors: [sponsor] } })
  await host.listen()
  const gift = async () => {
    const folder = base58.encode(randomBytes(32))
    const salt = newSalt()
    return { folder, salt, reference: await giftReference(folder, salt) }
  }
  type Gift = Awaited<ReturnType<typeof gift>>
  const redeem = (g: Gift, ticket: string) => redeemGift(host.origin, g.folder, g.salt, ticket)
  return { origin: host.origin, gift, redeem, balance: (g: Gift) => host.store.balance({ folder: g.folder }), bill: () => host.money!.bill(), close: () => host.close() }
}

test('the gifts: with a number’s first face signature, and with each new ID or strong signature, a sponsor’s ticket for the reference the app sent, which the host redeems into its folder; a signature made alongside another carries none; the verifier pays nothing; the reference is kept only for its session’s hour', async () => {
  const secret = secretJson()
  const sponsor = (await secretFrom(secret.bytes).ed25519(INFO.sponsor)).publicKey
  const host = await hostNext(sponsor)
  const h = await start({ secret: secret.json, env: { HOST_URL: host.origin, FACE_CREDITS: '5', ID_CREDITS: '7' } })
  try {
    // GET / says what each gift holds, and at which host; the strong way's, the ID check's.
    assert.deepEqual((await about(h)).gift, { face: 5, host: host.origin, id: 7, sponsor, strong: 7 })
    const faceAsk = (sessionId: string, n: bigint, gift: unknown) => h.post('/face/signature', { sessionId, number: n.toString(), gift })
    const idAsk = async (sessionId: string, n: bigint) => {
      const res = await h.post('/id/signature', { sessionId, number: n.toString(), payment: h.paidFor.get(sessionId), gift: (await host.gift()).reference })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      return res.body
    }

    const n = await aNumber()
    // n's later face sessions, opened while its free try is left, and signed below.
    const [later, afterHour] = [await h.session(passed('alice'), n), await h.session(passed('alice'), n)]
    const sessionId = await h.session(passed('alice'), n)
    const mine = await host.gift()
    const first = await faceAsk(sessionId, n, mine.reference)
    assert.equal(first.status, 200)
    assert.ok(checkSignature(first.body.signature))
    const { ticket } = first.body.gift
    assert.equal(ticket.split('.')[0], sponsor, 'it names the sponsor')

    // The host takes the ticket, from the sponsor it lists, into the folder the app names with its salt.
    assert.equal(await host.redeem(mine, ticket), 5_000_000, 'five credits, in millionths')
    assert.equal(host.balance(mine), 5_000_000)
    assert.deepEqual(host.bill(), { [sponsor]: 5 }, 'the host bills the sponsor')

    // Once a number: the same reference again, the same ticket (a retry within the session's hour); another, none.
    const again = await faceAsk(sessionId, n, mine.reference)
    assert.deepEqual([again.status, again.body.gift], [200, first.body.gift], 'a retry: the same ticket')
    assert.deepEqual((await faceAsk(sessionId, n, (await host.gift()).reference)).body.gift, { error: 'given' })
    assert.deepEqual((await faceAsk(later, n, (await host.gift()).reference)).body.gift, { error: 'given' }, 'a later face signature: none')
    assert.deepEqual((await faceAsk(later, n, mine.reference)).body.gift, first.body.gift, 'the same reference from a later session, within the first one’s hour: the same ticket')
    // The same ticket again adds nothing: the host takes each reference once.
    await assert.rejects(host.redeem(mine, ticket), { status: 409, code: 'used' })
    assert.equal(host.balance(mine), 5_000_000)
    // Within the hour the file holds the reference's hash, so the same reference gets the same ticket.
    assert.ok(readFileSync(h.dbPath).includes(Buffer.from(referenceHash(mine.reference))))

    // Anything but a reference; a ticket whose credits were changed doesn't check.
    const m = await aNumber()
    const bob = await h.session(passed('bob'), m)
    const bobAsk = async (gift?: unknown) => {
      const res = await h.post('/face/signature', { sessionId: bob, number: m.toString(), ...(gift !== undefined && { gift }) })
      assert.equal(res.status, 200)
      return res.body
    }
    assert.deepEqual((await bobAsk('nope')).gift, { error: 'bad_gift' })
    assert.deepEqual((await bobAsk({ host: mine.reference })).gift, { error: 'bad_gift' })
    const six = await host.gift()
    const [who, , signature] = (await bobAsk(six.reference)).gift.ticket.split('.')
    await assert.rejects(host.redeem(six, `${who}.6.${signature}`), { status: 403, code: 'not_signed' }, 'six credits on a ticket for five')
    assert.equal(host.balance(six), 0)
    // The signature is never held back by the gift; none asked, none answered.
    assert.equal((await bobAsk()).gift, undefined)

    // Each new ID signature its own gift, with no limit: m's first document, then another.
    const id = await h.idSession(passedId('bob', doc('Byron')), m)
    const seven = await host.gift()
    const idFirst = await h.post('/id/signature', { sessionId: id, number: m.toString(), payment: h.paidFor.get(id), gift: seven.reference })
    assert.equal(idFirst.status, 200)
    assert.equal(idFirst.body.gift.ticket.split('.')[1], '7', 'the ID check’s credits')
    assert.equal(await host.redeem(seven, idFirst.body.gift.ticket), 7_000_000)
    assert.deepEqual((await h.post('/id/signature', { sessionId: id, number: m.toString(), payment: h.paidFor.get(id), gift: (await host.gift()).reference })).body.gift, { error: 'given' }, 'once a session')
    const id2 = await h.idSession(passedId('bob', doc('Byron', { issuing_state: 'IRL' })), m)
    assert.equal((await idAsk(id2, m)).gift.ticket.split('.')[1], '7', 'another document, another gift')
    // And each new strong signature its own.
    const strong = await h.idSession(passedStrong('bob', argentine('Byron')), m)
    const strongBody = await idAsk(strong, m)
    assert.deepEqual([strongBody.face, strongBody.id, strongBody.strong.key], [null, null, h.verifier.keys.strong])
    assert.equal(strongBody.gift.ticket.split('.')[1], '7', 'the strong way’s credits, the ID check’s')

    // A check that makes signatures alongside its own gives its own gift alone: the strong way, for a
    // number with none, makes three signatures and one gift, the ID check's credits once.
    const q = await aNumber()
    const qid = await h.idSession(passedStrong('quin', argentine('Quin')), q)
    const all = await idAsk(qid, q)
    assert.deepEqual([all.face.key, all.id.key, all.strong.key], [h.verifier.keys.face, h.verifier.keys.id, h.verifier.keys.strong])
    assert.equal(all.gift.ticket.split('.')[1], '7')
    // q's face signature came alongside, with no gift: the face gift is the face check's own, and q's is closed while Didit keeps its face.
    assert.deepEqual(await h.post('/face/session', { number: q.toString() }), { status: 409, body: { error: 'face_kept' } })

    // The hour over: each gift's reference forgotten. A face gift asked again gets none, the same reference or not, as the
    // verifier can no longer tell; the number stays given. An ID session gives nothing more at all.
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.deepEqual((await faceAsk(afterHour, n, mine.reference)).body.gift, { error: 'given' }, 'after the hour, the same reference: none')
    assert.deepEqual((await h.post('/id/signature', { sessionId: id, number: m.toString(), payment: h.paidFor.get(id), gift: seven.reference })).body, { error: 'session_used' })
    const raw = new DatabaseSync(h.dbPath, { readOnly: true })
    assert.deepEqual(raw.prepare('SELECT count(*) AS n FROM gifts WHERE reference IS NOT NULL OR at IS NOT NULL').get()!.n, 0, 'of a face gift, only its number')
    raw.close()
    await h.verifier.close()
    const vd = (sessionId: string) => (h.faces.vendorData.get(sessionId) ?? h.ids.vendorData.get(sessionId) ?? h.strongs.vendorData.get(sessionId))!
    assertKept(h.dbPath, {
      sessions: [[sessionId, n, 'face'], [later, n, 'face'], [bob, m, 'face'], [id, m, 'id'], [id2, m, 'id'], [strong, m, 'strong'], [qid, q, 'strong'], [afterHour, n, 'face']],
      toDelete: [afterHour],
      faceTries: [[n, 3], [m, 1]],
      signatures: [[n, 'face', 1], [m, 'face', 1], [m, 'id', 2], [m, 'strong', 1], [q, 'face', 1], [q, 'id', 1], [q, 'strong', 1]],
      gifts: [n, m],
      idGifts: [],
      payments: [id, id2, strong, qid].map((s) => [h.paidFor.get(s)!, ID_TRIES, true] as [string, number, boolean]),
      faces: [vd(sessionId), vd(bob), vd(qid)],
      names: [[vd(id), 1], [vd(qid), 1]],
      documents: [[vd(id), 3], [vd(qid), 2]],
      never: [mine.reference, six.reference, seven.reference, ticket, ...[mine, six, seven].map((b) => referenceHash(b.reference))],
    })
  } finally {
    await h.verifier.close().catch(() => {})
    await host.close()
  }
})

test('with no gift, a signature asked for with one is signed, its gift answered no_gift; so is one from a check whose gift is 0', async () => {
  const h = await start()
  try {
    const n = await aNumber()
    const sessionId = await h.session(passed('alice'), n)
    const res = await h.post('/face/signature', { sessionId, number: n.toString(), gift: 'x' })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.ok(checkSignature(res.body.signature))
    assert.deepEqual(res.body.gift, { error: 'no_gift' })
    assert.equal((await about(h)).gift, undefined)
  } finally {
    await h.verifier.close()
  }
  // A check whose gift is 0 gives none, and answers its gift the same way, beside its signature.
  const faceOnly = await start({ env: { HOST_URL: 'https://host.example', ID_CREDITS: '0' } })
  try {
    const n = await aNumber()
    const id = await faceOnly.idSession(passedId('ada', doc('Lovelace')), n)
    const res = await faceOnly.post('/id/signature', { sessionId: id, number: n.toString(), payment: faceOnly.paidFor.get(id), gift: base58.encode(randomBytes(32)) })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.ok(checkSignature(res.body.id))
    assert.deepEqual(res.body.gift, { error: 'no_gift' })
    assert.deepEqual([(await about(faceOnly)).gift.id, (await about(faceOnly)).gift.strong], [0, 0])
  } finally {
    await faceOnly.verifier.close()
  }
})

test('the verifier’s secret: made on the first start beside the database, kept there, the same on every start after; its three keys derived from it', async () => {
  const dir = tempDir()
  const dbPath = join(dir, 'verifier.sqlite')
  const file = join(dir, SECRET_FILE)
  const first = await start({ dbPath })
  let published: string
  try {
    assert.equal(first.verifier.madeSecret, true, 'no secret beside the database: one is made')
    published = await (await fetch(first.verifier.url + '/')).text()
  } finally {
    await first.verifier.close()
  }
  assert.equal(statSync(file).mode & 0o777, 0o600, 'readable by this user only')
  const contents = readFileSync(file, 'utf8')
  assert.equal(SECRET_FILE, 'verifier-secret.json')
  assert.match(contents, /^\{"secret":"[0-9a-f]{64}"\}$/)
  parseSecret(contents, 'the secret file')
  const bytes = new Uint8Array(Buffer.from(JSON.parse(contents).secret, 'hex'))
  const { face, id, strong } = JSON.parse(published)
  assert.deepEqual([face.key, id.key, strong.key], [keyFrom(bytes, 'face-key'), keyFrom(bytes, 'id-key'), keyFrom(bytes, 'strong-key')], 'GET / names the three keys derived from it')
  assert.deepEqual(first.logs, [], 'and the secret is never logged')

  const second = await start({ dbPath })
  try {
    assert.equal(second.verifier.madeSecret, false)
    assert.equal(await (await fetch(second.verifier.url + '/')).text(), published, 'the same verifier')
  } finally {
    await second.verifier.close()
  }
  assert.equal(readFileSync(file, 'utf8'), contents, 'the file is never written again')

  // A file that holds no secret stops the verifier, with a message that quotes none of it.
  const hexText = JSON.parse(contents).secret as string
  for (const text of [contents.slice(0, 40), JSON.stringify({ secret: hexText.slice(0, 62) }), JSON.stringify({ secret: hexText, more: 1 }), JSON.stringify({ secret: hexText.toUpperCase() }), JSON.stringify({ seed: hexText })]) {
    await assert.rejects(
      () => start({ secret: text }),
      (error: Error) => /is not the verifier's secret/.test(error.message) && !error.message.includes(hexText.slice(4, 20)),
    )
  }
})

test('a check sends the person back only to an app the verifier names in APP_ORIGINS', async () => {
  const h = await start()
  try {
    const number_ = (await aNumber()).toString()
    const opened = await h.post('/face/session', { number: number_, returnUrl: 'https://app.example/checked?from=face' })
    assert.equal(opened.status, 201)
    assert.equal(h.faces.callbacks.get(opened.body.sessionId), 'https://app.example/checked?from=face', 'Didit is told where to send the person back')
    assert.equal(h.faces.callbacks.get((await h.post('/face/session', { number: number_ })).body.sessionId), undefined, 'none asked, none sent')
    for (const returnUrl of ['https://other.example/', 'http://app.example/', 'https://app.example.evil/', 'not a url']) {
      assert.deepEqual(await h.post('/face/session', { number: number_, returnUrl }), { status: 400, body: { error: 'bad_return_url' } }, returnUrl)
    }
    assert.deepEqual(await h.post('/face/session', { number: number_, returnUrl: 3 }), { status: 400, body: { error: 'bad_request' } })
    assert.deepEqual(await h.post('/face/session', { returnUrl: 'https://app.example/' }), { status: 400, body: { error: 'bad_request' } })
    assert.deepEqual(await h.post('/face/session', { number: number_, returnUrl: 'https://app.example/', x: 1 }), { status: 400, body: { error: 'bad_request' } })
    assert.equal(h.faces.created, 2, 'a refused request never reaches Didit')
    // The ID check, the same way, and its payment's page too.
    const payment = await h.paid(BigInt(number_))
    const id = await h.post('/id/session', { ...h.opening(payment), returnUrl: 'https://app.example/checked?from=id' })
    assert.equal(id.status, 201)
    assert.equal(h.ids.callbacks.get(id.body.sessionId), 'https://app.example/checked?from=id')
    assert.deepEqual(await h.post('/id/session', { ...h.opening(payment), returnUrl: 'https://other.example/' }), { status: 400, body: { error: 'bad_return_url' } })
    assert.equal(h.ids.created, 1)
    assert.deepEqual(await h.post('/id/payment', { number: number_, returnUrl: 'https://app.example.evil/' }), { status: 400, body: { error: 'bad_return_url' } })
  } finally {
    await h.verifier.close()
  }
  const none = await start({ env: { APP_ORIGINS: undefined } })
  try {
    assert.deepEqual(await none.post('/face/session', { number: '5', returnUrl: 'https://app.example/' }), { status: 400, body: { error: 'bad_return_url' } }, 'with no APP_ORIGINS, no return URL is taken')
    assert.deepEqual(await none.post('/id/payment', { number: '5', returnUrl: 'https://app.example/' }), { status: 400, body: { error: 'bad_return_url' } }, 'so no payment page either')
  } finally {
    await none.verifier.close()
  }
})

test('the stand-in for tests: test/fake-didit.ts and the stand-in embedding, the three recipes for two people, each under one Didit user, the same face found by Didit’s face search, a face Didit has seen, refused, and its users and templates deleted', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const fake = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(here, 'fake-didit.ts')], {
    env: { ...process.env, FAKE_DIDIT_PORT: String(port), FAKE_DIDIT_FACE_WORKFLOW_ID: FACE_WORKFLOW, FAKE_DIDIT_ID_WORKFLOW_ID: ID_WORKFLOW, FAKE_DIDIT_STRONG_WORKFLOW_ID: STRONG_WORKFLOW },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await new Promise<void>((resolve) => fake.stdout!.once('data', () => resolve()))
  const baseUrl = `http://127.0.0.1:${port}`
  const config = readConfig({
    VERIFIER_NAME,
    DIDIT_API_KEY: 'fake-didit',
    DIDIT_FACE_WORKFLOW_ID: FACE_WORKFLOW,
    DIDIT_ID_WORKFLOW_ID: ID_WORKFLOW,
    DIDIT_STRONG_WORKFLOW_ID: STRONG_WORKFLOW,
    DIDIT_BASE_URL: baseUrl,
    FACE_MODEL: 'stand-in',
    APP_ORIGINS: 'https://app.example',
    DATABASE_PATH: join(tempDir(), 'verifier.sqlite'),
    PORT: '0',
  })
  const didit = new DiditClient({ apiKey: 'fake-didit', workflowId: FACE_WORKFLOW, baseUrl })
  let clock = Date.now()
  const payments = new FakePayments()
  const verifier = await startVerifier(config, { log: () => {}, now: () => clock, payments })
  const seen = await startVerifier(
    { ...config, databasePath: join(tempDir(), 'verifier.sqlite') },
    { faceCheck: new DiditClient({ apiKey: 'fake-didit', workflowId: FACE_WORKFLOW, baseUrl, scenario: 'duplicated_face' }), log: () => {}, now: () => clock },
  )
  try {
    const post = async (at: Verifier, path: string, body: unknown = {}) => {
      const res = await fetch(at.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: res.status, body: await res.json() }
    }
    const idCheck = async (n: bigint, way: 'photo' | 'strong', country: string) => {
      const { body: paid } = await post(verifier, '/id/payment', { number: n.toString(), returnUrl: 'https://app.example/paid' })
      const { payment } = paid
      payments.pay(payment)
      const id = await post(verifier, '/id/session', { payment, way, country })
      assert.equal(id.status, 201, JSON.stringify(id.body))
      const res = await post(verifier, '/id/signature', { sessionId: id.body.sessionId, number: n.toString(), payment })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      return { sessionId: id.body.sessionId as string, body: res.body }
    }
    const signedFaces: string[] = []
    for (let person = 0; person < 2; person++) {
      const n = await aNumber()
      const face = await post(verifier, '/face/session', { number: n.toString() })
      signedFaces.push(face.body.sessionId)
      const faceRes = await post(verifier, '/face/signature', { sessionId: face.body.sessionId, number: n.toString() })
      assert.equal(faceRes.status, 200, JSON.stringify(faceRes.body))
      const signature = faceRes.body.signature
      assert.equal(signature.factList[0].value, 'stand-in', 'the model the signature names')
      assert.equal(signature.key, verifier.keys.face)
      assert.ok(checkSignature(signature))
      assert.equal((await didit.decision(face.body.sessionId))?.status, 'Approved', 'still in Didit once its signature is signed')
      const again = await post(verifier, '/face/signature', { sessionId: face.body.sessionId, number: n.toString() })
      assert.deepEqual(again.body.signature, signature, 'within the hour, the same signature')
      // The photo way: the number holds a face signature, which Didit's face search finds the same face as the selfie.
      const id = await idCheck(n, 'photo', 'GBR')
      assert.equal(id.body.id.key, verifier.keys.id)
      const fields = Object.fromEntries(id.body.id.factList.map((f: { name: string; value: string }) => [f.name, f.value]))
      assert.deepEqual([fields.model, fields.date_of_birth, fields.issuing_state, fields.confirmed_by], ['stand-in', '1990-01-01', 'GBR', 'photo'])
      assert.equal(id.body.id.facts, factsNumber(id.body.id.factList).toString())
      assert.ok(checkSignature(id.body.id))
      // Both checks under one Didit user: the same vendor_data.
      const decision = await new DiditClient({ apiKey: 'fake-didit', workflowId: ID_WORKFLOW, baseUrl }).decision(id.sessionId)
      assert.equal(decision!.vendorData, (await didit.decision(face.body.sessionId))!.vendorData)
      // The strong way, for a country ways.json lists: its register for one, its wallet for the other.
      const strong = await idCheck(n, 'strong', person === 0 ? 'ARG' : 'SWE')
      assert.equal(strong.body.strong.key, verifier.keys.strong)
      assert.equal(strong.body.strong.factList.at(-1).value, person === 0 ? 'arg_renaper' : 'bankid_se')
      assert.ok(checkSignature(strong.body.strong))
    }
    // An hour on, the sweep deletes every signed face session in Didit, asking it to keep the face template.
    clock += SIGNED_FOR_MS
    await verifier.sweep()
    assert.deepEqual(await didit.decision(signedFaces[0]!), null, 'deleted in Didit')
    assert.deepEqual(await post(verifier, '/face/signature', { sessionId: signedFaces[0], number: (await aNumber()).toString() }), { status: 409, body: { error: 'session_used' } })

    // A session opened with a scenario declining a face Didit has seen: `known_face`, from the risk that
    // set its status, and the next sweep deletes it in Didit.
    const seenNumber = (await aNumber()).toString()
    const declined = await post(seen, '/face/session', { number: seenNumber })
    assert.deepEqual(await post(seen, '/face/signature', { sessionId: declined.body.sessionId, number: seenNumber }), { status: 403, body: { error: 'known_face' } })
    assert.equal((await didit.decision(declined.body.sessionId))?.status, 'Declined', 'Didit decides')
    await seen.sweep()
    assert.equal(await didit.decision(declined.body.sessionId), null, 'deleted in Didit at once')

    // The hourly pass and a face's end, on a user of the test's own: a session deleted keeping its face
    // gives its template's id and the day Didit purges it; Didit's users listed page by page, and one
    // read alone; the templates on a user listed by its vendor_data alone; the user deleted keeping
    // that face leaves it with no user, and every session of it gone, open or not; a later session of
    // the same person names it in its own list, by its id, as a face search does; purged, it is gone,
    // and purged again or unknown, gone as asked.
    const user = 'c0ffee00'.repeat(8)
    const [first, open] = [await didit.createSession({ vendorData: user }), await didit.createSession({ vendorData: user })]
    const kept = await didit.deleteSession(first.sessionId, 30)
    assert.equal(kept.outcome, 'retained_with_user')
    const template = kept.template!.template
    assert.match(template, /^[0-9a-f-]{36}$/)
    assert.ok(Math.abs(kept.template!.expiresAt! - (Date.now() + 30 * OPEN_FOR_MS)) < 60_000, 'kept 30 days')
    for (let i = 0; i < 100; i++) await didit.createSession({ vendorData: randomBytes(32).toString('hex') })
    const listed = await didit.listUsers()
    assert.ok(listed.length > 100, 'more than one page')
    assert.ok(listed.some((u) => u.vendorData === user && Math.abs(u.lastSessionAt - Date.now()) < 60_000))
    assert.deepEqual(await didit.user(user), listed.find((u) => u.vendorData === user))
    assert.deepEqual(await didit.templatesOf(user), [kept.template])
    assert.deepEqual(await didit.templatesOf(user.slice(0, 8)), [], 'Didit matches every vendor_data that holds the one asked: only the user’s own are kept')
    const gone = await didit.deleteUser(user, 30)
    assert.deepEqual(gone.map((t) => t.template), [template])
    assert.equal(await didit.decision(open.sessionId), null, 'its open session with it')
    assert.equal(await didit.user(user), null)
    assert.equal((await didit.listUsers()).some((u) => u.vendorData === user), false)
    assert.deepEqual(await didit.templatesOf(user), [], 'with no user, it is on none')
    const later = await didit.createSession({ vendorData: user })
    const named = async () => (await didit.decision(later.sessionId))!.matches.map((match) => [match.source, match.templateId, match.vendorData])
    assert.deepEqual(await named(), [['retained_template', template, '']], 'named in the later session’s own list, with no user')
    const selfie = await didit.photo((await didit.decision(later.sessionId))!.faceImage!)
    const templatesOf = async () => (await didit.faceSearch(selfie)).filter((match) => match.source === 'retained_template').map((match) => [match.templateId, match.vendorData])
    assert.deepEqual(await templatesOf(), [[template, '']], 'and by a face search')
    await didit.purgeTemplates([template, template, randomUUID()])
    assert.deepEqual([await templatesOf(), await named()], [[], []])
    assert.deepEqual(await didit.deleteUser(user), [], 'Didit’s default keeps nothing')
  } finally {
    await verifier.close()
    await seen.close()
    fake.kill()
  }
})

test('an under-18 refusal is never charged, never brings a forgotten face signature back, and keeps nothing that ties it to the number', async () => {
  const h = await start()
  try {
    const today = new Date(h.now()).toISOString().slice(0, 10)
    const yearsAgo = (years: number, days = 0) => {
      const d = new Date(`${Number(today.slice(0, 4)) - years}${today.slice(4)}T00:00:00Z`)
      d.setUTCDate(d.getUTCDate() + days)
      return d.toISOString().slice(0, 10)
    }

    // Across midnight on the 18th birthday, one session asked twice: the request after midnight is
    // inside the queue, asking Stripe, when the one before midnight refuses it `under_18`. The later
    // request finds the refusal at its keep: refused too, and the hold cancelled, never taken.
    const n = await aNumber()
    const payment = await h.paid(n)
    const ned = await h.idSession(passedId('ned', doc('Ned', { date_of_birth: yearsAgo(18) })), n, payment)
    let release!: () => void
    h.payments.heldGate = new Promise((r) => (release = r))
    const asked = h.payments.asked
    const after = idSignature(h, ned, n)
    while (h.payments.asked === asked) await new Promise((r) => setImmediate(r))
    const db = new DatabaseSync(h.dbPath)
    db.prepare("INSERT INTO refused (session_id, code, owner, gone) VALUES (?, 'under_18', ?, 0)").run(ned, randomBytes(32))
    db.close()
    h.payments.heldGate = undefined
    release()
    assert.deepEqual(await after, { status: 403, body: { error: 'under_18' } }, 'refused at its keep')
    assert.equal(h.payments.state(payment), 'cancelled', 'its hold cancelled, never taken')
    assert.equal(h.payments.captured, 0)
    assert.deepEqual((await signatureBack(h, n)).body.id, [], 'nothing signed')

    // A face session asked again within its hour, after an under-18 ID check on that face: not signed
    // again, and the file's copy stays forgotten through the sweep.
    const k = await aNumber()
    const face = await h.session(passed('pia'), k)
    assert.equal((await faceSignature(h, face, k)).status, 200)
    const young = await h.idSession(passedId('pia', doc('Pia', { date_of_birth: yearsAgo(16) })), k)
    assert.deepEqual(await idSignature(h, young, k), { status: 403, body: { error: 'under_18' } })
    assert.deepEqual(await faceSignature(h, face, k), { status: 409, body: { error: 'session_used' } }, 'the face session, asked again')
    await h.verifier.sweep()
    assert.equal((await signatureBack(h, k)).body.face, null, 'no face signature, after the sweep too')
    assert.deepEqual((await idSignature(h, young, k)).body, { error: 'under_18' }, 'the refused session, asked again with its payment, still refused')

    // Nothing in the file ties the refusal to the number: its owner is no hash of the number's
    // vendor_data and the session.
    const raw = new DatabaseSync(h.dbPath, { readOnly: true })
    const row = raw.prepare('SELECT owner FROM refused WHERE session_id = ?').get(young)!
    raw.close()
    assert.ok(!Buffer.from(row.owner as Uint8Array).equals(Buffer.from(ownerOf(h.ids.vendorData.get(young)!, young))), 'no owner that links it')

    // A number whose face Didit no longer holds, after its person deleted it: an under-18 ID check,
    // whoever's selfie it shows, can't be told to be the number's own, so it forgets nothing.
    const j = await aNumber()
    assert.equal((await faceCheck(h, passed('ivo'), j)).status, 200)
    assert.equal((await h.post('/delete', { number: j.toString() })).status, 200)
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    assert.ok((await signatureBack(h, j)).body.face, 'its face signature still kept')
    const minor = await h.idSession(passedId('zed', doc('Zed', { date_of_birth: yearsAgo(17) })), j)
    assert.deepEqual(await idSignature(h, minor, j), { status: 403, body: { error: 'under_18' } })
    assert.ok((await signatureBack(h, j)).body.face, 'its face signature kept')
  } finally {
    h.payments.heldGate = undefined
    await h.verifier.close()
  }
})

test('the face check refuses a face Didit estimates under 16, using a try, and keeps the estimate nowhere; one with no estimate passes', async () => {
  const h = await start()
  try {
    assert.equal(FACE_AGE, 16)
    const n = await aNumber()
    const young = await h.session(passed('kit', { age: 15.6 }), n)
    assert.deepEqual(await faceSignature(h, young, n), { status: 403, body: { error: 'face_young' } })
    assert.equal((await signatureBack(h, n)).body.faceTriesLeft, FACE_TRIES - 1, 'its try, so it is not retried until the estimate moves')
    assert.deepEqual(await faceSignature(h, young, n), { status: 403, body: { error: 'face_young' } }, 'kept as refused')
    await h.verifier.sweep()
    assert.ok(h.faces.deleted.includes(young), 'deleted at Didit at once, as any refused one')
    assert.ok(h.logs.every((line) => !line.includes('15.6')), 'the estimate in no log')
    assert.equal((await faceCheck(h, passed('kit', { age: 16 }), await aNumber())).status, 200, '16 passes')
    assert.equal((await faceCheck(h, passed('lou', { age: null }), await aNumber())).status, 200, 'no estimate: not refused')
    assert.equal(h.logs.at(-1), "verifier: a face check's report carried no age estimate", 'and counted in the log, with nothing of the person or the session')
    assert.equal(h.logs.filter((line) => line.includes('age estimate')).length, 1, 'only for the one with none')
  } finally {
    await h.verifier.close()
  }
})

test('the ID check refuses a birth date under 18 on either way, ends the payment and keeps nothing of the person', async () => {
  const h = await start()
  try {
    assert.equal(ADULT_AGE, 18)
    const today = new Date(h.now()).toISOString().slice(0, 10)
    const yearsAgo = (years: number, days = 0) => {
      const d = new Date(`${Number(today.slice(0, 4)) - years}${today.slice(4)}T00:00:00Z`)
      d.setUTCDate(d.getUTCDate() + days)
      return d.toISOString().slice(0, 10)
    }
    const n = await aNumber()
    const payment = await h.paid(n)
    const minor = await h.idSession(passedId('ned', doc('Ned', { date_of_birth: yearsAgo(18, 1) })), n, payment)
    assert.deepEqual(await idSignature(h, minor, n), { status: 403, body: { error: 'under_18' } }, '18 tomorrow')
    assert.equal(h.payments.state(payment), 'cancelled', 'its hold cancelled at once, on its first try')
    assert.deepEqual((await h.post('/id/session', h.opening(payment))).body, { error: 'payment_used' })
    assert.deepEqual((await signatureBack(h, n)).body.id, [], 'nothing kept')
    await h.verifier.sweep()
    assert.ok(h.ids.deleted.includes(minor), 'deleted at Didit at the next sweep')
    // No copy of the person was kept: the same document passes for another number on its 18th birthday.
    const m = await aNumber()
    const adult = await h.idSession(passedId('ned', doc('Ned', { date_of_birth: yearsAgo(18) })), m)
    assert.equal((await idSignature(h, adult, m)).status, 200, '18 today')

    // A minor whose number holds a face, on that same face: the face deleted now, at the next sweep,
    // and its face signature no longer handed back; another person's selfie is a
    // different face, its face untouched.
    const k = await aNumber()
    assert.equal((await faceCheck(h, passed('pip'), k)).status, 200)
    assert.ok((await signatureBack(h, k)).body.face, 'a face signature, kept')
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    const other = await h.idSession(passedId('quin', doc('Quin', { date_of_birth: yearsAgo(16) })), k)
    assert.deepEqual(await idSignature(h, other, k), { status: 403, body: { error: 'different_face' } }, 'another person’s selfie')
    assert.equal((await signatureBack(h, k)).body.deletion, null, 'no deletion for a face not its own')
    const pays = await h.paid(k)
    const own = await h.idSession(passedId('pip', doc('Pip', { date_of_birth: yearsAgo(16) })), k, pays)
    assert.deepEqual(await idSignature(h, own, k), { status: 403, body: { error: 'under_18' } })
    assert.equal(h.payments.state(pays), 'cancelled', 'nothing charged')
    const back = (await signatureBack(h, k)).body
    assert.equal(back.face, null, 'its face signature no longer handed back')
    assert.equal(back.deletion.state, 'requested', 'its deletion due')
    await h.verifier.sweep()
    assert.equal((await signatureBack(h, k)).body.deletion.state, 'done', 'run at the next sweep')
    assert.deepEqual(await h.post('/face/session', { number: k.toString() }), { status: 409, body: { error: 'face_tries_used' } }, 'no new face check')

    // A number whose face came with an adult ID check used no face try: on that face under 18, its
    // free face tries count as used then, the same counter, so it opens no new face check either.
    const j = await aNumber()
    const grown = await h.idSession(passedId('rue', doc('Rue', { date_of_birth: yearsAgo(30) })), j)
    assert.equal((await idSignature(h, grown, j)).status, 200)
    assert.equal((await signatureBack(h, j)).body.faceTriesLeft, FACE_TRIES, 'its face came with the ID check, no try used')
    h.later(SIGNED_FOR_MS)
    await h.verifier.sweep()
    const young = await h.idSession(passedId('rue', doc('Roe', { date_of_birth: yearsAgo(17) })), j)
    assert.deepEqual(await idSignature(h, young, j), { status: 403, body: { error: 'under_18' } })
    const after = (await signatureBack(h, j)).body
    assert.deepEqual([after.face, after.faceTriesLeft, after.deletion.state], [null, 0, 'requested'], 'face gone, its tries counted as used')
    await h.verifier.sweep()
    assert.deepEqual(await h.post('/face/session', { number: j.toString() }), { status: 409, body: { error: 'face_tries_used' } }, 'no new face check, though Didit keeps no face')
  } finally {
    await h.verifier.close()
  }
})
