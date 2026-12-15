// Reviews, reports and connections: which count and why, by profile id, with real handshakes signed by
// a main key, served by a host that serves whatever a test gives it; the links they hang on and the
// links' clock; what waits on a folder and is judged when it arrives; a move of the shapes; and every
// query about them read by an index.

import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { type Body, type Entry, entry, listKey, lockedEntry, profileEntry, readEntry } from '@foundationforest/hosts'
import { folderKey } from '@foundationforest/keys'
import { PEOPLE } from '@foundationforest/shapes'
import { HANDSHAKE_SAYS, yearsAfter } from '../src/feedback.ts'
import { Pinned } from '../src/listings.ts'
import { PROOFS } from '../src/paths.ts'
import { PINNED, type Person, another, face, fakeHost, get, handshake, ownProof, pagesOf, person, profileOf, proofBody, roleAsking, rows, scratch, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
/** The market its profiles deal in, and a role of another market. */
const M = roleAsking([])
const ELSEWHERE = (() => {
  const m = PINNED.shapes.directory.markets.find((x) => x.name !== M.market)!
  return `${m.name}/${m.roles[0]!.role}`
})()

const [seller, buyer, other, outsider, friend, pal, late, later] = await Promise.all([
  person(90, M.label),
  person(91, M.other),
  person(92, M.other),
  person(93, ELSEWHERE),
  person(94, 'people'),
  person(95, 'people'),
  person(96, M.label),
  person(97, M.label),
])

/** One host that serves what a test adds, and an index reading it at a clock the test moves. */
async function world(t: { after: (fn: () => unknown) => void }, dataDir = scratch()) {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served)(at))
  const clock = { now: T + 3_600_000 }
  const started = await startIndex([host.url], { dataDir, now: () => clock.now })
  t.after(async () => {
    await started.index.close()
    host.server.close()
  })
  /** A person's folder: its profile entry naming this host, and its own proof. */
  const folder = async (p: Person, more: Body = {}) => [profileOf(p, [host.url], T, more), await ownProof(p, T)]
  return { ...started, host, clock, served, add: (...entries: Entry[]) => served.push(...entries), folder }
}

const review = (writer: Person, id: string, body: Body, time: number) => entry(writer.writer, `review/${id}`, body, time)
/** A review's or a report's body about a profile id, with its handshake. */
const about = (p: Person, more: Body = {}): Body => ({ subject: { profileId: p.profileId }, ...more })
/** One said thing, as a route shows it, by its path: whether it counts, why, and what it says. */
const verdict = (s: { path: string; counts: boolean; why: string | null; says: string | null }) => [s.path, s.counts, s.why, s.says]
const said = async (url: string, p: Person) => ((await get(url, `/v1/folders/${p.folder}/feedback`)).body.feedback as Parameters<typeof verdict>[0][]).map(verdict)

/** The same handshake with one byte of its signature changed. */
function forged(shake: string): string {
  const bytes = Buffer.from(shake, 'base64url')
  bytes[bytes.length - 1]! ^= 1
  return bytes.toString('base64url')
}

test('a review and a report count with the handshake their subject gave, and every route shows them', async (t) => {
  const { index, url, add, folder } = await world(t)
  add(...(await folder(seller)), ...(await folder(buyer)))
  const shake = handshake(seller, { folder: buyer.folder }, T + 5)
  const r = review(buyer, '1', about(seller, { score: '9', text: 'On time', listing: { folder: seller.folder, id: 'one' }, handshake: shake }), T + 10)
  const report = entry(buyer.writer, 'report/1', about(seller, { text: 'Not who they say', handshake: shake }), T + 11)
  add(r, report)
  await index.pass()

  // About a profile id or a listing, a body comes without its handshake, which giver stands for.
  const { handshake: _, ...bare } = r.fields.body!
  const shown = {
    folder: buyer.folder,
    path: 'review/1',
    kind: 'review',
    entry: r.id,
    time: T + 10,
    writer: buyer.profileId,
    subject: { profileId: seller.profileId },
    about: seller.profileId,
    listing: { folder: seller.folder, id: 'one' },
    giver: seller.folder,
    counts: true,
    why: null,
    says: null,
    body: bare,
  }
  assert.deepEqual((await get(url, `/v1/profiles/${seller.profileId}/reviews`)).body, { profileId: seller.profileId, reports: 1, reviews: [shown], cursor: null })
  // The listing need not be held: its reviews are found by where it is.
  assert.deepEqual((await get(url, `/v1/listings/${seller.folder}/one/reviews`)).body, { folder: seller.folder, id: 'one', reviews: [shown], cursor: null })
  assert.deepEqual(await said(url, buyer), [
    ['report/1', true, null, null],
    ['review/1', true, null, null],
  ])
  // A folder's own route shows each body whole.
  assert.deepEqual((await get(url, `/v1/folders/${buyer.folder}/feedback`)).body.feedback.map((s: { body: Body }) => s.body), [report.fields.body, r.fields.body])
  const links = (await get(url, '/v1/links')).body
  assert.deepEqual(
    links.links.sort((a: { folder: string }, b: { folder: string }) => (a.folder < b.folder ? -1 : 1)),
    [
      { folder: seller.folder, profileId: seller.profileId, label: M.label, ended: null },
      { folder: buyer.folder, profileId: buyer.profileId, label: M.other, ended: null },
    ].sort((a, b) => (a.folder < b.folder ? -1 : 1)),
  )
  assert.equal(links.cursor, 2)
  assert.deepEqual((await get(url, '/v1/links?after=2')).body, { links: [], cursor: 2 })
  assert.deepEqual((await get(url, '/')).body.remembers, ['/v1/seen', '/v1/links', '/v1/reports', '/v1/trust'])

  // A second pass with nothing new changes nothing.
  const before = ['feedback', 'links', 'reported'].map((table) => rows(index, table))
  await index.pass()
  assert.deepEqual(['feedback', 'links', 'reported'].map((table) => rows(index, table)), before)

  // Cursors written any other way, and routes that are none.
  for (const path of [`/v1/profiles/${seller.profileId}/reviews?after=1`, `/v1/profiles/x/reviews`, `/v1/links?after=-1`, `/v1/listings/${seller.folder}/One/reviews`]) {
    assert.equal((await get(url, path)).status, 400, path)
  }
  for (const path of [`/v1/profiles/${seller.profileId}/listings`, `/v1/folders/${seller.folder}/reviews`, `/v1/listings/${seller.folder}/one/reports`]) {
    assert.deepEqual(await get(url, path), { status: 404, body: { error: 'unknown' } }, path)
  }
})

test('a review that does not count says why, in the order checked, and a report from People or about People does not count', async (t) => {
  const { index, url, add, folder } = await world(t)
  add(...(await folder(seller)), ...(await folder(buyer, { folderKey: 1 })), ...(await folder(other)), ...(await folder(outsider)), ...(await folder(friend)))
  await index.pass()
  const shake = handshake(seller, { folder: buyer.folder }, T + 5)
  let time = T + 100
  /** Buyer's review/1 written again with this body: what it says once counted. */
  const as = async (body: Body) => {
    add(review(buyer, '1', body, time++))
    await index.pass()
    return (await said(url, buyer)).find(([path]) => path === 'review/1')!.slice(1)
  }
  const fits = (body: Body) => index.pinned.shapes.checkEntry(M.other, 'review', body)
  const bad = about(seller, { score: '11', handshake: shake })
  assert.deepEqual(await as(bad), [false, 'fits', fits(bad)])
  assert.deepEqual(await as(about(seller, { handshake: shake })), [false, 'score', null])
  assert.deepEqual(await as({ subject: { profileId: buyer.profileId }, score: '9', handshake: handshake(seller, { folder: buyer.folder }, T + 6) }), [false, 'self', null])
  assert.deepEqual(await as(about(seller, { score: '9' })), [false, 'handshake', HANDSHAKE_SAYS.none])
  assert.deepEqual(await as(about(seller, { score: '9', handshake: handshake(seller, { folder: other.folder }, T + 7) })), [false, 'handshake', HANDSHAKE_SAYS.other])
  assert.deepEqual(await as(about(seller, { score: '9', handshake: forged(shake) })), [false, 'handshake', HANDSHAKE_SAYS.forged])
  // For the writer's profile id, from any of its folders: it holds.
  assert.deepEqual(await as(about(seller, { score: '9', handshake: handshake(seller, { profileId: buyer.profileId }, T + 8) })), [true, null, null])
  // Its listing is in a third folder; then in the giver's, held or not.
  assert.deepEqual(await as(about(seller, { score: '9', handshake: shake, listing: { folder: other.folder, id: 'x' } })), [false, 'listing', null])
  assert.deepEqual(await as(about(seller, { score: '9', handshake: shake, listing: { folder: seller.folder, id: 'gone' } })), [true, null, null])
  // About a profile in another market, with that profile's handshake.
  assert.deepEqual(await as(about(outsider, { score: '9', handshake: handshake(outsider, { folder: buyer.folder }, T + 9) })), [false, 'market', null])
  const locked = await lockedEntry(buyer.writer, 'review/1', about(seller, { score: '9', handshake: shake }), time++, { count: 1, key: await folderKey(buyer.main.secret, 1) })
  add(locked)
  await index.pass()
  assert.deepEqual((await said(url, buyer))[0], ['review/1', false, 'locked', null])

  // A writer's newest stands: an older review that would count says latest, and while the newest does
  // not count, neither does the older.
  add(review(buyer, '2', about(seller, { score: '7', handshake: shake }), time++))
  await index.pass()
  add(review(buyer, '3', about(seller, { score: '2' }), time++))
  await index.pass()
  assert.deepEqual(await said(url, buyer), [
    ['review/1', false, 'locked', null],
    ['review/2', false, 'latest', null],
    ['review/3', false, 'handshake', HANDSHAKE_SAYS.none],
  ])
  assert.deepEqual((await get(url, `/v1/profiles/${seller.profileId}/reviews`)).body.reviews.map((r: { path: string }) => r.path), ['review/3'])
  // The newest deleted, the older counts.
  add(entry(buyer.writer, 'review/3', null, time++))
  await index.pass()
  assert.deepEqual((await said(url, buyer)).slice(1), [['review/2', true, null, null]])

  // From People, a review and a report are held, with why people.
  add(entry(friend.writer, 'report/1', about(seller, { handshake: handshake(seller, { folder: friend.folder }, T + 9) }), time++))
  add(review(friend, '1', about(seller, { score: '9', handshake: handshake(seller, { folder: friend.folder }, T + 9) }), time++))
  // A report about a People profile, with its handshake: market.
  add(entry(buyer.writer, 'report/1', about(friend, { handshake: handshake(friend, { folder: buyer.folder }, T + 9) }), time++))
  await index.pass()
  assert.deepEqual(await said(url, friend), [
    ['report/1', false, 'people', null],
    ['review/1', false, 'people', null],
  ])
  assert.deepEqual((await said(url, buyer))[0], ['report/1', false, 'market', null])
  assert.deepEqual((await get(url, `/v1/profiles/${friend.profileId}/reviews`)).body, { profileId: friend.profileId, reports: 0, reviews: [], cursor: null })
})

test('what waits on a folder is judged when that folder counts, and newest first pages go on from their cursor', async (t) => {
  const { index, url, add, folder } = await world(t)
  add(...(await folder(seller)), ...(await folder(buyer)), ...(await folder(other)))
  // About a folder not read yet, with its handshake; and about a profile id whose giver is not read yet.
  add(review(buyer, '1', { subject: { folder: late.folder }, score: '8', handshake: handshake(late, { folder: buyer.folder }, T + 5) }, T + 10))
  add(review(other, '1', about(later, { score: '6', handshake: handshake(later, { profileId: other.profileId }, T + 5) }), T + 11))
  // One that fails an earlier check waits too, so it learns its profile id.
  add(review(other, '3', { subject: { folder: late.folder } }, T + 9))
  await index.pass()
  assert.deepEqual(await said(url, buyer), [['review/1', false, 'subject', null]])
  assert.deepEqual(await said(url, other), [
    ['review/1', false, 'handshake', HANDSHAKE_SAYS.unlinked],
    ['review/3', false, 'score', null],
  ])
  assert.deepEqual(rows(index, 'feedback').map((r) => r.waits).sort(), [late.folder, late.folder, later.folder].sort())

  add(...(await folder(late)), ...(await folder(later)))
  await index.pass()
  assert.deepEqual([await said(url, buyer), await said(url, other)], [[['review/1', true, null, null]], [['review/1', true, null, null], ['review/3', false, 'score', null]]])
  assert.deepEqual(
    rows(index, 'feedback').map((r) => [r.path, r.folder, r.about, r.waits]).sort(),
    [['review/1', buyer.folder, late.profileId, null], ['review/1', other.folder, later.profileId, null], ['review/3', other.folder, late.profileId, null]].sort(),
  )
  assert.deepEqual(rows(index, 'rejudge'), [])

  // Three writers' reviews of one profile id, newest first, a page of two.
  add(review(seller, '1', about(late, { score: '5', handshake: handshake(late, { folder: seller.folder }, T + 5) }), T + 12))
  add(review(other, '2', about(late, { score: '4', handshake: handshake(late, { folder: other.folder }, T + 5) }), T + 13))
  const small = await startIndex(index.lists.hosts, { now: () => T + 3_600_000, choices: { feedbackPage: 2 } })
  t.after(() => small.index.close())
  await small.index.pass()
  const first = (await get(small.url, `/v1/profiles/${late.profileId}/reviews`)).body
  assert.deepEqual(first.reviews.map((r: { folder: string }) => r.folder), [other.folder, seller.folder])
  assert.equal(first.cursor, `${T + 12}.${first.reviews[1].entry}`)
  const next = (await get(small.url, `/v1/profiles/${late.profileId}/reviews?after=${first.cursor}`)).body
  assert.deepEqual([next.reviews.map((r: { folder: string }) => r.folder), next.cursor], [[buyer.folder], null])
})

test('a connection counts when each side holds one about the other, and stops on both sides when one is deleted', async (t) => {
  const { index, url, add, folder } = await world(t)
  add(...(await folder(friend)), ...(await folder(pal)), ...(await folder(buyer)))
  add(entry(friend.writer, 'connection/1', { subject: { profileId: pal.profileId } }, T + 10))
  // By folder: it stands for the profile id that folder counts with.
  add(entry(pal.writer, 'connection/1', { subject: { folder: friend.folder } }, T + 11))
  // In a market profile, a connection does not fit.
  add(entry(buyer.writer, 'connection/1', { subject: { profileId: pal.profileId } }, T + 12))
  await index.pass()
  assert.deepEqual([await said(url, friend), await said(url, pal)], [[['connection/1', true, null, null]], [['connection/1', true, null, null]]])
  assert.deepEqual(await said(url, buyer), [['connection/1', false, 'fits', index.pinned.shapes.checkEntry(M.other, 'connection', { subject: { profileId: pal.profileId } })]])
  const shown = (await get(url, `/v1/profiles/${pal.profileId}/connections`)).body
  assert.deepEqual([shown.connections.map((c: { about: string; counts: boolean }) => [c.about, c.counts]), shown.cursor], [[[friend.profileId, true]], null])

  add(entry(friend.writer, 'connection/1', null, T + 20))
  await index.pass()
  assert.deepEqual([await said(url, friend), await said(url, pal)], [[], [['connection/1', false, 'back', null]]])
  assert.deepEqual((await get(url, `/v1/profiles/${friend.profileId}/connections`)).body.connections, [])
})

test('a link is kept while its folder counts, then while a review hangs on it, then goes once linkYears pass with nothing on it', async (t) => {
  const { index, url, add, folder, clock } = await world(t)
  add(...(await folder(seller)), ...(await folder(buyer)), ...(await folder(other)))
  const shake = handshake(seller, { folder: buyer.folder }, T + 5)
  add(review(buyer, '1', about(seller, { score: '9', handshake: shake }), T + 10))
  await index.pass()

  // The seller's folder and another are deleted: their links end, and the review still counts.
  const deleted = clock.now
  add(profileEntry(seller.main, null, T + 20), profileEntry(other.main, null, T + 20))
  // A handshake forged for another folder, and one copied from the buyer's review, keep no link.
  add(...(await folder(late)), review(late, '1', about(seller, { score: '1', handshake: shake }), T + 21), entry(late.writer, 'report/1', about(seller, { handshake: forged(handshake(seller, { folder: late.folder }, T + 6)) }), T + 21))
  await index.pass()
  assert.deepEqual((await said(url, late)).map(([path, , why, says]) => [path, why, says]), [
    ['report/1', 'handshake', HANDSHAKE_SAYS.forged],
    ['review/1', 'handshake', HANDSHAKE_SAYS.other],
  ])
  assert.deepEqual(rows(index, 'feedback').map((r) => [r.folder, r.giver]).sort(), [[buyer.folder, seller.folder], [late.folder, null], [late.folder, null]].sort())
  const link = async (p: Person) => ((await get(url, '/v1/links')).body.links as { folder: string; ended: number | null }[]).find((l) => l.folder === p.folder)
  assert.deepEqual([(await link(seller))?.ended, (await link(other))?.ended], [deleted, deleted])
  assert.deepEqual(await said(url, buyer), [['review/1', true, null, null]])

  // Past linkYears: the one nothing hangs on goes, the one the review hangs on sleeps.
  clock.now = yearsAfter(deleted, index.choices.linkYears) + 1
  await index.pass()
  assert.deepEqual([(await link(seller))?.ended, await link(other)], [deleted, undefined])
  assert.equal(rows(index, 'links').find((l) => l.folder === seller.folder)!.due, null)
  assert.deepEqual(await said(url, buyer), [['review/1', true, null, null]])

  // The review deleted, the link goes at the end of that count; a review written again with that handshake waits.
  add(entry(buyer.writer, 'review/1', null, T + 30))
  await index.pass()
  assert.equal(await link(seller), undefined)
  add(review(buyer, '2', about(seller, { score: '9', handshake: shake }), T + 40))
  await index.pass()
  assert.deepEqual(await said(url, buyer), [['review/2', false, 'handshake', HANDSHAKE_SAYS.unlinked]])
})

test('a link dropped by hand goes only once its folder does not count, and what hung on it stops counting, as when its time comes', async (t) => {
  const dataDir = scratch()
  const { index: first, host, add, folder, clock } = await world(t, dataDir)
  add(...(await folder(seller)), ...(await folder(buyer)))
  add(review(buyer, '1', about(seller, { score: '9', handshake: handshake(seller, { folder: buyer.folder }, T + 5) }), T + 10))
  await first.pass()
  await first.close()

  // The same file, started with the seller's folder named to drop.
  const { index, url } = await startIndex([host.url], { dataDir, now: () => clock.now, drops: [seller.folder] })
  t.after(() => index.close())
  const link = async () => ((await get(url, '/v1/links')).body.links as { folder: string }[]).find((l) => l.folder === seller.folder)
  // While the folder counts, its link stays, whoever asks.
  await index.pass()
  assert.ok(await link())
  assert.deepEqual(await said(url, buyer), [['review/1', true, null, null]])

  // The folder deleted: in the pass that counts it out, its link goes, and the review says what any other without a link says.
  add(profileEntry(seller.main, null, T + 20))
  await index.pass()
  assert.equal(await link(), undefined)
  assert.deepEqual(await said(url, buyer), [['review/1', false, 'handshake', HANDSHAKE_SAYS.unlinked]])
  assert.deepEqual(rows(index, 'rejudge'), [])
})

test('a link a folder counts with again keeps its place, and a folder that counts again with it clears its clock', async (t) => {
  const { index, add, folder, clock } = await world(t)
  add(...(await folder(seller)))
  await index.pass()
  const n = rows(index, 'links')[0]!.n
  // Its proof deleted: it stops counting, and the link's clock runs.
  add(entry(seller.writer, PROOFS + face.key, null, T + 10))
  await index.pass()
  assert.deepEqual(rows(index, 'links').map((l) => [l.n, l.ended, l.due]), [[n, clock.now, yearsAfter(clock.now, index.choices.linkYears)]])
  add(await ownProof(seller, T + 20))
  await index.pass()
  assert.deepEqual(rows(index, 'links').map((l) => [l.n, l.ended, l.due]), [[n, null, null]])
})

test('a link that goes takes its folder\'s own handshakes with it: what they held of their givers\' links goes too', async (t) => {
  const { index, add, folder, clock } = await world(t)
  add(...(await folder(seller)), ...(await folder(buyer)))
  // For the buyer's profile id, not its folder: it holds while the buyer's folder has a link to that profile id.
  add(review(buyer, '1', about(seller, { score: '9', handshake: handshake(seller, { profileId: buyer.profileId }, T + 5) }), T + 10))
  await index.pass()
  assert.deepEqual(rows(index, 'feedback').map((r) => [r.counts, r.giver]), [[1, seller.folder]])
  // Both stop counting: the seller's folder deleted, the buyer's proof gone. The review hangs on the seller's link.
  add(profileEntry(seller.main, null, T + 20), entry(buyer.writer, PROOFS + face.key, null, T + 20))
  await index.pass()
  assert.deepEqual(rows(index, 'links').map((l) => l.folder).sort(), [seller.folder, buyer.folder].sort())
  // linkYears on, the buyer's link goes, nothing hanging on it; its review, judged again, is no longer theirs, and the seller's link goes too.
  clock.now = yearsAfter(clock.now, index.choices.linkYears) + 1
  await index.pass()
  assert.deepEqual([rows(index, 'links'), rows(index, 'feedback').map((r) => [r.giver, r.why])], [[], [[null, 'folder']]])
})

test('a host that leaves the list takes what only it held: a report that counted goes, though its folder is counted whole', async (t) => {
  const dataDir = scratch()
  const [atA, atB]: Entry[][] = [[], []]
  const [a, b] = [await fakeHost((at) => pagesOf(atA)(at)), await fakeHost((at) => pagesOf(atB)(at))]
  t.after(() => [a, b].forEach((h) => h.server.close()))
  const now = () => T + 3_600_000
  // The buyer's profile entry at both, its proof at b, its only report at a.
  const profile = profileOf(buyer, [a.url, b.url], T)
  atB.push(profileOf(seller, [b.url], T), await ownProof(seller, T), profile, await ownProof(buyer, T))
  atA.push(profile, entry(buyer.writer, 'report/1', about(seller, { handshake: handshake(seller, { folder: buyer.folder }, T + 5) }), T + 10))
  const first = await startIndex([a.url, b.url], { dataDir, now })
  await first.index.pass()
  assert.deepEqual([await said(first.url, buyer), (await get(first.url, `/v1/profiles/${seller.profileId}/reviews`)).body.reports], [[['report/1', true, null, null]], 1])
  // A new profile entry at b, listing another key, read and not yet counted.
  const k = await another(buyer)
  atB.push(profileOf(buyer, [a.url, b.url], T + 1, { keys: [listKey(buyer.key, buyer.writer.id, ['write']), listKey(k.key, k.id, ['write'])] as unknown as Body[] }))
  await first.index.read()
  await first.index.close()

  // a leaves the list: the keys changed, so the folder is counted whole, every path it holds again,
  // the report's among them though no entry is left there.
  const { index, url } = await startIndex([b.url], { dataDir, now })
  t.after(() => index.close())
  await index.pass()
  assert.deepEqual([await said(url, buyer), (await get(url, `/v1/profiles/${seller.profileId}/reviews`)).body.reports, rows(index, 'reported')], [[], 0, []])
  assert.equal((await get(url, `/v1/folders/${buyer.folder}`)).body.counts, true)
})

test('a handshake is checked once, before the transaction, fit or not: a label under which it fits later checks none', async (t) => {
  const { index, url, add, folder, host, logs } = await world(t)
  // Its folder is its market role's, stating People first: under People a review does not fit.
  const q = await person(98, PEOPLE, M.other)
  const bodies = [about(seller, { score: '8', handshake: handshake(seller, { folder: q.folder }, T + 5) }), about(late, { score: '7', handshake: handshake(late, { folder: q.folder }, T + 5) })]
  add(...(await folder(seller)), ...(await folder(late)), ...(await folder(q)), review(q, '1', bodies[0]!, T + 10), review(q, '2', bodies[1]!, T + 11))
  await index.pass()
  assert.notEqual(index.pinned.shapes.checkEntry(PEOPLE, 'review', bodies[0]!), null)
  assert.deepEqual(rows(index, 'feedback').map((r) => [r.path, r.why, r.signed]), [['review/1', 'people', 1], ['review/2', 'people', 1]])

  // The same folder now states its market role, with a proof for it: only those two paths are counted
  // again, and its reviews are judged in its count's transaction from what is held, with the answers kept.
  add(profileOf(q, [host.url], T + 20, { label: M.other }), entry(q.writer, PROOFS + face.key, await proofBody(q.seed, M.other, q.folder), T + 20))
  await index.pass()
  assert.deepEqual(logs, [])
  assert.deepEqual(await said(url, q), [
    ['review/1', true, null, null],
    ['review/2', true, null, null],
  ])
})

test('a move of the shapes judges every review, report and connection again, and says so till it ends', async (t) => {
  const dataDir = scratch()
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served)(at))
  t.after(() => host.server.close())
  const now = () => T + 3_600_000
  served.push(profileOf(seller, [host.url], T), await ownProof(seller, T), profileOf(buyer, [host.url], T), await ownProof(buyer, T))
  served.push(profileOf(friend, [host.url], T), await ownProof(friend, T), profileOf(pal, [host.url], T), await ownProof(pal, T))
  served.push(review(buyer, '1', about(seller, { score: '9', handshake: handshake(seller, { folder: buyer.folder }, T + 5) }), T + 10))
  served.push(entry(friend.writer, 'connection/1', { subject: { profileId: pal.profileId } }, T + 11))
  const first = await startIndex([host.url], { dataDir, now })
  await first.index.pass()
  const before = rows(first.index, 'feedback')
  assert.equal(before.length, 2)
  await first.index.close()
  // Verdicts spoiled in the file: only judging every one again puts them back.
  const file = new DatabaseSync(join(dataDir, 'index', 'index.sqlite'))
  file.exec("UPDATE feedback SET counts = 0, why = 'folder'")
  file.close()

  const moved = new Pinned(PINNED.shapes, 'a'.repeat(40))
  const { index, url } = await startIndex([host.url], { dataDir, now, shapes: moved })
  t.after(() => index.close())
  const at = (await get(url, '/')).body
  assert.deepEqual([at.shapes, at.shapesMove], [null, { to: moved.commit, from: [PINNED.commit] }])
  assert.notEqual(rows(index, 'judged_with')[0]!.at, null)
  await index.pass()
  assert.deepEqual([(await get(url, '/')).body.shapes, rows(index, 'feedback'), rows(index, 'judged_with')], [moved.commit, before, [{ shapes: moved.commit, at: null }]])
})

test('a real handshake, signed by the main key that signs the profile entry, is never read as a profile entry', async (t) => {
  const shake = Buffer.from(handshake(seller, { folder: buyer.folder }, T + 5), 'base64url')
  // Framed as an entry is, three blocks, with no path: hosts' readEntry refuses it.
  assert.throws(() => readEntry(shake))
  const { index, url, add, folder } = await world(t)
  const [profile, proof] = await folder(seller)
  add(profile!, proof!)
  // A host that lies serves it as an entry: alone, and after the folder's own profile entry.
  const liar = await fakeHost((at) => (at === 0 ? { cursor: 1, bytes: shake } : { cursor: at, bytes: new Uint8Array() }))
  t.after(() => liar.server.close())
  const alone = await startIndex([liar.url], { now: () => T + 3_600_000 })
  t.after(() => alone.index.close())
  await alone.index.pass()
  assert.deepEqual([rows(alone.index, 'entries'), rows(alone.index, 'folders')], [[], []])
  await index.pass()
  add({ ...profile!, bytes: shake } as Entry)
  await index.pass()
  const f = (await get(url, `/v1/folders/${seller.folder}`)).body
  assert.deepEqual([f.counts, f.profile.entry, rows(index, 'entries').filter((r) => r.path === 'profile').map((r) => r.id)], [true, profile!.id, [profile!.id]])
})

test('every query about reviews, reports, connections, links and first seen reads by an index, never a table whole', async (t) => {
  const { index, url, add, folder, clock } = await world(t)
  // Every statement the store prepares from here on: it prepares each once, through its file's prepare.
  const asked = new Set<string>()
  const db = index.store.db
  const prepare = db.prepare.bind(db)
  ;(index.store as unknown as { statements: Map<string, unknown> }).statements.clear()
  db.prepare = (sql: string) => {
    asked.add(sql)
    return prepare(sql)
  }
  add(...(await folder(seller)), ...(await folder(buyer)), ...(await folder(friend)), ...(await folder(pal)))
  const shake = handshake(seller, { folder: buyer.folder }, T + 5)
  add(review(buyer, '1', about(seller, { score: '9', handshake: shake, listing: { folder: seller.folder, id: 'one' } }), T + 10))
  add(entry(buyer.writer, 'report/1', about(seller, { handshake: shake }), T + 11))
  add(review(buyer, '2', { subject: { folder: late.folder }, score: '8', handshake: handshake(late, { folder: buyer.folder }, T + 5) }, T + 12))
  add(entry(friend.writer, 'connection/1', { subject: { profileId: pal.profileId } }, T + 10), entry(pal.writer, 'connection/1', { subject: { folder: friend.folder } }, T + 10))
  await index.pass()
  add(...(await folder(late)), profileEntry(seller.main, null, T + 20), entry(buyer.writer, 'report/1', null, T + 30))
  await index.pass()
  clock.now = yearsAfter(clock.now, 6)
  await index.pass()
  for (const path of [`/v1/folders/${buyer.folder}/feedback?after=a`, `/v1/profiles/${seller.profileId}/reviews`, `/v1/profiles/${pal.profileId}/connections`, `/v1/listings/${seller.folder}/one/reviews`, '/v1/links']) {
    assert.equal((await get(url, path)).status, 200, path)
  }
  db.prepare = prepare
  const tables = /\b(feedback|links|seen|seen_check|reported)\b/
  const plans = [...asked]
    .filter((sql) => tables.test(sql) && !/^\s*(CREATE|PRAGMA)\b/.test(sql))
    .map((sql) => [sql, (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail)] as const)
  assert.ok(plans.length > 20, `${plans.length} queries`)
  // A queue is read from its start, a chunk at a time, each row gone once worked: never a walk.
  const walks = (sql: string, d: string) => /^SCAN (feedback|links|seen|seen_check|reported)\b/.test(d) && !(/^SCAN seen_check\b/.test(d) && /\bLIMIT \d+$/.test(sql.trim()))
  for (const [sql, detail] of plans) assert.ok(!detail.some((d) => walks(sql, d)), `${sql}\n${detail.join('\n')}`)
})
