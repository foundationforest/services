// Reading a host: its feed (`GET /v1/entries?after=`, the standard's `readPage`, which reads each
// entry's text and refuses what is not an entry), page by page from its cursor. Each page is taken
// in one transaction with the cursor it ends at, so a stop between pages loses nothing and a page is
// never taken twice. A page that fails (cut short, a cursor that does not move, a timeout, a guard's
// refusal) takes nothing: the host's row says why, and the next pass asks from the same cursor.
//
// The feed lists what a host holds now, in the order it took it, and never says what it dropped. So
// this index drops a host's entry only where the host shows it dropped it:
//
//   - a newer entry at the same path, from that host: it replaces the one before. A locked entry is
//     never kept, but replaces the same way, and leaves nothing at its path;
//   - a profile entry that leaves the host, a delete or one that no longer names it (the hosts
//     package's `elsewhere`): every other entry of the folder from that host goes.
//
// Nothing else is dropped on the way in: an entry the folder's current profile entry does not list a
// key for may come before the profile entry that does, since a replaced profile entry gets a new
// number in the feed. Which entry counts is for viewFolder, when the folder is worked out (count.ts).
// Signatures are checked there too, every one.

import { type Entry, PROFILE_PATH, elsewhere, readPage } from '@foundationforest/hosts'
import { KEPT, isKept } from './paths.ts'
import type { Store } from './store.ts'

/** The paths a host's cursor was read for, as its row keeps them. */
export const KEPT_TEXT = KEPT.join(' ')

export type ReadContext = {
  store: Store
  fetch: typeof fetch
  now: () => number
  log: (line: string) => void
  signal?: AbortSignal
  /** Called after each page is taken: tests stop a pass here. */
  afterPage?: (host: string, cursor: number) => void | Promise<void>
}

/** Every page a host serves after its cursor, each taken as it comes; false when it stopped short. */
export async function readHost(c: ReadContext, host: string): Promise<boolean> {
  const { store } = c
  let cursor = Number(store.get('SELECT cursor FROM hosts WHERE host = ?', host)!.cursor)
  for (;;) {
    let page
    try {
      if (c.signal?.aborted) throw new Error('stopped')
      page = await readPage(host, { after: cursor, fetch: c.fetch, ...(c.signal && { signal: c.signal }) })
      if (page.entries.length + page.refused.length && page.cursor <= cursor) throw new Error(`a cursor that does not move forward: ${page.cursor} after ${cursor}`)
    } catch (err) {
      // Stopped (close): nothing went wrong with the host, so nothing is said of it.
      if (c.signal?.aborted) return false
      const why = (err as Error).message || String(err)
      store.run('UPDATE hosts SET failed = ? WHERE host = ?', why, host)
      c.log(`${host}: ${why}`)
      return false
    }
    if (!page.entries.length && !page.refused.length) {
      store.run('UPDATE hosts SET read = ?, failed = NULL WHERE host = ?', c.now(), host)
      return true
    }
    const at = c.now()
    const next = page.cursor
    store.tx(() => {
      for (const e of page.entries) take(store, host, e, at)
      store.run('UPDATE hosts SET cursor = ? WHERE host = ?', next, host)
    })
    cursor = next
    await c.afterPage?.(host, cursor)
  }
}

/** One entry a host served, read at `at`, as the file's comment says. */
function take(store: Store, host: string, e: Entry, at: number): void {
  const { folder, path, time } = e.fields
  if (!isKept(path)) return
  const held = store.all('SELECT id, time FROM entries WHERE host = ? AND folder = ? AND path = ?', host, folder, path)
  if (held.some((h) => h.id === e.id || Number(h.time) > time || (Number(h.time) === time && String(h.id) > e.id))) return
  store.run('DELETE FROM entries WHERE host = ? AND folder = ? AND path = ?', host, folder, path)
  if (e.fields.locked === undefined) store.run('INSERT INTO entries (host, id, folder, path, time, bytes, read) VALUES (?, ?, ?, ?, ?, ?, ?)', host, e.id, folder, path, time, e.bytes, at)
  if (path === PROFILE_PATH && elsewhere(e, host) !== undefined) store.run('DELETE FROM entries WHERE host = ? AND folder = ? AND id != ?', host, folder, e.id)
  store.run('INSERT OR IGNORE INTO touched (folder) VALUES (?)', folder)
}
