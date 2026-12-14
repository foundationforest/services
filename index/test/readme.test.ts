// This README says what the code does: its What it keeps names every table and every column of a
// new file; its why tables are count.ts's and listings.ts's, in order; its API is api.ts's routes; its choices are
// choices.ts's, and its place names' places.ts's, with the one place a listing holds at most at the
// pinned shapes; its lists are lists/'s; its settings are main.ts's; and it, like the code, keeps to
// the words this directory uses.

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { TRUST } from '../src/trust.ts'
import { ROUTES } from '../src/api.ts'
import { CHOICES } from '../src/choices.ts'
import { FOLDER_WHYS, PROOF_WHYS } from '../src/count.ts'
import { CONNECTION_WHYS, FEEDBACK_WHYS, HANDSHAKE_SAYS } from '../src/feedback.ts'
import { Index } from '../src/index.ts'
import { LISTING_WHYS } from '../src/listings.ts'
import { readLists } from '../src/lists.ts'
import { BANDS, FAR_KM, MAX, MAX_LENGTH, MIN_LETTERS, NEAR_KM } from '../src/places.ts'
import { LISTED, PINNED, samplePlaces, scratch, testSecret } from './world.ts'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A section's tables, each line its cells, the header left out: the first table, or the nth. */
const table = (heading: string, nth = 0) => {
  const section = readme.split(`\n${heading}\n`)[1]!.split('\n## ')[0]!.split('\n### ')[0]!
  const tables = section.split(/\n\n+/).filter((block) => block.startsWith('|'))
  return tables[nth]!
    .split('\n')
    .filter((l) => l.startsWith('|') && !l.startsWith('|---'))
    .slice(1)
    .map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()))
}
const quoted = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)

test('what it keeps: every table of a new file, and every column of each, named once', async () => {
  const index = new Index({ secret: testSecret, dataDir: scratch(), lists: { hosts: ['https://host.example'], verifiers: LISTED }, url: 'https://index.test', log: () => {}, places: await samplePlaces() })
  // The words index's own tables, words_*, are SQLite's: the README names them with it.
  const made = new Map(
    index.store
      .all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'words_%' ORDER BY name")
      .map((r) => [String(r.name), index.store.all(`PRAGMA table_info(${String(r.name)})`).map((c) => String(c.name)).sort()]),
  )
  assert.deepEqual(
    index.store.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'words_%'").map((r) => String(r.name).slice('words_'.length)).sort(),
    ['config', 'data', 'docsize', 'idx'],
  )
  await index.close()
  const said = table('### What it keeps')
  assert.deepEqual(said.map(([name]) => quoted(name!)[0]).sort(), [...made.keys()].sort())
  for (const [name, what] of said) assert.deepEqual([...new Set(quoted(what!))].sort(), made.get(quoted(name!)[0]!), name)
})

test('why a folder or a proof does not count, and why a listing is not listed: in the order the code checks', () => {
  assert.deepEqual(table('### Which folders count', 0).map(([why]) => quoted(why!)[0]), [...FOLDER_WHYS])
  assert.deepEqual(table('### Which folders count', 1).map(([why]) => quoted(why!)[0]), [...PROOF_WHYS])
  assert.deepEqual(table('### Which listings are listed').map(([why]) => quoted(why!)[0]), [...LISTING_WHYS])
})

test('why a review, a report or a connection does not count, and what a handshake that does not hold says: in the order the code checks', () => {
  const said = table('### Reviews, reports and connections', 0)
  assert.deepEqual(said.map(([why]) => quoted(why!)[0]), [...FEEDBACK_WHYS])
  // A report skips a review's score and listing.
  assert.ok(said.every(([, , review]) => review === 'yes'))
  assert.deepEqual(said.filter(([, , , report]) => report !== 'yes').map(([why]) => quoted(why!)[0]), ['score', 'listing'])
  assert.deepEqual(table('### Reviews, reports and connections', 1).map(([why]) => quoted(why!)[0]), [...CONNECTION_WHYS])
  const handshake = readme.split('\n### The handshake\n')[1]!.split('\n### ')[0]!.replace(/\s+/g, ' ')
  assert.deepEqual(quoted(handshake).filter((q) => q.startsWith('it')), Object.values(HANDSHAKE_SAYS))
})

test('its API is every route it answers, and no other', () => {
  assert.deepEqual(table('## Its API').map(([request]) => quoted(request!)[0]), [...ROUTES])
})

test('its choices are trust.ts and choices.ts\'s', () => {
  for (const [nth, choices] of [CHOICES, TRUST].entries()) {
    const said = new Map(table('### Its choices', nth).map(([, key, value]) => [quoted(key!)[0]!, value!]))
    assert.deepEqual([...said.keys()].sort(), Object.keys(choices).sort())
    for (const [key, value] of Object.entries(choices)) assert.equal(Number(/[\d,]+(\.\d+)?/.exec(said.get(key)!)![0].replaceAll(',', '')), value, key)
  }
})

test("its place names' bands and choices are places.ts's", () => {
  assert.deepEqual(
    table('### Place names', 1).map(([people, radius]) => [Number(people!.replaceAll(',', '')), Number(radius!.replace(/ km$/, ''))]),
    BANDS.map((b) => [b.people, b.km]),
  )
  const said = new Map(table('### Its place names').map(([, key, value]) => [quoted(key!)[0]!, Number(/[\d,]+/.exec(value!)![0].replaceAll(',', ''))]))
  assert.deepEqual(said, new Map([['MAX', MAX], ['MIN_LETTERS', MIN_LETTERS], ['MAX_LENGTH', MAX_LENGTH], ['NEAR_KM', NEAR_KM], ['FAR_KM', Math.round(FAR_KM)]]))
})

test('at the pinned shapes a listing holds one place at most, so a page of search names 21 at most, as Place names says', () => {
  for (const m of PINNED.shapes.directory.markets)
    for (const r of m.roles) {
      const places = PINNED.fields(`${m.name}/${r.role}`)!.filter((f) => f.type === 'place')
      assert.ok(places.length <= 1 && places.every((f) => !f.several), `${m.name}/${r.role}`)
    }
  assert.match(readme, /At the pinned shapes a listing holds one place at most, so 21 at most/)
})

test('its lists are lists/\'s, and its settings main.ts\'s', () => {
  const lists = readLists()
  const section = readme.split('\n### Its lists\n')[1]!.split('\n### ')[0]!
  for (const host of lists.hosts) assert.ok(section.includes(`\`${host}\``), host)
  for (const v of lists.verifiers) {
    assert.ok(section.includes(`\`${v.key.slice(0, 8)}…${v.key.slice(-4)}\`, at ${v.confidence}`), v.key)
    assert.ok(section.includes(`\`${v.name}\``), v.name)
  }
  const env = new Set([...read('../src/main.ts').matchAll(/env\.([A-Z_]+)/g)].map((m) => m[1]!))
  assert.deepEqual(table('### Settings').map(([name]) => quoted(name!)[0]).sort(), [...env].sort())
})

test('the README and the code keep to this directory\'s words', () => {
  const files = [
    readme,
    ...readdirSync(new URL('../src/', import.meta.url)).map((f) => read(`../src/${f}`)),
    ...readdirSync(new URL('./', import.meta.url))
      .filter((f) => f !== 'readme.test.ts')
      .map((f) => read(`./${f}`)),
  ]
  for (const text of files) {
    // Node's own names keep theirs: AddressInfo, server.address(), a lookup's address.
    const prose = text.replace(/network\s+(\/\/\s+)?address(es)?|AddressInfo|LookupAddress|\.address\b/g, '')
    assert.doesNotMatch(prose, /\baddress|\bstamp|\bvouch|\binbox|\btaps?\b|—/i)
  }
})
