// Judging reviews and reports paced: a folder of many, each with a handshake, counted for the first
// time and flipped (its proof gone, then back), never holds a transaction past about TURN_MS, ends
// where one long transaction would, and goes on from where a stop left it. A folder of many listings
// the same, and from the moment it stops counting none of them shows as listed.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, entry } from '@foundationforest/hosts'
import { TURN_MS } from '../src/feedback.ts'
import type { Index } from '../src/index.ts'
import { PROOFS } from '../src/paths.ts'
import { type Person, face, fakeHost, fieldOf, get, handshake, ownProof, pagesOf, person, profileOf, roleAsking, rows, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
const NOW = T + 3_600_000
const M = roleAsking([])
const [seller, other, buyer] = await Promise.all([person(130, M.label), person(131, M.label), person(132, M.other)])
/** Reviews and reports the buyer's folder holds, each with a handshake: enough that one transaction for them all held requests for most of a second. */
const N = 400
// A folder of listings. Every person is made before the first test: a test registered after a wait here could miss the file's `after`.
const L = roleAsking(['text'])
const words = fieldOf(L.label, 'text')
const lister = await person(133, L.label)
// Two more folders of listings, in the order a count takes them.
const [early, late] = (await Promise.all([person(134, L.label), person(135, L.label)])).sort((a, b) => (a.folder < b.folder ? -1 : 1)) as [Person, Person]
const listing = (i: number) => entry(lister.writer, `listing/l${i}`, { [words.name]: `a thing number ${i} for sale in town` }, T + 10 + i)

/** What the index works out of them, as its tables keep it. */
const state = (index: Index) => ({
  feedback: rows(index, 'feedback'),
  reported: rows(index, 'reported'),
  links: rows(index, 'links'),
  folders: rows(index, 'folders'),
  left: [...rows(index, 'rejudge'), ...rows(index, 'touched_at'), ...rows(index, 'touched')],
})

/** Each transaction's length, in ms, from now on. */
function timed(index: Index): number[] {
  const took: number[] = []
  const tx = index.store.tx.bind(index.store)
  index.store.tx = <T>(fn: () => T): T => {
    const start = performance.now()
    try {
      return tx(fn)
    } finally {
      took.push(performance.now() - start)
    }
  }
  return took
}

/** Closes an index once, however often asked. */
const closing = new WeakMap<Index, Promise<void>>()
const close = (index: Index) => closing.get(index) ?? (closing.set(index, index.close()), closing.get(index)!)

const passes = async (index: Index) => {
  while (await index.pass());
  await index.pass()
}

test('a folder of many reviews and reports is judged in short transactions, and ends where one long transaction would', async (t) => {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served, 200)(at))
  t.after(() => host.server.close())
  const folderOf = async (p: Person) => [profileOf(p, [host.url], T), await ownProof(p, T)]
  served.push(...(await folderOf(seller)), ...(await folderOf(other)), ...(await folderOf(buyer)))
  // Half about the seller, half about the other; half of each a report.
  const shakes = [handshake(seller, { folder: buyer.folder }, T + 1), handshake(other, { folder: buyer.folder }, T + 2)]
  for (let i = 0; i < N; i++) {
    const about = i % 2 ? other : seller
    const body = { subject: { profileId: about.profileId }, text: `deal ${i}`, handshake: shakes[i % 2]! }
    served.push(i % 4 >= 2 ? entry(buyer.writer, `report/r${i}`, body, T + 10 + i) : entry(buyer.writer, `review/r${i}`, { ...body, score: String(1 + (i % 10)) }, T + 10 + i))
  }

  // One long transaction a step, as before, against the same file paced.
  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW, turnMs: Number.POSITIVE_INFINITY })
  const paced = await startIndex([host.url], { dataDir: scratch(), now: () => NOW })
  t.after(async () => {
    await close(whole.index)
    await close(paced.index)
  })
  /** Each step's transactions, in ms: the paced index's and the long one's, on the same machine. */
  const took: Record<string, { paced: number[]; whole: number[] }> = {}
  const tx = { whole: whole.index.store.tx, paced: paced.index.store.tx }
  const step = async (name: string) => {
    whole.index.store.tx = tx.whole
    paced.index.store.tx = tx.paced
    took[name] = { whole: timed(whole.index), paced: timed(paced.index) }
    await passes(whole.index)
    await passes(paced.index)
    assert.deepEqual(state(paced.index), state(whole.index), name)
  }

  await step('first count')
  const counts = (index: Index) => index.store.all("SELECT kind, count(*) AS n FROM feedback WHERE folder = ? AND counts = 1 GROUP BY kind ORDER BY kind", buyer.folder).map((r) => [r.kind, Number(r.n)])
  // One newest of each kind about each profile id counts.
  assert.deepEqual(counts(paced.index), [['report', 2], ['review', 2]])
  assert.equal(paced.index.store.all('SELECT 1 FROM feedback WHERE folder = ?', buyer.folder).length, N)

  // Its proof goes, so it stops counting, then comes back.
  served.push(entry(buyer.writer, PROOFS + face.key, null, T + N + 100))
  await step('flip off')
  assert.deepEqual(counts(paced.index), [])
  served.push(await ownProof(buyer, T + N + 200))
  await step('flip on')
  assert.deepEqual(counts(paced.index), [['report', 2], ['review', 2]])

  // Each step's transactions, against TURN_MS: one entry's judging past it, with room for a slow
  // machine; one past that at most, the first judging's warm-up or a pause of the process, and even
  // that under half the one long transaction the same machine takes for the same step.
  for (const [name, { paced, whole }] of Object.entries(took)) {
    const long = paced.filter((ms) => ms > TURN_MS * 3)
    assert.ok(long.length <= 1, `${name}: ${long.length} transactions took over ${TURN_MS * 3} ms: ${long.map(Math.round).join(', ')}`)
    // The long transaction is cut into several. Counted, not timed against it: on a shared machine one pause of the process fails any clock.
    assert.ok(paced.length > whole.length, `${name}: ${paced.length} transactions paced, ${whole.length} with one long one`)
  }
})

test('a stop while reviews are judged paced goes on from there, and ends where an unstopped count does', async (t) => {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served, 200)(at))
  t.after(() => host.server.close())
  const folderOf = async (p: Person) => [profileOf(p, [host.url], T), await ownProof(p, T)]
  served.push(...(await folderOf(seller)), ...(await folderOf(buyer)))
  const shake = handshake(seller, { folder: buyer.folder }, T + 1)
  for (let i = 0; i < 60; i++) served.push(entry(buyer.writer, `review/r${i}`, { subject: { profileId: seller.profileId }, score: '7', handshake: shake }, T + 10 + i))

  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW, turnMs: Number.POSITIVE_INFINITY })
  t.after(() => close(whole.index))
  const dataDir = scratch()

  /** An index on the paced file that stops itself after `after` transactions of one entry each, then one that goes on. */
  const stopped = async () => {
    const first = await startIndex([host.url], { dataDir, now: () => NOW, turnMs: 0 })
    const took = timed(first.index)
    let stopping: Promise<void> | undefined
    const tx = first.index.store.tx
    first.index.store.tx = <T>(fn: () => T): T => {
      const out = tx(fn)
      // Past the folder's own transaction, in the middle of its reviews.
      if (took.length === 25) stopping = close(first.index)
      return out
    }
    await passes(first.index).catch(() => undefined)
    await stopping
    const next = await startIndex([host.url], { dataDir, now: () => NOW })
    t.after(() => close(next.index))
    // Something was left to judge, and the next start judges it.
    assert.ok(next.index.store.all('SELECT 1 FROM touched_at UNION ALL SELECT 1 FROM rejudge').length > 0)
    await passes(next.index)
    return next.index
  }

  await passes(whole.index)
  let paced = await stopped()
  assert.deepEqual(state(paced), state(whole.index), 'stopped in a first count')

  // A flip stopped halfway: what was queued to judge again is judged after the start.
  await close(paced)
  served.push(entry(buyer.writer, PROOFS + face.key, null, T + 500))
  await passes(whole.index)
  paced = await stopped()
  assert.deepEqual(state(paced), state(whole.index), 'stopped in a flip')
})


/** What the index works out of a folder's listings, as its tables keep it. */
const listed = (index: Index) => ({
  listings: rows(index, 'listings'),
  filters: rows(index, 'filters'),
  tally: rows(index, 'tally'),
  folders: rows(index, 'folders'),
  left: [...rows(index, 'relist'), ...rows(index, 'touched_at'), ...rows(index, 'touched')],
})

test('a folder of many listings is worked out in short transactions, and ends where one long transaction would', async (t) => {
  /** Enough that one transaction for them all holds requests for a few hundred ms. */
  const N = 3000
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served, 500)(at))
  t.after(() => host.server.close())
  served.push(profileOf(lister, [host.url], T), await ownProof(lister, T))
  for (let i = 0; i < N; i++) served.push(listing(i))

  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW, turnMs: Number.POSITIVE_INFINITY })
  const paced = await startIndex([host.url], { dataDir: scratch(), now: () => NOW })
  t.after(async () => {
    await close(whole.index)
    await close(paced.index)
  })
  const took: Record<string, { paced: number[]; whole: number[] }> = {}
  const tx = { whole: whole.index.store.tx, paced: paced.index.store.tx }
  const step = async (name: string) => {
    whole.index.store.tx = tx.whole
    paced.index.store.tx = tx.paced
    took[name] = { whole: timed(whole.index), paced: timed(paced.index) }
    await passes(whole.index)
    await passes(paced.index)
    assert.deepEqual(listed(paced.index), listed(whole.index), name)
  }
  const count = (index: Index) => Number(index.store.get('SELECT count(*) AS n FROM listings WHERE folder = ? AND listed = 1', lister.folder)!.n)

  await step('first count')
  assert.equal(count(paced.index), N)
  // Its proof goes, so it stops counting, then comes back.
  served.push(entry(lister.writer, PROOFS + face.key, null, T + N + 100))
  await step('flip off')
  assert.equal(count(paced.index), 0)
  served.push(await ownProof(lister, T + N + 200))
  await step('flip on')
  assert.equal(count(paced.index), N)

  // Each step's transactions, against TURN_MS, as for reviews above: one past three of them at most,
  // a warm-up or a pause of the process.
  for (const [name, { paced }] of Object.entries(took)) {
    const long = paced.filter((ms) => ms > TURN_MS * 3)
    assert.ok(long.length <= 1, `${name}: ${long.length} transactions took over ${TURN_MS * 3} ms: ${long.map(Math.round).join(', ')}`)
  }
  // The first count puts every listing: the one long transaction is cut into several. Counted, not timed: a clock on a shared machine is no measure.
  const first = took['first count']!
  assert.ok(first.paced.length > first.whole.length, `${first.paced.length} transactions paced, ${first.whole.length} with one long one`)
})

test('a stop while listings are worked out goes on from there, none shows as listed once its folder stops counting, and it ends where an unstopped count does', async (t) => {
  const N = 60
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served, 200)(at))
  t.after(() => host.server.close())
  served.push(profileOf(lister, [host.url], T), await ownProof(lister, T))
  for (let i = 0; i < N; i++) served.push(listing(i))

  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW, turnMs: Number.POSITIVE_INFINITY })
  t.after(() => close(whole.index))
  const dataDir = scratch()

  /** An index on the paced file that stops itself after 25 transactions, one listing each past the folder's own, then one that has not passed yet. */
  const stopped = async () => {
    const first = await startIndex([host.url], { dataDir, now: () => NOW, turnMs: 0 })
    const took = timed(first.index)
    let stopping: Promise<void> | undefined
    const tx = first.index.store.tx
    first.index.store.tx = <T>(fn: () => T): T => {
      const out = tx(fn)
      if (took.length === 25) stopping = close(first.index)
      return out
    }
    await passes(first.index).catch(() => undefined)
    await stopping
    const next = await startIndex([host.url], { dataDir, now: () => NOW })
    t.after(() => close(next.index))
    // Something was left to work out, which the next start does.
    assert.ok(next.index.store.all('SELECT 1 FROM touched_at UNION ALL SELECT 1 FROM relist').length > 0)
    return next
  }

  await passes(whole.index)
  let paced = await stopped()
  await passes(paced.index)
  assert.deepEqual(listed(paced.index), listed(whole.index), 'stopped in a first count')
  assert.equal(paced.index.store.all('SELECT 1 FROM listings WHERE listed = 1').length, N)

  // A flip off stopped halfway: some rows still say listed, queued to work out again.
  await close(paced.index)
  served.push(entry(lister.writer, PROOFS + face.key, null, T + 500))
  await passes(whole.index)
  paced = await stopped()
  const stale = paced.index.store.all('SELECT l.id FROM listings l JOIN relist r ON r.folder = l.folder AND r.id = l.id WHERE l.listed = 1 ORDER BY l.id').map((r) => String(r.id))
  assert.ok(stale.length > 0 && stale.length < N, `${stale.length} of ${N} still to work out`)
  // None shows as listed: not in a search, not by its id, not in its folder's count.
  assert.deepEqual((await get(paced.url, `/v1/listings?folder=${lister.folder}`)).body.listings, [])
  assert.deepEqual((await get(paced.url, `/v1/listings?market=${L.market}`)).body.listings, [])
  const one = (await get(paced.url, `/v1/listings/${lister.folder}/${stale[0]}`)).body
  assert.deepEqual([one.listed, one.why, one.says, one.market, one.role, one.side], [false, 'folder', null, null, null, null])
  const folder = (await get(paced.url, `/v1/folders/${lister.folder}`)).body
  assert.deepEqual([folder.counts, folder.listings.listed], [false, 0])
  await passes(paced.index)
  assert.deepEqual(listed(paced.index), listed(whole.index), 'stopped in a flip off')

  // A flip on stopped halfway goes on too.
  await close(paced.index)
  served.push(await ownProof(lister, T + 600))
  await passes(whole.index)
  paced = await stopped()
  await passes(paced.index)
  assert.deepEqual(listed(paced.index), listed(whole.index), 'stopped in a flip on')
  assert.equal(paced.index.store.all('SELECT 1 FROM listings WHERE listed = 1').length, N)
})

test('a stop while a folder that started again is put, listings and reviews, leaves the rest to count again: none dated before the start stays', async (t) => {
  const N = 60
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served, 200)(at))
  t.after(() => host.server.close())
  // One folder with listings, one with reviews about the first: each is given a later start below.
  served.push(profileOf(lister, [host.url], T), await ownProof(lister, T), profileOf(seller, [host.url], T), await ownProof(seller, T), profileOf(buyer, [host.url], T), await ownProof(buyer, T))
  const shake = handshake(seller, { folder: buyer.folder }, T + 1)
  for (let i = 0; i < N; i++) served.push(listing(i), entry(buyer.writer, `review/r${i}`, { subject: { profileId: seller.profileId }, score: '7', handshake: shake }, T + 10 + i))

  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW, turnMs: Number.POSITIVE_INFINITY })
  t.after(() => close(whole.index))
  const dataDir = scratch()
  const first = await startIndex([host.url], { dataDir, now: () => NOW })
  t.after(() => close(first.index))
  await passes(whole.index)
  await passes(first.index)
  await close(first.index)

  // Each folder starts again halfway: its profile entry's `start` leaves out the older half, so every path is viewed again.
  // A proof made after the start keeps it counting as before, so nothing is queued: only the count's own paths are put.
  const start = T + 10 + N / 2
  for (const who of [lister, buyer]) {
    served.push(await ownProof(who, T + 900), profileOf(who, [host.url], T + 1000, { start }))
    await passes(whole.index)
    // An index on the same file that stops itself in the middle of putting that folder's paths, one a transaction.
    const stopping = await startIndex([host.url], { dataDir, now: () => NOW, turnMs: 0 })
    t.after(() => close(stopping.index))
    const took = timed(stopping.index)
    let stop: Promise<void> | undefined
    const tx = stopping.index.store.tx
    stopping.index.store.tx = <T>(fn: () => T): T => {
      const out = tx(fn)
      if (took.length === 12) stop = close(stopping.index)
      return out
    }
    await passes(stopping.index).catch(() => undefined)
    assert.ok(stop, 'it stopped itself')
    await stop
    const next = await startIndex([host.url], { dataDir, now: () => NOW })
    t.after(() => close(next.index))
    // It stopped in the middle: some of the older half is still there, and marked to count again.
    const older = who === lister ? "SELECT 1 FROM listings WHERE folder = ? AND time < ?" : "SELECT 1 FROM feedback WHERE folder = ? AND time < ?"
    const left = next.index.store.all(older, who.folder, start).length
    assert.ok(left > 0 && left < N / 2, `${left} of the older ${N / 2} left`)
    assert.deepEqual(next.index.store.all('SELECT 1 FROM relist UNION ALL SELECT 1 FROM rejudge'), [], 'nothing is queued: the folder counts as before')
    assert.ok(next.index.store.all('SELECT 1 FROM touched_at WHERE folder = ?', who.folder).length > 0, 'the rest is marked to count again')
    if (who === lister) {
      // An older listing not put yet: its entry went with the count, so nothing shows it, by its id or in a search.
      const gone = String(next.index.store.get('SELECT id FROM listings WHERE folder = ? AND time < ? LIMIT 1', who.folder, start)!.id)
      assert.equal((await get(next.url, `/v1/listings/${who.folder}/${gone}`)).status, 404)
      const shown = (await get(next.url, `/v1/listings?folder=${who.folder}`)).body.listings as { time: number }[]
      assert.ok(shown.length > 0 && shown.every((l) => l.time >= start), 'only listings from the start on are found')
    }
    await passes(next.index)
    assert.deepEqual(listed(next.index), listed(whole.index), `listings, after ${who === lister ? 'the lister' : 'the buyer'} started again`)
    assert.deepEqual(state(next.index), state(whole.index), `reviews, after ${who === lister ? 'the lister' : 'the buyer'} started again`)
    await close(next.index)
  }
  assert.equal(whole.index.store.all('SELECT 1 FROM listings WHERE folder = ?', lister.folder).length, N / 2)
  assert.equal(whole.index.store.all('SELECT 1 FROM feedback WHERE folder = ?', buyer.folder).length, N / 2)
})

test('a place a queued listing gives up is free for the next folder counted, stopped in between or not', async (t) => {
  // One ms of newest-first order, full: 1,024 listings of the folder counted first, all at one time.
  const FULL = 1024
  const at = T + 50
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served, 600)(after))
  t.after(() => host.server.close())
  served.push(profileOf(early, [host.url], T), await ownProof(early, T), profileOf(late, [host.url], T), await ownProof(late, T))
  for (let i = 0; i < FULL; i++) served.push(entry(early.writer, `listing/f${i}`, { [words.name]: `a full place ${i}` }, at))

  const whole = await startIndex([host.url], { dataDir: scratch(), now: () => NOW })
  const dataDir = scratch()
  const first = await startIndex([host.url], { dataDir, now: () => NOW })
  t.after(async () => {
    await close(whole.index)
    await close(first.index)
  })
  await passes(whole.index)
  await passes(first.index)
  await close(first.index)
  assert.equal(whole.index.store.all('SELECT 1 FROM listings WHERE listed = 1').length, FULL)

  // The first folder stops counting, and the second posts one listing at that same ms, in one page.
  served.push(entry(early.writer, PROOFS + face.key, null, T + 500), entry(late.writer, 'listing/new', { [words.name]: 'the one that needs a place' }, at))
  const one = (index: Index) => index.store.get('SELECT listed, why FROM listings WHERE folder = ? AND id = ?', late.folder, 'new')
  await passes(whole.index)
  assert.deepEqual({ ...one(whole.index) }, { listed: 1, why: null })

  // The same on a file whose index stops right after the first folder's own transaction, its listings queued.
  const stopping = await startIndex([host.url], { dataDir, now: () => NOW })
  t.after(() => close(stopping.index))
  let stop: Promise<void> | undefined
  const tx = stopping.index.store.tx.bind(stopping.index.store)
  stopping.index.store.tx = <T>(fn: () => T): T => {
    const out = tx(fn)
    if (!stop && stopping.index.store.get('SELECT 1 FROM relist LIMIT 1')) stop = close(stopping.index)
    return out
  }
  await passes(stopping.index).catch(() => undefined)
  assert.ok(stop, 'it stopped itself')
  await stop
  const next = await startIndex([host.url], { dataDir, now: () => NOW })
  t.after(() => close(next.index))
  assert.ok(next.index.store.all('SELECT 1 FROM relist').length > 0, 'listings were left queued')
  await passes(next.index)
  assert.deepEqual({ ...one(next.index) }, { listed: 1, why: null })
  assert.deepEqual(listed(next.index), listed(whole.index))
})
