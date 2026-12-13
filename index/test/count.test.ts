// Counting per path: a folder is viewed again only where it changed, and that gives what one whole
// count of the same entries gives, whatever order they come in.

import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { after, test } from 'node:test'
import { type Body, type Entry, MAX_FUTURE_MS, entry, listKey, lockedEntry, profileEntry, readEntry } from '@foundationforest/hosts'
import { folderKey } from '@foundationforest/keys'
import { loadShapes } from '@foundationforest/shapes'
import { VERIFICATION_VERSION } from '@foundationforest/verifiers'
import type { Index } from '../src/index.ts'
import { CHECKOUT, Pinned } from '../src/listings.ts'
import { PROOFS } from '../src/paths.ts'
import { another, answer, fakeHost, fieldOf, id, ownProof, pagesOf, person, profileOf, roleAsking, rows, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
const NOW = 10_000_000
const now = () => NOW
const OFFER = roleAsking(['text', 'choice'])
const text = fieldOf(OFFER.label, 'text')
const choice = fieldOf(OFFER.label, 'choice')

/** Every table a count writes, and the words index's rows, as plain values. */
const TABLES = ['entries', 'seen', 'folders', 'proofs', 'touched', 'touched_at', 'listings', 'filters', 'tally']
const tables = (index: Index) => ({
  ...Object.fromEntries(TABLES.map((table) => [table, rows(index, table, ['cursor'])])),
  words: index.store.all('SELECT rowid FROM words ORDER BY rowid').map((r) => Number(r.rowid)),
})

test('a new listing in a folder of a thousand views two entries, the profile entry and it; a listing written again, its path\'s two', async (t) => {
  const a = await person(80, OFFER.label)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  const viewed = new Map<string, number>()
  const { index } = await startIndex([host.url], { now, afterCount: (folder, n) => viewed.set(folder, n) })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  served.push(profileOf(a, [host.url], T), await ownProof(a, T))
  for (let i = 0; i < 1000; i++) served.push(entry(a.writer, `listing/l${i}`, { [text.name]: `listing ${i}` }, T + i))
  await index.pass()
  assert.equal(viewed.get(a.folder), 1002)
  assert.equal(Number(index.store.get('SELECT count(*) AS n FROM listings WHERE listed = 1')!.n), 1000)

  viewed.clear()
  served.push(entry(a.writer, 'listing/new', { [text.name]: 'a new listing' }, T + 2000))
  await index.pass()
  assert.equal(viewed.get(a.folder), 2)
  viewed.clear()
  served.push(entry(a.writer, 'listing/l7', { [text.name]: 'listing 7, written again' }, T + 2001))
  await index.pass()
  assert.equal(viewed.get(a.folder), 3)
  assert.equal(String(index.store.get("SELECT entry FROM listings WHERE id = 'l7'")!.entry), served.at(-1)!.id)
  assert.equal(Number(index.store.get('SELECT count(*) AS n FROM entries')!.n), 1003)
})

test('a stop in the middle of a whole count writes nothing of it; the next start counts it whole', async (t) => {
  // Two folders: the first small, the second with more paths than one view takes.
  const people = [await person(81, OFFER.label), await person(82, OFFER.label)].sort((x, y) => (x.folder < y.folder ? -1 : 1))
  const [small, big] = people as [(typeof people)[0], (typeof people)[0]]
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  t.after(() => host.server.close())
  for (const p of [small, big]) served.push(profileOf(p, [host.url], T), await ownProof(p, T))
  for (let i = 0; i < 120; i++) served.push(entry(big.writer, `listing/l${i}`, { [text.name]: `listing ${i}` }, T + i))

  // Once the small folder is counted, a stop lands two turns later: inside the big folder's count, after its first view.
  const dataDir = scratch()
  const counted: string[] = []
  const first: { index?: Index; stopped?: Promise<void> } = {}
  const started = await startIndex([host.url], {
    dataDir,
    now,
    afterCount: (folder) => {
      counted.push(folder)
      if (folder === small.folder) setImmediate(() => setImmediate(() => (first.stopped = first.index!.close())))
    },
  })
  first.index = started.index
  await started.index.pass()
  await nextTurn()
  await first.stopped
  assert.deepEqual(counted, [small.folder])

  const reopened = await startIndex([host.url], { dataDir, now })
  t.after(() => reopened.index.close())
  assert.deepEqual(rows(reopened.index, 'touched'), [{ folder: big.folder }])
  assert.deepEqual(rows(reopened.index, 'listings'), [])
  await reopened.index.pass()
  const clean = await startIndex([host.url], { now })
  t.after(() => clean.index.close())
  await clean.index.pass()
  assert.deepEqual(tables(reopened.index), tables(clean.index))
  assert.equal(rows(clean.index, 'listings').length, 120)
})

/** A random order that a seed gives, the same each run. */
function shuffled<T>(items: T[], seed: number): T[] {
  const out = [...items]
  let s = seed
  const random = () => {
    s = (s + 0x6d2b79f5) | 0
    let x = Math.imul(s ^ (s >>> 15), 1 | s)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** The same entry with one byte of its signature changed. */
function badSignature(e: Entry): Entry {
  const bytes = e.bytes.slice()
  bytes[bytes.length - 1]! ^= 1
  return readEntry(bytes)
}

/**
 * A host that serves what it has been given, one entry a page, and while it is not done, fails at the
 * end of what it has, so the index never reads to the end of its feed till the test says; once done,
 * it serves all it has on one page.
 */
async function growingHost() {
  const state = { served: [] as Entry[], done: false }
  const host = await fakeHost((after) => (state.done ? pagesOf(state.served)(after) : after >= state.served.length ? { cursor: after, bytes: new Uint8Array(), status: 503 } : pagesOf(state.served, 1)(after)))
  return { ...host, state }
}

test('entries counted per path as they come, in any order, give the rows whole counts give, and one whole count of them all', async (t) => {
  const p = await person(83, OFFER.label)
  const [k2, k3] = [await another(p), await another(p)]
  const named = await growingHost()
  const unnamed = await growingHost()
  t.after(() => {
    named.server.close()
    unnamed.server.close()
  })
  const key = await folderKey(p.main.secret, 1)
  const ahead = NOW + MAX_FUTURE_MS
  const listing = (writer: typeof p.writer, at: string, body: Body | null, time: number) => entry(writer, `listing/${at}`, body, time)
  const fits = (words: string) => ({ [text.name]: words, [choice.name]: answer(choice, choice.choices![0]!.value) }) as Body
  const ended = { ...listKey(p.key, p.writer.id, ['write']), end: T + 50 } as unknown as Body
  const forNamed: Entry[] = [
    // Two profile entries, the newer ending p's key and listing k2; a third, ahead of the clock, waits.
    profileOf(p, [named.url], T, { folderKey: 1 }),
    profileOf(p, [named.url], T + 100, { folderKey: 1, keys: [ended, listKey(k2.key, k2.id, ['write']) as unknown as Body] }),
    profileOf(p, [named.url], ahead + 2000, { folderKey: 1 }),
    // A proof that holds, and one under the other listed key that does not.
    await ownProof(p, T + 1),
    entry(p.writer, PROOFS + id.key, { name: 'verifier.test', profileId: p.profileId, version: VERIFICATION_VERSION, proof: { not: 'a proof' } }, T + 2),
    // Listings: one that fits; one by the key after it ended; one by k2, listed only later; one by
    // k3, never listed; one that does not fit; a locked one; one written and then deleted; a forged
    // one; one ahead of the clock.
    listing(p.writer, 'one', fits('the first'), T + 3),
    listing(p.writer, 'ten', fits('after the key ended'), T + 60),
    listing(k2.writer, 'two', fits('by a key listed later'), T + 20),
    listing(k3.writer, 'three', fits('by a key never listed'), T + 21),
    listing(p.writer, 'four', { [choice.name]: 'no such value' }, T + 22),
    await lockedEntry(k2.writer, 'listing/five', fits('locked'), T + 23, { count: 1, key }),
    listing(k2.writer, 'six', fits('deleted'), T + 24),
    listing(k2.writer, 'six', null, T + 25),
    badSignature(listing(k2.writer, 'seven', fits('forged'), T + 26)),
    listing(k2.writer, 'eight', fits('ahead of the clock'), ahead + 1000),
  ]
  // A host the folder does not name: a copy of a listing, and one of its own.
  const forUnnamed = [forNamed[5]!, listing(p.writer, 'nine', fits('from a host not named'), T + 27)]
  const hosts = [named.url, unnamed.url]

  for (const seed of [1, 2, 3]) {
    named.state.served = []
    unnamed.state.served = []
    named.state.done = unnamed.state.done = false
    // Per path, as the index counts; and whole each time, as step 1 counted.
    const perPath = (await startIndex(hosts, { now })).index
    const whole = (await startIndex(hosts, { now })).index
    t.after(async () => {
      await perPath.close()
      await whole.close()
    })
    const step = async () => {
      await perPath.read()
      await perPath.count()
      await whole.read()
      whole.store.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM touched_at')
      await whole.count()
    }
    for (const [host, e] of shuffled([...forNamed.map((e) => [named, e] as const), ...forUnnamed.map((e) => [unnamed, e] as const)], seed)) {
      host.state.served.push(e)
      await step()
      assert.deepEqual(tables(perPath), tables(whole), `seed ${seed}, after ${e.fields.path}`)
    }
    named.state.done = unnamed.state.done = true
    await step()
    assert.deepEqual(tables(perPath), tables(whole), `seed ${seed}, at the end of the feeds`)

    // One whole count of every entry, read at once.
    const once = (await startIndex(hosts, { now })).index
    t.after(() => once.close())
    await once.pass()
    assert.deepEqual(tables(perPath), tables(once), `seed ${seed}, against one count`)
  }
  // Each kind of entry ends where it should.
  const last = (await startIndex(hosts, { now })).index
  t.after(() => last.close())
  await last.pass()
  assert.deepEqual(
    rows(last, 'listings')
      .map((r) => [r.id, r.listed, r.why])
      .sort(),
    [
      ['five', 0, 'locked'],
      ['four', 0, 'fits'],
      ['one', 1, null],
      ['two', 1, null],
    ],
  )
  const f = rows(last, 'folders')[0]!
  assert.deepEqual([f.counts, Number(f.due) > NOW], [1, true])
  assert.deepEqual(rows(last, 'proofs').map((r) => r.why), [null, 'proof'].sort())
})

test('a profile entry deleted after its listings counted takes them out; the index keeps no row of them', async (t) => {
  const p = await person(84, OFFER.label)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  const { index } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  served.push(profileOf(p, [host.url], T), await ownProof(p, T), entry(p.writer, 'listing/one', { [text.name]: 'one' }, T + 1))
  await index.pass()
  assert.equal(rows(index, 'tally').length, 1)
  served.push(profileEntry(p.main, null, T + 2))
  await index.pass()
  assert.deepEqual([rows(index, 'listings'), rows(index, 'filters'), rows(index, 'tally'), tables(index).words], [[], [], [], []])
})

test('when the shapes move, every listing is worked out again from the entries held, with nothing viewed', async (t) => {
  const p = await person(85, OFFER.label)
  const [first, second] = choice.choices!.map((c) => c.value)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  t.after(() => host.server.close())
  served.push(profileOf(p, [host.url], T), await ownProof(p, T))
  served.push(entry(p.writer, 'listing/first', { [choice.name]: answer(choice, first!) }, T + 1), entry(p.writer, 'listing/second', { [choice.name]: answer(choice, second!) }, T + 2))
  const dataDir = scratch()
  const before = (await startIndex([host.url], { dataDir, now })).index
  await before.pass()
  assert.deepEqual(rows(before, 'listings').map((r) => [r.id, r.listed]).sort(), [['first', 1], ['second', 1]])
  await before.close()

  // The same shapes, but for the first value of that choice, which the market no longer takes.
  const dir = scratch()
  for (const name of ['directory.json', 'labels.json', 'lists.json', 'markets']) cpSync(join(CHECKOUT, name), join(dir, name), { recursive: true })
  const file = join(dir, 'markets', `${OFFER.market}.json`)
  const market = JSON.parse(readFileSync(file, 'utf8'))
  const field = market.listing[choice.name]
  if (Array.isArray(field.values)) field.values = field.values.filter((v: string) => v !== first)
  else {
    const lists = JSON.parse(readFileSync(join(dir, 'lists.json'), 'utf8'))
    delete lists[field.values][first!]
    writeFileSync(join(dir, 'lists.json'), JSON.stringify(lists))
  }
  writeFileSync(file, JSON.stringify(market))
  const moved = new Pinned(loadShapes(dir), 'f'.repeat(40))

  const viewed: string[] = []
  const { index: after, url } = await startIndex([host.url], { dataDir, now, shapes: moved, afterCount: (folder) => viewed.push(folder) })
  t.after(() => after.close())
  assert.deepEqual(rows(after, 'shaped_with').map((r) => [r.shapes, r.n === null]), [['f'.repeat(40), false]])
  await after.count()
  assert.deepEqual(viewed, [])
  const listed = rows(after, 'listings').map((r) => [r.id, r.listed, r.why, r.says])
  assert.deepEqual(listed.sort(), [
    ['first', 0, 'fits', moved.shapes.checkEntry(OFFER.label, 'listing', { [choice.name]: answer(choice, first!) })],
    ['second', 1, null, null],
  ])
  assert.deepEqual(rows(after, 'shaped_with').map((r) => [r.shapes, r.n]), [['f'.repeat(40), null]])
  assert.equal((await (await fetch(`${url}/`)).json()).shapes, 'f'.repeat(40))
})
