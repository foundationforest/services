// Three of the README's promises, checked: it has no hidden input, so two indexes given the same
// hosts, lists and clock answer the same, however each read; every folder it holds can be read, one
// not counted yet included; and it logs no request, and a failure of its own with its route alone,
// never the id asked.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, entry, profileEntry } from '@foundationforest/hosts'
import { accessKey, newAccessKeyId } from '@foundationforest/keys'
import { PROOFS } from '../src/paths.ts'
import { face, fakeHost, get, id, ownProof, pagesOf, person, profileOf, proofBody, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000
const now = () => 100_000

test('no hidden input: the same hosts, lists and clock give the same answers, whatever the pages', async (t) => {
  const [a, b, c, d] = [await person(70), await person(71), await person(72), await person(73)]
  let per = 1
  let entries: Entry[] = []
  const host = await fakeHost((after) => pagesOf(entries, per)(after))
  const unlistedId = newAccessKeyId()
  const unlisted = { folder: b.folder, id: unlistedId, key: await accessKey(b.main.secret, unlistedId) }
  entries = [
    // a counts.
    profileOf(a, [host.url], T),
    await ownProof(a, T + 1),
    // b's proof is made again, in a newer entry; and a key it never lists signed an entry that waits, then goes.
    profileOf(b, [host.url], T),
    await ownProof(b, T + 1),
    entry(unlisted, PROOFS + id.key, { not: 'listed' }, T + 2),
    entry(b.writer, PROOFS + face.key, await proofBody(b.seed, b.label, b.folder), T + 3),
    // c is deleted.
    profileOf(c, [host.url], T),
    await ownProof(c, T + 1),
    profileEntry(c.main, null, T + 4),
    // d shows a proof made for a's folder.
    profileOf(d, [host.url], T),
    entry(d.writer, PROOFS + face.key, await proofBody(a.seed, a.label, a.folder), T + 1),
  ]
  const answers = []
  for (const size of [entries.length, 1]) {
    per = size
    const { index, url } = await startIndex([host.url], { now })
    while (await index.pass());
    // What it remembers is published whole at the routes GET / lists, which answer the same too.
    const { remembers } = (await get(url, '/')).body as { remembers: string[] }
    assert.ok(remembers.length)
    const routes = [...[a, b, c, d].map((p) => `/v1/folders/${p.folder}`), ...[a, b, c, d].map((p) => `/v1/profiles/${p.profileId}`), ...remembers]
    const got = await Promise.all(routes.map(async (route) => [route, route === '/v1/reports' || route === '/v1/trust' ? await fetch(url + route).then(async (r) => ({ status: r.status, bytes: await r.bytes() })) : await get(url, route)] as const))
    for (const route of remembers) assert.equal(got.find(([r]) => r === route)![1].status, 200, route)
    answers.push(got)
    await index.close()
  }
  t.after(() => host.server.close())
  assert.deepEqual(answers[1], answers[0])
  assert.deepEqual(
    answers[0]!.slice(0, 4).map(([, answer]) => [(answer as { body: { counts: boolean; why: string } }).body.counts, (answer as { body: { why: string } }).body.why]),
    [
      [true, null],
      [true, null],
      [false, 'deleted'],
      [false, 'unverified'],
    ],
  )
})

test('no request is logged, and a failure of its own is logged with its route, never the id asked', async (t) => {
  const a = await person(74)
  let entries: Entry[] = []
  const host = await fakeHost((after) => pagesOf(entries)(after))
  entries = [profileOf(a, [host.url], T)]
  const { index, url, logs } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.pass()

  const printed: unknown[] = []
  const console_ = globalThis.console
  const kept = { log: console_.log, info: console_.info, warn: console_.warn, error: console_.error, debug: console_.debug }
  for (const name of Object.keys(kept) as (keyof typeof kept)[]) console_[name] = (...args: unknown[]) => void printed.push(args)
  try {
    for (const path of ['/', `/v1/folders/${a.folder}`, `/v1/profiles/${a.profileId}`, '/v1/seen', '/v1/folders/nope', '/v2/']) await get(url, path)
    await fetch(`${url}/`, { method: 'POST' })
    await fetch(`${url}/`, { method: 'HEAD' })
    assert.deepEqual([logs, printed], [[], []])

    // Its file closed under it: each request fails, and its log line names the route, not the id.
    index.store.db.close()
    assert.deepEqual(await get(url, `/v1/folders/${a.folder}`), { status: 500, body: { error: 'failed' } })
    assert.deepEqual(await get(url, `/v1/profiles/${a.profileId}`), { status: 500, body: { error: 'failed' } })
  } finally {
    Object.assign(console_, kept)
  }
  assert.deepEqual(printed, [])
  assert.deepEqual(
    logs.map((l) => l.split(':')[0]),
    ['500 GET /v1/folders', '500 GET /v1/profiles'],
  )
  for (const line of logs) {
    assert.ok(!line.includes(a.folder) && !line.includes(a.profileId), line)
  }
})

test('every folder it holds can be read here: one read and not counted yet says so', async (t) => {
  const a = await person(75)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  served.push(profileOf(a, [host.url], T))
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.read()
  assert.deepEqual(await get(url, `/v1/folders/${a.folder}`), {
    status: 200,
    body: { folder: a.folder, counts: false, why: 'uncounted', profileId: null, profile: null, proofs: [], indexProofs: [], ignored: [], listings: { listed: 0, notListed: [] }, removed: [] },
  })
  await index.count()
  assert.equal((await get(url, `/v1/folders/${a.folder}`)).body.why, 'unverified')
})
