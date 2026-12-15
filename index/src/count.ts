// Counting a folder again from the entries held for it, and the only place anything held is dropped.
//
// It is viewed with the standard's `viewFolder`, which checks every signature and picks the entry
// that counts at each path, at this index's clock:
//
//   - its current profile entry from every listed host's copies, since only its main key signs one;
//   - its other paths only from the hosts that profile entry names, which alone speak for it (from
//     every host while it has none, or it deletes).
//
// The view decides each path from that path's entries and the profile entry alone, so a count views
// only what changed: the profile entry's copies and the entries at the paths touched (read.ts). A
// folder is counted whole when a new profile entry or a change to a list touched it, or when its
// current profile entry is not the one it was counted with (a clock that stepped back). A whole count
// views its other paths again only when what they turn on changed, between the profile entry counted
// before and the current one: whether there is one and whether it deletes, its start, its keys, and
// the hosts it names that this index reads. Else it views the paths touched and those it holds
// something of that does not count, and checks its proofs again, for its label and the list. Its
// views go 50 paths at a time, with a turn for requests between; its answer and its listings are
// written in one transaction at the end, as a path's are. Its reviews, reports and connections at the
// paths worked out are put after it, paced (feedback.ts), each path left touched till it is put, so a
// stop leaves the rest to count again; when whether it counts, its profile id or its label changed,
// every other one it holds is queued to judge again (`rejudge`).
//
// Then each current verification proof under a key the list names is checked with the standard's
// `checkVerificationProof`. What cannot count is dropped, in the same transaction as the answer: a
// bad signature with no good copy, an older profile entry, an older entry at another path once its own
// host has served a newer one there, one dated before the folder's start or after its key ended, and
// a profile entry ahead of the clock that its main key did not sign. What waits, till its host's
// feed has been read to its end after it (read.ts), and while the folder holds a profile entry ahead
// of the clock: an entry whose key no profile entry lists yet, one from a host the profile entry does
// not name (`unnamed`), and one the view calls `deleted`. A later profile entry can bring each back,
// and a folder that moved or started again can have it many pages after its entries. Every copy of
// the current profile entry stays (so a host the folder left keeps its copy of the profile entry that
// left it, as the host does), and every named host's copy of another current entry, as do each named
// host's newest entry at a path and an entry ahead of the clock.
//
// A folder counts when, in this order, each holds; else `why` is the first that does not:
//
//   uncounted   it has been counted since its entries were read (api.ts: a count never says it)
//   profile     it has a current profile entry (one the main key signed)
//   deleted     that profile entry is not a delete
//   elsewhere   it names a host this index reads
//   unverified  a verification proof of it counts
//   profiles    every proof that counts gives the same profile id
//
// A proof counts when its key is listed (else `key`), it holds by the standard's check (else
// `version`, for a version the check does not know, or `proof`), it carries the name the list gives
// its key (else `name`), and its profile id was first seen under its key at or before the key's
// `until`, if any (else `until`). A proof's check depends only on its entry and the folder's label,
// so it is kept by both and made once (about 17 ms), for a key the list names; what the list says is
// applied to it each time.
//
// Each current listing gets its row in the same transaction (listings.ts); when whether the folder
// counts, or its label, changes, its other listings are worked out again from the entries held. Each
// current review, report and connection gets its row after it, paced, and the others are queued to
// judge again, when its profile id changes too (feedback.ts); a handshake's signature is checked
// before the transaction, once per entry.
//
// Links (`links`): each folder and profile id it has counted with, the first time in the order made
// (`n`). A link is kept while its folder counts with that profile id; once it does not, whatever
// stopped it (a delete, a proof gone, a host no longer read), the folder's count writes when
// (`ended`), and the link goes `linkYears` after, once no review or report hangs on it: none whose
// handshake that folder gave, about that profile id, checks and is for its own folder (feedback.ts).
// Counting with it again clears the clock. A new
// link judges again what waits on its folder.
//
// Removals (`lists/removed.json`, lists.ts): an entry it names is never viewed and goes at the
// count, from every host; a folder it names alone has every entry go, as one with nothing left held
// does, so it never counts and makes no new link. Each goes again whenever a host serves it again.
//
// First seen (`seen`): for each verifier key and profile id, the time of the count that first found
// a proof of it that holds. A row lasts while some folder shows a proof of that profile id under that
// key that holds. A folder's count puts each first-seen row whose proof it takes away in `seen_check`,
// in its own transaction; at the end of a count that leaves nothing touched, each of those no folder
// shows any more goes, so a profile id that moves from one folder to another in one pass keeps its
// time, and nothing but what changed is read. The links due go then too. A count in which a folder
// could not be counted leaves them, since that folder may show one.

import { setImmediate as nextTurn } from 'node:timers/promises'
import { type Entry, MAX_FUTURE_MS, PROFILE_PATH, checkProfileSignature, hostsOf, isDelete, isNewer, keysOf, readEntry, startOf, viewFolder } from '@foundationforest/hosts'
import { checkVerificationProof } from '@foundationforest/verifiers'
import { carriesHandshake, dueLinks, type FeedbackContext, handshakeSigned, judgeQueued, linkFolder, putPaced, rejudgeFolder, type ToPut, writerOf, type WriterState } from './feedback.ts'
import { type ListingContext, type ListingToPut, putListingsPaced, relistFolder, relistQueued } from './listings.ts'
import type { Removed, Verifier } from './lists.ts'
import { keepIndexProofs, updateTotals } from './index-proofs.ts'
import { LISTINGS, PROOFS, isListing, kindOf } from './paths.ts'
import type { Store } from './store.ts'

/**
 * Why a folder does not count, in the order checked; `uncounted` and `removed` are the API's, for a
 * folder held and not counted yet, and for one removed.json names alone, of which nothing is held.
 */
export const FOLDER_WHYS = ['uncounted', 'removed', 'profile', 'deleted', 'elsewhere', 'unverified', 'profiles'] as const
/** Why a proof does not count, in the order checked. */
export const PROOF_WHYS = ['key', 'version', 'proof', 'name', 'until'] as const
export type FolderWhy = (typeof FOLDER_WHYS)[number]
export type ProofWhy = (typeof PROOF_WHYS)[number]
/** The check's own answer: it holds, the version is one it does not know, or it does not hold. */
type Checked = 'holds' | 'version' | 'proof'

/** A current proof: its entry, and what the check said (null for a key the list does not name). */
type Proof = { path: string; key: string; entry: Entry; label: string | null; checked: Checked | null; profileId: string | null }
/** An entry held: the host that served it, and that host's cursor after the page it came on. */
type Held = { host: string; cursor: number; e: Entry }
/** An entry kept that does not count, as `folders.ignored` lists it: viewFolder's reason, or `unnamed`, from a host its profile entry does not name. */
type Ignored = { entry: string; path: string; why: string }

/** The state of a folder that counts for nothing. */
const NONE: WriterState = { counts: false, label: null, profileId: null }

/** Paths a view takes at a time when a folder is counted whole. */
const PATHS_A_VIEW = 50

export type CountContext = {
  store: Store
  /** The hosts this index reads. */
  hosts: string[]
  indexKey: string
  verifiers: Verifier[]
  /** What removed.json names: none when not given. */
  removed?: Removed
  now: number
  log: (line: string) => void
  /** Ends the count between two folders, or two views of one. */
  stop?: AbortSignal
  listings: Omit<ListingContext, 'store'>
  feedback: Omit<FeedbackContext, 'store'>
  /** Called after each folder is counted, with how many entries it viewed: tests hold the cost here. */
  afterCount?: (folder: string, viewed: number) => void
  /** The count a pass makes before it reads: nothing that waits goes at it. */
  beforeRead?: boolean
}

/**
 * Every folder touched, counted again; then, when nothing is left touched, the first-seen rows no
 * folder shows any more go, and the links due. A count that started with nothing touched checks them
 * too, so a stop before the end leaves none behind.
 */
export async function countTouched(c: CountContext): Promise<void> {
  const { store } = c
  const folders = store.all('SELECT folder FROM touched UNION SELECT folder FROM touched_at ORDER BY folder').map((r) => String(r.folder))
  const listed = new Map(c.verifiers.map((v) => [v.key, v]))
  const ended = new Map(store.all('SELECT host, ended FROM hosts').map((r) => [String(r.host), r.ended === null ? -1 : Number(r.ended)]))
  let failed = false
  for (const folder of folders) {
    if (c.stop?.aborted) return
    try {
      await countFolder(c, folder, listed, ended)
    } catch (err) {
      // It stays touched, and is tried again at the next count; the others go on.
      failed = true
      c.log(`folder ${folder} could not be counted: ${(err as Error).stack ?? String(err)}`)
    }
    // Between two folders, requests are answered, however long the count.
    await nextTurn()
  }
  if (c.stop?.aborted || failed || store.get('SELECT 1 FROM touched UNION ALL SELECT 1 FROM touched_at LIMIT 1')) return
  await checkSeen(c)
  // What is queued to judge again is judged first: a review about to count keeps the link it hangs on.
  await judgeQueued({ store, ...c.feedback, ...(c.stop && { stop: c.stop }) })
  if (c.stop?.aborted) return
  await dueLinks({ store, ...c.feedback, now: c.now, ...(c.stop && { stop: c.stop }) })
}

/** The first-seen rows a count may have left with no folder showing them: each goes if none does, a page at a time. */
async function checkSeen(c: CountContext): Promise<void> {
  const { store } = c
  for (;;) {
    if (c.stop?.aborted) return
    const rows = store.all('SELECT key, profile_id FROM seen_check LIMIT 1000')
    if (!rows.length) return
    store.tx(() => {
      for (const r of rows) {
        store.run(`DELETE FROM seen WHERE key = ?1 AND profile_id = ?2 AND NOT EXISTS (SELECT 1 FROM proofs WHERE profile_id = ?2 AND path = ?3 AND checked = 'holds')`, r.key, r.profile_id, PROOFS + String(r.key))
        store.run('DELETE FROM seen_check WHERE key = ? AND profile_id = ?', r.key, r.profile_id)
      }
    })
    await nextTurn()
  }
}

/** Puts each first-seen row whose proof may go in `seen_check`: the folder's proofs that hold, at these paths, or all. */
function toCheck(store: Store, folder: string, paths: string | null): void {
  store.run(
    `INSERT OR IGNORE INTO seen_check (key, profile_id) SELECT substr(path, ?), profile_id FROM proofs
     WHERE folder = ? AND checked = 'holds' AND (?3 IS NULL OR path IN (SELECT value FROM json_each(?3)))`,
    PROOFS.length + 1,
    folder,
    paths,
  )
}

const byPathAndEntry = (a: Ignored, b: Ignored) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0)

/** What a folder's other paths turn on, of a profile entry: whether there is one and whether it deletes, its start, its keys, and the hosts it names that this index reads. */
function dependsOn(e: Entry | null, hosts: string[]): string {
  if (e === null) return 'none'
  if (isDelete(e)) return 'deleted'
  const body = e.fields.body
  const keys = keysOf(body).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return JSON.stringify({ start: startOf(body), keys, hosts: hostsOf(body).filter((h) => hosts.includes(h)) })
}

/**
 * What a folder with nothing held leaves: its links end, and so do its proofs and its answer. Inside
 * a transaction. Its listings are queued in one write and go after it (`relistQueued`), shown as not
 * listed from now; its reviews, reports and connections go after it, paced, each path left touched
 * till then: what it gives back.
 */
function forget(c: CountContext, folder: string): ToPut[] {
  const { store, now } = c
  const state = writerOf(store, folder)
  const fctx: FeedbackContext = { store, ...c.feedback }
  relistFolder(store, folder)
  linkFolder(fctx, folder, null, null, now)
  toCheck(store, folder, null)
  store.run('DELETE FROM proofs WHERE folder = ?', folder)
  store.run('DELETE FROM index_proofs WHERE folder = ?', folder)
  const held = store.run('DELETE FROM folders WHERE folder = ?', folder)
  updateTotals(store, held > 0, false, state.profileId, null)
  store.run('DELETE FROM touched WHERE folder = ?', folder)
  store.run('DELETE FROM touched_at WHERE folder = ? AND path NOT IN (SELECT path FROM feedback WHERE folder = ?)', folder, folder)
  store.run('INSERT OR IGNORE INTO touched_at (folder, path) SELECT folder, path FROM feedback WHERE folder = ?', folder)
  return store.all('SELECT path FROM feedback WHERE folder = ? ORDER BY path', folder).map((r) => ({ path: String(r.path), current: null }))
}

/** What a count's transaction left to put after it, with the folder's state: its listings, its reviews, reports and connections, and whether each kind is put again though its entry is the same. */
type Left = { listings: ListingToPut[]; relist: boolean; items: ToPut[]; state: WriterState; again: boolean }

/**
 * The listings, then the reviews, reports and connections a count left, put paced, then the count is
 * done. The listings it queued are worked out before the next folder is counted: a place one gives
 * up in newest-first order is then free for a listing the next folder puts.
 */
async function finish(c: CountContext, folder: string, viewed: number, left: Left): Promise<void> {
  const stop = c.stop && { stop: c.stop }
  if (!(await putListingsPaced({ store: c.store, ...c.listings, ...stop }, folder, left.listings, left.state, left.relist))) return
  await relistQueued({ store: c.store, ...c.listings, ...stop })
  const finished = await putPaced({ store: c.store, ...c.feedback, ...stop }, folder, left.items, left.state, left.again)
  if (finished) c.afterCount?.(folder, viewed)
}

async function countFolder(c: CountContext, folder: string, listed: Map<string, Verifier>, ended: Map<string, number>): Promise<void> {
  const { store, now } = c
  // A folder removed.json names alone: every entry of it goes, from every host, and nothing is viewed.
  if (c.removed?.folders.has(folder)) {
    const gone = store.tx(() => {
      store.run('DELETE FROM entries WHERE folder = ?', folder)
      return forget(c, folder)
    })
    return finish(c, folder, 0, { listings: [], relist: false, items: gone, state: NONE, again: false })
  }
  const removed = c.removed?.entries.get(folder)
  const dropped: Held[] = []
  // An entry removed.json names is never viewed: it goes, from every host that holds it.
  const load = (sql: string, ...params: string[]): Held[] => {
    const out: Held[] = []
    for (const r of store.all(sql, ...params)) {
      const h = { host: String(r.host), cursor: Number(r.cursor), e: readEntry(r.bytes as Uint8Array) }
      if (removed?.has(h.e.id)) dropped.push(h)
      else out.push(h)
    }
    return out
  }
  const row = store.get('SELECT profile, ignored FROM folders WHERE folder = ?', folder)
  /** The profile entry it was counted with, if any. */
  const counted = (row?.profile as string | null | undefined) ?? null
  const before: Ignored[] = row ? (JSON.parse(String(row.ignored)) as Ignored[]) : []

  // Its current profile entry, from every host's copies; its other paths, from the hosts it names.
  const profiles = load('SELECT host, cursor, bytes FROM entries WHERE folder = ? AND path = ?', folder, PROFILE_PATH)
  const first = viewFolder(folder, profiles.map((h) => h.e), now)
  const profile = first.profile
  const body = profile?.fields.body
  // A delete names no host, and the view calls all it would speak for `deleted`: every host speaks then, as with none.
  const named = profile && !isDelete(profile) ? hostsOf(body).filter((h) => c.hosts.includes(h)) : null
  const speaks = (h: Held) => h.e.fields.path === PROFILE_PATH || named === null || named.includes(h.host)

  // Whole: a new profile entry or a list touched it, or its profile entry is not the one counted.
  const whole = store.get('SELECT 1 FROM touched WHERE folder = ?', folder) !== undefined || counted !== (profile?.id ?? null)
  // Its other paths all viewed again only when what they turn on changed, the profile entry counted
  // before held to compare; a forged or repeated profile entry, or the same keys written again, view
  // none of them.
  let all = false
  if (whole) {
    const was = counted === null ? undefined : store.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', folder, PROFILE_PATH, counted)
    all = row === undefined || (counted !== null && was === undefined) || dependsOn(was ? readEntry(was.bytes as Uint8Array) : null, c.hosts) !== dependsOn(profile, c.hosts)
  }

  // A profile entry ahead of the clock is kept only when its main key signed it: a whole count checks
  // each copy, and one held at a count that is not whole was checked when it came, since a new one
  // touches its folder whole. While one is held, nothing that waits goes.
  const ahead = profiles.filter((h) => h.e.fields.time > now + MAX_FUTURE_MS)
  const signed = new Set(whole ? ahead.filter((h) => checkProfileSignature(h.e)) : ahead)
  const writers = new Map(first.keys.filter((k) => k.rights.includes('write')).map((k) => [k.id, k]))
  const endedKey = (e: Entry) => {
    const key = writers.get(e.fields.key ?? '')
    return key?.end !== undefined && e.fields.time > key.end
  }
  // At the count before a read, nothing that waits goes: a stop may have left another host unread,
  // whose newer profile entry lists its key or names its host. The folder stays touched, so the
  // count after the read views again what it holds that does not count, and decides, as a pass that
  // was never stopped would have.
  let heldBack = false
  /** Waits: till its host's feed has been read to its end after it, and while a profile entry ahead of the clock is held. */
  const waits = (h: Held) => {
    if (signed.size > 0 || h.cursor > (ended.get(h.host) ?? -1)) return true
    if (c.beforeRead) heldBack = true
    return c.beforeRead === true
  }
  const keeps = (why: string | undefined, h: Held, atPaths: Held[]): boolean => {
    if (h.e.fields.path === PROFILE_PATH) return why === undefined || (why === 'future' && signed.has(h))
    if (why === undefined || why === 'future') return true
    if (why === 'unnamed' || why === 'deleted') return waits(h)
    // An ended key stays ended.
    if (why === 'unlisted') return !endedKey(h.e) && waits(h)
    // Each host's newest entry at a path stays: an older one goes only once its own host served a newer one there.
    if (why === 'older') return !atPaths.some((o) => o.host === h.host && o.e.fields.path === h.e.fields.path && isNewer(o.e, h.e))
    return false
  }

  // The paths worked out: every path it holds or shows when all, else the ones touched, and when
  // whole, those it holds something of that does not count.
  const touched = store.all('SELECT path FROM touched_at WHERE folder = ?', folder).map((r) => String(r.path))
  const paths = all
    ? store
        .all(
          `SELECT path FROM entries WHERE folder = ? AND path != ? UNION SELECT path FROM proofs WHERE folder = ?
           UNION SELECT ? || id FROM listings WHERE folder = ? UNION SELECT path FROM feedback WHERE folder = ?
           UNION SELECT path FROM index_proofs WHERE folder = ? ORDER BY path`,
          folder,
          PROFILE_PATH,
          folder,
          LISTINGS,
          folder,
          folder,
          folder,
        )
        .map((r) => String(r.path))
    : [...new Set([...touched, ...(whole ? before.map((i) => i.path).filter((p) => p !== PROFILE_PATH) : [])])].sort()

  // One line an entry, however many hosts hold it: the view's reason over `unnamed`.
  const lines = new Map<string, Ignored>()
  const note = (e: Entry, why: string) => {
    const had = lines.get(e.id)
    if (!had || (had.why === 'unnamed' && why !== 'unnamed')) lines.set(e.id, { entry: e.id, path: e.fields.path, why })
  }
  const current = new Map<string, Entry>()
  let viewed = profiles.length
  if (whole) {
    for (const h of profiles) {
      const why = first.ignored.get(h.e.id)
      if (!keeps(why, h, profiles)) dropped.push(h)
      else if (why) note(h.e, why)
    }
  }
  for (let at = 0; at < paths.length; at += PATHS_A_VIEW) {
    if (at > 0) await nextTurn()
    if (c.stop?.aborted) return
    const chunk = paths.slice(at, at + PATHS_A_VIEW)
    const held = load('SELECT host, cursor, bytes FROM entries WHERE folder = ? AND path IN (SELECT value FROM json_each(?))', folder, JSON.stringify(chunk))
    const speaking = held.filter(speaks)
    viewed += speaking.length
    const view = viewFolder(folder, [...profiles.map((h) => h.e), ...speaking.map((h) => h.e)], now)
    for (const h of held) {
      const why = speaks(h) ? view.ignored.get(h.e.id) : 'unnamed'
      if (!keeps(why, h, held)) dropped.push(h)
      // A copy from a host not named, of an entry that counts, is no line: the entry counts.
      else if (why && view.current.get(h.e.fields.path)?.id !== h.e.id) note(h.e, why)
    }
    for (const path of chunk) {
      const e = view.current.get(path)
      if (e) current.set(path, e)
    }
  }

  const live = profile !== null && !isDelete(profile)
  const label = typeof body?.label === 'string' ? body.label : null
  // The proofs worked out: those at the paths viewed, and when whole, every one it shows, from its
  // entry as held, checked again for its label and the list.
  const worked = new Set(paths)
  const proofs: Proof[] = []
  if (live) {
    for (const path of paths) {
      const e = current.get(path)
      // A delete or a locked entry at a proof's path is no proof: it took the proof's place.
      if (!path.startsWith(PROOFS) || !e || e.fields.body === undefined) continue
      proofs.push(await check(store, folder, path, e, label, listed))
    }
    if (whole) {
      for (const r of store.all('SELECT path, entry FROM proofs WHERE folder = ? ORDER BY path', folder)) {
        if (worked.has(String(r.path))) continue
        const held = store.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', folder, r.path, r.entry)
        if (held) proofs.push(await check(store, folder, String(r.path), readEntry(held.bytes as Uint8Array), label, listed))
      }
    }
  }
  // Each new handshake's signature, checked once per entry before the transaction, fit or not, with a
  // turn for requests after each: no judging in a transaction ever checks one (feedback.ts).
  const signatures = new Map<string, number>()
  for (const path of paths) {
    const e = current.get(path)
    if (!kindOf(path) || !e || isDelete(e) || !carriesHandshake(e.fields)) continue
    const held = store.get('SELECT entry, signed FROM feedback WHERE folder = ? AND path = ?', folder, path)
    if (held?.entry === e.id && held.signed !== null) continue
    signatures.set(e.id, handshakeSigned(store, e.fields.body!.handshake) ? 1 : 0)
    await nextTurn()
  }
  if (c.stop?.aborted) return
  const fctx: FeedbackContext = { store, ...c.feedback }
  const workedText = JSON.stringify(paths)
  // Its listings and its reviews, reports and connections are put after the transaction, paced: their paths stay touched till then.
  const said = paths.filter((p) => isListing(p) || kindOf(p))
  const saidText = JSON.stringify(said)
  /** What is put after the transaction, with the folder's state and whether it changed. */
  let left: Left = { listings: [], relist: false, items: [], state: NONE, again: false }

  store.tx(() => {
    for (const h of dropped) store.run('DELETE FROM entries WHERE host = ? AND id = ?', h.host, h.e.id)
    if (whole) {
      store.run('DELETE FROM touched WHERE folder = ?', folder)
      store.run('DELETE FROM touched_at WHERE folder = ? AND path NOT IN (SELECT value FROM json_each(?))', folder, saidText)
      // A whole count views paths nothing touched: each put after the transaction is marked till then, as a touched one is, so a stop leaves it to count again.
      store.run('INSERT OR IGNORE INTO touched_at (folder, path) SELECT ?, value FROM json_each(?)', folder, saidText)
    } else {
      store.run('DELETE FROM touched_at WHERE folder = ? AND path IN (SELECT value FROM json_each(?)) AND path NOT IN (SELECT value FROM json_each(?))', folder, workedText, saidText)
    }
    if (heldBack) store.run('INSERT OR IGNORE INTO touched (folder) VALUES (?)', folder)
    if (!store.get('SELECT 1 FROM entries WHERE folder = ? LIMIT 1', folder)) {
      left = { listings: [], relist: false, items: forget(c, folder), state: NONE, again: false }
      return
    }
    const state = writerOf(store, folder)
    toCheck(store, folder, whole ? null : workedText)
    if (whole) store.run('DELETE FROM proofs WHERE folder = ?', folder)
    else store.run('DELETE FROM proofs WHERE folder = ? AND path IN (SELECT value FROM json_each(?))', folder, workedText)
    for (const p of proofs) {
      const r = proofRow(store, p, listed, now)
      store.run('INSERT INTO proofs (folder, path, entry, time, label, checked, name, profile_id, seen, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', folder, r.path, r.entry, r.time, r.label, r.checked, r.name, r.profileId, r.seen, r.why)
    }
    const ids = new Set(store.all('SELECT profile_id FROM proofs WHERE folder = ? AND why IS NULL', folder).map((r) => String(r.profile_id)))
    const why: FolderWhy | null = !profile ? 'profile' : !live ? 'deleted' : !named!.length ? 'elsewhere' : !ids.size ? 'unverified' : ids.size > 1 ? 'profiles' : null

    // What it ignores: the paths worked out anew, and the profile entry's when whole; the rest as they were.
    const kept = before.filter((i) => !worked.has(i.path) && !(whole && i.path === PROFILE_PATH))
    // Due: when the first entry held ahead of the clock stops being ahead of it.
    const ahead = store.get('SELECT min(time) AS t FROM entries WHERE folder = ? AND time > ?', folder, now + MAX_FUTURE_MS)!.t
    store.run(
      `INSERT INTO folders (folder, counts, why, profile_id, profile, time, label, hosts, ignored, due) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (folder) DO UPDATE SET counts = excluded.counts, why = excluded.why, profile_id = excluded.profile_id, profile = excluded.profile,
         time = excluded.time, label = excluded.label, hosts = excluded.hosts, ignored = excluded.ignored, due = excluded.due`,
      folder,
      why === null ? 1 : 0,
      why,
      why === null ? [...ids][0]! : null,
      profile?.id ?? null,
      profile?.fields.time ?? null,
      label,
      JSON.stringify(hostsOf(body)),
      JSON.stringify([...kept, ...lines.values()].sort(byPathAndEntry)),
      ahead === null ? null : Number(ahead) - MAX_FUTURE_MS,
    )

    // A whole rebuild can start with the listings still in place and the folder gone.
    if (!row) store.run('UPDATE folders SET listed = (SELECT count(*) FROM listings WHERE folder = ? AND listed = 1) WHERE folder = ?', folder, folder)

    // Its links: the profile id it counts with now, and when each other stopped.
    const after = { counts: why === null, label, profileId: why === null ? [...ids][0]! : null }
    updateTotals(store, row !== undefined, true, state.profileId, after.profileId)
    if (whole || paths.some((p) => p.startsWith(PROOFS))) store.run('UPDATE worked_out SET dirty = 1 WHERE dirty = 0')
    keepIndexProofs(store, c.indexKey, folder, paths, current, after, whole || state.profileId !== after.profileId)
    linkFolder(fctx, folder, after.profileId, label, now)

    // Its listings and its reviews, reports and connections at the paths worked out are put after,
    // paced, from their current entry. When what the folder counts as changed, every listing it holds
    // is queued to work out again from its own (relistQueued), and when its state changed, every
    // review, report and connection to judge again (judgeQueued), but for those at the paths worked
    // out, which are put again as they are put.
    const changed = state.counts !== after.counts || state.label !== after.label
    const moved = changed || state.profileId !== after.profileId
    const listings: ListingToPut[] = []
    const items: ToPut[] = []
    for (const path of paths) {
      const e = current.get(path)
      const at = e && !isDelete(e) ? { id: e.id, fields: e.fields } : null
      if (isListing(path)) listings.push({ id: path.slice(LISTINGS.length), current: at })
      else if (kindOf(path)) items.push({ path, current: at, signed: at ? signatures.get(at.id) : undefined })
    }
    if (changed) relistFolder(store, folder)
    if (moved) rejudgeFolder(store, folder)
    left = { listings, relist: changed, items, state: after, again: moved }
  })
  return finish(c, folder, viewed, left)
}

/** A current proof entry, checked under a key the list names; its check kept from before when it is the same entry for the same label. */
async function check(store: Store, folder: string, path: string, e: Entry, label: string | null, listed: Map<string, Verifier>): Promise<Proof> {
  const key = path.slice(PROOFS.length)
  if (!listed.has(key)) return { path, key, entry: e, label, checked: null, profileId: null }
  const before = store.get('SELECT entry, label, checked, profile_id FROM proofs WHERE folder = ? AND path = ?', folder, path)
  if (before && before.entry === e.id && before.label === label && before.checked !== null) {
    return { path, key, entry: e, label, checked: before.checked as Checked, profileId: (before.profile_id as string | null) ?? null }
  }
  const answer = label === null ? null : await checkVerificationProof({ path, body: e.fields.body, folder, label })
  return { path, key, entry: e, label, checked: answer === null ? 'proof' : 'unknownVersion' in answer ? 'version' : 'holds', profileId: answer !== null && 'profileId' in answer ? answer.profileId : null }
}

/** A proof as `proofs` keeps it, with why it does not count; a proof that holds makes its profile id's first-seen row, if there is none. */
function proofRow(store: Store, p: Proof, listed: Map<string, Verifier>, now: number) {
  const e = p.entry
  const verifier = listed.get(p.key)
  const name = typeof e.fields.body?.name === 'string' ? e.fields.body.name : null
  let seen: number | null = null
  if (p.checked === 'holds') {
    store.run('INSERT OR IGNORE INTO seen (key, profile_id, first) VALUES (?, ?, ?)', p.key, p.profileId, now)
    seen = Number(store.get('SELECT first FROM seen WHERE key = ? AND profile_id = ?', p.key, p.profileId)!.first)
  }
  const why: ProofWhy | null = !verifier ? 'key' : p.checked !== 'holds' ? (p.checked as 'version' | 'proof') : name !== verifier.name ? 'name' : verifier.until !== undefined && seen! > verifier.until ? 'until' : null
  return { path: p.path, entry: e.id, time: e.fields.time, label: p.label, checked: p.checked, name, profileId: p.profileId, seen, why }
}
