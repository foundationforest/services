// Search: listed listings, newest first, that answer every filter asked, a page at a time.
//
// Top rated walks the stored order of one market, ties newest first, and checks every
// filter from step 3. Newest first, the default, picks its walk in steps 1 and 2:
//
//   1. The driver: of the filters asked that have an index, the one with the fewest listings, each
//      counted up to DRIVER_COUNT; with none, every listed listing (both sides' lists).
//   2. Walk it newest first, by `n`, from the cursor. A filter that is a union (a market's two sides,
//      a place's grid cells, a date's weeks, several choices) merges its lists, BATCH rows a list at
//      a time.
//   3. Check every other filter on each listing visited: those with an index by it, the words by the
//      words index, short words on the listing's own words, and a place, a date or a field by the
//      shapes' `match`, the listing as the offer when it offers. A filter keeps only listings that
//      answer it, since an answer left out would match anything (the README's FAQ says why).
//   4. A profile id shows once a page, at its newest listing there, unless the search asks for one
//      folder.
//   5. Stop at a page found, after searchScan listings visited, or after searchMs: the cursor is the
//      last visited, null at the end, so a page can come back short with a cursor. The time is
//      checked inside every loop: counting the drivers (a driver not counted in time is not
//      picked), filling the walk, and each filter on a listing. A listing the time cuts short is
//      not visited, and the next page starts at it; the first listing of a page is always visited,
//      so every page moves on.
//
// What a search can ask is bounded too: a place or a date filter takes one answer, any other list
// at most LIST different ones, and `q` at most WORDS words of WORD_LENGTH characters. A `where`
// given by name is one find in the place file (places.ts), and its caption one more (api.ts), both
// before the walk, so neither counts toward searchMs; a listing's captions are made as it is shown,
// so they do. The README's Place names bounds each.
//
// Nothing about a search is kept.

import { idBytesOf } from '@foundationforest/hosts'
import type { Asked, Named } from '@foundationforest/shapes'
import type { Choices } from './choices.ts'
import { dateFilters, filter, fold, heldFields, listingAnswer, LONG, matches, type Namer, type Pinned, placeFilters, type Side, SIDES, waits, WIDE, wordsOf } from './listings.ts'
import { MAX_LENGTH, MIN_LETTERS, type Places } from './places.ts'
import type { Row, Store } from './store.ts'

/** Top has its own cursor and needs one market. */
export const ORDERS = ['newest', 'top'] as const
/** Words a search takes at most, and characters a word. */
const WORDS = 10
const WORD_LENGTH = 32
/** Different answers a field filter's list takes at most. */
const LIST = 16
/** Listings a driver is counted up to, to pick the smallest. */
const DRIVER_COUNT = 10_000
/** Rows read from one list at a time. */
const BATCH = 200
/** The types a field filter cannot take: `match` never compares them. */
const READ_NOT_MATCHED = new Set(['text', 'photo', 'link'])

/** A field filter: the field as `ask` gives it, the answers asked, any of which may match, and its index's values (null: none). */
type FieldFilter = { field: Asked; values: unknown[]; group: string[] | null }

export type Query = {
  order: 'newest' | 'top'
  below?: number
  market: string | undefined
  side: Side | undefined
  /** Words of three characters or more, for the words index; the shorter ones, folded. */
  words: string[]
  short: string[]
  /** A place, with its caption when it was found by name. */
  where: { value: unknown; group: string[] | null; caption?: string } | undefined
  when: { value: unknown; group: string[] | null } | undefined
  fields: FieldFilter[]
  folder: string | undefined
  after: number | undefined
}

type Bad = { why: string }

const json = (text: string): { value: unknown } | null => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return null
  }
}
const many = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v])
/** A list's answers, each once. */
const once = (list: unknown[]): unknown[] => [...new Map(list.map((x) => [JSON.stringify(x), x])).values()]

/** A place's or a date's index values with its catch-all, or null when the answer is too wide or long for one. */
function groupOf(values: string[][], all: string): string[] | null {
  if (values.some((v) => v.includes(all))) return null
  return [...new Set([...values.flat(), all])]
}

/** Why the words given for `where` name no place. */
export const NO_PLACE = `where: no place found for these words: a place's name, ${MIN_LETTERS} letters to ${MAX_LENGTH} characters, or a place in JSON, { "lat", "lon", "radiusKm" }`

/** The query in a search's parameters, or why it is not one; `places`, the place file, for a `where` given by name. */
export function parseQuery(pinned: Pinned, choices: Choices, params: URLSearchParams, places: Places): Query | Bad {
  const seen = new Set<string>()
  for (const key of params.keys()) {
    if (seen.has(key)) return { why: `${key}: given once at most` }
    seen.add(key)
    if (!['market', 'side', 'q', 'where', 'when', 'folder', 'order', 'after'].includes(key) && !key.startsWith('f.')) return { why: `${key}: not a parameter this search takes` }
  }
  const market = params.get('market') ?? undefined
  if (market !== undefined && !pinned.shapes.market(market)) return { why: 'market: a market GET /v1/markets lists, by its name' }
  const side = (params.get('side') ?? undefined) as Side | undefined
  if (side !== undefined && !SIDES.includes(side)) return { why: 'side: offers or requests' }
  const order = params.get('order') ?? 'newest'
  if (!(ORDERS as readonly string[]).includes(order)) return { why: `order: ${ORDERS.join(' or ')}` }
  if (order === 'top' && market === undefined) return { why: 'order: top needs a market' }
  let afterText = params.get('after')
  let below: number | undefined
  if (order === 'top' && afterText !== null) {
    const parts = /^top:([0-9]+(?:\.[0-9]+)?):([0-9]+)$/.exec(afterText)
    if (!parts || Number(parts[1]) > 11) return { why: 'after: the cursor a Top rated page gave' }
    below = Number(parts[1])
    afterText = parts[2]!
  }
  if (afterText !== null && (!/^[0-9]{1,20}$/.test(afterText) || !Number.isSafeInteger(Number(afterText)))) return { why: 'after: the cursor a page gave' }
  const folder = params.get('folder') ?? undefined
  if (folder !== undefined && !idBytesOf(folder)) return { why: 'folder: a folder id' }

  const text = params.get('q') ?? ''
  // SQLite's full-text query cannot hold a NUL.
  if (text.includes('\0')) return { why: 'q: words, with no NUL character' }
  const all = text
    .split(/\s+/u)
    .filter((w) => w !== '')
    .map((w) => w.normalize('NFC'))
  if (all.length > WORDS || all.some((w) => [...w].length > WORD_LENGTH)) return { why: `q: at most ${WORDS} words, each at most ${WORD_LENGTH} characters` }
  const words = all.filter((w) => [...fold(w)].length >= 3)
  const short = all.filter((w) => [...fold(w)].length < 3).map(fold)

  // Each answer asked is checked alone, in the package's words, so `match` only ever meets answers that fit.
  const wrong = (key: string, field: Named, answer: unknown): Bad | null => {
    const why = pinned.shapes.checkAnswer(field, answer)
    return why === null ? null : { why: `${key}: ${why}` }
  }
  type Typed = { value: unknown; group: string[] | null }
  const checked = (key: string, field: Named, read: (v: unknown) => string[] | null, catchAll: string, value: unknown): Typed | Bad => {
    const bad = wrong(key, field, value)
    if (bad) return bad
    // An answer that fits and gives the index no values drives nothing, and `match` still checks it.
    const values = read(value)
    return { value, group: values ? groupOf([values], catchAll) : null }
  }
  // One answer: a place or a date is one area or one stretch, and one keeps the lists a search walks few.
  const typed = (key: string, field: Named, read: (v: unknown) => string[] | null, catchAll: string, what: string): Typed | Bad | undefined => {
    const text = params.get(key)
    if (text === null) return undefined
    const v = json(text)
    if (v === null || Array.isArray(v.value)) return { why: `${key}: ${what}, in JSON, one` }
    return checked(key, field, read, catchAll, v.value)
  }
  const place = (v: unknown) => placeFilters(v, choices.cellDegrees)
  // where and when are checked as a place and a date, whatever a market names its own fields. A
  // where that is no JSON object or list is a place's name: the circle places.ts finds for it, as
  // the shapes write one. So `true`, `null` or `12`, which parse as JSON, are words like any other.
  const WHERE: Named = { name: 'where', type: 'place' }
  const whereText = params.get('where')
  const whereJson = whereText === null ? null : json(whereText)
  const named = whereText !== null && (whereJson === null || typeof whereJson.value !== 'object' || whereJson.value === null) ? places.where(whereText) : undefined
  if (named === null) return { why: NO_PLACE }
  const where = named
    ? { ...checked('where', WHERE, place, WIDE, { lat: String(named.lat), lon: String(named.lon), radiusKm: named.radiusKm }), caption: named.name }
    : typed('where', WHERE, place, WIDE, 'a place as the shapes write one, { "lat", "lon", "radiusKm" }')
  if (where && 'why' in where) return where as Bad
  const when = typed('when', { name: 'when', type: 'date' }, dateFilters, LONG, 'a date as the shapes write one')
  if (when && 'why' in when) return when as Bad

  const fields: FieldFilter[] = []
  for (const key of seen) {
    if (!key.startsWith('f.')) continue
    const name = key.slice(2)
    if (market === undefined) return { why: `${key}: a field filter needs a market` }
    const field = pinned
      .rolesOn(market, side)
      .flatMap((r) => pinned.fields(`${r.market}/${r.role}`) ?? [])
      .find((f) => f.name === name)
    if (!field) return { why: `${key}: not a field of ${market}${side ? `'s ${side}` : ''}` }
    if (READ_NOT_MATCHED.has(field.type)) return { why: `${key}: a ${field.type} is read, not matched` }
    if (field.type === 'place' || field.type === 'date') {
      const t = typed(key, field, field.type === 'place' ? place : dateFilters, field.type === 'place' ? WIDE : LONG, field.takes) as Typed | Bad
      if ('why' in t) return t
      fields.push({ field, values: [t.value], group: t.group })
      continue
    }
    const v = json(params.get(key)!)
    const list = v === null ? [] : once(many(v.value))
    if (v === null || !list.length || list.length > LIST) return { why: `${key}: an answer or a list of 1 to ${LIST} different answers, in JSON` }
    for (const answer of list) {
      const bad = wrong(key, field, answer)
      if (bad) return bad
    }
    // One answer of a choice is one of its values, as checkAnswer says.
    const group = field.type === 'choice' ? list.map((x) => filter.choice(market, name, x as string)) : null
    fields.push({ field, values: list, group })
  }
  return { order: order === 'top' ? order : 'newest', below, market, side, words, short, where: where as Query['where'], when: when as Typed | undefined, fields, folder, after: afterText === null ? undefined : Number(afterText) }
}

/** The listings' `n`, newest first, below a cursor: one list, or several merged. */
class Walk {
  private readonly lists: Array<{ next: (below: number) => number[]; rows: number[]; below: number; done: boolean }>
  private readonly late: () => boolean

  /** `late` is asked before each fill: when it says so, the walk stops where it is (null). */
  constructor(lists: Array<(below: number) => number[]>, start: number, late: () => boolean) {
    this.lists = lists.map((next) => ({ next, rows: [], below: start, done: false }))
    this.late = late
  }

  private head(l: Walk['lists'][number]): number | undefined | null {
    if (!l.rows.length && !l.done) {
      if (this.late()) return null
      l.rows = l.next(l.below)
      if (l.rows.length < BATCH) l.done = true
      if (l.rows.length) l.below = l.rows.at(-1)!
    }
    return l.rows[0]
  }

  /** The next `n`, undefined at the end, or null when late. */
  peek(): number | undefined | null {
    let top: number | undefined
    for (const l of this.lists) {
      const h = this.head(l)
      if (h === null) return null
      if (h !== undefined && (top === undefined || h > top)) top = h
    }
    return top
  }

  take(): number | undefined | null {
    const top = this.peek()
    if (typeof top === 'number') for (const l of this.lists) if (l.rows[0] === top) l.rows.shift()
    return top
  }
}

// One indexed walk in score and newest-first order. A score of zero is a market
// with no ratings. A cursor carries the unrounded double as its round-trip text.
function topWalk(store: Store, q: Query, late: () => boolean) {
  const generation = store.generation()
  let score = q.below ?? 11, n = q.after ?? Number.MAX_SAFE_INTEGER
  let batch: Row[] = []
  let done = false
  function peek() {
    if (!batch.length && !done) {
      if (late()) return null
      batch = store.all(`SELECT score, n FROM top WHERE generation = ? AND market = ? AND (score, n) < (?, ?)
        ORDER BY score DESC, n DESC LIMIT ?`, generation, q.market!, score, n, BATCH)
      done = batch.length < BATCH
    }
    return batch.length ? Number(batch[0]!.n) : undefined
  }
  return {
    peek,
    take() {
      const next = peek()
      if (typeof next === 'number') {
        score = Number(batch.shift()!.score)
        n = next
      }
      return next
    },
    cursor: () => `top:${score}:${n}`,
  }
}

/** The words index's query for words: each a phrase, all of them. */
const ftsOf = (words: string[]) => words.map((w) => `"${w.replaceAll('"', '""')}"`).join(' ')

export type Found = { listings: ReturnType<typeof listingAnswer>[]; cursor: string | null }

/** One page of a search, at the index's clock; `read`, the hosts this index reads; `namer`, what names its places. */
export function search(store: Store, pinned: Pinned, choices: Choices, q: Query, now: number, read: readonly string[], namer: Namer): Found {
  const started = performance.now()
  const late = () => performance.now() - started >= choices.searchMs
  const today = new Date(now).toISOString().slice(0, 10)
  let visited = 0
  // Until a listing is visited, the time cuts nothing short but the drivers' counts.
  const lateAfterOne = () => visited > 0 && late()

  // The filters with an index, each a union of filter values.
  const base = q.market !== undefined ? (q.side ? [filter.side(q.market, q.side)] : SIDES.map((s) => filter.side(q.market!, s))) : (q.side ? [q.side] : SIDES).map(filter.anySide)
  const groups: string[][] = [base]
  if (q.folder !== undefined) groups.push([filter.folder(q.folder)])
  if (q.where?.group) groups.push(q.where.group)
  if (q.when?.group) groups.push(q.when.group)
  for (const f of q.fields) if (f.group) groups.push(f.group)
  const fts = q.words.length ? ftsOf(q.words) : null

  // 1. The driver: the smallest counted, each up to DRIVER_COUNT; when the time runs out, the smallest so far.
  const sizeOf = (group: string[]): number | null => {
    let n = 0
    for (const value of group) {
      if (late()) return null
      n += Number(store.get('SELECT count(*) AS n FROM (SELECT 1 FROM filters WHERE filter = ? LIMIT ?)', value, DRIVER_COUNT - n)!.n)
      if (n >= DRIVER_COUNT) break
    }
    return n
  }
  let driver: string[] | 'words' | 'top' = q.order === 'top' ? 'top' : base
  let smallest = Infinity
  for (const group of q.order === 'top' ? [] : groups) {
    const n = sizeOf(group)
    if (n === null) break
    if (n < smallest) [driver, smallest] = [group, n]
  }
  if (q.order !== 'top' && fts !== null && !late() && Number(store.get('SELECT count(*) AS n FROM (SELECT 1 FROM words WHERE words MATCH ? LIMIT ?)', fts, DRIVER_COUNT)!.n) < smallest) driver = 'words'

  // 2. Walk it, newest first, from the cursor.
  const start = q.after ?? Number.MAX_SAFE_INTEGER
  const walk = driver === 'top' ? topWalk(store, q, lateAfterOne) : new Walk(
    driver === 'words'
      ? [(below) => store.all('SELECT rowid AS n FROM words WHERE words MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?', fts!, BigInt(below), BATCH).map((r) => Number(r.n))]
      : driver.map((value) => (below: number) => store.all('SELECT n FROM filters WHERE filter = ? AND n < ? ORDER BY n DESC LIMIT ?', value, below, BATCH).map((r) => Number(r.n))),
    start,
    lateAfterOne,
  )
  const others = groups.filter((g) => g !== driver).map((g) => JSON.stringify(g))

  // 3. Every other filter, on each listing visited; 'late' when the time cuts it short.
  type Hit = { row: Row; fields: NonNullable<ReturnType<typeof heldFields>> }
  const answers = (n: number): Hit | null | 'late' => {
    for (const g of others) {
      if (lateAfterOne()) return 'late'
      if (!store.get('SELECT 1 FROM filters WHERE n = ? AND filter IN (SELECT value FROM json_each(?)) LIMIT 1', n, g)) return null
    }
    if (lateAfterOne()) return 'late'
    // A number is bound as a real, and FTS5 reads its rowid by an integer only: `rowid = ?` would be
    // left out, and every listing would pass when any has the words; `rowid < ?` would not seek.
    if (fts !== null && driver !== 'words' && !store.get('SELECT 1 FROM words WHERE words MATCH ? AND rowid = ?', fts, BigInt(n))) return null
    const row = store.get('SELECT * FROM listings WHERE n = ? AND listed = 1', n)
    // One whose folder changed or went since is not listed till it is worked out again (listings.ts).
    if (!row || waits(store, row.folder, row.id)) return null
    const fields = heldFields(store, String(row.folder), String(row.id), String(row.entry))
    const body = fields?.body
    if (!body) return null
    const asked = pinned.fields(`${row.market}/${row.role}`) ?? []
    const side = row.side as string | null
    if (q.short.length) {
      const text = fold(wordsOf(asked, body))
      if (!q.short.every((w) => text.includes(w))) return null
    }
    // Each comparison `match` makes, one at a time, with the time checked before each.
    const checks: Array<{ field: Asked; value: unknown }[]> = []
    if (q.where) checks.push(asked.filter((f) => f.type === 'place').map((field) => ({ field, value: q.where!.value })))
    if (q.when) checks.push(asked.filter((f) => f.type === 'date').map((field) => ({ field, value: q.when!.value })))
    for (const f of q.fields) checks.push(asked.filter((a) => a.name === f.field.name).flatMap((field) => f.values.map((value) => ({ field, value }))))
    // Each check passes when any of its fields answers it, with any of its answers.
    for (const check of checks) {
      let passes = false
      for (const { field, value } of check) {
        if (lateAfterOne()) return 'late'
        if (Object.hasOwn(body, field.name) && matches(pinned, field, side, body[field.name], value, today)) {
          passes = true
          break
        }
      }
      if (!passes) return null
    }
    return { row, fields }
  }

  // 4 and 5: a profile id once a page; stop at a page, the scan or the time.
  const found: Found['listings'] = []
  const shown = new Set<string>()
  let last: string | undefined
  let end = false
  for (;;) {
    if (found.length === choices.searchPage || visited === choices.searchScan || lateAfterOne()) break
    const n = walk.take()
    if (n === null) break
    if (n === undefined) {
      end = true
      break
    }
    const hit = answers(n)
    if (hit === 'late') break
    visited++
    last = 'cursor' in walk ? walk.cursor() : String(n)
    if (hit && q.folder !== undefined) found.push(listingAnswer(store, hit.row, hit.fields, read, namer))
    else if (hit) {
      const id = String(store.get('SELECT profile_id FROM folders WHERE folder = ?', hit.row.folder)?.profile_id)
      if (!shown.has(id)) {
        shown.add(id)
        found.push(listingAnswer(store, hit.row, hit.fields, read, namer))
      }
    }
  }
  // A listing the time cut short is the next page's first: the cursor stays before it.
  const cursor = end || last === undefined || walk.peek() === undefined ? null : last
  return { listings: found, cursor }
}
