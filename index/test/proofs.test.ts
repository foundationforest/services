// Which verification proofs count: under a key the list names, holding for the folder it is in and
// the label that folder states, under the list's name for its key, and its profile id first seen
// under that key by the key's `until`; and a folder whose counted proofs give two profile ids counts
// for nothing.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, MAX_FUTURE_MS, entry } from '@foundationforest/hosts'
import type { Verifier } from '../src/lists.ts'
import { PROOFS } from '../src/paths.ts'
import { LISTED, face, fakeHost, get, id, ownProof, pagesOf, person, profileOf, proofBody, rows, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000
const NOW = 100_000

/** A host serving these entries, and an index reading it with this list and clock. */
async function served(t: { after: (fn: () => unknown) => void }, entries: (host: string) => Promise<Entry[]>, o: { verifiers?: Verifier[]; now?: () => number; dataDir?: string } = {}) {
  let list: Entry[] = []
  const host = await fakeHost((after) => pagesOf(list)(after))
  list = await entries(host.url)
  const { index, url } = await startIndex([host.url], { now: () => NOW, ...o, lists: { hosts: [host.url], verifiers: o.verifiers ?? LISTED } })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()
  return { index, url, host, list, set: (more: Entry[]) => (list = more) }
}

const folderAt = async (url: string, folder: string) => (await get(url, `/v1/folders/${folder}`)).body

test('a proof made for another folder does not hold here', async (t) => {
  const mine = await person(30)
  const theirs = await person(31)
  const { index, url } = await served(t, async (host) => [profileOf(mine, [host], T), entry(mine.writer, PROOFS + face.key, await proofBody(theirs.seed, theirs.label, theirs.folder), T + 1)])
  const f = await folderAt(url, mine.folder)
  assert.deepEqual([f.counts, f.why, f.proofs.map((p: { why: string }) => p.why), f.proofs[0].profileId, f.proofs[0].seen], [false, 'unverified', ['proof'], null, null])
  assert.deepEqual(rows(index, 'seen'), [])
})

test('a key not in the list, or a name other than the list gives its key, counts for nothing', async (t) => {
  const a = await person(32)
  const entries = async (host: string) => [profileOf(a, [host], T), await ownProof(a, T + 1)]
  const unlisted = await served(t, entries, { verifiers: [LISTED[1]!] })
  const f = await folderAt(unlisted.url, a.folder)
  assert.deepEqual([f.counts, f.why, f.proofs[0].why, f.proofs[0].key], [false, 'unverified', 'key', face.key])

  const renamed = await served(t, entries, { verifiers: [{ ...LISTED[0]!, name: 'another.name' }] })
  const g = await folderAt(renamed.url, a.folder)
  assert.deepEqual([g.counts, g.why, g.proofs[0].why, g.proofs[0].profileId], [false, 'unverified', 'name', a.profileId])
})

test('a version the check does not know counts for nothing', async (t) => {
  const a = await person(33)
  const { url } = await served(t, async (host) => [profileOf(a, [host], T), entry(a.writer, PROOFS + face.key, { ...(await proofBody(a.seed, a.label, a.folder)), version: '1' }, T + 1)])
  const f = await folderAt(url, a.folder)
  assert.deepEqual([f.counts, f.proofs[0].why], [false, 'version'])
})

test('first seen goes by verifier key and profile id: a proof made again keeps its time, one deleted and put back gets a new one', async (t) => {
  const a = await person(34)
  let now = 50_000
  const profile = (host: string) => profileOf(a, [host], T)
  const proofAt = async (time: number) => entry(a.writer, PROOFS + face.key, await proofBody(a.seed, a.label, a.folder), time)
  const { index, url, host, set } = await served(t, async (host) => [profile(host), await proofAt(T + 1)], { now: () => now, verifiers: [{ ...LISTED[0]!, until: 65_000 }, LISTED[1]!] })
  const counted = async () => {
    const f = await folderAt(url, a.folder)
    return [f.counts, f.proofs.map((p: { entry: string; seen: number; why: string | null }) => [p.entry, p.seen, p.why]), (await get(url, '/v1/seen')).body.seen]
  }
  const seenAt = (first: number) => [{ key: face.key, profileId: a.profileId, first }]
  // First found by the count at 50,000, before the key's until: it counts.
  const first = await proofAt(T + 1)
  assert.deepEqual(await counted(), [true, [[first.id, 50_000, null]], seenAt(50_000)])

  // The same profile id in a new entry, at 60,000: it keeps 50,000.
  now = 60_000
  const again = await proofAt(T + 2)
  set([profile(host.url), first, again])
  await index.pass()
  assert.deepEqual(await counted(), [true, [[again.id, 50_000, null]], seenAt(50_000)])

  // Deleted at 70,000: no folder shows it, and its row goes.
  now = 70_000
  const removed = entry(a.writer, PROOFS + face.key, null, T + 3)
  set([profile(host.url), first, again, removed])
  await index.pass()
  assert.deepEqual(await counted(), [false, [], []])

  // Put back at 80,000: first seen now, after the key's until, so it does not count.
  now = 80_000
  const back = await proofAt(T + 4)
  set([profile(host.url), first, again, removed, back])
  await index.pass()
  assert.deepEqual(await counted(), [false, [[back.id, 80_000, 'until']], seenAt(80_000)])
})

test('a folder whose counted proofs give two profile ids counts for nothing, under either', async (t) => {
  const mine = await person(35)
  const theirs = await person(36)
  // Theirs is a real proof, made for my folder and my label from their seed: it holds here.
  const { url } = await served(t, async (host) => [profileOf(mine, [host], T), await ownProof(mine, T + 1, face), entry(mine.writer, PROOFS + id.key, await proofBody(theirs.seed, mine.label, mine.folder, id), T + 2)])
  const f = await folderAt(url, mine.folder)
  const theirId = f.proofs.find((p: { key: string }) => p.key === id.key).profileId
  assert.notEqual(theirId, mine.profileId)
  assert.deepEqual([f.counts, f.why, f.profileId, f.proofs.map((p: { why: string }) => p.why)], [false, 'profiles', null, [null, null]])
  for (const profileId of [mine.profileId, theirId]) {
    assert.deepEqual((await get(url, `/v1/profiles/${profileId}`)).body, { profileId, counts: false, confidence: null, trust: null, voice: null, tag: null, rating: null, folders: [{ folder: mine.folder, counts: false, why: 'profiles' }] })
  }
})

test('an entry dated ahead of the clock is held back, and counted when its time comes', async (t) => {
  const a = await person(37)
  let now = NOW
  const ahead = NOW + MAX_FUTURE_MS + 5_000
  const { index, url } = await served(t, async (host) => [profileOf(a, [host], T), await ownProof(a, ahead)], { now: () => now })
  const f = await folderAt(url, a.folder)
  assert.deepEqual([f.counts, f.ignored.map((i: { why: string }) => i.why)], [false, ['future']])
  assert.deepEqual(rows(index, 'folders').map((r) => r.due), [ahead - MAX_FUTURE_MS])
  now += 5_000
  await index.pass()
  const g = await folderAt(url, a.folder)
  assert.deepEqual([g.counts, g.ignored, rows(index, 'folders').map((r) => r.due)], [true, [], [null]])
})

test('a change to the list counts again the folders whose proofs name a key it changed', async (t) => {
  const a = await person(38)
  const dataDir = scratch()
  const first = await served(t, async (host) => [profileOf(a, [host], T), await ownProof(a, T + 1)], { dataDir })
  assert.equal((await folderAt(first.url, a.folder)).counts, true)
  await first.index.close()
  const { index, url } = await startIndex([first.host.url], { dataDir, now: () => NOW, lists: { hosts: [first.host.url], verifiers: [LISTED[1]!] } })
  t.after(() => index.close())
  assert.deepEqual(rows(index, 'touched'), [{ folder: a.folder }])
  await index.pass()
  assert.deepEqual([(await folderAt(url, a.folder)).counts, (await folderAt(url, a.folder)).proofs[0].why], [false, 'key'])
  // Under a key the list no longer names, no proof holds here, so no first seen is kept for it.
  assert.deepEqual(rows(index, 'seen'), [])
})
