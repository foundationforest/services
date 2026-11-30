// One pass, every READ_SECONDS. Each step reads only what the steps before it found, so a pass is
// one function of the entries as viewed at `now`, the signings kept so far, `now`, the config and
// the markets at MARKETS; every set is walked in order of address:
//
//    1. read the hosts, and view each folder again at `now` (read.ts);
//    2. which profiles count, and each one's badge (filter.ts);
//    3. which reviews, vouches and reports count (reviews.ts);
//    4. the trust proofs on counted market profiles, against the trust list's signings so far:
//       each market profile's trust, voice and New as its proof copied them, or Outdated;
//    5. shown voices: a personal profile's, its voice in the newest trust list; a market profile's,
//       from 4; 0 for anyone else;
//    6. each counted report's weight: its writer's shown voice, shared among the reports it wrote;
//    7. the reports list, from the reports on market profiles, signed when it changed (signed.ts);
//    8. the reports proofs on counted personal profiles, against the reports list's signings, the
//       one just signed among them;
//    9. each person's reports: what the reports on their personal profile weigh, added here at
//       once, and their reports proof's total; then everyone's numbers, settled (rank.ts);
//   10. the trust list, signed when it changed;
//   11. each market's ratings, each review at its writer's shown voice; a review whose writer's
//       shown voice is 0 stops counting;
//   12. what each counted profile shows, its statement signed again only when that moved.
//
// So a report reaches a person's numbers at once only on their personal profile; on a market
// profile, it reaches them once they show a reports proof on a list signed after it.

import { b64u, canonical, type Key, proofsOf } from '@foundationforest/folders'
import { packSignature, signBytes } from '@foundationforest/keys'
import { type Markets, PERSONAL } from '@foundationforest/markets'

import { COUNTS, type Filtered, filter, type Kind } from './filter.ts'
import type { Lists } from './lists.ts'
import { inUnits, type Person, ratingsOf, settle, type Settled, sharesOf, shown as shownOf } from './rank.ts'
import { allProfiles, comingDue, readHosts, viewAgain } from './read.ts'
import { type Author, judge, type Judged, laterOf, whyOf, type Written } from './reviews.ts'
import { type Leaf, listedLeaves, type ReportsResult, reportsProof, signList, type TrustResult, trustProof } from './signed.ts'
import { parse, type Store } from './store.ts'

export type Context = { store: Store; lists: Lists; markets: Markets; key: Key; log: (line: string) => void }

/** A rating as the pages show it and the statement signs it: one decimal. */
export const tenth = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10)

/** A badge, from 0 to 1, as the pages show it and the statement signs it: a whole number from 0 to 100. */
export const hundredth = (v: number) => Math.round(v * 100)

/** What a counted market profile shows: its trust, New and voice as its trust proof copied them, 0 to 100; trust null when it is Outdated, with no trust proof this index counts. */
export type MarketShown = { badge: number; ratings: { value: number | null; count: number }; trust: number | null; new: boolean; voice: number }
/** What a counted personal profile shows: its numbers, 0 to 100 as its leaf in the trust list holds them; trust, Judgment and reports null when it is Outdated, with no reports proof this index counts. */
export type PersonalShown = { badge: number; trust: number | null; new: boolean; voice: number; judgment: number | null; vouches: number; reports: number | null }
export type Shown = ({ kind: 'market' } & MarketShown) | ({ kind: 'personal' } & PersonalShown)

/** What a statement signs of what a profile shows, but its index, profile and time: a rating's value, vouches and reports as text, since canonical JSON's numbers are whole. */
function contentOf(s: Shown): { [key: string]: unknown } {
  if (s.kind === 'market') return { badge: s.badge, ratings: { value: s.ratings.value === null ? null : s.ratings.value.toFixed(1), count: s.ratings.count }, trust: s.trust, new: s.new, voice: s.voice }
  return { badge: s.badge, trust: s.trust, new: s.new, voice: s.voice, judgment: s.judgment, vouches: s.vouches.toFixed(2), reports: s.reports === null ? null : s.reports.toFixed(2) }
}

/**
 * The statement what a profile shows is signed as: canonical JSON, by the standard's folders'
 * `canonical`, signed with the index's key over its UTF-8 bytes (the standard's keys' `signBytes`).
 * Its own fields, `index` among them, say what it is, as every signed thing in the standard does, so
 * it is never an entry, a message or a root.
 */
export function statementOf(index: string, profile: string, shown: Shown, time: number): string {
  return canonical({ index, profile, ...contentOf(shown), time } as never)
}

export function signStatement(key: Key, statement: string): string {
  return b64u.encode(packSignature(signBytes(key.scalar, new TextEncoder().encode(statement))))
}

type Profiled = Filtered & { market: string | null; role: string | null; label: string | null; body: { [key: string]: unknown } }
type ProofResult = ReportsResult | TrustResult | { circuit: unknown; result: string }

/** One pass. `before` is the previous pass's clock, or null for the first since start. */
export async function runPass(ctx: Context, before: number | null, now: number): Promise<void> {
  const { store, lists, markets, key, log } = ctx
  const { db } = store
  const n = lists.scoring

  // 1. Read.
  const touched = await readHosts(store, lists.hosts, log)
  for (const p of before === null ? allProfiles(store) : comingDue(store, before, now)) touched.add(p)
  viewAgain(store, markets, touched, now)

  // 2. Which profiles count.
  const held = db.prepare('select address, body, market, role, label from profiles order by address').all() as Array<{ address: string; body: string; market: string | null; role: string | null; label: string | null }>
  const filtered = new Map<string, Profiled>()
  for (const r of held) {
    const body = parse<{ [key: string]: unknown }>(r.body)
    filtered.set(r.address, { ...(await filter(store, { address: r.address, body, market: r.market, role: r.role, label: r.label }, lists.keys, markets, now)), market: r.market, role: r.role, label: r.label, body })
  }
  const kindOf = (address: string): Kind | null => filtered.get(address)?.kind ?? null
  const authors = new Map<string, Author>([...filtered].map(([a, f]) => [a, { counted: f.counted, market: f.market, role: f.role, personal: f.kind === 'personal' }]))
  const counted = [...filtered].filter(([, f]) => f.counted)

  // 3. Reviews, vouches and reports.
  const writtenIn = (table: string, writer: string) =>
    (db.prepare(`select address, ${writer} as writer, body, time from ${table} order by address`).all() as Array<{ address: string; writer: string; body: string; time: number }>).map(
      (r): Written => ({ ...r, body: parse(r.body) }),
    )
  const reviews = writtenIn('reviews', 'reviewer')
  const vouches = writtenIn('vouches', 'writer')
  const reports = writtenIn('reports', 'writer')
  const judgedReviews = judge('review', reviews, authors, markets)
  const judgedVouches = judge('vouch', vouches, authors, markets)
  const judgedReports = judge('report', reports, authors, markets)
  laterOf(vouches, reports, judgedVouches, judgedReports)
  const isCounted = (judged: Map<string, Judged>) => (r: Written) => judged.get(r.address)!.counted
  const subjectOf = (r: Written) => r.body.subject as string

  // 4. Trust proofs on counted market profiles: the counted one signed last is the one shown.
  const proofs = new Map<string, Map<number, ProofResult>>([...filtered].map(([a]) => [a, new Map()]))
  const copied = new Map<string, { trust: number; voice: number; isNew: boolean; time: number }>()
  for (const [address, f] of filtered) {
    for (const [i, proof] of proofsOf(f.body as never).entries()) {
      if (proof.circuit !== 'trust') continue
      if (!f.counted) proofs.get(address)!.set(i, { circuit: 'trust', result: 'this profile does not count here' })
      else if (f.kind !== 'market') proofs.get(address)!.set(i, { circuit: 'trust', result: 'this index reads a trust proof only on a market profile' })
      else {
        const r = await trustProof(store, address, proof, key.address, n.trustProofDays, now)
        proofs.get(address)!.set(i, r)
        if (r.result !== COUNTS || (copied.get(address)?.time ?? -1) >= r.time!) continue
        const [trust, voice, isNew] = r.numbers!
        copied.set(address, { trust: trust!, voice: voice!, isNew: isNew === 1, time: r.time! })
      }
    }
  }

  // 5. Shown voices, from 0 to 1.
  const trustLeaves = new Map(listedLeaves(store, 'trust').map((l) => [l.profile, l.numbers]))
  const shownVoice = (address: string) => (kindOf(address) === 'personal' ? (trustLeaves.get(address)?.[1] ?? 0) : (copied.get(address)?.voice ?? 0)) / 100

  // 6. Each counted report's weight.
  const countedReports = reports.filter(isCounted(judgedReports))
  const shares = sharesOf(countedReports, shownVoice)
  const reportWeight = new Map(countedReports.map((r, i) => [r.address, shares[i]!]))
  const sumOn = (kind: Kind) => {
    const sums = new Map<string, number>()
    countedReports.forEach((r, i) => {
      if (kindOf(subjectOf(r)) === kind) sums.set(subjectOf(r), (sums.get(subjectOf(r)) ?? 0) + shares[i]!)
    })
    return sums
  }

  // 7. The reports list: the reports on market profiles, to walk every label but personal.
  const reportsLeaves: Leaf[] = [...sumOn('market')].map(([profile, sum]) => ({ profile, numbers: [inUnits(sum, n)] }))
  signList(store, key, 'reports', reportsLeaves, markets.labels.filter((l) => l !== PERSONAL), n.reportsProofDays, now)

  // 8. Reports proofs on counted personal profiles.
  const proved = new Map<string, { total: number; time: number }>()
  for (const [address, f] of filtered) {
    for (const [i, proof] of proofsOf(f.body as never).entries()) {
      if (proof.circuit !== 'reports') continue
      if (!f.counted) proofs.get(address)!.set(i, { circuit: 'reports', result: 'this profile does not count here' })
      else if (f.kind !== 'personal') proofs.get(address)!.set(i, { circuit: 'reports', result: 'this index reads a reports proof only on a personal profile' })
      else {
        const r = await reportsProof(store, address, proof, key.address, n.reportsProofDays, now)
        proofs.get(address)!.set(i, r)
        if (r.result === COUNTS && !((proved.get(address)?.time ?? -1) >= r.time!)) proved.set(address, { total: r.total!, time: r.time! })
      }
    }
  }

  // 9. Each person's numbers.
  const onPersonal = sumOn('personal')
  const countedVouches = vouches.filter(isCounted(judgedVouches))
  const vouchesBy = (pick: (v: Written) => string) => {
    const by = new Map<string, Written[]>()
    for (const v of countedVouches) by.set(pick(v), [...(by.get(pick(v)) ?? []), v])
    return by
  }
  const received = vouchesBy(subjectOf)
  const given = vouchesBy((v) => v.writer)
  const people: Person[] = counted
    .filter(([address, f]) => f.kind === 'personal' && proved.has(address))
    .map(([address, f]) => ({
      address,
      badge: f.badge,
      reports: (onPersonal.get(address) ?? 0) + proved.get(address)!.total / n.reportUnit,
      vouchedBy: (received.get(address) ?? []).map((v) => v.writer),
      vouchedFor: (given.get(address) ?? []).map(subjectOf),
    }))
  const { settled } = settle(people, n)
  const reportsOf = new Map(people.map((p) => [p.address, p.reports]))
  const vouchWeight = new Map(countedVouches.map((v) => [v.address, settled.get(v.writer)?.voice ?? 0]))

  // 10. The trust list: each person's trust, voice and New.
  const trustOf = (s: Settled) => [shownOf(s.trust, n), shownOf(s.voice, n), s.isNew ? 1 : 0]
  signList(store, key, 'trust', [...settled].map(([profile, s]) => ({ profile, numbers: trustOf(s) })), null, n.trustProofDays, now)

  // 11. Ratings, one market at a time: a review counts only between two profiles of one market, and
  // only when its writer's shown voice is above 0.
  const why = whyOf('review')
  for (const r of reviews) if (judgedReviews.get(r.address)!.counted && !(shownVoice(r.writer) > 0)) judgedReviews.set(r.address, { counted: false, why: copied.has(r.writer) ? why.silent : why.outdated })
  const countedReviews = reviews.filter(isCounted(judgedReviews))
  const ratings = new Map<string, { value: number | null; count: number; order: number | null }>()
  const reviewWeight = new Map<string, number>()
  for (const market of new Set(counted.filter(([, f]) => f.kind === 'market').map(([, f]) => f.market!))) {
    const here = countedReviews.filter((r) => filtered.get(r.writer)!.market === market)
    const rated = ratingsOf(
      counted.filter(([, f]) => f.kind === 'market' && f.market === market).map(([a]) => a),
      here.map((r) => ({ writer: r.writer, subject: subjectOf(r), score: Number(r.body.score) })),
      shownVoice,
      n,
    )
    for (const [a, r] of rated.ratings) ratings.set(a, r)
    here.forEach((r, i) => reviewWeight.set(r.address, rated.weights[i]!))
  }

  // 12. What each counted profile shows.
  const shownBy = new Map<string, Shown>()
  for (const [address, f] of counted) {
    const badge = hundredth(f.badge)
    if (f.kind === 'market') {
      const r = ratings.get(address) ?? { value: null, count: 0 }
      const c = copied.get(address)
      shownBy.set(address, { kind: 'market', badge, ratings: { value: tenth(r.value), count: r.count }, trust: c?.trust ?? null, new: c?.isNew ?? false, voice: c?.voice ?? 0 })
    } else {
      const s = settled.get(address)
      const weighed = (received.get(address) ?? []).reduce((sum, v) => sum + vouchWeight.get(v.address)!, 0)
      shownBy.set(address, {
        kind: 'personal',
        badge,
        trust: s ? shownOf(s.trust, n) : null,
        new: s?.isNew ?? false,
        voice: s ? shownOf(s.voice, n) : 0,
        judgment: s ? shownOf(s.judgment, n) : null,
        vouches: s ? s.vouches : weighed,
        reports: s ? reportsOf.get(address)! : null,
      })
    }
  }

  const heldShown = db.prepare('select content, statement, signature from shown where profile = ?')
  store.tx(() => {
    const setProfile = db.prepare('update profiles set counted = ?, checks = ?, proofs = ? where address = ?')
    for (const [address, f] of filtered) {
      // By each proof's place among proofsOf's, as filter.ts numbers the verifications.
      const results = proofsOf(f.body as never).map((p, i) => f.verifications.get(i) ?? proofs.get(address)!.get(i) ?? { circuit: p.circuit, result: 'this index does not read this kind of proof' })
      setProfile.run(f.counted ? 1 : 0, JSON.stringify(f.checks), JSON.stringify(results), address)
    }

    const listings = db.prepare('select address, profile, body, deleted from listings').all() as Array<{ address: string; profile: string; body: string; deleted: number }>
    const setListing = db.prepare('update listings set listed = ?, why = ? where address = ?')
    for (const l of listings) {
      const author = filtered.get(l.profile)
      const why = l.deleted
        ? 'deleted'
        : !author
          ? 'its profile has no profile entry here'
          : !author.counted
            ? 'its profile does not count here'
            : author.kind === 'personal'
              ? markets.checkEntry(PERSONAL, 'listing', parse(l.body))
              : markets.checkEntry(author.market!, author.role!, 'listing', parse(l.body))
      setListing.run(why ? 0 : 1, why, l.address)
    }

    const set = (table: string, written: Written[], judged: Map<string, Judged>, weight: Map<string, number>) => {
      const put = db.prepare(`update ${table} set counted = ?, why = ?, weight = ? where address = ?`)
      for (const r of written) {
        const j = judged.get(r.address)!
        put.run(j.counted ? 1 : 0, j.why ?? null, j.counted ? (weight.get(r.address) ?? 0) : 0, r.address)
      }
    }
    set('reviews', reviews, judgedReviews, reviewWeight)
    set('vouches', vouches, judgedVouches, vouchWeight)
    set('reports', reports, judgedReports, reportWeight)

    db.exec('delete from people')
    const putPerson = db.prepare('insert into people (profile, trust, judgment, voice, vouches, reports, kept, new) values (?, ?, ?, ?, ?, ?, ?, ?)')
    for (const [address, s] of settled) putPerson.run(address, s.trust, s.judgment, s.voice, s.vouches, reportsOf.get(address)!, s.kept, s.isNew ? 1 : 0)

    const keep = new Set(counted.map(([a]) => a))
    for (const { profile } of db.prepare('select profile from shown').all() as Array<{ profile: string }>) if (!keep.has(profile)) db.prepare('delete from shown where profile = ?').run(profile)
    const putShown = db.prepare(
      'insert or replace into shown (profile, badge, value, count, trust, new, voice, judgment, vouches, reports, sort, content, statement, signature) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const [address, s] of shownBy) {
      const content = canonical(contentOf(s) as never)
      const kept = heldShown.get(address) as { content: string; statement: string; signature: string } | undefined
      const same = kept?.content === content
      const statement = same ? kept.statement : statementOf(key.address, address, s, now)
      const signature = same ? kept.signature : signStatement(key, statement)
      const m = s.kind === 'market' ? s : null
      const p = s.kind === 'personal' ? s : null
      putShown.run(
        address,
        s.badge,
        m?.ratings.value ?? null,
        m?.ratings.count ?? 0,
        s.trust,
        s.new ? 1 : 0,
        s.voice,
        p?.judgment ?? null,
        p?.vouches ?? null,
        p?.reports ?? null,
        ratings.get(address)?.order ?? null,
        content,
        statement,
        signature,
      )
    }
  })
}
