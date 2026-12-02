// Which reviews, reports and connections count, and why the others do not; that a vouch never
// does. A review from another market, a report in People or about a People profile, a connection
// only between People profiles and only both ways; a review or a report only with a handshake that
// holds, and only once written while its writer's proof was fresh; a report needs nothing from the
// profile it is about; one handshake serves a review and a report, either way; a deleted listing
// keeps its body, so a review's listing still finds it.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import type { ProfilePage } from '../src/pages/profile.ts'
import { WHY, whyOf } from '../src/reviews.ts'
import { at, freshen, handshake, index, post, profile, publishProfile, startHost, tap, twin, verifier } from './world.ts'

const by = verifier()
const keys = [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }]
const DAY = 24 * 60 * 60 * 1000
let host: Awaited<ReturnType<typeof startHost>>
before(async () => {
  host = await startHost()
})
after(async () => {
  await host.close()
})

test('reviews: who counts, the handshake, written while the proof was fresh, the latest per writer, subject and listing, and why the rest do not', async () => {
  const tutor = await profile('lessons/tutor', [by])
  const student = await profile('lessons/student', [by])
  const another = await profile('lessons/student', [by])
  const stranger = await profile('lessons/student')
  const coach = await profile('matches/player', [by])
  for (const p of [tutor, student, another, stranger, coach]) await publishProfile(host.url, p)
  const maths = `${tutor.key.address}/listing/maths`
  const made = at(tutor, 'listing/maths', { description: 'Maths, any level.', subjects: ['maths'] })
  await post(host.url, [made])

  const withStudent = handshake(student, tutor)
  const withAnother = handshake(tutor, another)
  const review = (subject: string, score: string | undefined, more: { [key: string]: unknown } = {}) => ({ subject, ...(score && { score }), ...more })
  /** A listing of the tutor's this index never read: each review naming one is its own score. */
  const other = (id: string) => `${tutor.key.address}/listing/${id}`
  // A tap that says it is from the student, signed by another key; and taps two days apart.
  const forged = { ...tap(another, tutor), from: student.key.address }
  const apart = [tap(student, tutor), tap(tutor, student, Date.now() + 2 * DAY)]
  await post(host.url, [
    at(student, 'review/first', review(tutor.key.address, '4', { listing: maths, handshake: withStudent })),
    at(student, 'review/second', review(tutor.key.address, '9', { listing: maths, text: 'Clear and patient.', handshake: withStudent })),
    // A review of no listing counts on its own, beside the one of the listing.
    at(student, 'review/general', review(tutor.key.address, '8', { text: 'Good, all round.', handshake: withStudent })),
    at(another, 'review/maths', review(tutor.key.address, '10', { listing: maths, handshake: withAnother })),
    at(another, 'review/bare', review(tutor.key.address, undefined, { handshake: withAnother })),
    at(another, 'review/odd', review(tutor.key.address, '7', { stars: '5', handshake: withAnother })),
    // The standard's checks: its subject an address, and the profile its listing names.
    at(another, 'review/nowhere', review(tutor.key.address, '6', { listing: 'nobody/listing/maths' })),
    at(another, 'review/nobody', review('nobody', '6')),
    at(stranger, 'review/maths', review(tutor.key.address, '1', { listing: maths })),
    at(tutor, 'review/me', review(tutor.key.address, '10')),
    at(student, 'review/stranger', review(stranger.key.address, '6', { handshake: handshake(student, stranger) })),
    at(coach, 'review/tutor', review(tutor.key.address, '9', { handshake: handshake(coach, tutor) })),
    // The handshake: none; the student's taps, on another's review; a tap whose signature is not its
    // sender's main key's; one naming an access key; and two days apart.
    at(student, 'review/unshaken', review(tutor.key.address, '7', { listing: other('a') })),
    at(another, 'review/borrowed', review(tutor.key.address, '7', { listing: other('b'), handshake: withStudent })),
    at(student, 'review/forged', review(tutor.key.address, '7', { listing: other('c'), handshake: [forged, tap(tutor, student)] })),
    at(student, 'review/keyed', review(tutor.key.address, '7', { listing: other('d'), handshake: [{ ...withStudent[0]!, key: student.key.address }, withStudent[1]] })),
    at(student, 'review/apart', review(tutor.key.address, '7', { listing: other('e'), handshake: apart })),
    // The same taps serve every review and report between the two, either way: the tutor reports
    // the student with the student's own.
    at(tutor, 'report/student', { subject: student.key.address, text: 'Never paid.', handshake: withStudent }),
  ])
  // The tutor takes the listing down; it stays here with its last body.
  await post(host.url, [at(tutor, 'listing/maths', null)])

  const i = await index({ hosts: [host.url], keys })
  await i.pass()
  const pageOf = async (p: typeof tutor) => (await twin<ProfilePage>(i, `/profiles/${p.key.address}.json`)).body
  const said = async () => {
    const t = await pageOf(tutor)
    const all = [...t.reviews.received, ...t.reports.given]
    return (p: typeof tutor, path: string) => {
      const r = all.find((x) => x.address === `${p.key.address}/${path}`)!
      return r.counted ? 'counts' : r.why
    }
  }

  // Read while no writer shows a fresh proof: each that fits every other rule waits, the tutor's
  // report on the student's taps among them.
  let got = await said()
  for (const [p, path] of [[student, 'review/second'], [student, 'review/general'], [another, 'review/maths'], [student, 'review/first'], [tutor, 'report/student']] as const) assert.equal(got(p, path), WHY.waits, path)

  // The two students show fresh proofs: what they wrote counts, each newcomer's voice 40, but the
  // first of two reviews of one listing.
  await freshen(i, host.url, by, student, another)
  got = await said()
  for (const [p, path] of [[student, 'review/second'], [student, 'review/general'], [another, 'review/maths']] as const) assert.equal(got(p, path), 'counts', path)
  assert.equal(got(student, 'review/first'), WHY.later)
  assert.equal(got(another, 'review/bare'), WHY.score)
  assert.equal(got(another, 'review/odd'), 'a review in lessons has no field stars')
  assert.equal(got(another, 'review/nowhere'), "listing is not a listing's address: its profile is no address")
  assert.equal(got(stranger, 'review/maths'), WHY.writer)
  assert.equal(got(tutor, 'review/me'), WHY.itself)
  assert.equal(got(coach, 'review/tutor'), WHY.market)
  assert.equal(got(student, 'review/unshaken'), WHY.handshake)
  assert.equal(got(another, 'review/borrowed'), WHY.sides)
  assert.equal(got(student, 'review/forged'), WHY.tap)
  assert.equal(got(student, 'review/keyed'), "handshake's taps name no access key: each is signed by its sender's own main key")
  assert.equal(got(student, 'review/apart'), "handshake's taps are dated within one day of each other")
  assert.equal(got(tutor, 'report/student'), whyOf('report').waits, 'the tutor shows no proof: it waits, its handshake holding')
  const a = await pageOf(another)
  assert.equal(a.reviews.given.find((r) => r.address.endsWith('/review/nobody'))!.why, 'subject is not an address')
  const s = await pageOf(student)
  assert.equal(s.reviews.given.find((r) => r.address.endsWith('/review/stranger'))!.why, WHY.subject)

  // The student's two reviews are one score, 8.5, and another's 10, each at a newcomer's voice.
  const t = await pageOf(tutor)
  assert.deepEqual(t.ratings, { value: 9.3, count: 2 })
  for (const r of t.reviews.received) assert.equal(r.weight, r.counted ? (r.address.startsWith(student.key.address) ? 0.2 : 0.4) : 0)

  // The listing the reviews name is deleted, and kept with its body and that body's time, never the
  // delete's.
  assert.deepEqual(t.listings, [{ address: maths, body: { description: 'Maths, any level.', subjects: ['maths'] }, time: made.time, listed: false, why: 'deleted', url: `https://index.test.example/profiles/${maths}`, photos: [] }])
  await i.close()
})

test('connections both ways, vouches for nothing, and reports: never in People, never about it, and needing nothing from the profile they are about', async () => {
  const ana = await profile('people', [by])
  const ben = await profile('people', [by])
  const cy = await profile('people', [by])
  const stranger = await profile('people')
  const tutor = await profile('lessons/tutor', [by])
  const student = await profile('lessons/student', [by])
  const uncounted = await profile('lessons/tutor')
  const coach = await profile('matches/player', [by])
  // Never published: a profile with no profile entry here.
  const ghost = await profile('lessons/tutor')
  for (const p of [ana, ben, cy, stranger, tutor, student, uncounted, coach]) await publishProfile(host.url, p)
  const about = (p: typeof ana, more: { [key: string]: unknown } = {}) => ({ subject: p.key.address, ...more })
  const report = (p: typeof ana, writer: typeof ana) => about(p, { text: 'Took the money and left.', handshake: handshake(writer, p) })
  await post(host.url, [
    // ana and ben each hold one about the other, ana's second the later; cy holds one about ben
    // that ben does not return.
    at(ana, 'connection/first', about(ben)),
    at(ana, 'connection/ben', about(ben)),
    at(ben, 'connection/ana', about(ana)),
    at(cy, 'connection/ben', about(ben)),
    at(cy, 'connection/odd', about(ana, { text: 'We met at school.' })),
    at(stranger, 'connection/ben', about(ben)),
    at(tutor, 'connection/ben', about(ben)),
    at(ana, 'connection/student', about(student)),
    at(ben, 'connection/me', about(ben)),
    // A vouch, however it is written.
    at(cy, 'vouch/ben', about(ben, { text: 'Real and honest.' })),
    // Reports: from People; about People; from a profile that does not count; with no handshake.
    at(ana, 'report/ben', report(ben, ana)),
    at(tutor, 'report/ana', report(ana, tutor)),
    at(uncounted, 'report/student', report(student, uncounted)),
    at(student, 'report/bare', about(tutor, { text: 'Never came.' })),
    // Each with a handshake, about a profile that is in another market, that does not count here,
    // or that this index has no profile entry for: each needs nothing more of it.
    at(student, 'report/tutor', report(tutor, student)),
    at(coach, 'report/tutor', report(tutor, coach)),
    at(student, 'report/uncounted', report(uncounted, student)),
    at(student, 'report/ghost', report(ghost, student)),
    at(student, 'report/me', about(student, { handshake: handshake(student, tutor) })),
  ])

  const i = await index({ hosts: [host.url], keys })
  await i.pass()
  const page = async (p: typeof ana) => (await twin<ProfilePage>(i, `/profiles/${p.key.address}.json`)).body
  const said = async (p: typeof ana, path: string) => {
    const o = await page(p)
    const r = [...o.connections.given, ...o.vouches.given, ...o.reports.given].find((x) => x.address === `${p.key.address}/${path}`)!
    return r.counted ? 'counts' : r.why
  }
  const connection = whyOf('connection')
  const reportWhy = whyOf('report')

  assert.equal(await said(ana, 'connection/ben'), 'counts')
  assert.equal(await said(ben, 'connection/ana'), 'counts')
  assert.equal(await said(ana, 'connection/first'), connection.later)
  assert.equal(await said(cy, 'connection/ben'), connection.mutual)
  assert.equal(await said(cy, 'connection/odd'), 'a connection in People has no field text')
  assert.equal(await said(stranger, 'connection/ben'), connection.writer)
  assert.match((await said(tutor, 'connection/ben'))!, /^a connection fits only in People/)
  assert.equal(await said(ana, 'connection/student'), connection.people)
  assert.equal(await said(ben, 'connection/me'), 'it is a connection of its own writer')
  assert.equal(await said(cy, 'vouch/ben'), whyOf('vouch').vouch)
  assert.equal(await said(ana, 'report/ben'), reportWhy.inPeople)
  assert.equal(await said(tutor, 'report/ana'), reportWhy.aboutPeople)
  assert.equal(await said(uncounted, 'report/student'), reportWhy.writer)
  assert.equal(await said(student, 'report/bare'), reportWhy.handshake)
  assert.equal(await said(student, 'report/me'), 'it is a report of its own writer')
  for (const path of ['report/tutor', 'report/uncounted', 'report/ghost']) assert.equal(await said(student, path), reportWhy.waits, path)
  assert.equal(await said(coach, 'report/tutor'), reportWhy.waits)
  // No one shows a proof yet, so no voice: each counted connection weighs 0, and ben has none.
  assert.equal((await page(ana)).connections.given.find((c) => c.counted)!.weight, 0)
  assert.deepEqual((await page(ben)).people, { judgment: null, connections: 0, reports: null, connected: [{ profile: ana.key.address, kept: null }] })

  // The student and the coach show fresh proofs: each report with a handshake counts, wherever its
  // subject is, and the reports list holds every address reported, the ghost's among them.
  await freshen(i, host.url, by, student, coach)
  for (const path of ['report/tutor', 'report/uncounted', 'report/ghost']) assert.equal(await said(student, path), 'counts', path)
  assert.equal(await said(coach, 'report/tutor'), 'counts')
  const leaves = (await twin<{ leaves: Array<{ profile: string; reports: number }> }>(i, '/v1/lists/reports')).body.leaves
  assert.deepEqual(new Map(leaves.map((l) => [l.profile, l.reports])), new Map([[tutor.key.address, 13 + 40], [uncounted.key.address, 13], [ghost.key.address, 13]].sort(([x], [y]) => (x! < y! ? -1 : 1)) as Array<[string, number]>))

  // ben removes his: ana's stops counting too.
  await post(host.url, [at(ben, 'connection/ana', null)])
  await i.pass()
  assert.equal(await said(ana, 'connection/ben'), connection.mutual)
  assert.deepEqual((await page(ana)).people?.connected ?? [], [])
  await i.close()
})
