// The two lists and the proofs made on them, with real proofs: each list signed at the first pass
// with no leaf, its leaves rebuilding its root, which the index's key signed; a reports proof on a
// personal profile giving its person numbers, and one that walks personal not counting; a trust
// proof copying them onto a market profile; a vouch moving trust; a report on a personal profile
// counting at once, and one in a market only once a new reports proof shows it; a vouch and a later
// report by one writer; a review from a market profile with no trust proof not counting; each
// list's window; and a signing whose labels changed with no leaf changing.

import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { checkBytes, pointOf, unpackSignature } from '@foundationforest/keys'
import { b64u, hex } from '@foundationforest/folders'
import { PERSONAL } from '@foundationforest/markets'
import { REPORTS_WIDTH, TRUST_WIDTH, buildList, signedBytes, toBytes32 } from '@foundationforest/proofs'

import type { ProfilePage } from '../src/pages/profile.ts'
import { at, index, MARKETS, post, profile, type Profile, publishProfile, reportsProofOf, type ReportsList, startHost, tmp, trustProofOf, type TrustList, twin, verifier } from './world.ts'

const v = verifier('first.test.example')
const keys = [{ key: v.key, verifier: v.name, label: 'face check', confidence: 0.75 }]
const DAY = 24 * 60 * 60 * 1000
const MARKET_LABELS = JSON.parse(readFileSync(join(MARKETS, 'labels.json'), 'utf8')).filter((l: string) => l !== PERSONAL) as string[]
let host: Awaited<ReturnType<typeof startHost>>
before(async () => {
  host = await startHost()
})
after(async () => {
  await host.close()
})

/** A person: one seed, its personal profile and one market profile, each verified. */
async function person(label: string) {
  const personal = await profile(PERSONAL, [v])
  const market = await profile(label, [v], personal.seed)
  await publishProfile(host.url, personal)
  await publishProfile(host.url, market)
  return { personal, market }
}

/** A profile shown again with these proofs beside its verification. */
const show = (p: Profile, ...proofs: Array<{ [key: string]: unknown }>) => publishProfile(host.url, { ...p, proofs: [...p.proofs, ...proofs] as never })

test('the lists, the proofs on them, and what each profile shows, a pass at a time', async () => {
  const ana = await person('lessons/tutor')
  const ben = await person('lessons/student')
  let clock = Date.now()
  const i = await index({ hosts: [host.url], keys }, { now: () => clock })
  const pageOf = async (p: Profile) => (await twin<ProfilePage>(i, `/profiles/${p.key.address}.json`)).body
  const pass = async () => {
    clock = Math.max(clock + 1, Date.now())
    await i.pass()
  }
  assert.equal((await twin(i, '/v1/lists/reports')).status, 404)
  assert.equal((await twin(i, '/v1/lists/trust')).status, 404)

  // The first pass signs both lists with no leaf, so the first person can prove; the reports list
  // stands for every market label, and never personal.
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
  assert.deepEqual((({ kind, trust, new: n, voice, badge, personal }) => ({ kind, trust, new: n, voice, badge, personal }))(await pageOf(ana.personal)), { kind: 'personal', trust: null, new: false, voice: 0, badge: 75, personal: { judgment: null, vouches: 0, reports: null, vouchedFor: [] } })
  assert.deepEqual((({ kind, trust, voice }) => ({ kind, trust, voice }))(await pageOf(ana.market)), { kind: 'market', trust: null, voice: 0 })

  // Reports proofs on both personal profiles: each person has numbers, a newcomer's. A proof that
  // walks personal too does not count.
  await show(ana.personal, await reportsProofOf(i, ana.personal.seed))
  const benReports = await reportsProofOf(i, ben.personal.seed)
  await show(ben.personal, await reportsProofOf(i, ben.personal.seed, [PERSONAL, ...MARKET_LABELS]), benReports)
  await pass()
  assert.deepEqual(
    (await pageOf(ben.personal)).proofs.map((p) => p.result),
    ['counts', 'it walks other labels than the ones its root stood for: every label the markets have had, but personal, each once', 'counts'],
  )
  const listed = (await twin<TrustList>(i, '/v1/lists/trust')).body
  assert.deepEqual(listed.leaves.map((l) => l.profile).sort(), [ana.personal.key.address, ben.personal.key.address].sort())
  for (const l of listed.leaves) assert.deepEqual({ trust: l.trust, voice: l.voice, new: l.new }, { trust: 50, voice: 40, new: 1 })
  const page = await pageOf(ana.personal)
  assert.deepEqual([page.trust, page.new, page.voice, page.personal], [50, true, 40, { judgment: 100, vouches: 0, reports: 0, vouchedFor: [] }])

  // A review from a market profile with no trust proof does not count: its writer's voice is 0.
  const listing = `${ana.market.key.address}/listing/maths`
  await post(host.url, [at(ana.market, 'listing/maths', { description: 'Maths.' }), at(ben.market, 'review/1', { subject: ana.market.key.address, listing, score: '9' })])
  await pass()
  assert.deepEqual((({ counted, why }) => ({ counted, why }))((await pageOf(ana.market)).reviews.received[0]!), { counted: false, why: 'its writer shows no trust proof this index counts, so its voice is 0' })

  // Trust proofs on both market profiles: 50 and New, the voice copied with them, and the review counts.
  const anaTrust = await trustProofOf(i, ana.personal.seed, 'lessons/tutor')
  await show(ana.market, anaTrust)
  await show(ben.market, await trustProofOf(i, ben.personal.seed, 'lessons/student'))
  await pass()
  const tutor = await pageOf(ana.market)
  assert.deepEqual([tutor.trust, tutor.new, tutor.voice, tutor.ratings], [50, true, 40, { value: 9, count: 1 }])
  assert.deepEqual((({ counted, weight }) => ({ counted, weight }))(tutor.reviews.received[0]!), { counted: true, weight: 0.4 })
  assert.deepEqual(JSON.parse(tutor.statement!), { index: i.address, profile: ana.market.key.address, badge: 75, ratings: { value: '9.0', count: 1 }, trust: 50, new: true, voice: 40, time: JSON.parse(tutor.statement!).time })
  assert.ok(checkBytes(i.address, new TextEncoder().encode(tutor.statement!), unpackSignature(b64u.decode(tutor.signature!))!))

  // A trust proof copied from another label, or on a personal profile, does not count; nor a reports proof on a market profile.
  await show(ben.personal, benReports, { ...anaTrust })
  await show(ana.market, anaTrust, { ...anaTrust, label: 'lessons/student' }, { circuit: 'reports', index: i.address })
  await pass()
  assert.equal((await pageOf(ben.personal)).proofs[2]!.result, 'this index reads a trust proof only on a market profile')
  assert.deepEqual(
    (await pageOf(ana.market)).proofs.map((p) => p.result),
    ['counts', 'counts', 'it copies from the label lessons/student: this index counts only a trust proof copied from personal', 'this index reads a reports proof only on a personal profile'],
  )

  // A vouch moves trust at the next pass: ben's personal profile at 60.
  await post(host.url, [at(ana.personal, 'vouch/1', { subject: ben.personal.key.address, text: 'I know Ben.' })])
  await pass()
  assert.equal((await pageOf(ben.personal)).trust, 60)
  assert.deepEqual((await pageOf(ana.personal)).personal!.vouchedFor, [{ profile: ben.personal.key.address, kept: 1 }])

  // A report in the market: the reports list holds it at once, ana's tutor's copied voice, 40; ben's
  // numbers move only once he shows a reports proof made after it, and then his voucher's Judgment
  // falls with them.
  await post(host.url, [at(ana.market, 'report/1', { subject: ben.market.key.address, text: 'Never paid.' })])
  await pass()
  assert.deepEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.leaves, [{ profile: ben.market.key.address, reports: 40 }])
  assert.equal((await pageOf(ben.personal)).trust, 60)
  await show(ben.personal, await reportsProofOf(i, ben.personal.seed))
  await pass()
  const benNow = await pageOf(ben.personal)
  assert.deepEqual([benNow.trust, benNow.personal!.reports!.toFixed(2)], [35, '0.40'])
  assert.equal((await pageOf(ana.personal)).personal!.judgment, 60)

  // ana reports ben's personal profile, after her vouch: the vouch stops counting, saying why, and
  // the report counts at once, at her voice in the newest trust list, 25, with no new proof.
  await post(host.url, [at(ana.personal, 'report/1', { subject: ben.personal.key.address, text: 'Not who he says.' })])
  await pass()
  const after = await pageOf(ben.personal)
  assert.deepEqual((({ counted, why }) => ({ counted, why }))(after.vouches.received[0]!), { counted: false, why: 'a later report by the same writer, of the same profile, counts instead' })
  assert.deepEqual((({ counted, weight }) => ({ counted, weight }))(after.reports.received[0]!), { counted: true, weight: 0.25 })
  assert.deepEqual([after.trust, after.personal!.reports!.toFixed(2), after.personal!.vouches], [25, '0.65', 0])
  assert.equal((await pageOf(ana.personal)).personal!.judgment, 100)

  // The windows: a proof on a signing that is no longer the newest counts for 30 days after it.
  // ben's student reports ana's tutor, which signs the reports list anew.
  const was = (await twin<ReportsList>(i, '/v1/lists/reports')).body
  await post(host.url, [at(ben.market, 'report/1', { subject: ana.market.key.address, text: 'Late.' })])
  await pass()
  assert.notEqual((await twin<ReportsList>(i, '/v1/lists/reports')).body.time, was.time)
  clock = was.time + 29 * DAY
  await i.pass()
  assert.equal((await pageOf(ben.personal)).proofs[1]!.result, 'counts')
  clock = was.time + 31 * DAY
  await i.pass()
  const aged = await pageOf(ben.personal)
  assert.equal(aged.proofs[1]!.result, "its root is neither this index's newest reports list nor one it signed in the last 30 days")
  assert.deepEqual([aged.trust, aged.voice, aged.personal!.judgment, aged.personal!.reports], [null, 0, null, null])
  // ana's tutor's trust proof aged out too: Outdated, and a review it writes does not count.
  const tutorAged = await pageOf(ana.market)
  assert.deepEqual([tutorAged.trust, tutorAged.voice], [null, 0])
  assert.match(tutorAged.proofs[1]!.result, /^its root is neither this index's newest trust list nor one it signed in the last 30 days$/)
  await i.close()
})

test('a signing whose labels changed, its root the same: the older keeps counting until it ages out, and a proof on the newer walks its labels', async () => {
  const cy = await person('wardrobe/seller')
  const dataDir = tmp('data')
  let clock = Date.now()
  const first = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock })
  await first.pass()
  const old = (await twin<ReportsList>(first, '/v1/lists/reports')).body
  const proof = await reportsProofOf(first, cy.personal.seed)
  await first.close()

  // The markets gain a label: the same index, on the same data, with one more label in labels.json.
  const grown = tmp('markets')
  cpSync(MARKETS, grown, { recursive: true })
  writeFileSync(join(grown, 'labels.json'), JSON.stringify([...JSON.parse(readFileSync(join(MARKETS, 'labels.json'), 'utf8')), 'gardens/gardener']))
  const i = await index({ hosts: [host.url], keys }, { dataDir, now: () => clock, markets: grown })
  await show(cy.personal, proof)
  clock = Date.now()
  await i.pass()
  const now = (await twin<ReportsList>(i, '/v1/lists/reports')).body
  assert.equal(now.root, old.root, 'no leaf changed')
  assert.notEqual(now.time, old.time)
  assert.deepEqual(now.labels, [...MARKET_LABELS, 'gardens/gardener'])
  const results = async () => (await twin<ProfilePage>(i, `/profiles/${cy.personal.key.address}.json`)).body.proofs.map((p) => p.result)
  assert.deepEqual(await results(), ['counts', 'counts'])

  // On the newer signing, a proof walking the old labels does not count; one walking the new does.
  await show(cy.personal, await reportsProofOf(i, cy.personal.seed, MARKET_LABELS), await reportsProofOf(i, cy.personal.seed))
  clock = old.time + 31 * DAY
  await i.pass()
  assert.deepEqual(await results(), ['counts', 'it walks other labels than the ones its root stood for: every label the markets have had, but personal, each once', 'counts'])
  await show(cy.personal, proof)
  await i.pass()
  assert.deepEqual(await results(), ['counts', "its root is neither this index's newest reports list nor one it signed in the last 30 days"])
  await i.close()
})
