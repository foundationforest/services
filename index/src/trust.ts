// The trust math: pure functions on plain data, with no store, no clock and no fetch. People are
// opaque ids, profile ids.
//
// The numbers:
//
//   confidence b = 1 - prod((100 - c) / 100) over the verifier names a profile's counted keys are
//              under, c the highest confidence among that name's keys, the product taken in name
//              order: that is its definition, bit for bit. A verifier signs one check with several
//              keys, so they are one check; each other verifier is one more chance to catch someone
//              who is not one person. From 0 to 1
//   trust      t = good / (good + bad), good = 1 + c, bad = 1 + w r, w `reportWeight`: c the person's
//              connections, the voices of the people they are connected to added up, and r what
//              their reports weigh, added up, each 0 or more. From 0 to 1
//   kept       t over what it would be with no reports, (1 + c) / (2 + c): so (2 + c) / (2 + c + w r),
//              1 with no reports, whatever the connections. From 0 to 1
//   Judgment   j = good / (good + bad) over the people a person is connected to: good = 1 + the sum
//              of their kept, bad = w times the sum of (1 - kept); 1 with none. From 0 to 1
//   voice      b t j: what the person's word weighs. From 0 to 1
//   New        while their connections add up to less than `newUntil`
//   a report   weighs its writer's voice, shared equally among every report that writer wrote about
//              someone else
//   ratings    a rater's reviews of one profile are one score, their mean, weighed by the rater's
//              voice; a rating is the weighted average of its scores, each from 1 to 10, and Top
//              rated adds `marketWeight` of the market's average, as one more rater, for order only
//   shown      trust, voice and Judgment from 0 to 100 to the nearest `roundTo`, the confidence from 0 to
//              100, and a rating to one decimal
//
// Settling: voices depend on each other through connections and Judgment, so `settle` works in
// rounds from trust 1 and Judgment 1, each reading only the round before and moving every value the
// whole way to its new one. Every number a round works out rises only when what it reads rises, and
// the first round can only lower each value (trust is below 1, Judgment at most 1), so every round
// after it can only lower them too: the rounds never swing, and they settle on the highest numbers
// that hold for everyone at once (in exact arithmetic; in doubles, no value in test/'s cases ever
// rises by a bit). They end when nothing moves by more than `tolerance`, settled, or after
// `maxRounds`, not settled: near a tipping point, the rounds a case takes have no bound.
//
// What is promised, so that anyone who works the numbers out again gets these, bit for bit:
//
//   - ids and verifier names are ASCII (profile ids and host names), compared by code unit (`<`,
//     never a locale's order); every set is walked in that order and every sum added in it, and
//     every map returned is built in it;
//   - numbers are IEEE 754 doubles, and the arithmetic is + - * / alone, each rounded on its own,
//     never fused into one multiply-add, with Math's round, abs and max, which are exact
//     (test/trust.test.ts holds this file to it);
//   - a number out of its range (NaN, an infinity, a negative voice or reports, a score outside 1
//     to 10, a confidence that is no whole number from 0 to 100) and an id given twice are the
//     caller's mistakes, and throw, naming the id.

export const TRUST = {
  /** w: what one report weighs against one connection of the same voice, in trust and in Judgment. */
  reportWeight: 3,
  /** A person is New while their connections add up to less than this. */
  newUntil: 5,
  /** Trust, voice and Judgment show in steps of this size, halves up. The trust list holds trust, voice and New. */
  roundTo: 5,
  /** The reports list holds what reports weigh in whole numbers of 1/reportUnit of a report. */
  reportUnit: 100,
  /** How much of a market's average Top rated adds to each profile's ratings, as one more rater of this weight. */
  marketWeight: 1,
  /** Settling ends when nothing moves by more than this, */
  tolerance: 1e-9,
  /** or after this many rounds. */
  maxRounds: 10_000,
} as const

/** Ids in the order every set is walked: by code unit, the same on every machine. */
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Items in id order, each id once: one given twice is the caller's mistake. */
function inIdOrder<T>(what: string, items: readonly T[], idOf: (item: T) => string): T[] {
  const sorted = [...items].sort((a, b) => byId(idOf(a), idOf(b)))
  for (let i = 1; i < sorted.length; i++) if (idOf(sorted[i]!) === idOf(sorted[i - 1]!)) throw new Error(`${what} ${idOf(sorted[i]!)} is given twice`)
  return sorted
}

/** A number from `low` to `high`, both finite: anything else, NaN among them, is the caller's mistake. */
function inRange(what: string, x: number, low: number, high: number): void {
  if (!(x >= low && x <= high)) throw new RangeError(`${what} is ${x}, not a number from ${low} to ${high}`)
}

/** A finite number of 0 or more. */
function notNegative(what: string, x: number): void {
  if (!(x >= 0 && x < Infinity)) throw new RangeError(`${what} is ${x}, not a finite number of 0 or more`)
}

/** Voices, each from 0 to 1. */
function checkVoices(what: string, voices: ReadonlyMap<string, number>): void {
  for (const [id, voice] of voices) inRange(`${what}: the voice of ${id}`, voice, 0, 1)
}

/** A key a profile's verification proofs count for: its verifier's name, and this index's confidence in it, a whole number from 0 to 100, as lists/verifiers.json writes them. */
export type CountedKey = { name: string; confidence: number }

/**
 * The confidence: the chance that at least one verifier's check holds, 0 with none. A verifier's keys are
 * one check, at the highest confidence among them; each other verifier name is one more.
 */
export function confidenceOf(keys: readonly CountedKey[]): number {
  for (const k of keys) if (!Number.isInteger(k.confidence) || k.confidence < 0 || k.confidence > 100) throw new RangeError(`confidenceOf: the confidence of a key of ${k.name} is ${k.confidence}, not a whole number from 0 to 100`)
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

export const voiceOf = (confidence: number, trust: number, judgment: number) => confidence * trust * judgment

export const isNew = (connections: number) => connections < TRUST.newUntil

/** A counted report: its entry's id, the profile that wrote it and the profile it is about. */
export type Report = { id: string; writer: string; subject: string }

/**
 * What each counted report weighs: its writer's voice shared equally among the reports that writer
 * wrote about someone else, 0 from a writer with none, and 0 for a report about its own writer; and
 * what the reports on each profile weigh, added up in report id order, before `inUnits`. The voices
 * are the ones each writer's market profile shows in a fresh trust proof, to the nearest 5 over 100, never settled
 * ones.
 */
export function sharesOf(reports: readonly Report[], voices: ReadonlyMap<string, number>): { shares: Map<string, number>; on: Map<string, number> } {
  checkVoices('sharesOf', voices)
  const sorted = inIdOrder('sharesOf: the report', reports, (r) => r.id)
  const written = new Map<string, number>()
  for (const r of sorted) if (r.writer !== r.subject) written.set(r.writer, (written.get(r.writer) ?? 0) + 1)
  const shares = new Map<string, number>()
  const sums = new Map<string, number>()
  for (const r of sorted) {
    if (r.writer === r.subject) {
      shares.set(r.id, 0)
      continue
    }
    const share = (voices.get(r.writer) ?? 0) / written.get(r.writer)!
    shares.set(r.id, share)
    sums.set(r.subject, (sums.get(r.subject) ?? 0) + share)
  }
  const on = new Map([...sums.keys()].sort(byId).map((subject) => [subject, sums.get(subject)!]))
  return { shares, on }
}

/** What reports weigh as the reports list holds it: whole numbers of 1/reportUnit, halves up, first rounded to eight decimals so a half lands on its half, as `shown` does. */
export const inUnits = (reports: number) => Math.round(Math.round(reports * TRUST.reportUnit * 1e6) / 1e6)

/** A person with numbers: their confidence, from 0 to 1, and what their reports weigh, added up: their reports proof's total over `reportUnit`. */
export type Person = { id: string; confidence: number; reports: number }
/** Two people who each hold a connection about the other, in either order. */
export type Connection = readonly [string, string]
/** A person's numbers, as the last round read and worked them out. */
export type Numbers = {
  trust: number
  judgment: number
  voice: number
  /** The voices of the people they are connected to, added up. */
  connections: number
  kept: number
  isNew: boolean
}

/**
 * Every person's numbers, settled; whether they settled, the last move within `tolerance`; and how
 * many rounds it took. A person with no counted reports proof is not among `people`: the caller
 * leaves them out, so their connections give nobody anything and they are left out of others'
 * Judgment. Each connection holds both ways, so each is given once; one given twice counts once, and
 * one with anyone not among `people`, or with oneself, is left out. What it gives is the last
 * round's trust and Judgment, and what that round worked out from them.
 */
export function settle(people: readonly Person[], connections: readonly Connection[], maxRounds: number = TRUST.maxRounds): { numbers: Map<string, Numbers>; settled: boolean; rounds: number } {
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new RangeError(`settle: maxRounds is ${maxRounds}, not a whole number of 1 or more`)
  const each = inIdOrder('settle: the person', people, (p) => p.id)
  for (const p of each) {
    inRange(`settle: the confidence of ${p.id}`, p.confidence, 0, 1)
    notNegative(`settle: the reports of ${p.id}`, p.reports)
  }
  // Each person by their place in id order, 0 to n - 1, and the people they are connected to by
  // theirs, in that order.
  const n = each.length
  const at = new Map(each.map((p, i) => [p.id, i]))
  const linked = each.map(() => new Set<number>())
  for (const [a, b] of connections) {
    const i = at.get(a)
    const k = at.get(b)
    if (i === undefined || k === undefined || i === k) continue
    linked[i]!.add(k)
    linked[k]!.add(i)
  }
  const near = linked.map((set) => [...set].sort((x, y) => x - y))

  let trust: number[] = new Array<number>(n).fill(1)
  let judgment: number[] = new Array<number>(n).fill(1)
  let nextTrust: number[] = new Array<number>(n)
  let nextJudgment: number[] = new Array<number>(n)
  const voice: number[] = new Array<number>(n)
  const sums: number[] = new Array<number>(n)
  const kept: number[] = new Array<number>(n)
  let rounds = 0
  let settled = false
  for (;;) {
    rounds++
    for (let i = 0; i < n; i++) voice[i] = voiceOf(each[i]!.confidence, trust[i]!, judgment[i]!)
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (const k of near[i]!) sum += voice[k]!
      sums[i] = sum
      kept[i] = keptOf(sum, each[i]!.reports)
    }
    let moved = 0
    for (let i = 0; i < n; i++) {
      nextTrust[i] = trustOf(sums[i]!, each[i]!.reports)
      nextJudgment[i] = judgmentOf(near[i]!.map((k) => kept[k]!))
      moved = Math.max(moved, Math.abs(nextTrust[i]! - trust[i]!), Math.abs(nextJudgment[i]! - judgment[i]!))
    }
    if (moved <= TRUST.tolerance) {
      settled = true
      break
    }
    if (rounds >= maxRounds) break
    ;[trust, nextTrust] = [nextTrust, trust]
    ;[judgment, nextJudgment] = [nextJudgment, judgment]
  }

  const numbers = new Map<string, Numbers>()
  for (let i = 0; i < n; i++) numbers.set(each[i]!.id, { trust: trust[i]!, judgment: judgment[i]!, voice: voice[i]!, connections: sums[i]!, kept: kept[i]!, isNew: isNew(sums[i]!) })
  return { numbers, settled, rounds }
}

// Each shown number is first rounded to six decimals, so a half lands on its half: 0.575 times 100
// is 57.4999… in floating point, and would otherwise round down. Adding 0 turns -0 into 0.

/** Trust, voice or Judgment as shown: 0 to 100, to the nearest `roundTo`, halves up. */
export const shown = (x: number) => Math.round(Math.round(x * 1e6) / 1e4 / TRUST.roundTo) * TRUST.roundTo + 0

/** Confidence as shown: a whole number from 0 to 100, halves up. */
export const confidenceShown = (confidence: number) => Math.round(Math.round(confidence * 1e6) / 1e4) + 0

/** A rating as shown: to one decimal, halves up. */
export const ratingShown = (rating: number) => Math.round(Math.round(rating * 1e6) / 1e5) / 10 + 0

/** A counted review with a score from 1 to 10: its entry's id, its writer and the profile it is about. */
export type Review = { id: string; writer: string; subject: string; score: number }
/** A profile's rating: the weighted average of its scores, null with none; how many raters scored it; and the number Top rated sorts it by, null in a market with no score. */
export type Rating = { value: number | null; count: number; order: number | null }

/**
 * The number Top rated sorts a profile by: its scores' weighted sum and their weights, with
 * `marketWeight` of the market's average added as one more rater; null in a market with no score.
 * To nine decimals: two that are equal but for what floating point leaves, as a profile rated at the
 * average and one unrated, then tie, and sort newest first.
 */
export const searchOrder = (sum: number, weight: number, average: number | null) =>
  average === null ? null : Math.round(((sum + TRUST.marketWeight * average) / (weight + TRUST.marketWeight)) * 1e9) / 1e9

/**
 * One market's ratings, for each of `profiles`, its counted profiles, and each review's weight. A
 * rater's reviews of one profile, if given several, are one score, their mean, added in review id
 * order, weighed by the rater's voice, and each review's weight is that shared equally among them.
 * The voices are the ones each writer's market profile shows in a fresh trust proof, to the nearest 5 over 100, never
 * settled ones. A rater whose voice is 0, a rating of oneself, and one by or of a profile not among
 * `profiles`, count for nothing: weight 0. A profile no one rated sorts at the market's average.
 */
export function ratingsOf(profiles: readonly string[], reviews: readonly Review[], voices: ReadonlyMap<string, number>): { ratings: Map<string, Rating>; weights: Map<string, number> } {
  checkVoices('ratingsOf', voices)
  const market = inIdOrder('ratingsOf: the profile', profiles, (p) => p)
  const sorted = inIdOrder('ratingsOf: the review', reviews, (r) => r.id)
  for (const r of sorted) inRange(`ratingsOf: the score of ${r.id}`, r.score, 1, 10)
  const here = new Set(market)
  const voice = (writer: string) => voices.get(writer) ?? 0

  /** Each rater's reviews of each profile, by profile, then by rater. */
  const of = new Map<string, Map<string, { score: number; reviews: string[] }>>()
  const weights = new Map<string, number>()
  for (const r of sorted) {
    weights.set(r.id, 0)
    if (!here.has(r.writer) || !here.has(r.subject) || r.writer === r.subject || !(voice(r.writer) > 0)) continue
    const raters = of.get(r.subject) ?? of.set(r.subject, new Map()).get(r.subject)!
    const rater = raters.get(r.writer) ?? raters.set(r.writer, { score: 0, reviews: [] }).get(r.writer)!
    rater.score += r.score
    rater.reviews.push(r.id)
  }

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
  for (const p of market) {
    const s = sums.get(p) ?? { sum: 0, weight: 0, count: 0 }
    ratings.set(p, { value: s.weight > 0 ? s.sum / s.weight : null, count: s.count, order: searchOrder(s.sum, s.weight, average) })
  }
  return { ratings, weights }
}
