// The place file, places.sqlite (src/places.ts): every town and city section in GeoNames'
// cities500, under CC BY 4.0 (src/places.ts's CREDIT). Downloaded into memory, written to a new
// file, checked with the index's own code (checks.ts), and only then renamed into place: a build
// whose checks fail leaves no file, so a place file whose names are wrong is never kept.
//
//   npm run places    writes index/places.sqlite
//
// The file sits in index/ itself, not in DATA_DIR: DATA_DIR is a volume, which would hide a file an
// image built there. This script imports only Node's own modules and src/places.ts, so it runs with
// no npm install.

import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { crc32, inflateRawSync } from 'node:zlib'

import { BANDS, type Counts, FILE, fold, marked, NEAR_KM, openPlaces, type Places, SCHEMA, type Source, zOf } from '../src/places.ts'

export const SOURCES = { geonames: 'https://download.geonames.org/export' }

/** GeoNames' places that are no longer there: abandoned, historical and destroyed. */
const GONE = new Set(['PPLQ', 'PPLH', 'PPLW'])

export type Check = { name: string; run(places: Places): string | null }

const round4 = (x: number) => Math.round(x * 10_000) / 10_000
const lines = (text: string) => text.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/\r$/, '').split('\t'))

/**
 * The file named `name` in a zip, its CRC-32 checked. A zip's directory sits at its end: each file's
 * name, method, CRC-32, sizes and where its own header starts, the data right after that header.
 * Stored (method 0) or deflated (8), as GeoNames' zips are; no ZIP64, which only files past 4 GiB
 * need. Node's zlib inflates, so the build needs no package.
 */
export function unzip(zip: Uint8Array, name: string): Uint8Array {
  const at = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength)
  const bad = (why: string) => new Error(`the zip ${why}`)
  // The end of the directory: 22 bytes, then a comment of at most 65,535.
  let end = at.length - 22
  while (end >= 0 && end >= at.length - 22 - 0xffff && at.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0 || end < at.length - 22 - 0xffff) throw bad('has no directory')
  let p = at.readUInt32LE(end + 16)
  for (let i = at.readUInt16LE(end + 10); i > 0; i--) {
    if (p + 46 > at.length || at.readUInt32LE(p) !== 0x02014b50) throw bad('directory is cut short')
    const method = at.readUInt16LE(p + 10), crc = at.readUInt32LE(p + 16), size = at.readUInt32LE(p + 20), full = at.readUInt32LE(p + 24)
    const nameLength = at.readUInt16LE(p + 28), extra = at.readUInt16LE(p + 30), comment = at.readUInt16LE(p + 32), header = at.readUInt32LE(p + 42)
    if (at.toString('utf8', p + 46, p + 46 + nameLength) === name) {
      if (header + 30 > at.length || at.readUInt32LE(header) !== 0x04034b50) throw bad(`has no header for ${name}`)
      const start = header + 30 + at.readUInt16LE(header + 26) + at.readUInt16LE(header + 28)
      if (start + size > at.length) throw bad(`cuts ${name} short`)
      const data = at.subarray(start, start + size)
      if (method !== 0 && method !== 8) throw bad(`holds ${name} by method ${method}, not stored or deflated`)
      const out = method === 0 ? data : inflateRawSync(data)
      if (out.length !== full || crc32(out) !== crc) throw bad(`holds ${name} with a CRC-32 or a size that does not match`)
      return out
    }
    p += 46 + nameLength + extra + comment
  }
  throw bad(`holds no ${name}`)
}

/** The context line: each part kept unless it repeats the name or the part before it. */
export function contextOf(name: string, parts: Array<string | undefined>): string {
  const kept: string[] = []
  for (const part of parts) if (part && fold(part) !== fold(name) && fold(part) !== fold(kept.at(-1) ?? '')) kept.push(part)
  return kept.join(', ')
}

export const bandOf = (people: number) => BANDS.findLastIndex((b) => people >= b.people)

type Town = { name: string; lat: number; lon: number; section: boolean; cc: string; people: number }

/**
 * Each city section's city: the place with the most people within NEAR_KM of it, in its country,
 * that is not a section itself, as GeoNames gives a section no city. Found through a grid of
 * one-degree squares, each section looking in every square NEAR_KM can reach from it: the columns
 * wrap at 180 degrees, and widen toward the poles, where a degree of longitude shrinks; with a pole
 * within reach, every column.
 */
export function citiesOf(towns: Town[]): Map<Town, string> {
  // A column from -180 to 179: a longitude of 180 is in the same one as -180.
  const column = (lon: number) => ((((Math.floor(lon) + 180) % 360) + 360) % 360) - 180
  const square = (row: number, col: number) => `${row},${col}`
  const grid = new Map<string, Town[]>()
  for (const t of towns) {
    if (t.section) continue
    const key = square(Math.floor(t.lat), column(t.lon))
    const list = grid.get(key)
    if (list) list.push(t)
    else grid.set(key, [t])
  }
  // NEAR_KM as an angle at the centre of the earth, in radians and in degrees: that far north and
  // south, and at latitude `lat` at most asin(sin(reach) / cos(lat)) east and west.
  const reach = NEAR_KM / 6371.0088
  const degrees = (reach * 180) / Math.PI
  const cities = new Map<Town, string>()
  for (const s of towns) {
    if (!s.section) continue
    const pole = Math.abs(s.lat) + degrees >= 90
    const wide = pole ? 180 : (Math.asin(Math.sin(reach) / Math.cos((s.lat * Math.PI) / 180)) * 180) / Math.PI
    const from = pole ? -180 : Math.floor(s.lon - wide), to = pole ? 179 : Math.floor(s.lon + wide)
    let best: Town | undefined
    for (let row = Math.floor(s.lat - degrees); row <= Math.floor(s.lat + degrees); row++)
      for (let col = from; col <= to; col++)
        for (const t of grid.get(square(row, column(col))) ?? [])
          if (t.cc === s.cc && kmBetween(s, t) <= NEAR_KM && (!best || t.people > best.people || (t.people === best.people && t.name < best.name))) best = t
    if (best) cities.set(s, best.name)
  }
  return cities
}

const kmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h))
}

export async function build(o: { dir: string; sources?: typeof SOURCES; checks?: Check[]; log?: (line: string) => void }) {
  const sources = o.sources ?? SOURCES
  const log = o.log ?? (() => {})
  const got: Source[] = []
  async function download(url: string): Promise<Uint8Array> {
    // A busy source (429, or a 5xx) is asked again, up to 5 times, after the wait it asks for or
    // 10, 20, 40 and 80 seconds, so a busy moment fails no build.
    let res: Response
    for (let tries = 1; ; tries++) {
      res = await fetch(url)
      if ((res.status !== 429 && res.status < 500) || tries === 5) break
      const after = res.headers.get('retry-after')
      const wait = after !== null && /^\d+$/.test(after) ? Number(after) : 10 * 2 ** (tries - 1)
      log(`${url} answered ${res.status}; asking again in ${wait} seconds`)
      await res.body?.cancel()
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
    if (!res.ok) throw new Error(`${url} answered ${res.status}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    got.push({ url, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), modified: res.headers.get('last-modified') })
    log(`${url}: ${bytes.length} bytes`)
    return bytes
  }
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

  const countries = new Map(lines(text(await download(`${sources.geonames}/dump/countryInfo.txt`))).map((l) => [l[0]!, l[4]!]))
  const admin1 = new Map(lines(text(await download(`${sources.geonames}/dump/admin1CodesASCII.txt`))).map((l) => [l[0]!, l[1]!]))
  const admin2 = new Map(lines(text(await download(`${sources.geonames}/dump/admin2Codes.txt`))).map((l) => [l[0]!, l[1]!]))
  const cities = lines(text(unzip(await download(`${sources.geonames}/dump/cities500.zip`), 'cities500.txt')))

  mkdirSync(o.dir, { recursive: true })
  const file = join(o.dir, FILE)
  const next = `${file}.new`
  rmSync(next, { force: true })
  const db = new DatabaseSync(next)
  db.exec(SCHEMA)
  const put = db.prepare('insert into places (id, name, context, folded, lat, lon, radiusKm, country, band, people, within, z) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const other = db.prepare('insert into names (place, name, folded, uses) values (?, ?, ?, ?)')
  // The text search holds each text as fold() gives it, marked (src/places.ts).
  const word = db.prepare('insert into words (rowid, text) values (?, ?)')
  const ownWord = db.prepare('insert into owns (rowid, name) values (?, ?)')
  const otherWord = db.prepare('insert into others (rowid, name) values (?, ?)')

  const counts: Counts = { towns: 0, countries: 0, names: 0, gone: 0 }
  const towns = cities.flatMap((l) => {
    const [, name, , names, lat, lon, , feature, cc, , a1, a2] = l as [string, string, string, string, string, string, string, string, string, string, string, string]
    if (GONE.has(feature)) {
      counts.gone++
      return []
    }
    const people = Number(l[14]) || 0
    return [{ name, names, lat: Number(lat), lon: Number(lon), section: feature === 'PPLX', cc, people, district: admin2.get(`${cc}.${a1}.${a2}`), state: admin1.get(`${cc}.${a1}`) }]
  })
  const cityOf = citiesOf(towns)
  // How many towns use each spelling, as their own name or another, for choosing which to show.
  const uses = new Map<string, number>()
  for (const t of towns) for (const name of new Set([t.name, ...t.names.split(',')])) if (name) uses.set(name, (uses.get(name) ?? 0) + 1)
  const kept = towns.map((t, at) => {
    const band = bandOf(t.people)
    // A town stands alone with its state, or its country; a city section with its city first.
    const within = [t.section ? cityOf.get(t) : undefined, t.state, countries.get(t.cc)].filter(Boolean).join('\n')
    const context = contextOf(t.name, [t.district, t.state, countries.get(t.cc)])
    return { t, at, band, within, context, name: Buffer.from(t.name), contextBytes: Buffer.from(context) }
  })
  // Numbered biggest first: by band, then how many live there, then by name and context as SQLite
  // orders text (its UTF-8 bytes), then as GeoNames lists them.
  kept.sort((a, b) => b.band - a.band || b.t.people - a.t.people || Buffer.compare(a.name, b.name) || Buffer.compare(a.contextBytes, b.contextBytes) || a.at - b.at)
  db.exec('begin')
  const seenCountries = new Set<string>()
  for (const [i, { t, band, within, context }] of kept.entries()) {
    const id = i + 1
    const lat = round4(t.lat), lon = round4(t.lon)
    const own = fold(t.name)
    put.run(id, t.name, context, own, lat, lon, BANDS[band]!.km, t.cc, band, t.people, within, zOf(lat, lon))
    word.run(id, marked([own, fold(context)].filter(Boolean).join(' ')))
    ownWord.run(id, marked(own))
    // Its other names, each once, but those its own name already matches, numbered in its order.
    const names = new Set<string>()
    for (const name of t.names.split(',')) {
      const folded = fold(name)
      if (!folded || folded === own || names.has(name)) continue
      names.add(name)
      otherWord.run(other.run(id, name, folded, uses.get(name)!).lastInsertRowid, marked(folded))
      counts.names++
    }
    seenCountries.add(t.cc)
    counts.towns++
  }
  counts.countries = seenCountries.size
  db.exec('commit')
  for (const index of ['words', 'owns', 'others']) db.exec(`insert into ${index} (${index}) values ('optimize')`)
  const about = db.prepare('insert into about (key, value) values (?, ?)')
  about.run('built', JSON.stringify(new Date().toISOString()))
  about.run('counts', JSON.stringify(counts))
  about.run('sources', JSON.stringify(got))
  db.exec('vacuum')
  db.close()
  log(`${counts.towns} towns in ${counts.countries} countries with ${counts.names} other names; left out: ${counts.gone} places no longer there`)

  const places = openPlaces(next)
  const failed = (o.checks ?? []).flatMap((c) => {
    const why = c.run(places)
    return why === null ? [] : [`${c.name}: ${why}`]
  })
  places.close()
  if (failed.length) {
    rmSync(next, { force: true })
    throw new Error(`the build's checks failed, and it wrote no file:\n${failed.join('\n')}`)
  }
  renameSync(next, file)
  log(`${o.checks?.length ?? 0} checks passed; ${file}`)
  return { file, counts }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { CHECKS } = await import('./checks.ts')
  await build({ dir: join(dirname(fileURLToPath(import.meta.url)), '..'), checks: CHECKS, log: console.log })
}
