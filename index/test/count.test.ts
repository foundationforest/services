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
import { PINNED, another, answer, face, fakeHost, fieldOf, get, id, ownProof, pagesOf, person, profileOf, roleAsking, rows, scratch, startIndex, stopCurve } from './world.ts'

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
      // Every path viewed again: as a folder never counted is.
      whole.store.run('INSERT OR IGNORE INTO touched (folder) SELECT folder FROM touched_at')
      whole.store.run('DELETE FROM folders WHERE folder IN (SELECT folder FROM touched)')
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
  // While the move is worked out, no commit is named: the listings come from both.
  assert.deepEqual(rows(after, 'shaped_with').map((r) => [r.shapes, r.at === null, JSON.parse(String(r.before))]), [['f'.repeat(40), false, [PINNED.commit]]])
  for (const path of ['/', '/v1/markets']) {
    const body = await (await fetch(url + path)).json()
    assert.deepEqual([body.shapes, body.shapesMove], [null, { to: 'f'.repeat(40), from: [PINNED.commit] }], path)
  }
  await after.count()
  assert.deepEqual(viewed, [])
  const listed = rows(after, 'listings').map((r) => [r.id, r.listed, r.why, r.says])
  assert.deepEqual(listed.sort(), [
    ['first', 0, 'fits', moved.shapes.checkEntry(OFFER.label, 'listing', { [choice.name]: answer(choice, first!) })],
    ['second', 1, null, null],
  ])
  assert.deepEqual(rows(after, 'shaped_with').map((r) => [r.shapes, r.at, r.before]), [['f'.repeat(40), null, '[]']])
  for (const path of ['/', '/v1/markets']) {
    const body = await (await fetch(url + path)).json()
    assert.deepEqual([body.shapes, body.shapesMove], ['f'.repeat(40), null], path)
  }
})

test('an entry from a host the profile entry does not name waits for that host\'s feed to end, and on while a profile entry ahead of the clock is held; a forged one is dropped', async (t) => {
  const p = await person(86, OFFER.label)
  let clock = NOW
  const named = await growingHost()
  const [b, c] = [await growingHost(), await growingHost()]
  t.after(() => [named, b, c].forEach((h) => h.server.close()))
  const { index, url } = await startIndex([named.url, b.url, c.url], { now: () => clock })
  t.after(() => index.close())
  const folder = async () => (await get(url, `/v1/folders/${p.folder}`)).body
  const at = (path: string) => rows(index, 'entries').filter((r) => r.path === path).map((r) => [r.host, r.id]).sort()

  // Written at two hosts before the folder names them: kept, with one line for both copies.
  const x = entry(p.writer, 'listing/x', { [text.name]: 'written before the folder moved' }, T + 2)
  named.state.served = [profileOf(p, [named.url], T), await ownProof(p, T + 1)]
  b.state.served = [x]
  c.state.served = [x]
  await index.pass()
  assert.deepEqual((await folder()).ignored, [{ entry: x.id, path: 'listing/x', why: 'unnamed' }])
  assert.deepEqual(at('listing/x'), [[b.url, x.id], [c.url, x.id]].sort())
  // Their feeds end with no profile entry naming them: it goes.
  b.state.done = c.state.done = true
  await index.pass()
  assert.deepEqual([at('listing/x'), (await folder()).ignored], [[], []])

  // A profile entry ahead of the clock, signed; a forged one, from a host the folder does not name; a new listing there.
  const ahead = profileOf(p, [named.url], NOW + 2 * MAX_FUTURE_MS)
  const forged = badSignature(profileOf(p, [named.url], NOW + 3 * MAX_FUTURE_MS))
  const y = entry(p.writer, 'listing/y', { [text.name]: 'written later' }, T + 3)
  named.state.served = [...named.state.served, ahead]
  b.state.served = [x, y, forged]
  await index.pass()
  // The forged one goes; the listing waits though its host's feed ended, while the signed one is held.
  assert.deepEqual(rows(index, 'entries').filter((r) => r.id === forged.id), [])
  assert.deepEqual((await folder()).ignored, [
    { entry: y.id, path: 'listing/y', why: 'unnamed' },
    { entry: ahead.id, path: 'profile', why: 'future' },
  ])
  // Its time come, the profile entry names one host still: what waited goes.
  clock = NOW + 2 * MAX_FUTURE_MS
  await index.pass()
  assert.deepEqual([at('listing/y'), (await folder()).profile.entry, (await folder()).ignored], [[], ahead.id, []])
})

test('a stop between two hosts loses nothing: at the count before a read, an entry whose key the profile entry held does not list waits for the read', async (t) => {
  const p = await person(99, OFFER.label)
  const k2 = await another(p)
  const [atA, atB]: Entry[][] = [[], []]
  // b's second page fails while it is down.
  let down = false
  const a = await fakeHost((after) => pagesOf(atA)(after))
  const b = await fakeHost((after) => (down && after >= 2 ? { cursor: after, bytes: new Uint8Array(), status: 500 } : pagesOf(atB, 2)(after)))
  t.after(() => [a, b].forEach((h) => h.server.close()))
  const hosts = [a.url, b.url]
  // a serves a listing by a second key, which only the newer profile entry lists, and that one is on b's second page.
  const proof = await ownProof(p, T + 1)
  const listing = entry(k2.writer, 'listing/l', { [text.name]: 'by the second key' }, T + 6)
  atA.push(profileOf(p, hosts, T), proof, listing)
  atB.push(profileOf(p, hosts, T), proof, profileOf(p, hosts, T + 5, { keys: [listKey(p.key, p.writer.id, ['write']), listKey(k2.key, k2.id, ['write'])] as unknown as Body[] }))
  const listed = async (url: string) => (await get(url, `/v1/listings/${p.folder}/l`)).body.listed

  // A pass never stopped reads both hosts, then counts: it is listed.
  const whole = await startIndex(hosts, { now })
  t.after(() => whole.index.close())
  await whole.index.pass()
  assert.equal(await listed(whole.url), true)

  // Stopped after b's first page: a was read to its end, the newer profile entry not yet.
  const dataDir = scratch()
  down = true
  const first = await startIndex(hosts, { dataDir, now })
  await first.index.read()
  await first.index.close()
  down = false
  const next = await startIndex(hosts, { dataDir, now })
  t.after(() => next.index.close())
  await next.index.pass()
  assert.equal(await listed(next.url), true)
  assert.deepEqual(rows(next.index, 'listings'), rows(whole.index, 'listings'))
  // What only waited for the read goes at the count after it, as ever: nothing stays marked.
  assert.deepEqual([rows(next.index, 'touched'), rows(next.index, 'touched_at')], [[], []])
})

test('an entry under a deleted profile entry waits for its host\'s feed to end: a folder started again can list it pages later', async (t) => {
  const p = await person(87, OFFER.label)
  const host = await growingHost()
  t.after(() => host.server.close())
  const { index, url } = await startIndex([host.url], { now })
  t.after(() => index.close())
  const proof = await ownProof(p, T + 1)
  const z = entry(p.writer, 'listing/z', { [text.name]: 'written after the delete' }, T + 3)
  host.state.served = [profileOf(p, [host.url], T), proof, profileEntry(p.main, null, T + 2), z]
  await index.pass()
  const f = (await get(url, `/v1/folders/${p.folder}`)).body
  assert.deepEqual([f.why, f.ignored], [
    'deleted',
    [
      { entry: z.id, path: 'listing/z', why: 'deleted' },
      { entry: proof.id, path: PROOFS + face.key, why: 'deleted' },
    ].sort((m, n) => (m.path < n.path ? -1 : 1)),
  ])
  // Started again, the profile entry later in the feed: what waited counts.
  host.state.served = [...host.state.served, profileOf(p, [host.url], T + 10)]
  host.state.done = true
  await index.pass()
  assert.deepEqual([(await get(url, `/v1/folders/${p.folder}`)).body.counts, (await get(url, `/v1/listings/${p.folder}/z`)).body.listed], [true, true])
})

test('a clock that steps back past the profile entry counted has the folder counted whole; what waits stays till that entry is due again', async (t) => {
  const p = await person(88, OFFER.label)
  let clock = NOW
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  t.after(() => host.server.close())
  const { index, url } = await startIndex([host.url], { now: () => clock })
  t.after(() => index.close())
  const p2 = profileOf(p, [host.url], NOW - 1000)
  served.push(profileOf(p, [host.url], T), await ownProof(p, T + 1), entry(p.writer, 'listing/x', { [text.name]: 'one' }, T + 2), p2)
  await index.pass()
  const folder = async () => (await get(url, `/v1/folders/${p.folder}`)).body
  assert.deepEqual([(await folder()).counts, (await folder()).profile.entry], [true, p2.id])

  // The clock steps back: the profile entry counted is ahead of it. A new listing touches one path, and the folder is counted whole.
  clock = NOW - 1000 - 2 * MAX_FUTURE_MS
  served.push(entry(p.writer, 'listing/y', { [text.name]: 'two' }, T + 3))
  await index.pass()
  const back = await folder()
  assert.deepEqual([back.counts, back.why, back.profile, back.proofs], [false, 'profile', null, []])
  assert.deepEqual(
    back.ignored.map((i: { path: string; why: string }) => [i.path, i.why]),
    [
      ['listing/x', 'unlisted'],
      ['listing/y', 'unlisted'],
      ['profile', 'future'],
      [PROOFS + face.key, 'unlisted'],
    ],
  )
  // The clock back where it was: it counts, with all that waited.
  clock = NOW
  await index.pass()
  assert.deepEqual([(await folder()).counts, (await get(url, '/v1/listings?folder=' + p.folder)).body.listings.length], [true, 2])
})

test('a profile entry that changes nothing the other paths turn on views none of them: a forged one, a copy from another host, the same keys again, a new label', async (t) => {
  const p = await person(89, OFFER.label)
  let [aServed, bServed]: Entry[][] = [[], []]
  const a = await fakeHost((after) => pagesOf(aServed)(after))
  const b = await fakeHost((after) => pagesOf(bServed)(after))
  t.after(() => [a, b].forEach((h) => h.server.close()))
  const viewed = new Map<string, number>()
  const { index, url } = await startIndex([a.url, b.url], { now, afterCount: (folder, n) => viewed.set(folder, n) })
  t.after(() => index.close())
  const p1 = profileOf(p, [a.url], T)
  aServed = [p1, await ownProof(p, T + 1), ...Array.from({ length: 10 }, (_, i) => entry(p.writer, `listing/l${i}`, { [text.name]: `listing ${i}` }, T + 2 + i))]
  await index.pass()
  assert.equal(viewed.get(p.folder), 12)
  const listed = async () => (await get(url, '/v1/listings?folder=' + p.folder)).body.listings.length

  // A forged profile entry from a host the folder does not name: its two profile entries viewed, nothing else; it goes.
  const forged = badSignature(profileOf(p, [b.url], T + 50))
  bServed = [forged]
  viewed.clear()
  await index.pass()
  assert.deepEqual([viewed.get(p.folder), rows(index, 'entries').some((r) => r.id === forged.id)], [2, false])
  // A copy of its profile entry from that host: kept, and the same.
  bServed = [forged, p1]
  viewed.clear()
  await index.pass()
  assert.deepEqual([viewed.get(p.folder), await listed()], [2, 10])
  // The same keys and hosts written again: three profile entries viewed; the older two go.
  aServed = [...aServed, profileOf(p, [a.url], T + 60)]
  viewed.clear()
  await index.pass()
  assert.deepEqual([viewed.get(p.folder), await listed(), (await get(url, `/v1/folders/${p.folder}`)).body.counts], [3, 10, true])
  // A new label: its proof is checked again for it, and no longer holds; its listings are worked out again, unviewed.
  aServed = [...aServed, profileOf(p, [a.url], T + 70, { label: OFFER.other })]
  viewed.clear()
  await index.pass()
  const f = (await get(url, `/v1/folders/${p.folder}`)).body
  assert.deepEqual([viewed.get(p.folder), f.why, f.proofs[0].why, await listed()], [2, 'unverified', 'proof', 0])
})

test('when the paths kept change, every host is read again from the start, every entry held as if served at the start', async (t) => {
  const p = await person(90, OFFER.label)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  t.after(() => host.server.close())
  served.push(profileOf(p, [host.url], T), entry(p.writer, 'listing/x', { [text.name]: 'one' }, T + 1))
  const dataDir = scratch()
  const first = (await startIndex([host.url], { dataDir, now })).index
  await first.pass()
  assert.deepEqual(rows(first, 'entries').map((r) => Number(r.cursor)), [2, 2])
  // As if read for other paths.
  first.store.run("UPDATE hosts SET paths = 'profile'")
  await first.close()
  const again = (await startIndex([host.url], { dataDir, now })).index
  t.after(() => again.close())
  assert.deepEqual([rows(again, 'entries').map((r) => Number(r.cursor)), rows(again, 'hosts').map((r) => Number(r.cursor))], [[0, 0], [0]])
})
