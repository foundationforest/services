// One pass, every READ_SECONDS. Each step reads only what the steps before it found, so a pass is
// one function of the entries as viewed at `now`, the signings kept so far, what this index
// remembers (store.ts: voices and fresh), `now`, the config and the markets at MARKETS; every set is
// walked in order of address:
//
//    1. read the hosts, and view each folder again at `now` (read.ts);
//    2. which profiles count, and each one's badge (filter.ts);
//    3. the trust proofs on counted market profiles, against the trust list's signings so far:
//       each market profile's trust, voice and New as its proof copied them, or Outdated;
//    4. what this index remembers: each market profile's last voice it showed, moved only by a
//       proof on a newer signing than the one remembered; and each version of a review or a report
//       read while its writer shows a counted trust proof, as written while its proof was fresh;
//    5. which reviews, reports and connections count, and that no vouch does (reviews.ts);
//    6. each counted report's weight: its writer's last voice, shared among the reports it wrote;
//    7. the reports list, from every address with counted reports, signed when it changed
//       (signed.ts);
//    8. the reports proofs on counted People profiles, against the reports list's signings, the
//       one just signed among them;
//    9. each person's reports, their reports proof's total; then everyone's numbers, settled, over
//       their connections (rank.ts);
//   10. the trust list, signed when it changed;
//   11. each market's ratings, each review at its writer's last voice; a review whose writer's last
//       voice is 0 stops counting;
//   12. what each counted profile shows, its statement signed again only when that moved, and what
//       this index remembers, kept.
//
// So a report reaches a person's numbers only through their reports proof, once they show one on a
// list signed after it. What a market profile wrote counts at the last voice it showed, until its
// writer deletes it: its proof aging out hides its own numbers, never what it said.

import { b64u, canonical, checkMessage, checkMessageShape, type Key, proofsOf } from '@foundationforest/folders'
import { packSignature, signBytes } from '@foundationforest/keys'
import { type Markets, PEOPLE, type Tap } from '@foundationforest/markets'

import { checkedOnce, COUNTS, type Filtered, filter, type Kind } from './filter.ts'
import type { Lists } from './lists.ts'
import { inUnits, type Person, ratingsOf, settle, type Settled, sharesOf, shown as shownOf } from './rank.ts'
import { allProfiles, comingDue, readHosts, viewAgain } from './read.ts'
import { type Author, judge, type Judged, whyOf, type Written } from './reviews.ts'
import { type Leaf, listedLeaves, type ReportsResult, reportsProof, signList, type TrustResult, trustProof } from './signed.ts'
import { parse, type Store } from './store.ts'

export type Context = { store: Store; lists: Lists; markets: Markets; key: Key; log: (line: string) => void }

/** A rating as the pages show it and the statement signs it: one decimal. */
export const tenth = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10)

/** A badge, from 0 to 1, as the pages show it and the statement signs it: a whole number from 0 to 100. */
export const hundredth = (v: number) => Math.round(v * 100)

/** What a counted market profile shows: its trust, New and voice as its trust proof copied them, 0 to 100; trust null when it is Outdated, with no trust proof this index counts. */
export type MarketShown = { badge: number; ratings: { value: number | null; count: number }; trust: number | null; new: boolean; voice: number }
/** What a counted People profile shows: its numbers, 0 to 100 as its leaf in the trust list holds them; trust, Judgment and reports null when it is Outdated, with no reports proof this index counts. */
export type PeopleShown = { badge: number; trust: number | null; new: boolean; voice: number; judgment: number | null; connections: number; reports: number | null }
export type Shown = ({ kind: 'market' } & MarketShown) | ({ kind: 'people' } & PeopleShown)

/** What a statement signs of what a profile shows, but its index, profile and time: a rating's value, connections and reports as text, since canonical JSON's numbers are whole. */
function contentOf(s: Shown): { [key: string]: unknown } {
  if (s.kind === 'market') return { badge: s.badge, ratings: { value: s.ratings.value === null ? null : s.ratings.value.toFixed(1), count: s.ratings.count }, trust: s.trust, new: s.new, voice: s.voice }
  return { badge: s.badge, trust: s.trust, new: s.new, voice: s.voice, judgment: s.judgment, connections: s.connections.toFixed(2), reports: s.reports === null ? null : s.reports.toFixed(2) }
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

/** Whether a tap's signature holds: a message's shape, signed by its sender's main key, since it names no access key. Checked once (filter.ts). */
export function tapHolds(store: Store): (tap: Tap) => Promise<boolean> {
  return (tap) =>
    checkedOnce(store, ['tap', canonical(tap as never)], async () => {
      const message: unknown = tap
      try {
        checkMessageShape(message)
        return message.key === undefined && checkMessage(message)
      } catch {
        return false
      }
    })
}

/** What this index remembers of a market profile: the last voice it showed, 0 to 100, and the time of the trust list's signing it was copied from. */
export type Voice = { voice: number; time: number }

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
  const authors = new Map<string, Author>([...filtered].map(([a, f]) => [a, { counted: f.counted, market: f.market, role: f.role, people: f.kind === 'people' }]))
  const counted = [...filtered].filter(([, f]) => f.counted)

  // 3. Trust proofs on counted market profiles: the counted one signed last is the one shown.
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

  // 4. What this index remembers. A market profile's last voice moves only with a proof on a newer
  // signing than the one remembered, so no one brings back an older, higher voice by showing an
  // older proof. A version of a review or a report read while its writer shows a counted trust proof
  // was written while its proof was fresh, for good.
  const voices = new Map((db.prepare('select profile, voice, time from voices').all() as Array<{ profile: string } & Voice>).map((r) => [r.profile, { voice: r.voice, time: r.time }]))
  const movedVoices = new Map<string, Voice>()
  for (const [address, c] of copied) {
    if ((voices.get(address)?.time ?? -1) >= c.time) continue
    voices.set(address, { voice: c.voice, time: c.time })
    movedVoices.set(address, { voice: c.voice, time: c.time })
  }
  const lastVoice = (address: string) => (voices.get(address)?.voice ?? 0) / 100

  const writtenIn = (table: string, writer: string) =>
    (db.prepare(`select address, id, ${writer} as writer, body, time from ${table} order by address`).all() as Array<{ address: string; id: string; writer: string; body: string; time: number }>).map(
      (r): Written => ({ ...r, body: parse(r.body) }),
    )
  const reviews = writtenIn('reviews', 'reviewer')
  const reports = writtenIn('reports', 'writer')
  const connections = writtenIn('connections', 'writer')
  const vouches = writtenIn('vouches', 'writer')
  const fresh = new Set((db.prepare('select entry from fresh').all() as Array<{ entry: string }>).map((r) => r.entry))
  const newlyFresh: Written[] = []
  for (const r of [...reviews, ...reports]) {
    if (fresh.has(r.id) || !copied.has(r.writer)) continue
    fresh.add(r.id)
    newlyFresh.push(r)
  }

  // 5. Reviews, reports, connections and vouches.
  const checks = { holds: tapHolds(store), fresh: (r: Written) => fresh.has(r.id) }
  const judgedReviews = await judge('review', reviews, authors, markets, checks)
  const judgedReports = await judge('report', reports, authors, markets, checks)
  const judgedConnections = await judge('connection', connections, authors, markets)
  const judgedVouches = await judge('vouch', vouches, authors, markets)
  const isCounted = (judged: Map<string, Judged>) => (r: Written) => judged.get(r.address)!.counted
  const subjectOf = (r: Written) => r.body.subject as string

  // 6. Each counted report's weight: its writer's last voice, shared among the reports it wrote.
  const countedReports = reports.filter(isCounted(judgedReports))
  const shares = sharesOf(countedReports, lastVoice)
  const reportWeight = new Map(countedReports.map((r, i) => [r.address, shares[i]!]))
  const sums = new Map<string, number>()
  countedReports.forEach((r, i) => sums.set(subjectOf(r), (sums.get(subjectOf(r)) ?? 0) + shares[i]!))

  // 7. The reports list: every address with counted reports, whether or not it counts here, to walk
  // every label but people, about which no report counts.
  const reportsLeaves: Leaf[] = [...sums].map(([profile, sum]) => ({ profile, numbers: [inUnits(sum, n)] }))
  signList(store, key, 'reports', reportsLeaves, markets.labels.filter((l) => l !== PEOPLE), n.reportsProofDays, now)

  // 8. Reports proofs on counted People profiles.
  const proved = new Map<string, { total: number; time: number }>()
  for (const [address, f] of filtered) {
    for (const [i, proof] of proofsOf(f.body as never).entries()) {
      if (proof.circuit !== 'reports') continue
      if (!f.counted) proofs.get(address)!.set(i, { circuit: 'reports', result: 'this profile does not count here' })
      else if (f.kind !== 'people') proofs.get(address)!.set(i, { circuit: 'reports', result: 'this index reads a reports proof only on a People profile' })
      else {
        const r = await reportsProof(store, address, proof, key.address, n.reportsProofDays, now)
        proofs.get(address)!.set(i, r)
        if (r.result === COUNTS && !((proved.get(address)?.time ?? -1) >= r.time!)) proved.set(address, { total: r.total!, time: r.time! })
      }
    }
  }

  // 9. Each person's numbers, over their connections, which hold both ways.
  const countedConnections = connections.filter(isCounted(judgedConnections))
  const connectedTo = new Map<string, string[]>()
  for (const c of countedConnections) connectedTo.set(c.writer, [...(connectedTo.get(c.writer) ?? []), subjectOf(c)])
  const people: Person[] = counted
    .filter(([address, f]) => f.kind === 'people' && proved.has(address))
    .map(([address, f]) => ({ address, badge: f.badge, reports: proved.get(address)!.total / n.reportUnit, connected: connectedTo.get(address) ?? [] }))
  const { settled } = settle(people, n)
  const reportsOf = new Map(people.map((p) => [p.address, p.reports]))
  // What a connection adds to its subject: its writer's voice, when both have numbers.
  const connectionWeight = new Map(countedConnections.map((c) => [c.address, settled.has(subjectOf(c)) ? (settled.get(c.writer)?.voice ?? 0) : 0]))

  // 10. The trust list: each person's trust, voice and New.
  const trustOf = (s: Settled) => [shownOf(s.trust, n), shownOf(s.voice, n), s.isNew ? 1 : 0]
  signList(store, key, 'trust', [...settled].map(([profile, s]) => ({ profile, numbers: trustOf(s) })), null, n.trustProofDays, now)

  // 11. Ratings, one market at a time: a review counts only between two profiles of one market, and
  // only when its writer's last voice is above 0.
  const why = whyOf('review')
  for (const r of reviews) if (judgedReviews.get(r.address)!.counted && !(lastVoice(r.writer) > 0)) judgedReviews.set(r.address, { counted: false, why: why.silent })
  const countedReviews = reviews.filter(isCounted(judgedReviews))
  const ratings = new Map<string, { value: number | null; count: number; order: number | null }>()
  const reviewWeight = new Map<string, number>()
  for (const market of new Set(counted.filter(([, f]) => f.kind === 'market').map(([, f]) => f.market!))) {
    const here = countedReviews.filter((r) => filtered.get(r.writer)!.market === market)
    const rated = ratingsOf(
      counted.filter(([, f]) => f.kind === 'market' && f.market === market).map(([a]) => a),
      here.map((r) => ({ writer: r.writer, subject: subjectOf(r), score: Number(r.body.score) })),
      lastVoice,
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
      shownBy.set(address, {
        kind: 'people',
        badge,
        trust: s ? shownOf(s.trust, n) : null,
        new: s?.isNew ?? false,
        voice: s ? shownOf(s.voice, n) : 0,
        judgment: s ? shownOf(s.judgment, n) : null,
        connections: s ? s.connections : 0,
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

    const putVoice = db.prepare('insert into voices (profile, voice, time) values (?, ?, ?) on conflict (profile) do update set voice = excluded.voice, time = excluded.time')
    for (const [address, v] of movedVoices) putVoice.run(address, v.voice, v.time)
    const putFresh = db.prepare('insert or ignore into fresh (entry, address, time) values (?, ?, ?)')
    for (const r of newlyFresh) putFresh.run(r.id, r.address, now)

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
            : author.kind === 'people'
              ? markets.checkEntry(PEOPLE, 'listing', parse(l.body))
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
    set('reports', reports, judgedReports, reportWeight)
    set('connections', connections, judgedConnections, connectionWeight)
    set('vouches', vouches, judgedVouches, new Map())

    db.exec('delete from people')
    const putPerson = db.prepare('insert into people (profile, trust, judgment, voice, connections, reports, kept, new) values (?, ?, ?, ?, ?, ?, ?, ?)')
    for (const [address, s] of settled) putPerson.run(address, s.trust, s.judgment, s.voice, s.connections, reportsOf.get(address)!, s.kept, s.isNew ? 1 : 0)

    const keep = new Set(counted.map(([a]) => a))
    for (const { profile } of db.prepare('select profile from shown').all() as Array<{ profile: string }>) if (!keep.has(profile)) db.prepare('delete from shown where profile = ?').run(profile)
    const putShown = db.prepare(
      'insert or replace into shown (profile, badge, value, count, trust, new, voice, judgment, connections, reports, sort, content, statement, signature) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const [address, s] of shownBy) {
      const content = canonical(contentOf(s) as never)
      const kept = heldShown.get(address) as { content: string; statement: string; signature: string } | undefined
      const same = kept?.content === content
      const statement = same ? kept.statement : statementOf(key.address, address, s, now)
      const signature = same ? kept.signature : signStatement(key, statement)
      const m = s.kind === 'market' ? s : null
      const p = s.kind === 'people' ? s : null
      putShown.run(
        address,
        s.badge,
        m?.ratings.value ?? null,
        m?.ratings.count ?? 0,
        s.trust,
        s.new ? 1 : 0,
        s.voice,
        p?.judgment ?? null,
        p?.connections ?? null,
        p?.reports ?? null,
        ratings.get(address)?.order ?? null,
        content,
        statement,
        signature,
      )
    }
  })
}
