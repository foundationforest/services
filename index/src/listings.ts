// Listings: what the shapes say of each listing a folder holds, at the commit in SHAPES. Everything
// about a market comes from @foundationforest/shapes (its directory, `ask`, `checkEntry`,
// `checkAnswer`, `match`); this file names no market, and only one of the shapes' own fields, contact,
// which it leaves out of the words.
//
// A listing is listed when, in this order (else `why` is the first that does not hold):
//
//   folder  its folder counts (count.ts)
//   locked  it is not locked
//   fits    checkEntry says it fits as a listing of the folder's label; else `says` holds its words.
//           A People folder, or a label the pinned shapes do not hold, fails here, in its words
//   time    one of the 1,024 places at its time, to the ms, is free (below)
//
// A listing's row keeps what search needs (`n`, its market and side) and why it is not listed; its
// body stays in `entries`, read again when it is shown. Only listed listings have words, filter
// values and a place, so listings no one can find cost search nothing.
//
// `n`, a listed listing's place in newest-first order: its entry's time × 1,024, plus the highest of
// the 1,024 places at that ms that is free, found by one query that reads at most those 1,024; the
// words index's rowid too, so the words, the filters and the listings walk in one order. Newest is
// the writer's own time. A time is never below 0, so neither is a place; past 1,024 listed at one ms,
// the next is not listed (`time`) till it is worked out again.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Fields, readEntry } from '@foundationforest/hosts'
import { type Asked, type Named, type Shapes, loadShapes } from '@foundationforest/shapes'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { endMove, paced } from './feedback.ts'
import { LISTINGS } from './paths.ts'
import type { Places } from './places.ts'
import { by } from './publication.ts'
import type { Row, Store } from './store.ts'

export const SIDES = ['offers', 'requests'] as const
export type Side = (typeof SIDES)[number]

/** Why a listing is not listed, in the order checked. */
export const LISTING_WHYS = ['folder', 'locked', 'fits', 'time'] as const
export type ListingWhy = (typeof LISTING_WHYS)[number]

/**
 * The one shared field left out of the words: how to reach the writer outside Forest. Searchable,
 * it would find every profile with one phone or email, across markets, in one query; it stays in the
 * listing's answer, as the host serves it.
 */
const CONTACT = 'contact'

/** The checkout the package sits in, `shapes/` beside the services, as standard.sh fetched it: format/dist/ is in it. */
export const CHECKOUT = join(dirname(fileURLToPath(import.meta.resolve('@foundationforest/shapes'))), '..', '..')

/** A role of a market the shapes hold, as a label names it. */
export type RoleAt = { market: string; role: string; side: Side }

/** The shapes this index reads listings with: loaded once, with the commit their checkout is at. */
export class Pinned {
  readonly shapes: Shapes
  readonly commit: string
  private readonly roles = new Map<string, RoleAt>()
  private readonly asked = new Map<string, Asked[]>()

  constructor(shapes: Shapes, commit: string) {
    this.shapes = shapes
    this.commit = commit
    for (const m of shapes.directory.markets) for (const r of m.roles) this.roles.set(`${m.name}/${r.role}`, { market: m.name, role: r.role, side: r.listings })
  }

  /** The shapes in the checkout the package sits in, at the commit it is at. */
  static load(): Pinned {
    return new Pinned(loadShapes(CHECKOUT), commitOf(CHECKOUT))
  }

  /** The market, role and side a label names, or null when it names no role the shapes hold. */
  roleOf(label: string | null): RoleAt | null {
    return label === null ? null : (this.roles.get(label) ?? null)
  }

  /** The fields a listing by this label answers, as `ask` gives them, or null for no role. */
  fields(label: string | null): Asked[] | null {
    if (!this.roleOf(label)) return null
    let fields = this.asked.get(label!)
    if (!fields) this.asked.set(label!, (fields = this.shapes.ask(label!)))
    return fields
  }

  /** The roles of a market, or of every market, on a side or on both. */
  rolesOn(market: string | undefined, side: Side | undefined): RoleAt[] {
    return [...this.roles.values()].filter((r) => (market === undefined || r.market === market) && (side === undefined || r.side === side))
  }
}

/** The commit a checkout is at: standard.sh leaves it detached, so HEAD holds it. */
function commitOf(checkout: string): string {
  const head = readFileSync(join(checkout, '.git', 'HEAD'), 'utf8').trim()
  const ref = /^ref: (.+)$/.exec(head)
  const commit = ref ? readFileSync(join(checkout, '.git', ref[1]!), 'utf8').trim() : head
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`the shapes checkout at ${checkout} is at no commit this index can read: run ./standard.sh`)
  return commit
}

/** What a folder's count says, which a listing turns on. */
export type FolderState = { counts: boolean; label: string | null }

/** A listing as the shapes read it: listed or why not, and when listed its words and filter values. */
export type Derived = {
  role: RoleAt | null
  why: ListingWhy | null
  says: string | null
  words?: string
  filters?: string[]
}

/** A listing entry's fields as `pinned` reads them, for a folder in `state`. */
export function derive(pinned: Pinned, folder: string, fields: Fields, state: FolderState, cellDegrees: number): Derived {
  const role = pinned.roleOf(state.label)
  if (!state.counts) return { role, why: 'folder', says: null }
  if (fields.locked !== undefined) return { role, why: 'locked', says: null }
  const says = pinned.shapes.checkEntry(state.label ?? '', 'listing', fields.body, fields.files)
  if (says !== null || !role) return { role, why: 'fits', says }
  const asked = pinned.fields(state.label)!
  return { role, why: null, says: null, words: wordsOf(asked, fields.body!), filters: filtersOf(role, folder, asked, fields.body!, cellDegrees) }
}

const answersOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v])

/**
 * A listing's words: its text answers as written and its choices as the shapes read them (the
 * labels `ask` gives), one a line; never its contact.
 */
export function wordsOf(asked: Asked[], body: { [key: string]: unknown }): string {
  const lines: string[] = []
  for (const f of asked) {
    if (f.name === CONTACT || !Object.hasOwn(body, f.name)) continue
    for (const a of answersOf(body[f.name])) {
      if (f.type === 'text' && typeof a === 'string') lines.push(a)
      if (f.type === 'choice' && typeof a === 'string') lines.push(f.choices?.find((c) => c.value === a)?.label ?? a)
    }
  }
  // Composed, as a query's words are, so a letter written in two ways is found either way.
  return lines.join('\n').normalize('NFC')
}

/**
 * The accents FTS5 drops wherever they stand, after a letter of any script (its
 * sqlite3Fts5UnicodeIsdiacritic): 25 of the common ones written apart from their letter, the stress
 * in `па́рк` among them. A test holds this list to what SQLite does.
 */
export const DROPPED = /[\u0300-\u0304\u0306-\u030c\u030f\u0311\u031b\u0323-\u0328\u032d\u032e\u0330\u0331]/g

/**
 * Text as the words index compares it: case aside in every script with case, and accents aside on
 * Latin letters, as FTS5's `trigram remove_diacritics 1` does; then composed again (NFC), so a
 * Hangul syllable, a voiced kana or a letter with its mark counts as the one character the index
 * sees; then without the accents it drops in any script (DROPPED), which it does not count either:
 * `па́` is two characters to it, and a word it sees as shorter than three would be left out of its
 * search and found in every listing. Used to tell a word under three characters, which the index
 * cannot find, and to look for one.
 * JavaScript lowercases a final capital sigma to ς, which SQLite folds to σ, as it folds Σ: so ς is σ
 * here too.
 */
export const fold = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll('ς', 'σ')
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{Mn}+/gu, '$1')
    .normalize('NFC')
    .replace(DROPPED, '')

/** A filter value: what `filters` lists a listed listing under, and what search walks. */
export const filter = {
  side: (market: string, side: string) => `m ${market} ${side}`,
  /** A side in every market: with both, every listed listing. */
  anySide: (side: string) => `s ${side}`,
  folder: (folder: string) => `f ${folder}`,
  choice: (market: string, field: string, value: string) => `c ${market} ${field} ${value}`,
  cell: (cell: string) => `p ${cell}`,
  week: (week: string) => `d ${week}`,
}
/** The place filter of a circle too large for a few cells, and the date filter of a span too long for a few weeks. */
export const WIDE = filter.cell('wide')
export const LONG = filter.week('long')

/** Each filter value a listed listing answers to. */
function filtersOf(role: RoleAt, folder: string, asked: Asked[], body: { [key: string]: unknown }, cellDegrees: number): string[] {
  const out = new Set([filter.side(role.market, role.side), filter.anySide(role.side), filter.folder(folder)])
  for (const f of asked) {
    if (!Object.hasOwn(body, f.name)) continue
    for (const a of answersOf(body[f.name])) {
      if (f.type === 'choice' && typeof a === 'string') out.add(filter.choice(role.market, f.name, a))
      if (f.type === 'place') for (const c of placeFilters(a, cellDegrees) ?? []) out.add(c)
      if (f.type === 'date') for (const w of dateFilters(a) ?? []) out.add(w)
    }
  }
  return [...out]
}

// The place and date indexes are coarse: each answer is listed under a few grid cells or weeks that
// hold it whole, and whether two answers meet is always the shapes' `match`. So a listing and a query
// that meet share a cell or a week, or one of them is wide or long.

/** Kilometres in a degree of latitude, a little under the sphere `match` uses (6371.0088 km), so a box holds its circle. */
const KM_PER_DEGREE = 111.1
/** Cells a circle is listed under at most: a larger one is wide. */
const CELLS_AT_MOST = 16

/**
 * The cells of the box around a place's circle, each `<row>:<column>` of `degrees`, or WIDE alone
 * when more than CELLS_AT_MOST, near a pole, or past half the world; null for what is no place.
 */
export function placeFilters(v: unknown, degrees: number): string[] | null {
  if (typeof v !== 'object' || v === null) return null
  const { lat: latText, lon: lonText, radiusKm } = v as { [key: string]: unknown }
  const [lat, lon] = [Number(latText), Number(lonText)]
  if (typeof latText !== 'string' || typeof lonText !== 'string' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  if (!Number.isSafeInteger(radiusKm) || (radiusKm as number) < 0) return null
  const dLat = (radiusKm as number) / KM_PER_DEGREE
  const [south, north] = [Math.max(-90, lat - dLat), Math.min(90, lat + dLat)]
  // Longitude narrows toward the poles: the box is as wide as the circle at its edge nearer a pole.
  const cos = Math.cos((Math.max(Math.abs(south), Math.abs(north)) * Math.PI) / 180)
  const dLon = cos > 1e-9 ? dLat / cos : Infinity
  if (dLon >= 180) return [WIDE]
  const [first, last] = [Math.floor(south / degrees), Math.floor(north / degrees)]
  const [west, east] = [Math.floor((lon - dLon + 180) / degrees), Math.floor((lon + dLon + 180) / degrees)]
  if ((last - first + 1) * (east - west + 1) > CELLS_AT_MOST) return [WIDE]
  const columns = Math.round(360 / degrees)
  const cells: string[] = []
  for (let row = first; row <= last; row++) for (let col = west; col <= east; col++) cells.push(filter.cell(`${row}:${((col % columns) + columns) % columns}`))
  return cells
}

/** A day as YYYY-MM-DD, as days since 1970, or NaN for text that is no day that exists. */
function dayOf(text: unknown): number {
  const parts = typeof text === 'string' ? /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text) : null
  if (!parts) return NaN
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() / 86_400_000 : NaN
}
/** Weeks a date answer is listed under at most: a longer one is long. */
const WEEKS_AT_MOST = 8
/** Days added each side: zones and hours past midnight move a day, and `match` looks two each side. */
const DAYS_AROUND = 2

/**
 * The weeks a date answer's days fall in, two days each side, or LONG alone for more than
 * WEEKS_AT_MOST weeks or no end; null when its days cannot be read (`on`, or `from` and `to`, or
 * `every` with either if wanted, each a day that exists, from no later than to).
 */
export function dateFilters(v: unknown): string[] | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const d = v as { [key: string]: unknown }
  const every = Object.hasOwn(d, 'every')
  const [from, to] = Object.hasOwn(d, 'on') ? [dayOf(d.on), dayOf(d.on)] : [Object.hasOwn(d, 'from') ? dayOf(d.from) : every ? -Infinity : NaN, Object.hasOwn(d, 'to') ? dayOf(d.to) : every ? Infinity : NaN]
  if (Number.isNaN(from) || Number.isNaN(to) || from > to) return null
  const [first, last] = [Math.floor((from - DAYS_AROUND) / 7), Math.floor((to + DAYS_AROUND) / 7)]
  if (!(last - first < WEEKS_AT_MOST)) return [LONG]
  const weeks: string[] = []
  for (let week = first; week <= last; week++) weeks.push(filter.week(String(week)))
  return weeks
}

/** The fields of a listing's current entry, as held. */
export function heldFields(store: Store, folder: string, id: string, entry: string): Fields | null {
  const row = store.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', folder, LISTINGS + id, entry)
  return row ? readEntry(row.bytes as Uint8Array).fields : null
}

/** Places at one ms of a writer's time. */
export const PLACES = 1024

/**
 * A listed listing's place in newest-first order, for an entry of this time: the highest of the
 * PLACES at that ms that is free, or null when every one is taken. One query, reading at most those
 * PLACES rows: the top one if free, else the highest one just below a taken one.
 */
function placeFor(store: Store, time: number): number | null {
  const base = time * PLACES
  const top = base + PLACES - 1
  const n = store.get(
    `SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM listings WHERE n = ?2) THEN ?2
       ELSE (SELECT max(a.n) - 1 FROM listings a WHERE a.n > ?1 AND a.n <= ?2 AND NOT EXISTS (SELECT 1 FROM listings b WHERE b.n = a.n - 1)) END AS n`,
    base,
    top,
  )!.n
  return n === null ? null : Number(n)
}

/** A listed listing's words, filter values and count go; its row stays for the caller. */
function unindex(store: Store, row: Row): void {
  if (row.listed !== 1) return
  store.run('UPDATE folders SET listed = listed - 1 WHERE folder = ?', row.folder)
  store.run('DELETE FROM top WHERE generation = (SELECT generation FROM worked_out) AND n = ?', row.n)
  store.run('DELETE FROM filters WHERE n = ?', row.n)
  store.run('DELETE FROM words WHERE rowid = ?', row.n)
  store.run('UPDATE tally SET listed = listed - 1 WHERE market = ? AND side = ?', row.market, row.side)
  store.run('DELETE FROM tally WHERE market = ? AND side = ? AND listed = 0', row.market, row.side)
}

/** `turnMs`: feedback.ts's TURN_MS unless a test gives its own. */
export type ListingContext = { store: Store; pinned: Pinned; cellDegrees: number; turnMs?: number }

/**
 * A folder's listing at `id` set to its current entry: none (no entry, or a delete) takes its row
 * away; one already held for the same entry stays as it is unless `again` (the folder or the shapes
 * changed). Run inside the caller's transaction.
 */
export function putListing(c: ListingContext, folder: string, id: string, current: { id: string; fields: Fields } | null, state: FolderState, again = false): void {
  const { store } = c
  const held = store.get('SELECT * FROM listings WHERE folder = ? AND id = ?', folder, id)
  if (held && current && held.entry === current.id && !again) return
  if (held) {
    unindex(store, held)
    store.run('DELETE FROM listings WHERE folder = ? AND id = ?', folder, id)
  }
  if (!current) return
  const d = derive(c.pinned, folder, current.fields, state, c.cellDegrees)
  // A place only for a listed listing: the one it had for the same entry, else a free one.
  let n: number | null = null
  if (d.why === null) {
    n = held && held.entry === current.id && held.n !== null ? Number(held.n) : placeFor(store, current.fields.time)
    if (n === null) d.why = 'time'
  }
  store.run(
    'INSERT INTO listings (n, folder, id, entry, time, market, role, side, listed, why, says) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    n,
    folder,
    id,
    current.id,
    current.fields.time,
    d.role?.market ?? null,
    d.role?.role ?? null,
    d.role?.side ?? null,
    d.why === null ? 1 : 0,
    d.why,
    d.says,
  )
  if (d.why !== null) return
  // A listing alone changes neither its writer's rating nor the market's average.
  store.run('UPDATE folders SET listed = listed + 1 WHERE folder = ?', folder)
  store.run(`INSERT INTO top SELECT w.generation, ?, coalesce(r.score, 0), ? FROM worked_out w
    JOIN folders f ON f.folder = ? LEFT JOIN ratings r ON r.generation = w.generation AND r.profile_id = f.profile_id`, d.role!.market, n, folder)
  for (const f of d.filters!) store.run('INSERT INTO filters (filter, n) VALUES (?, ?)', f, n)
  store.run('INSERT INTO words (rowid, text) VALUES (?, ?)', n, d.words!)
  store.run('INSERT INTO tally (market, side, listed) VALUES (?, ?, 1) ON CONFLICT (market, side) DO UPDATE SET listed = listed + 1', d.role!.market, d.role!.side)
}

/** A listing of a folder to put, with its current entry (null: none). */
export type ListingToPut = { id: string; current: { id: string; fields: Fields } | null }

/**
 * A folder's listings at the paths its count worked out, put after the count's transaction, paced
 * (feedback.ts's `paced`): each path's `touched_at` row goes in the transaction that puts it, so a
 * stop leaves the rest to count again. One queued to work out again is worked out here, whatever
 * `again` says: after a stop the count that takes it up no longer sees what its folder changed. Its
 * `relist` row goes with it. Whether it got through them all.
 */
export function putListingsPaced(c: ListingContext & { stop?: AbortSignal }, folder: string, items: ListingToPut[], state: FolderState, again: boolean): Promise<boolean> {
  return paced(c, items, (i) => {
    putListing(c, folder, i.id, i.current, state, again || waits(c.store, folder, i.id))
    c.store.run('DELETE FROM touched_at WHERE folder = ? AND path = ?', folder, LISTINGS + i.id)
    c.store.run('DELETE FROM relist WHERE folder = ? AND id = ?', folder, i.id)
  })
}

/**
 * Every listing of a folder queued to work out again (`relistQueued`): its folder changed what it
 * counts as, or went, not the entry. One write, however many it holds; till each is worked out it is
 * shown as not listed (`waits`). The queue is emptied before any other folder is counted (count.ts),
 * so a place one of them gives up in newest-first order is free for the next listing put.
 */
export function relistFolder(store: Store, folder: string): void {
  store.run('INSERT OR IGNORE INTO relist (folder, id) SELECT folder, id FROM listings WHERE folder = ?', folder)
}

/** Whether a listing is queued to work out again: its row is from before its folder changed. */
export const waits = (store: Store, folder: unknown, id: unknown): boolean => store.get('SELECT 1 FROM relist WHERE folder = ? AND id = ?', folder as string, id as string) !== undefined

/**
 * What is queued, worked out again from its current entry, held, for its folder as it is now: `page`
 * read at a time, put paced (`paced`). An entry no longer held takes its row away, as when its folder
 * went. Each row leaves the queue in the transaction that works it out, so a stop goes on from there.
 */
export async function relistQueued(c: ListingContext & { stop?: AbortSignal; page?: number }): Promise<void> {
  const { store } = c
  for (;;) {
    const queued = store.all('SELECT folder, id FROM relist LIMIT ?', c.page ?? 200)
    if (!queued.length) return
    const done = await paced(c, queued, (q) => {
      const [folder, id] = [String(q.folder), String(q.id)]
      store.run('DELETE FROM relist WHERE folder = ? AND id = ?', folder, id)
      const row = store.get('SELECT entry FROM listings WHERE folder = ? AND id = ?', folder, id)
      if (!row) return
      const fields = heldFields(store, folder, id, String(row.entry))
      putListing(c, folder, id, fields && { id: String(row.entry), fields }, stateOf(store, folder), true)
    })
    if (!done) return
    await nextTurn()
  }
}

/** A folder's state, as its row holds it: a folder with no row counts for nothing. */
export function stateOf(store: Store, folder: string): FolderState {
  const f = store.get('SELECT counts, label FROM folders WHERE folder = ?', folder)
  return { counts: f?.counts === 1, label: (f?.label as string | null | undefined) ?? null }
}

/**
 * After the shapes or the grid move, every listing worked out again from its entry, held: no
 * signature depends on them, so nothing is viewed again. Listed or not, the last written here
 * first, by the row's own number: one written while the move goes on is worked out with the new
 * shapes already, under a higher number. `page` at a time, each in one transaction with how far it
 * got (`shaped_with.at`), with a turn for requests between; a stop between two pages goes on from
 * there at the next count.
 */
export async function relist(c: ListingContext & { stop?: AbortSignal; page?: number; turn: () => Promise<unknown> }): Promise<void> {
  const { store } = c
  for (;;) {
    if (c.stop?.aborted) return
    const at = store.get('SELECT at FROM shaped_with')?.at
    if (at === null || at === undefined) return
    const rows = store.all('SELECT rowid AS r, folder, id, entry FROM listings WHERE rowid < ? ORDER BY rowid DESC LIMIT ?', at, c.page ?? 200)
    store.tx(() => {
      for (const row of rows) {
        const folder = String(row.folder)
        const fields = heldFields(store, folder, String(row.id), String(row.entry))
        putListing(c, folder, String(row.id), fields && { id: String(row.entry), fields }, stateOf(store, folder), true)
      }
      if (rows.length) store.run('UPDATE shaped_with SET at = ?', Number(rows.at(-1)!.r))
      else {
        store.run('UPDATE shaped_with SET at = NULL')
        endMove(store)
      }
    })
    await c.turn()
  }
}

/**
 * The shapes commit every listing, review, report and connection is worked out with; while a move is
 * worked out, none, and the move: the commit it goes to and those it comes from.
 */
export function shapesOf(store: Store): { shapes: string | null; shapesMove: { to: string; from: string[] } | null } {
  const row = store.get('SELECT shapes, at, before FROM shaped_with')
  if (!row) return { shapes: null, shapesMove: null }
  const judging = store.get('SELECT 1 FROM judged_with WHERE at IS NOT NULL') !== undefined
  if (row.at === null && !judging) return { shapes: String(row.shapes), shapesMove: null }
  return { shapes: null, shapesMove: { to: String(row.shapes), from: JSON.parse(String(row.before)) as string[] } }
}

/**
 * What names the places of one answer's listings: the shapes, the place file, and each circle's
 * caption once found, so a circle asked twice in one answer is looked up once.
 */
export type Namer = { pinned: Pinned; places: Places; named: Map<string, string | null> }

export const namer = (pinned: Pinned, places: Places): Namer => ({ pinned, places, named: new Map() })

/** A circle's caption (places.ts), or null for one no town is near, or for what is no place. */
export function captionOf(n: Namer, answer: unknown): string | null {
  if (typeof answer !== 'object' || answer === null) return null
  const { lat, lon, radiusKm } = answer as { [key: string]: unknown }
  if (typeof lat !== 'string' || typeof lon !== 'string' || typeof radiusKm !== 'number') return null
  const circle = { lat: Number(lat), lon: Number(lon), radiusKm }
  const key = `${circle.lat} ${circle.lon} ${radiusKm}`
  if (!n.named.has(key)) n.named.set(key, n.places.caption(circle))
  return n.named.get(key)!
}

/**
 * The captions of a listing's places: by place field, one for an answer and a list for several, as
 * its body holds them. Only for a body that fits the shapes as a listing of its label, so each is
 * a place, and a field holds as many as `several` allows; else none.
 */
export function captionsOf(n: Namer, label: string | null, fields: Fields | null): { [field: string]: string | null | Array<string | null> } {
  const body = fields?.body
  const asked = n.pinned.fields(label)
  if (!body || !asked || n.pinned.shapes.checkEntry(label!, 'listing', body, fields.files) !== null) return {}
  const captions: { [field: string]: string | null | Array<string | null> } = {}
  for (const f of asked) {
    if (f.type !== 'place' || !Object.hasOwn(body, f.name)) continue
    const v = body[f.name]
    captions[f.name] = Array.isArray(v) ? v.map((a) => captionOf(n, a)) : captionOf(n, v)
  }
  return captions
}

/**
 * A listing as every route shows it: its row, its folder's, its entry as held, and its places'
 * captions; `read`, the hosts this index reads.
 */
export function listingAnswer(store: Store, row: Row, fields: Fields | null, read: readonly string[], n: Namer) {
  const f = store.get('SELECT counts, label, profile_id, hosts FROM folders WHERE folder = ?', row.folder)
  // Only hosts this index reads: a profile entry can name any origin.
  const hosts = f ? (JSON.parse(String(f.hosts)) as string[]).filter((h) => read.includes(h)) : []
  const open = fields !== null && fields.locked === undefined
  // A row from before its folder changed or went, not worked out again yet: not listed, and no market, role or side of its old label.
  const stale = waits(store, row.folder, row.id)
  return {
    folder: row.folder,
    id: row.id,
    entry: row.entry,
    time: Number(row.time),
    label: f?.label ?? null,
    market: stale ? null : (row.market ?? null),
    role: stale ? null : (row.role ?? null),
    side: stale ? null : (row.side ?? null),
    profileId: f?.counts === 1 ? f.profile_id : null,
    by: by(store, f?.counts === 1 ? String(f.profile_id) : null),
    listed: row.listed === 1 && !stale,
    why: stale ? 'folder' : (row.why ?? null),
    says: stale ? null : (row.says ?? null),
    body: open ? (fields.body ?? null) : null,
    captions: open ? captionsOf(n, (f?.label as string | null | undefined) ?? null, fields) : {},
    // Where each file is fetched: from each host its folder names that this index reads, by its hash, as hosts writes it.
    files: open ? (fields.files ?? []).map((file) => ({ ...file, urls: hosts.map((h) => `${h}/v1/files/${file.sha256}`) })) : [],
  }
}

/**
 * Matches an answer of a listing against a query's, the offer first as `match` takes them. `match`
 * throws only on a program's mistake, never on an answer, so a throw here is ours and is not caught.
 */
export function matches(pinned: Pinned, field: Named, side: string | null, listing: unknown, query: unknown, today: string): boolean {
  return side === 'requests' ? pinned.shapes.match(field, query, listing, { today }) : pinned.shapes.match(field, listing, query, { today })
}

