// Reviews, reports and connections: what the shapes and the handshakes say of each one a folder
// holds, at `review/<id>`, `report/<id>` and `connection/<id>`. Everything is counted by profile id:
// an entry's writer is its folder's profile id, so a hundred folders that show one profile id are one
// writer, and what it is about is a profile id.
//
// A review or a report counts when, in this order (else `why` is the first that does not hold):
//
//   folder     its folder counts (count.ts)
//   people     its folder is a market profile, not People
//   locked     it is not locked
//   fits       checkEntry says it fits as an entry of its kind and its folder's label; else `says`
//   score      a review gives a score
//   subject    it is about a profile id: its subject's, or, for a subject that names a folder, the
//              first profile id that folder was linked with here (links); else it waits on that folder
//   self       that profile id is not its writer's, and its subject is not its own folder
//   latest     it is its writer's newest of its kind about that profile id, by time, then id, from any
//              folder of the writer's, among those that pass the checks above: a newer one that fails
//              them (no score) does not replace an older one
//   handshake  it carries one that holds; else `says` says which part does not:
//                - it carries none
//                - it is for someone else: neither its folder nor its writer's profile id
//                - its signature does not check, with keys' checkMain, under the folder id in its text
//                - its folder has no link here to that profile id: then it waits on that folder
//   market     a review's profile is in its writer's market, by the label of the giver's link; a
//              report's is a market label in the shapes' list of all labels
//   listing    a review's listing, if it names one, is in its own folder or the giver's; it need not
//              still exist
//
// A connection counts on its side when folder, locked, fits (a connection fits only in People),
// subject, self and latest hold; whether one counts back is read when it is shown (api.ts), so
// neither side's change walks the other's.
//
// The checks before `latest` are the entry's own and its folder's: a row that passes them all is
// `ranked`, and of the ranked rows of one writer, kind and profile id, the newest is judged further
// (`newest`), the others say `latest`. So only one entry a writer, kind and profile id ever waits on
// a giver, and a writer's newest stands: if it does not count, neither does their older one. One
// handshake stands behind one review and one report about each profile id its giver's folder has a
// link with, by construction: it names one receiver, and only a writer's newest of each kind about a
// profile id counts. A folder that counted with two gives one of each about each.
//
// The handshake's signature is checked once per entry (about 6 ms), when the entry is counted, before
// the transaction, fit or not, and kept (`signed`): no judging after ever checks one. A link is what
// ties a giver's folder to a profile id (count.ts keeps them): only the folder's main key signs a
// handshake, and the folder id is that key, so once checked a handshake needs nothing but the link,
// however its giver's folder changes after.
//
// What waits (`waits`): an entry whose subject names a folder with no link, whatever it fails, and a
// writer's newest whose handshake's giver has no link to the profile id it is about. When a folder
// gets a link, what waits on it is judged again (`rejudge`); when a link is taken away (`dropLink`),
// what hangs on it, what names its folder, and its folder's own are; when a folder's count changes
// whether it counts, its profile id or its label, its own are. Nothing is found by walking.
//
// Judging reads the shapes' check and each handshake, about 1.5 ms an entry with one, so no
// transaction judges for long: each commits after `turnMs`, the entry it is on included, and gives
// requests a turn before the next (`putPaced`, `judgeQueued`, `judgeMove`). What is not judged yet
// stays queued (`touched_at`, `rejudge`, `judged_with`), so a stop between two loses nothing.

import { setImmediate as nextTurn } from 'node:timers/promises'
import { readSigned } from '@foundationforest/conversations'
import { type Fields, bytesOf, idBytesOf, readEntry } from '@foundationforest/hosts'
import { checkMain } from '@foundationforest/keys'
import { PEOPLE, type Subject } from '@foundationforest/shapes'
import type { Pinned } from './listings.ts'
import { type FeedbackKind, kindOf } from './paths.ts'
import type { Row, Store } from './store.ts'

/** Why a review or a report does not count, in the order checked: a report skips `score` and `listing`. */
export const FEEDBACK_WHYS = ['folder', 'people', 'locked', 'fits', 'score', 'subject', 'self', 'latest', 'handshake', 'market', 'listing'] as const
/** Why a connection does not count, in the order checked: `back` is read when it is shown. */
export const CONNECTION_WHYS = ['folder', 'locked', 'fits', 'subject', 'self', 'latest', 'back'] as const
export type FeedbackWhy = (typeof FEEDBACK_WHYS)[number] | (typeof CONNECTION_WHYS)[number]

/** What `says` holds when the handshake does not hold, in the order checked. */
export const HANDSHAKE_SAYS = {
  none: 'it carries none',
  other: 'it is for someone else',
  forged: 'its signature does not check',
  unlinked: 'its folder has no link here to that profile id',
} as const

/** What a folder's count says, which its reviews, reports and connections turn on. */
export type WriterState = { counts: boolean; label: string | null; profileId: string | null }

/** A folder's state, as its row holds it: a folder with no row counts for nothing. */
export function writerOf(store: Store, folder: string): WriterState {
  const f = store.get('SELECT counts, label, profile_id FROM folders WHERE folder = ?', folder)
  return { counts: f?.counts === 1, label: (f?.label as string | null | undefined) ?? null, profileId: f?.counts === 1 ? String(f.profile_id) : null }
}

/** How long, in ms, one transaction of judging runs before it commits and requests get a turn. */
export const TURN_MS = 50

/** `turnMs`: TURN_MS unless a test gives its own. */
export type FeedbackContext = { store: Store; pinned: Pinned; linkYears: number; turnMs?: number }

/** Runs `step` on each item in turn, in transactions of about `turnMs` each, with a turn for requests between: at least one item a transaction. Whether it got through them all before a stop. Listings are put the same way (listings.ts). */
export async function paced<T>(c: { store: Store; turnMs?: number; stop?: AbortSignal }, items: T[], step: (item: T) => void): Promise<boolean> {
  const ms = c.turnMs ?? TURN_MS
  let at = 0
  while (at < items.length) {
    if (c.stop?.aborted) return false
    const start = performance.now()
    c.store.tx(() => {
      do step(items[at++]!)
      while (at < items.length && performance.now() - start < ms)
    })
    if (at < items.length) await nextTurn()
  }
  return true
}

/** A path of a folder to put, with its current entry (null: none) and its handshake's check. */
export type ToPut = { path: string; current: Current | null; signed?: number | null }

/**
 * A folder's paths put after its count's transaction, paced (`paced`): each path's `touched_at` row
 * goes in the transaction that puts it, so a stop leaves the rest to count again, and when `again`
 * its `rejudge` row goes too, since it is judged now. Whether it got through them all.
 */
export function putPaced(c: FeedbackContext & { stop?: AbortSignal }, folder: string, items: ToPut[], state: WriterState, again: boolean): Promise<boolean> {
  return paced(c, items, (i) => {
    putFeedback(c, folder, i.path, i.current, state, again, i.signed)
    c.store.run('DELETE FROM touched_at WHERE folder = ? AND path = ?', folder, i.path)
    if (again) c.store.run('DELETE FROM rejudge WHERE folder = ? AND path = ?', folder, i.path)
  })
}

/** The time `years` calendar years after `time`, in UTC. */
export function yearsAfter(time: number, years: number): number {
  const d = new Date(time)
  d.setUTCFullYear(d.getUTCFullYear() + years)
  return d.getTime()
}

/** A handshake as a review or a report carries it, read: its giver's folder, whom it is for, and the signed text. Null for what cannot be read. */
function handshakeOf(v: unknown): { giver: string; receiver: Subject; signed: Uint8Array; signature: Uint8Array } | null {
  const bytes = bytesOf(v)
  if (!bytes) return null
  try {
    const s = readSigned(bytes)
    const receiver = s.value.handshake as Subject
    return typeof s.value.folder === 'string' && receiver !== null && typeof receiver === 'object' ? { giver: s.value.folder, receiver, signed: s.signed, signature: s.signature } : null
  } catch {
    return null
  }
}

/**
 * Whether a handshake's signature checks: its giver's main key, the folder id in its text, over its
 * first two blocks. About 6 ms, so never in a transaction, which would hold every request that long.
 */
export function handshakeSigned(store: Store, v: unknown): boolean {
  if (store.db.isTransaction) throw new Error('a handshake is checked before the transaction, never in it')
  const h = handshakeOf(v)
  const key = h && idBytesOf(h.giver)
  return key !== null && key !== undefined && checkMain(key, h!.signed, h!.signature)
}

/** Whether a body carries a handshake whose signature is still to check: what count.ts checks before its transaction. */
export const carriesHandshake = (fields: Fields): boolean => fields.locked === undefined && typeof fields.body?.handshake === 'string'

/** The market of a label, `<market>/<role>`; People's is none. */
const marketOf = (label: string | null): string | null => (label === null || label === PEOPLE ? null : label.split('/')[0]!)

/** A current entry, as the count gives it. */
type Current = { id: string; fields: Fields }

/** A row as `feedback` keeps it, before the checks from `latest` on. `giver`: only for a handshake that checks and is this folder's. */
type Ranked = {
  kind: FeedbackKind
  entry: string
  time: number
  writer: string | null
  subject: string | null
  about: string | null
  named: string | null
  listing: string | null
  giver: string | null
  signed: number | null
  waits: string | null
  ranked: number
  why: FeedbackWhy | null
  says: string | null
}

/** The first profile id a folder was linked with here, by the order its links were made: what a subject naming that folder stands for. */
function firstLink(store: Store, folder: string): string | null {
  const r = store.get('SELECT profile_id FROM links WHERE folder = ? ORDER BY n LIMIT 1', folder)
  return r ? String(r.profile_id) : null
}

/**
 * An entry's own checks and its folder's, up to `latest`, with what it says of whom. `signed`: the
 * signature's check, made before the transaction or kept from before, for any entry that carries a
 * handshake, fit or not, so that a later label or shapes under which it fits never checks one here.
 */
function rank(c: FeedbackContext, folder: string, kind: FeedbackKind, current: Current, state: WriterState, signed: number | null | undefined): Ranked {
  const { fields } = current
  const body = fields.locked === undefined ? fields.body : undefined
  const fits = body === undefined ? 'locked' : c.pinned.shapes.checkEntry(state.label ?? '', kind, body, fields.files)
  // What it says of whom, from an entry that fits its folder's label, whether or not its folder counts.
  const said = fits === null ? body! : null
  const subject = said ? (said.subject as Subject) : null
  const named = subject && 'folder' in subject ? subject.folder : null
  const shake = said && kind !== 'connection' && Object.hasOwn(said, 'handshake') ? handshakeOf(said.handshake) : null
  const listing = said && kind === 'review' && Object.hasOwn(said, 'listing') ? (said.listing as { folder: string; id: string }) : null
  const about = subject === null ? null : 'profileId' in subject ? subject.profileId : firstLink(c.store, subject.folder)
  if (carriesHandshake(fields) && signed == null) throw new Error(`${folder} ${current.id}: its handshake reached the transaction unchecked`)
  const checks = carriesHandshake(fields) ? signed! : null
  // It hangs on its giver's link while it is held (count.ts), but only with a handshake that checks and
  // is for this folder, or for a profile id this folder has a link with: a forged one, or one copied
  // from another's entry, keeps no link.
  const ours = shake !== null && checks === 1 && ('folder' in shake.receiver ? shake.receiver.folder === folder : c.store.get('SELECT 1 FROM links WHERE folder = ? AND profile_id = ?', folder, shake.receiver.profileId) !== undefined)
  let why: FeedbackWhy | null = null
  let says: string | null = null
  if (!state.counts) why = 'folder'
  else if (kind !== 'connection' && state.label === PEOPLE) why = 'people'
  else if (fields.locked !== undefined) why = 'locked'
  else if (fits !== null) [why, says] = ['fits', fits]
  else if (kind === 'review' && !Object.hasOwn(said!, 'score')) why = 'score'
  else if (about === null) why = 'subject'
  else if (about === state.profileId || named === folder) why = 'self'
  return {
    kind,
    entry: current.id,
    time: fields.time,
    writer: state.counts ? state.profileId : null,
    subject: subject ? JSON.stringify(subject) : null,
    about,
    named,
    listing: listing ? `${listing.folder}/${listing.id}` : null,
    giver: ours ? shake!.giver : null,
    signed: checks,
    // Whatever it fails, it waits on the folder its subject names till that folder has a link, so it learns its profile id.
    waits: about === null ? named : null,
    ranked: why === null ? 1 : 0,
    why: why ?? 'latest',
    says,
  }
}

/** How many reports count about a profile id, moved by `by`. */
function tally(store: Store, about: unknown, by: number): void {
  if (by === 0) return
  store.run('INSERT INTO reported (profile_id, reports) VALUES (?, ?) ON CONFLICT (profile_id) DO UPDATE SET reports = reports + excluded.reports', about as string, by)
  store.run('DELETE FROM reported WHERE profile_id = ? AND reports = 0', about as string)
}

/**
 * The checks from `handshake` on, for a writer's newest: whether it counts, and if not why, what it
 * says and what it waits on. A connection has none.
 */
function judgeNewest({ store, pinned }: FeedbackContext, r: Row, fields: Fields): { counts: number; why: FeedbackWhy | null; says: string | null; waits: string | null } {
  const no = (why: FeedbackWhy, says: string | null = null, waits: string | null = null) => ({ counts: 0, why, says, waits })
  if (r.kind === 'connection') return { counts: 1, why: null, says: null, waits: null }
  const body = fields.body!
  if (!Object.hasOwn(body, 'handshake')) return no('handshake', HANDSHAKE_SAYS.none)
  const shake = handshakeOf(body.handshake)!
  const forWriter = 'folder' in shake.receiver ? shake.receiver.folder === r.folder : shake.receiver.profileId === r.writer
  if (!forWriter) return no('handshake', HANDSHAKE_SAYS.other)
  if (r.signed !== 1) return no('handshake', HANDSHAKE_SAYS.forged)
  const link = store.get('SELECT label FROM links WHERE folder = ? AND profile_id = ?', shake.giver, r.about)
  if (!link) return no('handshake', HANDSHAKE_SAYS.unlinked, shake.giver)
  const label = String(link.label)
  if (label === PEOPLE) return no('market')
  if (r.kind === 'review' && marketOf(label) !== marketOf(writerOf(store, String(r.folder)).label)) return no('market')
  // Only a label the reports signing names can reach a person's reports proof.
  if (r.kind === 'report' && !pinned.shapes.labels.includes(label)) return no('market')
  if (r.listing !== null) {
    const at = String(r.listing).split('/')[0]
    if (at !== r.folder && at !== shake.giver) return no('listing')
  }
  return { counts: 1, why: null, says: null, waits: null }
}

/** The fields of a row's entry, as held. */
function fieldsOf(store: Store, r: Row): Fields | null {
  const held = store.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', r.folder, r.path, r.entry)
  return held ? readEntry(held.bytes as Uint8Array).fields : null
}

/**
 * A writer's ranked rows of one kind about one profile id, after one changed: the newest is judged
 * from `handshake` on, and the one that was newest, if another, says `latest`. Only the two newest
 * are read, by one index: before the change, the newest was one of them, or the row that changed.
 */
function settle(c: FeedbackContext, kind: unknown, writer: unknown, about: unknown, put: { folder: string; path: string; fields: Fields } | null): void {
  const { store } = c
  const top = store.all('SELECT * FROM feedback WHERE kind = ? AND writer = ? AND about = ? AND ranked = 1 ORDER BY time DESC, entry DESC LIMIT 2', kind as string, writer as string, about as string)
  const was = top[1]
  if (was?.newest === 1) {
    store.run("UPDATE feedback SET newest = 0, counts = 0, why = 'latest', says = NULL, waits = NULL WHERE folder = ? AND path = ?", was.folder, was.path)
    if (was.kind === 'report' && was.counts === 1) tally(store, was.about, -1)
  }
  const r = top[0]
  const isPut = r !== undefined && put !== null && r.folder === put.folder && r.path === put.path
  if (!r || (r.newest === 1 && !isPut)) return
  const fields = isPut ? put.fields : fieldsOf(store, r)
  // Never without its entry: a row is current, so its entry is held. Were it not, it stays as it is.
  if (!fields) return
  const v = judgeNewest(c, r, fields)
  store.run('UPDATE feedback SET newest = 1, counts = ?, why = ?, says = ?, waits = ? WHERE folder = ? AND path = ?', v.counts, v.why, v.says, v.waits, r.folder, r.path)
  if (r.kind === 'report') tally(store, r.about, v.counts - Number(r.counts))
}

/**
 * A link whose folder no longer counts with its profile id, once nothing hangs on it any more: its
 * time to go is set again, `linkYears` after it ended, and checked at the end of a count (count.ts).
 */
function wake(c: FeedbackContext, giver: unknown, about: unknown): void {
  const l = c.store.get('SELECT ended FROM links WHERE folder = ? AND profile_id = ? AND ended IS NOT NULL AND due IS NULL', giver as string, about as string)
  if (l) c.store.run('UPDATE links SET due = ? WHERE folder = ? AND profile_id = ?', yearsAfter(Number(l.ended), c.linkYears), giver as string, about as string)
}

/**
 * A folder's review, report or connection at `path` set to its current entry: none (no entry, or a
 * delete) takes its row away; one already held for the same entry stays as it is unless `again` (its
 * folder, the shapes, or what it waited on changed). `signed`: its handshake's check, made before the
 * transaction. Run inside the caller's transaction.
 */
export function putFeedback(c: FeedbackContext, folder: string, path: string, current: Current | null, state: WriterState, again = false, signed?: number | null): void {
  const { store } = c
  const held = store.get('SELECT * FROM feedback WHERE folder = ? AND path = ?', folder, path)
  if (held && current && held.entry === current.id && !again) return
  store.run('UPDATE worked_out SET dirty = 1 WHERE dirty = 0')
  const kind = kindOf(path)!
  const kept = held && current && held.entry === current.id && held.signed !== null ? Number(held.signed) : undefined
  const row = current ? rank(c, folder, kind, current, state, signed ?? kept) : null
  if (held) {
    store.run('DELETE FROM feedback WHERE folder = ? AND path = ?', folder, path)
    if (held.kind === 'report' && held.counts === 1) tally(store, held.about, -1)
    if (held.giver !== null && held.about !== null && !(row && row.giver === held.giver && row.about === held.about)) wake(c, held.giver, held.about)
  }
  if (row) {
    store.run(
      `INSERT INTO feedback (folder, path, kind, entry, time, writer, subject, about, named, listing, giver, signed, waits, ranked, newest, counts, why, says)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      folder,
      path,
      row.kind,
      row.entry,
      row.time,
      row.writer,
      row.subject,
      row.about,
      row.named,
      row.listing,
      row.giver,
      row.signed,
      row.waits,
      row.ranked,
      row.why,
      row.says,
    )
  }
  const same = held && row && held.kind === row.kind && held.writer === row.writer && held.about === row.about
  if (held?.ranked === 1 && !(same && row!.ranked === 1)) settle(c, held.kind, held.writer, held.about, null)
  if (row?.ranked === 1) settle(c, row.kind, row.writer, row.about, { folder, path, fields: current!.fields })
}

/** Every review, report and connection of a folder queued to judge again (`judgeQueued`): its folder changed, not the entry. One write. */
export function rejudgeFolder(store: Store, folder: string): void {
  store.run('INSERT OR IGNORE INTO rejudge (folder, path) SELECT folder, path FROM feedback WHERE folder = ?', folder)
}

/** One row judged again from its entry, held, with its folder's state now. */
function rejudgeRow(c: FeedbackContext, folder: string, path: string): void {
  const r = c.store.get('SELECT entry FROM feedback WHERE folder = ? AND path = ?', folder, path)
  if (!r) return
  const fields = fieldsOf(c.store, { folder, path, entry: r.entry })
  putFeedback(c, folder, path, fields && { id: String(r.entry), fields }, writerOf(c.store, folder), true)
}

/**
 * A link taken away: what hangs on it (a review or a report whose handshake its folder gave, about its
 * profile id), what names its folder as subject, and its folder's own are judged again. Run inside the
 * caller's transaction. The clock takes only links nothing hangs on (count.ts); a link dropped by hand
 * (`dropLinksOf`) needs the first.
 */
export function dropLink(store: Store, folder: string, profileId: string): void {
  store.run('DELETE FROM links WHERE folder = ? AND profile_id = ?', folder, profileId)
  store.run('INSERT OR IGNORE INTO rejudge (folder, path) SELECT folder, path FROM feedback WHERE giver = ? AND about = ?', folder, profileId)
  store.run('INSERT OR IGNORE INTO rejudge (folder, path) SELECT folder, path FROM feedback WHERE named = ?', folder)
  // Its own: a handshake they carry for that profile id is no longer theirs, and holds its giver's link no more.
  store.run('INSERT OR IGNORE INTO rejudge (folder, path) SELECT folder, path FROM feedback WHERE folder = ?', folder)
}

/**
 * Every link of a folder, dropped by hand before its time (README, Links), and only while the folder
 * does not count: one that counts keeps its link, whoever asks. How many went. Run inside the
 * caller's transaction.
 */
export function dropLinksOf(store: Store, folder: string): number {
  if (store.get('SELECT 1 FROM folders WHERE folder = ? AND counts = 1', folder)) return 0
  const links = store.all('SELECT profile_id FROM links WHERE folder = ?', folder)
  for (const l of links) dropLink(store, folder, String(l.profile_id))
  return links.length
}

/**
 * A folder's links after its count: the profile id it counts with now, if any, is linked (a new link
 * puts what waits on the folder in `rejudge`) and its clock cleared; every other link of the folder
 * not ended yet ends now, to go `linkYears` on once nothing hangs on it. Run inside the folder's
 * transaction.
 */
export function linkFolder(c: FeedbackContext, folder: string, profileId: string | null, label: string | null, now: number): void {
  const { store } = c
  if (profileId !== null) {
    if (!store.get('SELECT 1 FROM links WHERE folder = ? AND profile_id = ?', folder, profileId)) {
      store.run('INSERT INTO links (folder, profile_id, label) VALUES (?, ?, ?)', folder, profileId, label)
      store.run('INSERT OR IGNORE INTO rejudge (folder, path) SELECT folder, path FROM feedback WHERE waits = ?', folder)
    } else store.run('UPDATE links SET ended = NULL, due = NULL WHERE folder = ? AND profile_id = ? AND ended IS NOT NULL', folder, profileId)
  }
  store.run('UPDATE links SET ended = ?, due = ? WHERE folder = ? AND ended IS NULL AND profile_id IS NOT ?', now, yearsAfter(now, c.linkYears), folder, profileId)
}

/**
 * The links whose time has come, at the end of a count that leaves nothing touched: one something
 * still hangs on sleeps (its time to go is cleared, and set again when the last thing goes), the
 * others go. Reads only links due, `page` at a time.
 */
export async function dueLinks(c: FeedbackContext & { now: number; stop?: AbortSignal; page?: number }): Promise<void> {
  const { store } = c
  for (;;) {
    if (c.stop?.aborted) return
    const due = store.all('SELECT folder, profile_id FROM links WHERE due IS NOT NULL AND due <= ? ORDER BY due LIMIT ?', c.now, c.page ?? 200)
    if (!due.length) return
    store.tx(() => {
      for (const l of due) {
        const [folder, profileId] = [String(l.folder), String(l.profile_id)]
        if (store.get('SELECT 1 FROM feedback WHERE giver = ? AND about = ? LIMIT 1', folder, profileId)) store.run('UPDATE links SET due = NULL WHERE folder = ? AND profile_id = ?', folder, profileId)
        else dropLink(store, folder, profileId)
      }
    })
    await nextTurn()
  }
}

/** What waits, judged again once what it waited on changed: `page` read at a time, judged paced (`paced`). */
export async function judgeQueued(c: FeedbackContext & { stop?: AbortSignal; page?: number }): Promise<void> {
  const { store } = c
  for (;;) {
    const queued = store.all('SELECT folder, path FROM rejudge LIMIT ?', c.page ?? 200)
    if (!queued.length) return
    const done = await paced(c, queued, (q) => {
      store.run('DELETE FROM rejudge WHERE folder = ? AND path = ?', q.folder, q.path)
      rejudgeRow(c, String(q.folder), String(q.path))
    })
    if (!done) return
    await nextTurn()
  }
}

/**
 * After the shapes move, every review, report and connection judged again from its entry, held, the
 * last written first, by the row's own number, as listings are worked out again (listings.ts): one
 * written while the move goes on is judged with the new shapes already, under a higher number.
 */
export async function judgeMove(c: FeedbackContext & { stop?: AbortSignal; page?: number }): Promise<void> {
  const { store } = c
  for (;;) {
    if (c.stop?.aborted) return
    const at = store.get('SELECT at FROM judged_with')?.at
    if (at === null || at === undefined) return
    const rows = store.all('SELECT rowid AS r, folder, path FROM feedback WHERE rowid < ? ORDER BY rowid DESC LIMIT ?', at, c.page ?? 200)
    if (!rows.length) {
      store.tx(() => {
        store.run('UPDATE judged_with SET at = NULL')
        endMove(store)
      })
      return
    }
    // Each row moves `at` past it in the transaction that judges it, so a stop goes on from there.
    const done = await paced(c, rows, (r) => {
      rejudgeRow(c, String(r.folder), String(r.path))
      store.run('UPDATE judged_with SET at = ?', Number(r.r))
    })
    if (!done) return
    await nextTurn()
  }
}

/** Once listings and feedback are both worked out with the new shapes, the commits they moved from are forgotten. */
export function endMove(store: Store): void {
  store.run("UPDATE shaped_with SET before = '[]' WHERE at IS NULL AND NOT EXISTS (SELECT 1 FROM judged_with WHERE at IS NOT NULL)")
}
