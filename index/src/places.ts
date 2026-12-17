// The index's own place names: one SQLite file, places.sqlite, which `npm run places`
// (scripts/places.ts) builds from GeoNames and checks with this code before it keeps it, opened here
// read-only. A place on a host is a circle, a point and a radius with no name, so the index names
// places from this file and asks no other service: the words a person types and a circle's point
// never leave it. The README's Place names says what it answers.
//
//   where     some words: the first place found, its point, its radius by its size and the name
//             to show for it
//   caption   a circle: the name to show for it, from the places nearest its centre
//   find      some words: up to 8 places, best first, of which `where` takes the first
//   nearest   a point: up to 8 places, nearest first, of which `caption` picks the one that names
//             a circle there
//
// Each reads a few rows, however common the words or empty the sea around the point, so each is
// answered on the index's own thread: the file holds its places biggest first, and indexes made for
// these questions (SCHEMA). A point is rounded to two decimals before `nearest` reads it, whoever
// calls. This file imports nothing else of the index's and no package, so the file can be built
// from this file and the build's two scripts alone.

import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export const FILE = 'places.sqlite'
/** How many places a question gives, at most. */
export const MAX = 8
/** A city section's city is within this many kilometres of it. */
export const NEAR_KM = 30
/** A town's size band: from how many live there, its radius. */
export const BANDS = [
  { people: 0, km: 1 },
  { people: 10_000, km: 2 },
  { people: 50_000, km: 3 },
  { people: 200_000, km: 5 },
  { people: 1_000_000, km: 10 },
  { people: 5_000_000, km: 20 },
]
/** A place in this band or above, 200,000 people or more, comes before the whole name typed. */
const BIG = 3
/**
 * The longest question, in UTF-16 code units (a string's length), and the fewest letters and digits
 * all its words hold together, each counted once however many units it takes: fewer finds nothing.
 */
export const MAX_LENGTH = 100
export const MIN_LETTERS = 2
const KM_PER_DEGREE = (Math.PI / 180) * 6371.0088
/** No place farther from a point than 30 degrees of arc, about 3,336 km, is among its nearest. */
export const FAR_KM = 30 * KM_PER_DEGREE
/**
 * The credit GeoNames' license asks for: CC BY 4.0 asks for the source, a link to the license, and
 * a note that the material was changed (this index keeps some of its towns and makes their sizes,
 * contexts and captions).
 */
export const CREDIT = 'Place names from GeoNames (https://www.geonames.org), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), selected and adapted by this index.'

// How words are compared, the same in the build and in every question: marks removed (each
// letter's accents and every script's vowel signs, by Unicode's NFD), lower case, a Greek word's
// last sigma as the sigma it is, and split on anything that is not a letter or a digit. The file's
// text search holds each name and context as fold() gives them and splits them at spaces alone (its
// ascii tokenizer keeps every letter past ASCII as it is), so it and this code agree on every word.
// FTS5's own unicode61 folding removes Latin accents only, and splits a word at a vowel sign in
// Bengali, Devanagari, Tamil or Thai, and at a letter newer than its tables.

/** The words of `text`, folded. */
export function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('ς', 'σ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** `text` folded to its words, one space between each. */
export const fold = (text: string): string => words(text).join(' ')

/** A question of this many different words or more also asks for its mark (marked). */
const MARKED_FROM = 3

/**
 * A text as the text search holds it: its words, then `§k` for each k from MARKED_FROM to how many
 * different words it holds. A text that holds every word of a question holds at least as many
 * different words as the question (find drops a word that starts another), so a question of many
 * words asks for that mark too, and reads only the few texts that long. No word typed holds §,
 * which is no letter.
 */
export function marked(folded: string): string {
  const n = new Set(folded.split(' ')).size
  let out = folded
  for (let k = MARKED_FROM; k <= n; k++) out += ` §${k}`
  return out
}

/** Bits of a point's z on each axis: a grid of 65,536 by 65,536, squares of about 600 m by 300 m at the equator. */
const Z_BITS = 16
const spread = (v: number) => {
  let z = 0
  for (let i = 0; i < Z_BITS; i++) z += ((v >> i) & 1) * 2 ** (2 * i)
  return z
}
/** The z of the square at (x, y) of a grid 2^level a side: its first point's. */
const zAt = (level: number, x: number, y: number) => spread(x * 2 ** (Z_BITS - level)) + 2 * spread(y * 2 ** (Z_BITS - level))
const square = (x: number, size: number) => Math.min(2 ** Z_BITS - 1, Math.max(0, Math.floor((x / size) * 2 ** Z_BITS)))
/**
 * A point's z: its square on that grid, longitude's bits and latitude's interleaved, so each square
 * of the quadtree the grid draws, from the whole world down, is one range of z.
 */
export const zOf = (lat: number, lon: number): number => zAt(Z_BITS, square(lon + 180, 360), square(lat + 90, 180))

/**
 * The file. `places`: every place, numbered biggest first (its band, then how many live there, then
 * by name and context), with what its answers show; `folded`, its name as fold() gives it; `within`,
 * what may follow its name to stand alone, best first, one a line; `z`, its point's (zOf). `names`:
 * a town's other names, numbered in their place's order, each folded too, with how many of
 * GeoNames' towns use that spelling. The text search, each text by its place's or its name's id,
 * folded and marked (marked): `words` a place's name and context, `owns` its name alone, `others`
 * the other names. Each holds only its index, and lists each start of 1 to 4 letters as a word of
 * its own, so the places a short start matches are read biggest first, a few, not gathered from
 * every word it starts. `about`: when the file was built and from what.
 */
export const SCHEMA = `
create table places (
  id integer primary key,
  name text not null,
  context text not null,
  folded text not null,
  lat real not null,
  lon real not null,
  radiusKm integer not null,
  country text not null,
  band integer not null,
  people integer not null,
  within text not null,
  z integer not null
);
create index places_folded on places (folded);
create index places_z on places (z, lat, lon);
create table names (id integer primary key, place integer not null, name text not null, folded text not null, uses integer not null);
create index names_folded on names (folded);
create index names_place on names (place);
create virtual table words using fts5 (text, content = '', tokenize = 'ascii', columnsize = 0, prefix = '1 2 3 4');
create virtual table owns using fts5 (name, content = '', tokenize = 'ascii', columnsize = 0, prefix = '1 2 3 4');
create virtual table others using fts5 (name, content = '', tokenize = 'ascii', columnsize = 0, prefix = '1 2 3 4');
create table about (key text primary key, value text not null);
`

/**
 * A place found: the name that matched, its context (the line saying where it is), its caption
 * (the name that stands alone, the one line shown for a circle), its point, its radius in whole
 * kilometres and its country, two letters.
 */
export type Place = { name: string; context: string; caption: string; lat: number; lon: number; radiusKm: number; country: string }
export type Point = { lat: number; lon: number }
/** A place on a host: a point and a radius in kilometres. */
export type Circle = { lat: number; lon: number; radiusKm: number }
/** What Where gives: the first place found, its point, its radius by its size, and its caption as the name to show. */
export type Found = Circle & { name: string }

/** What the build kept and left out. */
export type Counts = { towns: number; countries: number; names: number; gone: number }
/** Each file the build read: where from, its bytes, their SHA-256 and when the source says it changed. */
export type Source = { url: string; bytes: number; sha256: string; modified: string | null }
/** When the file was built, from what, and how many places it holds. */
export type About = { built: string; counts: Counts; sources: Source[] }

const round2 = (x: number) => Math.round(x * 100) / 100
const RADIANS = Math.PI / 180

/** Kilometres between two points, by the haversine formula. */
function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const h = Math.sin(((lat2 - lat1) * RADIANS) / 2) ** 2 + Math.cos(lat1 * RADIANS) * Math.cos(lat2 * RADIANS) * Math.sin(((lon2 - lon1) * RADIANS) / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h))
}

/**
 * The fewest kilometres from a point to any point of the box `south` to `north`, `west` to `east`
 * (a quadtree's square, never across 180 degrees). Outside its longitudes, the nearest point is on
 * its nearer side, whose points are nearest where the great circle through the point meets that
 * side at a right angle, or at an end of it.
 */
export function kmToBox(lat: number, lon: number, south: number, north: number, west: number, east: number): number {
  if (west <= lon && lon <= east) return lat < south ? (south - lat) * KM_PER_DEGREE : lat > north ? (lat - north) * KM_PER_DEGREE : 0
  const apart = (a: number) => Math.abs(((((lon - a) % 360) + 540) % 360) - 180)
  const d = Math.min(apart(west), apart(east))
  const across = Math.atan2(Math.sin(lat * RADIANS), Math.cos(lat * RADIANS) * Math.cos(d * RADIANS)) / RADIANS
  const ends = Math.min(km(lat, 0, south, d), km(lat, 0, north, d))
  return across > south && across < north ? Math.min(ends, km(lat, 0, across, d)) : ends
}

/** A quadtree's square holding more places than this is split in four; else its places are read. */
const LEAF = 16

/**
 * Of the other names that matched, each with how many towns use its spelling, the one to show. A
 * name the words typed differ from only by accents or capitals comes first, shown as GeoNames
 * spells it: a person typing often leaves accents out, so "ciudad de mexico" shows Ciudad de
 * México. Then: one written with capitals, where its script has them, as GeoNames' all-lower-case
 * names are machine spellings; among names that differ only so, the spelling most towns use, then
 * one with accents, so "roma" shows Roma, the name of hundreds of places, not the Hungarian Róma;
 * else the shortest; else the first in code point order.
 */
export function closest(question: string, names: Array<{ name: string; uses: number }>): string {
  const folded = fold(question)
  const accented = (n: string) => /\p{M}/u.test(n.normalize('NFD'))
  const rank = ({ name: n, uses }: { name: string; uses: number }) => {
    const typed = fold(n) === folded
    return [typed ? 0 : 1, n === n.toLowerCase() && n !== n.toUpperCase() ? 1 : 0, typed ? -uses : 0, typed && !accented(n) ? 1 : 0, n.length]
  }
  const before = (a: { name: string; uses: number }, b: { name: string; uses: number }) => {
    const x = rank(a), y = rank(b)
    const i = x.findIndex((v, j) => v !== y[j])
    return i === -1 ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : x[i]! - y[i]!
  }
  return [...names].sort(before)[0]!.name
}

/**
 * A name that stands alone, a place's caption: the name shown, then the first of `within` that is
 * neither that name nor the place's own. A state often bears its city's own name, in English: so
 * "lisboa" shows "Lisboa, Portugal", never "Lisboa, Lisbon".
 */
export function alone(shown: string, own: string, within: string): string {
  const after = within.split('\n').find((part) => part && fold(part) !== fold(shown) && fold(part) !== fold(own))
  return after ? `${shown}, ${after}` : shown
}

/**
 * Which of the names for a point names a circle there: the first, nearest first, whose own size
 * times 5 is at least the circle's, so a city names a wide circle and a village or a section a
 * small one; else the nearest. None when there are none.
 */
export function captionOf(answers: Array<{ caption: string; radiusKm: number }>, radiusKm: number): string | null {
  return (answers.find((a) => a.radiusKm * 5 >= radiusKm) ?? answers[0])?.caption ?? null
}

export type Places = ReturnType<typeof openPlaces>

type Row = Record<string, unknown>
/** How a place matched: `kind` 0 its own name holding every word, 1 another of its names, 2 its name and context together; `whole`, the name that matched typed whole; `others`, every other name of it that holds every word. */
type Hit = { p: Row; kind: number; whole: boolean; others: Row[] }

/** The file, read-only. A missing file, or one of another layout, stops whoever opens it, naming it. */
export function openPlaces(file: string) {
  if (!existsSync(file)) throw new Error(`${file} is missing: npm run places makes it`)
  const db = new DatabaseSync(file, { readOnly: true })
  const statements = () => ({
    firstWords: db.prepare(`select rowid as id from words where words match ? limit ${MAX}`),
    firstOwns: db.prepare(`select rowid as id from owns where owns match ? limit ${MAX}`),
    // SQLite gives distinct rows in the order it reads them: here, by the names' ids, so by place.
    firstOthers: db.prepare(`select distinct n.place as id from others join names n on n.id = others.rowid where others match ? limit ${MAX}`),
    named: db.prepare('select * from places where folded in (select value from json_each(?)) order by id'),
    otherNamed: db.prepare('select place, folded from names where folded in (select value from json_each(?)) order by id'),
    namesOf: db.prepare('select name, folded, uses from names where place = ?'),
    place: db.prepare('select * from places where id = ?'),
    // A number is bound as a real: z's are cast back to integers, as the index on z holds them.
    many: db.prepare(`select count(*) as n from (select 1 from places where z between cast(? as integer) and cast(? as integer) limit ${LEAF + 1})`),
    inside: db.prepare('select id, lat, lon from places where z between cast(? as integer) and cast(? as integer)'),
    // The file numbers its towns biggest first: by id is by how many live there, most first.
    byId: db.prepare('select * from places order by id'),
    kept: db.prepare('select key, value from about'),
  })
  let s: ReturnType<typeof statements>
  // What the file says of itself, read once: it is opened read-only, so it never changes while open.
  let about: About
  try {
    s = statements()
    about = Object.fromEntries(s.kept.all().map((r) => [r.key as string, JSON.parse(r.value as string)])) as About
  } catch {
    db.close()
    throw new Error(`${file} is not a place file this index reads: npm run places makes one`)
  }
  const shown = (r: Row, name = r.name as string): Place => ({
    name,
    context: r.context as string,
    caption: alone(name, r.name as string, r.within as string),
    lat: r.lat as number,
    lon: r.lon as number,
    radiusKm: r.radiusKm as number,
    country: r.country as string,
  })

  /**
   * Up to 8 places one of whose names, or whose name and context, hold every word (each word starts
   * a word there), best first; none for too few letters or too many characters.
   *
   * The order: a name, its own or another, holding every word before a match that needs the
   * context; then a place of 200,000 people or more, the whole name typed, its own name before
   * another, a bigger band, and the most people. Far from anyone, a namesake is likelier meant than
   * a town that only starts with the words. Then by name and context, so one question always has
   * one answer: that is, by id.
   *
   * The text search lists the places that match, biggest first, and only the first 8 of each list
   * are read; how each matched is worked out here, on its text. Those lists, and the places one of
   * whose names is typed whole, hold the 8 best. A place whose name that matched is not typed whole
   * and is left out of its list has 8 before it in that list, each as good at every step of the
   * order: in `words` for a match that needs the context, in `owns` for its own name, in `others`
   * for another. A place whose name is typed whole is among the first 8 of that name, its own or
   * another, that match as it does.
   */
  function find(question: string): Place[] {
    const typedWords = words(question)
    if (!typedWords.length || question.length > MAX_LENGTH || [...typedWords.join('')].length < MIN_LETTERS) return []
    // Each word once, and none that starts another: a word that starts with "san" starts with "sa".
    const need = [...new Set(typedWords)].filter((w, _, all) => !all.some((v) => v !== w && v.startsWith(w)))
    const holds = (text: string) => {
      const ws = text.split(' ')
      return need.every((w) => ws.some((t) => t.startsWith(w)))
    }
    const match = need.map((w) => `"${w}"*`).join(' ') + (need.length >= MARKED_FROM ? ` "§${need.length}"` : '')
    const typed = ` ${typedWords.join(' ')} `
    const seen = new Map<number, Hit | null>()
    const inAll = (p: Row) => holds([p.folded as string, fold(p.context as string)].filter(Boolean).join(' '))
    const hit = (p: Row): Hit | null => {
      const id = p.id as number
      if (seen.has(id)) return seen.get(id)!
      const all = inAll(p)
      const others = s.namesOf.all(id).filter((n) => holds(n.folded as string))
      const kind = all && holds(p.folded as string) ? 0 : others.length ? 1 : all ? 2 : -1
      const whole = kind === 1 ? others.some((n) => typed.includes(` ${n.folded} `)) : typed.includes(` ${p.folded} `)
      const h = kind < 0 ? null : { p, kind, whole, others }
      seen.set(id, h)
      return h
    }
    const byId = (id: number) => (seen.has(id) ? seen.get(id)! : hit(s.place.get(id)!))

    // The first 8 whose name and context hold the words; if there are 8, the first 8 whose own name
    // does, which those may not reach; and the first 8 with another name that does.
    const ids = s.firstWords.all(match).map((r) => r.id as number)
    for (const id of ids) byId(id)
    if (ids.length === MAX) for (const r of s.firstOwns.all(match)) byId(r.id as number)
    for (const r of s.firstOthers.all(match)) byId(r.id as number)
    // Every run of the words typed, as a whole name: the first 8 of each own name whose name and
    // context hold the words, and of each other name, which holds them all or none, the first 8
    // places it is the name that matched of.
    const runs = new Set<string>()
    for (let i = 0; i < typedWords.length; i++) for (let j = i + 1; j <= typedWords.length; j++) runs.add(typedWords.slice(i, j).join(' '))
    const own = new Map<string, number>()
    for (const p of s.named.all(JSON.stringify([...runs]))) {
      const n = own.get(p.folded as string) ?? 0
      if (n === MAX || !inAll(p)) continue
      hit(p)
      own.set(p.folded as string, n + 1)
    }
    const otherRuns = [...runs].filter(holds)
    const other = new Map<string, Set<number>>()
    if (otherRuns.length)
      for (const n of s.otherNamed.all(JSON.stringify(otherRuns))) {
        const places = other.get(n.folded as string) ?? new Set<number>()
        other.set(n.folded as string, places)
        if (places.size < MAX && byId(n.place as number)?.kind === 1) places.add(n.place as number)
      }

    const order = (h: Hit) => [h.kind < 2 ? 0 : 1, (h.p.band as number) >= BIG ? 0 : 1, h.whole ? 0 : 1, h.kind, h.p.id as number]
    const before = (a: Hit, b: Hit) => {
      const x = order(a), y = order(b)
      const i = x.findIndex((v, j) => v !== y[j])
      return i === -1 ? 0 : x[i]! - y[i]!
    }
    return [...seen.values()]
      .filter((h): h is Hit => h !== null)
      .sort(before)
      .slice(0, MAX)
      .map((h) => shown(h.p, h.kind === 1 ? closest(question, h.others.map((n) => ({ name: n.name as string, uses: n.uses as number }))) : (h.p.name as string)))
  }

  /**
   * Up to 8 places nearest the point, within FAR_KM, nearest first, then by id (a bigger band, the
   * most people, then by name and context); none for a point off the globe.
   *
   * A search of the quadtree z draws, nearest first: one queue holds squares, each at the fewest
   * kilometres any point in it can be, and places, each at its own. A square of more than LEAF
   * places is split in four, a smaller one gives its places; the first 8 places out of the queue
   * are the nearest. So it reads the squares near the point and the places in the few smallest,
   * however far the nearest town is.
   */
  function nearest(point: Point): Place[] {
    const lat = round2(point.lat), lon = round2(point.lon)
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return []
    type Item = { km: number; id: number; level: number; x: number; y: number }
    // Nearer first; at one distance a square before a place, so none in it is passed over; then by id.
    const after = (a: Item, b: Item) => (a.km !== b.km ? a.km > b.km : (a.level < 0) !== (b.level < 0) ? a.level < 0 : a.id > b.id)
    const queue: Item[] = []
    const put = (item: Item) => {
      let lo = 0, hi = queue.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (after(item, queue[mid]!)) lo = mid + 1
        else hi = mid
      }
      queue.splice(lo, 0, item)
    }
    put({ km: 0, id: 0, level: 0, x: 0, y: 0 })
    const found: number[] = []
    while (queue.length && found.length < MAX) {
      const it = queue.shift()!
      if (it.km > FAR_KM) break
      if (it.level < 0) {
        found.push(it.id)
        continue
      }
      const from = zAt(it.level, it.x, it.y), to = from + 4 ** (Z_BITS - it.level) - 1
      if (it.level < Z_BITS && (s.many.get(from, to)!.n as number) > LEAF) {
        const level = it.level + 1, side = 2 ** level
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const x = it.x * 2 + dx, y = it.y * 2 + dy
          // A little nearer than it is, so a rounding never puts a square after a place in it.
          const d = kmToBox(lat, lon, -90 + (y * 180) / side, -90 + ((y + 1) * 180) / side, -180 + (x * 360) / side, -180 + ((x + 1) * 360) / side)
          put({ km: Math.max(0, d - 1e-6), id: 0, level, x, y })
        }
      } else for (const p of s.inside.all(from, to)) put({ km: km(lat, lon, p.lat as number, p.lon as number), id: p.id as number, level: -1, x: 0, y: 0 })
    }
    return found.map((id) => shown(s.place.get(id)!))
  }

  return {
    db,
    find,
    nearest,
    /** Where: the first place found for these words, or null. */
    where(question: string): Found | null {
      const first = find(question)[0]
      return first ? { lat: first.lat, lon: first.lon, radiusKm: first.radiusKm, name: first.caption } : null
    },
    /**
     * Every town where at least `people` live, biggest first, each with its own name and its caption:
     * read in the file's order, which is theirs, up to the first smaller one.
     */
    biggest(people: number): Place[] {
      const out: Place[] = []
      for (const r of s.byId.iterate()) {
        if ((r.people as number) < people) break
        out.push(shown(r))
      }
      return out
    },
    /** A circle's name, or null: for a point off the globe or with no town within FAR_KM, or a radius that is no number of kilometres. */
    caption(circle: Circle): string | null {
      if (!(Number.isFinite(circle.radiusKm) && circle.radiusKm >= 0)) return null
      return captionOf(nearest(circle), circle.radiusKm)
    },
    /** When the file was built, from what, and how many places it holds. */
    about: (): About => about,
    /** Closes the file; once closed, nothing more. */
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}
