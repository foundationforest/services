// Search: listed listings, newest first, that answer every filter asked, a page at a time.
//
// One way for every search:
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
//      last visited, null at the end, so a page can come back short with a cursor.
//
// Nothing about a search is kept.

import { idBytesOf } from '@foundationforest/hosts'
import { type Asked, valuesOf } from '@foundationforest/shapes'
import type { Choices } from './choices.ts'
import { LONG, type Pinned, SIDES, type Side, WIDE, dateFilters, filter, fold, heldFields, listingAnswer, matches, placeFilters, wordsOf } from './listings.ts'
import type { Row, Store } from './store.ts'

/** The orders a search takes; a later step adds one, with a cursor of its own, and renames nothing. */
export const ORDERS = ['newest'] as const
/** Words a search takes at most, and characters a word. */
const WORDS = 10
const WORD_LENGTH = 100
/** Listings a driver is counted up to, to pick the smallest. */
const DRIVER_COUNT = 10_000
/** Rows read from one list at a time. */
const BATCH = 200
/** The types a field filter cannot take: `match` never compares them. */
const READ_NOT_MATCHED = new Set(['text', 'photo', 'link'])

/** A field filter: the field as `ask` gives it, the answer asked, and its index's values (null: none). */
type FieldFilter = { field: Asked; value: unknown; group: string[] | null }

export type Query = {
  market: string | undefined
  side: Side | undefined
  /** Words of three characters or more, for the words index; the shorter ones, folded. */
  words: string[]
  short: string[]
  where: { value: unknown; group: string[] | null } | undefined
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

/** A place's or a date's index values with its catch-all, or null when the answer is too wide or long for one. */
function groupOf(values: string[][], all: string): string[] | null {
  if (values.some((v) => v.includes(all))) return null
  return [...new Set([...values.flat(), all])]
}

/** The query in a search's parameters, or why it is not one. */
export function parseQuery(pinned: Pinned, choices: Choices, params: URLSearchParams): Query | Bad {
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
  const afterText = params.get('after')
  if (afterText !== null && (!/^[0-9]{1,20}$/.test(afterText) || !Number.isSafeInteger(Number(afterText)))) return { why: 'after: the cursor a page gave' }
  const folder = params.get('folder') ?? undefined
  if (folder !== undefined && !idBytesOf(folder)) return { why: 'folder: a folder id' }

  const all = (params.get('q') ?? '').split(/\s+/u).filter((w) => w !== '')
  if (all.length > WORDS || all.some((w) => [...w].length > WORD_LENGTH)) return { why: `q: at most ${WORDS} words, each at most ${WORD_LENGTH} characters` }
  const words = all.filter((w) => [...fold(w)].length >= 3)
  const short = all.filter((w) => [...fold(w)].length < 3).map(fold)

  type Typed = { value: unknown; group: string[] | null }
  const typed = (name: string, read: (v: unknown) => string[] | null, catchAll: string, what: string): Typed | Bad | undefined => {
    const text = params.get(name)
    if (text === null) return undefined
    const v = json(text)
    const values = v === null ? null : many(v.value).map(read)
    if (!values || !values.length || values.some((x) => x === null)) return { why: `${name}: ${what}, in JSON` }
    return { value: v!.value, group: groupOf(values as string[][], catchAll) }
  }
  const place = (v: unknown) => placeFilters(v, choices.cellDegrees)
  const where = typed('where', place, WIDE, 'a place as the shapes write one, { "lat", "lon", "radiusKm" }')
  if (where && 'why' in where) return where as Bad
  const when = typed('when', dateFilters, LONG, 'a date as the shapes write one, its days readable')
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
    const v = json(params.get(key)!)
    if (v === null) return { why: `${key}: an answer or a list of answers, in JSON` }
    let group: string[] | null = null
    if (field.type === 'choice') {
      const values = valuesOf(field, pinned.shapes.lists)
      if (!many(v.value).every((x) => typeof x === 'string' && values.includes(x))) return { why: `${key}: ${field.takes}` }
      group = many(v.value).map((x) => filter.choice(market, name, x as string))
    }
    if (field.type === 'place' || field.type === 'date') {
      const read = field.type === 'place' ? place : dateFilters
      const values = many(v.value).map(read)
      if (values.some((x) => x === null)) return { why: `${key}: ${field.takes}` }
      group = groupOf(values as string[][], field.type === 'place' ? WIDE : LONG)
    }
    fields.push({ field, value: v.value, group })
  }
  return { market, side, words, short, where: where as Typed | undefined, when: when as Typed | undefined, fields, folder, after: afterText === null ? undefined : Number(afterText) }
}

/** The listings' `n`, newest first, below a cursor: one list, or several merged. */
class Walk {
  private readonly lists: Array<{ next: (below: number) => number[]; rows: number[]; below: number; done: boolean }>

  constructor(lists: Array<(below: number) => number[]>, start: number) {
    this.lists = lists.map((next) => ({ next, rows: [], below: start, done: false }))
  }

  private head(l: Walk['lists'][number]): number | undefined {
    if (!l.rows.length && !l.done) {
      l.rows = l.next(l.below)
      if (l.rows.length < BATCH) l.done = true
      if (l.rows.length) l.below = l.rows.at(-1)!
    }
    return l.rows[0]
  }

  /** The next `n`, or undefined at the end. */
  peek(): number | undefined {
    let top: number | undefined
    for (const l of this.lists) {
      const h = this.head(l)
      if (h !== undefined && (top === undefined || h > top)) top = h
    }
    return top
  }

  take(): number | undefined {
    const top = this.peek()
    if (top !== undefined) for (const l of this.lists) if (l.rows[0] === top) l.rows.shift()
    return top
  }
}

/** The words index's query for words: each a phrase, all of them. */
const ftsOf = (words: string[]) => words.map((w) => `"${w.replaceAll('"', '""')}"`).join(' ')

export type Found = { listings: ReturnType<typeof listingAnswer>[]; cursor: string | null }

/** One page of a search, at the index's clock. */
export function search(store: Store, pinned: Pinned, choices: Choices, q: Query, now: number): Found {
  const started = performance.now()
  const today = new Date(now).toISOString().slice(0, 10)

  // The filters with an index, each a union of filter values.
  const base = q.market !== undefined ? (q.side ? [filter.side(q.market, q.side)] : SIDES.map((s) => filter.side(q.market!, s))) : (q.side ? [q.side] : SIDES).map(filter.anySide)
  const groups: string[][] = [base]
  if (q.folder !== undefined) groups.push([filter.folder(q.folder)])
  if (q.where?.group) groups.push(q.where.group)
  if (q.when?.group) groups.push(q.when.group)
  for (const f of q.fields) if (f.group) groups.push(f.group)
  const fts = q.words.length ? ftsOf(q.words) : null

  // 1. The driver: the smallest, counted up to DRIVER_COUNT.
  const sizeOf = (group: string[]) => {
    let n = 0
    for (const value of group) {
      n += Number(store.get('SELECT count(*) AS n FROM (SELECT 1 FROM filters WHERE filter = ? LIMIT ?)', value, DRIVER_COUNT - n)!.n)
      if (n >= DRIVER_COUNT) break
    }
    return n
  }
  let driver: string[] | 'words' = groups[0]!
  let smallest = sizeOf(driver)
  for (const group of groups.slice(1)) {
    const n = sizeOf(group)
    if (n < smallest) [driver, smallest] = [group, n]
  }
  if (fts !== null && Number(store.get('SELECT count(*) AS n FROM (SELECT 1 FROM words WHERE words MATCH ? LIMIT ?)', fts, DRIVER_COUNT)!.n) < smallest) driver = 'words'

  // 2. Walk it, newest first, from the cursor.
  const start = q.after ?? Number.MAX_SAFE_INTEGER
  const walk = new Walk(
    driver === 'words'
      ? [(below) => store.all('SELECT rowid AS n FROM words WHERE words MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?', fts!, below, BATCH).map((r) => Number(r.n))]
      : driver.map((value) => (below: number) => store.all('SELECT n FROM filters WHERE filter = ? AND n < ? ORDER BY n DESC LIMIT ?', value, below, BATCH).map((r) => Number(r.n))),
    start,
  )
  const others = groups.filter((g) => g !== driver)

  // 3. Every other filter, on each listing visited.
  const answers = (n: number): { row: Row; fields: NonNullable<ReturnType<typeof heldFields>> } | null => {
    if (others.some((g) => !g.some((value) => store.get('SELECT 1 FROM filters WHERE filter = ? AND n = ?', value, n)))) return null
    if (fts !== null && driver !== 'words' && !store.get('SELECT 1 FROM words WHERE words MATCH ? AND rowid = ?', fts, n)) return null
    const row = store.get('SELECT * FROM listings WHERE n = ? AND listed = 1', n)
    if (!row) return null
    const fields = heldFields(store, String(row.folder), String(row.id), String(row.entry))
    const body = fields?.body
    if (!body) return null
    const asked = pinned.fields(`${row.market}/${row.role}`) ?? []
    const side = row.side as string | null
    if (q.short.length) {
      const text = fold(wordsOf(asked, body))
      if (!q.short.every((w) => text.includes(w))) return null
    }
    const answered = (f: Asked, value: unknown) => Object.hasOwn(body, f.name) && matches(pinned, f, side, body[f.name], value, today)
    if (q.where && !asked.some((f) => f.type === 'place' && answered(f, q.where!.value))) return null
    if (q.when && !asked.some((f) => f.type === 'date' && answered(f, q.when!.value))) return null
    for (const f of q.fields) {
      const own = asked.find((a) => a.name === f.field.name)
      if (!own || !answered(own, f.value)) return null
    }
    return { row, fields }
  }

  // 4 and 5: a profile id once a page; stop at a page, the scan or the time.
  const found: Found['listings'] = []
  const shown = new Set<string>()
  let visited = 0
  let last: number | undefined
  // At least one listing is visited, so every page moves the cursor on.
  for (;;) {
    const n = walk.take()
    if (n === undefined) {
      last = undefined
      break
    }
    visited++
    last = n
    const hit = answers(n)
    if (hit && q.folder !== undefined) found.push(listingAnswer(store, hit.row, hit.fields))
    else if (hit) {
      const id = String(store.get('SELECT profile_id FROM folders WHERE folder = ?', hit.row.folder)?.profile_id)
      if (!shown.has(id)) {
        shown.add(id)
        found.push(listingAnswer(store, hit.row, hit.fields))
      }
    }
    if (found.length === choices.searchPage || visited === choices.searchScan || performance.now() - started >= choices.searchMs) break
  }
  const cursor = last === undefined || walk.peek() === undefined ? null : String(last)
  return { listings: found, cursor }
}
