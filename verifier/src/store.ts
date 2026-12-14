// The verifier's one file, fourteen tables:
//
//   sessions       for each check session that gave a signature: the SHA-256 of its id, the number it
//                  was signed for, which check it was (`face`, `id` or `strong`), and whether its
//                  signature was new and so carries a gift, so a session gives its signatures to one
//                  number only, is signed again within its hour as it was, and once its hour is over is
//                  known as used
//   signatures     for each number: the first signature the face key signed for it, and every
//                  signature the ID key and the strong key signed for it, each as its key, its facts
//                  and its 64 bytes, so a lost signature is handed back
//   to_delete      for each session that gave a signature, until its hour is over: its id, which check
//                  it was, when it was first signed, and whether Didit keeps its face (one whose
//                  number's face Didit held none of, `faces`), so it is signed again only within the
//                  hour after; then the sweep deletes the session in Didit, keeping its face template
//                  only if `faces` still holds it then, and the hourly pass leaves its Didit user till
//                  then; it goes once Didit has deleted the session
//   opened         for each session the verifier opened that gave no signature and is not yet deleted
//                  in Didit: its id, which check it was, when it opened, and `try`: for an ID session
//                  which of its payment's tries it was, with the SHA-256 of that payment while it is
//                  not used up, so it is signed only with that payment, its refusal ends the payment
//                  only when it was the last try, and the country and document type it was opened for;
//                  for a face session, 1 once it counted as its number's free try, so it counts once.
//                  The sweep asks Didit about it every minute, and deletes it in Didit, face and all, a
//                  day after it opened; it goes then, or moves to `to_delete` once it gives a signature
//   refused        for each opened session Didit refused (Declined or In Review), or that the verifier
//                  refused: its id, the code the app is told (codes.ts), the SHA-256 of the
//                  `vendor_data` Didit holds it under beside its id (`ownerOf`), and whether Didit has
//                  deleted it, so the sweep deletes it in Didit at once, face and all, and the app
//                  still gets its code when it asks, for that number only; it goes with its `opened`
//                  row, a day after the session opened
//   face_tries     for each number: how many of its face sessions Didit finished, signed or refused,
//                  or all FACE_TRIES once its own face is deleted after an ID check refused
//                  `under_18` (server.ts), so it opens no face session after FACE_TRIES; it goes when the face signature they
//                  gave is forgotten at start (`dropUnsigned`)
//   gifts          each number given its face signature's gift (gift.ts), so a person gets one; with
//                  a hash of the reference it was given for and when its session was first signed, so
//                  the same reference asked again gets the same ticket, only for that session's hour:
//                  then both go (`forget`), as the host could make the same hash from what it sees
//   id_gifts       the same for an ID check's gift, one a session: the SHA-256 of the session's id,
//                  so each new ID or strong signature gets one; the row goes after the session's hour,
//                  when the session gives nothing more
//   payments       each payment (stripe.ts) that opened an ID session: the SHA-256 of its Checkout
//                  Session's id, how many sessions it opened, whether it is used up (`used`: it gave
//                  signatures, or its hold was cancelled), and when Stripe says its money was held,
//                  so it opens at most ID_TRIES and gives one session's signatures, and its check ends
//                  on time; it goes 30 days after (server.ts)
//   country_tries  for each payment and each country ways.json limits (its `tries`): how many strong
//                  sessions of that country it opened; it goes with the payment
//   copies         for each ID check signed, its scrambled copies (copies.ts): each value and its
//                  kind, `name` (who), `number` (which document) or `personal` (the mark of a national
//                  number), and for a `number` copy the key it was signed under (`id` or `strong`),
//                  beside its number's keyed hash, the
//                  `vendor_data` its Didit user is under, so no other number gets an ID check for the
//                  same person or the same document, and one document is new under each key once; one
//                  row for the same value twice; it goes with the number's `faces` row, five years
//                  after Didit first kept its face
//   faces          each number's hash whose face Didit holds, and until when: five years after the
//                  template was kept, when the sweep purges the template and deletes its copies and
//                  the row; whether Didit no longer holds the face (`deleted`: its person deleted it,
//                  or Didit kept no template of it), which keeps the same date; the template's id at
//                  Didit, once Didit says it, so a number keeps one template, the sweep purges it by
//                  its id, and a match on it is known as this number's though Didit holds it with no
//                  user; and when Didit says it purges that template (`expires`), as the face is held
//                  only till then. So the copy knows whether a face is there to compare, and whether
//                  none is (`Face`)
//   strays         the id of each face template Didit kept with no user that the verifier did not ask
//                  it to keep, till the sweep purges it
//   deletions      each number's hash whose face its person asked to delete: when it runs, 28 days
//                  after the ask, and when it ran, so the app can say so; it goes 90 days after it ran
//
// Nothing else: no face, no embedding, no name, no birth date, no document, none of the list beside a
// signature, of a gift only a hash of its reference for its session's hour, and of a payment nothing of who paid or with what, no
// amount, and nothing beside a number. A session id is kept as its hash; in clear only in
// `to_delete`, `opened` and `refused`, with a time in the first two, for a day at most, so then the
// file names no Didit session. A face template's id is kept in clear in `faces` till its face ends or its
// five years do, and in `strays`, beside nothing, till it is purged. A payment sits beside the sessions it opened only there, and only until
// it is used up. The number links `sessions`, `signatures`, `face_tries` and the face gift: the hashes
// of the sessions signed for it; its keyed hash, which takes the verifier's secret to make, links
// `copies`, `faces` and `deletions`. Deleted bytes are overwritten (`secure_delete`).
//
// The file is this verifier's own: it opens no file the old verifier wrote, whose
// stamps are signed for other numbers by other keys (README.md, FAQ).

import { createHash, randomBytes } from 'node:crypto'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

import type { Check, Expected } from './didit.ts'
import type { Kind } from './copies.ts'
import { fromBytes32, toBytes32 } from './number.ts'

/** What the file keeps of a session id: its SHA-256, so the file lists no Didit session. */
export function sessionHash(sessionId: string): Uint8Array {
  return createHash('sha256').update(sessionId, 'utf8').digest()
}

/**
 * What the file keeps of whose a refused session is: the SHA-256 of its `vendor_data` and its id, so
 * it tells the number the session was opened for from any other, and no two rows tell they are one
 * number's.
 */
export function ownerOf(vendorData: string, sessionId: string): Uint8Array {
  return createHash('sha256').update(vendorData, 'utf8').update(Uint8Array.of(0)).update(sessionId, 'utf8').digest()
}

/** What the file keeps of a payment's id: its SHA-256, so the file lists no payment. */
export function paymentHash(payment: string): Uint8Array {
  return createHash('sha256').update(payment, 'utf8').digest()
}

/** How many ID sessions one payment opens, of either way: the first try and two more. */
export const ID_TRIES = 3

/** How many face sessions Didit may finish for a number, signed or refused, before it opens no more: one free face check. */
export const FACE_TRIES = 1

export type Remembered = 'ok' | 'session_used' | 'not_paid' | 'payment_used' | 'under_18'

/** A key's signature as the file keeps it, beside its number and key: its facts, and its 64 bytes. */
export type KeptSignature = { facts: bigint; signature: Uint8Array }

/** The signatures kept for a number: the first face signature, and every ID and strong signature. */
export type Kept = { face?: KeptSignature; id: KeptSignature[]; strong: KeptSignature[] }

/** An ID check's two kinds of signature: what a `number` copy is kept under. */
export type IdKey = 'id' | 'strong'

const keptSignature = (row: Record<string, unknown>): KeptSignature => ({ facts: fromBytes32(row.facts as Uint8Array), signature: new Uint8Array(row.signature as Uint8Array) })

/** A number's keyed hash as the file keeps it: the 32 bytes of its `vendor_data`'s hex. */
const owner = (vendorData: string) => Buffer.from(vendorData, 'hex')
const vendorDataOf = (row: Record<string, unknown>) => Buffer.from(row.owner as Uint8Array).toString('hex')

/**
 * Whether Didit holds a number's face; or holds none, its person deleted it or Didit kept no template
 * of it, or purged it before its years were over; none for one whose years are over, or that it never
 * held.
 */
export type Face = 'held' | 'deleted' | undefined

/** What became of a number's ask to delete its face: when it runs, or when it ran. */
export type Deletion = { state: 'requested'; runsAt: number } | { state: 'done'; doneAt: number }

/** What an opened session was opened as: its check, its payment while not used up, and for an ID session its country and document type. */
export type Opened = { kind: Check; payment?: Uint8Array; expected?: Expected }

export class Store {
  readonly #db: DatabaseSync
  readonly #session: StatementSync
  readonly #addSession: StatementSync
  readonly #addSignature: StatementSync
  readonly #signatures: StatementSync
  readonly #signaturesOf: StatementSync
  readonly #dropSignature: StatementSync
  /** Each gift: give one, and the reference one was given for, hashed, and when its session was first signed. */
  readonly #gifts: Record<'face' | 'id', { give: StatementSync; given: StatementSync }>
  readonly #forgetFaceReferences: StatementSync
  readonly #forgetIdGifts: StatementSync
  readonly #signedAt: StatementSync
  readonly #addToDelete: StatementSync
  readonly #due: StatementSync
  readonly #deleted: StatementSync
  readonly #addOpened: StatementSync
  readonly #openedAs: StatementSync
  readonly #tryOf: StatementSync
  readonly #ended: StatementSync
  readonly #paidAt: StatementSync
  readonly #stale: StatementSync
  readonly #closed: StatementSync
  readonly #unlink: StatementSync
  readonly #payment: StatementSync
  readonly #addPayment: StatementSync
  readonly #tries: StatementSync
  readonly #used: StatementSync
  readonly #countryTries: StatementSync
  readonly #addCountryTry: StatementSync
  readonly #faceTries: StatementSync
  readonly #markTry: StatementSync
  readonly #addFaceTry: StatementSync
  readonly #tryBack: StatementSync
  readonly #refuse: StatementSync
  readonly #refusal: StatementSync
  readonly #minorRefused: StatementSync
  readonly #toPoll: StatementSync
  readonly #toRefuse: StatementSync
  readonly #gone: StatementSync
  readonly #forgetRefusal: StatementSync
  readonly #addCopy: StatementSync
  readonly #holders: StatementSync
  readonly #holdsUnder: StatementSync
  readonly #dropCopies: StatementSync
  readonly #face: StatementSync
  readonly #heldFace: StatementSync
  readonly #setTemplate: StatementSync
  readonly #templateOwners: StatementSync
  readonly #addFace: StatementSync
  readonly #dropFace: StatementSync
  readonly #faceDeleted: StatementSync
  readonly #addStray: StatementSync
  readonly #strays: StatementSync
  readonly #strayGone: StatementSync
  readonly #facesEnded: StatementSync
  readonly #askDeletion: StatementSync
  readonly #deletion: StatementSync
  readonly #deleteNow: StatementSync
  readonly #forgetFace: StatementSync
  readonly #useFaceTries: StatementSync
  readonly #undo: StatementSync
  readonly #deletionsDue: StatementSync
  readonly #ran: StatementSync
  readonly #forgetDeletions: StatementSync
  readonly #forgetPayments: StatementSync
  readonly #forgetCountryTries: StatementSync

  constructor(path: string) {
    this.#db = new DatabaseSync(path)
    // `secure_delete` and `temp_store` last only as long as the connection, so they are set on every open.
    this.#db.exec(`
      PRAGMA secure_delete = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA journal_mode = DELETE;
    `)
    // The old verifier's file holds `stamps`: its numbers and keys are not these, so nothing in it carries over.
    if (this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stamps'").get() !== undefined) {
      this.#db.close()
      throw new Error("this file is the old verifier's, with its stamps: this verifier keeps a file of its own")
    }
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (hash BLOB PRIMARY KEY, number BLOB NOT NULL, kind TEXT NOT NULL, gift INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS signatures (number BLOB NOT NULL, key TEXT NOT NULL, facts BLOB NOT NULL, signature BLOB NOT NULL, PRIMARY KEY (number, key, facts)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS to_delete (session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, signed_at INTEGER NOT NULL, keep_face INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS opened (session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, opened_at INTEGER NOT NULL, payment BLOB, try INTEGER, country TEXT, document_type TEXT) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS refused (session_id TEXT PRIMARY KEY, code TEXT NOT NULL, owner BLOB NOT NULL, gone INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS face_tries (number BLOB PRIMARY KEY, tries INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS gifts (number BLOB PRIMARY KEY, reference BLOB, at INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS id_gifts (session BLOB PRIMARY KEY, reference BLOB NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS payments (hash BLOB PRIMARY KEY, tries INTEGER NOT NULL, used INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS country_tries (payment BLOB NOT NULL, country TEXT NOT NULL, tries INTEGER NOT NULL, PRIMARY KEY (payment, country)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS copies (value BLOB NOT NULL, kind TEXT NOT NULL, owner BLOB NOT NULL, key TEXT NOT NULL, PRIMARY KEY (value, owner, key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS faces (owner BLOB PRIMARY KEY, until INTEGER NOT NULL, deleted INTEGER NOT NULL, template TEXT, expires INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS strays (template TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS deletions (owner BLOB PRIMARY KEY, runs_at INTEGER NOT NULL, done_at INTEGER) WITHOUT ROWID;
    `)
    this.#session = this.#db.prepare('SELECT number, kind, gift FROM sessions WHERE hash = ?')
    this.#addSession = this.#db.prepare('INSERT OR IGNORE INTO sessions (hash, number, kind, gift) VALUES (?, ?, ?, ?)')
    this.#addSignature = this.#db.prepare('INSERT OR IGNORE INTO signatures (number, key, facts, signature) VALUES (?, ?, ?, ?)')
    this.#signatures = this.#db.prepare('SELECT key, facts, signature FROM signatures WHERE number = ? ORDER BY key, facts')
    this.#signaturesOf = this.#db.prepare('SELECT number, facts, signature FROM signatures WHERE key = ?')
    this.#dropSignature = this.#db.prepare('DELETE FROM signatures WHERE number = ? AND key = ? AND facts = ?')
    const gifts = (table: string, column: string) => ({
      give: this.#db.prepare(`INSERT OR IGNORE INTO ${table} (${column}, reference, at) VALUES (?, ?, ?)`),
      given: this.#db.prepare(`SELECT reference, at FROM ${table} WHERE ${column} = ?`),
    })
    this.#gifts = { face: gifts('gifts', 'number'), id: gifts('id_gifts', 'session') }
    // After its session's hour, a face gift keeps only its number, and an ID check's nothing.
    this.#forgetFaceReferences = this.#db.prepare('UPDATE gifts SET reference = NULL, at = NULL WHERE at <= ?')
    this.#forgetIdGifts = this.#db.prepare('DELETE FROM id_gifts WHERE at <= ?')
    this.#signedAt = this.#db.prepare('SELECT signed_at FROM to_delete WHERE session_id = ?')
    this.#addToDelete = this.#db.prepare('INSERT OR IGNORE INTO to_delete (session_id, kind, signed_at, keep_face) VALUES (?, ?, ?, ?)')
    this.#due = this.#db.prepare('SELECT session_id, kind, keep_face FROM to_delete WHERE signed_at <= ? ORDER BY signed_at')
    this.#deleted = this.#db.prepare('DELETE FROM to_delete WHERE session_id = ?')
    // An ID session's try: how many its payment has opened, this one among them.
    this.#addOpened = this.#db.prepare('INSERT OR IGNORE INTO opened (session_id, kind, opened_at, payment, try, country, document_type) VALUES (?, ?, ?, ?, (SELECT tries FROM payments WHERE hash = ?), ?, ?)')
    this.#openedAs = this.#db.prepare('SELECT kind, payment, country, document_type FROM opened WHERE session_id = ?')
    this.#tryOf = this.#db.prepare('SELECT try FROM opened WHERE session_id = ?')
    this.#ended = this.#db.prepare(
      "SELECT o.session_id, o.kind FROM opened o LEFT JOIN payments p ON p.hash = o.payment WHERE o.kind IN ('id', 'strong') AND o.session_id NOT IN (SELECT session_id FROM refused) AND (o.payment IS NULL OR p.at <= ?) ORDER BY o.opened_at",
    )
    this.#paidAt = this.#db.prepare('SELECT at FROM payments WHERE hash = ?')
    this.#stale = this.#db.prepare('SELECT o.session_id, o.kind, r.gone FROM opened o LEFT JOIN refused r ON r.session_id = o.session_id WHERE o.opened_at <= ? ORDER BY o.opened_at')
    this.#closed = this.#db.prepare('DELETE FROM opened WHERE session_id = ?')
    this.#unlink = this.#db.prepare('UPDATE opened SET payment = NULL WHERE payment = ?')
    this.#payment = this.#db.prepare('SELECT tries, used FROM payments WHERE hash = ?')
    this.#addPayment = this.#db.prepare('INSERT INTO payments (hash, tries, used, at) VALUES (?, 1, 0, ?)')
    this.#tries = this.#db.prepare('UPDATE payments SET tries = tries + ? WHERE hash = ? AND used = 0')
    // Used up, a payment opens no more sessions, and the file forgets how many it took.
    this.#used = this.#db.prepare(`UPDATE payments SET used = 1, tries = ${ID_TRIES} WHERE hash = ?`)
    this.#countryTries = this.#db.prepare('SELECT tries FROM country_tries WHERE payment = ? AND country = ?')
    this.#addCountryTry = this.#db.prepare('INSERT INTO country_tries (payment, country, tries) VALUES (?, ?, ?) ON CONFLICT (payment, country) DO UPDATE SET tries = tries + excluded.tries')
    this.#faceTries = this.#db.prepare('SELECT tries FROM face_tries WHERE number = ?')
    // A face session counts once, and only while it is opened and gave no signature.
    this.#markTry = this.#db.prepare("UPDATE opened SET try = 1 WHERE session_id = ? AND kind = 'face' AND try IS NULL")
    this.#addFaceTry = this.#db.prepare('INSERT INTO face_tries (number, tries) VALUES (?, 1) ON CONFLICT (number) DO UPDATE SET tries = tries + 1')
    this.#tryBack = this.#db.prepare('DELETE FROM face_tries WHERE number = ?')
    // Only a session opened and giving no signature is refused, and its first code stays.
    this.#refuse = this.#db.prepare('INSERT OR IGNORE INTO refused (session_id, code, owner, gone) SELECT session_id, ?, ?, 0 FROM opened WHERE session_id = ?')
    this.#refusal = this.#db.prepare('SELECT code, owner FROM refused WHERE session_id = ?')
    this.#minorRefused = this.#db.prepare(
      "SELECT 1 FROM refused WHERE code = 'under_18' AND (session_id = ? OR session_id IN (SELECT session_id FROM opened WHERE payment = ?)) LIMIT 1",
    )
    this.#toPoll = this.#db.prepare('SELECT session_id, kind, opened_at FROM opened WHERE session_id NOT IN (SELECT session_id FROM refused) ORDER BY opened_at')
    this.#toRefuse = this.#db.prepare('SELECT r.session_id, o.kind FROM refused r JOIN opened o ON o.session_id = r.session_id WHERE r.gone = 0 ORDER BY o.opened_at')
    this.#gone = this.#db.prepare('UPDATE refused SET gone = 1 WHERE session_id = ?')
    this.#forgetRefusal = this.#db.prepare('DELETE FROM refused WHERE session_id = ?')
    this.#addCopy = this.#db.prepare('INSERT OR IGNORE INTO copies (value, kind, owner, key) VALUES (?, ?, ?, ?)')
    this.#holders = this.#db.prepare('SELECT DISTINCT owner FROM copies WHERE value = ?')
    this.#holdsUnder = this.#db.prepare('SELECT 1 FROM copies WHERE value = ? AND owner = ? AND key = ?')
    this.#dropCopies = this.#db.prepare('DELETE FROM copies WHERE owner = ?')
    this.#face = this.#db.prepare('SELECT until, deleted, expires FROM faces WHERE owner = ?')
    // Held: Didit holds it at `at`, its years not over and its template not past the day Didit said.
    const held = 'deleted = 0 AND until > :at AND (expires IS NULL OR expires > :at)'
    this.#heldFace = this.#db.prepare(`SELECT until, template FROM faces WHERE owner = :owner AND ${held}`)
    this.#setTemplate = this.#db.prepare('UPDATE faces SET template = ?, expires = ? WHERE owner = ? AND deleted = 0')
    // No index: a list's few matches read the table once, an ID check at a time.
    this.#templateOwners = this.#db.prepare(`SELECT owner, template FROM faces WHERE ${held} AND template IN (SELECT value FROM json_each(:templates))`)
    // A face kept again after Didit stopped holding one is held again, till the date the first was kept
    // for: the copies, and the face, go five years after Didit first kept it, as the consent says.
    this.#addFace = this.#db.prepare('INSERT INTO faces (owner, until, deleted, template, expires) VALUES (?, ?, 0, NULL, NULL) ON CONFLICT (owner) DO UPDATE SET deleted = 0, template = NULL, expires = NULL WHERE deleted = 1 OR expires <= ?')
    this.#dropFace = this.#db.prepare('DELETE FROM faces WHERE owner = ?')
    // Deleted by its person, or kept by Didit as no template: kept, with its date, so it goes with the
    // copies when the years are over; its template is purged, or was never kept, and its id goes.
    this.#faceDeleted = this.#db.prepare('UPDATE faces SET deleted = 1, template = NULL, expires = NULL WHERE owner = ?')
    this.#addStray = this.#db.prepare('INSERT OR IGNORE INTO strays (template) VALUES (?)')
    this.#strays = this.#db.prepare('SELECT template FROM strays')
    this.#strayGone = this.#db.prepare('DELETE FROM strays WHERE template = ?')
    this.#facesEnded = this.#db.prepare('SELECT owner, template FROM faces WHERE until <= ? ORDER BY until')
    // Asked while one waits, the first stays; asked after one ran, it waits again.
    this.#askDeletion = this.#db.prepare('INSERT INTO deletions (owner, runs_at, done_at) VALUES (?, ?, NULL) ON CONFLICT (owner) DO UPDATE SET runs_at = excluded.runs_at, done_at = NULL WHERE done_at IS NOT NULL')
    this.#deletion = this.#db.prepare('SELECT runs_at, done_at FROM deletions WHERE owner = ?')
    this.#deleteNow = this.#db.prepare('INSERT INTO deletions (owner, runs_at, done_at) VALUES (?, ?, NULL) ON CONFLICT (owner) DO UPDATE SET runs_at = excluded.runs_at, done_at = NULL')
    this.#forgetFace = this.#db.prepare("DELETE FROM signatures WHERE number = ? AND key = 'face'")
    this.#useFaceTries = this.#db.prepare('INSERT INTO face_tries (number, tries) VALUES (?, ?) ON CONFLICT (number) DO UPDATE SET tries = MAX(tries, excluded.tries)')
    // Only before its day: from then the sweep may be running it, and a purge can't be taken back.
    this.#undo = this.#db.prepare('DELETE FROM deletions WHERE owner = ? AND done_at IS NULL AND runs_at > ?')
    this.#deletionsDue = this.#db.prepare('SELECT owner FROM deletions WHERE done_at IS NULL AND runs_at <= ? ORDER BY runs_at')
    this.#ran = this.#db.prepare('UPDATE deletions SET done_at = ? WHERE owner = ? AND done_at IS NULL')
    this.#forgetDeletions = this.#db.prepare('DELETE FROM deletions WHERE done_at <= ?')
    this.#forgetPayments = this.#db.prepare('DELETE FROM payments WHERE at <= ?')
    this.#forgetCountryTries = this.#db.prepare('DELETE FROM country_tries WHERE payment NOT IN (SELECT hash FROM payments)')
  }

  /** Whether this session gave a signature. */
  holds(sessionId: string): boolean {
    return this.#session.get(sessionHash(sessionId)) !== undefined
  }

  /** Which check a session the verifier opened is: while it is opened, or once it gave a signature. */
  kindOf(sessionId: string): Check | undefined {
    return this.openedAs(sessionId)?.kind ?? (this.#session.get(sessionHash(sessionId))?.kind as Check | undefined)
  }

  /** Whether this session's signature was new when it was signed, and so carries a gift. */
  gave(sessionId: string): boolean {
    return this.#session.get(sessionHash(sessionId))?.gift === 1
  }

  /** The number this session gave its signatures to, if it gave any. */
  signedFor(sessionId: string): bigint | undefined {
    const row = this.#session.get(sessionHash(sessionId))
    return row === undefined ? undefined : fromBytes32(row.number as Uint8Array)
  }

  /**
   * Whether a signature for `number` may be signed from this session: the session gave no other
   * number, and, if it gave this one, was first signed after `since` (within its hour, and not yet
   * deleted); for a session that gave no signature yet, the payment, if one is asked, is not used up
   * and is the one that opened the session.
   */
  check(input: { sessionId: string; number: bigint; since: number; payment?: Uint8Array }): Remembered {
    const signed = this.signedFor(input.sessionId)
    if (signed !== undefined && signed !== input.number) return 'session_used'
    if (signed !== undefined) {
      // The same number again: only within the session's hour, while Didit still has it.
      const signedAt = this.#signedAt.get(input.sessionId)?.signed_at as number | undefined
      if (signedAt === undefined || signedAt <= input.since) return 'session_used'
    } else if (input.payment) {
      // A session refused under 18, or another its payment opened, never signs: a request beside
      // the refused one, asked across midnight on the birthday, is not taken (`remember` checks it
      // again inside its transaction).
      if (this.#minorRefused.get(input.sessionId, input.payment)) return 'under_18'
      const paid = this.#payment.get(input.payment)
      if (!paid) return 'not_paid'
      if (paid.used) return 'payment_used'
      const opener = this.opener(input.sessionId)
      if (!opener || !Buffer.from(opener).equals(Buffer.from(input.payment))) return 'not_paid'
    }
    return 'ok'
  }

  /**
   * `check`, and when it passes, the session and its signatures kept with the number, the session
   * moved from `opened` to `to_delete`, and the payment used up, in one transaction. `signatures`
   * are the ones the session signed, by key: a face signature is kept only if the number holds none.
   * `vendorData` is the number's keyed hash: when Didit holds no face of it, this session's is kept,
   * till `faceUntil`, five years on, and the copies, which go with it; an ID check's scrambled `copy`
   * of who it is for is kept beside it, the `mark` of its national number when it shows one, and its
   * `numbers`, the copies of its document, once under each key it signed. Two requests can both pass every check before this while each waits for
   * Didit; only the first to get here keeps anything, and the second is checked against it. A
   * session sent again within its hour uses no payment.
   */
  remember(input: {
    sessionId: string
    number: bigint
    vendorData: string
    kind: Check
    since: number
    signedAt: number
    faceUntil: number
    signatures: Partial<Record<Check, KeptSignature>>
    /** Whether the session's signature is new, and carries a gift; unset, it does. */
    gift?: boolean
    copy?: Uint8Array
    mark?: Uint8Array
    numbers?: Uint8Array[]
    payment?: Uint8Array
  }): Remembered {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const again = this.holds(input.sessionId)
      const outcome = this.check(input)
      if (outcome === 'ok') {
        // The payment is only marked, and loses its sessions: nothing ties it to the number.
        if (input.payment && !again) this.useUp(input.payment)
        const number = toBytes32(input.number)
        this.#addSession.run(sessionHash(input.sessionId), number, input.kind, input.gift === false ? 0 : 1)
        const held = this.signatures(input.number)
        const add = (key: Check, { facts, signature }: KeptSignature) => this.#addSignature.run(number, key, toBytes32(facts), signature)
        // The first face signature stays: a later check for that number, by anyone who knows it, never
        // changes the face signature handed back, and any face signature gives the same verification
        // proof. Every ID and strong signature is kept, one for each document checked.
        const { face, id, strong } = input.signatures
        // A session asked again never puts back a face signature the file forgot (a minor's own face).
        if (face && !held.face && !again) add('face', face)
        if (id) add('id', id)
        if (strong) add('strong', strong)
        // Didit keeps one face template a number, of any check: this session's when it holds none, as
        // after a face deleted or one Didit kept no template of, or one whose years are over. The first
        // signing's time and choice stay: a session signed again within its hour gets no more time.
        const keepFace = !again && !this.faceKept(input.vendorData, input.signedAt)
        if (keepFace) this.#addFace.run(owner(input.vendorData), input.faceUntil, input.signedAt)
        if (input.copy) this.#addCopy.run(input.copy, 'name' satisfies Kind, owner(input.vendorData), '')
        if (input.mark) this.#addCopy.run(input.mark, 'personal' satisfies Kind, owner(input.vendorData), '')
        for (const key of ['id', 'strong'] as const) {
          if (input.signatures[key]) for (const copy of input.numbers ?? []) this.#addCopy.run(copy, 'number' satisfies Kind, owner(input.vendorData), key)
        }
        // A face check signed is its number's free try, as one refused is.
        if (input.kind === 'face' && !again) this.faceTry(input.sessionId, input.number)
        this.#addToDelete.run(input.sessionId, input.kind, input.signedAt, keepFace ? 1 : 0)
        this.#closed.run(input.sessionId)
      }
      this.#db.exec(outcome === 'ok' ? 'COMMIT' : 'ROLLBACK')
      return outcome
    } catch (error) {
      // Left open, the transaction would make every later write fail.
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }

  /**
   * At `at`, whether Didit holds a face of the number under this `vendor_data`: one kept, its years
   * not over and its template not past the day Didit said; or holds none, its person deleted it,
   * Didit kept no template of it or purged it before its years were over (`deleted`).
   */
  face(vendorData: string, at: number): Face {
    const row = this.#face.get(owner(vendorData))
    if (row === undefined || (row.until as number) <= at) return undefined
    return row.deleted === 1 || (row.expires !== null && (row.expires as number) <= at) ? 'deleted' : 'held'
  }

  /** Whether Didit holds a face of the number under this `vendor_data` at `at`. */
  faceKept(vendorData: string, at: number): boolean {
    return this.face(vendorData, at) === 'held'
  }

  /** The face Didit holds of the number under this `vendor_data` at `at`: until when, and its template's id once Didit said it, else null. */
  heldFace(vendorData: string, at: number): { until: number; template: string | null } | undefined {
    const row = this.#heldFace.get({ owner: owner(vendorData), at })
    return row && { until: row.until as number, template: typeof row.template === 'string' ? row.template : null }
  }

  /** The template Didit keeps of the number's face, while the file holds that face: its id, and when Didit says it purges it, or null. */
  setTemplate(vendorData: string, template: string, expires: number | null): void {
    this.#setTemplate.run(template, expires, owner(vendorData))
  }

  /** Didit kept no template of the number's face: it holds none, as after a deletion, and the number's next check keeps one. */
  faceLost(vendorData: string): void {
    this.#faceDeleted.run(owner(vendorData))
  }

  /** The numbers, by `vendor_data`, whose face Didit holds at `at` as one of these templates, by template. */
  templateOwners(templates: string[], at: number): Map<string, string> {
    if (templates.length === 0) return new Map()
    return new Map(this.#templateOwners.all({ templates: JSON.stringify(templates), at }).map((row) => [row.template as string, vendorDataOf(row)]))
  }

  /** Templates Didit kept with no user that the verifier did not ask it to keep, till the sweep purges them. */
  addStrays(templates: string[]): void {
    for (const template of templates) this.#addStray.run(template)
  }

  /** The templates Didit kept unasked, not yet purged. */
  strays(): string[] {
    return this.#strays.all().map((row) => row.template as string)
  }

  /** A template Didit kept unasked, purged. */
  strayGone(template: string): void {
    this.#strayGone.run(template)
  }

  /** The `vendor_data` of each number that holds this copy, of either kind. */
  holders(copy: Uint8Array): string[] {
    return this.#holders.all(copy).map(vendorDataOf)
  }

  /** Whether the number under this `vendor_data` holds this mark of a national number (copies.ts's `markOf`). */
  holdsMark(vendorData: string, mark: Uint8Array): boolean {
    return this.#holdsUnder.get(mark, owner(vendorData), '') !== undefined
  }

  /** Whether the number under this `vendor_data` holds one of these `number` copies under this key: its document signed under it. */
  holdsDocument(vendorData: string, key: IdKey, copies: Uint8Array[]): boolean {
    return copies.some((copy) => this.#holdsUnder.get(copy, owner(vendorData), key) !== undefined)
  }

  /** The numbers, by `vendor_data`, whose face template's years are over at `at`, whether or not its person deleted it, each with its template's id, or null. */
  facesEnded(at: number): { vendorData: string; template: string | null }[] {
    return this.#facesEnded.all(at).map((row) => ({ vendorData: vendorDataOf(row), template: typeof row.template === 'string' ? row.template : null }))
  }

  /** The years over: the face's row, its template's id, its scrambled copies and the mark that its person deleted it go, on the day Didit's template does. */
  faceGone(vendorData: string): void {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      this.#dropFace.run(owner(vendorData))
      this.#dropCopies.run(owner(vendorData))
      this.#db.exec('COMMIT')
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }

  /** The person asks to delete their face, to run at `runsAt`: when it runs, the first such time while one waits. */
  askDeletion(vendorData: string, runsAt: number): number {
    this.#askDeletion.run(owner(vendorData), runsAt)
    return this.#deletion.get(owner(vendorData))!.runs_at as number
  }

  /**
   * The number's face deleted at once, for a minor's own face (server.ts): a deletion due at `at`,
   * also in place of one that waits, so the next sweep runs it and no undo can stop it.
   */
  deleteFaceNow(vendorData: string, at: number): void {
    this.#deleteNow.run(owner(vendorData), at)
  }

  /** The file's copy of the number's face signature forgotten, so `POST /signature` never hands it back. Its ID and strong signatures stay. */
  forgetFaceSignature(number: bigint): void {
    this.#forgetFace.run(toBytes32(number))
  }

  /**
   * The number's free face tries counted as used, for a minor's own face deleted (server.ts), so it
   * opens no new face check; the same counter as any try, and nothing about age. A number with no try
   * left keeps its count.
   */
  useFaceTries(number: bigint): void {
    this.#useFaceTries.run(toBytes32(number), FACE_TRIES)
  }

  /**
   * The person no longer asks, at `at`: whether a deletion was waiting, its day not yet come. On its
   * day it is no longer undone, even while Didit does not answer the sweep, so an undo never answers
   * `undone` for a face the sweep is purging.
   */
  undoDeletion(vendorData: string, at: number): boolean {
    return Number(this.#undo.run(owner(vendorData), at).changes) === 1
  }

  /** What became of this number's ask to delete its face, if it asked and it did not go. */
  deletion(vendorData: string): Deletion | undefined {
    const row = this.#deletion.get(owner(vendorData))
    if (!row) return undefined
    return row.done_at === null ? { state: 'requested', runsAt: row.runs_at as number } : { state: 'done', doneAt: row.done_at as number }
  }

  /** The numbers, by `vendor_data`, whose face deletion is due at `at`, the oldest first. */
  deletionsDue(at: number): string[] {
    return this.#deletionsDue.all(at).map(vendorDataOf)
  }

  /** The face deleted by its person, at `at`: Didit holds none of it, the file keeps that it was deleted, not its template's id, and the deletion has run. */
  faceDeleted(vendorData: string, at: number): void {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      this.#faceDeleted.run(owner(vendorData))
      this.#ran.run(at, owner(vendorData))
      this.#db.exec('COMMIT')
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }

  /**
   * Forgets each deletion that ran at `deletionsBefore` or earlier; each payment first used at
   * `paymentsBefore` or earlier, with its country tries; and the reference of each gift whose session
   * was first signed at `giftsBefore` or earlier, its hour over: of a face gift its number stays, of an
   * ID check's nothing.
   */
  forget(deletionsBefore: number, paymentsBefore: number, giftsBefore: number): void {
    this.#forgetDeletions.run(deletionsBefore)
    this.#forgetPayments.run(paymentsBefore)
    this.#forgetCountryTries.run()
    this.#forgetFaceReferences.run(giftsBefore)
    this.#forgetIdGifts.run(giftsBefore)
  }

  /** The signatures kept for this number: the first face signature signed for it, and every ID and strong signature. */
  signatures(number: bigint): Kept {
    const kept: Kept = { id: [], strong: [] }
    for (const row of this.#signatures.all(toBytes32(number))) {
      if (row.key === 'id') kept.id.push(keptSignature(row))
      else if (row.key === 'strong') kept.strong.push(keptSignature(row))
      else kept.face ??= keptSignature(row)
    }
    return kept
  }

  /**
   * Forgets each signature kept for this key that `signed` says the key did not sign, so that number's
   * next check keeps a new one; how many it forgot. A number whose face signature goes gets its free
   * face try back, as the signature it used it for is gone.
   */
  dropUnsigned(key: Check, signed: (number: bigint, kept: KeptSignature) => boolean): number {
    let dropped = 0
    for (const row of this.#signaturesOf.all(key)) {
      if (signed(fromBytes32(row.number as Uint8Array), keptSignature(row))) continue
      this.#dropSignature.run(row.number as Uint8Array, key, row.facts as Uint8Array)
      if (key === 'face') this.#tryBack.run(row.number as Uint8Array)
      dropped++
    }
    return dropped
  }

  /** How many of this number's face sessions Didit finished, signed or refused. */
  faceTries(number: bigint): number {
    return (this.#faceTries.get(toBytes32(number))?.tries as number | undefined) ?? 0
  }

  /** A face session Didit finished for this number, signed or refused: one of its tries, once a session. */
  faceTry(sessionId: string, number: bigint): void {
    if (Number(this.#markTry.run(sessionId).changes) === 1) this.#addFaceTry.run(toBytes32(number))
  }

  /** A session the verifier opened, at `at`; for an ID session, after its try was taken, with the payment that opened it, and its country and document type. */
  opened(sessionId: string, kind: Check, at: number, payment?: Uint8Array, expected?: Expected): void {
    this.#addOpened.run(sessionId, kind, at, payment ?? null, payment ?? null, expected?.country ?? null, expected?.documentType ?? null)
  }

  /** What a session still opened was opened as; undefined for one the verifier did not open, or that gave a signature or is deleted. */
  openedAs(sessionId: string): Opened | undefined {
    const row = this.#openedAs.get(sessionId)
    if (!row) return undefined
    const expected = typeof row.country === 'string' ? { country: row.country, ...(typeof row.document_type === 'string' && { documentType: row.document_type }) } : undefined
    return { kind: row.kind as Check, ...(row.payment && { payment: new Uint8Array(row.payment as Uint8Array) }), ...(expected && { expected }) }
  }

  /** Whether this session took its payment's last try: the newest the payment can open. */
  lastTry(sessionId: string): boolean {
    return this.#tryOf.get(sessionId)?.try === ID_TRIES
  }

  /** The payment that opened this session, while it is not used up. */
  opener(sessionId: string): Uint8Array | undefined {
    return this.openedAs(sessionId)?.payment
  }

  /** The sessions first signed at `before` or earlier and not yet deleted in Didit, oldest first, each with whether Didit keeps its face. */
  due(before: number): { sessionId: string; kind: Check; keepFace: boolean }[] {
    return this.#due.all(before).map((r) => ({ sessionId: r.session_id as string, kind: r.kind as Check, keepFace: r.keep_face === 1 }))
  }

  /**
   * The sessions opened at `before` or earlier that gave no signature, oldest first, each with whether
   * Didit has already deleted it, as a refused one.
   */
  stale(before: number): { sessionId: string; kind: Check; gone: boolean }[] {
    return this.#stale.all(before).map((r) => ({ sessionId: r.session_id as string, kind: r.kind as Check, gone: r.gone === 1 }))
  }

  /**
   * The ID sessions opened, not refused, that can give no signature, oldest first: their payment held
   * at `before` or earlier, or used up.
   */
  ended(before: number): { sessionId: string; kind: Check }[] {
    return this.#ended.all(before).map((r) => ({ sessionId: r.session_id as string, kind: r.kind as Check }))
  }

  /** When Stripe says this payment's money was held, if it opened a session. */
  paidAt(payment: Uint8Array): number | undefined {
    return this.#paidAt.get(payment)?.at as number | undefined
  }

  /** The sessions opened that gave no signature and are not refused, oldest first: those the sweep asks Didit about. */
  undecided(): { sessionId: string; kind: Check; openedAt: number }[] {
    return this.#toPoll.all().map((r) => ({ sessionId: r.session_id as string, kind: r.kind as Check, openedAt: r.opened_at as number }))
  }

  /** A refusal of an opened session, by its code and its `vendor_data` at Didit; the first one stays. */
  refuse(sessionId: string, code: string, vendorData: string): void {
    // An under-18 refusal keeps no owner that ties it to the number: random bytes, so nothing in the
    // file links it to the number's face or deletion; the session asked again answers `session_used`.
    this.#refuse.run(code, code === 'under_18' ? randomBytes(32) : ownerOf(vendorData, sessionId), sessionId)
  }

  /** The code a session was refused with, if it was, and whether it was opened under this `vendor_data`. */
  refusal(sessionId: string, vendorData: string): { code: string; theirs: boolean } | undefined {
    const row = this.#refusal.get(sessionId)
    return row && { code: row.code as string, theirs: Buffer.from(row.owner as Uint8Array).equals(Buffer.from(ownerOf(vendorData, sessionId))) }
  }

  /** The refused sessions not yet deleted in Didit, oldest first. */
  refusedNotGone(): { sessionId: string; kind: Check }[] {
    return this.#toRefuse.all().map((r) => ({ sessionId: r.session_id as string, kind: r.kind as Check }))
  }

  /** A refused session Didit has deleted: kept, with its code, till its day. */
  gone(sessionId: string): void {
    this.#gone.run(sessionId)
  }

  /** Forgets a session's id and time, once Didit has deleted it. */
  deleted(sessionId: string): void {
    this.#deleted.run(sessionId)
    this.#closed.run(sessionId)
    this.#forgetRefusal.run(sessionId)
  }

  /** Whether this payment opened a session. */
  knowsPayment(payment: Uint8Array): boolean {
    return this.#payment.get(payment) !== undefined
  }

  /** How many more sessions this payment may open: none once it is used up. */
  triesLeft(payment: Uint8Array): number {
    const paid = this.#payment.get(payment)
    return !paid || paid.used ? 0 : ID_TRIES - (paid.tries as number)
  }

  /** The payment used up: no more sessions, no signature, and no longer beside the sessions it opened. */
  useUp(payment: Uint8Array): void {
    this.#used.run(payment)
    this.#unlink.run(payment)
  }

  /**
   * One of the payment's tries, for a session about to open, at `at`: `ok`; `payment_used` once it
   * gave its signatures or opened ID_TRIES sessions; or, for a strong session in a country ways.json
   * limits (`limit`), `strong_tries_used` once it opened that many of that country. The first try
   * keeps the payment, as paid, and `at`, when Stripe says it was held.
   */
  takeTry(payment: Uint8Array, at: number, limit?: { country: string; tries: number }): 'ok' | 'payment_used' | 'strong_tries_used' {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const paid = this.#payment.get(payment)
      let outcome: 'ok' | 'payment_used' | 'strong_tries_used' = 'ok'
      if (paid && (paid.used || (paid.tries as number) >= ID_TRIES)) outcome = 'payment_used'
      else if (limit && ((this.#countryTries.get(payment, limit.country)?.tries as number | undefined) ?? 0) >= limit.tries) outcome = 'strong_tries_used'
      else {
        if (!paid) this.#addPayment.run(payment, at)
        else this.#tries.run(1, payment)
        if (limit) this.#addCountryTry.run(payment, limit.country, 1)
      }
      this.#db.exec('COMMIT')
      return outcome
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }

  /** A try back, for a session Didit did not open, or one it answered again; with its country's, when it took one. */
  giveBackTry(payment: Uint8Array, country?: string): void {
    this.#tries.run(-1, payment)
    if (country !== undefined) this.#addCountryTry.run(payment, country, -1)
  }

  /**
   * Marks a gift given for this reference, hashed, asked with `sessionId`: the face gift once a number
   * (`key`, its 32 bytes), an ID check's once a session (`key`, its `sessionHash`). The hash is kept for
   * the hour of the session that got the gift, from its first signing: `given` the first time, `again`
   * for the same reference within that hour, `other` for another; `over` once that hour, or the asking
   * session's, is over (first signed at `since` or earlier), as the hash is then forgotten. The asking
   * session's own hour is checked here too, since the sweep may forget a hash while its request waits
   * for Didit.
   */
  giveGift(kind: 'face' | 'id', key: Uint8Array, reference: Uint8Array, sessionId: string, since: number): 'given' | 'again' | 'other' | 'over' {
    const { give, given } = this.#gifts[kind]
    const at = this.#signedAt.get(sessionId)?.signed_at as number | undefined
    if (at === undefined || at <= since) return 'over'
    if (Number(give.run(key, reference, at).changes) === 1) return 'given'
    const kept = given.get(key)
    if (!kept || kept.reference === null || (kept.at as number) <= since) return 'over'
    return Buffer.from(kept.reference as Uint8Array).equals(Buffer.from(reference)) ? 'again' : 'other'
  }

  close(): void {
    this.#db.close()
  }
}
