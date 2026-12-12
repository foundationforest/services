// A host that lies: it serves what a test gives it, as bytes. It can hold something back, or stop
// short, but whatever it serves, the index counts nothing false.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, entry, readEntry } from '@foundationforest/hosts'
import { accessKey, newAccessKeyId } from '@foundationforest/keys'
import { PROOFS } from '../src/paths.ts'
import { concat, face, fakeHost, get, ownProof, pagesOf, person, profileOf, proofBody, rows, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000
const now = () => 100_000

/** The same entry with one byte of its signature changed: the same id, a signature that does not check. */
function badSignature(e: Entry): Entry {
  const bytes = e.bytes.slice()
  bytes[bytes.length - 1]! ^= 1
  return readEntry(bytes)
}

test('a bad signature counts for nothing, and a good copy from another host counts', async (t) => {
  const a = await person(20)
  const other = await person(26)
  let served: Entry[] = []
  const liar = await fakeHost((after) => pagesOf(served)(after))
  const honest = await fakeHost((after) => pagesOf(good)(after))
  const profile = profileOf(a, [liar.url, honest.url], T)
  const proof = await ownProof(a, T + 1)
  const forged = badSignature(proof)
  assert.equal(forged.id, proof.id)
  const good = [profile, proof]
  served = [profile, forged]
  const { index, url } = await startIndex([liar.url], { now })
  const both = await startIndex([liar.url, honest.url], { now })
  t.after(async () => {
    await index.close()
    await both.index.close()
    liar.server.close()
    honest.server.close()
  })
  await index.pass()
  const f = (await get(url, `/v1/folders/${a.folder}`)).body
  assert.deepEqual([f.counts, f.why, f.proofs, f.ignored], [false, 'unverified', [], [{ entry: proof.id, path: PROOFS + face.key, why: 'signature' }]])
  // A proof no check held is never remembered.
  assert.deepEqual(rows(index, 'seen'), [])

  // A profile entry with a bad signature: the folder has no profile entry that checks.
  const otherProfile = profileOf(other, [liar.url], T)
  served = [profile, forged, badSignature(otherProfile)]
  await index.pass()
  const g = (await get(url, `/v1/folders/${other.folder}`)).body
  assert.deepEqual([g.counts, g.why, g.profile, g.ignored], [false, 'profile', null, [{ entry: otherProfile.id, path: 'profile', why: 'signature' }]])

  // The good copy, from a second host the index reads: the folder counts.
  await both.index.pass()
  const k = (await get(both.url, `/v1/folders/${a.folder}`)).body
  assert.deepEqual([k.counts, k.ignored], [true, []])
})

test('an entry signed by a key the profile entry does not list counts for nothing', async (t) => {
  const a = await person(21)
  const unlistedId = newAccessKeyId()
  const unlisted = { folder: a.folder, id: unlistedId, key: await accessKey(a.main.secret, unlistedId) }
  const host = await fakeHost((after) => pagesOf(served)(after))
  const proof = entry(unlisted, PROOFS + face.key, await proofBody(a.seed, a.label, a.folder), T + 1)
  const served = [profileOf(a, [host.url], T), proof]
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()
  const f = (await get(url, `/v1/folders/${a.folder}`)).body
  assert.deepEqual([f.counts, f.why, f.ignored], [false, 'unverified', [{ entry: proof.id, path: PROOFS + face.key, why: 'unlisted' }]])
})

test('a page cut short takes nothing, says why, and the next pass reads it from the same cursor', async (t) => {
  const a = await person(22)
  let whole = false
  const host = await fakeHost((after) => {
    const page = pagesOf(entries)(after)
    return whole ? page : { ...page, bytes: page.bytes.subarray(0, page.bytes.length - 10) }
  })
  const entries = [profileOf(a, [host.url], T), await ownProof(a, T + 1)]
  const { index, url, logs } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()
  const about = (await get(url, '/')).body
  assert.deepEqual(about.hosts, [{ host: host.url, cursor: 0, read: null, failed: 'the page ends inside a row' }])
  assert.deepEqual(logs, [`${host.url}: the page ends inside a row`])
  assert.deepEqual([rows(index, 'entries'), rows(index, 'seen'), rows(index, 'touched'), about.folders], [[], [], [], 0])

  whole = true
  await index.pass()
  const after = (await get(url, '/')).body
  assert.deepEqual(after.hosts, [{ host: host.url, cursor: 2, read: 100_000, failed: null }])
  assert.equal((await get(url, `/v1/folders/${a.folder}`)).body.counts, true)
  assert.deepEqual(host.asked, [0, 0, 2])
})

test('a cursor that does not move forward, and an answer that is not a page, take nothing', async (t) => {
  const a = await person(23)
  let serve: (after: number) => { cursor: number; bytes: Uint8Array; status?: number } = () => ({ cursor: 0, bytes: new Uint8Array() })
  const host = await fakeHost((after) => serve(after))
  const profile = profileOf(a, [host.url], T)
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  serve = () => ({ cursor: 0, bytes: profile.bytes })
  await index.pass()
  assert.equal((await get(url, '/')).body.hosts[0].failed, 'a cursor that does not move forward: 0 after 0')
  serve = () => ({ cursor: 1, bytes: new TextEncoder().encode('{"error":"busy"}'), status: 500 })
  await index.pass()
  assert.equal((await get(url, '/')).body.hosts[0].failed, `${host.url} answered 500`)
  assert.deepEqual([rows(index, 'entries'), (await get(url, '/')).body.hosts[0].cursor], [[], 0])
})

test('the same entry twice, on one page or across pages, is kept once and counted once', async (t) => {
  const a = await person(24)
  const hosts: Awaited<ReturnType<typeof fakeHost>>[] = []
  t.after(() => hosts.forEach((h) => h.server.close()))
  const answers = []
  for (const per of [4, 1]) {
    let entries: Entry[] = []
    const host = await fakeHost((after) => pagesOf(entries, per)(after))
    hosts.push(host)
    const [profile, proof] = [profileOf(a, [host.url], T), await ownProof(a, T + 1)]
    entries = [profile, proof, proof, profile]
    const { index, url } = await startIndex([host.url], { now })
    await index.pass()
    answers.push({ entries: rows(index, 'entries', ['host']).length, seen: rows(index, 'seen').length, folder: (await get(url, `/v1/folders/${a.folder}`)).body, cursor: (await get(url, '/')).body.hosts[0].cursor })
    await index.close()
  }
  for (const answer of answers) {
    assert.deepEqual([answer.entries, answer.seen, answer.folder.counts, answer.folder.proofs.length, answer.cursor], [2, 1, true, 1, 4])
  }
})

test('a host can serve bytes that are no entry: they are refused and passed over', async (t) => {
  const a = await person(25)
  const host = await fakeHost((after) => {
    const garbage = new Uint8Array([0, 0, 0, 2, 123, 125, 0, 0, 0, 0, 0, 0, 0, 1, 7])
    return after === 0 ? { cursor: 3, bytes: concat([garbage, ...entries.map((e) => e.bytes)]) } : { cursor: after, bytes: new Uint8Array() }
  })
  const entries = [profileOf(a, [host.url], T), await ownProof(a, T + 1)]
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()
  assert.equal((await get(url, `/v1/folders/${a.folder}`)).body.counts, true)
  assert.equal((await get(url, '/')).body.hosts[0].failed, null)
})
