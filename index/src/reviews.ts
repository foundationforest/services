// Which reviews, vouches and reports count. Each is an entry in its writer's folder, at
// review/<id>, vouch/<id> or report/<id>, with the fields the markets manual names: a review's
// subject, score ("1" to "10"), text, listing (the listing's full address) and its market's own; a
// vouch's and a report's subject and text. The markets say where each fits: a review only in a
// market profile, a vouch only in a People profile, a report in either. One counts when, in this
// order:
//
//   1. its writer counts here (filter.ts);
//   2. it fits its writer's profile for its kind (the markets package's `checkEntry`, for a market
//      profile's market and role or for People), and its subject, and the profile
//      its listing names, are addresses (the standard's check);
//   3. a review gives a score;
//   4. it is about another profile, not its writer;
//   5. it is about a profile of the same kind: a review or a report by a market profile about a
//      profile of its own market, so each market is rated on its own; a vouch or a report by a
//      People profile about a People profile;
//   6. the profile it is about counts here;
//   7. it is the latest of its kind by its writer about that profile, by its entry's time: for a
//      review, the latest of that profile and that listing (or of no listing), one per writer,
//      subject and listing; for a vouch or a report, one per writer and subject;
//   8. of a writer's vouch and report about one profile, it is the later (`laterOf`): a person
//      either vouches for someone or reports them.
//
// A review then counts only when its writer's shown voice is above 0 (pass.ts). One that does not
// count says why. A listing a review names may be deleted; it is kept here with its last body
// (read.ts), so the review's listing still finds it.

import { publicKeyFromAddress } from '@foundationforest/folders'
import { type Markets, PEOPLE } from '@foundationforest/markets'

/**
 * The kinds of entry about a profile this index reads, each naming it as its subject: review/<id>,
 * vouch/<id>, report/<id>. A connection, which the markets also name, is not read here (read.ts).
 */
export type About = 'review' | 'vouch' | 'report'
/** Each kind's plural, as its words say it and its table is named. */
export const MANY: { [kind in About]: string } = { review: 'reviews', vouch: 'vouches', report: 'reports' }

export type Written = { address: string; writer: string; body: { [key: string]: unknown }; time: number }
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
  later: kind === 'review' ? 'a later review by the same writer, of the same profile and listing, counts instead' : `a later ${kind} by the same writer, of the same profile, counts instead`,
  other: `a later ${kind === 'vouch' ? 'report' : 'vouch'} by the same writer, of the same profile, counts instead`,
  outdated: 'its writer shows no trust proof this index counts, so its voice is 0',
  silent: "its writer's voice is 0",
})
export const WHY = whyOf('review')

/**
 * Why a review, vouch or report by `writer` does not fit, or null: its market's check, with the
 * role of the profile it is about when that profile is in the same market, or People's; then the
 * standard's, that its subject is an address, and so is the profile its listing
 * names.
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

export function judge(kind: About, written: Written[], profiles: Map<string, Author>, markets: Markets): Map<string, Judged> {
  const why = whyOf(kind)
  const out = new Map<string, Judged>()
  const latest = new Map<string, Written>()
  for (const r of written) {
    const writer = profiles.get(r.writer)
    const subject = typeof r.body.subject === 'string' ? profiles.get(r.body.subject) : undefined
    let not: string | null = null
    if (!writer?.counted) not = why.writer
    else not = misfit(kind, r.body, writer, subject, markets)
    if (!not && kind === 'review' && r.body.score === undefined) not = why.score
    if (!not && r.body.subject === r.writer) not = why.itself
    // Only a subject with a profile entry here has a kind to compare; one without does not count here.
    if (!not && subject && writer!.people && !subject.people) not = why.people
    if (!not && subject && !writer!.people && subject.market !== writer!.market) not = why.market
    if (!not && !subject?.counted) not = why.subject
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
  return out
}

/**
 * Of a writer's counted vouch and counted report about one profile, the earlier stops counting,
 * saying why: a person either vouches for someone or reports them. Changes the two judgments in place.
 */
export function laterOf(vouches: Written[], reports: Written[], judgedVouches: Map<string, Judged>, judgedReports: Map<string, Judged>): void {
  const counted = (list: Written[], judged: Map<string, Judged>) => new Map(list.filter((r) => judged.get(r.address)?.counted).map((r) => [JSON.stringify([r.writer, r.body.subject]), r]))
  const reported = counted(reports, judgedReports)
  for (const [pair, vouch] of counted(vouches, judgedVouches)) {
    const report = reported.get(pair)
    if (!report) continue
    if (isLater(report, vouch)) judgedVouches.set(vouch.address, { counted: false, why: whyOf('vouch').other })
    else judgedReports.set(report.address, { counted: false, why: whyOf('report').other })
  }
}
