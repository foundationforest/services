// The trust math (src/trust.ts), on fixtures: each number on its own; both tables of the old How
// trust works (git show 5894055:index/README.md) worked out again, line by line, with the two cells
// that text got wrong pinned beside what the code gives; the same bits whatever order the input
// comes in; and only exact arithmetic.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'

import {
  confidenceOf,
  confidenceShown,
  type Connection,
  inUnits,
  isNew,
  judgmentOf,
  keptOf,
  type Person,
  ratingShown,
  ratingsOf,
  type Review,
  searchOrder,
  settle,
  sharesOf,
  shown,
  TRUST,
  trustOf,
  voiceOf,
} from '../src/trust.ts'

const near = (a: number, b: number, within = 1e-9) => Math.abs(a - b) <= within
/** A value to one decimal, 0 to 100, as the old tables write it. */
const tenthOf = (x: number) => Math.round(x * 1000) / 10
/** Ids from 0, padded so their order is their number's. */
const names = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(4, '0')}`)

// The foundation's verifier signs a face check with its face key, an ID check with its face and ID
// keys, and a strong check with all three, all under one name.
const NAME = 'verifier.forest.foundation'
const FACE = { name: NAME, confidence: 75 }
const ID = { name: NAME, confidence: 95 }
const STRONG = { name: NAME, confidence: 99 }

test('confidence: one verifier\'s keys are one check, so a face check gives 75, an ID check 95 and a strong check 99; two verifiers join as 1 - (1 - c)(1 - c)', () => {
  assert.equal(confidenceOf([]), 0)
  assert.equal(confidenceOf([FACE]), 0.75)
  assert.equal(confidenceOf([FACE, ID]), 0.95)
  assert.equal(confidenceOf([FACE, ID, STRONG]), 0.99)
  assert.equal(confidenceOf([STRONG, ID, FACE]), 0.99, 'in any order')
  assert.equal(confidenceOf([FACE, FACE]), 0.75, 'a key given twice counts once')
  assert.deepEqual([confidenceOf([FACE]), confidenceOf([FACE, ID]), confidenceOf([FACE, ID, STRONG])].map(confidenceShown), [75, 95, 99])
  assert.ok(near(confidenceOf([FACE, { name: 'another.example', confidence: 95 }]), 0.9875))
})

test('confidence: names walked in id order, where the order shows in the bits', () => {
  // 5, 25 and 60 give a different confidence in some orders; 70, 80 and 90 differ only in the product,
  // and 1 - x rounds them back together.
  const three = [
    { name: 'a.example', confidence: 5 },
    { name: 'b.example', confidence: 25 },
    { name: 'c.example', confidence: 60 },
  ]
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
  const byHand = (order: number[]) => 1 - order.reduce((left, i) => left * ((100 - three[i]!.confidence) / 100), 1)
  assert.ok(new Set(orders.map(byHand)).size > 1, 'the order shows')
  for (const order of orders) assert.equal(confidenceOf(order.map((i) => three[i]!)), byHand([0, 1, 2]))
})

test('confidence: a confidence that is no whole number from 0 to 100 throws', () => {
  for (const confidence of [NaN, Infinity, -1, 101, 75.5, 0.75]) assert.throws(() => confidenceOf([{ name: NAME, confidence }]), RangeError, String(confidence))
  assert.equal(confidenceOf([{ name: NAME, confidence: 0 }]), 0)
  assert.equal(confidenceOf([{ name: NAME, confidence: 100 }]), 1)
})

test('trust: 50 with no connection and no report; connections 0.5 give 60; connections 2.5 give 77.8, shown 80, still New', () => {
  assert.equal(trustOf(0, 0), 0.5)
  assert.equal(shown(trustOf(0, 0)), 50)
  assert.equal(tenthOf(trustOf(0.5, 0)), 60)
  const t = trustOf(2.5, 0)
  assert.equal(tenthOf(t), 77.8)
  assert.equal(shown(t), 80)
  assert.ok(isNew(2.5))
})

test('trust: reports 1 and no connection give 20; connections 2.5 and reports 1.5 give 38.9, shown 40', () => {
  assert.equal(tenthOf(trustOf(0, 1)), 20)
  const t = trustOf(2.5, 1.5)
  assert.equal(tenthOf(t), 38.9)
  assert.equal(shown(t), 40)
})

test('kept: connections 3 and reports 2.16 give trust 34.8 and kept 0.4355; whoever is connected only to them has Judgment 45.9', () => {
  const t = trustOf(3, 2.16)
  assert.equal(tenthOf(t), 34.8)
  const kept = keptOf(3, 2.16)
  assert.equal(Math.round(kept * 1e4) / 1e4, 0.4355)
  assert.ok(near(kept, t / ((1 + 3) / (2 + 3))), 'their trust over what it would be with no reports')
  assert.equal(keptOf(7, 0), 1, 'no reports: all of it, whatever the connections')
  assert.equal(tenthOf(judgmentOf([kept])), 45.9)
})

test('Judgment: 100 with no connection; for 4 never reported, 100; for 1 who kept half, 50; for 5, one who kept 0, 62.5', () => {
  assert.equal(judgmentOf([]), 1)
  assert.equal(judgmentOf([1, 1, 1, 1]), 1)
  assert.equal(judgmentOf([0.5]), 0.5)
  assert.equal(judgmentOf([1, 1, 1, 1, 0]), 0.625)
})

test('voice: confidence 0.99, trust 0.5, Judgment 1 give 0.495, shown 50', () => {
  const v = voiceOf(0.99, 0.5, 1)
  assert.ok(near(v, 0.495))
  assert.equal(shown(v), 50)
})

test('New: while connections add up to less than 5', () => {
  assert.equal(TRUST.newUntil, 5)
  assert.ok(isNew(0))
  assert.ok(isNew(4.999))
  assert.ok(!isNew(5))
})

test('shown: to the nearest 5, halves up, even where floating point lands a hair below the half', () => {
  assert.ok(0.575 * 100 < 57.5, 'the trap: 57.4999…')
  assert.equal(Math.round((0.575 * 100) / 5) * 5, 55, 'rounded without six decimals first')
  assert.equal(shown(0.575), 60)
  assert.equal(shown(0.574999), 55)
  assert.equal(shown(0.375), 40)
  assert.equal(shown(0.0249), 0)
  assert.equal(shown(1), 100)
  for (const x of [-0, -0.001]) assert.ok(Object.is(shown(x), 0) && Object.is(confidenceShown(x), 0) && Object.is(ratingShown(x), 0), `${x} shows 0, never -0`)
})

test('a confidence shown as a whole number and a rating to one decimal, past the same trap', () => {
  assert.equal(Math.round(0.575 * 100), 57, 'rounded without six decimals first')
  assert.equal(confidenceShown(0.575), 58)
  const rating = (1.1 + 4.6) / 2
  assert.equal(rating, 2.8499999999999996)
  assert.equal(Math.round(rating * 10) / 10, 2.8, 'rounded without six decimals first')
  assert.equal(ratingShown(rating), 2.9)
  assert.equal(ratingShown(7), 7)
  assert.equal(ratingShown(9.25), 9.3)
})

test("a report weighs its writer's voice, shared among their reports: from voice 40, one weighs 0.40, each of four 0.10, each of 1,000 0.0004, and a profile with only that one lists 0", () => {
  const voices = new Map([
    ['one', 0.4],
    ['four', 0.4],
    ['many', 0.4],
  ])
  const many = names(1000, 'm')
  const reports = [
    { id: 'a', writer: 'one', subject: 'one-of-one' },
    ...names(4, 'b').map((id) => ({ id, writer: 'four', subject: 'one-of-four' })),
    ...many.map((id) => ({ id, writer: 'many', subject: `on-${id}` })),
    { id: 'z', writer: 'stranger', subject: 'one-of-one' },
  ]
  const { shares, on } = sharesOf(reports, voices)
  assert.ok(near(shares.get('a')!, 0.4))
  for (const id of names(4, 'b')) assert.ok(near(shares.get(id)!, 0.1))
  for (const id of many) assert.ok(near(shares.get(id)!, 0.0004))
  assert.equal(shares.get('z'), 0, 'a writer with no voice')
  assert.ok(near(on.get('one-of-one')!, 0.4))
  assert.ok(near(on.get('one-of-four')!, 0.4))
  assert.equal(inUnits(on.get('one-of-one')!), 40)
  assert.equal(inUnits(on.get('one-of-four')!), 40)
  assert.equal(inUnits(shares.get('b0000')!), 10)
  assert.equal(inUnits(on.get(`on-${many[0]}`)!), 0)
  assert.equal(inUnits(0.005), 1, 'halves up')
})

test('the examples at voice 0.5, line by line, with the one cell the old text wrote unrounded', () => {
  // | No connection, no report | 1 / 2 = 50 |
  assert.equal(trustOf(0, 0), 1 / 2)
  assert.equal(shown(trustOf(0, 0)), 50)
  // | Two connections: connections 1 | 2 / 3, shown 65 |
  assert.equal(trustOf(1, 0), 2 / 3)
  assert.equal(shown(trustOf(1, 0)), 65)
  // | Ten connections: connections 5 | 6 / 7, shown 85, and no longer New |
  assert.equal(trustOf(5, 0), 6 / 7)
  assert.equal(shown(trustOf(5, 0)), 85)
  assert.ok(!isNew(5))
  // | One report: reports 0.5 | 1 / (2 + 1.5), shown 30 |
  assert.equal(trustOf(0, 0.5), 1 / (2 + 1.5))
  assert.equal(shown(trustOf(0, 0.5)), 30)
  // | Four connections and one report: connections 2, reports 0.5 | 3 / 5.5, shown 55; kept 4 / 5.5
  // = 0.73, so someone connected to them alone has Judgment 1.73 / (1.73 + 3 × 0.27), 68 |
  assert.equal(trustOf(2, 0.5), 3 / 5.5)
  assert.equal(shown(trustOf(2, 0.5)), 55)
  const kept = keptOf(2, 0.5)
  assert.equal(kept, 4 / 5.5)
  assert.equal(Math.round(kept * 100) / 100, 0.73)
  const judgment = judgmentOf([kept])
  assert.equal(tenthOf(judgment), 67.9)
  assert.equal(Math.round(judgment * 100), 68, 'as the old text wrote it: to a whole number')
  assert.equal(shown(judgment), 70, 'as shown, and as every other number in that table is: to the nearest 5')
})

// The old table "What this code works out", word for word: every person with a face check,
// everyone a newcomer but as each line says.
const WORKED_OUT = [
  '| A newcomer: no connection, no report | 0 | 0 | 50.0 | 50 | yes | 100 | 40 |',
  '| Connected to one newcomer | 0.443 | 0 | 59.1 | 60 | yes | 100 | 45 |',
  '| Connected to five newcomers | 2.294 | 0 | 76.7 | 75 | yes | 100 | 60 |',
  '| Ten friends all connected to each other | 5.895 | 0 | 87.3 | 85 | no | 100 | 65 |',
  '| Reported once by a newcomer, no connection | 0 | 0.4 | 31.3 | 30 | yes | 100 | 25 |',
  '| Connected to five newcomers, reported once by a newcomer | 1.523 | 0.4 | 53.4 | 55 | yes | 100 | 40 |',
  '| One of 100 people reported by one newcomer who reports them all | 0 | 0.004 | 49.7 | 50 | yes | 100 | 35 |',
  '| Connected to three family members, then reported by two buyers | 0.644 | 0.8 | 32.6 | 35 | yes | 100 | 25 |',
  '| One of those family members | 0.244 | 0 | 55.4 | 55 | yes | 50 | 20 |',
]

/** One person with a face check, with `reports` against them. */
const one = (id: string, reports = 0): Person => ({ id, confidence: confidenceOf([FACE]), reports })
const toAll = (id: string, others: string[]): Connection[] => others.map((other) => [id, other])
const allPairs = (ids: string[]): Connection[] => ids.flatMap((a, i) => ids.slice(i + 1).map((b): Connection => [a, b]))

// A newcomer's report weighs the voice its market profile shows, 40, over 100: 0.4, where its
// settled voice is 0.375.
const NEWCOMER = settle([one('n')], []).numbers.get('n')!
const REPORT = shown(NEWCOMER.voice) / 100

/** Each line's who, everyone in it, their connections, and whose numbers the line shows. */
const SCENARIOS = (() => {
  const ten = names(10, 'f')
  const five = names(5, 'v')
  const family = names(3, 'family')
  const withFamily = { people: [one('a', 2 * REPORT), ...family.map((f) => one(f))], connections: toAll('a', family) }
  return new Map<string, { people: Person[]; connections: Connection[]; of: string }>([
    ['A newcomer: no connection, no report', { people: [one('a')], connections: [], of: 'a' }],
    ['Connected to one newcomer', { people: [one('a'), one('b')], connections: [['a', 'b']], of: 'a' }],
    ['Connected to five newcomers', { people: [one('a'), ...five.map((v) => one(v))], connections: toAll('a', five), of: 'a' }],
    ['Ten friends all connected to each other', { people: ten.map((f) => one(f)), connections: allPairs(ten), of: ten[0]! }],
    ['Reported once by a newcomer, no connection', { people: [one('a', REPORT)], connections: [], of: 'a' }],
    ['Connected to five newcomers, reported once by a newcomer', { people: [one('a', REPORT), ...five.map((v) => one(v))], connections: toAll('a', five), of: 'a' }],
    ['One of 100 people reported by one newcomer who reports them all', { people: [one('a', REPORT / 100)], connections: [], of: 'a' }],
    ['Connected to three family members, then reported by two buyers', { ...withFamily, of: 'a' }],
    ['One of those family members', { ...withFamily, of: family[0]! }],
  ])
})()

/** A scenario's line as the old table writes it: who, connections, reports, trust to one decimal, trust as shown, New, Judgment and voice as shown. */
function lineOf(who: string): string {
  const s = SCENARIOS.get(who)!
  const { numbers, settled, rounds } = settle(s.people, s.connections)
  assert.ok(settled, `${who}: settled in ${rounds} rounds`)
  const n = numbers.get(s.of)!
  const reports = s.people.find((p) => p.id === s.of)!.reports
  /** A sum to at most three decimals, as written: 0.443, 0.004, 0. */
  const sum = (x: number) => String(Math.round(x * 1000) / 1000)
  return `| ${who} | ${sum(n.connections)} | ${sum(reports)} | ${tenthOf(n.trust).toFixed(1)} | ${shown(n.trust)} | ${n.isNew ? 'yes' : 'no'} | ${shown(n.judgment)} | ${shown(n.voice)} |`
}

test('"What this code works out", line by line, in its order', () => {
  assert.equal(NEWCOMER.voice, 0.375)
  assert.equal(REPORT, 0.4)
  const whos = WORKED_OUT.map((line) => line.split('|')[1]!.trim())
  assert.deepEqual([...SCENARIOS.keys()], whos)
  const lines = whos.map(lineOf)
  assert.deepEqual(lines, WORKED_OUT, `the table, as this code gives it:\n${lines.join('\n')}`)
})

test('the line "One of 100 people reported by one newcomer who reports them all" is settle on reports 0.004, which the reports list holds as 0: the index gives that person the newcomer\'s line, voice 40 where the old text says 35', () => {
  assert.equal(inUnits(REPORT / 100), 0)
  const listed = inUnits(REPORT / 100) / TRUST.reportUnit
  const n = settle([one('a', listed)], []).numbers.get('a')!
  assert.deepEqual([tenthOf(n.trust), shown(n.trust), shown(n.judgment), shown(n.voice)], [50, 50, 100, 40])
})

test('settle: a connection moves both trusts, and a report on one lowers the other\'s Judgment, until it settles', () => {
  const pair = settle([one('a'), one('b')], [['a', 'b']]).numbers
  for (const x of ['a', 'b']) {
    assert.equal(tenthOf(pair.get(x)!.trust), 59.1)
    assert.equal(shown(pair.get(x)!.trust), 60)
    assert.equal(pair.get(x)!.judgment, 1)
  }

  // b is reported, 0.4 by weight: b's trust falls, and with it a's Judgment, so a's voice, so b's
  // connections; b's voice falls too, so a's connections. Settled, b at 36.4 and a's Judgment at 61.4.
  const { numbers } = settle([one('a'), one('b', 0.4)], [['b', 'a']])
  const a = numbers.get('a')!
  const b = numbers.get('b')!
  assert.ok(near(b.connections, a.voice, 1e-8), "b's connections are a's voice")
  assert.ok(near(a.connections, b.voice, 1e-8), "and a's are b's")
  assert.ok(near(a.voice, 0.75 * a.trust * a.judgment, 1e-8))
  assert.ok(near(b.trust, trustOf(b.connections, 0.4), 1e-8))
  assert.ok(near(a.judgment, judgmentOf([keptOf(b.connections, 0.4)]), 1e-8))
  assert.equal(b.judgment, 1, 'no one b is connected to is reported')
  assert.equal(tenthOf(b.trust), 36.4)
  assert.equal(shown(b.trust), 35)
  assert.equal(tenthOf(a.judgment), 61.4)
  assert.equal(shown(a.judgment), 60)
})

test('settle: a connection with anyone without numbers, or with oneself, is left out, and one given twice counts once', () => {
  const alone = { trust: 0.5, judgment: 1, voice: 0.375, connections: 0, kept: 1, isNew: true }
  assert.deepEqual(settle([one('a')], [['a', 'nobody'], ['a', 'a']]).numbers.get('a'), alone)
  const once = settle([one('a'), one('b')], [['a', 'b']]).numbers
  assert.deepEqual(settle([one('a'), one('b')], [['a', 'b'], ['b', 'a'], ['a', 'b']]).numbers, once)
})

test('settle: ten face checks all connected to each other leave New and settle near 87; New ends once connections reach 5', () => {
  const ten = names(10, 'f')
  const { numbers } = settle(ten.map((f) => one(f)), allPairs(ten))
  const first = numbers.get(ten[0]!)!
  assert.equal(shown(first.trust), 85)
  assert.ok(first.connections >= 5 && !first.isNew)
  assert.ok(near(first.connections, 9 * first.voice, 1e-8))
})

test('ratings: reviews of 10 from voice 0.2 and of 6 from voice 0.6 make 7.0; a writer whose voice is 0 counts for nothing', () => {
  const { ratings, weights } = ratingsOf(
    ['low', 'high', 'silent', 'shop'],
    [
      { id: 'r1', writer: 'low', subject: 'shop', score: 10 },
      { id: 'r2', writer: 'high', subject: 'shop', score: 6 },
      { id: 'r3', writer: 'silent', subject: 'shop', score: 1 },
    ],
    new Map([
      ['low', 0.2],
      ['high', 0.6],
    ]),
  )
  const shop = ratings.get('shop')!
  assert.ok(near(shop.value!, 7))
  assert.equal(ratingShown(shop.value!), 7)
  assert.equal(shop.count, 2)
  assert.deepEqual(
    weights,
    new Map([
      ['r1', 0.2],
      ['r2', 0.6],
      ['r3', 0],
    ]),
  )
})

test("ratings: a rater's reviews of one profile, one per listing, are one score, their mean, its weight split among them; a rating of oneself, or by or of a profile not of the market, counts for nothing", () => {
  const { ratings, weights } = ratingsOf(
    ['a', 'shop'],
    [
      { id: 'r1', writer: 'a', subject: 'shop', score: 10 },
      { id: 'r2', writer: 'a', subject: 'shop', score: 6 },
      { id: 'r3', writer: 'shop', subject: 'shop', score: 10 },
      { id: 'r4', writer: 'elsewhere', subject: 'shop', score: 1 },
      { id: 'r5', writer: 'a', subject: 'elsewhere', score: 1 },
    ],
    new Map([
      ['a', 0.5],
      ['shop', 0.5],
      ['elsewhere', 0.5],
    ]),
  )
  assert.deepEqual(ratings.get('shop'), { value: 8, count: 1, order: (0.5 * 8 + 8) / 1.5 })
  assert.deepEqual(
    weights,
    new Map([
      ['r1', 0.25],
      ['r2', 0.25],
      ['r3', 0],
      ['r4', 0],
      ['r5', 0],
    ]),
  )
})

test("Top rated: each profile's ratings with marketWeight of the market's average added, as one more rater; an unrated one at the average; none in a market with no score", () => {
  assert.equal(TRUST.marketWeight, 1)
  assert.equal(searchOrder(0, 0, 7), 7)
  assert.equal(searchOrder(10 * 0.5, 0.5, 7), (5 + 7) / 1.5)
  assert.equal(searchOrder(0, 0, null), null)
  // A profile rated at the market's average and one unrated tie: floating point alone would give 7.000000000000001 and 7.
  assert.equal(searchOrder(0.4 * 7, 0.4, 7), searchOrder(0, 0, 7))
  const { ratings } = ratingsOf(
    ['high', 'low', 'unrated', 'rater'],
    [
      { id: 'r1', writer: 'rater', subject: 'high', score: 10 },
      { id: 'r2', writer: 'rater', subject: 'low', score: 4 },
    ],
    new Map([['rater', 0.5]]),
  )
  assert.equal(ratings.get('high')!.order, (0.5 * 10 + 7) / 1.5)
  assert.equal(ratings.get('low')!.order, (0.5 * 4 + 7) / 1.5)
  assert.deepEqual(ratings.get('unrated'), { value: null, count: 0, order: 7 })
  assert.deepEqual(ratingsOf(['a', 'b'], [], new Map()).ratings.get('a'), { value: null, count: 0, order: null })
})

test('the same bits whatever order the people, the connections, the reports and the reviews come in', () => {
  // A ring of twelve, some with a confidence from two verifiers, some reported.
  const ring = names(12, 'p')
  const people = ring.map((id, i) => ({ id, confidence: i % 3 ? confidenceOf([FACE]) : confidenceOf([FACE, { name: 'another.example', confidence: 95 }]), reports: i % 4 === 0 ? 0.35 : 0 }))
  const connections = allPairs(ring).filter(([a, b]) => (ring.indexOf(a) + ring.indexOf(b)) % 3 !== 0)
  const once = settle(people, connections)
  const again = settle([...people].reverse(), [...connections].reverse().map(([a, b]): Connection => [b, a]))
  assert.deepEqual(again, once)

  // 0.1 + 0.2 + 0.3 is 0.6000000000000001 added in that order and 0.6 in the other, so a sum in
  // the order given would differ.
  const voices = new Map([
    ['w1', 0.1],
    ['w2', 0.2],
    ['w3', 0.3],
  ])
  const reports = [
    { id: 'r1', writer: 'w1', subject: 's' },
    { id: 'r2', writer: 'w2', subject: 's' },
    { id: 'r3', writer: 'w3', subject: 's' },
  ]
  assert.notEqual(0.1 + 0.2 + 0.3, 0.3 + 0.2 + 0.1)
  assert.equal(sharesOf(reports, voices).on.get('s'), 0.1 + 0.2 + 0.3)
  assert.deepEqual(sharesOf([...reports].reverse(), voices), sharesOf(reports, voices))
})

test('ratings: every sum in id order: a rater\'s scores, the raters of a profile, and the profiles in the average, on values where another order shows in the bits', () => {
  const v = { a: 0.05, b: 0.1, c: 0.35 }
  // Review ids run z before y before x, and c before b before a, so the order in which they are
  // first seen is the reverse of id order. a's three scores of x are 2.1, 7.3 and 8.5 in id order.
  const reviews: Review[] = (
    [
      ['r01', 'c', 'z', 4.1],
      ['r02', 'b', 'z', 2.8],
      ['r03', 'a', 'z', 3.2],
      ['r04', 'c', 'y', 4.9],
      ['r05', 'b', 'y', 6.2],
      ['r06', 'a', 'y', 6],
      ['r07', 'c', 'x', 1.2],
      ['r08', 'b', 'x', 1.2],
      ['r09', 'a', 'x', 2.1],
      ['r10', 'a', 'x', 7.3],
      ['r11', 'a', 'x', 8.5],
    ] as const
  ).map(([id, writer, subject, score]) => ({ id, writer, subject, score }))
  const profiles = ['a', 'b', 'c', 'u', 'x', 'y', 'z']
  const voices = new Map(Object.entries(v))
  const rated = ratingsOf(profiles, reviews, voices)

  // By hand: each sum from 0, added in the order given.
  type Sum = { sum: number; weight: number }
  const weighed = (scores: Array<[number, number]>): Sum => scores.reduce((s, [w, score]) => ({ sum: s.sum + w * score, weight: s.weight + w }), { sum: 0, weight: 0 })
  const mean = (scores: number[]) => scores.reduce((sum, score) => sum + score, 0) / scores.length
  const value = (s: Sum) => s.sum / s.weight
  const average = (sums: Sum[]) => value(sums.reduce((all, s) => ({ sum: all.sum + s.sum, weight: all.weight + s.weight }), { sum: 0, weight: 0 }))
  const x = (own: number[], raters: Array<'a' | 'b' | 'c'>) => weighed(raters.map((r): [number, number] => [v[r], r === 'a' ? mean(own) : 1.2]))
  const y = weighed([
    [v.a, 6],
    [v.b, 6.2],
    [v.c, 4.9],
  ])
  const z = weighed([
    [v.a, 3.2],
    [v.b, 2.8],
    [v.c, 4.1],
  ])
  const inIdOrder = x([2.1, 7.3, 8.5], ['a', 'b', 'c'])

  assert.equal(rated.ratings.get('x')!.value, value(inIdOrder))
  assert.notEqual(value(x([8.5, 7.3, 2.1], ['a', 'b', 'c'])), value(inIdOrder), "a's scores in another order show")
  assert.notEqual(value(x([2.1, 7.3, 8.5], ['c', 'b', 'a'])), value(inIdOrder), 'the raters in another order show')
  // The number it sorts by is the average to nine decimals, so that equal ones tie (searchOrder).
  assert.equal(rated.ratings.get('u')!.order, Math.round(average([inIdOrder, y, z]) * 1e9) / 1e9, 'no one rated u: it sorts at the average, the profiles added x, y, z')
  assert.notEqual(average([z, y, inIdOrder]), average([inIdOrder, y, z]), 'the profiles in another order show')
  const shuffles = [<T,>(xs: T[]) => [...xs].reverse(), <T,>(xs: T[]) => [...xs.slice(3), ...xs.slice(0, 3)], <T,>(xs: T[]) => xs.map((_, i) => xs[(i * 5) % xs.length]!)]
  for (const shuffle of shuffles) assert.deepEqual(ratingsOf(shuffle(profiles), shuffle(reviews), voices), rated)
})

test('settle: the cases where the old halving froze, each settled from the top', () => {
  // All connected to each other: 74 at confidence 0.99 and reports 4, where the halving stopped at trust
  // 50.8 after all 1,000 rounds and plain rounds settle at 10.6; 48 at reports 2.4; 101 at confidence
  // 0.75 and reports 5; and 74 at reports 3.5, near a tipping point, the slowest.
  for (const [n, confidence, reports, trust, most] of [
    [74, 0.99, 4, 10.6, 50],
    [48, 0.99, 2.4, 30.9, 500],
    [101, 0.75, 5, 7.5, 50],
    [74, 0.99, 3.5, 54.7, 6300],
  ] as const) {
    const ids = names(n, 'c')
    const people = ids.map((id) => ({ id, confidence, reports }))
    const { numbers, settled, rounds } = settle(people, allPairs(ids))
    assert.ok(settled && rounds <= most, `${n} at reports ${reports}: ${rounds} rounds`)
    for (const id of ids) assert.equal(tenthOf(numbers.get(id)!.trust), trust)
    if (reports === 3.5) {
      const short = settle(people, allPairs(ids), 100)
      assert.deepEqual([short.settled, short.rounds], [false, 100], 'cut short, it says it did not settle')
    }
  }
  assert.throws(() => settle([], [], 0), RangeError)
})

test('settle: from the top, every round only lowers each value, bit for bit, so the rounds never swing', () => {
  // Three each connected to the same 80, confidence 0.75, reports 3 on the three: from trust 0.5 and
  // Judgment 1, the first one's trust went up, down, up, down and up before it settled.
  const three = names(3, 'h')
  const eighty = names(80, 'k')
  const clique = (n: number, confidence: number, reports: number) => {
    const ids = names(n, 'c')
    return { people: ids.map((id) => ({ id, confidence, reports })), connections: allPairs(ids) }
  }
  const upTo = (k: number) => Array.from({ length: k }, (_, i) => i + 1)
  const cases = [
    { people: [...three.map((id) => ({ id, confidence: 0.75, reports: 3 })), ...eighty.map((id) => ({ id, confidence: 0.75, reports: 0 }))], connections: three.flatMap((h) => toAll(h, eighty)), rounds: upTo(30) },
    { ...clique(74, 0.99, 4), rounds: upTo(50) },
    { ...clique(64, 0.75, 2.4), rounds: [...upTo(12), 100, 300, 600, 698] },
  ]
  for (const c of cases) {
    for (const k of c.rounds) {
      const before = settle(c.people, c.connections, k).numbers
      const after = settle(c.people, c.connections, k + 1).numbers
      for (const [id, a] of after) assert.ok(a.trust <= before.get(id)!.trust && a.judgment <= before.get(id)!.judgment, `${id} rose in round ${k + 1}`)
    }
  }
})

test('settle: where two sets of numbers both hold, it settles on the higher', () => {
  // 64 all connected to each other, confidence 0.75, reports 2.4. Worked out by hand, where everyone's
  // numbers are the same: rounds from trust 0 and Judgment 0 settle at trust 33.6, and from the
  // top at 49.4. Both hold.
  const ids = names(64, 'c')
  const { numbers, settled } = settle(ids.map((id) => ({ id, confidence: 0.75, reports: 2.4 })), allPairs(ids))
  const round = ([t, j]: [number, number]): [number, number] => {
    const c = 63 * voiceOf(0.75, t, j)
    return [trustOf(c, 2.4), judgmentOf(Array<number>(63).fill(keptOf(c, 2.4)))]
  }
  let low: [number, number] = [0, 0]
  for (let k = 0; k < 100_000; k++) low = round(low)
  const high: [number, number] = [numbers.get(ids[0]!)!.trust, numbers.get(ids[0]!)!.judgment]
  for (const [t, j] of [low, high]) {
    const [t2, j2] = round([t, j])
    assert.ok(near(t2, t) && near(j2, j), 'it holds')
  }
  assert.ok(settled)
  assert.deepEqual([tenthOf(low[0]), tenthOf(high[0])], [33.6, 49.4])
})

test("a number out of its range, or an id given twice, is the caller's mistake, and throws naming it", () => {
  for (const [confidence, reports] of [
    [NaN, 0],
    [1.5, 0],
    [-0.1, 0],
    [Infinity, 0],
    [0.75, NaN],
    [0.75, -1],
    [0.75, Infinity],
  ]) {
    assert.throws(() => settle([{ id: 'p1', confidence: confidence!, reports: reports! }], []), /of p1 is/, `confidence ${confidence}, reports ${reports}`)
  }
  assert.throws(() => settle([one('p1'), { id: 'p1', confidence: 0.95, reports: 0 }], []), /person p1 is given twice/)

  const report = { id: 'r1', writer: 'w', subject: 's' }
  assert.throws(() => sharesOf([report, report], new Map()), /report r1 is given twice/)
  for (const voice of [NaN, -0.1, 1.5, Infinity]) assert.throws(() => sharesOf([report], new Map([['w', voice]])), /voice of w is/, String(voice))

  const review = (score: number) => ({ id: 'v1', writer: 'w', subject: 's', score })
  assert.throws(() => ratingsOf(['w', 's'], [review(5), review(6)], new Map()), /review v1 is given twice/)
  assert.throws(() => ratingsOf(['w', 's', 'w'], [], new Map()), /profile w is given twice/)
  for (const score of [NaN, 0, 0.5, 10.1, Infinity, -Infinity]) assert.throws(() => ratingsOf(['w', 's'], [review(score)], new Map([['w', 0.5]])), /score of v1 is/, String(score))
  for (const voice of [NaN, -1, 2]) assert.throws(() => ratingsOf(['w', 's'], [review(5)], new Map([['w', voice]])), /voice of w is/, String(voice))
})

test("sharesOf: a report about its own writer weighs nothing, and takes no share of its writer's voice", () => {
  const { shares, on } = sharesOf(
    [
      { id: 'r1', writer: 'w', subject: 'w' },
      { id: 'r2', writer: 'w', subject: 's' },
    ],
    new Map([['w', 0.4]]),
  )
  assert.deepEqual(
    shares,
    new Map([
      ['r1', 0],
      ['r2', 0.4],
    ]),
  )
  assert.deepEqual(on, new Map([['s', 0.4]]))
})

test('empty inputs give empty answers', () => {
  assert.deepEqual(settle([], []), { numbers: new Map(), settled: true, rounds: 1 })
  assert.deepEqual(sharesOf([], new Map()), { shares: new Map(), on: new Map() })
  assert.deepEqual(ratingsOf([], [], new Map()), { ratings: new Map(), weights: new Map() })
})

test("ids in code-unit order, never a locale's: 'B' before 'a', in every sum and in every map given back", () => {
  assert.ok('B' < 'a' && 'a'.localeCompare('B') < 0, 'the two orders differ')
  // Voices 0.1, 0.3 and 0.2 for a, B and C: added B, C, a they make 0.6, and added a, B, C,
  // 0.6000000000000001.
  const voices = new Map([
    ['a', 0.1],
    ['B', 0.3],
    ['C', 0.2],
  ])
  assert.notEqual(0.3 + 0.2 + 0.1, 0.1 + 0.3 + 0.2)
  const { shares, on } = sharesOf(
    ['a', 'B', 'C'].map((w) => ({ id: w, writer: w, subject: 's' })),
    voices,
  )
  assert.equal(on.get('s'), 0.3 + 0.2 + 0.1)
  assert.deepEqual([...shares.keys()], ['B', 'C', 'a'])
  const about = (subject: string, id: string) => ({ id, writer: 'w', subject })
  assert.deepEqual([...sharesOf([about('a', 'r1'), about('B', 'r2')], new Map()).on.keys()], ['B', 'a'])
  assert.deepEqual([...settle([one('a'), one('B')], [['a', 'B']]).numbers.keys()], ['B', 'a'])
  const rated = ratingsOf(['w', 'a', 'B'], [{ ...about('s', 'a'), score: 5 }, { ...about('s', 'B'), score: 5 }], new Map())
  assert.deepEqual([...rated.ratings.keys()], ['B', 'a', 'w'])
  assert.deepEqual([...rated.weights.keys()], ['B', 'a'])
})

/** What a piece of code uses that is not exact, or not the same on every machine: anything but + - * /, and Math's round, abs and max. Its types are stripped first, so a type's `|` is not read as bitwise. */
function inexact(code: string): string[] {
  const plain = stripTypeScriptTypes(code)
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .replace(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''")
  const found = new Set<string>()
  for (const m of plain.matchAll(/Math\.\w+/g)) if (!['Math.abs', 'Math.max', 'Math.round'].includes(m[0])) found.add(m[0])
  const refused: Array<[string, RegExp]> = [
    ['**', /\*\*/],
    ['%', /%/],
    ['a bitwise operator', /(?<![&|])[&|](?![&|])|[~^]|<<|>>/],
    ['localeCompare', /localeCompare/],
    ['a bare sort()', /\.sort\(\s*\)/],
  ]
  for (const [what, pattern] of refused) if (pattern.test(plain)) found.add(what)
  return [...found]
}

test("trust.ts uses + - * / alone, and Math's round, abs and max, which every engine works out to the same bits", () => {
  assert.deepEqual(inexact(readFileSync(new URL('../src/trust.ts', import.meta.url), 'utf8')), [])
  for (const [code, what] of [
    ['Math.pow(2, 3)', 'Math.pow'],
    ['2 ** 3', '**'],
    ['7 % 2', '%'],
    ['x | 0', 'a bitwise operator'],
    ['x & 1', 'a bitwise operator'],
    ['x >> 1', 'a bitwise operator'],
    ['~x', 'a bitwise operator'],
    ['a.localeCompare(b)', 'localeCompare'],
    ['ids.sort()', 'a bare sort()'],
  ]) {
    assert.deepEqual(inexact(code), [what], code)
  }
  assert.deepEqual(inexact('const v: number | null = a || (b && c) // x % y'), [], 'a type, logic and a comment are none of these')
})
