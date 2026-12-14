// lists/removed.json: as shipped and as a person might write it, and what a line does end to end: an
// entry it names is not shown and does not count, a folder it names alone holds nothing and never
// counts, whatever a host serves again, and the lines are published whole.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Entry, entry } from '@foundationforest/hosts'
import { checkRemoved, readLists } from '../src/lists.ts'
import { LISTED, type Person, fakeHost, fieldOf, get, handshake, ownProof, pagesOf, person, profileOf, roleAsking, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
const M = roleAsking(['text'])
const text = fieldOf(M.label, 'text')
const [seller, buyer, spammer] = await Promise.all([person(110, M.label), person(111, M.other), person(112, M.label)])
const ID = 'ab'.repeat(32)

test('the list as shipped is empty, and one that is not exactly right stops the start, and says why', () => {
  assert.deepEqual(readLists().removed, [])
  const folder = seller.folder
  for (const [value, why] of [
    [{ removed: {} }, /lists its removals/],
    [{ removed: [], more: 1 }, /does not take: more/],
    [{ removed: [{ reason: 'x' }] }, /needs date/],
    [{ removed: [{ date: '2026-12-14' }] }, /needs reason/],
    [{ removed: [{ date: '2026-02-30', reason: 'x' }] }, /a day, YYYY-MM-DD/],
    [{ removed: [{ date: '14/12/2026', reason: 'x' }] }, /a day, YYYY-MM-DD/],
    [{ removed: [{ date: '2026-12-14', reason: ' ' }] }, /reason is text/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', folder: 'not a folder' }] }, /not a folder id/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', folder, entry: ID.toUpperCase() }] }, /64 lowercase hex/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', entry: ID }] }, /needs its folder/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', folder, path: 'listing/one' }] }, /does not take: path/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', folder }, { date: '2026-12-15', reason: 'y', folder }] }, /folder .* twice/],
    [{ removed: [{ date: '2026-12-14', reason: 'x', folder, entry: ID }, { date: '2026-12-15', reason: 'y', folder, entry: ID }] }, /entry .* twice/],
  ] as const)
    assert.throws(() => checkRemoved(value), why)
  // Lines with neither id may repeat; one entry and its whole folder are two lines.
  const lines = [
    { date: '2026-12-14', reason: 'a file' },
    { date: '2026-12-14', reason: 'a file' },
    { date: '2026-12-14', reason: 'one listing', folder, entry: ID },
    { date: '2026-12-15', reason: 'the folder', folder },
  ]
  assert.deepEqual(checkRemoved({ removed: lines }), lines)
})

test('an entry it names is not shown and does not count, a folder it names alone holds nothing, and a host serving either again changes nothing', async (t) => {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served)(at))
  t.after(() => host.server.close())
  const dataDir = scratch()
  const clock = { now: T + 3_600_000 }
  const folderOf = async (p: Person) => [profileOf(p, [host.url], T), await ownProof(p, T)]
  const listing = (p: Person, id: string, words: string, time: number) => entry(p.writer, `listing/${id}`, { [text.name]: words }, time)

  const one = listing(seller, 'one', 'A red bike', T + 1)
  const two = listing(seller, 'two', 'A blue bike', T + 2)
  const spam = listing(spammer, 'spam', 'A green bike', T + 3)
  const shake = handshake(seller, { folder: buyer.folder }, T + 4)
  const review = entry(buyer.writer, 'review/1', { subject: { profileId: seller.profileId }, score: '9', handshake: shake }, T + 5)
  const report = entry(buyer.writer, 'report/1', { subject: { profileId: seller.profileId }, text: 'Not who they say', handshake: shake }, T + 6)
  served.push(...(await folderOf(seller)), ...(await folderOf(buyer)), ...(await folderOf(spammer)), one, two, spam, review, report)

  // Counted first with no line: everything counts.
  const first = await startIndex([host.url], { dataDir, now: () => clock.now })
  let open = true
  t.after(() => open && first.index.close())
  await first.index.pass()
  // A page shows a profile id once, so the seller's listings are searched by folder too.
  const ids = async (url: string, q: string) => ((await get(url, `/v1/listings?${q}`)).body.listings as { id: string }[]).map((l) => l.id)
  const search = async (url: string) => [await ids(url, `market=${M.market}`), await ids(url, `folder=${seller.folder}`)]
  assert.deepEqual(await search(first.url), [['spam', 'two'], ['two', 'one']])
  assert.equal((await get(first.url, `/v1/profiles/${seller.profileId}/reviews`)).body.reports, 1)
  assert.equal((await get(first.url, `/v1/folders/${spammer.folder}`)).body.counts, true)
  await first.index.close()
  open = false

  // The same file started again with three lines: what each names that is held goes at the first count.
  const removed = [
    { date: '2026-12-14', reason: 'Illegal goods', folder: seller.folder, entry: one.id },
    { date: '2026-12-14', reason: 'A court order', folder: buyer.folder, entry: report.id },
    { date: '2026-12-15', reason: 'Spam', folder: spammer.folder },
    { date: '2026-12-15', reason: 'A photo' },
  ]
  const { index, url } = await startIndex([host.url], { dataDir, now: () => clock.now, lists: { hosts: [host.url], verifiers: LISTED, removed } })
  t.after(() => index.close())
  await index.pass()

  assert.deepEqual(await search(url), [['two'], ['two']])
  assert.equal((await get(url, `/v1/listings/${seller.folder}/one`)).status, 404)
  assert.equal((await get(url, `/v1/listings/${seller.folder}/two`)).body.listed, true)
  // The report goes; the review the same handshake stands behind still counts.
  const reviews = (await get(url, `/v1/profiles/${seller.profileId}/reviews`)).body
  assert.equal(reviews.reports, 0)
  assert.deepEqual(reviews.reviews.map((r: { path: string; counts: boolean }) => [r.path, r.counts]), [['review/1', true]])
  assert.deepEqual(((await get(url, `/v1/folders/${buyer.folder}/feedback`)).body.feedback as { path: string }[]).map((f) => f.path), ['review/1'])

  // What it names is held no more, from any folder.
  const held = (sql: string, ...p: string[]) => index.store.all(sql, ...p).length
  assert.equal(held('SELECT 1 FROM entries WHERE id IN (?, ?)', one.id, report.id), 0)
  assert.equal(held('SELECT 1 FROM entries WHERE folder = ?', spammer.folder), 0)
  assert.equal(held('SELECT 1 FROM listings WHERE folder = ?', spammer.folder), 0)

  // A folder's answer gives its lines; one named alone says removed, holding nothing.
  const sellerAnswer = (await get(url, `/v1/folders/${seller.folder}`)).body
  assert.equal(sellerAnswer.counts, true)
  assert.deepEqual(sellerAnswer.removed, [{ entry: one.id, date: '2026-12-14', reason: 'Illegal goods' }])
  assert.deepEqual((await get(url, `/v1/folders/${spammer.folder}`)).body, {
    folder: spammer.folder,
    counts: false,
    why: 'removed',
    profileId: null,
    profile: null,
    proofs: [],
    indexProofs: [],
    ignored: [],
    listings: { listed: 0, notListed: [] },
    removed: [{ entry: null, date: '2026-12-15', reason: 'Spam' }],
  })
  assert.equal((await get(url, `/v1/profiles/${spammer.profileId}`)).status, 404)
  assert.equal((await get(url, `/v1/listings/${spammer.folder}/spam`)).status, 404)

  // A host serving the folder again, and a new listing of it: nothing of it is held after the count.
  served.push(entry(spammer.writer, 'listing/again', { [text.name]: 'A bike again' }, T + 7), ...(await folderOf(spammer)))
  await index.pass()
  assert.equal(held('SELECT 1 FROM entries WHERE folder = ?', spammer.folder), 0)
  assert.deepEqual(await search(url), [['two'], ['two']])

  // The lines, published whole, in order.
  assert.equal((await get(url, '/')).body.removed, 4)
  const page = (await get(url, '/v1/removed')).body
  assert.deepEqual(page, {
    removed: removed.map((r, i) => ({ n: i + 1, date: r.date, reason: r.reason, folder: r.folder ?? null, entry: r.entry ?? null })),
    cursor: 4,
  })
  assert.deepEqual((await get(url, '/v1/removed?after=4')).body, { removed: [], cursor: 4 })
  assert.equal((await get(url, '/v1/removed?after=x')).status, 400)
})
