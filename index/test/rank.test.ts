// The numbers, on fixtures: pure functions, no database, with this index's own numbers
// (config/scoring.json). Each number on its own, with the exact values README.md, How trust works,
// gives; then settle, which works everyone's out together, and ratings.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { badgeOf, inUnits, judgmentOf, keptOf, type Numbers, type Person, ratingsOf, searchOrder, settle, sharesOf, shown, trustOf, voiceOf } from '../src/rank.ts'

const numbers = JSON.parse(readFileSync(new URL('../config/scoring.json', import.meta.url), 'utf8')) as Numbers
const near = (a: number, b: number, within = 1e-9) => Math.abs(a - b) <= within
/** A value to one decimal, 0 to 100, as the README's tables write it. */
const tenthOf = (x: number) => Math.round(x * 1000) / 10

test("the badge: the chance at least one check holds; a face check's 0.75, with an ID check's 0.9875", () => {
  assert.equal(badgeOf([]), 0)
  assert.equal(badgeOf([0.75]), 0.75)
  assert.ok(near(badgeOf([0.75, 0.95]), 0.9875))
})

test('trust: 50 with no vouch and no report; vouches 0.5 give 60; vouches 2.5 give 77.8, shown 80, still New', () => {
  assert.equal(trustOf(0, 0, numbers), 0.5)
  assert.equal(shown(trustOf(0, 0, numbers), numbers), 50)
  assert.equal(tenthOf(trustOf(0.5, 0, numbers)), 60)
  const t = trustOf(2.5, 0, numbers)
  assert.equal(tenthOf(t), 77.8)
  assert.equal(shown(t, numbers), 80)
  assert.ok(2.5 < numbers.newUntil, 'New until vouches reach 5')
})

test('trust: reports 1 and no vouch give 20; vouches 2.5 and reports 1.5 give 38.9, shown 40', () => {
  assert.equal(tenthOf(trustOf(0, 1, numbers)), 20)
  const t = trustOf(2.5, 1.5, numbers)
  assert.equal(tenthOf(t), 38.9)
  assert.equal(shown(t, numbers), 40)
})

test('kept: vouches 3 and reports 2.16 give trust 34.8 and kept 0.4355; whoever vouched only for them has Judgment 45.9', () => {
  const t = trustOf(3, 2.16, numbers)
  assert.equal(tenthOf(t), 34.8)
  const kept = keptOf(3, 2.16, numbers)
  assert.equal(Math.round(kept * 1e4) / 1e4, 0.4355)
  assert.ok(near(kept, t / ((1 + 3) / (2 + 3))), 'their trust over what it would be with no reports')
  assert.equal(keptOf(7, 0, numbers), 1, 'no reports: all of it, whatever the vouches')
  assert.equal(tenthOf(judgmentOf([kept], numbers)), 45.9)
})

test('Judgment: 100 with no vouch given; for 4 never reported, 100; for 1 who kept half, 50; for 5, one who kept 0, 62.5', () => {
  assert.equal(judgmentOf([], numbers), 1)
  assert.equal(judgmentOf([1, 1, 1, 1], numbers), 1)
  assert.equal(judgmentOf([0.5], numbers), 0.5)
  assert.equal(judgmentOf([1, 1, 1, 1, 0], numbers), 0.625)
})

test('voice: badge 0.99, trust 0.5, Judgment 1 give 0.495, shown 50', () => {
  const v = voiceOf(0.99, 0.5, 1)
  assert.ok(near(v, 0.495))
  assert.equal(shown(v, numbers), 50)
})

test('shown: to the nearest 5, halves up, even where floating point lands a hair below the half', () => {
  assert.ok(0.575 * 100 < 57.5, 'the trap: 57.4999…')
  assert.equal(Math.round((0.575 * 100) / 5) * 5, 55, 'rounded without six decimals first')
  assert.equal(shown(0.575, numbers), 60)
  assert.equal(shown(0.574999, numbers), 55)
  assert.equal(shown(0.375, numbers), 40)
  assert.equal(shown(0.0249, numbers), 0)
  assert.equal(shown(1, numbers), 100)
})

test("reports share their writer's shown voice: voice 40 and one report weighs 0.40; four weigh 0.10 each; 1,000 weigh 0.0004 each, and a profile with only that one lists 0", () => {
  const voice = (writer: string) => ({ one: 0.4, four: 0.4, many: 0.4 })[writer as 'one'] ?? 0
  const reports = [{ writer: 'one' }, ...Array.from({ length: 4 }, () => ({ writer: 'four' })), ...Array.from({ length: 1000 }, () => ({ writer: 'many' })), { writer: 'stranger' }]
  const shares = sharesOf(reports, voice)
  assert.ok(near(shares[0]!, 0.4))
  for (const s of shares.slice(1, 5)) assert.ok(near(s, 0.1))
  for (const s of shares.slice(5, 1005)) assert.ok(near(s, 0.0004))
  assert.equal(shares[1005], 0, 'a writer with no shown voice')
  assert.equal(inUnits(shares[0]!, numbers), 40)
  assert.equal(inUnits(shares[1]!, numbers), 10)
  assert.equal(inUnits(shares[5]!, numbers), 0)
  assert.equal(inUnits(0.005, numbers), 1, 'halves up')
})

const person = (address: string, more: Partial<Person> = {}): Person => ({ address, badge: 0.75, reports: 0, vouchedBy: [], vouchedFor: [], ...more })

test('settle: a newcomer has trust 50, Judgment 100 and voice badge times a half, and is New', () => {
  const { settled } = settle([person('a')], numbers)
  assert.deepEqual(settled.get('a'), { trust: 0.5, judgment: 1, voice: 0.375, vouches: 0, kept: 1, isNew: true })
})

test('settle: a vouch moves trust, and a report on the person vouched for lowers the voucher’s Judgment, until it settles', () => {
  const vouched = settle([person('a', { vouchedFor: ['b'] }), person('b', { vouchedBy: ['a'] })], numbers).settled
  assert.equal(tenthOf(vouched.get('b')!.trust), 57.9)
  assert.equal(shown(vouched.get('b')!.trust, numbers), 60)
  assert.equal(vouched.get('a')!.judgment, 1)

  // b is reported, 0.4 by weight: their trust falls, and with it a's Judgment, so a's voice, so b's
  // vouches; settled, b at 35.8 and a's Judgment at 61.1.
  const { settled } = settle([person('a', { vouchedFor: ['b'] }), person('b', { vouchedBy: ['a'], reports: 0.4 })], numbers)
  const a = settled.get('a')!
  const b = settled.get('b')!
  assert.ok(near(b.vouches, a.voice, 1e-8), "b's vouches are a's voice")
  assert.ok(near(a.voice, 0.75 * 0.5 * a.judgment, 1e-8))
  assert.ok(near(b.trust, trustOf(b.vouches, 0.4, numbers), 1e-8))
  assert.ok(near(a.judgment, judgmentOf([keptOf(b.vouches, 0.4, numbers)], numbers), 1e-8))
  assert.equal(tenthOf(b.trust), 35.8)
  assert.equal(shown(b.trust, numbers), 35)
  assert.equal(tenthOf(a.judgment), 61.1)
  assert.equal(shown(a.judgment, numbers), 60)
})

test('settle: a vouch from or for anyone without numbers, or of oneself, is left out', () => {
  const { settled } = settle([person('a', { vouchedBy: ['nobody', 'a'], vouchedFor: ['nobody', 'a'] })], numbers)
  assert.deepEqual(settled.get('a'), { trust: 0.5, judgment: 1, voice: 0.375, vouches: 0, kept: 1, isNew: true })
})

test('settle: the result is the same, to the bit, whatever order the people and their vouches come in', () => {
  const ring = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, '0')}`)
  const people = ring.map((a, i) =>
    person(a, {
      badge: i % 3 ? 0.75 : 0.9875,
      reports: i % 4 === 0 ? 0.35 : 0,
      vouchedBy: ring.filter((_, j) => j !== i && (i + j) % 3 !== 0),
      vouchedFor: ring.filter((_, j) => j !== i && (i + j) % 3 !== 0),
    }),
  )
  const once = settle(people, numbers).settled
  const shuffled = [...people].reverse().map((p) => ({ ...p, vouchedBy: [...p.vouchedBy].reverse(), vouchedFor: [...p.vouchedFor].reverse() }))
  const again = settle(shuffled, numbers).settled
  for (const a of ring) assert.deepEqual(again.get(a), once.get(a))
})

test('settle: ten face checks all vouching for each other leave New and settle near 87; New ends once vouches reach 5', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `f${i}`)
  const { settled } = settle(ten.map((a) => person(a, { vouchedBy: ten, vouchedFor: ten })), numbers)
  const one = settled.get('f0')!
  assert.equal(shown(one.trust, numbers), 85)
  assert.ok(one.vouches >= 5 && !one.isNew)
  assert.ok(near(one.vouches, 9 * one.voice, 1e-8))
})

test('ratings: reviews of 10 from voice 0.2 and 6 from voice 0.6 make 7.0; a writer whose voice is 0 counts for nothing', () => {
  const voice = (w: string) => ({ low: 0.2, high: 0.6 })[w as 'low'] ?? 0
  const { ratings, weights } = ratingsOf(
    ['low', 'high', 'silent', 'shop'],
    [
      { writer: 'low', subject: 'shop', score: 10 },
      { writer: 'high', subject: 'shop', score: 6 },
      { writer: 'silent', subject: 'shop', score: 1 },
    ],
    voice,
    numbers,
  )
  assert.ok(near(ratings.get('shop')!.value!, 7))
  assert.equal(ratings.get('shop')!.count, 2)
  assert.deepEqual(weights, [0.2, 0.6, 0])
})

test("ratings: a rater's reviews of one profile, one per listing, are one score, their mean, its weight split among them; a rating of oneself counts for nothing", () => {
  const { ratings, weights } = ratingsOf(
    ['a', 'shop'],
    [
      { writer: 'a', subject: 'shop', score: 10 },
      { writer: 'a', subject: 'shop', score: 6 },
      { writer: 'shop', subject: 'shop', score: 10 },
    ],
    () => 0.5,
    numbers,
  )
  assert.deepEqual(ratings.get('shop'), { value: 8, count: 1, order: (0.5 * 8 + 8) / 1.5 })
  assert.deepEqual(weights, [0.25, 0.25, 0])
})

test("search's order: each profile's ratings with marketWeight of the market's average added; an unrated one at the average", () => {
  assert.equal(searchOrder(0, 0, 7, numbers), 7)
  assert.equal(searchOrder(10 * 0.5, 0.5, 7, numbers), (5 + 7) / 1.5)
  assert.equal(searchOrder(0, 0, null, numbers), null)
})
