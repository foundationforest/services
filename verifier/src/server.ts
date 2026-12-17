// The verifier's routes. The ones a person's app calls are POST with a JSON body, so nothing a person
// sends is ever in a URL: hosting platforms log the path of every request (Railway does, with the
// client's address). The payment page is a GET, and what it needs comes after its `#`, which no
// browser sends.
//
//   GET  /              who this verifier is, as canonical JSON (service.ts): its name; for each key,
//                       face, ID and strong, its verifier key and the names of its facts; the face
//                       check's consent and deletion texts, and whether free face checks are open; the
//                       ID check's sale, price and tries; the
//                       strong way's countries (ways.json); the recipe; and, with gifts, how many
//                       credits each gives
//   POST /face/session  {number} or {number, returnUrl}
//                                                 -> 201 {sessionId, url}   a face check for that number,
//                                                    while it has a free try left, Didit keeps no
//                                                    face of it and free face checks are open; Didit sends the
//                                                    person back to returnUrl, an app's own page, when
//                                                    its origin is in APP_ORIGINS
//   POST /face/signature {sessionId, number}      -> 200 {signature}        a signature from the face key
//                       with a gift, also {gift: "<the gift's reference>"}
//                                                 -> 200 {signature, gift: {ticket} or {error}}
//   POST /id/payment    {number, returnUrl}       -> 201 {payment, url}     a Stripe Checkout page for one
//                                                    ID check (stripe.ts), which holds its price; the
//                                                    payment carries the number, locked
//                                                    (`lockPayment`); Stripe sends the person back to
//                                                    returnUrl, on an origin in APP_ORIGINS
//                       {number}                  -> 201 {payment, clientSecret}
//                                                    the same payment, made to be embedded in the
//                                                    payment page, which sends the person nowhere
//   GET  /id/pay        #<clientSecret>           -> 200 the payment page (page.ts), which only the apps
//                                                    may frame: Stripe's embedded Checkout, and, once
//                                                    the person has paid, one message to the app
//   POST /id/session    {payment, way, country}, and documentType, returnUrl, either or both
//                                                 -> 201 {sessionId, url}   an ID check for the payment's
//                                                    number, on the way asked (`photo` or `strong`), for
//                                                    a document of that country (ISO 3166-1 alpha-3) and,
//                                                    when sent, of that type (P, ID, DL or RP), for a
//                                                    payment held less than 22 hours ago, with a try left
//   POST /id/signature  {sessionId, number, payment}
//                                                 -> 200 {face, id, strong} the ID check's signatures,
//                                                    for the payment that opened the session: the photo
//                                                    way's from the ID key, the strong way's from the
//                                                    strong key with one from the ID key when the number
//                                                    holds none, and one from the face key when it holds
//                                                    none; each a signature or null; its gift asked as the
//                                                    face signature's is
//   POST /id/cancel     {payment}                 -> 200 {cancelled: true}  the payment's hold cancelled,
//                                                    now or before (as after a signature that was not
//                                                    new), and the payment used up; 409 payment_used
//                                                    once its price was taken
//   POST /signature     {number}                  -> 200 {face, id, strong, faceTriesLeft, deletion}
//                                                    what is kept for it: its face signature or null,
//                                                    every ID and strong signature, each without its
//                                                    list, how many free face tries it has left, and its
//                                                    face's deletion: {state: "requested", runsOn} or
//                                                    {state: "done", doneOn}, 90 days after, or null
//   POST /delete        {number}                  -> 200 {deletion: {state: "done", doneOn}}
//                                                    its face deleted at once, for a number whose face
//                                                    Didit keeps: its Didit user deleted, every session
//                                                    of it with it, and its template purged; when Didit
//                                                    does not answer, {state: "requested", runsOn}, and
//                                                    the sweep finishes it; nothing undoes it
//
// Errors are `{error: <code>}`, each code in codes.ts: 400 a malformed body, 402 a payment not held
// (or not the one that opened the session), 403 a check that does not count (the code says why: one
// of Didit's refusals or the verifier's, which never pass, and `expired`, so the app starts a new
// session), 404 `not_found`, 409 a session already used for another number, a payment used up, its
// strong tries of a country used, the free face tries used or a face Didit already keeps, nothing to
// delete,
// 413 a body over 4 KB, 502 Didit or Stripe failing the request (logged by its status and codes,
// `why`), or Stripe's price not yet known, 503 the ID check not for sale (no Stripe). A refused or
// failed request uses nothing up, but for an ID check's refusals that end its payment (`ends`), and a
// face check's that are a try (`UNFINISHED`).
//
// Didit decides who is the same person (didit.ts): every session for number N, face or ID, is opened
// under N's keyed hash as its `vendor_data`, so Didit holds them as one user, and a signature is
// signed only for a session Didit approved, and only to N. Declined or In Review, it is refused with
// the code Didit's risks say (`reasonOf`), kept in the file (store.ts's `refused`) so the app gets that
// code when it asks for N, and deleted in Didit at once. A face check gives a new face signature; an
// ID check, a new ID or strong signature, and the ones N holds none of beside it: an ID check is a face
// check and a document, and the strong way is the photo way and the government. Before it signs, the
// verifier refuses, with codes of its own:
//
//   different_face   Didit holds N's face, and finds the selfie like no face of N's, at SAME_FACE or
//                    more: the session's own list, when it names N's template, else a face search
//                    (`sameFace`): a try like any other, which ends a payment only as its last
//   wrong_country    the document's issuing country is not the one the session was opened for
//   government_mismatch  on the strong way, the government step is not the country's in ways.json
//   id_unclear       a document with no birth date, no name, or no document number: it would count
//                    nobody
//   known_person     another number holds the scrambled copy of its first name, first last name and
//                    birth date (copies.ts), and is the same person (`seenBefore`): while Didit
//                    holds that number's face, when the session's own list of faces like its selfie
//                    names it; only for a number that holds no ID or strong signature
//   known_document   another number holds the scrambled copy of one of the document's numbers
//   known_name       the same copy, held by another number whose face Didit no longer holds (its
//                    person deleted it, or Didit kept no template of it), so no face can tell them
//                    apart: refused unless both IDs are of one country and one type and
//                    show different national numbers, two people. A try like any other, as another ID
//                    that shows a national number may pass
//
// Five years after Didit first kept a face, its number's copies are deleted, and match nothing.
//
// One free face check: a face session for N that Didit finished (approved, declined or in review) and
// that an app asked a signature of, signed or refused, is N's try, once (store.ts); after FACE_TRIES, N
// opens no face session, `face_tries_used`: a lost signature comes back from `POST /signature`, and a
// face refused takes the ID check. A face Didit estimates under FACE_AGE is refused, `face_young`, a try
// like any other refusal. Nor does N while Didit keeps its face, `face_kept`: Didit keeps it
// with no user, so its face workflow, which declines a face it has seen, would refuse N's own.
//
// One payment opens up to ID_TRIES ID sessions in its first 22 hours (store.ts), of either way, all
// for its number, and at most a country's `tries` (ways.json) strong sessions of that country, and
// gives the signatures of one of the sessions it opened. Its price is only held until then: taken
// when that session's own signature, ID or strong, is new, its document not yet signed for N under
// that key, and cancelled when it is not, whatever signatures beside it are new. Cancelled too:
// when its check is refused as a person, a document or a face seen before (KNOWN), or as a person
// under 18, whose birth date the check read (ADULT_AGE); when its newest
// session, its last try, is refused; when the person cancels the check (`POST /id/cancel`); and by
// the search for old holds (`sweepHolds`), half an hour after its check ended: an ID check ends 23 hours
// after its payment was held, at the latest (ID_CHECK_FOR_MS), so the hold goes within 24 hours. A
// strong session refused uses its try like any other; the next may be on the photo way.
//
// The gifts (gift.ts): the face gift with N's first face signature, once; an ID check's gift with each
// new ID or strong signature, once a session. A signature made beside another carries none. The reference
// a gift was given for is kept only for its session's hour: the same reference then gets the same
// ticket.
//
// A session gives its signatures to one number. Sent again with it within the hour after it was first
// signed, it gives the same signatures: Didit still has the decision. After that hour it is refused,
// `session_used`. The sweep (`sweep`), every minute: after a session's hour, deletes it in Didit,
// keeping its face template (didit.ts) only when Didit held none of N and N's face has not ended
// since, till that face's day; asks Didit about each session opened that gave no signature an hour,
// then six, after it opened, and deletes one Didit refused at once, face and all; deletes any other a
// day after it opened; finishes each face deletion `POST /delete` could not, deleting N's Didit user,
// every session of it with it, and purging N's template; and, five years after Didit first kept a
// face, purges its template and deletes the number's scrambled copies and the mark that its person
// deleted the face. N's face is held only while Didit keeps its template: a session deleted that kept
// none, or a template past the day Didit said, leaves N with none, as after a deletion. The hourly
// pass (`sweepUsers`) deletes each Didit user whose newest session opened 25 hours ago or more,
// keeping N's one template, with no user, while Didit holds N's face.
//
// No request is logged, and the client's address is never read.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { type Fact, type VerifierKey, type VerifierSignature, factsNumber, signPerson } from '@foundationforest/verifiers'
import { base64urlnopad } from '@scure/base'

import type { Code } from './codes.ts'
import { type Check, DOCUMENT_TYPES, type Decision, type DiditUser, DiditUnavailable, type Expected, type FaceCheck, type FaceMatch, judge, numberHash, reasonFor, refuses } from './didit.ts'
import { type Embedder, FaceError } from './face.ts'
import { type Gift, type GiftKind, referenceHash, ticketFor } from './gift.ts'
import { PHOTO, faceList, idList, saltsOf } from './facts.ts'
import { copyOf, markOf, nationalOf, numbersOf, personOf } from './copies.ts'
import { fromBytes32, numberIn, toBytes32 } from './number.ts'
import { payPage } from './page.ts'
import type { Ed25519Key } from './secret.ts'
import { FACE_TRIES, type IdKey, type KeptSignature, type Store, paymentHash, sessionHash } from './store.ts'
import { type Hold, PAYMENT, PaymentUnavailable, type Payments, type Price } from './stripe.ts'
import { COUNTRY, type Way } from './ways.ts'

const MAX_BODY = 4096
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An error answered as `{"error": "<code>"}`, by one of the codes in codes.ts. */
class HttpError extends Error {
  readonly status: number
  constructor(status: number, code: Code) {
    super(code)
    this.status = status
  }
}

/** The kind of error, never its message: a message can carry a URL, a key or a session. */
export const errorKind = (error: unknown) => (error instanceof Error ? error.constructor.name : typeof error)

/**
 * A code as Stripe's error types, codes and params and Didit's codes are written: lower case, digits,
 * `_`, `.` and brackets, at most 64 characters. Anything else Stripe or Didit sent, its own words and
 * a session's id among it, is never logged.
 */
const CODE = /^[a-z0-9_.[\]]{1,64}$/

/** A Stripe key's or a Checkout Session's shape: never logged, even where it would pass as a code. */
const STRIPE_SECRET = /^(?:sk|rk|pk|cs)_(?:test|live)_/

/** Whether something Stripe or Didit sent may go in a log line: shaped as a code, and not as a Stripe key or a Checkout Session. */
const loggable = (code: unknown): code is string => typeof code === 'string' && CODE.test(code) && !STRIPE_SECRET.test(code)

/**
 * Why a request to Stripe or Didit failed, for a log line: the error's kind, and, when it answered,
 * its HTTP status and the codes it sent that look like codes. Never a message.
 */
export function why(error: unknown): string {
  if (!(error instanceof PaymentUnavailable || error instanceof DiditUnavailable)) return errorKind(error)
  return [errorKind(error), ...(error.status === undefined ? [] : [String(error.status)]), ...error.codes.filter(loggable)].join(' ')
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, 'too_large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'bad_request')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'bad_request')
  return body as Record<string, unknown>
}

/** Exactly these fields, each a string: the service takes nothing it doesn't need. */
function fields(body: Record<string, unknown>, names: string[]): Record<string, string> {
  const keys = Object.keys(body)
  if (keys.length !== names.length || !names.every((n) => typeof body[n] === 'string')) throw new HttpError(400, 'bad_request')
  return body as Record<string, string>
}

/** Where Didit sends the person when the check is done: a page on one of the apps' origins, and nowhere else. */
function returnUrlIn(origins: string[], value: string): string {
  try {
    const url = new URL(value)
    if (origins.includes(url.origin)) return url.href
  } catch {
    // Refused below.
  }
  throw new HttpError(400, 'bad_return_url')
}

/** The locked part of a payment: a 12-byte nonce, the 32 bytes of its number, locked, and a 16-byte tag, in base64url. */
const LOCKED = /^[A-Za-z0-9_-]{80}$/

/**
 * A payment as the verifier answers it: its Checkout Session's id, a dot, and the number it was made
 * for, locked with AES-256-GCM under the payment key (secret.ts), the id bound in, so it opens ID
 * sessions for that number only and can be moved to no other. The app holds it, as it holds the
 * number; nothing else keeps the two side by side, and Stripe never sees the number.
 */
export function lockPayment(key: Uint8Array, payment: string, number: bigint): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(payment, 'utf8'))
  const locked = Buffer.concat([nonce, cipher.update(toBytes32(number)), cipher.final(), cipher.getAuthTag()])
  return `${payment}.${locked.toString('base64url')}`
}

/** A payment's Checkout Session's id and its number, or `bad_payment` for one this verifier did not make. */
export function openPayment(key: Uint8Array, value: string): { payment: string; number: bigint } {
  const dot = value.lastIndexOf('.')
  const payment = value.slice(0, dot)
  if (dot < 0 || !PAYMENT.test(payment) || !LOCKED.test(value.slice(dot + 1))) throw new HttpError(400, 'bad_payment')
  const locked = Buffer.from(value.slice(dot + 1), 'base64url')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, locked.subarray(0, 12))
    decipher.setAAD(Buffer.from(payment, 'utf8'))
    decipher.setAuthTag(locked.subarray(44))
    return { payment, number: fromBytes32(Buffer.concat([decipher.update(locked.subarray(12, 44)), decipher.final()])) }
  } catch {
    // Its tag does not check: altered, or locked under another verifier's key.
    throw new HttpError(400, 'bad_payment')
  }
}

/** The person's number at this verifier, from its decimal text. */
function numberOf(text: string | undefined): bigint {
  const number = numberIn(text)
  if (number === null) throw new HttpError(400, 'bad_number')
  return number
}

/** A request for a signature: a Didit session id, and the person's number at this verifier. */
function signatureRequest(input: Record<string, string>): { sessionId: string; number: bigint } {
  if (!UUID.test(input.sessionId!)) throw new HttpError(400, 'bad_session_id')
  return { sessionId: input.sessionId!, number: numberOf(input.number) }
}

/** The ways an ID check is asked by, as the app names them, and the check each is. */
const WAYS_ASKED: Record<string, IdKey> = { photo: 'id', strong: 'strong' }

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, {
    ...CORS,
    'cache-control': 'no-store',
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
  })
  res.end(body === undefined ? undefined : JSON.stringify(body))
}

/** One check: its Didit, and its workflow, the one its sessions are opened on; a session on any other is refused. */
export type CheckDeps = { check: FaceCheck; workflowId: string }

export type VerifierDeps = {
  /** The verifier's name, which every signature it signs carries. */
  verifierName: string
  /** The three checks, each its own workflow in one Didit application. */
  checks: Record<Check, CheckDeps>
  store: Store
  embedder: Embedder
  /** The three verifier keys: the face key, the ID key and the strong key. */
  verifierKeys: Record<Check, VerifierKey>
  /** The keys of a number's hash in `vendor_data`, of the facts' salts and of the scrambled copies, derived from the verifier's secret (secret.ts). */
  hashKeys: { vendorData: Uint8Array; salt: Uint8Array; copies: Uint8Array }
  /** The key a payment's number is locked under (`lockPayment`), derived the same way. */
  paymentKey: Uint8Array
  /** The strong way's countries, each with its government step (ways.json). */
  ways: Record<string, Way>
  /** `GET /`, canonical text, as it is now: its price comes once Stripe has said it, and `face.open` says whether free face checks are open. */
  about: (faceOpen: boolean) => string
  /** Free face checks closed by hand (`FACE_CLOSED`), whatever Didit's balance: no new face session. */
  faceClosed?: boolean
  /** The ID check's price, once Stripe has said it; null before, or without Stripe. */
  price?: () => Price | null
  /** Unset: no gifts. */
  gift?: { gift: Gift; sponsor: Ed25519Key }
  /** The origins a `returnUrl` may be on: the apps' own. Empty: none is taken. */
  appOrigins?: string[]
  /** Stripe, which the ID check is paid through. Unset: the ID check is not for sale. */
  payments?: Payments
  log?: (line: string) => void
  /** The clock, in ms; unset, the system's. */
  now?: () => number
}

/** How long after a session is first signed it may be sent again, and when the sweep deletes it in Didit. */
export const SIGNED_FOR_MS = 3_600_000

/** A day: how long after a session opened the sweep deletes it in Didit, face and all, when it gave no signature. */
export const OPEN_FOR_MS = 86_400_000

/** How often the sweep looks for sessions to delete. */
export const SWEEP_EVERY_MS = 60_000

/**
 * How long free face checks stay closed after Didit refused a new face session for want of credits,
 * without asking Didit again: so a crowd against an empty balance costs Didit one refused request in
 * that time, and a top-up opens them within it. Kept in memory: a restart opens them, and the next
 * face session asks Didit again. Once it is over, `GET /` says open before Didit is asked, as an app
 * that reads closed sends nobody, and nothing else would ask Didit again.
 */
export const FACE_CLOSED_FOR_MS = 5 * 60_000

/**
 * When the sweep asks Didit what a session opened that gave no signature came to: an hour after it
 * opened, then six. A session the app asks a signature of learns its decision then; one it never asks
 * about is deleted at its day whatever it came to, so asking each minute would only spend Didit's reads.
 */
export const ASK_AFTER_MS = [3_600_000, 6 * 3_600_000]

/** Every 15 minutes: how often the sweep searches Stripe for old holds to cancel (HOLD_FOR_MS). */
export const HOLDS_EVERY_MS = 15 * 60_000

/** 22 hours: how long after a payment was held it may open ID sessions. */
export const PAYS_FOR_MS = 22 * 3_600_000

/**
 * 23 hours: how long after its payment was held an ID check may give its signatures, at the latest,
 * whenever its session opened. After that its session is refused, `check_ended`, and the sweep deletes
 * it at Didit, so no ID session outlives its hold.
 */
export const ID_CHECK_FOR_MS = 23 * 3_600_000

/**
 * 23 hours 30 minutes: how long after it was held the search cancels a hold that nothing took or
 * cancelled. Half an hour after its check ended (ID_CHECK_FOR_MS), so a hold is never cancelled while
 * its check can still pass, nor between the look and the taking, which waits 20 seconds at most for
 * Stripe; the search, every 15 minutes, never holds the queue the taking is in. So a hold is gone by
 * 23 hours 45 minutes, and a sweep's time, after paying, within 24 hours.
 */
export const HOLD_FOR_MS = ID_CHECK_FOR_MS + 30 * 60_000

/** 1825 days, five years: how long after Didit first kept a face the sweep purges it, with its number's copies, as the consent says. */
export const FACE_KEPT_MS = 1825 * OPEN_FOR_MS

/**
 * How many days Didit is asked to keep a face template, at `at`, for a face held till `until`: the
 * days left, rounded up, at least one, so Didit never drops it before the sweep purges it on its day.
 */
export const keepDays = (until: number, at: number) => Math.max(1, Math.ceil((until - at) / OPEN_FOR_MS))

/** How often the hourly pass lists Didit's users (`sweepUsers`). */
export const USERS_EVERY_MS = 3_600_000

/**
 * 25 hours: how long after its newest session opened a Didit user is deleted. A session lives a day
 * at most before it gives a signature, and an hour after, so none of its user's is still open then.
 */
export const USER_KEPT_MS = OPEN_FOR_MS + SIGNED_FOR_MS

/**
 * When a face kept at `at` is deleted, with its Didit user and its number's copies: the start of the
 * UTC day its FACE_KEPT_MS end, so the file keeps the day, never the time a number was first signed,
 * which could be matched with the time a gift was used. So a face goes up to a day early, never late.
 */
export const faceUntil = (at: number) => Math.floor((at + FACE_KEPT_MS) / OPEN_FOR_MS) * OPEN_FOR_MS

/** 90 days: how long after a face deletion ran `POST /signature` still says so. */
export const DELETED_KEPT_MS = 90 * OPEN_FOR_MS

/**
 * 30 days: how long after it was held a payment's hash is kept. A payment opens sessions only in its
 * first 22 hours (PAYS_FOR_MS), and Stripe says when it was made, so one forgotten after 30 days opens
 * nothing, as one used up does.
 */
export const PAYMENT_KEPT_MS = 30 * OPEN_FOR_MS

/**
 * How like a face of N's, in Didit's percent, a selfie is to count as N's face (`sameFace`). Didit
 * leaves the threshold to its customer: its Face Search documents read 90 and above as a strong
 * likelihood of one person, 70 to 89 as possible, and below 70 as likely two. The rule is there to
 * catch a second person checking on someone's number, so only a strong match passes; a refusal uses
 * one try and ends no payment, so a person in bad light tries again. Another number's face needs no
 * such bar (`seenBefore`): a face Didit's own list names counts, as Didit lists only faces past its
 * own threshold.
 */
export const SAME_FACE = 90

/**
 * 16: the face check refuses a face Didit estimates younger, `face_young`, so the app can offer the
 * ID check. The highest age any EU country sets for a child's own yes; Didit's estimate is off by one
 * to two years on average at these ages, so a floor at 18 would send many young adults to the paid
 * check. A face Didit gives no estimate for is not refused. The estimate is kept nowhere.
 */
export const FACE_AGE = 16

/** 18: the ID check refuses a person whose birth date says younger, `under_18`, and ends the payment. */
export const ADULT_AGE = 18

/** Whether a birth date, YYYY-MM-DD as Didit reads it, says under `age` on the UTC day of `at`. */
export function under(age: number, birth: string, at: number): boolean {
  const [year, month, day] = birth.trim().split('-').map(Number) as [number, number, number]
  const today = new Date(at)
  const [y, m, d] = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()]
  return y - year < age || (y - year === age && (m < month || (m === month && d < day)))
}

/**
 * A face deletion run, for the number under this `vendor_data`: its Didit user deleted, every session
 * of it and any template kept on it with it, then its template, kept with no user, purged by its id;
 * then the file keeps that its person deleted it, and that the deletion ran. The user goes first, and
 * the template's id is read after: the hourly pass may keep that template with no user meanwhile, its
 * id in the file before it does, so it is read and purged here, never left behind. Throws when Didit
 * does not answer, the deletion still due, for the sweep. `POST /delete` runs it at once, the sweep
 * any not yet run; two at once ask Didit twice, which deletes or purges nothing more.
 */
export async function runDeletion(store: Store, check: FaceCheck, vendorData: string, now: number): Promise<void> {
  await check.deleteUser(vendorData)
  const template = store.heldFace(vendorData, now)?.template
  if (template) await check.purgeTemplates([template])
  store.faceDeleted(vendorData, now)
}

/**
 * Every minute: each session whose signature was first signed an hour ago or more deleted in Didit,
 * keeping its face template when its number had none there (store.ts) and still has its face, for the
 * days left till that face's day (`keepDays`), and the template's id kept, with the day Didit says it
 * purges it: one whose five years ended, or whose person's deletion ran, within the hour keeps none.
 * When Didit kept no template it was asked to, the number holds no face (`faceLost`), so its next
 * check keeps one. Then each session that gave no signature and whose time is over (OPEN_FOR_MS)
 * deleted in Didit, face and all, whatever it came to, so it is never asked about; and each ID
 * session not refused whose payment was held ID_CHECK_FOR_MS ago, or is used up, as it can give no
 * signature. Then Didit is asked
 * about each still open, an hour and six hours after it opened (`ASK_AFTER_MS`), and each it refused,
 * Declined or In Review, is kept with its code (`reasonFor`). Then each refused deleted in Didit at
 * once, face and all, without waiting for the app to ask. Its Didit user goes in the hourly pass
 * (`sweepUsers`). Then each face deletion not yet run (`runDeletion`), as one `POST /delete` could
 * not finish, or a minor's own face; and, for each face whose five years since Didit first kept it
 * are over, its template purged, deleted by its person or not, and with it its number's scrambled
 * copies and the mark of its deletion. Then each template Didit kept unasked (`strays`), purged. Then
 * each deletion that ran 90 days ago, each payment first used 30 days ago, and the reference of each
 * gift whose session's hour is over, forgotten. A deletion, a purge or a question Didit does not answer stays, for the next
 * sweep. Logs without the session: how many deletions, purges and questions failed and why the last
 * did (`why`), and what Didit said it did with a face when it kept no template it was asked to, when
 * that is shaped as a code (`loggable`).
 */
export async function sweep(deps: { store: Store; checks: Record<Check, FaceCheck>; vendorKey: Uint8Array; now?: () => number; log?: (line: string) => void; asked?: Map<string, number> }): Promise<void> {
  const log = deps.log ?? ((line) => console.log(line))
  const { store, checks } = deps
  const now = (deps.now ?? Date.now)()
  const failed = { sessions: 0, asked: 0, faces: 0, ended: 0, strays: 0, sessionsWhy: '', askedWhy: '', facesWhy: '', endedWhy: '', straysWhy: '' }
  /** Deletes a session in Didit, keeping its face template for `days` days if given: what Didit did, or null when it did not answer. */
  const remove = async (sessionId: string, check: Check, days?: number) => {
    try {
      return await checks[check].deleteSession(sessionId, days)
    } catch (error) {
      failed.sessions++
      failed.sessionsWhy = why(error)
      return null
    }
  }

  for (const { sessionId, kind: check, keepFace } of store.due(now - SIGNED_FOR_MS)) {
    // Kept only if Didit still holds the number's face: its five years may have ended, or its person's
    // deletion run, within the session's hour, and that end wins.
    const number = store.signedFor(sessionId)
    const vendorData = number === undefined ? undefined : numberHash(deps.vendorKey, number)
    const face = keepFace && vendorData !== undefined ? store.heldFace(vendorData, now) : undefined
    const days = face && keepDays(face.until, now)
    const deleted = await remove(sessionId, check, days)
    if (deleted === null) continue
    if (days !== undefined && deleted.template) store.setTemplate(vendorData!, deleted.template.template, deleted.template.expiresAt)
    // Kept as no template, or gone already, as with a Didit user deleted meanwhile: the number holds no face.
    else if (days !== undefined) store.faceLost(vendorData!)
    store.deleted(sessionId)
    if (days !== undefined && !deleted.template) log(`verifier: Didit kept no face template for a deleted session (${loggable(deleted.outcome) ? deleted.outcome : 'no code'})`)
  }

  // Each session whose time is over (OPEN_FOR_MS) goes first, whatever it came to, so none is asked about.
  for (const { sessionId, kind: check, gone } of store.stale(now - OPEN_FOR_MS)) {
    if (!gone && (await remove(sessionId, check)) === null) continue
    store.deleted(sessionId)
  }
  // So does each ID session not refused that can give no signature: its payment held ID_CHECK_FOR_MS
  // ago, or used up. A refused one stays, its code kept, till its time is over.
  for (const { sessionId, kind: check } of store.ended(now - ID_CHECK_FOR_MS)) {
    if ((await remove(sessionId, check)) === null) continue
    store.deleted(sessionId)
  }

  // Then each still open is asked about at ASK_AFTER_MS: how many of those it was asked at is kept in
  // memory, so after a restart a session is asked once more at most, at the first sweep.
  const asked = deps.asked ?? new Map<string, number>()
  const open = new Set<string>()
  for (const { sessionId, kind: check, openedAt } of store.undecided()) {
    open.add(sessionId)
    const due = ASK_AFTER_MS.filter((after) => now - openedAt >= after).length
    if (due <= (asked.get(sessionId) ?? 0)) continue
    let decision
    try {
      decision = await checks[check].decision(sessionId)
    } catch (error) {
      failed.asked++
      failed.askedWhy = why(error)
      continue
    }
    asked.set(sessionId, due)
    if (decision && refuses(decision)) store.refuse(sessionId, reasonFor(decision, check), decision.vendorData)
  }
  for (const sessionId of asked.keys()) if (!open.has(sessionId)) asked.delete(sessionId)

  // Then each refused, deleted in Didit at once; its refusal stays, for the app, till its time ends.
  for (const { sessionId, kind: check } of store.refusedNotGone()) if ((await remove(sessionId, check)) !== null) store.gone(sessionId)

  for (const vendorData of store.deletionsDue()) {
    try {
      await runDeletion(store, checks.face, vendorData, now)
    } catch (error) {
      failed.faces++
      failed.facesWhy = why(error)
    }
  }
  // Five years after Didit first kept a face: its template, already gone if its person deleted it, the
  // copies, and the mark of a deletion go together. A Didit user a later check made goes in the hourly
  // pass, with what Didit kept on it, as no face of its number is held any more.
  for (const { vendorData, template } of store.facesEnded(now)) {
    try {
      if (template) await checks.face.purgeTemplates([template])
      store.faceGone(vendorData)
    } catch (error) {
      failed.ended++
      failed.endedWhy = why(error)
    }
  }
  for (const template of store.strays()) {
    try {
      await checks.face.purgeTemplates([template])
      store.strayGone(template)
    } catch (error) {
      failed.strays++
      failed.straysWhy = why(error)
    }
  }
  store.forget(now - DELETED_KEPT_MS, now - PAYMENT_KEPT_MS, now - SIGNED_FOR_MS)

  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  if (failed.sessions) log(`verifier: ${plural(failed.sessions, 'session')} could not be deleted in Didit, kept for the next sweep (${failed.sessionsWhy})`)
  if (failed.asked) log(`verifier: Didit did not say what ${plural(failed.asked, 'session')} came to, asked again at the next sweep (${failed.askedWhy})`)
  if (failed.faces) log(`verifier: ${plural(failed.faces, 'face deletion')} could not be finished in Didit, tried again at the next sweep (${failed.facesWhy})`)
  if (failed.ended) log(`verifier: ${plural(failed.ended, 'face')} past ${failed.ended === 1 ? 'its' : 'their'} five years could not be purged in Didit, tried again at the next sweep (${failed.endedWhy})`)
  if (failed.strays) log(`verifier: ${plural(failed.strays, 'face template')} Didit kept unasked could not be purged, tried again at the next sweep (${failed.straysWhy})`)
}

/**
 * Every hour: each Didit user whose newest session opened USER_KEPT_MS ago or more deleted, with
 * every session of it, so what its checks left there (a name, a birth date, its IDs' countries) goes
 * about a day after its last check. Each is read again from Didit just before it goes, and the file
 * asked again then, as a check may have opened a session or given a signature since the list: a user
 * whose newest session is younger, or whose number has a session that gave a signature and is not
 * yet deleted in Didit, waits (that session's deletion keeps the face). While Didit holds its number's
 * face, that face is kept, with no user, for the days left till its day (`keepDays`): first the
 * templates Didit keeps on the user are listed, the one the file names kept (or, with none named, the
 * first, its id kept at once), and every other purged; then the user goes, and the file keeps the day
 * Didit says it purges the one kept. A purge Didit does not answer leaves the user for the next hour.
 * A template Didit keeps beside it unasked goes to `strays`, which the sweep purges, so no template
 * id is ever lost. A face whose template Didit no longer keeps is no face (`faceLost`). Any other user
 * goes with its templates. The application is the verifier's alone, so each of its users is a
 * number's. Whether Didit listed its users, so the next pass is due in an hour. Logs, without a user,
 * why the list failed, or how many users could not be deleted and why the last could not.
 */
export async function sweepUsers(deps: { store: Store; check: FaceCheck; vendorKey: Uint8Array; now?: () => number; log?: (line: string) => void }): Promise<boolean> {
  const log = deps.log ?? ((line) => console.log(line))
  const { store, check } = deps
  const now = (deps.now ?? Date.now)()
  let users
  try {
    users = await check.listUsers()
  } catch (error) {
    log(`verifier: Didit did not list its users, asked again at the next sweep (${why(error)})`)
    return false
  }
  /** Whether the number under this `vendor_data` has a session that gave a signature, not yet deleted in Didit: read now. */
  const waiting = (vendorData: string) => store.due(Number.MAX_SAFE_INTEGER).some(({ sessionId }) => {
    const number = store.signedFor(sessionId)
    return number !== undefined && numberHash(deps.vendorKey, number) === vendorData
  })
  const old = (user: DiditUser | null) => user !== null && user.lastSessionAt <= now - USER_KEPT_MS
  let failed = 0
  let failedWhy = ''
  for (const listed of users) {
    if (!old(listed)) continue
    const { vendorData } = listed
    try {
      if (!old(await check.user(vendorData)) || waiting(vendorData)) continue
      const face = store.heldFace(vendorData, now)
      if (!face) {
        await check.deleteUser(vendorData)
        continue
      }
      const listedTemplates = await check.templatesOf(vendorData)
      const keep = face.template === null ? listedTemplates[0] : listedTemplates.find((t) => t.template === face.template)
      if (face.template === null) {
        // Held, named nowhere, and on no user: Didit keeps no template of it.
        if (!keep) {
          await check.deleteUser(vendorData)
          store.faceLost(vendorData)
          continue
        }
        store.setTemplate(vendorData, keep.template, keep.expiresAt)
      }
      const others = listedTemplates.filter((t) => t !== keep).map((t) => t.template)
      if (others.length > 0) await check.purgeTemplates(others)
      // N's template is kept with no user already, from an earlier user: this one goes with what is left on it.
      if (!keep) {
        await check.deleteUser(vendorData)
        continue
      }
      const kept = await check.deleteUser(vendorData, keepDays(face.until, now))
      const mine = kept.find((t) => t.template === keep.template)
      if (mine) store.setTemplate(vendorData, mine.template, mine.expiresAt ?? keep.expiresAt)
      else store.faceLost(vendorData)
      store.addStrays(kept.filter((t) => t !== mine).map((t) => t.template))
    } catch (error) {
      failed++
      failedWhy = why(error)
    }
  }
  if (failed) log(`verifier: ${failed} Didit user${failed === 1 ? '' : 's'} could not be deleted, tried again in an hour (${failedWhy})`)
  return true
}

/**
 * Cancels each hold Stripe has from the verifier, held 23 hours 30 minutes ago or more
 * (HOLD_FOR_MS), that nothing took or cancelled: whether Stripe answered the search, so the next is
 * due in 15 minutes (HOLDS_EVERY_MS). Logs, without a payment, why the search failed, or how many
 * cancels Stripe refused and why the last was.
 */
export async function sweepHolds(deps: { payments: Payments; now?: () => number; log?: (line: string) => void }): Promise<boolean> {
  const log = deps.log ?? ((line) => console.log(line))
  let outcome
  try {
    outcome = await deps.payments.cancelOld((deps.now ?? Date.now)() - HOLD_FOR_MS)
  } catch (error) {
    log(`verifier: the search for old holds failed, tried again at the next sweep (${why(error)})`)
    return false
  }
  if (outcome.failed) log(`verifier: ${outcome.failed} old hold${outcome.failed === 1 ? '' : 's'} could not be cancelled at Stripe, kept for the next search (${why(outcome.error)})`)
  return true
}

/** The 403s that are no try of a payment's: a session unfinished, or none of this check's. */
const NOT_A_TRY = new Set<string>(['not_approved', 'unknown_session', 'wrong_workflow'] satisfies Code[])

/** The 403s that are no free face try: those, and a session the person never finished, expired or abandoned. */
const UNFINISHED = new Set<string>([...NOT_A_TRY, 'expired'] satisfies string[])

/**
 * The refusals no other try of the same payment can pass: a person, a document or a face seen under
 * another number. Not `different_face`: a selfie in bad light may pass on the next try.
 */
const KNOWN = new Set<string>(['known_person', 'known_document', 'known_face'] satisfies Code[])

/** The refusals that end an ID check's payment whichever try it was: one seen before (KNOWN), and a person under 18. */
const ENDS_PAYMENT = new Set<string>([...KNOWN, 'under_18'] satisfies string[])
// Not `known_name`: another ID, one that shows a national number, may pass.

/** The verifier's request handler, and `idle`: once every check now in the queue of last steps (`settle`) is done, kept and taken. */
export type Handler = ((req: IncomingMessage, res: ServerResponse) => void) & { idle(): Promise<void> }

export function handler(deps: VerifierDeps): Handler {
  const { checks, store, embedder } = deps
  const log = deps.log ?? ((line) => console.log(line))
  const now = deps.now ?? Date.now
  /** The earliest first signing a session may have to be signed again now. */
  const since = () => now() - SIGNED_FOR_MS

  /** A 502: Stripe or Didit failed the request, and one log line says why (`why`). */
  function unavailable(code: 'face_check_unavailable' | 'payment_unavailable', error: unknown): HttpError {
    log(`verifier: ${code} (${why(error)})`)
    return new HttpError(502, code)
  }

  type Route = (body: Record<string, unknown>) => Promise<[number, unknown]>

  /** The `vendor_data` every session opened for this number carries, face or ID: its keyed hash (didit.ts). */
  const vendorData = (number: bigint) => numberHash(deps.hashKeys.vendorData, number)

  /** Till when Didit's last refusal of a face session for want of credits closes free face checks (FACE_CLOSED_FOR_MS). */
  let closedUntil = -Infinity
  /**
   * Whether a new free face check may open: not closed by hand, and Didit has not refused one for want
   * of credits in the last FACE_CLOSED_FOR_MS. It closes `POST /face/session` alone: a face session
   * already open is still signed, a signature handed back, a face deleted, and an ID check opened.
   */
  const faceOpen = () => !deps.faceClosed && now() >= closedUntil

  /**
   * A face session, for a number with a free try left whose face Didit does not keep, while free face
   * checks are open (`faceOpen`): `{number}`, or with `returnUrl` on an app's origin, where Didit sends
   * the person when it is done. Kept as opened, so the sweep deletes it.
   */
  async function openFace(body: Record<string, unknown>): Promise<[number, unknown]> {
    const input = fields(body, 'returnUrl' in body ? ['number', 'returnUrl'] : ['number'])
    const number = numberOf(input.number)
    const callback = input.returnUrl === undefined ? undefined : returnUrlIn(deps.appOrigins ?? [], input.returnUrl)
    if (store.faceTries(number) >= FACE_TRIES) throw new HttpError(409, 'face_tries_used')
    // Didit keeps N's face with no user once its user is deleted, so the face workflow, which declines
    // a face it has seen, would refuse N's own, its free try spent for nothing.
    if (store.faceKept(vendorData(number), now())) throw new HttpError(409, 'face_kept')
    // After the two above, so a number that could take no free face check anyway is told so, and goes
    // to the ID check, not to wait for free face checks to open.
    if (!faceOpen()) throw new HttpError(409, 'face_closed')
    let session
    try {
      session = await checks.face.check.createSession({ vendorData: vendorData(number), callback })
    } catch (error) {
      // Only a face session's refusal closes them: a balance may still cover a face check and not an
      // ID check, which costs more, so an ID session refused for want of credits closes nothing.
      if (error instanceof DiditUnavailable && error.noCredits) {
        closedUntil = now() + FACE_CLOSED_FOR_MS
        log(`verifier: free face checks closed for ${FACE_CLOSED_FOR_MS / 60_000} minutes, Didit has no credits (${why(error)})`)
        throw new HttpError(409, 'face_closed')
      }
      throw unavailable('face_check_unavailable', error)
    }
    store.opened(session.sessionId, 'face', now())
    return [201, session]
  }

  /** Stripe, or `not_for_sale`: the ID check is sold only through it. */
  function forSale(): Payments {
    if (!deps.payments) throw new HttpError(503, 'not_for_sale')
    return deps.payments
  }

  /**
   * A Stripe Checkout page for one ID check for a number, sending the person back to `returnUrl`, an
   * app's page; or, with no `returnUrl`, one to embed in the payment page, answered by its client
   * secret. None until Stripe has said what its price is, so the app can show the person the price
   * first; the payment answered carries the number, locked.
   */
  async function pay(body: Record<string, unknown>): Promise<[number, unknown]> {
    const payments = forSale()
    const input = fields(body, 'returnUrl' in body ? ['number', 'returnUrl'] : ['number'])
    const number = numberOf(input.number)
    const returnUrl = input.returnUrl === undefined ? undefined : returnUrlIn(deps.appOrigins ?? [], input.returnUrl)
    // Asked again at every sweep (service.ts), and logged there.
    if (!deps.price?.()) throw new HttpError(502, 'payment_unavailable')
    let made
    try {
      made = await payments.checkout(returnUrl)
    } catch (error) {
      throw unavailable('payment_unavailable', error)
    }
    const payment = lockPayment(deps.paymentKey, made.payment, number)
    return [201, 'url' in made ? { payment, url: made.url } : { payment, clientSecret: made.clientSecret }]
  }

  /** The payment page, with Stripe: the same for every payment, whose client secret it reads after its `#`. */
  const page = deps.payments && payPage(deps.payments.publishableKey, deps.appOrigins ?? [])

  /**
   * An ID session, for a payment, for the number it carries, on the way asked, for a document of
   * the country picked and, when sent, of the type picked, which Didit is told
   * (`expected_details`): Stripe is asked each time whether it holds the money, and since when,
   * since the search for old holds may have cancelled it; a payment held 22 hours ago or more
   * (PAYS_FOR_MS) opens none. Each session takes one of its tries, and on the strong way one of its
   * country's when ways.json limits them; a session Didit does not open gives them back. Kept as
   * opened with the payment and the presets, so only that payment gives its signatures, and the
   * sweep deletes it. The answer says how many tries the payment has left (`triesLeft`), so the app
   * need not count them.
   *
   * Didit answers an unfinished session of the same number on the same workflow again, with its own
   * presets (didit.ts): asked again for the same payment and presets, it is the same session, its
   * tries given back; opened for another payment or other presets, it is deleted in Didit and a new
   * one opened, so the person's page always takes the country and document they picked.
   */
  async function openId(body: Record<string, unknown>): Promise<[number, unknown]> {
    const payments = forSale()
    const input = fields(body, ['payment', 'way', 'country', ...('documentType' in body ? ['documentType'] : []), ...('returnUrl' in body ? ['returnUrl'] : [])])
    const { payment, number } = openPayment(deps.paymentKey, input.payment!)
    if (!Object.hasOwn(WAYS_ASKED, input.way!)) throw new HttpError(400, 'bad_way')
    const kind = WAYS_ASKED[input.way!]!
    const country = input.country!
    if (!COUNTRY.test(country)) throw new HttpError(400, 'bad_country')
    const documentType = input.documentType
    if (documentType !== undefined && !(DOCUMENT_TYPES as readonly string[]).includes(documentType)) throw new HttpError(400, 'bad_document_type')
    const way = kind === 'strong' ? deps.ways[country] : undefined
    if (kind === 'strong' && (!Object.hasOwn(deps.ways, country) || !way)) throw new HttpError(400, 'no_strong_way')
    const callback = input.returnUrl === undefined ? undefined : returnUrlIn(deps.appOrigins ?? [], input.returnUrl)
    const expected: Expected = { country, ...(documentType !== undefined && { documentType }) }
    const hash = paymentHash(payment)
    if (store.knowsPayment(hash) && store.triesLeft(hash) === 0) throw new HttpError(409, 'payment_used')
    let heldAt: number | null
    try {
      heldAt = (await payments.held(payment))?.at ?? null
    } catch (error) {
      throw unavailable('payment_unavailable', error)
    }
    if (heldAt === null || now() - heldAt >= PAYS_FOR_MS) throw new HttpError(402, 'not_paid')
    const limit = way?.tries === undefined ? undefined : { country, tries: way.tries }
    // Kept with when Stripe says it was held, so its check ends ID_CHECK_FOR_MS after it.
    const taken = store.takeTry(hash, heldAt, limit)
    if (taken !== 'ok') throw new HttpError(409, taken)
    const giveBack = () => store.giveBackTry(hash, limit?.country)
    const c = checks[kind]
    const same = (a: Uint8Array | undefined) => a !== undefined && Buffer.from(a).equals(Buffer.from(hash))
    for (let round = 0; ; round++) {
      let session
      try {
        session = await c.check.createSession({ vendorData: vendorData(number), callback, expected })
      } catch (error) {
        giveBack()
        throw unavailable('face_check_unavailable', error)
      }
      const before = store.openedAs(session.sessionId)
      if (!before) {
        store.opened(session.sessionId, kind, now(), hash, expected)
        return [201, { ...session, triesLeft: store.triesLeft(hash) }]
      }
      if (before.kind === kind && same(before.payment) && before.expected?.country === country && before.expected.documentType === documentType) {
        giveBack()
        return [201, { ...session, triesLeft: store.triesLeft(hash) }]
      }
      try {
        // Answered again after it was deleted: Didit is not doing as its documents say.
        if (round > 0) throw new DiditUnavailable('Didit answered a deleted session again')
        await c.check.deleteSession(session.sessionId)
      } catch (error) {
        giveBack()
        throw unavailable('face_check_unavailable', error)
      }
      store.deleted(session.sessionId)
    }
  }

  /**
   * What Didit decided for this session, if it passed and the session was opened for this number:
   * otherwise the refusal. A refusal the file keeps (`refused`, from the sweep or an earlier ask) is
   * answered as it is, with no question to Didit. One opened for another number, or under a
   * `vendor_data` that is no number's hash, gives its signature and its refusal to none but that one:
   * `session_used`, a 409, which ends no payment. Didit's refusal, Declined or In Review, is kept, so
   * the sweep deletes the session at once; so is the strong way's refusal of a session Didit
   * approved, `government_mismatch`, as every refusal of the verifier's own is (`refuse`).
   */
  async function decided(kind: Check, sessionId: string, number: bigint) {
    const c = checks[kind]
    const mine = vendorData(number)
    const kept = () => {
      const refusal = store.refusal(sessionId, mine)
      if (refusal) throw refusal.theirs ? new HttpError(403, refusal.code as Code) : new HttpError(409, 'session_used')
    }
    kept()
    // Only a session this verifier opened as this check, or one that gave a signature, is asked
    // about: a made-up session id never reaches Didit, and one opened as another check is answered
    // as Didit would, by its workflow.
    const opened = store.holds(sessionId) ? kind : store.openedAs(sessionId)?.kind
    if (opened === undefined) throw new HttpError(403, 'unknown_session')
    if (opened !== kind) throw new HttpError(403, 'wrong_workflow')
    let decision
    try {
      decision = await c.check.decision(sessionId)
    } catch (error) {
      throw unavailable('face_check_unavailable', error)
    }
    const refusal = judge(decision, c.workflowId, kind)
    if (refusal === 'unknown_session') {
      // Refused and deleted by the sweep while this request waited for Didit.
      kept()
      // A session that gave a signature and is gone from Didit was deleted: by the sweep, or by hand.
      if (store.holds(sessionId)) throw new HttpError(409, 'session_used')
    }
    if (refusal === 'unknown_session' || refusal === 'wrong_workflow') throw new HttpError(403, refusal)
    if (decision!.vendorData !== mine) throw new HttpError(409, 'session_used')
    if (refusal) {
      if (refuses(decision!) || refusal === 'government_mismatch') store.refuse(sessionId, refusal, decision!.vendorData)
      throw new HttpError(403, refusal)
    }
    return decision!
  }

  /**
   * The selfie the session took, and its embedding. A session whose selfie shows no face the face
   * model finds is refused as a face that can't be seen well, `face_unclear`, and kept as refused, so
   * the sweep deletes it at once, as one Didit refused.
   */
  async function selfie(kind: Check, sessionId: string, decision: Decision): Promise<{ photo: Uint8Array; embedded: Uint8Array }> {
    const unclear = () => refuse(sessionId, decision, 'face_unclear')
    if (!decision.faceImage) throw unclear()
    let photo: Uint8Array
    try {
      photo = await checks[kind].check.photo(decision.faceImage)
    } catch (error) {
      throw unavailable('face_check_unavailable', error)
    }
    try {
      return { photo, embedded: await embedder.embed(photo) }
    } catch (error) {
      if (error instanceof FaceError) throw unclear()
      throw error
    }
  }

  /** The faces Didit's face search finds like this selfie (`sameFace`). */
  async function faceSearch(photo: Uint8Array): Promise<FaceMatch[]> {
    try {
      return await checks.face.check.faceSearch(photo)
    } catch (error) {
      throw unavailable('face_check_unavailable', error)
    }
  }

  /**
   * The numbers, by `vendor_data`, whose faces Didit's list names, as the file knows them now: read
   * again inside the queue (`settle`), as a session of the same person under another number may have
   * given its signature meanwhile. A session's face is the number's it gave a signature to, and only if
   * Didit holds it under that number's `vendor_data`: a session that gave none is nobody's face, as
   * anyone who knows a number can open one. A kept template's face is the number whose face the file
   * keeps as that template (`faces`), or, while that number's Didit user lasts, its first day, the
   * number of the user Didit keeps it on.
   */
  function faceOwners(matches: FaceMatch[]): Set<string> {
    const kept = store.templateOwners(matches.filter((match) => match.source === 'retained_template' && match.templateId !== '').map((match) => match.templateId), now())
    const owners = new Set<string>()
    for (const match of matches) {
      if (match.source === 'session') {
        const number = store.signedFor(match.sessionId)
        if (number !== undefined && vendorData(number) === match.vendorData) owners.add(match.vendorData)
      } else if (match.source === 'retained_template') {
        const owner = kept.get(match.templateId) ?? match.vendorData
        if (owner) owners.add(owner)
      }
    }
    return owners
  }

  /**
   * Whether the selfie is the face Didit holds of this number, for a number whose face it holds: a face
   * of its own, found at SAME_FACE or more. Once N's Didit user is gone, Didit keeps N's template with
   * no user, and the session's own list (`decision.matches`) names it, by the id the file keeps: it
   * decides. Else, as in N's first day, when Didit keeps N's face on N's user and leaves it out of the
   * list, a face search (`faceSearch`): the template kept on N's user, or a session N signed. A number
   * whose face its person deleted, or Didit no longer keeps, or whose five years are over, holds none
   * to compare: the check passes (README.md, FAQ). Whether the file still keeps its face signature does
   * not matter, as after a key change. Otherwise `different_face`.
   */
  async function sameFace(sessionId: string, decision: Decision, number: bigint, photo: Uint8Array): Promise<void> {
    const face = store.heldFace(decision.vendorData, now())
    if (!face) return
    const listed = face.template === null ? undefined : decision.selfieMatches.find((match) => match.source === 'retained_template' && match.templateId === face.template)
    const found = listed ? [listed] : await faceSearch(photo)
    const own = (match: FaceMatch) =>
      match.source === 'retained_template'
        ? (face.template !== null && match.templateId === face.template) || match.vendorData === decision.vendorData
        : match.source === 'session' && match.sessionId !== sessionId && match.vendorData === decision.vendorData && store.signedFor(match.sessionId) === number
    if (!found.some((match) => match.similarity >= SAME_FACE && own(match))) throw refuse(sessionId, decision, 'different_face')
  }

  /** The store's answer, as the refusal it is. */
  function kept(outcome: ReturnType<Store['check']>): void {
    if (outcome === 'session_used' || outcome === 'payment_used') throw new HttpError(409, outcome)
    if (outcome === 'not_paid') throw new HttpError(402, outcome)
    if (outcome !== 'ok') throw new HttpError(403, outcome)
  }

  /**
   * A gift for this reference, asked with this session: a ticket for it, and the reference kept,
   * hashed, next to `key`, for the hour of the session that got it: the number, for the face gift;
   * the session, for an ID check's. The same reference asked for again within that hour gets the same
   * ticket; another, or any once the hour is over, gets `given`, as does a signature that is not new
   * (`isNew`); a check whose gift is 0, or a verifier with no gifts, `no_gift`. It rides with the
   * signature, and never holds it back.
   */
  function giveGift(kind: GiftKind, key: Uint8Array, reference: unknown, sessionId: string, isNew = true): Record<string, string> {
    if (!deps.gift || deps.gift.gift.credits[kind] === 0) return { error: 'no_gift' }
    if (!isNew) return { error: 'given' }
    const ticket = ticketFor(deps.gift.gift, kind, reference, deps.gift.sponsor)
    if (ticket === 'bad_gift') return { error: ticket }
    const given = store.giveGift(kind, key, referenceHash(reference as string), sessionId, since())
    if (given === 'other' || given === 'over') return { error: 'given' }
    return { ticket }
  }

  /**
   * A signature request's session and number, and `more` fields, and the gift's reference when one is
   * asked. A gift asked of a check that gives none is answered `no_gift`, beside its signature.
   */
  function signatureAsked(body: Record<string, unknown>, more: string[] = []): { sessionId: string; number: bigint; input: Record<string, string>; gift?: { reference: unknown } } {
    const { gift: reference, ...rest } = body
    const asked = 'gift' in body
    const input = fields(asked ? rest : body, ['sessionId', 'number', ...more])
    return { ...signatureRequest(input), input, ...(asked && { gift: { reference } }) }
  }

  /** A signature by this key, its facts made from the list (facts.ts), the list beside it. */
  const sign = (key: Check, number: bigint, factList: Fact[]): VerifierSignature =>
    signPerson(deps.verifierKeys[key], { name: deps.verifierName, number, facts: factsNumber(factList), factList })

  /** A signature as the file keeps it: its facts and its 64 bytes. */
  const toKept = (signature: VerifierSignature): KeptSignature => ({ facts: BigInt(signature.facts), signature: base64urlnopad.decode(signature.signature) })

  /** A kept signature as JSON, without its list: the list beside it was never kept. */
  const keptToJson = (key: Check, number: bigint, kept: KeptSignature): VerifierSignature => ({
    key: deps.verifierKeys[key].key,
    name: deps.verifierName,
    number: String(number),
    facts: String(kept.facts),
    signature: base64urlnopad.encode(kept.signature),
  })

  /** A refusal of this session, kept, so the sweep deletes it in Didit at once, as one Didit refused. */
  function refuse(sessionId: string, decision: Decision, code: Code): HttpError {
    store.refuse(sessionId, code, decision.vendorData)
    return new HttpError(403, code)
  }

  /**
   * A signature from the face key, for this number, from a face check Didit approved, of the face the
   * number holds when it holds one (`sameFace`). The session, asked again within its hour, gives the
   * same signature: its decision and its salts are the same. A session Didit finished, signed or
   * refused, is N's free try (`UNFINISHED`, store.ts).
   */
  async function faceSignature(body: Record<string, unknown>): Promise<[number, unknown]> {
    const { sessionId, number, gift } = signatureAsked(body)
    kept(store.check({ sessionId, number, since: since() }))
    const again = store.holds(sessionId)
    let signature
    try {
      const decision = await decided('face', sessionId, number)
      // Asked again within its hour after the file forgot the number's face signature (a minor's own
      // face): not signed again.
      if (again && !store.signatures(number).face) throw new HttpError(409, 'session_used')
      // A face Didit estimates under FACE_AGE: refused, using a try, so it is not tried again until the
      // estimate moves. Its estimate goes no further than this line.
      if (!again && !store.holds(sessionId) && decision.age !== null && decision.age < FACE_AGE) throw refuse(sessionId, decision, 'face_young')
      // Counted, so a Didit that stops sending the estimate shows: nothing of the person or the session.
      if (!again && decision.age === null) log("verifier: a face check's report carried no age estimate")
      const { photo, embedded } = await selfie('face', sessionId, decision)
      // A face session opened before N's face was kept, as by an ID check meanwhile. Read again here:
      // a request beside this one, as from a second tab, may have signed this session meanwhile, and so
      // given N the face this one would be compared with.
      if (!again && !store.holds(sessionId)) await sameFace(sessionId, decision, number, photo)
      // Signed, with the list its facts were made from beside it, and kept without it.
      signature = sign('face', number, faceList(embedder.model, embedded, saltsOf(deps.hashKeys.salt, sessionId)))
    } catch (error) {
      // Only a session N opened and that gave no signature counts, once: the store knows which.
      if (error instanceof HttpError && error.status === 403 && !UNFINISHED.has(error.message)) store.faceTry(sessionId, number)
      throw error
    }
    // Checked again, for good, inside one transaction: the session may have given a signature for
    // another number while this request waited for Didit.
    kept(store.remember({ sessionId, number, vendorData: vendorData(number), kind: 'face', since: since(), signedAt: now(), faceUntil: faceUntil(now()), signatures: { face: toKept(signature) } }))
    // Answered from what is kept: a session asked again while an under-18 ID check forgot the number's
    // face signature hands nothing back.
    if (again && !store.signatures(number).face) throw new HttpError(409, 'session_used')
    const answer: Record<string, unknown> = { signature }
    if (gift) answer.gift = giveGift('face', toBytes32(number), gift.reference, sessionId)
    return [200, answer]
  }

  /**
   * Takes a hold, once its signature is kept, with what the look before the keep found: asked once,
   * inside the queue every check shares, so a slow Stripe holds up no other check for long. Never
   * thrown, since the signature is kept and given either way. A hold found cancelled is logged, and
   * that check was free; one Stripe does not answer is logged and left for the search for old holds, which
   * cancels it unless Stripe took it after all.
   */
  async function take(payments: Payments, hold: Hold): Promise<void> {
    try {
      if (!(await payments.capture(hold))) log('verifier: a hold was found cancelled when its signature took it, so that check was free')
    } catch (error) {
      log(`verifier: a hold could not be taken at Stripe after its signature was kept, left for the search for old holds (${why(error)})`)
    }
  }

  /** Cancels a payment's hold at Stripe; one Stripe does not answer is left for the search for old holds (`sweepHolds`), and logged. */
  async function cancel(payments: Payments, payment: string): Promise<void> {
    try {
      await payments.cancel(payment)
    } catch (error) {
      log(`verifier: a hold could not be cancelled at Stripe, left for the search for old holds (${why(error)})`)
    }
  }

  /** An ID check whose payment was held at `heldAt` is over ID_CHECK_FOR_MS after it: `409 check_ended`. */
  function ended(heldAt: number | undefined): void {
    if (heldAt !== undefined && now() - heldAt >= ID_CHECK_FOR_MS) throw new HttpError(409, 'check_ended')
  }

  // One ID check's last steps at a time: checked again, kept, and its hold taken, so two requests at
  // once never both take money for one session, and money is taken only for signatures kept.
  let settling: Promise<unknown> = Promise.resolve()
  function settle<T>(steps: () => Promise<T>): Promise<T> {
    const run = settling.then(steps)
    settling = run.catch(() => {})
    return run
  }

  /**
   * An ID check's signatures for this number, from an ID session Didit approved, opened by the
   * payment sent, which gave no signature yet. The session that signed them, sent again within its
   * hour, gives them again with their lists beside them, using nothing. A refusal that ends the
   * payment cancels its hold: a person, a document or a face seen before
   * (KNOWN), or a person under 18, always; any other refusal of a session that will never pass, a face not the number's
   * among them, only for the payment's newest session, its last try, so an older one asked about
   * later never cancels a hold whose newest session may still pass.
   */
  async function idSignature(body: Record<string, unknown>): Promise<[number, unknown]> {
    const payments = forSale()
    const { sessionId, number, input, gift } = signatureAsked(body, ['payment'])
    // The payment's own number is the session's (its vendor_data): `decided` refuses any other.
    const { payment } = openPayment(deps.paymentKey, input.payment!)
    const hash = paymentHash(payment)
    // Over once its payment was held ID_CHECK_FOR_MS ago, deleted by the sweep or not. A session
    // signed before, asked again within its hour, still gives the same signatures, and one refused
    // still answers its code.
    if (!store.holds(sessionId) && !store.refusal(sessionId, vendorData(number))) ended(store.paidAt(hash))
    kept(store.check({ sessionId, number, since: since(), payment: hash }))
    const again = store.holds(sessionId)
    try {
      return await signId({ sessionId, number, payment, hash, again, gift })
    } catch (error) {
      const ends = error instanceof HttpError && error.status === 403 && !NOT_A_TRY.has(error.message)
      // A session signed meanwhile, by a request beside this one, never ends its payment.
      if (!again && ends && !store.holds(sessionId) && (ENDS_PAYMENT.has(error.message) || store.lastTry(sessionId))) {
        // In the queue an ID check's last steps take (`settle`): outside it, the hold could be cancelled
        // between another of its sessions' keep and its take, giving that signature for free.
        await settle(async () => {
          store.useUp(hash)
          await cancel(payments, payment)
        })
      }
      throw error
    }
  }

  /**
   * Whether another number already holds an ID check for this person, by its scrambled copy
   * (copies.ts): one that holds the same copy, and
   * - while Didit holds its face, the session's own list of faces like its selfie names it (`faces`,
   *   from `faceOwners`): Didit lists only faces past its own threshold, so a face named is the same
   *   face, refused, `known_person`, and a face not named passes, a stranger who shares a name and a
   *   birth date, and both are kept;
   * - once Didit no longer holds the face (its person deleted it, or Didit kept no template of it),
   *   `known_name`, unless it is in `twoPeople`: its ID and this one are of one country and one type,
   *   and show national numbers, which then differ, as the same one is refused before,
   *   `known_document`;
   * - with nothing kept for its face, never: its five years are over, and its copy with them.
   * `known_person` first, when both apply. A number that holds an ID or strong signature is never
   * refused by it: another ID of the same person is always fine, as its face matched its document.
   */
  function seenBefore(copy: Uint8Array, decision: Decision, twoPeople: Set<string>, faces: Set<string>): 'known_person' | 'known_name' | undefined {
    let seen: 'known_name' | undefined
    for (const vendorData of store.holders(copy)) {
      if (vendorData === decision.vendorData) continue
      const face = store.face(vendorData, now())
      if (face === 'held' && faces.has(vendorData)) return 'known_person'
      if (face === 'deleted' && !twoPeople.has(vendorData)) seen = 'known_name'
    }
    return seen
  }

  /**
   * The numbers whose face Didit no longer holds that hold this name copy and the mark of a national
   * number on an ID of this one's country and type: two people, if their numbers differ. Slow on
   * purpose, one scramble each, so made before the queue; a number whose face is deleted meanwhile is
   * not among them, and stays refused.
   */
  async function namesakes(copy: Uint8Array | undefined, decision: Decision): Promise<Set<string>> {
    const national = nationalOf(decision)
    if (!copy || !national) return new Set()
    const deleted = store.holders(copy).filter((vendorData) => vendorData !== decision.vendorData && store.face(vendorData, now()) === 'deleted')
    const marked = await Promise.all(deleted.map(async (vendorData) => (store.holdsMark(vendorData, await markOf(deps.hashKeys.copies, vendorData, national)) ? vendorData : null)))
    return new Set(marked.filter((vendorData) => vendorData !== null))
  }

  /**
   * The government step the strong way confirmed the person with, as `confirmed_by` says it: the
   * country's register, when every government step was a register's; the wallet, when it was one of
   * the country's wallets. Null for any other: the session ran a step ways.json does not list for its
   * country.
   */
  function governmentStep(country: string, decision: Decision): string | null {
    const way = Object.hasOwn(deps.ways, country) ? deps.ways[country] : undefined
    if (!way || decision.government.length === 0) return null
    if ('register' in way) return decision.government.every((step) => step.method === 'id_lookup') ? way.register : null
    const wallet = decision.government[0]!.wallet
    return decision.government.every((step) => step.method === 'wallet' && step.wallet === wallet) && way.wallets.includes(wallet) ? wallet : null
  }

  async function signId(a: { sessionId: string; number: bigint; payment: string; hash: Uint8Array; again: boolean; gift?: { reference: unknown } }): Promise<[number, unknown]> {
    const { sessionId, number, hash } = a
    let again = a.again
    const payments = deps.payments!
    // Its way: the session's, opened by this payment, or, signed again within its hour, kept with it.
    const kind: IdKey = (again ? store.kindOf(sessionId) : store.openedAs(sessionId)?.kind) === 'strong' ? 'strong' : 'id'
    const decision = await decided(kind, sessionId, number)
    // Read again after each wait below: a request beside this one, as from a second tab, may have
    // signed this session meanwhile. It is then this session asked again within its hour.
    again ||= store.holds(sessionId)
    const document = decision.document!
    // The country picked: the session's own; signed again, the one its document showed, as it was then.
    const country = again ? (document.issuing_state ?? '') : (store.openedAs(sessionId)?.expected?.country ?? '')
    if (document.issuing_state !== country) throw refuse(sessionId, decision, 'wrong_country')
    const confirmedBy = kind === 'strong' ? governmentStep(country, decision) : PHOTO
    if (confirmedBy === null) throw refuse(sessionId, decision, 'government_mismatch')
    // Signed again within its hour, the session's scrambled copies are kept already.
    const person = again ? null : personOf(decision, now())
    if (!again && !person) throw refuse(sessionId, decision, 'id_unclear')
    // Under 18 by the birth date read: nothing of the person is made, and the face comes first.
    const minor = !again && under(ADULT_AGE, person!.birth, now())
    // Slow on purpose, and on its own thread, outside the queue below.
    const copy = person && !minor ? await copyOf(deps.hashKeys.copies, person) : undefined
    const national = again || minor ? null : nationalOf(decision)
    const mark = national ? await markOf(deps.hashKeys.copies, decision.vendorData, national) : undefined
    const twoPeople = again || minor ? new Set<string>() : await namesakes(copy, decision)
    const numbers = again || minor ? [] : await numbersOf(deps.hashKeys.copies, decision)
    if (!again && !minor && numbers.length === 0) throw refuse(sessionId, decision, 'id_unclear')
    const { photo, embedded } = await selfie(kind, sessionId, decision)
    again ||= store.holds(sessionId)
    // The face the number holds, if any, read before the comparison: only a selfie that is that face
    // gets past it.
    const held = !again && minor ? store.heldFace(decision.vendorData, now()) : undefined
    if (!again) await sameFace(sessionId, decision, number, photo)
    if (minor && !again) {
      // A minor's own face: deleted at the next sweep, as a deletion due now, and the file's copy of
      // its face signature gone, so it is never handed back. Its free face tries count as used, so it
      // opens no new face check: the counter every try moves, and nothing that says the number is a
      // minor's. Its gifts stay as they are.
      // A request beside this one may have signed this session meanwhile (asked after midnight on the
      // birthday): that signature stands, and this one neither refuses nor deletes.
      if (store.holds(sessionId)) throw new HttpError(409, 'session_used')
      // Only the face compared: read again after the comparison, and acted on only if it is still the
      // one held before it. With no face Didit still holds, the selfie can't be told to be the number's
      // own, so nothing is deleted or forgotten: anyone under 18 who knows a number could otherwise
      // wipe its face signature.
      const still = store.heldFace(decision.vendorData, now())
      if (held && still && still.until === held.until && still.template === held.template) {
        store.deleteFaceNow(decision.vendorData, now())
        store.forgetFaceSignature(number)
        store.useFaceTries(number)
      }
      // Refused, and the payment ended, its hold cancelled (idSignature).
      throw refuse(sessionId, decision, 'under_18')
    }
    const salts = saltsOf(deps.hashKeys.salt, sessionId)
    const list = idList(embedder.model, embedded, document, confirmedBy, salts)
    // An ID check is a face check and a document, and the strong way is the photo way and the
    // government: its session gives the number the signatures it holds none of beside its own, with
    // the same salts, under no rule of their own and with no gift.
    const lead = sign(kind, number, list)
    const id = kind === 'strong' ? sign('id', number, list) : undefined
    const face = sign('face', number, faceList(embedder.model, embedded, salts))
    return settle(async () => {
      // Checked again: another request may have signed for this session or this payment meanwhile.
      kept(store.check({ sessionId, number, since: since(), payment: hash }))
      again ||= store.holds(sessionId)
      // Checked again: Didit and the scrambling took time.
      if (!again) ended(store.paidAt(hash))
      const held = store.signatures(number)
      // Here, one at a time, so two checks of one person or one document at once never both pass.
      if (!again) {
        const seen = copy && held.id.length === 0 && held.strong.length === 0 ? seenBefore(copy, decision, twoPeople, faceOwners(decision.matches)) : undefined
        if (seen === 'known_person') throw refuse(sessionId, decision, seen)
        if (numbers.some((copy) => store.holders(copy).some((vendorData) => vendorData !== decision.vendorData))) throw refuse(sessionId, decision, 'known_document')
        if (seen === 'known_name') throw refuse(sessionId, decision, seen)
      }
      const signatures = { [kind]: toKept(lead), ...(id && held.id.length === 0 && { id: toKept(id) }), ...(!held.face && { face: toKept(face) }) }
      // New: its document not yet signed for this number under its own key. Only a new signature takes
      // the hold and carries a gift; one beside it never does. A document already signed under this
      // key was signed with those beside it, so a check that is not new gives nothing new.
      const fresh = again ? store.gave(sessionId) : !store.holdsDocument(decision.vendorData, kind, numbers)
      const takes = !again && fresh
      // The hold still there: one that holds the money, or one taken in full before. Its PaymentIntent
      // is carried into the taking, so Stripe is asked for the payment once.
      let hold: Hold | null = null
      if (takes) {
        try {
          hold = await payments.held(a.payment)
        } catch (error) {
          throw unavailable('payment_unavailable', error)
        }
        // The hold was cancelled, by the search for old holds or at Stripe: this payment gives nothing more.
        if (hold === null) {
          store.useUp(hash)
          throw new HttpError(409, 'payment_used')
        }
        // And after the look, by the time Stripe gave: the search cancels only holds half an hour
        // older (HOLD_FOR_MS), so none is cancelled between this look and the taking.
        ended(hold.at)
      }
      kept(store.remember({ sessionId, number, vendorData: decision.vendorData, kind, since: since(), signedAt: now(), faceUntil: faceUntil(now()), signatures, gift: fresh, copy, mark, numbers, payment: hash }))
      // The price is taken only now, once the signature is kept, so it is never taken for nothing.
      if (hold) await take(payments, hold)
      if (!again && !takes) await cancel(payments, a.payment)
      // Read after `remember`: a signature beside the lead goes with the answer only when it is the one
      // N holds from this session, now or within its hour. The same facts mean the same session.
      const after = store.signatures(number)
      const answer: Record<string, unknown> = {
        face: after.face?.facts === BigInt(face.facts) ? face : null,
        id: kind === 'id' ? lead : id && after.id.some((kept) => kept.facts === BigInt(id.facts)) ? id : null,
        strong: kind === 'strong' ? lead : null,
      }
      if (a.gift) answer.gift = giveGift('id', sessionHash(sessionId), a.gift.reference, sessionId, fresh)
      return [200, answer]
    })
  }

  /**
   * The ID check cancelled, for a payment whose price was not taken: its hold cancelled at Stripe at
   * once, and the payment used up, so it opens no more sessions and gives no signature. In the same
   * queue as an ID check's last steps (`settle`), so a cancel and a signature never both win. A
   * payment whose price was taken, for a new signature, `payment_used`; one that holds nothing, unpaid
   * or unknown to Stripe, `not_paid`. One whose hold was cancelled before, by this route or by the
   * verifier (as after a signature that was not new), gets the same answer as the first time.
   */
  async function cancelId(body: Record<string, unknown>): Promise<[number, unknown]> {
    const payments = forSale()
    const { payment } = openPayment(deps.paymentKey, fields(body, ['payment']).payment!)
    return settle(async () => {
      let outcome
      try {
        outcome = await payments.cancel(payment)
      } catch (error) {
        throw unavailable('payment_unavailable', error)
      }
      if (outcome === 'taken') throw new HttpError(409, 'payment_used')
      if (outcome === 'none') throw new HttpError(402, 'not_paid')
      store.useUp(paymentHash(payment))
      return [200, { cancelled: true }]
    })
  }

  /** A day as the app is told it: its UTC date, YYYY-MM-DD. */
  const day = (at: number) => new Date(at).toISOString().slice(0, 10)

  /** What became of the number's ask to delete its face, as the app is told it, or null. */
  function deletionOf(number: bigint): Record<string, string> | null {
    const deletion = store.deletion(vendorData(number))
    if (!deletion) return null
    return deletion.state === 'requested' ? { state: deletion.state, runsOn: day(deletion.runsAt) } : { state: deletion.state, doneOn: day(deletion.doneAt) }
  }

  /**
   * What is kept for a number: its face signature, the first the face key signed for it, or null;
   * every ID and strong signature; each without its list; how many free face tries it has left; and
   * what became of its ask to delete its face, or null. A signature is no use without the seed behind
   * its number.
   */
  async function signatureBack(body: Record<string, unknown>): Promise<[number, unknown]> {
    const number = numberOf(fields(body, ['number']).number)
    const held = store.signatures(number)
    return [
      200,
      {
        face: held.face ? keptToJson('face', number, held.face) : null,
        id: held.id.map((kept) => keptToJson('id', number, kept)),
        strong: held.strong.map((kept) => keptToJson('strong', number, kept)),
        faceTriesLeft: Math.max(0, FACE_TRIES - store.faceTries(number)),
        deletion: deletionOf(number),
      },
    ]
  }

  /**
   * The person deletes their face, for a number whose face Didit holds, whatever signatures the file
   * keeps for it: at once, with the request (`runDeletion`), and nothing undoes it. The deletion is
   * kept due first, so when Didit does not answer the answer says it is asked, and the sweep finishes
   * it. Asked again before it ran, it is tried again; after it ran, only a face Didit holds again.
   */
  async function deleteFace(body: Record<string, unknown>): Promise<[number, unknown]> {
    const number = numberOf(fields(body, ['number']).number)
    const owner = vendorData(number)
    if (!store.faceKept(owner, now())) throw new HttpError(409, 'nothing_to_delete')
    store.deleteFaceNow(owner, now())
    try {
      await runDeletion(store, checks.face.check, owner, now())
    } catch (error) {
      log(`verifier: a face deletion could not be finished in Didit, tried again at the next sweep (${why(error)})`)
    }
    return [200, { deletion: deletionOf(number) }]
  }

  const routes: Record<string, Route> = {
    '/face/session': openFace,
    '/face/signature': faceSignature,
    '/id/payment': pay,
    '/id/session': openId,
    '/id/signature': idSignature,
    '/id/cancel': cancelId,
    '/signature': signatureBack,
    '/delete': deleteFace,
  }

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      try {
        if (req.method === 'OPTIONS') return send(res, 204)
        const path = req.url ?? ''
        if (path === '/') {
          if (req.method !== 'GET') throw new HttpError(405, 'get_only')
          res.writeHead(200, { ...CORS, 'cache-control': 'no-cache', 'content-type': 'application/json' })
          return void res.end(deps.about(faceOpen()))
        }
        if (path === '/id/pay') {
          if (req.method !== 'GET') throw new HttpError(405, 'get_only')
          if (!page) throw new HttpError(503, 'not_for_sale')
          res.writeHead(200, page.headers)
          return void res.end(page.html)
        }
        if (!Object.hasOwn(routes, path)) throw new HttpError(404, 'not_found')
        const route = routes[path]!
        if (req.method !== 'POST') throw new HttpError(405, 'post_only')
        const [status, body] = await route(await readBody(req))
        send(res, status, body)
      } catch (error) {
        if (error instanceof HttpError) return send(res, error.status, { error: error.message })
        log(`verifier: request failed (${errorKind(error)})`)
        send(res, 500, { error: 'internal' satisfies Code })
      }
    })()
  }
  // Waits on the queue's end until no step joined it meanwhile.
  const idle = async () => {
    for (let last = settling; ; last = settling) {
      await last
      if (last === settling) return
    }
  }
  return Object.assign(handle, { idle })
}
