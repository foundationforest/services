// The index's own place names: one SQLite file, places.sqlite, which `npm run places`
// (scripts/places.ts) builds from GeoNames and checks with this code before it keeps it, opened here
// read-only. A place on a host is a circle, a point and a radius with no name, so the index names
// places from this file and asks no other service: the words a person types and a circle's point
// never leave it. Nothing reads this yet; the step that wires it into search gives it its README.
//
//   where     some words: the first place found, its point, its radius by its size and the name
//             to show for it
//   caption   a circle: the name to show for it, from the places nearest its centre
//   find      some words: up to 8 places, best first, of which `where` takes the first
//   nearest   a point: up to 8 places, nearest first, of which `caption` picks the one that names
//             a circle there
//
// A point is rounded to two decimals before `nearest` reads it, whoever calls. This file imports
// nothing else of the index's and no package, so the file can be built from this file and the
// build's two scripts alone.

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
 * The longest question, in UTF-16 code units (a string's length), and the fewest letters all its
 * words hold together: fewer finds nothing.
 */
export const MAX_LENGTH = 100
export const MIN_LETTERS = 2
/**
 * The credit GeoNames' license asks for: CC BY 4.0 asks for the source, a link to the license, and
 * a note that the material was changed (this index keeps some of its towns and makes their sizes,
 * contexts and captions).
 */
export const CREDIT = 'Place names from GeoNames (https://www.geonames.org), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), selected and adapted by this index.'

// How words are compared, the same in the build and in every question: marks removed (each
// letter's accents and every script's vowel signs, by Unicode's NFD), lower case, and split on
// anything that is not a letter or a digit. The file's text search holds each name and context as
// fold() gives them, and every question is folded so before it is searched, so a word matches the
// same way in every script. (FTS5's own folding removes Latin accents only, and splits a word at a
// vowel sign in Bengali, Devanagari, Tamil or Thai.)

/** The words of `text`, folded. */
export function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** `text` folded to its words, one space between each. */
export const fold = (text: string): string => words(text).join(' ')

/**
 * Every place, with what its order needs: `folded` its name as fold() gives it, `band` its size
 * band, `people` how many live there, and `within` what may follow its name to stand alone, best
 * first, one a line. `names` holds a town's other names, each folded too, with how many of
 * GeoNames' towns use that spelling. `words` searches each place's name and context, folded,
 * `others` the other names, folded, each by its place's or its name's id: each holds only its
 * index, and neither the sizes only a relevance score reads. `spots` finds places by their point;
 * `about` holds when the file was built and from what.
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
  within text not null
);
create table names (id integer primary key, place integer not null, name text not null, folded text not null, uses integer not null);
create virtual table words using fts5 (name, context, content = '', tokenize = 'unicode61 remove_diacritics 0', columnsize = 0);
create virtual table others using fts5 (name, content = '', tokenize = 'unicode61 remove_diacritics 0', columnsize = 0);
create virtual table spots using rtree (id, minLat, maxLat, minLon, maxLon);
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

/** Kilometres from the point `$lat`, `$lon` to each place, by the haversine formula. */
const DISTANCE = `2 * 6371.0088 * asin(sqrt(
  pow(sin(radians(p.lat - $lat) / 2), 2) + cos(radians($lat)) * cos(radians(p.lat)) * pow(sin(radians(p.lon - $lon) / 2), 2)))`

const SHOWN = 'p.name, p.context, p.lat, p.lon, p.radiusKm, p.country, p.within'

// Find: each place once, by how it matched. `kind` 0 is its own name holding every word, 1 another
// of its names, 2 its name and context together; `whole`, the name that matched typed whole; and
// `others`, every other name of it that holds every word, for showing the one closest to the words.
//
// The order: a name, its own or another, holding every word before a match that needs the context;
// then a place of 200,000 people or more, the whole name typed, its own name before another, a
// bigger band, and the most people. Far from anyone, a namesake is likelier meant than a town that
// only starts with the words. Then by name and context, so one question always has one answer.
const FIND = `
with hits as (
  select p.id as place, case when p.id in (select rowid from words where words match $named) then 0 else 2 end as kind,
    null as other, instr($typed, ' ' || p.folded || ' ') > 0 as whole
  from words join places p on p.id = words.rowid
  where words match $all
  union all
  select n.place, 1, n.uses || ' ' || n.name, instr($typed, ' ' || n.folded || ' ') > 0
  from others join names n on n.id = others.rowid
  where others match $all
), best as (
  select place, min(kind) as kind,
    max(case when kind <> 1 then whole end) as ownWhole, max(case when kind = 1 then whole end) as otherWhole,
    group_concat(other, char(10)) as others
  from hits group by place
)
select ${SHOWN}, b.kind, b.others
from best b join places p on p.id = b.place
order by b.kind < 2 desc, p.band >= ${BIG} desc, case when b.kind = 1 then b.otherWhole else b.ownWhole end desc,
  b.kind, p.band desc, p.people desc, p.name, p.context
limit ${MAX}`

// Nearest's order: nearest, then a bigger band, the most people, then by name and context. The box
// is searched in one or two pieces of longitude, two where it crosses 180 degrees.
const NEAREST = `
select ${SHOWN}, km from (
  select p.*, ${DISTANCE} as km from spots s join places p on p.id = s.id
  where s.minLat <= $north and s.maxLat >= $south
    and ((s.minLon <= $east and s.maxLon >= $west) or (s.minLon <= $east2 and s.maxLon >= $west2))
) p order by km, band desc, people desc, name, context limit ${MAX}`
/** Half-widths of the box, in degrees, tried in turn until its inner circle holds the 8th place. */
const BOXES = [0.05, 0.2, 1, 5, 30, 180]
const KM_PER_DEGREE = (Math.PI / 180) * 6371.0088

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

/** The file, read-only. A missing file stops whoever opens it, naming it. */
export function openPlaces(file: string) {
  if (!existsSync(file)) throw new Error(`${file} is missing: npm run places makes it`)
  const db = new DatabaseSync(file, { readOnly: true })
  const finding = db.prepare(FIND)
  const near = db.prepare(NEAREST)
  const kept = db.prepare('select key, value from about')
  const shown = (r: Record<string, unknown>, name = r.name as string): Place => ({
    name,
    context: r.context as string,
    caption: alone(name, r.name as string, r.within as string),
    lat: r.lat as number,
    lon: r.lon as number,
    radiusKm: r.radiusKm as number,
    country: r.country as string,
  })

  /** Up to 8 places one of whose names, or whose name and context, hold every word, best first; none for too few letters or too many characters. */
  function find(question: string): Place[] {
    const all = words(question)
    if (!all.length || question.length > MAX_LENGTH || all.join('').length < MIN_LETTERS) return []
    const match = all.map((w) => `"${w}"*`).join(' ')
    const found = finding.all({ $all: match, $named: `name : (${match})`, $typed: ` ${fold(question)} ` })
    const others = (r: Record<string, unknown>) => (r.others as string).split('\n').map((o) => ({ uses: Number(o.slice(0, o.indexOf(' '))), name: o.slice(o.indexOf(' ') + 1) }))
    return found.map((r) => shown(r, r.kind === 1 ? closest(question, others(r)) : (r.name as string)))
  }

  /** Up to 8 places nearest the point, nearest first; none for a point off the globe. */
  function nearest(point: Point): Place[] {
    const lat = round2(point.lat), lon = round2(point.lon)
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return []
    let found: Array<Record<string, unknown>> = []
    for (const d of BOXES) {
      // A box that reaches a pole takes every longitude, since they all meet there.
      const pole = Math.abs(lat) + d >= 90
      const west = pole ? -180 : lon - d, east = pole ? 180 : lon + d
      found = near.all({
        $lat: lat,
        $lon: lon,
        $north: lat + d,
        $south: lat - d,
        $west: Math.max(west, -180),
        $east: Math.min(east, 180),
        // The piece across 180 degrees, or nothing.
        $west2: east > 180 ? -180 : west < -180 ? west + 360 : 1,
        $east2: east > 180 ? east - 360 : west < -180 ? 180 : 0,
      })
      // The box's inner circle: as far as the box reaches on every side.
      const inner = d * KM_PER_DEGREE * (pole ? 1 : Math.cos(((Math.abs(lat) + d) * Math.PI) / 180))
      if (found.length === MAX && (found[MAX - 1]!.km as number) <= inner) break
    }
    return found.map((r) => shown(r))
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
    /** A circle's name, or null: for a point off the globe, or a radius that is no number of kilometres. */
    caption(circle: Circle): string | null {
      if (!(Number.isFinite(circle.radiusKm) && circle.radiusKm >= 0)) return null
      return captionOf(nearest(circle), circle.radiusKm)
    },
    /** When the file was built, from what, and how many places it holds. */
    about(): About {
      return Object.fromEntries(kept.all().map((r) => [r.key as string, JSON.parse(r.value as string)])) as About
    },
    close: () => db.close(),
  }
}
