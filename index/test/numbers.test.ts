// The two trips through the device with the real lists, proofs, handshakes and host.
import assert from 'node:assert/strict'
import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { type Entry, entry } from '@foundationforest/hosts'
import { REPORTS_VERSION, indexKey, listBytes, readList, reportsProof, trustProof } from '@foundationforest/indexes'
import { profileIdNumber } from '@foundationforest/keys'
import { madeForOf } from '@foundationforest/verifiers'
import { reportsInput } from '../../standard/indexes/dist/reports.js'
import { prove } from '../../standard/verifiers/dist/proof.js'
import { secretNumber } from '../../standard/verifiers/dist/verification.js'
import { DAY } from '../src/index-proofs.ts'
import { Pinned } from '../src/listings.ts'
import { PROOFS, REPORTS, TRUST_PROOFS } from '../src/paths.ts'
import {
  LISTED, PINNED, type Person, face, fakeHost, fieldOf, get, handshake, id, ownProof, pagesOf, person, profileOf,
  put, roleAsking, scratch, startHost, startIndex, stopCurve, testSecret,
} from './world.ts'

after(stopCurve)
const market = roleAsking(['text'])
const key = indexKey(testSecret).key
const top = '/v1/listings?market=' + market.market + '&order=top'
const artifacts = (kind: string) => {
  const path = fileURLToPath(new URL(`../../standard/indexes/proof/${kind}/setup/${kind}`, import.meta.url))
  return { wasm: path + '.wasm', zkey: path + '.zkey' }
}
async function list(url: string, kind: 'reports' | 'trust') {
  const res = await fetch(url + '/v1/' + kind)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/octet-stream')
  const bytes = await res.bytes()
  const taken = readList(bytes, key)
  assert.equal(taken.kind, kind)
  assert.equal(taken.days, 30)
  return { bytes, taken, line: (p: Person) => taken.lookup(profileIdNumber(p.profileId)).leaf.numbers }
}

test('empty lists, one signing for everyone, renewal without a change, restart and a change of key', async (t) => {
  const host = await fakeHost(pagesOf([]))
  t.after(() => host.server.close())
  let time = 1_000
  const dataDir = scratch()
  const open = (secret = testSecret) => startIndex([host.url], { dataDir, now: () => time, secret })
  const a = await open()
  t.after(() => a.index.close())
  assert.equal((await get(a.url, '/v1/reports')).status, 503)
  assert.deepEqual(await get(a.url, top), { status: 503, body: { error: 'not_ready' } })
  await a.index.pass()
  assert.equal((await get(a.url, top)).status, 200)
  assert.equal((await get(a.url, '/')).body.indexKey, key)
  const first = await list(a.url, 'reports')
  assert.deepEqual(first.taken.labels, PINNED.shapes.labels)
  const head = await fetch(a.url + '/v1/trust', { method: 'HEAD' })
  assert.deepEqual([head.status, head.headers.get('access-control-allow-origin'), (await head.bytes()).length], [200, '*', 0])
  assert.equal((await fetch(a.url + '/v1/reports', { method: 'POST' })).status, 405)
  const trust = await list(a.url, 'trust')
  time += 15 * DAY - 1
  await a.index.pass()
  assert.deepEqual((await list(a.url, 'reports')).bytes, first.bytes)
  await a.index.close()
  const b = await open()
  t.after(() => b.index.close())
  assert.deepEqual((await list(b.url, 'trust')).bytes, trust.bytes)
  assert.equal((await get(b.url, top)).status, 200)
  time++
  await b.index.pass()
  const next = await list(b.url, 'reports')
  assert.equal(next.taken.root, first.taken.root)
  assert.equal(next.taken.time, time)
  assert.equal((await list(b.url, 'trust')).taken.time, time)
  await b.index.close()
  const c = await open(crypto.getRandomValues(new Uint8Array(32)))
  t.after(() => c.index.close())
  assert.equal((await fetch(c.url + '/v1/trust')).status, 503)
  assert.equal((await get(c.url, top)).status, 503)
  await c.index.pass()
  const fresh = (await get(c.url, '/')).body.indexKey
  assert.notEqual(fresh, key)
  const bytes = await (await fetch(c.url + '/v1/trust')).bytes()
  assert.throws(() => readList(bytes, key))
  assert.equal(readList(bytes, fresh).key, fresh)
})

test('a voice goes from People to a review and report, the report comes back to People, and both expire', async (t) => {
  const host = await startHost()
  const start = Date.now() - 60_000
  let now = start
  const dataDir = scratch()
  const { index, url } = await startIndex([host.url], { now: () => now, dataDir, choices: { searchPage: 1 } })
  t.after(async () => { await index.close(); await host.close() })
  const [a, b, buyer, seller, other, unknown] = await Promise.all([
    person(180), person(181), person(180, market.other), person(181, market.label), person(182, market.label), person(183, 'unknown/role'),
  ])
  const profile = async (p: Person) => (await get(url, '/v1/profiles/' + p.profileId)).body
  const proofs = async (p: Person) => (await get(url, '/v1/folders/' + p.folder)).body.indexProofs
  const write = async (...entries: Entry[]) => {
    await put(host.url, ...entries)
    now++
    await index.pass()
  }
  const text = fieldOf(market.label, 'text').name
  for (const p of [a, b, buyer, seller, other, unknown]) await put(host.url, profileOf(p, [host.url], now), await ownProof(p, now))
  await write(entry(seller.writer, 'listing/high', { [text]: 'Green' }, now), entry(other.writer, 'listing/low', { [text]: 'Blue' }, now + 1))
  const initial = await list(url, 'reports')
  assert.equal((await profile(a)).tag, null)
  assert.equal((await profile(a)).trust, null)
  assert.equal((await list(url, 'trust')).taken.lookup(profileIdNumber(a.profileId)).listed, false)
  const zero = await reportsProof({ seed: a.seed, label: a.label, list: initial.taken, artifacts: artifacts('reports') })
  await write(entry(a.writer, zero.path, zero.body, now))
  const first = await list(url, 'trust')
  assert.deepEqual(first.line(a), [50, 40, 1])
  assert.equal((await profile(a)).judgment, 100)
  const copied = await trustProof({ seed: a.seed, from: a.label, label: buyer.label, list: first.taken, artifacts: artifacts('trust') })
  const about = (p: Person) => ({ subject: { profileId: p.profileId }, handshake: handshake(p, { folder: buyer.folder }, now) })
  const deal = about(seller)
  const voice = entry(buyer.writer, copied.path, copied.body, now)
  await write(
    voice,
    entry(buyer.writer, 'review/high', { ...deal, score: '9.2' }, now),
    entry(buyer.writer, 'review/low', { ...about(other), score: '4' }, now),
    entry(buyer.writer, 'report/one', deal, now),
    entry(buyer.writer, 'report/two', about(unknown), now),
    entry(b.writer, zero.path, zero.body, now), // copied from another folder
    entry(other.writer, copied.path, copied.body, now),
  )
  assert.equal((await proofs(b))[0].why, 'proof')
  assert.equal((await profile(b)).tag, null, 'a failed proof gives no tag')
  assert.equal((await proofs(other))[0].why, 'proof')
  assert.equal((await proofs(buyer))[0].used, true)
  assert.equal((await profile(buyer)).voice, 40)
  const feedback = (await get(url, '/v1/folders/' + buyer.folder + '/feedback')).body.feedback
  assert.equal(feedback.find((r: { path: string }) => r.path === 'report/two').why, 'market')
  const reported = await list(url, 'reports')
  assert.deepEqual(reported.line(seller), [40])
  assert.equal((await profile(a)).voice, 40, 'the earlier reports signing still counts')
  assert.deepEqual((await profile(seller)).rating, { value: 9.2, count: 1 })
  const high = (await get(url, top)).body
  assert.equal(high.order, 'top')
  assert.equal(high.listings[0].id, 'high')
  assert.deepEqual(high.listings[0].by, { confidence: 75, tag: null, voice: null, trust: null, rating: { value: 9.2, count: 1 } })
  assert.deepEqual((await get(url, '/v1/listings/' + seller.folder + '/high')).body.by, high.listings[0].by)
  assert.equal((await get(url, top + '&after=' + high.cursor)).body.listings[0].id, 'low')
  assert.equal((await get(url, top + '&q=Blue')).body.listings[0].id, 'low')
  assert.equal((await get(url, '/v1/listings?order=top')).status, 400)
  assert.equal((await get(url, top + '&after=23')).status, 400)
  assert.equal((await get(url, '/v1/listings?after=' + high.cursor)).status, 400)

  const total = await reportsProof({ seed: b.seed, label: b.label, list: reported.taken, artifacts: artifacts('reports') })
  assert.equal(total.body.total, 40)
  await write(entry(b.writer, total.path, total.body, now))
  assert.deepEqual((await list(url, 'trust')).line(b), [30, 25, 1])
  const toSeller = await trustProof({ seed: b.seed, from: b.label, label: seller.label, list: (await list(url, 'trust')).taken, artifacts: artifacts('trust') })
  await write(entry(seller.writer, toSeller.path, toSeller.body, now), entry(a.writer, 'connection/b', { subject: { profileId: b.profileId } }, now))
  assert.equal((await profile(seller)).trust, 30)
  assert.equal((await profile(b)).reports, 0.4)
  assert.equal((await profile(b)).connections, 0)
  await write(entry(b.writer, 'connection/a', { subject: { profileId: a.profileId } }, now))
  assert.ok((await profile(b)).connections > 0)
  assert.ok((await profile(a)).judgment < 100)
  assert.equal((await profile(buyer)).voice, 40, 'a newer trust list still needs the device')
  // Start a copy of this count with one proof removed by entry and another by folder.
  const copy = scratch()
  cpSync(dataDir, copy, { recursive: true })
  const removed = [
    { folder: buyer.folder, entry: voice.id, date: '2026-12-15', reason: 'One entry' },
    { folder: b.folder, date: '2026-12-15', reason: 'Whole folder' },
  ]
  const cut = await startIndex([host.url], { dataDir: copy, now: () => now, lists: { hosts: [host.url], verifiers: LISTED, removed } })
  t.after(() => cut.index.close())
  await cut.index.pass()
  assert.equal((await get(cut.url, '/v1/profiles/' + buyer.profileId)).body.voice, null)
  assert.equal((await get(cut.url, '/v1/profiles/' + seller.profileId)).body.rating, null)
  assert.deepEqual((await list(cut.url, 'reports')).line(seller), [0])
  assert.equal((await list(cut.url, 'trust')).taken.lookup(profileIdNumber(b.profileId)).listed, false)
  assert.equal(cut.index.store.get('SELECT 1 FROM index_proofs WHERE folder IN (?, ?)', buyer.folder, b.folder), undefined)
  assert.equal((await get(cut.url, '/')).body.profileIds, 5)
  await cut.index.close()

  const connected = await profile(b)
  const rated = (await get(url, top)).body.listings[0]
  now = first.taken.time + 30 * DAY
  assert.equal((await profile(a)).tag, 'outdated')
  assert.equal((await profile(a)).trust, null)
  assert.deepEqual(await profile(b), connected, 'the previous publication still shows')
  assert.equal((await profile(buyer)).voice, 40, 'the last ms counts')
  assert.equal((await proofs(buyer))[0].used, true)
  assert.deepEqual((await get(url, top)).body.listings[0], rated)

  // Let the buyer's proof expire after the calculation has read it, before publication.
  const run = index.store.run.bind(index.store)
  index.store.run = (sql, ...params) => {
    if (sql.startsWith('INSERT INTO numbers')) {
      index.store.run = run
      now++
    }
    return run(sql, ...params)
  }
  await index.count()
  assert.equal(index.store.get('SELECT dirty FROM worked_out')!.dirty, 1)
  assert.equal((await profile(b)).connections, 0, 'the calculation still published')
  assert.equal((await list(url, 'reports')).taken.time, now - 1)
  assert.equal((await profile(buyer)).tag, 'outdated')
  assert.equal((await profile(buyer)).voice, null)
  assert.equal((await profile(buyer)).confidence, 75)
  assert.deepEqual((await profile(seller)).rating, { value: 9.2, count: 1 })
  assert.deepEqual((await get(url, top)).body.listings[0], rated)
  await index.pass()
  assert.equal(index.store.get('SELECT dirty FROM worked_out')!.dirty, 0)
  assert.equal((await profile(buyer)).tag, 'outdated')
  assert.equal((await proofs(buyer))[0].why, 'outdated')
  assert.equal((await profile(buyer)).voice, null)
  assert.equal((await profile(seller)).rating, null)
  assert.deepEqual((await list(url, 'reports')).line(seller), [0])
  assert.equal((await get(url, top)).body.listings[0].id, 'low', 'no weights, newest first')
  assert.equal((await get(url, '/v1/profiles/' + seller.profileId + '/reviews')).body.reports, 1)
  assert.equal((await profile(b)).reports, 0.4, 'the reports proof has a signing of its own')
  await write(entry(buyer.writer, copied.path, null, now - 30 * DAY))
  assert.deepEqual(await proofs(buyer), [])
  assert.equal((await profile(buyer)).tag, null, 'removing the expired proof removes Outdated')
})

// Drive one slice for a second folder of the same profile id, as for verification in world.ts.
// Two signings with different totals, and entry times in the opposite order.
test('one confidence across folders, the newest signing still shown, no publication on a failed settle', async (t) => {
  const entries: Entry[] = []
  const host = await fakeHost(pagesOf(entries, 100))
  t.after(() => host.server.close())
  const [a, b] = await Promise.all([person(185), person(185, 'people', 'second')])
  for (const p of [a, b]) entries.push(profileOf(p, [host.url], 10), await ownProof(p, 11, p === a ? id : undefined))
  const proof = async (p: Person, time: number, total: number) => {
    const labels = [p.label]
    const lines = [{ profileId: p.profileId, numbers: [total] }]
    const signed = readList(listBytes(indexKey(testSecret), { kind: 'reports', time, days: 30, lines, labels }), key)
    const { input, publicNumbers } = reportsInput(await secretNumber(p.seed), signed, {
      slice: labels, label: p.label, profileId: profileIdNumber(p.profileId), madeFor: madeForOf(p.folder),
      sumIn: 0n, blindIn: 0n, blindOut: 0n,
    })
    const slice = await prove(input, publicNumbers, artifacts('reports'))
    return { version: REPORTS_VERSION, signing: signed.signing, total, slices: [{ proof: slice }] }
  }
  let now = 30
  const open = (maxRounds: number) => startIndex([host.url], { maxRounds, now: () => now })
  const limited = await open(1)
  t.after(() => limited.index.close())
  await limited.index.pass()
  const prior = await list(limited.url, 'trust')
  const path = REPORTS + key
  const older = await proof(a, 20, 10)
  entries.push(entry(a.writer, path, older, 27), entry(b.writer, path, await proof(b, 21, 40), 26))
  await limited.index.pass()
  assert.deepEqual((await get(limited.url, '/')).body.numbers, { time: now, rounds: 1, settled: false })
  assert.deepEqual((await list(limited.url, 'trust')).bytes, prior.bytes)
  assert.equal((await get(limited.url, top)).status, 200)
  assert.equal(limited.index.store.get('SELECT chosen FROM numbers LIMIT 1')!.chosen, null)
  await limited.index.close()

  const { index, url } = await open(100)
  t.after(() => index.close())
  const profile = async () => (await get(url, '/v1/profiles/' + a.profileId)).body
  const proofs = async (p: Person) => (await get(url, '/v1/folders/' + p.folder)).body.indexProofs
  await index.pass()
  assert.equal((await profile()).confidence, 95)
  assert.equal((await profile()).reports, 0.4)
  assert.equal((await proofs(a))[0].used, false)
  assert.equal((await proofs(b))[0].used, true)
  entries.push(entry(b.writer, path, null, ++now))
  await index.pass()
  assert.equal((await profile()).reports, 0.1)
  assert.deepEqual(await proofs(b), [])
  entries.push(entry(a.writer, path, { ...older, version: 'unknown' }, ++now),
    entry(b.writer, TRUST_PROOFS + key, older, now),
    entry(b.writer, REPORTS + indexKey(crypto.getRandomValues(new Uint8Array(32))).key, older, now))
  await index.pass()
  assert.equal((await proofs(a))[0].why, 'version')
  assert.deepEqual((await proofs(b)).map((p: { why: string }) => p.why), ['key', 'label'])
  assert.equal((await profile()).tag, null)
  assert.equal((await profile()).trust, null)
})

test('a failed write and a restart never show half a calculation, even while a large folder is being read', async (t) => {
  const entries: Entry[] = []
  const host = await fakeHost(pagesOf(entries, 500))
  t.after(() => host.server.close())
  const dataDir = scratch()
  const open = () => startIndex([host.url], { dataDir, now: () => 100 })
  const a = await open()
  t.after(() => a.index.close())
  const p = await person(186, market.label)
  entries.push(profileOf(p, [host.url], 1), await ownProof(p, 2))
  for (let i = 0; i < 201; i++) entries.push(entry(p.writer, TRUST_PROOFS + i.toString(16).padStart(64, '0'), {}, 3))
  await a.index.pass()
  const path = '/v1/profiles/' + p.profileId
  const initial = await list(a.url, 'trust')
  assert.equal((await get(a.url, path)).body.confidence, 75)
  const before = (await get(a.url, '/v1/folders/' + p.folder)).body.indexProofs
  assert.equal(before.length, 201)
  assert.equal(new Set(before.map((r: { key: string }) => r.key)).size, 201)
  assert.ok(before.every((r: { why: string }) => r.why === 'key'))

  // Fail just after the worker has written the numbers, before switching generations.
  a.index.store.db.exec("CREATE TEMP TRIGGER stop BEFORE INSERT ON ratings BEGIN SELECT RAISE(ABORT, 'write failed'); END")
  entries.push(await ownProof(p, 4, id))
  await assert.rejects(a.index.pass(), /write failed/)
  assert.equal((await get(a.url, path)).body.confidence, 75)
  assert.deepEqual((await list(a.url, 'trust')).bytes, initial.bytes)
  await a.index.close()
  const b = await open()
  t.after(() => b.index.close())
  assert.equal((await get(b.url, path)).body.confidence, 75)
  await b.index.pass()
  assert.equal((await get(b.url, path)).body.confidence, 95)
  assert.equal(b.index.store.get('SELECT count(*) AS n FROM numbers')!.n, 1)
  assert.deepEqual((await list(b.url, 'trust')).bytes, initial.bytes)
})

test('which proof paths a change of profile id, shapes or index key checks again', async (t) => {
  const entries: Entry[] = []
  const host = await fakeHost(pagesOf(entries, 100))
  t.after(() => host.server.close())
  const dataDir = scratch()
  const p = await person(187, market.label)
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const own = TRUST_PROOFS + key
  const other = TRUST_PROOFS + indexKey(secret).key
  entries.push(profileOf(p, [host.url], 1), await ownProof(p, 2),
    entry(p.writer, own, { version: 'unknown' }, 3), entry(p.writer, other, { version: 'unknown' }, 3))
  const a = await startIndex([host.url], { dataDir })
  t.after(() => a.index.close())
  await a.index.pass()

  // Losing the profile id rechecks this index's path alone, however many others are held.
  const read: string[] = []
  const getRow = a.index.store.get.bind(a.index.store)
  a.index.store.get = (sql, ...params) => {
    if (sql.startsWith('SELECT bytes FROM entries') && String(params[1]).startsWith(TRUST_PROOFS)) read.push(String(params[1]))
    return getRow(sql, ...params)
  }
  entries.push(entry(p.writer, PROOFS + face.key, null, 4))
  await a.index.pass()
  assert.deepEqual(read, [own])
  assert.equal(getRow('SELECT why FROM index_proofs WHERE path = ?', own)!.why, 'folder')
  entries.push(await ownProof(p, 5))
  await a.index.pass()
  assert.equal(getRow('SELECT why FROM index_proofs WHERE path = ?', own)!.why, 'version')
  await a.index.close()

  const shapes = new Pinned(PINNED.shapes, 'a'.repeat(40))
  const viewed: string[] = []
  const b = await startIndex([host.url], { dataDir, shapes, afterCount: (folder) => viewed.push(folder) })
  t.after(() => b.index.close())
  await b.index.pass()
  assert.deepEqual(viewed, [], 'a shapes move needs no whole count for an index proof')
  await b.index.close()

  const c = await startIndex([host.url], { dataDir, shapes, secret })
  t.after(() => c.index.close())
  await c.index.pass()
  assert.equal(c.index.store.get('SELECT why FROM index_proofs WHERE path = ?', own)!.why, 'key')
  assert.equal(c.index.store.get('SELECT why FROM index_proofs WHERE path = ?', other)!.why, 'version')
})
