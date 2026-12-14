// Judging reviews and reports paced: a folder of many, each with a handshake, counted for the first
// time and flipped (its proof gone, then back), never holds a transaction past about TURN_MS, ends
// where one long transaction would, and goes on from where a stop left it.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, entry } from '@foundationforest/hosts'
import { TURN_MS } from '../src/feedback.ts'
import type { Index } from '../src/index.ts'
import { PROOFS } from '../src/paths.ts'
import { type Person, face, fakeHost, handshake, ownProof, pagesOf, person, profileOf, roleAsking, rows, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
const NOW = T + 3_600_000
const M = roleAsking([])
const [seller, other, buyer] = await Promise.all([person(130, M.label), person(131, M.label), person(132, M.other)])
/** Reviews and reports the buyer's folder holds, each with a handshake: enough that one transaction for them all held requests for most of a second. */
const N = 400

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
    assert.ok(Math.max(...paced) * 2 < Math.max(...whole), `${name}: a transaction took ${Math.round(Math.max(...paced))} ms, one long one ${Math.round(Math.max(...whole))} ms`)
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
