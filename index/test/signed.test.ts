// The two lists and the proofs made on them, with real proofs: each list signed at the first pass
// with no leaf, its leaves rebuilding its root, which the index's key signed; a reports proof on a
// People profile giving its person numbers, and one that walks people not counting; a trust proof
// copying them onto a market profile; a vouch counting for nothing, and a connection both ways
// moving trust; a report in a market reaching a person only once a new reports proof shows it, and
// one in People counting for nothing; a review from a market profile waiting until its writer shows
// a fresh proof; each list's window; and what was said staying said, played through: a writer who
// reports and never returns, a reported profile that drops its verification, and a report written
// while Outdated, waiting. Then a signing whose labels changed with no leaf changing.

import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { checkBytes, pointOf, unpackSignature } from '@foundationforest/keys'
import { b64u, hex } from '@foundationforest/folders'
import { PEOPLE } from '@foundationforest/markets'
import { REPORTS_WIDTH, TRUST_WIDTH, buildList, signedBytes, toBytes32 } from '@foundationforest/proofs'

import type { ProfilePage } from '../src/pages/profile.ts'
import { shown, trustOf } from '../src/rank.ts'
import { whyOf } from '../src/reviews.ts'
import { openStore } from '../src/store.ts'
import { at, handshake, index, MARKETS, post, profile, type Profile, publishProfile, reportsProofOf, type ReportsList, SCORING, startHost, tmp, trustProofOf, type TrustList, twin, verifier } from './world.ts'

const v = verifier('first.test.example')
const keys = [{ key: v.key, verifier: v.name, label: 'face check', confidence: 0.75 }]
const DAY = 24 * 60 * 60 * 1000
const MARKET_LABELS = JSON.parse(readFileSync(join(MARKETS, 'labels.json'), 'utf8')).filter((l: string) => l !== PEOPLE) as string[]
const report = whyOf('report')
let host: Awaited<ReturnType<typeof startHost>>
before(async () => {
  host = await startHost()
})
after(async () => {
  await host.close()
})

/** A person: one seed, its People profile and one market profile, each verified. */
async function person(label: string) {
  const people = await profile(PEOPLE, [v])
  const market = await profile(label, [v], people.seed)
  await publishProfile(host.url, people)
  await publishProfile(host.url, market)
  return { people, market }
}

/** A profile shown again with these proofs beside its verification. */
const show = (p: Profile, ...proofs: Array<{ [key: string]: unknown }>) => publishProfile(host.url, { ...p, proofs: [...p.proofs, ...proofs] as never })

/** What this index remembers, as it serves it. */
type Remembered = { index: string; voices: Array<{ profile: string; voice: number; time: number }>; fresh: Array<{ entry: string; address: string; time: number }> }

test('the lists, the proofs on them, and what each profile shows, a pass at a time; then a writer who never returns, whose report still weighs', async () => {
  const ana = await person('lessons/tutor')
  const ben = await person('lessons/student')
  let clock = Date.now()
  const dataDir = tmp('data')
  let i = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock })
  const pageOf = async (p: Profile) => (await twin<ProfilePage>(i, `/profiles/${p.key.address}.json`)).body
  const pass = async () => {
    clock = Math.max(clock + 1, Date.now())
    await i.pass()
  }
  assert.equal((await twin(i, '/v1/lists/reports')).status, 404)
  assert.equal((await twin(i, '/v1/lists/trust')).status, 404)

  // The first pass signs both lists with no leaf, so the first person can prove; the reports list
  // stands for every market label, and never people.
  await pass()
  const reports = (await twin<ReportsList>(i, '/v1/lists/reports')).body
  const trust = (await twin<TrustList>(i, '/v1/lists/trust')).body
  assert.deepEqual(reports.leaves, [])
  assert.deepEqual(reports.labels, MARKET_LABELS)
  assert.deepEqual(trust.leaves, [])
  assert.equal(reports.index, i.address)
  assert.ok(!('labels' in trust))
  for (const [served, width] of [[reports, REPORTS_WIDTH], [trust, TRUST_WIDTH]] as const) {
    const root = buildList([], width).root
    assert.equal(hex.encode(toBytes32(root)), served.root)
    assert.ok(checkBytes(i.address, signedBytes(root, served.time), unpackSignature(b64u.decode(served.signature))!))
  }
  // Counted, but Outdated: no proof yet.
  assert.deepEqual((({ kind, trust, new: n, voice, badge, people }) => ({ kind, trust, new: n, voice, badge, people }))(await pageOf(ana.people)), { kind: 'people', trust: null, new: false, voice: 0, badge: 75, people: { judgment: null, connections: 0, reports: null, connected: [] } })
  assert.deepEqual((({ kind, trust, voice }) => ({ kind, trust, voice }))(await pageOf(ana.market)), { kind: 'market', trust: null, voice: 0 })

  // Reports proofs on both People profiles: each person has numbers, a newcomer's. A proof that
  // walks people too does not count.
  await show(ana.people, await reportsProofOf(i, ana.people.seed))
  const benReports = await reportsProofOf(i, ben.people.seed)
  await show(ben.people, await reportsProofOf(i, ben.people.seed, [PEOPLE, ...MARKET_LABELS]), benReports)
  await pass()
  assert.deepEqual(
    (await pageOf(ben.people)).proofs.map((p) => p.result),
    ['counts', 'it walks other labels than the ones its root stood for: every label the markets have had, but people, each once', 'counts'],
  )
  const listed = (await twin<TrustList>(i, '/v1/lists/trust')).body
  assert.deepEqual(listed.leaves.map((l) => l.profile).sort(), [ana.people.key.address, ben.people.key.address].sort())
  for (const l of listed.leaves) assert.deepEqual({ trust: l.trust, voice: l.voice, new: l.new }, { trust: 50, voice: 40, new: 1 })
  const page = await pageOf(ana.people)
  assert.deepEqual([page.trust, page.new, page.voice, page.people], [50, true, 40, { judgment: 100, connections: 0, reports: 0, connected: [] }])

  // A review from a market profile with no trust proof waits: its writer's proof was not fresh when
  // this index read it. Its handshake, the two market profiles' taps, serves every review and report
  // between them.
  const listing = `${ana.market.key.address}/listing/maths`
  const shook = handshake(ben.market, ana.market)
  await post(host.url, [at(ana.market, 'listing/maths', { description: 'Maths.' }), at(ben.market, 'review/1', { subject: ana.market.key.address, listing, score: '9', handshake: shook })])
  await pass()
  assert.deepEqual((({ counted, why }) => ({ counted, why }))((await pageOf(ana.market)).reviews.received[0]!), { counted: false, why: whyOf('review').waits })

  // Trust proofs on both market profiles: 50 and New, the voice copied with them, and the review counts.
  const anaTrust = await trustProofOf(i, ana.people.seed, 'lessons/tutor')
  await show(ana.market, anaTrust)
  await show(ben.market, await trustProofOf(i, ben.people.seed, 'lessons/student'))
  await pass()
  const tutor = await pageOf(ana.market)
  assert.deepEqual([tutor.trust, tutor.new, tutor.voice, tutor.ratings], [50, true, 40, { value: 9, count: 1 }])
  assert.deepEqual((({ counted, weight }) => ({ counted, weight }))(tutor.reviews.received[0]!), { counted: true, weight: 0.4 })
  assert.deepEqual(JSON.parse(tutor.statement!), { index: i.address, profile: ana.market.key.address, badge: 75, ratings: { value: '9.0', count: 1 }, trust: 50, new: true, voice: 40, time: JSON.parse(tutor.statement!).time })
  assert.ok(checkBytes(i.address, new TextEncoder().encode(tutor.statement!), unpackSignature(b64u.decode(tutor.signature!))!))

  // A trust proof copied from another label, or on a People profile, does not count; nor a reports proof on a market profile.
  await show(ben.people, benReports, { ...anaTrust })
  await show(ana.market, anaTrust, { ...anaTrust, label: 'lessons/student' }, { circuit: 'reports', index: i.address })
  await pass()
  assert.equal((await pageOf(ben.people)).proofs[2]!.result, 'this index reads a trust proof only on a market profile')
  assert.deepEqual(
    (await pageOf(ana.market)).proofs.map((p) => p.result),
    ['counts', 'counts', 'it copies from the label lessons/student: this index counts only a trust proof copied from people', 'this index reads a reports proof only on a People profile'],
  )

  // A vouch counts for nothing; a connection counts once both hold one, and moves both: each at 60.
  await post(host.url, [at(ana.people, 'vouch/1', { subject: ben.people.key.address, text: 'I know Ben.' }), at(ana.people, 'connection/1', { subject: ben.people.key.address })])
  await pass()
  assert.deepEqual([(await pageOf(ben.people)).trust, (await pageOf(ben.people)).vouches.received[0]!.why], [50, whyOf('vouch').vouch])
  assert.equal((await pageOf(ben.people)).connections.received[0]!.why, whyOf('connection').mutual)
  await post(host.url, [at(ben.people, 'connection/1', { subject: ana.people.key.address })])
  await pass()
  assert.deepEqual([(await pageOf(ana.people)).trust, (await pageOf(ben.people)).trust], [60, 60])
  assert.deepEqual((await pageOf(ana.people)).people!.connected, [{ profile: ben.people.key.address, kept: 1 }])

  // A report in the market, on the same taps as the review: the reports list holds it at once, ana's
  // tutor's last voice, 40; ben's numbers move only once he shows a reports proof made after it, and
  // then ana's Judgment falls with them.
  await post(host.url, [at(ana.market, 'report/1', { subject: ben.market.key.address, text: 'Never paid.', handshake: shook })])
  await pass()
  assert.deepEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.leaves, [{ profile: ben.market.key.address, reports: 40 }])
  assert.equal((await pageOf(ben.people)).trust, 60)
  await show(ben.people, await reportsProofOf(i, ben.people.seed))
  await pass()
  const benNow = await pageOf(ben.people)
  assert.deepEqual([benNow.trust, benNow.people!.reports!.toFixed(2)], [35, '0.40'])
  assert.equal((await pageOf(ana.people)).people!.judgment, 60)

  // ana reports ben's People profile: a report in People counts for nothing, and nothing moves.
  await post(host.url, [at(ana.people, 'report/1', { subject: ben.people.key.address, text: 'Not who he says.' })])
  await pass()
  const after = await pageOf(ben.people)
  assert.deepEqual((({ counted, why }) => ({ counted, why }))(after.reports.received[0]!), { counted: false, why: report.inPeople })
  assert.deepEqual([after.trust, after.people!.reports!.toFixed(2)], [35, '0.40'])

  // The windows: a proof on a signing that is no longer the newest counts for 30 days after it.
  // ben's student reports ana's tutor on the same taps, which signs the reports list anew.
  const was = (await twin<ReportsList>(i, '/v1/lists/reports')).body
  await post(host.url, [at(ben.market, 'report/1', { subject: ana.market.key.address, text: 'Late.', handshake: shook })])
  await pass()
  assert.notEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.time, was.time)
  clock = was.time + 29 * DAY
  await i.pass()
  assert.equal((await pageOf(ben.people)).proofs[1]!.result, 'counts')
  clock = was.time + 31 * DAY
  await i.pass()
  const aged = await pageOf(ben.people)
  assert.equal(aged.proofs[1]!.result, "its root is neither this index's newest reports list nor one it signed in the last 30 days")
  assert.deepEqual([aged.trust, aged.voice, aged.people!.judgment, aged.people!.reports], [null, 0, null, null])
  // ana's tutor's trust proof aged out too: Outdated, its own numbers hidden.
  const tutorAged = await pageOf(ana.market)
  assert.deepEqual([tutorAged.trust, tutorAged.voice], [null, 0])
  assert.match(tutorAged.proofs[1]!.result, /^its root is neither this index's newest trust list nor one it signed in the last 30 days$/)

  // Played through: ana reported and never came back. 31 days on, her report still weighs the last
  // voice her tutor showed, the reports list still holds it, and ben's next reports proof carries it.
  const kept = (await pageOf(ben.market)).reports.received.find((r) => r.writer === ana.market.key.address)!
  assert.deepEqual([kept.counted, kept.weight], [true, 0.4])
  assert.deepEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.leaves.find((l) => l.profile === ben.market.key.address), { profile: ben.market.key.address, reports: 40 })
  await show(ben.people, await reportsProofOf(i, ben.people.seed))
  await i.pass()
  const benBack = await pageOf(ben.people)
  // ana is Outdated, so her connection gives ben nothing: his trust is what the report alone leaves.
  assert.deepEqual([benBack.trust, benBack.people!.reports!.toFixed(2)], [shown(trustOf(0, 0.4, SCORING), SCORING), '0.40'])

  // Played through: written while Outdated, a report waits. ana's tutor writes a second about ben's
  // student; the first still counts, the later one waiting.
  await post(host.url, [at(ana.market, 'report/2', { subject: ben.market.key.address, text: 'Still unpaid.', handshake: shook })])
  await i.pass()
  const benMarket = async () => new Map((await pageOf(ben.market)).reports.received.map((r) => [r.address.split('/').slice(1).join('/'), r.counted ? 'counts' : r.why]))
  assert.deepEqual(await benMarket(), new Map([['report/1', 'counts'], ['report/2', report.waits]]))

  // What this index remembers, served whole, and kept through a rebuild, which reads the hosts again:
  // with no fresh proof to show, the first report still counts, at 0.4, and the second still waits.
  const remembered = (await twin<Remembered>(i, '/v1/remembered')).body
  assert.equal(remembered.index, i.address)
  assert.deepEqual(
    remembered.voices.filter((x) => x.profile === ana.market.key.address).map((x) => x.voice),
    [40],
  )
  assert.ok(remembered.fresh.some((x) => x.address === `${ana.market.key.address}/report/1`))
  assert.ok(!remembered.fresh.some((x) => x.address === `${ana.market.key.address}/report/2`))
  await i.close()
  const store = openStore(dataDir)
  store.drop()
  store.close()
  i = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock })
  await i.pass()
  assert.deepEqual(await benMarket(), new Map([['report/1', 'counts'], ['report/2', report.waits]]))
  assert.equal((await pageOf(ben.market)).reports.received.find((r) => r.address.endsWith('/report/1'))!.weight, 0.4)
  assert.deepEqual((await twin<Remembered>(i, '/v1/remembered')).body, remembered)

  // ana comes back: a reports proof, then a trust proof on the newest trust list. The second report
  // now counts, at the voice she shows now, and is her latest about ben's student.
  await show(ana.people, await reportsProofOf(i, ana.people.seed))
  await i.pass()
  const anaNow = await trustProofOf(i, ana.people.seed, 'lessons/tutor')
  await show(ana.market, anaNow)
  await i.pass()
  assert.deepEqual(await benMarket(), new Map([['report/1', report.later], ['report/2', 'counts']]))
  assert.equal((await pageOf(ben.market)).reports.received.find((r) => r.address.endsWith('/report/2'))!.weight, (anaNow.numbers as number[])[1]! / 100)
  await i.close()
})

test('the last voice a profile showed moves only with a proof on a newer signing: an older, higher one brings nothing back', async () => {
  const ana = await person('lessons/tutor')
  const ben = await person('lessons/student')
  const cy = await person('lessons/student')
  const i = await index({ hosts: [host.url], keys })
  await i.pass()
  for (const p of [ana, cy]) await show(p.people, await reportsProofOf(i, p.people.seed))
  await i.pass()
  // ana's tutor shows a trust proof at a newcomer's voice, 40, and reports ben's student.
  const first = await trustProofOf(i, ana.people.seed, 'lessons/tutor')
  await show(ana.market, first)
  await post(host.url, [at(ana.market, 'report/ben', { subject: ben.market.key.address, text: 'No show.', handshake: handshake(ana.market, ben.market) })])
  await i.pass()
  const weight = async () => (await twin<ProfilePage>(i, `/profiles/${ben.market.key.address}.json`)).body.reports.received[0]!.weight
  assert.equal(await weight(), 0.4)
  // cy's student reports ana's tutor; once ana shows a reports proof with it, her voice falls, and
  // a trust proof on the newer trust list copies it.
  await post(host.url, [at(cy.market, 'report/ana', { subject: ana.market.key.address, text: 'Rude.', handshake: handshake(cy.market, ana.market) })])
  await show(cy.market, await trustProofOf(i, cy.people.seed, 'lessons/student'))
  await i.pass()
  await show(ana.people, await reportsProofOf(i, ana.people.seed))
  await i.pass()
  const lower = await trustProofOf(i, ana.people.seed, 'lessons/tutor')
  const fell = (lower.numbers as number[])[1]!
  assert.ok(fell < 40)
  await show(ana.market, lower)
  await i.pass()
  assert.equal(await weight(), fell / 100)
  // Showing the older proof alone, still within its 30 days, does not bring 40 back.
  await show(ana.market, first)
  await i.pass()
  assert.equal(await weight(), fell / 100)
  assert.deepEqual(
    (await twin<Remembered>(i, '/v1/remembered')).body.voices.find((x) => x.profile === ana.market.key.address),
    { profile: ana.market.key.address, voice: fell, time: lower.time },
  )
  await i.close()
})

test('played through: the reported profile drops its verification, and the report still counts, on their People profile and in another market', async () => {
  const ana = await person('lessons/tutor')
  const ben = await person('lessons/student')
  const benWardrobe = await profile('wardrobe/buyer', [v], ben.people.seed)
  await publishProfile(host.url, benWardrobe)
  const i = await index({ hosts: [host.url], keys })
  await i.pass()
  for (const p of [ana, ben]) await show(p.people, await reportsProofOf(i, p.people.seed))
  await i.pass()
  await show(ana.market, await trustProofOf(i, ana.people.seed, 'lessons/tutor'))
  await post(host.url, [at(ana.market, 'report/ben', { subject: ben.market.key.address, text: 'Never paid.', handshake: handshake(ben.market, ana.market) })])
  await i.pass()

  // ben's student drops its verification: it no longer counts here, and the report still does.
  await publishProfile(host.url, { ...ben.market, proofs: [] })
  await i.pass()
  const student = (await twin<ProfilePage>(i, `/profiles/${ben.market.key.address}.json`)).body
  assert.deepEqual([student.badge, student.trust], [0, null])
  assert.deepEqual([student.reports.received[0]!.counted, student.reports.received[0]!.weight], [true, 0.4])
  assert.deepEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.leaves, [{ profile: ben.market.key.address, reports: 40 }])

  // ben's reports proof walks every market label, his dropped student's among them: the report lands
  // on his People profile, and his wardrobe profile copies the trust it leaves.
  await show(ben.people, await reportsProofOf(i, ben.people.seed))
  await i.pass()
  const people = (await twin<ProfilePage>(i, `/profiles/${ben.people.key.address}.json`)).body
  assert.deepEqual([people.trust, people.people!.reports!.toFixed(2)], [30, '0.40'])
  await show(benWardrobe, await trustProofOf(i, ben.people.seed, 'wardrobe/buyer'))
  await i.pass()
  assert.equal((await twin<ProfilePage>(i, `/profiles/${benWardrobe.key.address}.json`)).body.trust, 30)
  await i.close()
})

test('a signing whose labels changed, its root the same: the older keeps counting until it ages out, and a proof on the newer walks its labels', async () => {
  const cy = await person('wardrobe/seller')
  const dataDir = tmp('data')
  let clock = Date.now()
  const first = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock })
  await first.pass()
  const old = (await twin<ReportsList>(first, '/v1/lists/reports')).body
  const proof = await reportsProofOf(first, cy.people.seed)
  await first.close()

  // The markets gain a label: the same index, on the same data, with one more label in labels.json.
  const grown = tmp('markets')
  cpSync(MARKETS, grown, { recursive: true })
  writeFileSync(join(grown, 'labels.json'), JSON.stringify([...JSON.parse(readFileSync(join(MARKETS, 'labels.json'), 'utf8')), 'gardens/gardener']))
  const i = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock, markets: grown })
  await show(cy.people, proof)
  clock = Date.now()
  await i.pass()
  const now = (await twin<ReportsList>(i, '/v1/lists/reports')).body
  assert.equal(now.root, old.root, 'no leaf changed')
  assert.notEqual(now.time, old.time)
  assert.deepEqual(now.labels, [...MARKET_LABELS, 'gardens/gardener'])
  const results = async () => (await twin<ProfilePage>(i, `/profiles/${cy.people.key.address}.json`)).body.proofs.map((p) => p.result)
  assert.deepEqual(await results(), ['counts', 'counts'])

  // On the newer signing, a proof walking the old labels does not count; one walking the new does.
  await show(cy.people, await reportsProofOf(i, cy.people.seed, MARKET_LABELS), await reportsProofOf(i, cy.people.seed))
  clock = old.time + 31 * DAY
  await i.pass()
  assert.deepEqual(await results(), ['counts', 'it walks other labels than the ones its root stood for: every label the markets have had, but people, each once', 'counts'])
  await show(cy.people, proof)
  await i.pass()
  assert.deepEqual(await results(), ['counts', "its root is neither this index's newest reports list nor one it signed in the last 30 days"])
  await i.close()
})
