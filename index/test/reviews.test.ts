// Which reviews, vouches and reports count, and why the others do not: a review from another market,
// and one whose writer shows no trust proof, among them; a vouch only between personal profiles, a
// report between personal profiles or in one market; of one writer's vouch and report about one
// profile, the later; a deleted listing keeps its body, so a review's listing still finds it.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import type { ProfilePage } from '../src/pages/profile.ts'
import { WHY, whyOf } from '../src/reviews.ts'
import { at, index, verifier, post, profile, publishProfile, startHost, twin } from './world.ts'

const by = verifier()
let host: Awaited<ReturnType<typeof startHost>>
before(async () => {
  host = await startHost()
})
after(async () => {
  await host.close()
})

test('reviews: who counts, the latest per writer, subject and listing, and why the rest do not', async () => {
  const tutor = await profile('lessons/tutor', [by])
  const student = await profile('lessons/student', [by])
  const another = await profile('lessons/student', [by])
  const stranger = await profile('lessons/student')
  const coach = await profile('matches/player', [by])
  for (const p of [tutor, student, another, stranger, coach]) await publishProfile(host.url, p)
  const maths = `${tutor.key.address}/listing/maths`
  const made = at(tutor, 'listing/maths', { description: 'Maths, any level.', subjects: ['maths'] })
  await post(host.url, [made])

  const review = (subject: string, score: string | undefined, more: { [key: string]: unknown } = {}) => ({ subject, ...(score && { score }), ...more })
  await post(host.url, [
    at(student, 'review/first', review(tutor.key.address, '4', { listing: maths })),
    at(student, 'review/second', review(tutor.key.address, '9', { listing: maths, text: 'Clear and patient.' })),
    // A review of no listing counts on its own, beside the one of the listing.
    at(student, 'review/general', review(tutor.key.address, '8', { text: 'Good, all round.' })),
    at(another, 'review/maths', review(tutor.key.address, '10', { listing: maths })),
    at(another, 'review/bare', review(tutor.key.address, undefined)),
    at(another, 'review/odd', review(tutor.key.address, '7', { stars: '5' })),
    // The standard's checks: its subject an address, and the profile its listing names.
    at(another, 'review/nowhere', review(tutor.key.address, '6', { listing: 'nobody/listing/maths' })),
    at(another, 'review/nobody', review('nobody', '6')),
    at(stranger, 'review/maths', review(tutor.key.address, '1', { listing: maths })),
    at(tutor, 'review/me', review(tutor.key.address, '10')),
    at(student, 'review/stranger', review(stranger.key.address, '6')),
    at(coach, 'review/tutor', review(tutor.key.address, '9')),
  ])
  // The tutor takes the listing down; it stays here with its last body.
  await post(host.url, [at(tutor, 'listing/maths', null)])

  const i = await index({ hosts: [host.url], keys: [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }] })
  await i.pass()
  const t = (await twin<ProfilePage>(i, `/profiles/${tutor.key.address}.json`)).body
  const received = new Map(t.reviews.received.map((r) => [r.address, r]))
  const got = (p: typeof tutor, id: string) => received.get(`${p.key.address}/review/${id}`)!

  // Each review that fits every rule but the last: its writer shows no trust proof, so it weighs 0
  // and does not count (signed.test.ts has one that does).
  for (const r of [got(student, 'second'), got(student, 'general'), got(another, 'maths')]) assert.deepEqual([r.counted, r.why], [false, WHY.outdated])
  assert.deepEqual([got(student, 'first').counted, got(student, 'first').why], [false, WHY.later])
  assert.deepEqual([got(another, 'bare').counted, got(another, 'bare').why], [false, WHY.score])
  assert.equal(got(another, 'odd').why, 'a review in lessons has no field stars')
  assert.equal(got(another, 'nowhere').why, "listing is not a listing's address: its profile is no address")
  const a = (await twin<ProfilePage>(i, `/profiles/${another.key.address}.json`)).body
  assert.equal(a.reviews.given.find((r) => r.address.endsWith('/review/nobody'))!.why, 'subject is not an address')
  assert.deepEqual([got(stranger, 'maths').counted, got(stranger, 'maths').why], [false, WHY.writer])
  assert.deepEqual([got(tutor, 'me').counted, got(tutor, 'me').why], [false, WHY.itself])
  assert.deepEqual([got(coach, 'tutor').counted, got(coach, 'tutor').why], [false, WHY.market])
  for (const r of t.reviews.received) if (!r.counted) assert.equal(r.weight, 0)

  const s = (await twin<ProfilePage>(i, `/profiles/${student.key.address}.json`)).body
  assert.equal(s.reviews.given.find((r) => r.address.endsWith('/review/stranger'))!.why, WHY.subject)

  assert.deepEqual(t.ratings, { value: null, count: 0 })

  // The listing the reviews name is deleted, and kept with its body and that body's time, never the
  // delete's.
  assert.deepEqual(t.listings, [{ address: maths, body: { description: 'Maths, any level.', subjects: ['maths'] }, time: made.time, listed: false, why: 'deleted', url: `https://index.test.example/profiles/${maths}`, photos: [] }])
  await i.close()
})

test('vouches and reports: who counts, the latest per writer and subject, the later of a vouch and a report, and why the rest do not', async () => {
  const ana = await profile('personal', [by])
  const ben = await profile('personal', [by])
  const cy = await profile('personal', [by])
  const stranger = await profile('personal')
  const tutor = await profile('lessons/tutor', [by])
  const student = await profile('lessons/student', [by])
  const coach = await profile('matches/player', [by])
  for (const p of [ana, ben, cy, stranger, tutor, student, coach]) await publishProfile(host.url, p)
  const about = (p: typeof ana, text?: string, more: { [key: string]: unknown } = {}) => ({ subject: p.key.address, ...(text && { text }), ...more })
  // In this order, each later than the one before: ana vouches for ben, again, and then reports him;
  // cy reports ben, then vouches for him.
  await post(host.url, [
    at(ana, 'vouch/first', about(ben, 'Real.')),
    at(ana, 'vouch/second', about(ben, 'Real and honest.')),
    at(ana, 'report/scam', about(ben, 'Took the money and left.')),
    at(cy, 'report/early', about(ben)),
    at(cy, 'vouch/late', about(ben, 'I was wrong.')),
    at(cy, 'vouch/odd', about(ana, 'Real.', { score: '9' })),
    at(stranger, 'vouch/ben', about(ben)),
    at(tutor, 'vouch/ben', about(ben)),
    at(ana, 'vouch/student', about(student)),
    at(ana, 'report/tutor', about(tutor)),
    at(ben, 'vouch/me', about(ben)),
    at(student, 'report/tutor', about(tutor, 'Never came.')),
    at(coach, 'report/tutor', about(tutor)),
    at(tutor, 'report/ana', about(ana)),
  ])

  const i = await index({ hosts: [host.url], keys: [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }] })
  await i.pass()
  const page = async (p: typeof ana) => (await twin<ProfilePage>(i, `/profiles/${p.key.address}.json`)).body
  const given = async (p: typeof ana, path: string) => {
    const o = await page(p)
    return [...o.vouches.given, ...o.reports.given].find((r) => r.address === `${p.key.address}/${path}`)!
  }
  const said = async (p: typeof ana, path: string) => {
    const r = await given(p, path)
    return r.counted ? 'counts' : r.why
  }
  const vouchWhy = whyOf('vouch')
  const reportWhy = whyOf('report')

  assert.equal(await said(ana, 'vouch/first'), vouchWhy.later)
  assert.equal(await said(ana, 'vouch/second'), vouchWhy.other)
  assert.equal(await said(ana, 'report/scam'), 'counts')
  assert.equal(await said(cy, 'report/early'), reportWhy.other)
  assert.equal(await said(cy, 'vouch/late'), 'counts')
  assert.equal(await said(cy, 'vouch/odd'), 'a vouch in a personal profile has no field score')
  assert.equal(await said(stranger, 'vouch/ben'), vouchWhy.writer)
  assert.match((await said(tutor, 'vouch/ben'))!, /^a vouch fits only in a personal profile/)
  assert.equal(await said(ana, 'vouch/student'), vouchWhy.personal)
  assert.equal(await said(ana, 'report/tutor'), reportWhy.personal)
  assert.equal(await said(ben, 'vouch/me'), 'it is a vouch of its own writer')
  assert.equal(await said(student, 'report/tutor'), 'counts')
  assert.equal(await said(coach, 'report/tutor'), reportWhy.market)
  assert.equal(await said(tutor, 'report/ana'), reportWhy.market)
  // No one shows a proof yet, so no voice: each counted vouch and report weighs 0.
  for (const r of [await given(cy, 'vouch/late'), await given(ana, 'report/scam')]) assert.equal(r.weight, 0)
  assert.equal((await page(ben)).personal!.vouches, 0)

  // ana takes her report down: her vouch counts again.
  await post(host.url, [at(ana, 'report/scam', null)])
  await i.pass()
  assert.equal(await said(ana, 'vouch/second'), 'counts')
  assert.equal((await page(ben)).reports.received.filter((r) => r.writer === ana.key.address).length, 0)
  await i.close()
})
