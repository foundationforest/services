// The place file, against the small world kept in geonames.ts, served on loopback: the build whole
// (what it keeps and leaves out, the context lines, other names, what a name stands alone with, the
// bands, what it keeps of each source, the checks that stop it, a busy source asked again, the zip
// it opens), then finding and naming with the index's own code (how words match in every script,
// the other name shown, the order, at most 8, many words, the places nearest a point across 180
// degrees and from a pole, against every place and never past 30 degrees, the rounding, the name a
// circle gets), and the two answers, Where and a circle's name.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

import { citiesOf, unzip } from '../scripts/places.ts'
import { alone, BANDS, captionOf, closest, type Counts, FAR_KM, kmToBox, marked, openPlaces, type Place, type Places, words } from '../src/places.ts'
import { buildFixture, serveSources, type Sources, tmp, zip } from './geonames.ts'

type Kept = { id: number; name: string; context: string; lat: number; lon: number; radiusKm: number; country: string; band: number; people: number; within: string }
let sources: Sources
let file: string
let counts: Counts
let kept: Kept[]
let places: Places
const one = (name: string, context: string) => {
  const found = kept.filter((r) => r.name === name && r.context.includes(context))
  assert.equal(found.length, 1, `one ${name} in ${context}`)
  return found[0]!
}
const named = (list: Place[]) => list.map((p) => `${p.name} | ${p.context}`)
const first = (q: string) => places.find(q)[0]!

before(async () => {
  sources = await serveSources()
  ;({ file, counts } = await buildFixture(sources))
  const db = new DatabaseSync(file, { readOnly: true })
  kept = db.prepare('select * from places').all() as Kept[]
  db.close()
  places = openPlaces(file)
})
after(async () => {
  places.close()
  await sources.close()
})

test('it keeps every town and city section but those no longer there, each once', () => {
  assert.deepEqual(counts, { towns: 40, countries: 15, names: 25, gone: 1 })
  assert.equal(kept.length, 40)
  assert.equal(kept.filter((r) => r.name === 'Ciudad Perdida').length, 0, 'an abandoned place is left out')
})

test('each context line: district, state and country, with no part twice', () => {
  assert.equal(one('Monterrey', 'Nuevo León').context, 'Nuevo León, Mexico', 'a district named as the place is left out')
  assert.equal(one('Mexico City', 'Mexico').context, 'Mexico', 'a state named as the place is left out')
  assert.equal(one('Colonia del Valle', 'Mexico').context, 'Mexico City, Mexico')
  assert.equal(one('Chamberí', 'Spain').context, 'Provincia de Madrid, Madrid, Spain')
  assert.equal(one('Madrid', 'Colombia').context, 'Cundinamarca, Colombia')
  assert.equal(one('Matei', 'Fiji').context, 'Northern, Fiji', 'no district, none shown')
})

test("a town's other names are kept once each, but a name its own already matches", () => {
  const db = new DatabaseSync(file, { readOnly: true })
  const others = (name: string) => (db.prepare('select n.name from names n join places p on p.id = n.place where p.name = ? order by n.id').all(name) as Array<{ name: string }>).map((r) => r.name)
  assert.deepEqual(others('Munich'), ['MUC', 'Monaco di Baviera', 'Muenchen', 'Munchen', 'München', 'myunhen'], 'München twice is once; Munchen and München are both kept, as spelled')
  assert.deepEqual(others('Rome'), ['Rom', 'Roma', 'Róma', 'roma'], 'Rome, its own name, is left out')
  assert.deepEqual(others('Dhaka'), ['Dacca', 'ঢাকা'])
  assert.deepEqual(others('Monterrey'), [], 'none for a place with none')
  db.close()
})

test('what follows a name to stand alone: a section its city, a town its state, each then the next', () => {
  const within = (name: string, context: string) => one(name, context).within.split('\n')
  assert.deepEqual(within('Chamberí', 'Spain'), ['Madrid', 'Madrid', 'Spain'], 'its city: the place with the most people within 30 km')
  assert.deepEqual(within('Colonia del Valle', 'Mexico'), ['Mexico City', 'Mexico City', 'Mexico'])
  assert.deepEqual(within('Shibuya', 'Japan'), ['Tokyo', 'Tokyo', 'Japan'])
  assert.deepEqual(within('Barrio Solo', 'Fiji'), ['Northern', 'Fiji'], 'a section with no place within 30 km has its state')
  assert.deepEqual(within('Monterrey', 'Nuevo León'), ['Nuevo León', 'Mexico'])
  assert.deepEqual(within('Levuka', 'Fiji'), ['Fiji'], 'a town with no state has its country')
})

test('a section across 180 degrees from its city has it: the grid wraps there, and nearest finds across it too', () => {
  assert.deepEqual(one('Puerto Este', 'Kiribati').within.split('\n'), ['Ciudad Oeste', 'Kiribati'], '11.12 km away, across 180 degrees')
  assert.equal(first('puerto este').caption, 'Puerto Este, Ciudad Oeste')
  assert.deepEqual(places.nearest({ lat: 0, lon: 179.95 }).slice(0, 2).map((p) => p.name), ['Puerto Este', 'Ciudad Oeste'])
  assert.equal(places.caption({ lat: 0, lon: 179.95, radiusKm: 10 }), 'Ciudad Oeste, Kiribati', 'the section is too small for 10 km; its city, across 180 degrees, is not')
})

test('a section near a pole looks as far east and west as 30 km reaches there, and nearest finds there too', () => {
  assert.deepEqual(one('Barrio Norte', 'Svalbard').within.split('\n'), ['Villa Polar', 'Svalbard and Jan Mayen'], '19.69 km away, more than a degree of longitude east')
  assert.deepEqual(places.nearest({ lat: 80, lon: 10.99 }).slice(0, 2).map((p) => p.name), ['Barrio Norte', 'Villa Polar'])
})

test("a section's city at the grid's edges: at 180 degrees itself, over a pole, never past 30 km or in another country", () => {
  const town = (name: string, lat: number, lon: number, section = false, cc = 'KI') => ({ name, lat, lon, section, cc, people: section ? 900 : 20_000 })
  const cityOf = (s: ReturnType<typeof town>, t: ReturnType<typeof town>) => citiesOf([s, t]).get(s) ?? null
  assert.equal(cityOf(town('Este', 0, 179.95, true), town('Oeste', 0, -179.95)), 'Oeste', '11.12 km, across 180 degrees')
  assert.equal(cityOf(town('Este', 10, 180, true), town('Oeste', 10, -179.9)), 'Oeste', '10.95 km, from 180 degrees itself')
  assert.equal(cityOf(town('Norte', 80, 10.99, true), town('Polar', 80, 12.01)), 'Polar', '19.69 km, more than a degree east at 80 degrees')
  assert.equal(cityOf(town('Norte', 89.9, 0, true), town('Polar', 89.9, 180)), 'Polar', '22.24 km, over the pole')
  assert.equal(cityOf(town('Norte', 80, 10.99, true), town('Polar', 80, 12.6)), null, '31.09 km: past 30')
  assert.equal(cityOf(town('Este', 0, 179.95, true), town('Oeste', 0, -179.95, false, 'FJ')), null, 'in another country')
})

test('a place is sized by its band, from how many live there', () => {
  assert.deepEqual(BANDS.map((b) => [b.people, b.km]), [[0, 1], [10_000, 2], [50_000, 3], [200_000, 5], [1_000_000, 10], [5_000_000, 20]])
  const size = (name: string, context: string) => [one(name, context).band, one(name, context).radiusKm]
  assert.deepEqual(size('Monterrey', 'Nuevo León'), [4, 10], '1,135,512 people')
  assert.deepEqual(size('Monterrey', 'Chiapas'), [0, 1], '1,086')
  assert.deepEqual(size('Mexico City', 'Mexico'), [5, 20], '12,294,193')
  assert.deepEqual(size('San Pedro Garza García', 'Nuevo León'), [2, 3], '132,128')
})

test('it keeps what each source was: where from, its bytes, their SHA-256 and when the source says it changed', () => {
  const about = places.about()
  assert.deepEqual(about.counts, counts)
  assert.equal(about.sources.length, 4)
  for (const s of about.sources) {
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/geonames\/dump\//)
    assert.match(s.sha256, /^[0-9a-f]{64}$/)
    assert.ok(s.bytes > 0)
    assert.equal(s.modified, 'Tue, 17 Nov 2026 02:51:17 GMT')
  }
  assert.ok(!Number.isNaN(Date.parse(about.built)))
})

test('a check that fails stops the build: it writes no file, and leaves one built before as it was', async () => {
  const dir = tmp()
  const never = { name: 'never', run: () => 'no' }
  await assert.rejects(buildFixture(sources, { dir, checks: [never] }), /never: no/)
  assert.deepEqual(readdirSync(dir), [])
  const passed: string[] = []
  await buildFixture(sources, { dir, checks: [{ name: 'always', run: (p) => (p.find('monterrey').length ? null : 'none') }], log: (l) => passed.push(l) })
  assert.ok(passed.some((l) => l.startsWith('1 checks passed')))
  const was = readFileSync(join(dir, 'places.sqlite'))
  await assert.rejects(buildFixture(sources, { dir, checks: [never] }), /never: no/)
  assert.deepEqual(readdirSync(dir), ['places.sqlite'])
  assert.ok(readFileSync(join(dir, 'places.sqlite')).equals(was))
})

test('a busy source is asked again after the wait it asks for; a missing one stops the build', async () => {
  sources.busy.add('/geonames/dump/countryInfo.txt')
  const lines: string[] = []
  await buildFixture(sources, { log: (l) => lines.push(l) })
  assert.ok(lines.some((l) => /countryInfo\.txt answered 429; asking again in 0 seconds/.test(l)))
  await assert.rejects(buildFixture({ ...sources, geonames: `${sources.geonames}/gone` }), /answered 404/)
})

test('the zip: its file, deflated or stored; one it lacks, whose CRC-32 or size does not match, or that is cut short, stops the build', () => {
  const data = new TextEncoder().encode('Monterrey\tand the rest\n'.repeat(50))
  assert.deepEqual(unzip(zip('cities500.txt', data), 'cities500.txt'), Buffer.from(data))
  assert.deepEqual(unzip(zip('cities500.txt', data, 0), 'cities500.txt'), Buffer.from(data))
  assert.throws(() => unzip(zip('readme.txt', data), 'cities500.txt'), /the zip holds no cities500\.txt/)
  const crc = zip('cities500.txt', data)
  crc.writeUInt32LE((crc.readUInt32LE(crc.length - 22 - 46 - 13 + 16) ^ 1) >>> 0, crc.length - 22 - 46 - 13 + 16)
  assert.throws(() => unzip(crc, 'cities500.txt'), /CRC-32 or a size that does not match/)
  const whole = zip('cities500.txt', data)
  assert.throws(() => unzip(whole.subarray(0, whole.length - 10), 'cities500.txt'), /the zip has no directory/)
  assert.throws(() => unzip(Buffer.concat([whole.subarray(0, 40), whole.subarray(whole.length - 22 - 46 - 13)]), 'cities500.txt'), /the zip/)
})

test('words match the start of words in the name and the context, whatever their accents and capitals', () => {
  assert.equal(first('SAN NICOLAS').name, 'San Nicolás de los Garza')
  assert.equal(first('chamberi').name, 'Chamberí')
  assert.equal(first('nicol').name, 'San Nicolás de los Garza', 'the start of a word')
  assert.deepEqual(places.find('icolas'), [], 'never its middle')
  assert.deepEqual(named(places.find('madrid colombia')), ['Madrid | Cundinamarca, Colombia'], 'its name and its context together')
  assert.deepEqual(places.find('madrid tokyo'), [], 'every word must match')
})

test('in every script: a word with vowel signs is one word, and accents that are not Latin fold too', () => {
  assert.equal(first('ঢাকা').name, 'ঢাকা')
  assert.equal(first('ঢাকা').caption, 'ঢাকা, Dhaka Division')
  assert.equal(first('กรุงเทพ').name, 'กรุงเทพมหานคร', 'the start of a word in Thai')
  assert.equal(first('αθηνα').name, 'Αθήνα', 'typed without its accent')
  assert.equal(first('ΑΘΉΝΑ').name, 'Αθήνα', 'in capitals')
  // A Greek word typed in capitals lowers to a last ς: either sigma folds to σ.
  assert.deepEqual(words('ΠΕΙΡΑΙΑΣ'), ['πειραιασ'])
  assert.deepEqual(words('Πειραιάς'), words('πειραιασ'))
})

test('many words: begun or whole, in any order, each once, and a word that starts another counts as that one', () => {
  assert.equal(first('s n d l g').name, 'San Nicolás de los Garza')
  assert.equal(first('garza los de nicolas san').name, 'San Nicolás de los Garza')
  assert.equal(first('sa san s nicolás').name, 'San Nicolás de los Garza', 'sa and s start san')
  assert.equal(first('san san san nicolas nicolas').name, 'San Nicolás de los Garza')
  assert.deepEqual(places.find('s n d l g x'), [], 'every word must match')
  assert.deepEqual(places.find(Array(50).fill('s').join(' ')).length, 8, 'one word typed 50 times')
  // The text search holds each text with a mark for each count of different words from 3: a question
  // of 5 different words reads only texts of 5 or more.
  assert.equal(marked('san nicolas de los garza nuevo leon mexico'), 'san nicolas de los garza nuevo leon mexico §3 §4 §5 §6 §7 §8')
  assert.equal(marked('pinar 1'), 'pinar 1')
  assert.equal(marked('a b a b'), 'a b a b')
})

test('each place found: its name, context, caption, point, radius and country, and nothing else', () => {
  assert.deepEqual(first('chamberi'), {
    name: 'Chamberí',
    context: 'Provincia de Madrid, Madrid, Spain',
    caption: 'Chamberí, Madrid',
    lat: 40.434,
    lon: -3.7038,
    radiusKm: 3,
    country: 'ES',
  })
})

test('every caption is one line that starts with the name shown and stands alone', () => {
  const all = [
    ...['madrid', 'monterrey', 'münchen', '東京', 'pinar', 'matei', 'ciudad de mexico', 'roma', 'wien'].flatMap((q) => places.find(q)),
    ...[[25.66, -100.37], [-16.69, -179.99], [89.99, 0], [-17.3, 178.4]].flatMap(([lat, lon]) => places.nearest({ lat: lat!, lon: lon! })),
  ]
  assert.ok(all.length > 40)
  for (const p of all) assert.ok(/^[^\r\n]*\S[^\r\n]*$/.test(p.caption) && p.caption.startsWith(p.name), JSON.stringify(p))
  assert.equal(first('chamberi').caption, 'Chamberí, Madrid', 'a city section, with its city')
  assert.equal(first('shibuya').caption, 'Shibuya, Tokyo')
  assert.equal(first('barrio solo').caption, 'Barrio Solo, Northern', 'a section with no city, with its state')
  assert.equal(first('monterrey').caption, 'Monterrey, Nuevo León', 'a town, with its state')
  assert.equal(first('levuka').caption, 'Levuka, Fiji', 'a town with no state, with its country')
  assert.equal(first('mexico city').caption, 'Mexico City, Mexico', 'a name the same as its state goes with its country')
  assert.equal(first('vienna').caption, 'Vienna, Austria')
})

test("another name stands alone past a state that bears the place's own name: Wien, Austria, never Wien, Vienna", () => {
  assert.equal(first('wien').caption, 'Wien, Austria')
  assert.equal(first('東京').caption, '東京, Japan')
  assert.equal(first('ciudad de mexico').caption, 'Ciudad de México, Mexico')
  assert.equal(first('cdmx').caption, 'CDMX, Mexico')
  assert.equal(first('münchen').caption, 'München, Bavaria', 'a state that is neither name stays')
  assert.equal(first('roma').caption, 'Roma, Lazio')
  assert.equal(alone('Wien', 'Vienna', 'Vienna\nAustria'), 'Wien, Austria')
  assert.equal(alone('Vienna', 'Vienna', 'Vienna\nAustria'), 'Vienna, Austria')
  assert.equal(alone('Bécs', 'Vienna', 'Bécs\nVienna'), 'Bécs', 'every part either name: the name alone')
})

test('another name, in any language or script, finds its place, and is the name shown', () => {
  assert.deepEqual(named(places.find('münchen')), ['München | Upper Bavaria, Bavaria, Germany', 'Ottobrunn bei München | Upper Bavaria, Bavaria, Germany'])
  assert.equal(first('MÜNCHEN').name, 'München', 'as typed, but for capitals')
  assert.equal(first('munchen').name, 'München', 'typed without its accent, shown as GeoNames spells it, though it also holds Munchen')
  assert.equal(first('muenchen').name, 'Muenchen')
  assert.equal(first('monaco').name, 'Monaco di Baviera', 'part of a name')
  assert.equal(first('muc').name, 'MUC')
  assert.deepEqual(named(places.find('roma')), ['Roma | Città metropolitana di Roma Capitale, Lazio, Italy', 'La Romana | Dominican Republic', 'Roma | Lesotho'], 'a whole name before one that only starts so; Roma, the spelling two towns use, not Róma or the machine spelling roma')
  assert.equal(first('rom').name, 'Rome', 'its own name matched, as the start of a word, so its own name is shown')
  assert.equal(first('東京').name, '東京')
  assert.equal(first('ciudad de mexico').name, 'Ciudad de México', 'with its accent, though GeoNames holds Ciudad de Mexico too')
  assert.equal(first('CIUDAD DE MÉXICO').name, 'Ciudad de México')
})

test('the other name shown: as GeoNames spells it, the spelling more towns use, then the one with accents', () => {
  const pick = (q: string, names: Array<[string, number]>) => closest(q, names.map(([name, uses]) => ({ name, uses })))
  assert.equal(pick('roma', [['Róma', 1], ['roma', 80], ['Roma', 300]]), 'Roma', 'capitals before a machine spelling, then the spelling more towns use')
  assert.equal(pick('ciudad de mexico', [['Ciudad de Mexico', 1], ['Ciudad de México', 1]]), 'Ciudad de México', 'as many towns: the one with accents')
  assert.equal(pick('munchen', [['München', 1], ['Munchen', 3]]), 'Munchen', 'more towns use it')
  assert.equal(pick('mona', [['Monaco di Baviera', 1], ['Monacu', 1]]), 'Monacu', 'neither typed whole: the shorter')
})

test('its own name before another, when both are typed whole and the rest is equal; another name is matched alone, not with the context', () => {
  assert.deepEqual(named(places.find('aldea')), ['Aldea | Villaflores, Chiapas, Mexico', 'Aldea | Villaflores, Chiapas, Mexico'])
  const [own, other] = places.find('aldea')
  assert.deepEqual([own!.lat, other!.lat], [16.2, 16.3], 'Aldea itself, then Pueblo by its other name, though Pueblo has more people')
  assert.deepEqual(named(places.find('münchen germany')), ['Ottobrunn bei München | Upper Bavaria, Bavaria, Germany'])
})

test('the order: a match in a name first, a place of 200,000 or more, then the whole name typed, then bigger, then by name; at most 8', () => {
  assert.deepEqual(named(places.find('monterrey')), ['Monterrey | Nuevo León, Mexico', 'Monterrey | Villaflores, Chiapas, Mexico'])
  assert.deepEqual(named(places.find('del valle')), ['Colonia del Valle | Mexico City, Mexico', 'Sant Cugat del Vallès | Província de Barcelona, Catalonia, Spain'])
  assert.deepEqual(named(places.find('madrid')), ['Madrid | Provincia de Madrid, Spain', 'Madrid | Cundinamarca, Colombia', 'Chamberí | Provincia de Madrid, Madrid, Spain'])
  assert.deepEqual(places.find('pinar').map((p) => p.name), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Pinar ${n}`))
})

test('too few letters, in all the words together, or too many characters find nothing', () => {
  for (const q of ['', 's', 's, .', 'a'.repeat(101)]) assert.deepEqual(places.find(q), [], q)
  assert.ok(places.find('ma').length > 0, 'two letters are enough')
  assert.ok(places.find('m d').length > 0, 'two letters in two words are enough too')
})

test('nearest: up to 8 places nearest a point, nearest first, places at one point by band, people and name; across 180 degrees and from a pole; none past 30 degrees of arc', () => {
  assert.deepEqual(named(places.nearest({ lat: 25.66, lon: -100.37 })).slice(0, 3), ['San Pedro Garza García | Nuevo León, Mexico', 'Monterrey | Nuevo León, Mexico', 'San Nicolás de los Garza | Nuevo León, Mexico'])
  assert.deepEqual(places.nearest({ lat: -29.9, lon: 28.4 }).map((p) => p.name), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Pinar ${n}`))
  assert.equal(places.nearest({ lat: -16.69, lon: -179.99 })[0]!.name, 'Matei', 'across 180 degrees')
  assert.deepEqual(places.nearest({ lat: 89.99, lon: 0 }).map((p) => p.name), ['Barrio Norte', 'Villa Polar'], 'from the pole, all within 30 degrees')
  // Levuka, at -17.68, 178.83: 29.92 degrees south of it, and 30.12.
  assert.equal(Math.round(FAR_KM), 3336, '30 degrees of arc')
  assert.deepEqual(places.nearest({ lat: -47.6, lon: 178.83 }).map((p) => p.name), ['Levuka'])
  assert.deepEqual(places.nearest({ lat: -47.8, lon: 178.83 }), [], 'no town within 30 degrees')
  assert.equal(places.caption({ lat: -47.8, lon: 178.83, radiusKm: 5 }), null)
  assert.deepEqual(places.nearest({ lat: -90, lon: 0 }), [])
  assert.deepEqual(places.nearest({ lat: 91, lon: 0 }), [], 'off the globe')
  assert.deepEqual(places.nearest({ lat: Number.NaN, lon: 0 }), [])
})

const R = 6371.0088, RAD = Math.PI / 180
const km = (lat1: number, lon1: number, lat2: number, lon2: number) =>
  2 * R * Math.asin(Math.sqrt(Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2))

test('nearest gives what reading every place gives: the 8 nearest within 30 degrees, then by id, from every point of a 3 degree grid and every town', () => {
  const points: Array<[number, number]> = kept.map((p) => [p.lat, p.lon])
  for (let lat = -90; lat <= 90; lat += 3) for (let lon = -180; lon <= 180; lon += 3) points.push([lat, lon])
  for (const [lat, lon] of points) {
    const [a, b] = [Math.round(lat * 100) / 100, Math.round(lon * 100) / 100]
    const all = kept
      .map((p) => ({ p, d: km(a, b, p.lat, p.lon) }))
      .filter((x) => x.d <= FAR_KM)
      .sort((x, y) => x.d - y.d || x.p.id - y.p.id)
      .slice(0, 8)
    assert.deepEqual(named(places.nearest({ lat, lon })), all.map((x) => `${x.p.name} | ${x.p.context}`), `${lat}, ${lon}`)
  }
})

test("a box's fewest km: none inside it, along a meridian north or south, across 180 degrees, and never more than to any of its points", () => {
  assert.equal(kmToBox(10, 10, 0, 20, 0, 20), 0)
  assert.ok(Math.abs(kmToBox(30, 10, 0, 20, 0, 20) - 10 * RAD * R) < 1e-9)
  assert.ok(Math.abs(kmToBox(0, 179.5, -1, 1, -180, -179) - km(0, 179.5, 0, -180)) < 1e-6, 'across 180 degrees')
  assert.ok(Math.abs(kmToBox(60, 0, 50, 70, 90, 100) - km(60, 0, 70, 90)) < 1e-6, 'past 90 degrees east, its nearest is a corner nearer the pole')
  // Squares of a quadtree at random: never more than to a point of a 21 by 21 grid over each, and
  // never less than to the nearest of them by more than the grid's step.
  let seed = 3
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed / 2 ** 31)
  for (let i = 0; i < 2000; i++) {
    const level = 1 + Math.floor(random() * 10), side = 2 ** level
    const x = Math.floor(random() * side), y = Math.floor(random() * side)
    const [west, east, south, north] = [-180 + (x * 360) / side, -180 + ((x + 1) * 360) / side, -90 + (y * 180) / side, -90 + ((y + 1) * 180) / side]
    const [lat, lon] = [random() * 180 - 90, random() * 360 - 180]
    const bound = kmToBox(lat, lon, south, north, west, east)
    let fewest = Infinity
    for (let j = 0; j <= 20; j++) for (let k = 0; k <= 20; k++) fewest = Math.min(fewest, km(lat, lon, south + ((north - south) * j) / 20, west + ((east - west) * k) / 20))
    assert.ok(bound <= fewest + 1e-6, `${lat}, ${lon} to ${south}..${north}, ${west}..${east}`)
    assert.ok(bound >= fewest - km(south, west, south + (north - south) / 20, west + (east - west) / 20) - 1e-6, `${lat}, ${lon} to ${south}..${north}, ${west}..${east}`)
  }
})

test('every point is rounded to two decimals before it is used', () => {
  assert.deepEqual(places.nearest({ lat: 25.664, lon: -100.374 }), places.nearest({ lat: 25.66, lon: -100.37 }))
  assert.deepEqual(places.nearest({ lat: 25.656, lon: -100.366 }), places.nearest({ lat: 25.66, lon: -100.37 }))
})

test("of the names for a point, nearest first, the first whose size times 5 reaches the circle's, else the nearest", () => {
  const answers = [
    { caption: 'Chamberí, Madrid', radiusKm: 1 },
    { caption: 'Retiro, Madrid', radiusKm: 3 },
    { caption: 'Madrid, Spain', radiusKm: 10 },
  ]
  assert.equal(captionOf(answers, 0), 'Chamberí, Madrid')
  assert.equal(captionOf(answers, 5), 'Chamberí, Madrid')
  assert.equal(captionOf(answers, 6), 'Retiro, Madrid')
  assert.equal(captionOf(answers, 50), 'Madrid, Spain')
  assert.equal(captionOf(answers, 51), 'Chamberí, Madrid')
  assert.equal(captionOf([], 5), null)
})

test("the two answers: Where gives the first place's point, its radius by its size and its caption; a circle's name; a missing file stops whoever opens it", () => {
  assert.deepEqual(places.where('chamberi'), { lat: 40.434, lon: -3.7038, radiusKm: 3, name: 'Chamberí, Madrid' })
  assert.deepEqual(places.where('wien'), { lat: 48.2085, lon: 16.3721, radiusKm: 10, name: 'Wien, Austria' })
  assert.equal(places.where('zzzz'), null)
  assert.equal(places.where('s'), null)
  assert.equal(places.caption({ lat: 40.43, lon: -3.7, radiusKm: 5 }), 'Chamberí, Madrid', 'the nearest, big enough')
  assert.equal(places.caption({ lat: 40.43, lon: -3.7, radiusKm: 20 }), 'Madrid, Spain', 'Chamberí is nearer, but only Madrid is big enough')
  assert.equal(places.caption({ lat: 40.43, lon: -3.7, radiusKm: 0 }), 'Chamberí, Madrid', 'an exact spot')
  for (const circle of [{ lat: 91, lon: 0, radiusKm: 1 }, { lat: 40.43, lon: -3.7, radiusKm: -1 }, { lat: 40.43, lon: -3.7, radiusKm: Number.NaN }, { lat: 40.43, lon: -3.7, radiusKm: Infinity }])
    assert.equal(places.caption(circle), null, JSON.stringify(circle))
  const missing = join(tmp(), 'places.sqlite')
  assert.throws(() => openPlaces(missing), new RegExp(`${missing.replaceAll('/', '\\/')} is missing: npm run places makes it`))
})

test('the file is opened read-only and stays as it was', () => {
  const was = readFileSync(file)
  places.find('madrid')
  places.nearest({ lat: 40.42, lon: -3.7 })
  assert.throws(() => places.db.exec("insert into about (key, value) values ('who', '\"me\"')"), /readonly/)
  assert.ok(readFileSync(file).equals(was))
})
