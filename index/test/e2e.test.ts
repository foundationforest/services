// End to end: the real host on loopback, persons writing to it with the standard's client, and the
// index reading its feed through the fetch guard (loopback allowed, as only tests allow it) and
// answering over HTTP.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import { entry, lockedEntry } from '@foundationforest/hosts'
import { folderKey } from '@foundationforest/keys'
import { base64urlnopad } from '@scure/base'
import { PROOFS } from '../src/paths.ts'
import { LISTED, NAME, face, fakeHost, get, id, ownProof, person, profileOf, proofBody, put, rows, scratch, startHost, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = Date.now() - 60_000

test('a folder with a proof under a listed key counts, and the index says so at each route', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(10)
  const profile = profileOf(a, [host.url], T)
  const proof = await ownProof(a, T + 1)
  await put(host.url, profile, proof, entry(a.writer, 'listing/1', { text: 'not kept in this step' }, T + 2))
  await index.pass()

  const hash = createHash('sha256').update(base64urlnopad.decode(proof.fields.body!.proof as string)).digest('hex')
  const seen = Number(index.store.get('SELECT first FROM seen')!.first)
  assert.deepEqual((await get(url, `/v1/folders/${a.folder}`)).body, {
    folder: a.folder,
    counts: true,
    why: null,
    profileId: a.profileId,
    profile: { entry: profile.id, time: T, label: 'people', hosts: [host.url] },
    proofs: [{ key: face.key, entry: proof.id, time: T + 1, name: NAME, profileId: a.profileId, seen, why: null }],
    ignored: [],
  })
  assert.deepEqual((await get(url, `/v1/profiles/${a.profileId}`)).body, { profileId: a.profileId, counts: true, folders: [{ folder: a.folder, counts: true, why: null }] })

  const about = (await get(url, '/')).body
  assert.equal(about.url, 'https://index.test')
  assert.deepEqual(about.hosts, [{ host: host.url, cursor: 3, read: about.hosts[0].read, failed: null }])
  assert.equal(typeof about.hosts[0].read, 'number')
  assert.deepEqual(about.verifiers, LISTED)
  assert.deepEqual(about.paths, ['profile', 'proof/verification/'])
  assert.deepEqual([about.folders, about.counted, about.profileIds, about.readSeconds], [1, 1, 1, 30])

  assert.deepEqual((await get(url, '/v1/seen')).body, { seen: [{ key: face.key, proof: hash, first: seen }], cursor: 1 })
  assert.deepEqual((await get(url, '/v1/seen?after=1')).body, { seen: [], cursor: 1 })

  // Only the kept paths are kept, and a second pass with nothing new changes nothing.
  assert.deepEqual(index.store.all('SELECT path FROM entries ORDER BY path').map((r) => r.path), ['profile', PROOFS + face.key])
  const before = ['entries', 'seen', 'folders', 'proofs'].map((table) => rows(index, table))
  await index.pass()
  assert.deepEqual(['entries', 'seen', 'folders', 'proofs'].map((table) => rows(index, table)), before)
})

test('one profile id in two folders counts as one, with both folders', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(11)
  // The same seed and label, in a folder of another main key: its proof is made for that folder.
  const again = await person(11, 'people', 'people-again')
  assert.equal(again.profileId, a.profileId)
  assert.notEqual(again.folder, a.folder)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T + 1))
  await put(host.url, profileOf(again, [host.url], T), entry(again.writer, PROOFS + face.key, await proofBody(again.seed, 'people', again.folder), T + 1))
  await index.pass()

  const both = [a.folder, again.folder].sort().map((folder) => ({ folder, counts: true, why: null }))
  assert.deepEqual((await get(url, `/v1/profiles/${a.profileId}`)).body, { profileId: a.profileId, counts: true, folders: both })
  const about = (await get(url, '/')).body
  assert.deepEqual([about.folders, about.counted, about.profileIds], [2, 2, 1])
})

test('a delete and a locked entry at a proof\'s path take its place; a folder that leaves goes with what it held', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const b = await person(12)
  await put(host.url, profileOf(b, [host.url], T, { folderKey: 1 }), await ownProof(b, T + 1, face), await ownProof(b, T + 2, id))
  await index.pass()
  const folder = async () => (await get(url, `/v1/folders/${b.folder}`)).body
  assert.deepEqual((await folder()).proofs.map((p: { why: string | null }) => p.why), [null, null])
  assert.equal((await folder()).counts, true)

  const removed = entry(b.writer, PROOFS + face.key, null, T + 3)
  const locked = await lockedEntry(b.writer, PROOFS + id.key, { private: 'only for the folder key' }, T + 4, { count: 1, key: await folderKey(b.main.secret, 1) })
  const lockedNote = await lockedEntry(b.writer, 'notes/x', { private: 'only for the folder key' }, T + 5, { count: 1, key: await folderKey(b.main.secret, 1) })
  await put(host.url, removed, locked, lockedNote)
  await index.pass()
  assert.deepEqual([(await folder()).counts, (await folder()).why, (await folder()).proofs], [false, 'unverified', []])
  // The delete is kept, as the host serves it; no locked entry is, and nothing is at the path it took.
  assert.deepEqual(index.store.all('SELECT id FROM entries WHERE folder = ? ORDER BY path', b.folder).map((r) => r.id), [index.store.get("SELECT profile FROM folders")!.profile, removed.id])
  assert.equal(index.store.get('SELECT count(*) AS n FROM entries WHERE id IN (?, ?)', locked.id, lockedNote.id)!.n, 0)
  // What it remembers stays: when it first saw each proof.
  assert.equal(index.store.get('SELECT count(*) AS n FROM seen')!.n, 2)

  // It leaves this host: the host keeps only the profile entry that says so, and so does the index.
  const leaving = profileOf(b, ['https://elsewhere.example'], T + 6, { folderKey: 1 })
  await put(host.url, leaving)
  await index.pass()
  assert.deepEqual([(await folder()).counts, (await folder()).why, (await folder()).profile.hosts], [false, 'elsewhere', ['https://elsewhere.example']])
  assert.deepEqual(index.store.all('SELECT id FROM entries').map((r) => r.id), [leaving.id])
})

test('a host taken off the list goes, with all it served', async (t) => {
  const host = await startHost()
  const dataDir = scratch()
  const first = await startIndex([host.url], { dataDir })
  const a = await person(13)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T + 1))
  await first.index.pass()
  assert.equal((await get(first.url, `/v1/folders/${a.folder}`)).body.counts, true)
  await first.index.close()

  const other = await fakeHost(() => ({ cursor: 0, bytes: new Uint8Array() }))
  const { index, url } = await startIndex([other.url], { dataDir })
  t.after(async () => {
    await index.close()
    await host.close()
    other.server.close()
  })
  await index.pass()
  assert.deepEqual((await get(url, `/v1/folders/${a.folder}`)), { status: 404, body: { error: 'unknown' } })
  assert.deepEqual(index.store.all('SELECT host FROM hosts').map((r) => r.host), [other.url])
  assert.equal(index.store.get('SELECT count(*) AS n FROM entries')!.n, 0)
  // What it first saw stays, for good.
  assert.equal(index.store.get('SELECT count(*) AS n FROM seen')!.n, 1)
})

test('what it cannot answer: a bad id, an unknown one, an unknown route, another method', async (t) => {
  const other = await fakeHost(() => ({ cursor: 0, bytes: new Uint8Array() }))
  const { index, url } = await startIndex([other.url])
  t.after(async () => {
    await index.close()
    other.server.close()
  })
  const a = await person(14)
  const bad = { status: 400, body: { error: 'bad_request' } }
  const unknown = { status: 404, body: { error: 'unknown' } }
  assert.deepEqual(await get(url, '/v1/folders/not-a-folder'), bad)
  assert.deepEqual(await get(url, '/v1/profiles/not-a-profile-id'), bad)
  assert.deepEqual(await get(url, '/v1/seen?after=-1'), bad)
  assert.deepEqual(await get(url, '/v1/seen?after=1.5'), bad)
  assert.deepEqual(await get(url, `/v1/folders/${a.folder}`), unknown)
  assert.deepEqual(await get(url, `/v1/profiles/${a.profileId}`), unknown)
  assert.deepEqual(await get(url, '/v1/folders'), unknown)
  assert.deepEqual(await get(url, `/v1/folders/${a.folder}/more`), unknown)
  assert.deepEqual(await get(url, '/v1/seen/1'), unknown)
  assert.deepEqual(await get(url, '/v2/folders'), unknown)
  const post = await fetch(`${url}/`, { method: 'POST' })
  assert.deepEqual([post.status, post.headers.get('allow'), await post.json()], [405, 'GET, HEAD', { error: 'method' }])
  const res = await fetch(`${url}/`)
  assert.equal(res.headers.get('access-control-allow-origin'), '*')
})
