// Counting a folder again from the entries held for it, and the only place anything held is dropped.
//
// It is viewed with the standard's `viewFolder`, which checks every signature and picks the entry
// that counts at each path, at this index's clock:
//
//   - its current profile entry from every listed host's copies, since only its main key signs one;
//   - its other paths only from the hosts that profile entry names, which alone speak for it (from
//     every host while it has none).
//
// The view decides each path from that path's entries and the profile entry alone, so a count views
// only what changed: the profile entry's copies and the entries at the paths touched (read.ts). A
// folder whose profile entry may have changed, or whose hosts or verifiers did, is touched whole, and
// viewed 50 paths at a time, with a turn for requests between; its answer is written in one
// transaction at the end, as a path's is.
//
// Then each current verification proof is checked against this index's verifier list, with the
// standard's `checkVerificationProof`. What the view says cannot count is dropped, in the same
// transaction as the answer: a bad signature, an older entry at its path, one dated before the
// folder's start or after its key ended, a copy from a host the profile entry does not name, and an
// older profile entry. What stays: every copy of the current entries (so a host the folder left
// keeps its copy of the profile entry that left it, as the host does), an entry ahead of the clock,
// and an entry that waits for a profile entry that lists its key, until its host's feed has been
// read to its end after it (read.ts): then that profile entry is not there, and it goes too.
//
// A folder counts when, in this order, each holds; else `why` is the first that does not:
//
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
// counts, or its label, changes, its other listings are worked out again from the entries held.
//
// First seen (`seen`): for each verifier key and profile id, the time of the count that first found
// a proof of it that holds. A row lasts while some folder shows a proof of that profile id under that
// key that holds: once every touched folder is counted, the rows no folder shows go, so a profile id
// that moves from one folder to another in one pass keeps its time.

import { setImmediate as nextTurn } from 'node:timers/promises'
import { type Entry, MAX_FUTURE_MS, PROFILE_PATH, hostsOf, isDelete, readEntry, viewFolder } from '@foundationforest/hosts'
import { checkVerificationProof } from '@foundationforest/verifiers'
import { type ListingContext, putListing, relistFolder, stateOf } from './listings.ts'
import type { Verifier } from './lists.ts'
import { LISTINGS, PROOFS, isListing } from './paths.ts'
import type { Store } from './store.ts'

/** Why a folder does not count, in the order checked. */
export const FOLDER_WHYS = ['profile', 'deleted', 'elsewhere', 'unverified', 'profiles'] as const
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
/** An entry kept that does not count, as `folders.ignored` lists it. */
type Ignored = { entry: string; path: string; why: string }

/** Paths a view takes at a time when a folder is counted whole. */
const PATHS_A_VIEW = 50

export type CountContext = {
  store: Store
  /** The hosts this index reads. */
  hosts: string[]
  verifiers: Verifier[]
  now: number
  log: (line: string) => void
  /** Ends the count between two folders, or two views of one. */
  stop?: AbortSignal
  listings: Omit<ListingContext, 'store'>
  /** Called after each folder is counted, with how many entries it viewed: tests hold the cost here. */
  afterCount?: (folder: string, viewed: number) => void
}

/** Every folder touched, counted again; then the first-seen rows no folder shows any more go. */
export async function countTouched(c: CountContext): Promise<void> {
  const { store } = c
  const folders = store.all('SELECT folder FROM touched UNION SELECT folder FROM touched_at ORDER BY folder').map((r) => String(r.folder))
  if (!folders.length) return
  const listed = new Map(c.verifiers.map((v) => [v.key, v]))
  const ended = new Map(store.all('SELECT host, ended FROM hosts').map((r) => [String(r.host), r.ended === null ? -1 : Number(r.ended)]))
  for (const folder of folders) {
    if (c.stop?.aborted) return
    try {
      await countFolder(c, folder, listed, ended)
    } catch (err) {
      // It stays touched, and is tried again at the next count; the others go on.
      c.log(`folder ${folder} could not be counted: ${(err as Error).stack ?? String(err)}`)
    }
    // Between two folders, requests are answered, however long the count.
    await nextTurn()
  }
  store.run(`DELETE FROM seen WHERE NOT EXISTS (SELECT 1 FROM proofs WHERE proofs.profile_id = seen.profile_id AND proofs.path = ? || seen.key AND proofs.checked = 'holds')`, PROOFS)
}

const byPathAndEntry = (a: Ignored, b: Ignored) => (a.path + a.entry < b.path + b.entry ? -1 : 1)

async function countFolder(c: CountContext, folder: string, listed: Map<string, Verifier>, ended: Map<string, number>): Promise<void> {
  const { store, now } = c
  const load = (sql: string, ...params: string[]): Held[] => store.all(sql, ...params).map((r) => ({ host: String(r.host), cursor: Number(r.cursor), e: readEntry(r.bytes as Uint8Array) }))
  const whole = store.get('SELECT 1 FROM touched WHERE folder = ?', folder) !== undefined

  // Its current profile entry, from every host's copies; its other paths, from the hosts it names.
  const profiles = load('SELECT host, cursor, bytes FROM entries WHERE folder = ? AND path = ?', folder, PROFILE_PATH)
  const first = viewFolder(folder, profiles.map((h) => h.e), now)
  const profile = first.profile
  const body = profile?.fields.body
  const named = profile ? hostsOf(body).filter((h) => c.hosts.includes(h)) : null
  const speaks = (h: Held) => h.e.fields.path === PROFILE_PATH || named === null || named.includes(h.host)

  // An entry the view calls unlisted waits, unless a key the profile entry lists with write ended before it: an ended key stays ended.
  const writers = new Map(first.keys.filter((k) => k.rights.includes('write')).map((k) => [k.id, k]))
  const endedKey = (e: Entry) => {
    const key = writers.get(e.fields.key ?? '')
    return key?.end !== undefined && e.fields.time > key.end
  }
  const keeps = (why: string | undefined, h: Held): boolean => {
    if (!speaks(h)) return false
    if (why === undefined || why === 'future') return true
    return why === 'unlisted' && !endedKey(h.e) && h.cursor > (ended.get(h.host) ?? -1)
  }

  // The paths worked out: every path it holds or shows when whole, else the ones touched.
  const paths = whole
    ? store
        .all(
          `SELECT path FROM entries WHERE folder = ? AND path != ? UNION SELECT path FROM proofs WHERE folder = ?
           UNION SELECT ? || id FROM listings WHERE folder = ? ORDER BY path`,
          folder,
          PROFILE_PATH,
          folder,
          LISTINGS,
          folder,
        )
        .map((r) => String(r.path))
    : store.all('SELECT path FROM touched_at WHERE folder = ? ORDER BY path', folder).map((r) => String(r.path))

  const dropped: Held[] = []
  const ignored: Ignored[] = []
  const current = new Map<string, Entry>()
  let viewed = profiles.length
  if (whole) {
    for (const h of profiles) {
      const why = first.ignored.get(h.e.id)
      if (!keeps(why, h)) dropped.push(h)
      else if (why) ignored.push({ entry: h.e.id, path: h.e.fields.path, why })
    }
  }
  for (let at = 0; at < paths.length; at += PATHS_A_VIEW) {
    if (at > 0) await nextTurn()
    if (c.stop?.aborted) return
    const chunk = paths.slice(at, at + PATHS_A_VIEW)
    const held = load('SELECT host, cursor, bytes FROM entries WHERE folder = ? AND path IN (SELECT value FROM json_each(?))', folder, JSON.stringify(chunk))
    viewed += held.length
    const view = viewFolder(folder, [...profiles.map((h) => h.e), ...held.filter(speaks).map((h) => h.e)], now)
    for (const h of held) {
      const why = view.ignored.get(h.e.id)
      if (!keeps(why, h)) dropped.push(h)
      else if (why) ignored.push({ entry: h.e.id, path: h.e.fields.path, why })
    }
    for (const path of chunk) {
      const e = view.current.get(path)
      if (e) current.set(path, e)
    }
  }

  const live = profile !== null && !isDelete(profile)
  const label = typeof body?.label === 'string' ? body.label : null
  const proofs: Proof[] = []
  if (live) {
    for (const path of paths) {
      const e = current.get(path)
      // A delete or a locked entry at a proof's path is no proof: it took the proof's place.
      if (!path.startsWith(PROOFS) || !e || e.fields.body === undefined) continue
      proofs.push(await check(store, folder, path, e, label, listed))
    }
  }
  if (c.stop?.aborted) return
  const ctx: ListingContext = { store, ...c.listings }
  const worked = JSON.stringify(paths)

  store.tx(() => {
    for (const h of dropped) store.run('DELETE FROM entries WHERE host = ? AND id = ?', h.host, h.e.id)
    if (whole) {
      store.run('DELETE FROM touched WHERE folder = ?', folder)
      store.run('DELETE FROM touched_at WHERE folder = ?', folder)
    } else {
      store.run('DELETE FROM touched_at WHERE folder = ? AND path IN (SELECT value FROM json_each(?))', folder, worked)
    }
    const before = stateOf(store, folder)
    if (!store.get('SELECT 1 FROM entries WHERE folder = ? LIMIT 1', folder)) {
      for (const r of store.all('SELECT id FROM listings WHERE folder = ?', folder)) putListing(ctx, folder, String(r.id), null, before)
      store.run('DELETE FROM proofs WHERE folder = ?', folder)
      store.run('DELETE FROM folders WHERE folder = ?', folder)
      store.run('DELETE FROM touched_at WHERE folder = ?', folder)
      return
    }
    store.run('DELETE FROM proofs WHERE folder = ? AND path IN (SELECT value FROM json_each(?))', folder, worked)
    for (const p of proofs) {
      const r = proofRow(store, p, listed, now)
      store.run('INSERT INTO proofs (folder, path, entry, time, label, checked, name, profile_id, seen, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', folder, r.path, r.entry, r.time, r.label, r.checked, r.name, r.profileId, r.seen, r.why)
    }
    const ids = new Set(store.all('SELECT profile_id FROM proofs WHERE folder = ? AND why IS NULL', folder).map((r) => String(r.profile_id)))
    const why: FolderWhy | null = !profile ? 'profile' : !live ? 'deleted' : !named!.length ? 'elsewhere' : !ids.size ? 'unverified' : ids.size > 1 ? 'profiles' : null

    // What it ignores: the paths worked out anew, the rest as they were.
    const touched = new Set(paths)
    const kept = whole ? [] : (JSON.parse(String(store.get('SELECT ignored FROM folders WHERE folder = ?', folder)?.ignored ?? '[]')) as Ignored[]).filter((i) => !touched.has(i.path))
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
      JSON.stringify([...kept, ...ignored].sort(byPathAndEntry)),
      ahead === null ? null : Number(ahead) - MAX_FUTURE_MS,
    )

    // Its listings: those at the paths worked out from their current entry, and when the folder's
    // state changed, the others from theirs.
    const after = { counts: why === null, label }
    const changed = before.counts !== after.counts || before.label !== after.label
    const done = new Set<string>()
    for (const path of paths) {
      if (!isListing(path)) continue
      const id = path.slice(LISTINGS.length)
      done.add(id)
      const e = current.get(path)
      putListing(ctx, folder, id, e && !isDelete(e) ? { id: e.id, fields: e.fields } : null, after, changed)
    }
    if (changed) relistFolder(ctx, folder, after, done)
  })
  c.afterCount?.(folder, viewed)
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
