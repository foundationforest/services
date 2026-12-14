// Configuration from the environment, and the service put together from it.

import { mkdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'

import { canonical } from '@foundationforest/hosts'
import { checkSignature, verifierKey } from '@foundationforest/verifiers'
import { base64urlnopad } from '@scure/base'

import { type Check, DiditClient, type FaceCheck } from './didit.ts'
import { type Embedder, sface, standIn } from './face.ts'
import type { Gift } from './gift.ts'
import { FACE_FACTS, ID_FACTS, RECIPE } from './facts.ts'
import { INFO, SECRET_FILE, loadOrMakeSecret } from './secret.ts'
import { HOLDS_EVERY_MS, SWEEP_EVERY_MS, USERS_EVERY_MS, errorKind, handler, sweep, sweepHolds, sweepUsers, why } from './server.ts'
import { ID_TRIES, Store } from './store.ts'
import { type Payments, type Price, StripeClient } from './stripe.ts'
import { WAYS } from './ways.ts'

/**
 * The ID check's consent screen: what an app shows before the ID check, word for word, served in
 * `GET /` as `consent`. It is the foundation's legal text, with the tries a payment gives and how long
 * the foundation's Didit plan keeps a check, so another verifier running this code writes its own
 * here. It names no price: the app shows the one `GET /` gives beside it, as Stripe's Price says it.
 * README.md quotes it, and test/readme.test.ts holds the two together; so for the texts below.
 */
export const CONSENT =
  "The price is held on your card through Stripe and taken only if the check gives you a new signature. One payment covers up to three tries in the 22 hours after you pay, and a hold that is not taken is usually released within 24 hours of paying. Didit, our provider, photographs your government ID, reads it, and matches your face to its photo with a selfie and a short video. On the strong way, your government's register, or the identity app you sign in with, also confirms your name and birth date. Anyone whose ID says under 18 is refused, with nothing charged. Usually an hour after you pass, Didit deletes the photos, the video and what it read. It keeps a template of your face (numbers, no photo) until five years after it first kept it, or until you delete it in the app, which usually takes 28 days, and your name, birth date and ID's country for about a day after your last check. A check that does not pass is usually deleted within a day. To count each person and each ID once, our verifier keeps scrambled copies of your first name, first last name and birth date, and of your ID's numbers, until five years after Didit first kept your face. They cannot be read back. Until then no other seed can get an ID signature with the same ID, or with an ID showing the same name and birth date, even if you delete your face, so keep your 24 words safe. On the photo way you get an ID signature. On the strong way you get a strong signature, and an ID signature too if your number has none yet. Either way you get a face signature if you have none. Apart from what Didit keeps for a day and those scrambled copies, the list of what was read from your ID stays only with you, beside your signature. Our verifier keeps your number, each signature and a one-way hash of what the check saw, with no end date, so it can hand back a signature you lose. Forest is run by the Open Forest Foundation, and its privacy notice has the full detail."

/** The face check's consent screen: what an app shows before the face check, served in `GET /` as `face.consent`. */
export const FACE_CONSENT =
  "Forest checks your face to count each person once. The check is free, once, with up to three selfies. Didit, our provider, takes your selfie and a short video, checks that you are a live person, compares your face with the faces it keeps, and estimates your age: a face it estimates under 16 is refused, and you can use your ID instead. A face estimated at 16 or 17, or given no estimate, passes this check; the ID check is the one that refuses anyone under 18. Usually an hour after you pass, Didit deletes the photos and the video. It keeps a template of your face (numbers, no photo) until five years after it first kept it, or until you delete it in the app, which usually takes 28 days. A check that does not pass is usually deleted within a day. Our verifier makes 128 numbers from your selfie and signs them. The 128 numbers stay only with you, beside your signature. Our verifier keeps your number, the signature and a one-way hash of what the check saw, with no end date, so it can hand back a signature you lose. If an ID check later shows you are under 18, it forgets that signature and its hash, and Didit deletes your face if it still keeps it. It keeps no face. Forest is run by the Open Forest Foundation, and its privacy notice has the full detail."

/** What an app shows before the person asks to delete their face (`POST /delete`), served in `GET /` as `face.deletion`. */
export const DELETION =
  "Deleting your face waits 28 days, and you can undo it until then. Then Didit erases the template of your face and anything else it still holds of your checks, usually that day. Your signatures keep working. The scrambled copies from an ID check stay until five years after Didit first kept your face, so until then a new seed still cannot get an ID signature with the same ID, or with an ID showing the same name and birth date, the same as if you had kept your face."

/** The one line an app has the person tick, before either check, served in `GET /` as `agree`. */
export const AGREE = 'I am 18 or older and I agree'

/** The line the person agrees to before the ID check, so it starts at once, served in `GET /` as `id.cancelRight`. */
export const CANCEL_RIGHT = 'I ask for the ID check to start now, and I understand that I lose my right to cancel it once it is done.'

export type Config = {
  /** The verifier's name: what a person's number at it is derived from (the standard's `verifierNumber`), and what every signature it signs carries. */
  verifierName: string
  /** The key of the one Didit application the three checks run in, so each face is compared with every face of any check: a face search sees only its own application's. */
  diditApiKey: string
  /** The face check's workflow: liveness, with Didit's face search. */
  diditFaceWorkflowId: string
  /** The ID check's photo way's workflow, the ID recipe: document, liveness and face match. */
  diditIdWorkflowId: string
  /** The ID check's strong way's workflow, the strong recipe (ways.ts): document, the government step, liveness and face match. */
  diditStrongWorkflowId: string
  diditBaseUrl: string
  /** `sface`, or `stand-in`: one fixed embedding, only with a stand-in Didit on this machine. */
  faceModel: 'sface' | 'stand-in'
  /** The gifts: the host's origin and how many of its credits each check gives. Unset: none. */
  gift?: Gift
  /** The origins an app may ask the person to come back to after a check (`returnUrl`); empty for none. */
  appOrigins: string[]
  /**
   * Stripe's key, its publishable key, for the payment page, and the Price the ID check sells, either
   * way. Unset: the ID check is not for sale.
   */
  stripe?: { secretKey: string; publishableKey: string; price: string }
  /** The one file; the verifier's secret file sits beside it (`SECRET_FILE`). */
  databasePath: string
  port: number
}

/** The name this verifier has unless told otherwise: every person's number at it hangs off it. */
export const VERIFIER_NAME = 'verifier.forest.foundation'

/** How long closing waits for checks between keeping their signature and taking their hold: past Stripe's 20 s for one answer. */
export const CLOSE_WAIT_MS = 25_000

/** Whether a URL is on this machine: the only place a stand-in Didit may be. */
function onThisMachine(url: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
  } catch {
    return false
  }
}

/** A setting that names an origin: `https://host`, written as its origin is. */
function origin(name: string, value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} is an origin: https://host`)
  }
  if (url.origin !== value) throw new Error(`${name} is an origin: https://host`)
  return value
}

/**
 * The gifts' host: an origin a ticket can name (ticket.ts), https, or http on this machine for tests.
 * Any other would start, then answer every signature asked with a gift 500, after it was kept.
 */
function hostOrigin(value: string): string {
  const named = origin('HOST_URL', value)
  const url = new URL(named)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && onThisMachine(named))) throw new Error('HOST_URL is an origin: https://host')
  return named
}

function whole(name: string, value: string, min: number): number {
  const n = Number(value)
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(n) || n < min) throw new Error(`${name} must be a whole number of at least ${min}`)
  return n
}

/**
 * Reads the variables `README.md` lists. Fails naming every required one that is missing. The secret
 * is no variable: it is the secret file beside the database (`SECRET_FILE`).
 */
export function readConfig(env: Record<string, string | undefined> = process.env): Config {
  const missing = ['DIDIT_API_KEY', 'DIDIT_FACE_WORKFLOW_ID', 'DIDIT_ID_WORKFLOW_ID', 'DIDIT_STRONG_WORKFLOW_ID'].filter((name) => !env[name])
  if (missing.length) throw new Error(`missing environment variables: ${missing.join(', ')}`)

  let gift: Gift | undefined
  if (env.HOST_URL) {
    const credits = { face: whole('FACE_CREDITS', env.FACE_CREDITS || '10', 0), id: whole('ID_CREDITS', env.ID_CREDITS || '100', 0) }
    if (credits.face > 0 || credits.id > 0) gift = { origin: hostOrigin(env.HOST_URL), credits }
  }
  const { STRIPE_ID_PRICE: price, STRIPE_PUBLISHABLE_KEY: publishableKey } = env
  if (price && !/^price_[A-Za-z0-9]+$/.test(price)) throw new Error('STRIPE_ID_PRICE is a Stripe Price: price_…')
  // Public, but quoted no more than the secret key is.
  if (publishableKey && !/^pk_(test|live)_[A-Za-z0-9]+$/.test(publishableKey)) throw new Error('STRIPE_PUBLISHABLE_KEY is a Stripe publishable key, pk_…')
  let stripe: Config['stripe']
  if (env.STRIPE_SECRET_KEY) {
    // Never quoted: it is a secret.
    if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(env.STRIPE_SECRET_KEY)) throw new Error('STRIPE_SECRET_KEY is a Stripe secret key, sk_…, or a restricted one, rk_…')
    if (!price) throw new Error('STRIPE_SECRET_KEY needs STRIPE_ID_PRICE, the Price the ID check sells')
    if (!publishableKey) throw new Error('STRIPE_SECRET_KEY needs STRIPE_PUBLISHABLE_KEY, its publishable key, for the payment page')
    // A test key's sessions are unknown to a live publishable key, and the other way round.
    if (/_test_/.test(env.STRIPE_SECRET_KEY) !== publishableKey.startsWith('pk_test_')) throw new Error('STRIPE_PUBLISHABLE_KEY is of another mode than STRIPE_SECRET_KEY: both test, or both live')
    stripe = { secretKey: env.STRIPE_SECRET_KEY, publishableKey, price }
  }
  const appOrigins = (env.APP_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean).map((o) => origin('APP_ORIGINS', o))
  const faceModel = env.FACE_MODEL || 'sface'
  if (faceModel !== 'sface' && faceModel !== 'stand-in') throw new Error('FACE_MODEL is sface or stand-in')
  const diditBaseUrl = env.DIDIT_BASE_URL || 'https://verification.didit.me'
  if (faceModel === 'stand-in' && !onThisMachine(diditBaseUrl)) {
    throw new Error('FACE_MODEL=stand-in is for a stand-in Didit on this machine only: DIDIT_BASE_URL is not on loopback')
  }
  return {
    verifierName: env.VERIFIER_NAME || VERIFIER_NAME,
    diditApiKey: env.DIDIT_API_KEY!,
    diditFaceWorkflowId: env.DIDIT_FACE_WORKFLOW_ID!,
    diditIdWorkflowId: env.DIDIT_ID_WORKFLOW_ID!,
    diditStrongWorkflowId: env.DIDIT_STRONG_WORKFLOW_ID!,
    diditBaseUrl,
    faceModel,
    gift,
    appOrigins,
    stripe,
    databasePath: env.DATABASE_PATH || './data/verifier.sqlite',
    port: whole('PORT', env.PORT || '8080', 0),
  }
}

export type Verifier = {
  url: string
  server: Server
  store: Store
  /** The three verifier keys, each its 32 packed bytes in hex: what readers trust. */
  keys: Record<Check, string>
  /** The sponsor key's public key, in base58, with a gift. */
  sponsor?: string
  /** Whether this start made the verifier's secret, finding none beside the database. */
  madeSecret: boolean
  /**
   * What the sweep does every minute: deletes in Didit the sessions signed an hour ago or more, and
   * those that gave no signature and opened a day ago or more; an hour after its last answered list,
   * deletes the Didit users whose newest session opened 25 hours ago or more; an hour after its last
   * answered search, cancels the old holds at Stripe; and, until Stripe has said it, asks it for the
   * price.
   */
  sweep(): Promise<void>
  /** Stops taking requests, and closes the file. */
  close(): Promise<void>
}

/**
 * Starts the service. Tests and the sandbox run pass their own checks and embedder, and tests their
 * own Stripe; otherwise it talks to Didit and, with a key, Stripe, and loads the face models (or,
 * with `FACE_MODEL=stand-in`, the stand-in).
 */
export async function startVerifier(
  config: Config,
  overrides: {
    faceCheck?: FaceCheck
    idCheck?: FaceCheck
    strongCheck?: FaceCheck
    embedder?: Embedder
    payments?: Payments
    log?: (line: string) => void
    now?: () => number
  } = {},
): Promise<Verifier> {
  mkdirSync(dirname(config.databasePath), { recursive: true })
  const { secret, made: madeSecret } = loadOrMakeSecret(join(dirname(config.databasePath), SECRET_FILE))
  const verifierKeys = { face: verifierKey(await secret.derive(INFO.face)), id: verifierKey(await secret.derive(INFO.id)), strong: verifierKey(await secret.derive(INFO.strong)) }
  const keys = { face: verifierKeys.face.key, id: verifierKeys.id.key, strong: verifierKeys.strong.key }
  const sponsor = await secret.ed25519(INFO.sponsor)
  const hashKeys = { vendorData: await secret.derive(INFO.vendorData), salt: await secret.derive(INFO.salt), copies: await secret.derive(INFO.copies) }
  const paymentKey = await secret.derive(INFO.payment)
  const baseUrl = config.diditBaseUrl
  const apiKey = config.diditApiKey
  const faceCheck = overrides.faceCheck ?? new DiditClient({ apiKey, baseUrl, workflowId: config.diditFaceWorkflowId })
  const idCheck = overrides.idCheck ?? new DiditClient({ apiKey, baseUrl, workflowId: config.diditIdWorkflowId })
  const strongCheck = overrides.strongCheck ?? new DiditClient({ apiKey, baseUrl, workflowId: config.diditStrongWorkflowId })
  const embedder = overrides.embedder ?? (config.faceModel === 'stand-in' ? standIn() : await sface())
  const payments = overrides.payments ?? (config.stripe && new StripeClient(config.stripe))

  const store = new Store(config.databasePath)
  // A kept signature its key did not sign, as from a key whose recipe this code no longer uses, is
  // forgotten, so its number's next check keeps a new one.
  for (const key of ['face', 'id', 'strong'] as const) {
    store.dropUnsigned(key, (number, kept) =>
      checkSignature({ key: keys[key], name: config.verifierName, number: String(number), facts: String(kept.facts), signature: base64urlnopad.encode(kept.signature) }),
    )
  }

  const gift = config.gift && { gift: config.gift, sponsor }
  const log = overrides.log ?? ((line: string) => console.log(line))
  const aboutWith = (price: Price | null) =>
    canonical({
      name: config.verifierName,
      // Each verifier key with the names of its facts, in their list's order (facts.ts), and the face
      // check's consent screen and what an app shows before the person deletes their face.
      face: { key: keys.face, facts: [...FACE_FACTS], consent: FACE_CONSENT, deletion: DELETION },
      // Beside the ID key, as the ID check is the one sold, either way: whether it is for sale, through
      // the same Stripe its routes use, so this never says so while they answer `not_for_sale`;
      // whether its payments run on a test key; its price, as Stripe's Price says, so no app writes
      // one; and how many sessions one payment opens. All always there, false and null without a key,
      // the price null until Stripe has said it, so an app reads them with no rule for one left out.
      id: { key: keys.id, facts: [...ID_FACTS], forSale: payments !== undefined, testPayments: payments?.test ?? false, price, tries: ID_TRIES, cancelRight: CANCEL_RIGHT },
      // The strong key, and the strong way's countries, each with its government step (ways.json): a
      // list in the order of the countries, as a key of the canonical form starts with a small letter.
      strong: { key: keys.strong, facts: [...ID_FACTS], ways: Object.keys(WAYS).sort().map((country) => ({ country, ...WAYS[country] })) },
      recipe: RECIPE,
      // The ID check's consent screen, where apps read it before the face check had its own.
      consent: CONSENT,
      agree: AGREE,
      // An ID check's gift is the same either way, with each new ID or strong signature.
      ...(gift && { gift: { face: gift.gift.credits.face, host: gift.gift.origin, id: gift.gift.credits.id, sponsor: sponsor.publicKey, strong: gift.gift.credits.id } }),
    })
  // The price is Stripe's to say, and the face check never waits for Stripe: the verifier starts
  // without it, asks now and at every sweep till Stripe answers, and makes no payment before.
  let price: Price | null = null
  let about = aboutWith(null)
  const askPrice = async () => {
    if (!payments || price) return
    try {
      price = await payments.price()
      about = aboutWith(price)
    } catch (error) {
      log(`verifier: Stripe has not said the ID check's price, asked again at the next sweep (${why(error)})`)
    }
  }
  void askPrice()

  const handle = handler({
    verifierName: config.verifierName,
    checks: {
      face: { check: faceCheck, workflowId: config.diditFaceWorkflowId },
      id: { check: idCheck, workflowId: config.diditIdWorkflowId },
      strong: { check: strongCheck, workflowId: config.diditStrongWorkflowId },
    },
    store,
    embedder,
    verifierKeys,
    hashKeys,
    paymentKey,
    ways: WAYS,
    about: () => about,
    price: () => price,
    gift,
    appOrigins: config.appOrigins,
    payments,
    log: overrides.log,
    now: overrides.now,
  })
  const server = createServer(handle)
  // One sweep at a time: a slow Didit never has two deleting the same sessions. The hourly pass over
  // Didit's users runs at the first sweep and an hour after each list Didit answered, and the holds'
  // search the same, after each one Stripe answered.
  const clock = overrides.now ?? Date.now
  let listedAt = -Infinity
  let searchedAt = -Infinity
  const asked = new Map<string, number>()
  let sweeping: Promise<void> | undefined
  const sweepNow = () =>
    (sweeping ??= (async () => {
      await sweep({ store, checks: { face: faceCheck, id: idCheck, strong: strongCheck }, vendorKey: hashKeys.vendorData, now: clock, log: overrides.log, asked })
      if (clock() - listedAt >= USERS_EVERY_MS && (await sweepUsers({ store, check: faceCheck, vendorKey: hashKeys.vendorData, now: clock, log: overrides.log }))) listedAt = clock()
      if (payments && clock() - searchedAt >= HOLDS_EVERY_MS && (await sweepHolds({ payments, now: clock, log: overrides.log }))) searchedAt = clock()
      await askPrice()
    })().finally(() => {
      sweeping = undefined
    }))
  const sweeper = setInterval(() => void sweepNow().catch((error) => log(`verifier: the sweep failed (${errorKind(error)})`)), SWEEP_EVERY_MS)
  sweeper.unref()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, resolve)
  })

  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    server,
    store,
    keys,
    sponsor: gift ? sponsor.publicKey : undefined,
    madeSecret,
    sweep: sweepNow,
    async close() {
      clearInterval(sweeper)
      await sweeping
      // No new request; a check between keeping its signature and taking its hold finishes first, for
      // up to CLOSE_WAIT_MS, so a deploy leaves no kept signature untaken.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      await Promise.race([handle.idle(), new Promise((resolve) => setTimeout(resolve, CLOSE_WAIT_MS).unref())])
      server.closeAllConnections()
      await closed
      store.close()
    },
  }
}
