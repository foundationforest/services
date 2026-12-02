// Which reviews, reports and connections count, and why a vouch does not. Each is an entry in its
// writer's folder, at review/<id>, report/<id>, connection/<id> or vouch/<id>, with the fields the
// markets manual names: a review's subject, score ("1" to "10"), text, listing (the listing's full
// address) and its market's own; a report's subject and text; a connection's subject. A review or a
// report may carry a handshake: two taps, one each way between its writer and its subject, each a
// message the standard signs. The markets say where each fits: a review only in a market profile, a
// connection and a vouch only in People, a report in either.
//
// A review counts when, in this order:
//
//   1. its writer counts here (filter.ts);
//   2. it fits its writer's profile (the markets package's `checkEntry`, which checks a handshake's
//      shape too), and its subject, and the profile its listing names, are addresses (the
//      standard's check);
//   3. it gives a score;
//   4. it is about another profile, not its writer;
//   5. it is about a profile of its own market, so each market is rated on its own;
//   6. the profile it is about counts here;
//   7. it carries a handshake that holds: each tap's signature is its sender's main key's (the
//      standard's `checkMessage`), and its writer is one side and its subject the other;
//   8. it was written while its writer's proof was fresh: this index read this version while its
//      writer showed a trust proof it counts (pass.ts), or it waits until they show one;
//   9. it is its writer's latest about that profile and that listing (or of no listing), by its
//      entry's time.
//
// A report counts by the same rules but 3, 5 and 6: it is written by a market profile, never in
// People; it is about a profile this index does not hold as a People profile; and it needs nothing
// more from the profile it is about, not that it counts here, not the same market, since its
// handshake shows the two dealt. One per writer and subject, the latest.
//
// A connection counts when its writer counts, it fits People, it is about another People profile
// that counts here, it is its writer's latest about that profile, and that profile holds a counted
// one about its writer: two people who each say they know the other. Either removes theirs, and
// both stop counting.
//
// A vouch counts for nothing: this index counts connections in its place.
//
// A review then counts only when its writer's last voice is above 0 (pass.ts). One that does not
// count says why. A listing a review names may be deleted; it is kept here with its last body
// (read.ts), so the review's listing still finds it.
//
// The handshake is this index's own rule: the markets say what a handshake is, never that one is
// required.

import { publicKeyFromAddress } from '@foundationforest/folders'
import { HANDSHAKE, type Markets, PEOPLE, type Tap } from '@foundationforest/markets'

/** The kinds of entry about a profile this index reads, each naming it as its subject. */
export type About = 'review' | 'report' | 'connection' | 'vouch'
/** Each kind's plural, as its words say it and its table is named. */
export const MANY: { [kind in About]: string } = { review: 'reviews', report: 'reports', connection: 'connections', vouch: 'vouches' }

/** An entry about a profile: its address, its entry's id, its writer, its body and its entry's time. */
export type Written = { address: string; id: string; writer: string; body: { [key: string]: unknown }; time: number }
/** A profile as a writer or a subject: whether it counts, its market and role, and whether its label is People's. */
export type Author = { counted: boolean; market: string | null; role: string | null; people: boolean }
export type Judged = { counted: boolean; why?: string }

/** Why an entry of `kind` does not count, in words. */
export const whyOf = (kind: About) => ({
  writer: 'its writer does not count here',
  score: 'it gives no score',
  itself: `it is a ${kind} of its own writer`,
  market: 'the profile it is about is not in the same market',
  people: 'the profile it is about is not a People profile',
  subject: 'the profile it is about does not count here',
  inPeople: 'a report in People counts for nothing here: only a market profile that dealt with someone can report them',
  aboutPeople: 'it is about a People profile: a report counts here only about a profile its writer dealt with in a market',
  handshake: 'it carries no handshake, so nothing shows the two dealt',
  sides: "its handshake's taps are not between its writer and the profile it is about",
  tap: "a tap in its handshake is not signed by its sender's main key",
  waits: "it waits: its writer's proof was not fresh when this index read it, so it counts once they show a trust proof this index counts",
  later: kind === 'review' ? 'a later review by the same writer, of the same profile and listing, counts instead' : `a later ${kind} by the same writer, of the same profile, counts instead`,
  mutual: 'the profile it is about holds no connection about its writer',
  vouch: 'a vouch counts for nothing here: this index counts connections, two People profiles that each hold one about the other',
  silent: "its writer's voice is 0",
})
export const WHY = whyOf('review')

/**
 * Why a review, report or connection by `writer` does not fit, or null: its market's check, with
 * the role of the profile it is about when that profile is in the same market, or People's; then
 * the standard's, that its subject is an address, and so is the profile its listing names.
 */
function misfit(kind: About, body: { [key: string]: unknown }, writer: Author, subject: Author | undefined, markets: Markets): string | null {
  const listing = typeof body.listing === 'string' ? body.listing.split('/')[0] : undefined
  let fits: string | null
  if (writer.people) fits = markets.checkEntry(PEOPLE, kind, body)
  else {
    const market = writer.market!
    const about = subject?.market === market && markets.market(market)?.roles.some((r) => r.role === subject.role) ? subject.role! : undefined
    fits = markets.checkEntry(market, writer.role!, kind, body, about)
  }
  return (
    fits ??
    (publicKeyFromAddress(body.subject) ? null : 'subject is not an address') ??
    (listing === undefined || publicKeyFromAddress(listing) ? null : "listing is not a listing's address: its profile is no address")
  )
}

/** Whichever of two entries is later: by time, then by address. */
const isLater = (a: Written, b: Written) => a.time > b.time || (a.time === b.time && a.address > b.address)

/** What judging a review or a report takes beyond the entries: whether a tap's signature holds, and whether a version was written while its writer's proof was fresh. */
export type Checks = { holds: (tap: Tap) => Promise<boolean>; fresh: (r: Written) => boolean }

/**
 * Why a review's or a report's handshake does not hold, or null when it does. `checkEntry` has
 * checked its shape: two taps, each the other's mirror, one to the subject, naming no access key,
 * dated within a day of each other.
 */
async function handshakeWrong(kind: About, r: Written, holds: Checks['holds']): Promise<string | null> {
  const why = whyOf(kind)
  if (!Object.hasOwn(r.body, HANDSHAKE)) return why.handshake
  const taps = r.body[HANDSHAKE] as [Tap, Tap]
  if (taps[0].from !== r.writer && taps[0].to !== r.writer) return why.sides
  for (const tap of taps) if (!(await holds(tap))) return why.tap
  return null
}

export async function judge(kind: About, written: Written[], profiles: Map<string, Author>, markets: Markets, checks?: Checks): Promise<Map<string, Judged>> {
  const why = whyOf(kind)
  const out = new Map<string, Judged>()
  if (kind === 'vouch') {
    for (const r of written) out.set(r.address, { counted: false, why: why.vouch })
    return out
  }
  const latest = new Map<string, Written>()
  for (const r of written) {
    const writer = profiles.get(r.writer)
    const subject = typeof r.body.subject === 'string' ? profiles.get(r.body.subject) : undefined
    let not: string | null = null
    if (!writer?.counted) not = why.writer
    else if (kind === 'report' && writer.people) not = why.inPeople
    else not = misfit(kind, r.body, writer, subject, markets)
    if (!not && kind === 'review' && r.body.score === undefined) not = why.score
    if (!not && r.body.subject === r.writer) not = why.itself
    // Only a subject with a profile entry here has a kind to compare.
    if (!not && kind === 'connection' && subject && !subject.people) not = why.people
    if (!not && kind === 'report' && subject?.people) not = why.aboutPeople
    if (!not && kind === 'review' && subject && subject.market !== writer!.market) not = why.market
    if (!not && kind !== 'report' && !subject?.counted) not = why.subject
    if (!not && kind !== 'connection') not = await handshakeWrong(kind, r, checks!.holds)
    if (!not && kind !== 'connection' && !checks!.fresh(r)) not = why.waits
    if (not) {
      out.set(r.address, { counted: false, why: not })
      continue
    }
    const pair = JSON.stringify([r.writer, r.body.subject, kind === 'review' ? (r.body.listing ?? null) : null])
    const held = latest.get(pair)
    if (!held || isLater(r, held)) latest.set(pair, r)
  }
  const winners = new Set(latest.values())
  for (const r of written) if (!out.has(r.address)) out.set(r.address, winners.has(r) ? { counted: true } : { counted: false, why: why.later })
  // A connection counts only when its subject holds one about its writer.
  if (kind === 'connection') {
    for (const r of winners) if (!latest.has(JSON.stringify([r.body.subject, r.writer, null]))) out.set(r.address, { counted: false, why: why.mutual })
  }
  return out
}
