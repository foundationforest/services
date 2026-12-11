// A stand-in for Didit and for Stripe, an embedder that knows people by name, a fresh verifier secret, a person's number at the verifier, and the check that the file keeps nothing it shouldn't.

import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { newSeed, verifierNumber } from '@foundationforest/keys'
import { hex } from '@scure/base'

import type { Check, Decision, Document, Expected, FaceCheck, FaceMatch, Government, Template } from '../src/didit.ts'
import { EMBEDDING_BYTES, FaceError, type Embedder } from '../src/face.ts'
import { fromBytes32 } from '../src/number.ts'
import { paymentHash, sessionHash } from '../src/store.ts'
import type { Payments, Price } from '../src/stripe.ts'

export const FACE_WORKFLOW = '7f9f3c52-1b1e-4c4b-9d0f-2a6e4b1c0d11'
export const ID_WORKFLOW = '0b6e2f1a-3c4d-4e5f-8a9b-1c2d3e4f5a6b'
export const STRONG_WORKFLOW = '5d2c8e4a-6b1f-4a3e-9c7d-8e0f1a2b3c4d'
export const VERIFIER_NAME = 'verifier.test.forest.example'

/** The selfie of `person`, as the stand-in Didit names it: the test embedder reads the name back. */
export const selfie = (person: string) => `https://didit.example/photo/${person}`

/** The person a selfie shows, by its address's last part. */
const personIn = (url: string | null) => (url ?? '').split('/').at(-1) ?? ''

/**
 * What a face check that passed looks like: approved, one liveness step approved, the person's
 * selfie. Its `vendor_data`, left empty, is the one the session was opened under (`FakeFaceCheck.set`),
 * and its `matches` are Didit's when it is asked (`FakeFaceCheck.decision`).
 */
export const passed = (person: string, over: Partial<Decision> = {}): Decision => ({
  workflowId: FACE_WORKFLOW,
  vendorData: '',
  status: 'Approved',
  liveness: [{ status: 'Approved' }],
  documents: [],
  government: [],
  faceMatches: [],
  matches: [],
  risks: [],
  faceImage: selfie(person),
  document: null,
  mrz: null,
  ...over,
})

/** A document number of its own for each last name, so two people's documents never share one. */
export const numberFor = (lastName: string) => `N${createHash('sha256').update(lastName).digest('hex').slice(0, 8).toUpperCase()}`

/** A document as Didit reads one: its text fields, by Didit's names. */
export const doc = (lastName: string, over: Document = {}): Document => ({
  first_name: 'Ada',
  last_name: lastName,
  full_name: `Ada ${lastName}`,
  date_of_birth: '1990-04-01',
  issuing_state: 'GBR',
  document_type: 'Passport',
  document_number: numberFor(lastName),
  address: '12 St James Square, London',
  ...over,
})

/** What an ID check that passed looks like: the document, the liveness step and the face match, each approved. */
export const passedId = (person: string, document: Document = doc(person), over: Partial<Decision> = {}): Decision =>
  passed(person, { workflowId: ID_WORKFLOW, documents: [{ status: 'Approved' }], faceMatches: [{ status: 'Approved' }], document, ...over })

/** A register's answer, Didit's ID lookup: approved, with the name and birth date the document shows unless told otherwise. */
export const register = (document: Document, over: Partial<Government> = {}): Government => ({
  method: 'id_lookup',
  status: 'Approved',
  wallet: '',
  name: document.full_name ?? '',
  birth: document.date_of_birth ?? '',
  ...over,
})

/** A wallet's answer: its provider as Didit names it, approved, with the document's name and birth date unless told otherwise. */
export const wallet = (provider: string, document: Document, over: Partial<Government> = {}): Government => register(document, { method: 'wallet', wallet: provider, ...over })

/** A document of Argentina, whose strong way is its register, `arg_renaper`. */
export const argentine = (lastName: string, over: Document = {}) => doc(lastName, { issuing_state: 'ARG', document_type: 'Identity Card', document_number: numberFor(`ARG ${lastName}`), ...over })

/**
 * What a strong check that passed looks like: the ID check's steps, and the government step, by
 * default the register of the document's country, each approved.
 */
export const passedStrong = (person: string, document: Document = argentine(person), government: Government[] = [register(document)], over: Partial<Decision> = {}): Decision =>
  passedId(person, document, { workflowId: STRONG_WORKFLOW, government, ...over })

/**
 * Faces by name: each person's embedding is a fixed random direction made from their name, so one
 * person matches themselves exactly and two people hardly at all. The photo `none` has no face.
 */
export function namedFaces(): Embedder & { embedded: number } {
  const faces = {
    model: 'test-model',
    embedded: 0,
    async embed(photo: Uint8Array) {
      const name = new TextDecoder().decode(photo)
      if (name === 'none') throw new FaceError('no_face')
      faces.embedded++
      return faceOf(name)
    },
  }
  return faces
}

/** The embedding `namedFaces` gives `name`. */
export function faceOf(name: string): Uint8Array {
  const values = Float32Array.from({ length: EMBEDDING_BYTES / 4 }, (_, i) => createHash('sha256').update(`${name}/${i}`).digest().readInt32LE(0) / 2 ** 31)
  const out = new Uint8Array(EMBEDDING_BYTES)
  const view = new DataView(out.buffer)
  const length = Math.hypot(...values)
  values.forEach((v, i) => view.setFloat32(i * 4, v / length, true))
  return out
}

/** A person's seed and their number at the test verifier, as their app derives it. */
export async function person(): Promise<{ seed: Uint8Array; number: bigint }> {
  const seed = newSeed()
  return { seed, number: await verifierNumber(seed, VERIFIER_NAME) }
}

/** A person's number at the test verifier, from a fresh seed. */
export const aNumber = async () => (await person()).number

/** What Didit refusing a check looks like: Declined, or In Review, with the risks of the warnings that set it. */
export const refusedWith = (risks: string[], over: Partial<Decision> = {}): Decision => passed('nobody', { status: 'Declined', liveness: [{ status: 'Declined' }], risks, ...over })

/** How like two faces Didit's face search says they are, in percent: the same person, and two people. */
export const SAME = 97
export const OTHER = 12

/** A day, in ms: what Didit keeps a template for, a number of. */
const DAY = 86_400_000

/**
 * One Didit application, as the three checks share it: the sessions it holds, open or decided, each
 * under its Didit user's `vendor_data`, and the decisions of those that came to one; its users, each
 * with when its newest session opened, by `clock`; and the face templates it kept, by id, each under
 * its user's `vendor_data`, or none once that user was deleted keeping it, of the person its selfie
 * showed, till it expires, by `clock`: then it is purged, as Didit purges one.
 */
export class FakeApplication {
  readonly sessions = new Map<string, Decision>()
  /** Each session Didit holds, open or decided, by id: its user's `vendor_data`. */
  readonly held = new Map<string, string>()
  /** Each Didit user, by `vendor_data`: when its newest session opened. */
  readonly users = new Map<string, number>()
  readonly templates = new Map<string, { vendorData: string | null; person: string; expiresAt: number }>()
  /** Each template purged, by id, in order. */
  readonly purged: string[] = []
  /** The clock Didit opens sessions and keeps templates by: the verifier's, in the harness. */
  clock: () => number = Date.now
  /** How like their own face a person's selfie is found, in percent: SAME unless a test sets it, as for a selfie in bad light. */
  likeness = SAME

  /** The templates Didit keeps now: one past its day is purged. */
  live(): [string, { vendorData: string | null; person: string; expiresAt: number }][] {
    for (const [template, face] of this.templates) if (face.expiresAt <= this.clock()) this.templates.delete(template)
    return [...this.templates]
  }
}

/**
 * Didit, as far as one check sees it: its workflow's sessions, in the application the three checks
 * share. A test says what each session came to with `set`. With `hold`, decisions wait until the test
 * lets them go, so two requests can both be waiting at once. A photo is its selfie address's last
 * part, the person's name. With `reuse`, it answers a session of the same `vendor_data` it opened
 * that came to nothing yet, as Didit does, with the presets it was first opened with.
 */
export class FakeFaceCheck implements FaceCheck {
  readonly sessions: Map<string, Decision>
  readonly application: FakeApplication
  down = false
  /** What Didit not answering throws, whichever way it is down. */
  fail: Error = new Error('down')
  photoDown = false
  waiting = 0
  /** How many sessions Didit was asked to open, and how many it opened. */
  created = 0
  opened = 0
  /** Didit answering an unfinished session of the same user again, as it does (didit.ts). */
  reuse = false
  /** The callback each session was opened with, by session id. */
  readonly callbacks = new Map<string, string | undefined>()
  /** The `vendor_data` each session was opened under, by session id. */
  readonly vendorData = new Map<string, string>()
  /** The presets each session was opened with, `expected_details` as Didit is sent them, by session id. */
  readonly expected = new Map<string, Expected | undefined>()
  /**
   * Each session deleted, in order, and those deleted keeping the face; with `deleteDown`, Didit does
   * not answer a deletion; `outcome` is what it says it did with a face it was asked to keep.
   */
  readonly deleted: string[] = []
  readonly keptFaces: string[] = []
  deleteDown = false
  outcome = 'retained_with_user'
  /** The days each face template was asked to be kept, a session's or a user's, in order. */
  readonly keepDays: number[] = []
  /** How many times Didit was asked what a session decided. */
  asked = 0
  /** The days Didit keeps a template it is asked to keep, whatever it is asked: unset, as asked. */
  retention: number | undefined
  /** Each Didit user read alone, by `vendor_data`, in order. */
  readonly read: string[] = []
  /**
   * Run as Didit takes each call of the hourly pass, before it answers (a list once it has read its
   * users): what happens meanwhile, as a check that comes then.
   */
  meanwhile: ((call: 'list' | 'user' | 'templatesOf' | 'deleteUser', vendorData: string) => Promise<void>) | undefined
  /**
   * Each Didit user deleted, by `vendor_data`, in order, and those deleted keeping their face; with
   * `usersDown`, Didit does not answer a user's deletion, and with `listDown`, a list of users.
   */
  readonly deletedUsers: string[] = []
  readonly keptUsers: string[] = []
  usersDown = false
  listDown = false
  /** With `purgeDown`, Didit does not answer a purge. */
  purgeDown = false
  /** Each face searched for, by the person its photo shows; with `searchDown`, Didit does not answer a search. */
  readonly searched: string[] = []
  searchDown = false
  #gate: Promise<void> | undefined

  constructor(application: FakeApplication = new FakeApplication()) {
    this.application = application
    this.sessions = application.sessions
  }

  /** The application's: the same for the three checks. */
  get likeness(): number {
    return this.application.likeness
  }

  set likeness(value: number) {
    this.application.likeness = value
  }

  async createSession({ vendorData, callback, expected }: { vendorData: string; callback?: string; expected?: Expected }) {
    if (this.down) throw this.fail
    this.created++
    const open = this.reuse && [...this.vendorData].find(([id, v]) => v === vendorData && !this.sessions.has(id) && this.application.held.has(id))
    if (open) return { sessionId: open[0], url: `https://verify.example/session/${open[0]}` }
    this.opened++
    const sessionId = randomUUID()
    this.callbacks.set(sessionId, callback)
    this.vendorData.set(sessionId, vendorData)
    this.expected.set(sessionId, expected)
    this.application.held.set(sessionId, vendorData)
    this.application.users.set(vendorData, this.application.clock())
    return { sessionId, url: `https://verify.example/session/${sessionId}` }
  }

  /** What a session came to: `decision`, under the `vendor_data` it was opened with unless the decision names one. */
  set(sessionId: string, decision: Decision) {
    this.sessions.set(sessionId, { ...decision, vendorData: decision.vendorData || this.vendorData.get(sessionId) || '' })
  }

  hold(): () => void {
    let release!: () => void
    this.#gate = new Promise((r) => (release = r))
    return () => {
      this.#gate = undefined
      release()
    }
  }

  /** What the session came to, with the faces its liveness step lists like its selfie (`listed`). */
  async decision(sessionId: string) {
    this.asked++
    this.waiting++
    try {
      await (this.#gate ?? new Promise((r) => setImmediate(r)))
      if (this.down) throw this.fail
      const decision = this.sessions.get(sessionId)
      return decision ? { ...decision, matches: this.listed(decision) } : null
    } finally {
      this.waiting--
    }
  }

  /**
   * The faces Didit lists like a decision's selfie, as its liveness step does: those of the same
   * person, past its threshold, at `likeness`: each Approved session it holds and each template it
   * keeps, its own user's left out. Read when the decision is asked, as if each session had finished
   * after every other: two checks of one person at once each name the other.
   */
  listed(decision: Decision): FaceMatch[] {
    const who = personIn(decision.faceImage)
    if (!who) return []
    return [
      ...[...this.sessions]
        .filter(([, d]) => d.vendorData !== decision.vendorData && d.status === 'Approved' && personIn(d.faceImage) === who)
        .map(([sessionId, d]) => ({ sessionId, source: 'session', templateId: '', vendorData: d.vendorData, similarity: this.likeness })),
      ...this.application
        .live()
        .filter(([, t]) => t.vendorData !== decision.vendorData && t.person === who)
        .map(([templateId, t]) => ({ sessionId: '', source: 'retained_template', templateId, vendorData: t.vendorData ?? '', similarity: this.likeness })),
    ]
  }

  /** When a template kept now for `days` days expires: `retention` days on, when set. */
  #expires(days: number): number {
    return this.application.clock() + (this.retention ?? days) * DAY
  }

  /** A face kept, as Didit keeps one: a new template, under its user, of the person the selfie shows. */
  #keep(decision: Decision, days: number): Template {
    const template = randomUUID()
    const expiresAt = this.#expires(days)
    this.application.templates.set(template, { vendorData: decision.vendorData, person: personIn(decision.faceImage), expiresAt })
    return { template, expiresAt }
  }

  async deleteSession(sessionId: string, keepDays?: number) {
    if (this.deleteDown) throw this.fail
    if (!this.application.held.delete(sessionId)) return { outcome: 'gone', template: null }
    const decision = this.sessions.get(sessionId)
    this.sessions.delete(sessionId)
    this.deleted.push(sessionId)
    // A session opened that came to nothing is deleted too, and is then gone from Didit.
    if (!decision || keepDays === undefined) return { outcome: 'deleted', template: null }
    this.keptFaces.push(sessionId)
    this.keepDays.push(keepDays)
    return { outcome: this.outcome, template: this.outcome === 'retained_with_user' ? this.#keep(decision, keepDays) : null }
  }

  /** The user and every session of it, open ones too; its templates purged, or with `keepDays` kept with no user. */
  async deleteUser(vendorData: string, keepDays?: number) {
    if (this.usersDown) throw this.fail
    await this.meanwhile?.('deleteUser', vendorData)
    this.deletedUsers.push(vendorData)
    if (keepDays !== undefined) {
      this.keptUsers.push(vendorData)
      this.keepDays.push(keepDays)
    }
    for (const [sessionId, owner] of this.application.held) {
      if (owner !== vendorData) continue
      this.application.held.delete(sessionId)
      this.sessions.delete(sessionId)
    }
    this.application.users.delete(vendorData)
    const kept: Template[] = []
    for (const [template, face] of this.application.live()) {
      if (face.vendorData !== vendorData) continue
      if (keepDays === undefined) this.application.templates.delete(template)
      else {
        face.vendorData = null
        face.expiresAt = this.#expires(keepDays)
        kept.push({ template, expiresAt: face.expiresAt })
      }
    }
    return kept
  }

  /** Its users as they were when asked, whatever happens `meanwhile`. */
  async listUsers() {
    if (this.listDown) throw this.fail
    const users = [...this.application.users].map(([vendorData, lastSessionAt]) => ({ vendorData, lastSessionAt }))
    await this.meanwhile?.('list', '')
    return users
  }

  async user(vendorData: string) {
    if (this.listDown) throw this.fail
    await this.meanwhile?.('user', vendorData)
    this.read.push(vendorData)
    const lastSessionAt = this.application.users.get(vendorData)
    return lastSessionAt === undefined ? null : { vendorData, lastSessionAt }
  }

  async templatesOf(vendorData: string) {
    if (this.listDown) throw this.fail
    await this.meanwhile?.('templatesOf', vendorData)
    return this.application
      .live()
      .filter(([, face]) => face.vendorData === vendorData)
      .map(([template, face]) => ({ template, expiresAt: face.expiresAt }))
  }

  async purgeTemplates(templates: string[]) {
    if (this.purgeDown) throw this.fail
    for (const template of templates) {
      this.application.templates.delete(template)
      this.application.purged.push(template)
    }
  }

  async photo(url: string) {
    if (this.photoDown) throw this.fail
    return new TextEncoder().encode(personIn(url))
  }

  /**
   * Every face in the application like the photo's: each session's selfie, of any check, and each
   * template kept, the same person at `likeness` percent, anyone else at OTHER.
   */
  async faceSearch(photo: Uint8Array): Promise<FaceMatch[]> {
    if (this.searchDown) throw this.fail
    const who = new TextDecoder().decode(photo)
    this.searched.push(who)
    const like = (other: string) => (other === who ? this.likeness : OTHER)
    return [
      ...[...this.sessions]
        .filter(([, d]) => d.faceImage)
        .map(([sessionId, d]) => ({ sessionId, source: 'session', templateId: '', vendorData: d.vendorData, similarity: like(personIn(d.faceImage)) })),
      ...this.application.live().map(([templateId, t]) => ({ sessionId: '', source: 'retained_template', templateId, vendorData: t.vendorData ?? '', similarity: like(t.person) })),
    ]
  }
}

/** The one Price the stand-in Stripe sells: $5 for an ID check, either way. */
export const PRICE: Price = { amount: 500, currency: 'usd' }

/**
 * Stripe, as far as the verifier sees it: its Price, unless `priceDown`; the Checkout pages it made,
 * each with the page it sends the person back to; and each payment's hold: when it was held, by
 * `clock`, and whether it is held, taken or cancelled. A test pays one with `pay`, by its Checkout
 * Session's id.
 */
export class FakePayments implements Payments {
  /** Its payments are `cs_test_…`, as a test key's are. */
  readonly test = true
  readonly publishableKey = 'pk_test_standin'
  /** The page each Checkout page sends the person back to, or undefined for one embedded, by its Checkout Session's id. */
  readonly returnUrls = new Map<string, string | undefined>()
  /** The client secret of each embedded Checkout page, by its Checkout Session's id. */
  readonly clientSecrets = new Map<string, string>()
  /** Stripe not answering for its Price alone. */
  priceDown = false
  readonly #holds = new Map<string, { at: number; state: 'held' | 'taken' | 'cancelled' | 'refunded' }>()
  readonly #clock: () => number
  down = false
  /** What Stripe not answering throws. */
  fail: Error = new Error('down')
  /** How many times Stripe was asked whether a payment holds its money. */
  asked = 0
  /** The `before` of each search for old holds. */
  readonly searched: number[] = []
  /** The `from` and `before` of each search for payments to refund. */
  readonly refundsSearched: [number, number][] = []

  constructor(clock: () => number = Date.now) {
    this.#clock = clock
  }

  async price() {
    if (this.down || this.priceDown) throw this.fail
    return PRICE
  }

  async checkout(returnUrl: string | undefined) {
    if (this.down) throw this.fail
    const payment = `cs_test_${randomBytes(24).toString('hex')}`
    this.returnUrls.set(payment, returnUrl)
    if (returnUrl !== undefined) return { payment, url: `https://checkout.stripe.example/c/pay/${payment}` }
    const clientSecret = `${payment}_secret_${randomBytes(12).toString('hex')}`
    this.clientSecrets.set(payment, clientSecret)
    return { payment, clientSecret }
  }

  /** The payment paid, by its Checkout Session's id or as the verifier answered it. */
  pay(payment: string) {
    this.#holds.set(checkoutOf(payment), { at: this.#clock(), state: 'held' })
  }

  /** What became of a payment's hold, by its Checkout Session's id or as the verifier answered it. */
  state(payment: string) {
    return this.#holds.get(checkoutOf(payment))?.state
  }

  async held(payment: string) {
    this.asked++
    if (this.down) throw this.fail
    const hold = this.#holds.get(payment)
    return hold && hold.state !== 'cancelled' ? hold.at : null
  }

  async capture(payment: string) {
    if (this.down) throw this.fail
    const hold = this.#holds.get(payment)
    if (!hold || hold.state === 'cancelled') return false
    // As Stripe: a PaymentIntent refunded stays one whose price was taken.
    if (hold.state === 'held') hold.state = 'taken'
    return true
  }

  async cancel(payment: string) {
    if (this.down) throw this.fail
    const hold = this.#holds.get(checkoutOf(payment))
    if (!hold) return 'none' as const
    if (hold.state === 'held') hold.state = 'cancelled'
    return hold.state === 'taken' || hold.state === 'refunded' ? ('taken' as const) : ('cancelled' as const)
  }

  async cancelOld(before: number) {
    if (this.down) throw this.fail
    this.searched.push(before)
    let cancelled = 0
    for (const hold of this.#holds.values()) {
      if (hold.state === 'held' && hold.at < before) {
        hold.state = 'cancelled'
        cancelled++
      }
    }
    return { cancelled, failed: 0 }
  }

  /** Here a page is made, paid and held at once, so the time a hold was made stands for its page's. */
  async refundUnkept(from: number, before: number, kept: (payment: string) => boolean) {
    if (this.down) throw this.fail
    this.refundsSearched.push([from, before])
    const refunded: string[] = []
    for (const [payment, hold] of this.#holds) {
      if (hold.state === 'taken' && hold.at >= from && hold.at < before && !kept(payment)) {
        hold.state = 'refunded'
        refunded.push(payment)
      }
    }
    return { refunded, failed: 0 }
  }
}

/** A payment's Checkout Session's id: what comes before the dot in the payment the verifier answers. */
export const checkoutOf = (payment: string) => payment.split('.')[0]!

/** A fresh verifier secret as its file holds it, and its 32 bytes. */
export function secretJson(): { json: string; bytes: Uint8Array } {
  const bytes = new Uint8Array(randomBytes(32))
  // `secret`: the file's one field (secret.ts).
  return { json: JSON.stringify({ secret: hex.encode(bytes) }), bytes }
}

/** Every file SQLite may have written next to the database. */
const sideFiles = (path: string) => [`${path}-journal`, `${path}-wal`, `${path}-shm`]

const TABLES = [
  'CREATE TABLE copies (value BLOB NOT NULL, kind TEXT NOT NULL, owner BLOB NOT NULL, key TEXT NOT NULL, PRIMARY KEY (value, owner, key)) WITHOUT ROWID',
  'CREATE TABLE country_tries (payment BLOB NOT NULL, country TEXT NOT NULL, tries INTEGER NOT NULL, PRIMARY KEY (payment, country)) WITHOUT ROWID',
  'CREATE TABLE deletions (owner BLOB PRIMARY KEY, runs_at INTEGER NOT NULL, done_at INTEGER) WITHOUT ROWID',
  'CREATE TABLE face_tries (number BLOB PRIMARY KEY, tries INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE faces (owner BLOB PRIMARY KEY, until INTEGER NOT NULL, deleted INTEGER NOT NULL, template TEXT, expires INTEGER) WITHOUT ROWID',
  'CREATE TABLE gifts (number BLOB PRIMARY KEY, reference BLOB, at INTEGER) WITHOUT ROWID',
  'CREATE TABLE id_gifts (session BLOB PRIMARY KEY, reference BLOB NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE opened (session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, opened_at INTEGER NOT NULL, payment BLOB, try INTEGER, country TEXT, document_type TEXT) WITHOUT ROWID',
  'CREATE TABLE payments (hash BLOB PRIMARY KEY, tries INTEGER NOT NULL, used INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE refused (session_id TEXT PRIMARY KEY, code TEXT NOT NULL, owner BLOB NOT NULL, gone INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE sessions (hash BLOB PRIMARY KEY, number BLOB NOT NULL, kind TEXT NOT NULL, gift INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE signatures (number BLOB NOT NULL, key TEXT NOT NULL, facts BLOB NOT NULL, signature BLOB NOT NULL, PRIMARY KEY (number, key, facts)) WITHOUT ROWID',
  'CREATE TABLE strays (template TEXT PRIMARY KEY) WITHOUT ROWID',
  'CREATE TABLE to_delete (session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, signed_at INTEGER NOT NULL, keep_face INTEGER NOT NULL) WITHOUT ROWID',
]

/**
 * What the file should hold: the sessions that gave signatures, with their numbers and checks; the
 * signatures each number holds, by key, as many as there are, when they are not one face signature
 * and one of its session's own check per session; of those sessions, the ones not yet deleted in
 * Didit; the sessions opened that gave no signature and are not yet deleted, each with the payment
 * that opened it while it is open, or null; of those, each refused, with its code; each number's face
 * tries; the numbers given the face gift, and the sessions given an ID check's; each payment that
 * opened an ID session, by its Checkout Session's id, with its tries and whether it is used up; by
 * `vendor_data`, each number whose face Didit holds, each whose face it holds no more (its person
 * deleted it, or Didit kept no template of it), how many scrambled copies of each kind it holds, and
 * each face deletion with what became of it; and how many templates Didit kept unasked wait to be
 * purged.
 */
export type Kept = {
  sessions: [string, bigint, Check][]
  signatures?: [bigint, Check, number][]
  toDelete?: string[]
  opened?: [string, string | null][]
  refused?: [string, string][]
  faceTries?: [bigint, number][]
  gifts?: bigint[]
  idGifts?: string[]
  payments?: [string, number, boolean][]
  faces?: string[]
  deletedFaces?: string[]
  names?: [string, number][]
  documents?: [string, number][]
  /** By keyed hash, how many marks of a national number each number holds. */
  marks?: [string, number][]
  deletions?: [string, 'requested' | 'done'][]
  strays?: number
  /** Text, or bytes such as a reference's hash, that is nowhere in the file. */
  never: (string | Uint8Array)[]
}

/**
 * The file holds fourteen tables and nothing else: each session that gave a signature as the hash of
 * its id, next to its number and its check; the signatures each number holds, by key; those sessions
 * not yet deleted in Didit, by id; each number's face tries; the sessions opened that gave no
 * signature and are not yet deleted, by id, each with the hash of the payment that opened it or none,
 * and those refused, with their codes; the numbers given the face gift and the sessions given an ID
 * check's, each with a hash of its reference while its hour lasts; each payment as the hash of its id, with its tries and whether
 * it is used up, and when; by the number's keyed hash, whose faces Didit holds, its scrambled copies
 * and its face deletions; the templates Didit kept unasked, by id alone; and nothing else. None of `never` (names, birth dates, document numbers,
 * embeddings, a gift's reference) is anywhere in its bytes, no payment id and no other session id is in the
 * clear, and no journal is left beside it.
 */
export function assertKept(path: string, expected: Kept): void {
  for (const side of sideFiles(path)) assert.equal(existsSync(side), false, `no ${side} is left`)
  const file = readFileSync(path)
  for (const text of expected.never) assert.equal(file.includes(Buffer.from(text)), false, `${typeof text === 'string' ? text.slice(0, 24) : Buffer.from(text).toString('hex').slice(0, 24)} is not in the file`)
  const payments = expected.payments ?? []
  for (const [payment] of payments) {
    for (const text of [payment, checkoutOf(payment)]) assert.equal(file.includes(Buffer.from(text)), false, 'no payment and no Checkout Session id is in the clear')
  }
  const toDelete = expected.toDelete ?? []
  for (const [sessionId] of expected.sessions) {
    if (!toDelete.includes(sessionId)) assert.equal(file.includes(Buffer.from(sessionId)), false, 'no deleted session id is in the clear')
  }
  const opened = expected.opened ?? []

  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const schema = db.prepare('SELECT sql FROM sqlite_master ORDER BY name').all()
    assert.deepEqual(schema.map((t) => t.sql), TABLES, 'fourteen tables, and no index or other table beside them')
    const sessions = db
      .prepare('SELECT hash, number, kind FROM sessions')
      .all()
      .map((r) => `${Buffer.from(r.hash as Uint8Array).toString('hex')} ${fromBytes32(r.number as Uint8Array)} ${r.kind}`)
      .sort()
    const want = expected.sessions.map(([id, n, kind]) => `${Buffer.from(sessionHash(id)).toString('hex')} ${n} ${kind}`).sort()
    assert.deepEqual(sessions, want, 'each session that gave a signature, hashed, next to its number and its check')
    const signatures = db
      .prepare('SELECT number, key, count(*) AS n FROM signatures GROUP BY number, key')
      .all()
      .map((r) => `${fromBytes32(r.number as Uint8Array)} ${r.key} ${r.n}`)
      .sort()
    // By default: one face signature for each number a session signed for, and one of its own key for each ID or strong session.
    const counted = new Map<string, number>()
    for (const [, n] of expected.sessions) counted.set(`${n} face`, 1)
    for (const [, n, kind] of expected.sessions) if (kind !== 'face') counted.set(`${n} ${kind}`, (counted.get(`${n} ${kind}`) ?? 0) + 1)
    const wantSignatures = expected.signatures?.map(([n, key, count]) => `${n} ${key} ${count}`) ?? [...counted].map(([k, count]) => `${k} ${count}`)
    assert.deepEqual(signatures, wantSignatures.sort(), 'the signatures each number holds, by key, and nothing beside them')
    const tries = db
      .prepare('SELECT number, tries FROM face_tries')
      .all()
      .map((r) => `${fromBytes32(r.number as Uint8Array)} ${r.tries}`)
      .sort()
    assert.deepEqual(tries, (expected.faceTries ?? []).map(([n, count]) => `${n} ${count}`).sort(), 'each number’s face tries, a count, and nothing of them beside it')
    const pending = db
      .prepare('SELECT session_id FROM to_delete')
      .all()
      .map((r) => r.session_id as string)
      .sort()
    assert.deepEqual(pending, [...toDelete].sort(), 'by id, only the sessions not yet deleted in Didit')
    const open = db
      .prepare('SELECT session_id, payment FROM opened')
      .all()
      .map((r) => `${r.session_id} ${r.payment ? Buffer.from(r.payment as Uint8Array).toString('hex') : 'none'}`)
      .sort()
    const wantOpen = opened.map(([id, payment]) => `${id} ${payment ? Buffer.from(paymentHash(checkoutOf(payment))).toString('hex') : 'none'}`).sort()
    assert.deepEqual(open, wantOpen, 'by id, the sessions opened that gave no signature and are not yet deleted, each beside its payment only while that is open')
    const refused = db
      .prepare('SELECT session_id, code FROM refused')
      .all()
      .map((r) => `${r.session_id} ${r.code}`)
      .sort()
    assert.deepEqual(refused, (expected.refused ?? []).map(([id, code]) => `${id} ${code}`).sort(), 'by id, the sessions refused, each with its code')
    const faceGifts = db
      .prepare('SELECT number FROM gifts')
      .all()
      .map((r) => fromBytes32(r.number as Uint8Array))
      .sort()
    assert.deepEqual(faceGifts, [...(expected.gifts ?? [])].sort(), 'the numbers given the face gift, and of the gift only a hash of its reference')
    const idGifts = db
      .prepare('SELECT session FROM id_gifts')
      .all()
      .map((r) => Buffer.from(r.session as Uint8Array).toString('hex'))
      .sort()
    assert.deepEqual(idGifts, (expected.idGifts ?? []).map((id) => Buffer.from(sessionHash(id)).toString('hex')).sort(), 'the sessions given an ID check’s gift, hashed, and of the gift only a hash of its reference')
    const paid = db
      .prepare('SELECT hash, tries, used FROM payments')
      .all()
      .map((r) => `${Buffer.from(r.hash as Uint8Array).toString('hex')} ${r.tries} ${r.used}`)
      .sort()
    const wantPaid = payments.map(([payment, tries, used]) => `${Buffer.from(paymentHash(checkoutOf(payment))).toString('hex')} ${tries} ${used ? 1 : 0}`).sort()
    assert.deepEqual(paid, wantPaid, 'each payment, hashed, with its tries and whether it is used up, and nothing beside it')
    const owner = (r: Record<string, unknown>) => Buffer.from(r.owner as Uint8Array).toString('hex')
    const faces = db.prepare('SELECT owner FROM faces WHERE deleted = 0').all().map(owner).sort()
    assert.deepEqual(faces, [...(expected.faces ?? [])].sort(), 'by its keyed hash, each number whose face Didit holds')
    const deleted = db.prepare('SELECT owner, until, template FROM faces WHERE deleted = 1').all()
    assert.deepEqual(deleted.map(owner).sort(), [...(expected.deletedFaces ?? [])].sort(), 'by its keyed hash, each number whose face Didit holds no more')
    assert.ok(deleted.every((r) => (r.until as number) > 0), 'each with the date its years end, which takes it and the copies')
    assert.ok(deleted.every((r) => r.template === null), 'and no template’s id: the template was purged, or never kept')
    assert.equal((db.prepare('SELECT count(*) AS n FROM strays').get() as { n: number }).n, expected.strays ?? 0, 'the templates Didit kept unasked, by id alone, till they are purged')
    const copies = (kind: string) => db.prepare('SELECT owner, count(*) AS n FROM copies WHERE kind = ? GROUP BY owner').all(kind).map((r) => `${owner(r)} ${r.n}`).sort()
    assert.deepEqual(copies('name'), (expected.names ?? []).map(([v, n]) => `${v} ${n}`).sort(), 'by its keyed hash, how many scrambled copies of who the person is each number holds')
    assert.deepEqual(copies('number'), (expected.documents ?? []).map(([v, n]) => `${v} ${n}`).sort(), 'by its keyed hash, how many scrambled copies of a document’s numbers each number holds, one a key')
    assert.deepEqual(copies('personal'), (expected.marks ?? []).map(([v, n]) => `${v} ${n}`).sort(), 'by its keyed hash, how many marks of a national number each number holds')
    assert.deepEqual(db.prepare("SELECT DISTINCT kind FROM copies WHERE kind NOT IN ('name', 'number', 'personal')").all(), [], 'a copy is of kind name, number or personal, the three kinds there are')
    const deletions = db.prepare('SELECT owner, done_at FROM deletions').all().map((r) => `${owner(r)} ${r.done_at === null ? 'requested' : 'done'}`).sort()
    assert.deepEqual(deletions, (expected.deletions ?? []).map(([v, state]) => `${v} ${state}`).sort(), 'by its keyed hash, each face deletion and what became of it')
  } finally {
    db.close()
  }
}
