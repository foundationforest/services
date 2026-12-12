// The index: it opens its file, sets its hosts and its verifier list against what the file says it
// was read and counted with, then makes passes, each one a read of every host it lists and a count
// of every folder that read touched, and answers what it worked out (api.ts).
//
// Passes never overlap: the next starts `readSeconds` after one ends. A pass that is stopped (close)
// stops between two pages or two folders: what it had taken stays, and the next start goes on from
// there, so a stop anywhere loses nothing and counts nothing twice (store.ts).

import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { serve } from './api.ts'
import { countTouched } from './count.ts'
import { guardedFetch } from './fetch.ts'
import type { Lists } from './lists.ts'
import { PROOFS, isKept } from './paths.ts'
import { KEPT_TEXT, type ReadContext, readHost } from './read.ts'
import { Store } from './store.ts'

export type IndexOptions = {
  /** Its file goes in `index/` inside this directory. */
  dataDir: string
  lists: Lists
  /** Where it is reached, shown at `GET /`. */
  url: string
  /** Seconds between the end of one pass and the start of the next. */
  readSeconds?: number
  /** The guard's, with no loopback, unless a test gives its own. */
  fetch?: typeof fetch
  now?: () => number
  log?: (line: string) => void
  afterPage?: ReadContext['afterPage']
}

export const READ_SECONDS = 30

export class Index {
  readonly store: Store
  readonly lists: Lists
  readonly url: string
  readonly readSeconds: number
  readonly now: () => number
  private readonly fetch: typeof fetch
  private readonly log: (line: string) => void
  private readonly afterPage: ReadContext['afterPage']
  private readonly stopping = new AbortController()
  private passing: Promise<void> | null = null
  private timer: NodeJS.Timeout | undefined
  private server: Server | undefined

  constructor(o: IndexOptions) {
    const dir = join(o.dataDir, 'index')
    mkdirSync(dir, { recursive: true })
    this.store = new Store(join(dir, 'index.sqlite'))
    this.lists = o.lists
    this.url = o.url
    this.readSeconds = o.readSeconds ?? READ_SECONDS
    this.now = o.now ?? Date.now
    this.fetch = o.fetch ?? guardedFetch()
    this.log = o.log ?? ((line) => console.log(line))
    this.afterPage = o.afterPage
    this.start()
  }

  /**
   * The hosts and the verifier list set against what the file was read and counted with, in one
   * transaction: a host no longer listed goes, with what it served; a host read for other paths is
   * read again from the start, and what it served at a path no longer kept goes; a verifier key whose
   * line changed has its folders counted again; and a change of hosts has every folder counted again,
   * since whether a folder names a host this index reads may change.
   */
  private start(): void {
    const s = this.store
    const hosts = this.lists.hosts
    s.tx(() => {
      const held = s.all('SELECT host, paths FROM hosts').map((r) => ({ host: String(r.host), paths: String(r.paths) }))
      const gone = held.filter((h) => !hosts.includes(h.host))
      for (const { host } of gone) {
        s.run('INSERT OR IGNORE INTO touched (folder) SELECT DISTINCT folder FROM entries WHERE host = ?', host)
        s.run('DELETE FROM entries WHERE host = ?', host)
        s.run('DELETE FROM hosts WHERE host = ?', host)
      }
      const added = hosts.filter((h) => !held.some((r) => r.host === h))
      for (const host of added) s.run('INSERT INTO hosts (host, cursor, paths) VALUES (?, 0, ?)', host, KEPT_TEXT)
      if (held.some((h) => hosts.includes(h.host) && h.paths !== KEPT_TEXT)) {
        s.run('UPDATE hosts SET cursor = 0, paths = ?, read = NULL', KEPT_TEXT)
        for (const { path } of s.all('SELECT DISTINCT path FROM entries')) {
          if (isKept(String(path))) continue
          s.run('INSERT OR IGNORE INTO touched (folder) SELECT DISTINCT folder FROM entries WHERE path = ?', path)
          s.run('DELETE FROM entries WHERE path = ?', path)
        }
      }
      if (gone.length || (added.length && held.length)) s.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM folders')

      const now = new Map(this.lists.verifiers.map((v) => [v.key, JSON.stringify(v)]))
      const row = s.get('SELECT verifiers FROM counted_with')
      const before = new Map((row ? (JSON.parse(String(row.verifiers)) as Lists['verifiers']) : []).map((v) => [v.key, JSON.stringify(v)]))
      for (const key of new Set([...now.keys(), ...before.keys()])) {
        if (now.get(key) === before.get(key)) continue
        s.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM proofs WHERE path = ?', PROOFS + key)
      }
      s.run('DELETE FROM counted_with')
      s.run('INSERT INTO counted_with (verifiers) VALUES (?)', JSON.stringify(this.lists.verifiers))
    })
  }

  /** Every host, each from its cursor; whether each reached the end of its feed is in its row. */
  async read(): Promise<void> {
    const c: ReadContext = { store: this.store, fetch: this.fetch, now: this.now, log: this.log, signal: this.stopping.signal, ...(this.afterPage && { afterPage: this.afterPage }) }
    for (const host of this.lists.hosts) {
      if (this.stopping.signal.aborted) return
      await readHost(c, host)
    }
  }

  /** Every folder touched, and every one with an entry that was ahead of the clock and is no more. */
  async count(): Promise<void> {
    const now = this.now()
    this.store.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM folders WHERE due IS NOT NULL AND due <= ?', now)
    await countTouched(this.store, this.lists.hosts, this.lists.verifiers, now, this.stopping.signal)
  }

  /** One pass, a read then a count; the one running, if one is. */
  pass(): Promise<void> {
    this.passing ??= (async () => {
      try {
        await this.read()
        await this.count()
      } finally {
        this.passing = null
      }
    })()
    return this.passing
  }

  /** A pass now, and the next `readSeconds` after each ends, until it closes. */
  run(): void {
    const next = () => {
      if (this.stopping.signal.aborted) return
      this.pass().then(
        () => undefined,
        (err: unknown) => this.log(`a pass failed: ${(err as Error).stack ?? String(err)}`),
      ).finally(() => {
        if (!this.stopping.signal.aborted) this.timer = setTimeout(next, this.readSeconds * 1000)
      })
    }
    next()
  }

  /** Listen on loopback, or everywhere when `everywhere`, as a service does; its loopback URL. */
  async listen(port = 0, everywhere = false): Promise<string> {
    this.server = serve(this)
    const server = this.server
    await new Promise<void>((resolve) => (everywhere ? server.listen(port, resolve) : server.listen(port, '127.0.0.1', resolve)))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  /** Stop: the pass running ends between two pages or two folders, then the file closes. */
  async close(): Promise<void> {
    this.stopping.abort()
    clearTimeout(this.timer)
    if (this.server) {
      const server = this.server
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    await this.passing?.catch(() => undefined)
    this.store.close()
  }
}
