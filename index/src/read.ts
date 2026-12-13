// Reading a host: its feed (`GET /v1/entries?after=`, the standard's `readPage`, which reads each
// entry's text and refuses what is not an entry), page by page from its cursor, at most
// CHOICES.pages a pass, so one host cannot keep a pass from the others and from its count. Each page
// is taken in one transaction with the cursor it ends at, so a stop between pages loses nothing and
// a page is never taken twice. A page that fails (cut short, a cursor that does not move, a timeout,
// a guard's refusal) takes nothing: the host's row says why, in words that name no network address
// (failureOf), and the next pass asks from the same cursor.
//
// Reading only stores. What the standard's `readPage` refuses (no entry, or too large) is skipped,
// and so is an entry at a path not kept; every other entry is kept as the host served it, by host
// and id, locked or not, whatever it says, and one already held from that host is not taken twice.
// Nothing else is checked on the way in: which entry counts, and what goes, is for the count
// (count.ts), once the folder is viewed with every signature checked.
//
// A new entry touches its path in its folder, to be counted again alone; a new profile entry touches
// its whole folder, since every path turns on it (count.ts). When a read reaches the end of a feed,
// the paths of what that host served since its feed last ended are counted again: an entry still
// waiting there for a profile entry that lists its key is then dropped, since the host has served
// all it holds. A profile entry never waits, so its path is not touched then.

import { type Entry, HostError, PROFILE_PATH, readPage } from '@foundationforest/hosts'
import { CHOICES } from './choices.ts'
import { refusalIn } from './fetch.ts'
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

/** A host's pages after its cursor, each taken as it comes, at most `pages`; whether more wait. */
export async function readHost(c: ReadContext, host: string, pages: number = CHOICES.pages): Promise<boolean> {
  const { store } = c
  const row = store.get('SELECT cursor, ended FROM hosts WHERE host = ?', host)!
  let cursor = Number(row.cursor)
  for (let taken = 0; ; taken++) {
    if (taken === pages) return true
    let page
    try {
      if (c.signal?.aborted) throw new Error('stopped')
      page = await readPage(host, { after: cursor, fetch: c.fetch, ...(c.signal && { signal: c.signal }) })
      if (page.entries.length + page.refused.length && page.cursor <= cursor) throw new Error(`a cursor that does not move forward: ${page.cursor} after ${cursor}`)
    } catch (err) {
      // Stopped (close): nothing went wrong with the host, so nothing is said of it.
      if (c.signal?.aborted) return false
      const why = failureOf(host, err)
      store.run('UPDATE hosts SET failed = ? WHERE host = ?', why, host)
      c.log(`${host}: ${why}`)
      return false
    }
    if (!page.entries.length && !page.refused.length) {
      store.tx(() => {
        store.run('INSERT OR IGNORE INTO touched_at (folder, path) SELECT DISTINCT folder, path FROM entries WHERE host = ? AND cursor > ? AND path != ?', host, row.ended ?? -1, PROFILE_PATH)
        store.run('UPDATE hosts SET read = ?, ended = ?, failed = NULL WHERE host = ?', c.now(), cursor, host)
      })
      return false
    }
    const next = page.cursor
    store.tx(() => {
      for (const e of page.entries) take(store, host, e, next)
      // A page taken clears what the last failure said: the host is read again.
      store.run('UPDATE hosts SET cursor = ?, failed = NULL WHERE host = ?', next, host)
    })
    cursor = next
    await c.afterPage?.(host, cursor)
  }
}

/**
 * Why a page failed, as the host's row keeps it and GET / shows it. A host's own words are left out
 * (an error's text, a cursor it wrote), since a host can write a network address in them; the guard's
 * refusals and the standard's other errors name only the host as listed and numbers.
 */
export function failureOf(host: string, err: unknown): string {
  const refused = refusalIn(err)
  if (refused) return refused.message
  if (err instanceof HostError) return `${host} answered ${err.code}`
  const message = err instanceof Error ? err.message : ''
  if (message.includes('gave a cursor that is not a whole number')) return `${host} gave a cursor that is not a whole number`
  return message || 'failed'
}

/** One entry a host served, on the page that ends at `cursor`: kept as served, at a kept path. */
function take(store: Store, host: string, e: Entry, cursor: number): void {
  const { folder, path, time } = e.fields
  if (!isKept(path)) return
  const added = store.run('INSERT OR IGNORE INTO entries (host, id, folder, path, time, bytes, cursor) VALUES (?, ?, ?, ?, ?, ?, ?)', host, e.id, folder, path, time, e.bytes, cursor)
  if (!added) return
  if (path === PROFILE_PATH) store.run('INSERT OR IGNORE INTO touched (folder) VALUES (?)', folder)
  else store.run('INSERT OR IGNORE INTO touched_at (folder, path) VALUES (?, ?)', folder, path)
}
