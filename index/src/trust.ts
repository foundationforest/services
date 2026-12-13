// The trust math: pure functions on plain data, with no store, no clock and no fetch. People are
// opaque ids, profile ids; every number but the shown ones is from 0 to 1.
//
// Four numbers about a person, New, what a report weighs, and a profile's ratings:
//
//   badge      b = 1 - prod(1 - c) over the verifiers whose keys a profile's proofs count for, c the
//              highest confidence among that verifier's keys: a verifier signs one check with several
//              keys, so they are one check, and each other verifier is one more chance to catch
//              someone who is not one person
//   trust      t = good / (good + bad), good = 1 + c, bad = 1 + w r, w `reportWeight`: c the person's
//              connections, the voices of the people they are connected to added up, and r what
//              their reports weigh, added up
//   kept       t over what it would be with no reports, (1 + c) / (2 + c): so (2 + c) / (2 + c + w r),
//              1 with no reports, whatever the connections
//   Judgment   j = good / (good + bad) over the people a person is connected to: good = 1 + the sum
//              of their kept, bad = w times the sum of (1 - kept); 1 with none
//   voice      b t j: what the person's word weighs
//   New        while their connections add up to less than `newUntil`
//   a report   weighs its writer's voice, shared equally among every report that writer wrote
//   ratings    a rater's reviews of one profile are one score, their mean, weighed by the rater's
//              voice; a rating is the weighted average of its scores, and Top rated adds
//              `marketWeight` of the market's average, as one more rater, for order only
//
// Settling: voices depend on each other through connections and Judgment, so `settle` works in
// rounds from trust 0.5 and Judgment 1, each round reading only the one before. A round moves each
// value the whole way to its new one until the biggest move stops shrinking, then half as far as
// before each time it does, and ends when nothing moves by more than `tolerance`, or after
// `maxRounds`.
//
// The same numbers on every machine: every set is walked in id order (`<`, by UTF-16 code units,
// never a locale's order) and every sum added in that order. The arithmetic is + - * / alone, which
// every JavaScript engine works out to the same bits, and Math's round, abs and max, which are exact
// (test/trust.test.ts holds this file to it). So anyone who works the numbers out again gets these.

export const TRUST = {
  /** w: what one report weighs against one connection of the same voice, in trust and in Judgment. */
  reportWeight: 3,
  /** A person is New while their connections add up to less than this. */
  newUntil: 5,
  /** Trust, voice and Judgment are shown, and the trust list holds them, from 0 to 100 to the nearest this, halves up. */
  roundTo: 5,
  /** The reports list holds what reports weigh in whole numbers of 1/reportUnit of a report. */
  reportUnit: 100,
  /** How much of a market's average Top rated adds to each profile's ratings, as one more rater of this weight. */
  marketWeight: 1,
  /** Settling ends when nothing moves by more than this, */
  tolerance: 1e-9,
  /** or after this many rounds. */
  maxRounds: 1000,
} as const

/** Ids in the order every set is walked: by UTF-16 code units, the same on every machine. */
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** A key a profile's verification proofs count for: its verifier's name, and this index's confidence in it, a whole number from 0 to 100, as lists/verifiers.json writes them. */
export type CountedKey = { name: string; confidence: number }

/**
 * The badge: the chance that at least one verifier's check holds, 0 with none. A verifier's keys are
 * one check, at the highest confidence among them; each other verifier name is one more.
 */
export function badgeOf(keys: readonly CountedKey[]): number {
  const highest = new Map<string, number>()
  for (const k of keys) highest.set(k.name, Math.max(highest.get(k.name) ?? 0, k.confidence))
  const missed = [...highest.keys()].sort(byId).reduce((left, name) => left * ((100 - highest.get(name)!) / 100), 1)
  return 1 - missed
}

export const trustOf = (connections: number, reports: number) => (1 + connections) / (2 + connections + TRUST.reportWeight * reports)

/** Trust over what it would be with no reports, which is (2 + c) / (2 + c + w r): 1 with no reports, whatever the connections. */
export const keptOf = (connections: number, reports: number) => (2 + connections) / (2 + connections + TRUST.reportWeight * reports)

/** Judgment, from the kept of each person they are connected to, added in the order given: 1 with none. */
export function judgmentOf(kept: readonly number[]): number {
  const good = 1 + kept.reduce((sum, k) => sum + k, 0)
  const bad = TRUST.reportWeight * kept.reduce((sum, k) => sum + (1 - k), 0)
  return good / (good + bad)
}

export const voiceOf = (badge: number, trust: number, judgment: number) => badge * trust * judgment

export const isNew = (connections: number) => connections < TRUST.newUntil

/** A counted report: its entry's id, the profile that wrote it and the profile it is about. */
export type Report = { id: string; writer: string; subject: string }

/**
 * What each counted report weighs: its writer's voice shared equally among the counted reports that
 * writer wrote, 0 from a writer with none; and what the reports on each profile weigh, added up in
 * report id order, before `inUnits`. The voices are the ones each writer's market profile last
 * showed, to the nearest 5 over 100, never settled ones.
 */
export function sharesOf(reports: readonly Report[], voices: ReadonlyMap<string, number>): { shares: Map<string, number>; on: Map<string, number> } {
  const sorted = [...reports].sort((a, b) => byId(a.id, b.id))
  const written = new Map<string, number>()
  for (const r of sorted) written.set(r.writer, (written.get(r.writer) ?? 0) + 1)
  const shares = new Map<string, number>()
  const on = new Map<string, number>()
  for (const r of sorted) {
    const share = (voices.get(r.writer) ?? 0) / written.get(r.writer)!
    shares.set(r.id, share)
    on.set(r.subject, (on.get(r.subject) ?? 0) + share)
  }
  return { shares, on }
}

/** What reports weigh as the reports list holds it: whole numbers of 1/reportUnit, halves up, first rounded to six decimals as `shown` is. */
export const inUnits = (reports: number) => Math.round(Math.round(reports * TRUST.reportUnit * 1e6) / 1e6)

/** A person with numbers: their badge, and what their reports weigh, added up: their reports proof's total over `reportUnit`. */
export type Person = { id: string; badge: number; reports: number }
/** Two people who each hold a connection about the other, in either order. */
export type Connection = readonly [string, string]
export type Settled = {
  trust: number
  judgment: number
  voice: number
  /** The voices of the people they are connected to, added up. */
  connections: number
  kept: number
  isNew: boolean
}

/**
 * Every person's numbers, settled. A person with no counted reports proof is not among `people`: the
 * caller leaves them out, so their connections give nobody anything and they are left out of
 * others' Judgment. Each connection holds both ways, so each is given once; one given twice counts
 * once, and one with anyone not among `people`, or with oneself, is left out.
 */
export function settle(people: readonly Person[], connections: readonly Connection[]): { settled: Map<string, Settled>; rounds: number } {
  const each = [...people].sort((a, b) => byId(a.id, b.id))
  const linked = new Map(each.map((p) => [p.id, new Set<string>()]))
  for (const [a, b] of connections) {
    if (a === b || !linked.has(a) || !linked.has(b)) continue
    linked.get(a)!.add(b)
    linked.get(b)!.add(a)
  }
  const connected = new Map(each.map((p) => [p.id, [...linked.get(p.id)!].sort(byId)]))
  const badge = new Map(each.map((p) => [p.id, p.badge]))

  let trust = new Map(each.map((p) => [p.id, 0.5]))
  let judgment = new Map(each.map((p) => [p.id, 1]))
  /** Every number, worked out from one round's trust and Judgment. */
  const from = (t: ReadonlyMap<string, number>, j: ReadonlyMap<string, number>) => {
    const voice = new Map(each.map((p) => [p.id, voiceOf(badge.get(p.id)!, t.get(p.id)!, j.get(p.id)!)]))
    const sums = new Map(each.map((p) => [p.id, connected.get(p.id)!.reduce((sum, other) => sum + voice.get(other)!, 0)]))
    const kept = new Map(each.map((p) => [p.id, keptOf(sums.get(p.id)!, p.reports)]))
    return {
      voice,
      connections: sums,
      kept,
      trust: new Map(each.map((p) => [p.id, trustOf(sums.get(p.id)!, p.reports)])),
      judgment: new Map(each.map((p) => [p.id, judgmentOf(connected.get(p.id)!.map((other) => kept.get(other)!))])),
    }
  }

  let step = 1
  let last = Infinity
  let rounds = 0
  while (rounds < TRUST.maxRounds) {
    rounds++
    const next = from(trust, judgment)
    let moved = 0
    for (const p of each) moved = Math.max(moved, Math.abs(next.trust.get(p.id)! - trust.get(p.id)!), Math.abs(next.judgment.get(p.id)! - judgment.get(p.id)!))
    if (moved <= TRUST.tolerance) {
      trust = next.trust
      judgment = next.judgment
      break
    }
    if (moved >= last) step /= 2
    last = moved
    const toward = (now: ReadonlyMap<string, number>, to: ReadonlyMap<string, number>) => new Map(each.map((p) => [p.id, now.get(p.id)! + step * (to.get(p.id)! - now.get(p.id)!)]))
    trust = toward(trust, next.trust)
    judgment = toward(judgment, next.judgment)
  }

  const end = from(trust, judgment)
  const settled = new Map<string, Settled>()
  for (const p of each) {
    const sum = end.connections.get(p.id)!
    settled.set(p.id, { trust: trust.get(p.id)!, judgment: judgment.get(p.id)!, voice: end.voice.get(p.id)!, connections: sum, kept: end.kept.get(p.id)!, isNew: isNew(sum) })
  }
  return { settled, rounds }
}

/** Trust, voice or Judgment as shown, and as the trust list holds it: 0 to 100, to the nearest `roundTo`, halves up. */
// Each first rounded to six decimals, so a half lands on its half: 0.575 times 100 is 57.4999… in
// floating point, and would otherwise round down. The same for the badge and a rating.
export const shown = (x: number) => Math.round(Math.round(x * 1e6) / 1e4 / TRUST.roundTo) * TRUST.roundTo

/** A badge as shown: a whole number from 0 to 100, halves up. */
export const badgeShown = (badge: number) => Math.round(Math.round(badge * 1e6) / 1e4)

/** A rating as shown: to one decimal, halves up. */
export const ratingShown = (rating: number) => Math.round(Math.round(rating * 1e6) / 1e5) / 10

/** A counted review with a score from 1 to 10: its entry's id, its writer and the profile it is about. */
export type Review = { id: string; writer: string; subject: string; score: number }
/** A profile's rating: the weighted average of its scores, null with none; how many raters scored it; and the number Top rated sorts it by, null in a market with no score. */
export type Rating = { value: number | null; count: number; order: number | null }

/** The number Top rated sorts a profile by: its scores' weighted sum and their weights, with `marketWeight` of the market's average added as one more rater; null in a market with no score. */
export const searchOrder = (sum: number, weight: number, average: number | null) =>
  average === null ? null : (sum + TRUST.marketWeight * average) / (weight + TRUST.marketWeight)

/**
 * One market's ratings, for each of `profiles`, its counted profiles, and each review's weight. A
 * rater's reviews of one profile, one per listing, are one score, their mean, added in review id
 * order, weighed by the rater's voice, and each review's weight is that shared equally among them.
 * The voices are the ones each writer's market profile last showed, to the nearest 5 over 100, never
 * settled ones. A rater whose voice is 0, a rating of oneself, and one by or of a profile not among
 * `profiles`, count for nothing: weight 0. A profile no one rated sorts at the market's average.
 */
export function ratingsOf(profiles: readonly string[], reviews: readonly Review[], voices: ReadonlyMap<string, number>): { ratings: Map<string, Rating>; weights: Map<string, number> } {
  const here = new Set(profiles)
  const voice = (writer: string) => voices.get(writer) ?? 0
  /** Each rater's reviews of each profile, by profile, then by rater. */
  const of = new Map<string, Map<string, { score: number; reviews: string[] }>>()
  for (const r of [...reviews].sort((a, b) => byId(a.id, b.id))) {
    if (!here.has(r.writer) || !here.has(r.subject) || r.writer === r.subject || !(voice(r.writer) > 0)) continue
    const raters = of.get(r.subject) ?? of.set(r.subject, new Map()).get(r.subject)!
    const rater = raters.get(r.writer) ?? raters.set(r.writer, { score: 0, reviews: [] }).get(r.writer)!
    rater.score += r.score
    rater.reviews.push(r.id)
  }

  const weights = new Map(reviews.map((r) => [r.id, 0]))
  const sums = new Map<string, { sum: number; weight: number; count: number }>()
  let all = { sum: 0, weight: 0 }
  for (const subject of [...of.keys()].sort(byId)) {
    const raters = of.get(subject)!
    const s = { sum: 0, weight: 0, count: 0 }
    for (const writer of [...raters.keys()].sort(byId)) {
      const { score, reviews: ids } = raters.get(writer)!
      const w = voice(writer)
      s.sum += w * (score / ids.length)
      s.weight += w
      s.count++
      for (const id of ids) weights.set(id, w / ids.length)
    }
    sums.set(subject, s)
    all = { sum: all.sum + s.sum, weight: all.weight + s.weight }
  }

  const average = all.weight > 0 ? all.sum / all.weight : null
  const ratings = new Map<string, Rating>()
  for (const p of profiles) {
    const s = sums.get(p) ?? { sum: 0, weight: 0, count: 0 }
    ratings.set(p, { value: s.weight > 0 ? s.sum / s.weight : null, count: s.count, order: searchOrder(s.sum, s.weight, average) })
  }
  return { ratings, weights }
}
