// A host that lies: it serves what a test gives it, as bytes. It can hold something back, or stop
// short, but whatever it serves, the index counts nothing false.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Body, type Entry, entry, listKey, lockedEntry, profileEntry, readEntry } from '@foundationforest/hosts'
import { folderKey } from '@foundationforest/keys'
import { PROOFS } from '../src/paths.ts'
import { PINNED, type Person, another, concat, face, fakeHost, fieldOf, get, handshake, ownProof, pagesOf, person, profileOf, proofBody, roleAsking, rows, startIndex, stopCurve } from './world.ts'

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
  assert.deepEqual([f.counts, f.why, f.proofs, f.ignored], [false, 'unverified', [], []])
  // The copy that does not check is dropped at the count, and a proof no check held is never remembered.
  assert.deepEqual([rows(index, 'entries').map((r) => r.id), rows(index, 'seen')], [[profile.id], []])

  // A profile entry with a bad signature, alone in its folder: it is dropped, and nothing is left of the folder.
  const otherProfile = profileOf(other, [liar.url], T)
  served = [profile, forged, badSignature(otherProfile)]
  await index.pass()
  assert.deepEqual(await get(url, `/v1/folders/${other.folder}`), { status: 404, body: { error: 'unknown' } })

  // The good copy, from a second host the folder names, read after the bad one or before it: the folder counts.
  await both.index.pass()
  const k = (await get(both.url, `/v1/folders/${a.folder}`)).body
  assert.deepEqual([k.counts, k.ignored], [true, []])
  const honestFirst = await startIndex([honest.url, liar.url], { now })
  t.after(() => honestFirst.index.close())
  await honestFirst.index.pass()
  assert.equal((await get(honestFirst.url, `/v1/folders/${a.folder}`)).body.counts, true)
})

test('an entry whose key is not listed waits for a profile entry that lists it, till its host\'s feed ends; a key that ended rules it out at once', async (t) => {
  const [a, b, c] = [await person(21), await person(27), await person(28)]
  const [never, later, gone] = [await another(a), await another(b), await another(c)]
  let ended = false
  // Till `ended`, the feed serves the first six, then fails.
  const host = await fakeHost((after) => (ended ? pagesOf(served)(after) : after >= 6 ? { cursor: after, bytes: new Uint8Array(), status: 500 } : pagesOf(served.slice(0, 6))(after)))
  // a: a key no profile entry ever lists. b: a key its next profile entry lists, which comes later in the feed. c: a key listed, ended before the entry.
  const aProof = entry(never.writer, PROOFS + face.key, await proofBody(a.seed, a.label, a.folder), T + 1)
  const bProof = entry(later.writer, PROOFS + face.key, await proofBody(b.seed, b.label, b.folder), T + 1)
  const cProof = entry(gone.writer, PROOFS + face.key, await proofBody(c.seed, c.label, c.folder), T + 2)
  const bListing = profileOf(b, [host.url], T + 5, { keys: [listKey(b.key, b.writer.id, ['write']), listKey(later.key, later.id, ['write'])] as unknown as Body[] })
  const cEnded = profileOf(c, [host.url], T + 1, { keys: [listKey(c.key, c.writer.id, ['write']), { ...listKey(gone.key, gone.id, ['write']), end: T + 1 }] as unknown as Body[] })
  const served = [profileOf(a, [host.url], T), aProof, profileOf(b, [host.url], T), bProof, cEnded, cProof, bListing]
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  const folder = async (p: Person) => (await get(url, `/v1/folders/${p.folder}`)).body

  // The feed stops short after the first six: a's and b's proofs wait, c's is dropped at once.
  await index.pass()
  for (const [p, proof] of [[a, aProof], [b, bProof]] as const) {
    const f = await folder(p)
    assert.deepEqual([f.counts, f.why, f.ignored], [false, 'unverified', [{ entry: proof.id, path: PROOFS + face.key, why: 'unlisted' }]])
  }
  assert.deepEqual([(await folder(c)).ignored, rows(index, 'entries').some((r) => r.id === cProof.id)], [[], false])

  // The rest of the feed, to its end: b's profile entry lists its key and it counts; a's still waits, and goes.
  ended = true
  await index.pass()
  assert.deepEqual([(await folder(b)).counts, (await folder(b)).proofs[0].entry], [true, bProof.id])
  const f = await folder(a)
  assert.deepEqual([f.counts, f.ignored, rows(index, 'entries').some((r) => r.id === aProof.id)], [false, [], false])
})

/**
 * A host serves a folder's profile entry and proof, then something forged: after a count, the honest
 * proof still counts; then a later honest write lands and counts.
 */
async function forgedAfter(t: { after: (fn: () => unknown) => void }, fill: number, forge: (p: Person, host: string, proof: Entry) => Promise<Entry>) {
  const p = await person(fill)
  let served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  const proof = await ownProof(p, T + 1)
  served = [profileOf(p, [host.url], T, { folderKey: 1 }), proof]
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  const counted = async () => {
    const f = (await get(url, `/v1/folders/${p.folder}`)).body
    return [f.counts, f.proofs.map((x: { entry: string }) => x.entry)]
  }
  await index.pass()
  assert.deepEqual(await counted(), [true, [proof.id]])
  const forged = await forge(p, host.url, proof)
  served = [...served, forged]
  await index.pass()
  assert.deepEqual(await counted(), [true, [proof.id]], 'the honest proof still counts')
  const later = entry(p.writer, PROOFS + face.key, await proofBody(p.seed, p.label, p.folder), T + 3)
  served = [...served, later]
  await index.pass()
  assert.deepEqual(await counted(), [true, [later.id]], 'a later honest write lands')
  return { index, forged }
}

test('a forged entry dated far ahead is held, uncounted, and keeps nothing out', async (t) => {
  const { index, forged } = await forgedAfter(t, 50, async (p) => badSignature(entry(p.writer, PROOFS + face.key, { forged: true }, now() + 1e9)))
  assert.deepEqual(JSON.parse(String(rows(index, 'folders')[0]!.ignored)), [{ entry: forged.id, path: PROOFS + face.key, why: 'future' }])
})

test('the same id with a bad signature, from the same host, changes nothing', async (t) => {
  const { index, forged } = await forgedAfter(t, 51, async (_, __, proof) => badSignature(proof))
  assert.equal(rows(index, 'entries').filter((r) => r.id === forged.id).length, 0, 'the proof it copied was replaced by the later write')
})

test('a forged locked entry at a proof\'s path does not take its place, and is dropped', async (t) => {
  const { index, forged } = await forgedAfter(t, 52, async (p) => badSignature(await lockedEntry(p.writer, PROOFS + face.key, { forged: true }, T + 2, { count: 1, key: await folderKey(p.main.secret, 1) })))
  assert.equal(rows(index, 'entries').some((r) => r.id === forged.id), false)
})

test('a forged profile entry that leaves the host, or deletes the folder, takes nothing with it, and is dropped', async (t) => {
  for (const [fill, body] of [[53, 'leaves'], [54, 'deletes']] as const) {
    const { index, forged } = await forgedAfter(t, fill, async (p) => badSignature(body === 'leaves' ? profileOf(p, ['https://elsewhere.example'], T + 2, { folderKey: 1 }) : profileEntry(p.main, null, T + 2)))
    assert.equal(rows(index, 'entries').some((r) => r.id === forged.id), false, body)
  }
})

test('a folder is viewed from the hosts it names: one it deleted at its host stays deleted while another serves old copies', async (t) => {
  const a = await person(55)
  let [down, aServed, bServed]: [boolean, Entry[], Entry[]] = [false, [], []]
  const hostA = await fakeHost((after) => (down ? { cursor: after, bytes: new Uint8Array(), status: 503 } : pagesOf(aServed)(after)))
  const hostB = await fakeHost((after) => pagesOf(bServed)(after))
  const profile = profileOf(a, [hostA.url], T)
  const proof = await ownProof(a, T + 1)
  aServed = [profile, proof]
  bServed = [profile, proof]
  const { index, url } = await startIndex([hostA.url, hostB.url], { now })
  t.after(async () => {
    await index.close()
    hostA.server.close()
    hostB.server.close()
  })
  const folder = async () => (await get(url, `/v1/folders/${a.folder}`)).body
  await index.pass()
  assert.equal((await folder()).counts, true)
  // B is not named: of what it served, only its copy of the current profile entry stays.
  assert.deepEqual(rows(index, 'entries').filter((r) => r.host === hostB.url).map((r) => r.id), [profile.id])

  const deleted = profileEntry(a.main, null, T + 5)
  aServed = [profile, proof, deleted]
  await index.pass()
  assert.deepEqual([(await folder()).counts, (await folder()).why], [false, 'deleted'])

  // A is down; B serves its old copies again, as new entries in its feed.
  down = true
  bServed = [profile, proof, profile, proof]
  await index.pass()
  assert.deepEqual([(await folder()).counts, (await folder()).why], [false, 'deleted'])
  assert.deepEqual(rows(index, 'entries').map((r) => [r.host, r.id]), [[hostA.url, deleted.id]])
})

test('a locked entry one named host serves and another holds back takes the proof\'s place, and the other keeps its copy', async (t) => {
  const a = await person(56)
  let [aServed, bServed]: Entry[][] = [[], []]
  const hostA = await fakeHost((after) => pagesOf(aServed)(after))
  const hostB = await fakeHost((after) => pagesOf(bServed)(after))
  const profile = profileOf(a, [hostA.url, hostB.url], T, { folderKey: 1 })
  const proof = await ownProof(a, T + 1)
  aServed = [profile, proof]
  bServed = [profile, proof]
  const { index, url } = await startIndex([hostA.url, hostB.url], { now })
  t.after(async () => {
    await index.close()
    hostA.server.close()
    hostB.server.close()
  })
  await index.pass()
  assert.equal((await get(url, `/v1/folders/${a.folder}`)).body.counts, true)
  const locked = await lockedEntry(a.writer, PROOFS + face.key, { private: 'only for the folder key' }, T + 2, { count: 1, key: await folderKey(a.main.secret, 1) })
  aServed = [profile, proof, locked]
  await index.pass()
  const f = (await get(url, `/v1/folders/${a.folder}`)).body
  assert.deepEqual([f.counts, f.why, f.proofs], [false, 'unverified', []])
  // Kept as served, unopened, from the host that served it. The proof it replaced is dropped where
  // that host served the newer entry, and kept where the other host never did, shown as older.
  assert.deepEqual(rows(index, 'entries').filter((r) => r.path !== 'profile').map((r) => [r.host, r.id]).sort(), [[hostA.url, locked.id], [hostB.url, proof.id]].sort())
  assert.deepEqual(f.ignored, [{ path: PROOFS + face.key, entry: proof.id, why: 'older' }])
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

test('a lying host lists nothing: not a forged listing, nor one from a host the folder does not name, nor one deleted at a host it names; one that does not fit says why', async (t) => {
  const { label } = roleAsking(['text', 'choice'])
  const [text, choice] = [fieldOf(label, 'text'), fieldOf(label, 'choice')]
  const a = await person(58, label)
  let [named, liar]: Entry[][] = [[], []]
  const honest = await fakeHost((after) => pagesOf(named)(after))
  const lying = await fakeHost((after) => pagesOf(liar)(after))
  const { index, url } = await startIndex([honest.url, lying.url], { now })
  t.after(async () => {
    await index.close()
    honest.server.close()
    lying.server.close()
  })
  const profile = profileOf(a, [honest.url], T)
  const good = entry(a.writer, 'listing/good', { [text.name]: 'a listing that fits' }, T + 2)
  named = [profile, await ownProof(a, T + 1), good]
  liar = [profile, badSignature(entry(a.writer, 'listing/forged', { [text.name]: 'forged' }, T + 3)), entry(a.writer, 'listing/elsewhere', { [text.name]: 'from a host not named' }, T + 4)]
  await index.pass()
  const listed = async () => (await get(url, '/v1/listings')).body.listings.map((l: { id: string }) => l.id)
  assert.deepEqual(await listed(), ['good'])
  for (const id of ['forged', 'elsewhere']) assert.equal((await get(url, `/v1/listings/${a.folder}/${id}`)).status, 404, id)
  // Of what the liar served, only its copy of the current profile entry stays.
  assert.deepEqual(rows(index, 'entries').filter((r) => r.host === lying.url).map((r) => r.id), [profile.id])

  // Deleted at the host it names, while the liar serves the old copy as new: it goes within the pass.
  named = [...named, entry(a.writer, 'listing/good', null, T + 5)]
  liar = [...liar, good]
  await index.pass()
  assert.deepEqual([await listed(), (await get(url, `/v1/listings/${a.folder}/good`)).status, rows(index, 'tally')], [[], 404, []])

  // One that does not fit is held, not listed, and says why in the shapes' words.
  const bad = entry(a.writer, 'listing/bad', { [choice.name]: 'no such value' }, T + 6)
  named = [...named, bad]
  await index.pass()
  const shown = (await get(url, `/v1/listings/${a.folder}/bad`)).body
  assert.deepEqual([shown.listed, shown.why, shown.says], [false, 'fits', PINNED.shapes.checkEntry(label, 'listing', bad.fields.body)])
  assert.deepEqual(await listed(), [])
})

test('each host keeps its newest copy at a path: what a stolen key wrote at one host, once its key ends, leaves the copy the other host kept', async (t) => {
  const { label } = roleAsking(['text'])
  const text = fieldOf(label, 'text')
  const a = await person(64, label)
  let [one, two]: Entry[][] = [[], []]
  const host1 = await fakeHost((after) => pagesOf(one)(after))
  const host2 = await fakeHost((after) => pagesOf(two)(after))
  const { index, url } = await startIndex([host1.url, host2.url], { now })
  t.after(async () => {
    await index.close()
    host1.server.close()
    host2.server.close()
  })
  const p1 = profileOf(a, [host1.url, host2.url], T)
  const proof = await ownProof(a, T + 1)
  const e1 = entry(a.writer, 'listing/x', { [text.name]: 'the owner wrote this' }, T + 120)
  one = [p1, proof, e1]
  two = [p1, proof, e1]
  await index.pass()
  const shown = async () => (await get(url, `/v1/listings/${a.folder}/x`)).body
  assert.deepEqual([(await shown()).entry, (await shown()).listed], [e1.id, true])

  // The key is stolen: host 1 takes what the thief writes; host 2 holds on to the owner's.
  const e2 = entry(a.writer, 'listing/x', { [text.name]: 'a thief wrote this' }, T + 200)
  one = [...one, e2]
  await index.pass()
  assert.equal((await shown()).entry, e2.id)
  const at = () => rows(index, 'entries').filter((r) => r.path === 'listing/x').map((r) => [r.host, r.id]).sort()
  assert.deepEqual(at(), [[host1.url, e2.id], [host2.url, e1.id]].sort())
  // One line for the entry host 2 still serves, though it is older.
  assert.deepEqual((await get(url, `/v1/folders/${a.folder}`)).body.ignored, [{ entry: e1.id, path: 'listing/x', why: 'older' }])

  // The owner ends the key before the thief wrote; host 2 has the new profile entry first. What the thief wrote goes, and the owner's counts again.
  const p2 = profileOf(a, [host1.url, host2.url], T + 300, { keys: [{ ...listKey(a.key, a.writer.id, ['write']), end: T + 150 }] as unknown as Body[] })
  two = [...two, p2]
  await index.pass()
  assert.deepEqual([(await shown()).entry, (await shown()).listed], [e1.id, true])
  assert.deepEqual(at(), [[host2.url, e1.id]])
})

test('a delete a named host holds stays, though a lying named host served something newer by a key that then ended, and the deleted entry again', async (t) => {
  const { label } = roleAsking(['text'])
  const text = fieldOf(label, 'text')
  const a = await person(65, label)
  let [h, l]: Entry[][] = [[], []]
  const honest = await fakeHost((after) => pagesOf(h)(after))
  const lying = await fakeHost((after) => pagesOf(l)(after))
  const { index, url } = await startIndex([honest.url, lying.url], { now })
  t.after(async () => {
    await index.close()
    honest.server.close()
    lying.server.close()
  })
  const p1 = profileOf(a, [honest.url, lying.url], T)
  const proof = await ownProof(a, T + 1)
  const e0 = entry(a.writer, 'listing/x', { [text.name]: 'deleted by the owner' }, T + 100)
  const d1 = entry(a.writer, 'listing/x', null, T + 120)
  const bad = entry(a.writer, 'listing/x', { [text.name]: 'by a key about to end' }, T + 160)
  h = [p1, proof, d1]
  l = [p1, proof, bad]
  await index.pass()
  // The honest host's delete is older than what the liar served, and stays: that host never served anything newer there.
  assert.deepEqual((await get(url, `/v1/folders/${a.folder}`)).body.ignored, [{ entry: d1.id, path: 'listing/x', why: 'older' }])

  // The owner ends that key; the liar serves the deleted entry again.
  h = [...h, profileOf(a, [honest.url, lying.url], T + 300, { keys: [{ ...listKey(a.key, a.writer.id, ['write']), end: T + 150 }] as unknown as Body[] })]
  l = [...l, e0]
  await index.pass()
  assert.deepEqual(await get(url, `/v1/listings/${a.folder}/x`), { status: 404, body: { error: 'unknown' } })
  assert.deepEqual((await get(url, '/v1/listings')).body.listings, [])
  assert.deepEqual(rows(index, 'entries').filter((r) => r.path === 'listing/x').map((r) => [r.host, r.id]), [[honest.url, d1.id]])
})

test('what a host writes is not kept as its failure: a cursor that is not a number, and its own words for an error', async (t) => {
  let answer: { cursor: number; bytes: Uint8Array; status?: number } = { cursor: '10.0.0.1' as unknown as number, bytes: new Uint8Array() }
  const host = await fakeHost(() => answer)
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()
  assert.equal((await get(url, '/')).body.hosts[0].failed, `${host.url} gave a cursor that is not a whole number`)
  answer = { cursor: 0, bytes: new TextEncoder().encode(JSON.stringify({ error: 'shape', message: 'ask 10.0.0.1 instead' })), status: 400 }
  await index.pass()
  assert.equal((await get(url, '/')).body.hosts[0].failed, `${host.url} answered shape`)
})

test('a lying host makes no review, report or connection count: not a forged one, nor one from a host the folder does not name, nor one deleted at a host it names', async (t) => {
  const M = roleAsking([])
  const [seller, buyer, friend, pal] = await Promise.all([person(160, M.label), person(161, M.other), person(162), person(163)])
  let [named, liar]: Entry[][] = [[], []]
  const honest = await fakeHost((after) => pagesOf(named)(after))
  const lying = await fakeHost((after) => pagesOf(liar)(after))
  const { index, url } = await startIndex([honest.url, lying.url], { now })
  t.after(async () => {
    await index.close()
    honest.server.close()
    lying.server.close()
  })
  const shake = handshake(seller, { folder: buyer.folder }, T + 1)
  const about = (p: Person, more: Body = {}): Body => ({ subject: { profileId: p.profileId }, ...more })
  const review = entry(buyer.writer, 'review/good', about(seller, { score: '9', handshake: shake }), T + 2)
  const connection = entry(friend.writer, 'connection/1', about(pal), T + 2)
  for (const p of [seller, buyer, friend, pal]) named.push(profileOf(p, [honest.url], T), await ownProof(p, T))
  named.push(review, connection, entry(pal.writer, 'connection/1', about(friend), T + 2))
  liar = [
    badSignature(entry(buyer.writer, 'review/forged', about(seller, { score: '1', handshake: shake }), T + 3)),
    badSignature(entry(buyer.writer, 'report/forged', about(seller, { handshake: shake }), T + 3)),
    entry(buyer.writer, 'report/elsewhere', about(seller, { handshake: shake }), T + 4),
    entry(friend.writer, 'connection/elsewhere', about(seller), T + 4),
  ]
  await index.pass()
  const said = async (p: Person) => (await get(url, `/v1/folders/${p.folder}/feedback`)).body.feedback.map((s: { path: string; counts: boolean }) => [s.path, s.counts])
  const reviews = async () => (await get(url, `/v1/profiles/${seller.profileId}/reviews`)).body
  assert.deepEqual([await said(buyer), await said(friend)], [[['review/good', true]], [['connection/1', true]]])
  assert.deepEqual([(await reviews()).reports, (await reviews()).reviews.map((r: { path: string }) => r.path)], [0, ['review/good']])
  assert.deepEqual(rows(index, 'entries').filter((r) => r.host === lying.url), [])

  // Deleted at the host it names, while the liar serves the old copies as new: they go within the pass.
  named = [...named, entry(buyer.writer, 'review/good', null, T + 5), entry(friend.writer, 'connection/1', null, T + 5)]
  liar = [...liar, review, connection]
  await index.pass()
  assert.deepEqual([await said(buyer), await said(friend), (await reviews()).reviews], [[], [], []])
  assert.deepEqual((await get(url, `/v1/folders/${pal.folder}/feedback`)).body.feedback.map((s: { counts: boolean; why: string }) => [s.counts, s.why]), [[false, 'back']])
})
