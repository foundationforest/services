// The index: it opens its place file, read-only (places.ts), and its own file, sets its hosts, its
// verifier list and its shapes against what the file says it was read, counted and listed with, then
// makes passes, and answers what it worked out (api.ts). A pass counts every folder left touched,
// reads each host it lists from its cursor, at most CHOICES.pages of each (read.ts), then counts
// every folder that read touched (count.ts).
//
// Passes never overlap. The next starts at once while a host has more to read than a pass reads,
// else `readSeconds` after one ends. Nothing waits on a pass: it starts after the index listens,
// and a count lets requests be answered between two folders. A pass that is stopped (close) stops
// between two pages or two folders: what it had taken stays, and the next start goes on from there,
// so a stop anywhere loses nothing and counts nothing twice (store.ts).

import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { MAX_FUTURE_MS, PROFILE_PATH } from '@foundationforest/hosts'
import { serve } from './api.ts'
import { CHOICES, type Choices } from './choices.ts'
import { type CountContext, countTouched } from './count.ts'
import { dropLinksOf, judgeMove, judgeQueued } from './feedback.ts'
import { guardedFetch } from './fetch.ts'
import { type ListedPlaces, listedPlaces } from './listed-places.ts'
import { Pinned, relist, relistQueued } from './listings.ts'
import { type Lists, type Removal, type Removed, removedOf } from './lists.ts'
import { PROOFS, isKept } from './paths.ts'
import { openPlaces, type Places } from './places.ts'
import { KEPT_TEXT, type ReadContext, readHost } from './read.ts'
import { Store } from './store.ts'
import { checkPending } from './index-proofs.ts'
import { Publication } from './publication.ts'
import { TRUST } from './trust.ts'

export type IndexOptions = {
  secret: Uint8Array
  /** Tests can put a case up against the round limit. */
  maxRounds?: number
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
  afterCount?: CountContext['afterCount']
  /** The shapes at the commit in SHAPES, as standard.sh fetched them, unless a test gives its own. */
  shapes?: Pinned
  /** Its choices, CHOICES unless a test changes some. */
  choices?: Partial<Choices>
  /** Its place file, places.sqlite, as `npm run places` builds it (places.ts). */
  places: string
  /** How long one transaction of judging runs, TURN_MS (feedback.ts) unless a test gives its own. */
  turnMs?: number
  /** Folder ids whose links it drops, each while its folder does not count (README, Links): none unless given. */
  drops?: string[]
  /** One line every page shows on top, and GET / carries as `notice`: none unless given (main.ts's NOTICE). */
  notice?: string | null
}

export const READ_SECONDS = 30

export class Index {
  readonly publication: Publication
  private readonly maxRounds: number
  readonly store: Store
  readonly lists: Lists
  /** Folders whose links are dropped by hand, while they do not count. */
  private readonly drops: string[]
  /** removed.json's lines, in its order, and what they name. */
  readonly removals: Removal[]
  readonly removed: Removed
  readonly url: string
  /** The line every page shows on top while it is set, and GET / carries; null when unset. */
  readonly notice: string | null
  readonly readSeconds: number
  readonly now: () => number
  readonly log: (line: string) => void
  readonly pinned: Pinned
  readonly choices: Choices
  readonly places: Places
  /** The names of the places listed listings are in, for the place picker. */
  readonly listedPlaces: ListedPlaces
  private readonly turnMs: number | undefined
  private readonly fetch: typeof fetch
  private readonly afterPage: ReadContext['afterPage']
  private readonly afterCount: CountContext['afterCount']
  private readonly stopping = new AbortController()
  private passing: Promise<boolean> | null = null
  private timer: NodeJS.Timeout | undefined
  private server: Server | undefined

  constructor(o: IndexOptions) {
    // The shapes and the choices first: one that cannot be had stops the start before the file opens,
    // so the file never moves up to a layout it then cannot be used with.
    this.pinned = o.shapes ?? Pinned.load()
    this.choices = { ...CHOICES, ...o.choices }
    const cells = this.choices.cellDegrees
    if (!(cells > 0 && cells <= 360 && Math.abs(360 / cells - Math.round(360 / cells)) < 1e-9)) throw new Error(`cellDegrees is ${cells}: it must divide 360, so the grid closes round the world`)
    // The place file too, read-only: a start without it stops before the file is made.
    this.places = openPlaces(o.places)
    try {
      const dir = join(o.dataDir, 'index')
      mkdirSync(dir, { recursive: true })
      this.store = new Store(join(dir, 'index.sqlite'))
    } catch (err) {
      this.places.close()
      throw err
    }
    this.lists = o.lists
    this.removals = o.lists.removed ?? []
    this.removed = removedOf(this.removals)
    this.drops = o.drops ?? []
    this.notice = o.notice ?? null
    this.url = o.url
    this.readSeconds = o.readSeconds ?? READ_SECONDS
    this.now = o.now ?? Date.now
    this.store.now = this.now
    this.publication = new Publication(this.store, o.secret)
    this.maxRounds = o.maxRounds ?? TRUST.maxRounds
    this.fetch = o.fetch ?? guardedFetch()
    this.log = o.log ?? ((line) => console.log(line))
    this.afterPage = o.afterPage
    this.afterCount = o.afterCount
    this.turnMs = o.turnMs
    this.listedPlaces = listedPlaces({ store: this.store, pinned: this.pinned, places: this.places, most: this.choices.placeNames, people: this.choices.cityPeople, ...(o.turnMs !== undefined && { turnMs: o.turnMs }) })
    this.start()
  }

  /**
   * The hosts and the verifier list set against what the file was read and counted with, in one
   * transaction: a host no longer listed goes, with what it served, and the paths it served are
   * counted again; a host read for other paths is read again from the start, as if never read to its
   * end, every entry it holds as if served at the start, and what it served at a path no longer kept
   * goes; a verifier key whose line changed has its folders counted again; a change of hosts has
   * every folder counted again, since whether a folder names a host this index reads may change; and
   * when the shapes or the grid moved, every listing is worked out again (listings.ts), and when the
   * shapes moved, every review, report and connection is judged again (feedback.ts), the move keeping
   * the commits those not yet worked out come from. What removed.json names that is still held is
   * counted again, and its count drops it (count.ts): a folder named alone whole, an entry at its
   * path. Once dropped, nothing of it is held, so a later start touches nothing for it.
   */
  private start(): void {
    const s = this.store
    const hosts = this.lists.hosts
    s.tx(() => {
      const held = s.all('SELECT host, paths FROM hosts').map((r) => ({ host: String(r.host), paths: String(r.paths) }))
      const gone = held.filter((h) => !hosts.includes(h.host))
      for (const { host } of gone) {
        s.run('INSERT OR IGNORE INTO touched (folder) SELECT DISTINCT folder FROM entries WHERE host = ? AND path = ?', host, PROFILE_PATH)
        s.run('INSERT OR IGNORE INTO touched_at (folder, path) SELECT DISTINCT folder, path FROM entries WHERE host = ? AND path != ?', host, PROFILE_PATH)
        s.run('DELETE FROM entries WHERE host = ?', host)
        s.run('DELETE FROM hosts WHERE host = ?', host)
      }
      const added = hosts.filter((h) => !held.some((r) => r.host === h))
      for (const host of added) s.run('INSERT INTO hosts (host, cursor, paths) VALUES (?, 0, ?)', host, KEPT_TEXT)
      if (held.some((h) => hosts.includes(h.host) && h.paths !== KEPT_TEXT)) {
        s.run('UPDATE hosts SET cursor = 0, paths = ?, read = NULL, ended = NULL', KEPT_TEXT)
        // What each host served is as if served at the start: what waits, waits for the feed's end again.
        s.run('UPDATE entries SET cursor = 0')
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

      for (const folder of this.removed.folders) s.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM entries WHERE folder = ? LIMIT 1', folder)
      for (const [folder, ids] of this.removed.entries) {
        const named = JSON.stringify([...ids])
        s.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM entries WHERE folder = ? AND path = ? AND id IN (SELECT value FROM json_each(?)) LIMIT 1', folder, PROFILE_PATH, named)
        s.run('INSERT OR IGNORE INTO touched_at (folder, path) SELECT DISTINCT folder, path FROM entries WHERE folder = ? AND path != ? AND id IN (SELECT value FROM json_each(?))', folder, PROFILE_PATH, named)
      }

      // A move: every listing and every review, report and connection held is worked out again; until
      // then, some come from the commits it moves from.
      if (s.get('SELECT shapes FROM judged_with')?.shapes !== this.pinned.commit) {
        s.run('UPDATE worked_out SET dirty = 1')
        // The list of known market labels can grow. Revisit a trust proof on a label it added.
        s.run("UPDATE index_proofs SET why = 'pending' WHERE why = 'label' AND path LIKE 'proof/trust/%' AND label <> 'people'")
        s.run('DELETE FROM judged_with')
        s.run('INSERT INTO judged_with (shapes, at) SELECT ?, max(rowid) + 1 FROM feedback', this.pinned.commit)
      }
      const judging = s.get('SELECT at FROM judged_with')!.at !== null
      const shaped = s.get('SELECT shapes, cells, at, before FROM shaped_with')
      if (shaped?.shapes !== this.pinned.commit || shaped.cells !== this.choices.cellDegrees) {
        const from = new Set<string>(shaped ? [...(JSON.parse(String(shaped.before)) as string[]), String(shaped.shapes)] : [])
        from.delete(this.pinned.commit)
        const at = s.get('SELECT max(rowid) + 1 AS r FROM listings')!.r
        s.run('DELETE FROM shaped_with')
        s.run('INSERT INTO shaped_with (shapes, cells, at, before) VALUES (?, ?, ?, ?)', this.pinned.commit, this.choices.cellDegrees, at, JSON.stringify(at === null && !judging ? [] : [...from].sort()))
      }
    })
  }

  /** Every host, each from its cursor; whether one has more than a pass reads. How far each got is in its row. */
  async read(): Promise<boolean> {
    const c: ReadContext = { store: this.store, fetch: this.fetch, now: this.now, log: this.log, signal: this.stopping.signal, ...(this.afterPage && { afterPage: this.afterPage }) }
    let more = false
    for (const host of this.lists.hosts) {
      if (this.stopping.signal.aborted) break
      if (await readHost(c, host, this.choices.pages)) more = true
    }
    return more
  }

  /**
   * The listings, reviews, reports and connections a move of the shapes left to work out again, then
   * every folder and path touched, and every path with an entry that was ahead of the clock and is no
   * more (a profile entry's, its whole folder), then what waited on a folder that changed, then the
   * names of the places listed listings are in (listed-places.ts).
   */
  async count(beforeRead = false): Promise<void> {
    const s = this.store
    const now = this.now()
    const due = `FROM folders JOIN entries ON entries.folder = folders.folder
      WHERE folders.due IS NOT NULL AND folders.due <= ? AND entries.time >= folders.due + ? AND entries.time <= ?`
    s.tx(() => {
      s.run(`INSERT OR IGNORE INTO touched (folder) SELECT DISTINCT folders.folder ${due} AND entries.path = ?`, now, MAX_FUTURE_MS, now + MAX_FUTURE_MS, PROFILE_PATH)
      s.run(`INSERT OR IGNORE INTO touched_at (folder, path) SELECT DISTINCT folders.folder, entries.path ${due} AND entries.path != ?`, now, MAX_FUTURE_MS, now + MAX_FUTURE_MS, PROFILE_PATH)
    })
    const turnMs = this.turnMs !== undefined && { turnMs: this.turnMs }
    const listings = { pinned: this.pinned, cellDegrees: this.choices.cellDegrees, ...turnMs }
    const feedback = { pinned: this.pinned, linkYears: this.choices.linkYears, ...turnMs }
    const stop = this.stopping.signal
    await relist({ store: s, ...listings, stop, turn: nextTurn })
    await judgeMove({ store: s, ...feedback, stop })
    // What a stop left queued is worked out before anything is counted, as a count works out its own.
    await relistQueued({ store: s, ...listings, stop })
    await countTouched({
      store: s,
      indexKey: this.publication.key,
      hosts: this.lists.hosts,
      verifiers: this.lists.verifiers,
      removed: this.removed,
      now,
      log: this.log,
      stop,
      listings,
      feedback,
      beforeRead,
      ...(this.afterCount && { afterCount: this.afterCount }),
    })
    // Links dropped by hand, after the counts: a folder that just stopped counting loses its links in this pass.
    if (this.drops.length && !stop.aborted) s.tx(() => this.drops.forEach((folder) => dropLinksOf(s, folder)))
    await relistQueued({ store: s, ...listings, stop })
    await judgeQueued({ store: s, ...feedback, stop })
    await this.listedPlaces.update(stop)
    if (stop.aborted || s.get('SELECT 1 FROM touched UNION ALL SELECT 1 FROM touched_at LIMIT 1')) return
    const labels = this.pinned.shapes.labels
    await checkPending(s, labels, stop)
    // Never sign the empty file before attempting the very first host read.
    if (beforeRead && !this.publication.lists.size) return
    await this.publication.publish(s, {
      time: this.now(), verifiers: this.lists.verifiers, labels, maxRounds: this.maxRounds,
      days: this.choices.proofDays, renew: this.choices.signDays,
    }, stop, this.now)
  }

  /** One pass, the one running if one is: a count, a read, a count. Whether a host has more to read. */
  pass(): Promise<boolean> {
    this.passing ??= (async () => {
      try {
        await this.count(true)
        const more = await this.read()
        await this.count()
        return more
      } finally {
        this.passing = null
      }
    })()
    return this.passing
  }

  /** A pass now, and the next at once or `readSeconds` after each ends, until it closes. */
  run(): void {
    const next = () => {
      if (this.stopping.signal.aborted) return
      this.pass().then(
        (more) => more,
        (err: unknown) => {
          this.log(`a pass failed: ${(err as Error).stack ?? String(err)}`)
          return null
        },
      ).then((more) => {
        if (!this.stopping.signal.aborted) {
          const left = more === null ? Infinity : this.publication.next(this.store, this.choices.signDays) - this.now()
          // A deadline still in the past can mean a folder could not be counted. Retry at the usual pace.
          this.timer = setTimeout(next, more ? 0 : Math.min(this.readSeconds * 1000, left > 0 ? left : Infinity))
        }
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

  /** Stop: the pass running ends between two pages or two folders, then the files close. */
  async close(): Promise<void> {
    this.stopping.abort()
    clearTimeout(this.timer)
    if (this.server) {
      const server = this.server
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    await this.publication.close()
    await this.passing?.catch(() => undefined)
    this.store.close()
    this.places.close()
  }
}
