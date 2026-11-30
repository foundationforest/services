// The numbers: pure functions, with no database inside, so another way of working them out is
// another file. README.md, How trust works, says the same in words; every number is in
// config/scoring.json, and each verifier key's confidence in lists/verifiers.json.
//
// Four numbers about a person, each from 0 to 1, and a profile's ratings:
//
//   badge      b = 1 - prod(1 - c), over the keys a profile's verifications count for (filter.ts):
//              the chance at least one of its checks holds
//   trust      t = good / (good + bad), good = 1 + vouches, bad = 1 + w reports, w `reportWeight`:
//              vouches the sum of the voices vouching for the person, reports what their reports
//              add up to (pass.ts says from where)
//   kept       what of their trust a person keeps against their reports: t / ((1 + v) / (2 + v)),
//              their trust over what it would be with no reports, which is (2 + v) / (2 + v + w r)
//   Judgment   j = good / (good + bad) over the people a person vouches for whose numbers are known:
//              good = 1 + the sum of their kept, bad = w times the sum of (1 - kept); 1 with none
//   voice      b t j: what the person's word weighs
//   ratings    each review weighs its writer's shown voice; a rating is the weighted average, with
//              how many raters; search adds `marketWeight` of the market's average, for order only
//
// Settling: voices depend on each other through vouches and Judgment, so `settle` works in rounds
// from trust 0.5 and Judgment 1, each round reading only the round before, every set in order of
// address and every sum added in that order. A round moves each value the whole way to its new one
// until the biggest move stops shrinking, then half as far as before each time it does, and ends
// when nothing moves by more than `tolerance`, or after `maxRounds`. Only + - * / on doubles, which
// every JavaScript engine works out to the same bits, so anyone who works a pass out again gets the
// same numbers.

export type Numbers = {
  /** w: what one report weighs against one vouch, in trust and in Judgment. */
  reportWeight: number
  /** How old a reports list's signing a reports proof may name, in days, when it is not the newest. */
  reportsProofDays: number
  /** How old a trust list's signing a trust proof may name, in days, when it is not the newest. */
  trustProofDays: number
  /** What trust, voice and Judgment are rounded to, 0 to 100, halves up. */
  roundTo: number
  /** A person is New while their vouches are below this. */
  newUntil: number
  /** A report as a whole number: the reports list counts in 1/reportUnit of a report. */
  reportUnit: number
  /** How much of a market's average search adds to each profile's ratings, for order only. */
  marketWeight: number
  tolerance: number
  maxRounds: number
}

/** The chance that at least one of these checks holds: 0 with none. */
export function badgeOf(confidences: number[]): number {
  return 1 - confidences.reduce((left, c) => left * (1 - c), 1)
}

/** A number from 0 to 1 as the pages and the trust list show it: 0 to 100, to the nearest `roundTo`, halves up. */
// Each first rounded to six decimals, so a half lands on its half: 0.575 times 100 is 57.4999… in
// floating point, and would otherwise round down.
export const shown = (x: number, { roundTo }: Pick<Numbers, 'roundTo'>) => {
  const percent = Math.round(x * 1e6) / 1e4
  return Math.round(percent / roundTo) * roundTo
}

/** A sum of reports as the reports list holds it: a whole number of 1/reportUnit, halves up. */
export const inUnits = (reports: number, { reportUnit }: Pick<Numbers, 'reportUnit'>) => Math.round(Math.round(reports * reportUnit * 1e6) / 1e6)

export const trustOf = (vouches: number, reports: number, { reportWeight }: Pick<Numbers, 'reportWeight'>) => (1 + vouches) / (2 + vouches + reportWeight * reports)

/** t / ((1 + v) / (2 + v)), which is (2 + v) / (2 + v + w r): 1 with no reports, whatever the vouches. */
export const keptOf = (vouches: number, reports: number, { reportWeight }: Pick<Numbers, 'reportWeight'>) => (2 + vouches) / (2 + vouches + reportWeight * reports)

/** Judgment, from the kept of each person vouched for whose numbers are known: 1 with none. */
export function judgmentOf(kept: number[], { reportWeight }: Pick<Numbers, 'reportWeight'>): number {
  const good = 1 + kept.reduce((a, k) => a + k, 0)
  const bad = reportWeight * kept.reduce((a, k) => a + (1 - k), 0)
  return good / (good + bad)
}

export const voiceOf = (badge: number, trust: number, judgment: number) => badge * trust * judgment

/**
 * Each counted report's weight, in the order given: its writer's shown voice, from 0 to 1, shared
 * equally among the counted reports that writer wrote. A writer with no shown voice gives 0.
 */
export function sharesOf(reports: Array<{ writer: string }>, voice: (writer: string) => number): number[] {
  const written = new Map<string, number>()
  for (const r of reports) written.set(r.writer, (written.get(r.writer) ?? 0) + 1)
  return reports.map((r) => voice(r.writer) / written.get(r.writer)!)
}

/** A person with a counted reports proof: their badge, what their reports add up to, and the addresses of the people who vouch for them and whom they vouch for. */
export type Person = { address: string; badge: number; reports: number; vouchedBy: string[]; vouchedFor: string[] }
export type Settled = {
  trust: number
  judgment: number
  voice: number
  /** The sum of the voices vouching for them. */
  vouches: number
  kept: number
  isNew: boolean
}

const byAddress = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Every person's numbers, settled. A vouch from or for anyone not among `people` is left out: their
 * voice is 0, and their numbers are not known.
 */
export function settle(people: Person[], numbers: Numbers): { settled: Map<string, Settled>; rounds: number } {
  const sorted = [...people].sort((a, b) => byAddress(a.address, b.address))
  const known = new Set(sorted.map((p) => p.address))
  const each = sorted.map((p) => ({
    ...p,
    vouchedBy: [...new Set(p.vouchedBy)].filter((a) => known.has(a) && a !== p.address).sort(byAddress),
    vouchedFor: [...new Set(p.vouchedFor)].filter((a) => known.has(a) && a !== p.address).sort(byAddress),
  }))
  const badge = new Map(each.map((p) => [p.address, p.badge]))

  let trust = new Map(each.map((p) => [p.address, 0.5]))
  let judgment = new Map(each.map((p) => [p.address, 1]))
  /** What every number is, worked out from one round's trust and Judgment. */
  const from = (t: Map<string, number>, j: Map<string, number>) => {
    const voice = (a: string) => voiceOf(badge.get(a)!, t.get(a)!, j.get(a)!)
    const vouches = new Map(each.map((p) => [p.address, p.vouchedBy.reduce((sum, a) => sum + voice(a), 0)]))
    const kept = new Map(each.map((p) => [p.address, keptOf(vouches.get(p.address)!, p.reports, numbers)]))
    return {
      voice,
      vouches,
      kept,
      trust: new Map(each.map((p) => [p.address, trustOf(vouches.get(p.address)!, p.reports, numbers)])),
      judgment: new Map(each.map((p) => [p.address, judgmentOf(p.vouchedFor.map((a) => kept.get(a)!), numbers)])),
    }
  }

  let step = 1
  let last = Infinity
  let rounds = 0
  while (rounds < numbers.maxRounds) {
    rounds++
    const next = from(trust, judgment)
    let moved = 0
    for (const p of each) moved = Math.max(moved, Math.abs(next.trust.get(p.address)! - trust.get(p.address)!), Math.abs(next.judgment.get(p.address)! - judgment.get(p.address)!))
    if (moved <= numbers.tolerance) {
      trust = next.trust
      judgment = next.judgment
      break
    }
    if (moved >= last) step /= 2
    last = moved
    const toward = (now: Map<string, number>, to: Map<string, number>) => new Map(each.map((p) => [p.address, now.get(p.address)! + step * (to.get(p.address)! - now.get(p.address)!)]))
    trust = toward(trust, next.trust)
    judgment = toward(judgment, next.judgment)
  }

  const end = from(trust, judgment)
  const settled = new Map<string, Settled>()
  for (const p of each) {
    const vouches = end.vouches.get(p.address)!
    settled.set(p.address, {
      trust: trust.get(p.address)!,
      judgment: judgment.get(p.address)!,
      voice: end.voice(p.address),
      vouches,
      kept: end.kept.get(p.address)!,
      isNew: vouches < numbers.newUntil,
    })
  }
  return { settled, rounds }
}

/** A counted review with a score, from 1 to 10. */
export type RankRating = { writer: string; subject: string; score: number }
/** `value` is null for a profile no weighed score is about; `count` is how many raters scored it; `order` is what search sorts it by. */
export type Rating = { value: number | null; count: number; order: number | null }

/** What search sorts a profile by: its scores' weighted sum and their weights, with `marketWeight` of the market's average added; null in a market with none. */
export const searchOrder = (sum: number, weight: number, average: number | null, { marketWeight }: Pick<Numbers, 'marketWeight'>) =>
  average === null ? null : (sum + marketWeight * average) / (weight + marketWeight)

/**
 * One market's ratings. A rater's reviews of one profile, one per listing, are one score, their
 * mean, weighed by the rater's shown voice, from 0 to 1, and each review's weight is that split
 * equally among them. A rater whose voice is 0, a rating of oneself, and one by or of a profile not
 * among `profiles`, count for nothing.
 */
export function ratingsOf(
  profiles: string[],
  ratings: RankRating[],
  voice: (writer: string) => number,
  numbers: Pick<Numbers, 'marketWeight'>,
): { ratings: Map<string, Rating>; weights: number[]; average: number | null } {
  const here = new Set(profiles)
  const byPair = new Map<string, { writer: string; subject: string; score: number; reviews: number[] }>()
  ratings.forEach((r, i) => {
    if (!here.has(r.writer) || !here.has(r.subject) || r.writer === r.subject || !(voice(r.writer) > 0)) return
    const pair = JSON.stringify([r.subject, r.writer])
    const edge = byPair.get(pair) ?? byPair.set(pair, { writer: r.writer, subject: r.subject, score: 0, reviews: [] }).get(pair)!
    edge.score += r.score
    edge.reviews.push(i)
  })
  const edges = [...byPair.entries()].sort(([a], [b]) => byAddress(a, b)).map(([, e]) => ({ ...e, score: e.score / e.reviews.length }))
  const sums = new Map<string, { sum: number; weight: number; count: number }>()
  for (const e of edges) {
    const w = voice(e.writer)
    const s = sums.get(e.subject) ?? { sum: 0, weight: 0, count: 0 }
    sums.set(e.subject, { sum: s.sum + w * e.score, weight: s.weight + w, count: s.count + 1 })
  }
  let all = { sum: 0, weight: 0 }
  for (const subject of [...sums.keys()].sort(byAddress)) {
    const s = sums.get(subject)!
    all = { sum: all.sum + s.sum, weight: all.weight + s.weight }
  }
  const average = all.weight > 0 ? all.sum / all.weight : null
  const out = new Map<string, Rating>()
  for (const p of profiles) {
    const s = sums.get(p) ?? { sum: 0, weight: 0, count: 0 }
    out.set(p, { value: s.weight > 0 ? s.sum / s.weight : null, count: s.count, order: searchOrder(s.sum, s.weight, average, numbers) })
  }
  const weights = ratings.map(() => 0)
  for (const e of edges) for (const i of e.reviews) weights[i] = voice(e.writer) / e.reviews.length
  return { ratings: out, weights, average }
}
