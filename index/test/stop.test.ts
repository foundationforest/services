// A stop anywhere loses nothing and counts nothing twice: a page is taken with its cursor in one
// transaction, and a folder's count with the end of its touched mark in another.
// First seen is the time of the count that first found a proof: a stop before the count moves it to
// the count after the start, as a clean read's would be.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { entry } from '@foundationforest/hosts'
import type { Index } from '../src/index.ts'
import { PROOFS } from '../src/paths.ts'
import { KEPT_TEXT } from '../src/read.ts'
import { face, ownProof, person, profileOf, put, rows, scratch, startHost, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = Date.now() - 60_000
/** Two clocks after every entry's time: the first read, and the one after the stop. */
const [FIRST, LATER] = [T + 60_000, T + 120_000]
const TABLES = ['hosts', 'entries', 'seen', 'folders', 'proofs', 'touched', 'counted_with', 'touched_at', 'listings', 'filters', 'tally', 'shaped_with', 'feedback', 'links', 'reported', 'rejudge', 'judged_with', 'seen_check']
const tables = (index: Index, without: string[] = []) => Object.fromEntries(TABLES.map((table) => [table, rows(index, table, without)]))

test('a stop after a page, then a start, ends where one clean read ends', async (t) => {
  // One entry a page, so a pass takes four transactions.
  const host = await startHost(1)
  t.after(() => host.close())
  const a = await person(40)
  const b = await person(41)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T + 1))
  await put(host.url, profileOf(b, [host.url], T), await ownProof(b, T + 1))

  // Stopped once the second page, a's proof, is taken: close runs while the pass is in the middle.
  const dataDir = scratch()
  let stopped: Promise<void> | undefined
  const first: { index?: Index } = {}
  const started = await startIndex([host.url], {
    dataDir,
    now: () => FIRST,
    afterPage: (_, cursor) => {
      if (cursor === 2) stopped = first.index!.close()
    },
  })
  first.index = started.index
  await started.index.pass()
  await stopped
  assert.deepEqual(started.logs, [], 'a stop is not a failure of the host')
  const reopened = await startIndex([host.url], { dataDir, now: () => LATER })
  t.after(() => reopened.index.close())
  assert.deepEqual(rows(reopened.index, 'hosts', ['read']), [{ host: host.url, cursor: 2, paths: KEPT_TEXT, ended: null, failed: null }])
  assert.deepEqual([rows(reopened.index, 'entries').length, rows(reopened.index, 'touched').length, rows(reopened.index, 'folders').length], [2, 1, 0])
  await reopened.index.pass()

  const clean = await startIndex([host.url], { now: () => LATER })
  t.after(() => clean.index.close())
  await clean.index.pass()
  // The same tables, first seen included (but for the order its rows were made in): nothing was counted before the stop.
  assert.deepEqual(tables(reopened.index, ['n']), tables(clean.index, ['n']))
  assert.deepEqual(rows(reopened.index, 'seen').map((r) => r.first), [LATER, LATER])
  assert.deepEqual(rows(reopened.index, 'folders').map((r) => r.counts), [1, 1])
})

test('a stop between the read and the count, then a start, counts what was read', async (t) => {
  const host = await startHost()
  t.after(() => host.close())
  const a = await person(42)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T + 1))
  const dataDir = scratch()
  const first = await startIndex([host.url], { dataDir })
  await first.index.read()
  await first.index.close()

  const { index } = await startIndex([host.url], { dataDir })
  t.after(() => index.close())
  assert.deepEqual([rows(index, 'touched'), rows(index, 'folders')], [[{ folder: a.folder }], []])
  await index.pass()
  assert.deepEqual([rows(index, 'touched'), rows(index, 'folders').map((r) => r.counts)], [[], [1]])
})

test('a stop after a folder lost its proof, before the count ended, leaves no first-seen row behind once a count with nothing touched ends', async (t) => {
  const host = await startHost()
  t.after(() => host.close())
  const a = await person(43)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T + 1))
  const dataDir = scratch()
  const first = await startIndex([host.url], { dataDir, now: () => FIRST })
  await first.index.pass()
  assert.equal(rows(first.index, 'seen').length, 1)
  await first.index.close()

  // The proof deleted: the folder's count takes it away, and the stop comes before the end of the count.
  await put(host.url, entry(a.writer, PROOFS + face.key, null, T + 2))
  let stopped: Promise<void> | undefined
  const second: { index?: Index } = {}
  const started = await startIndex([host.url], { dataDir, now: () => LATER, afterCount: () => void (stopped = second.index!.close()) })
  second.index = started.index
  await started.index.pass()
  await stopped
  const reopened = await startIndex([host.url], { dataDir, now: () => LATER })
  t.after(() => reopened.index.close())
  assert.deepEqual([rows(reopened.index, 'touched'), rows(reopened.index, 'seen').length, rows(reopened.index, 'seen_check').length], [[], 1, 1])
  await reopened.index.pass()
  assert.deepEqual([rows(reopened.index, 'seen'), rows(reopened.index, 'seen_check')], [[], []])
})
