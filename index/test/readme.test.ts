// README.md's scenario table, worked out again by this index's own code (src/rank.ts) with its own
// numbers (config/scoring.json): each line the README shows is the line this code gives, so the table
// never says what the code does not do.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { badgeOf, type Numbers, type Person, settle, shown } from '../src/rank.ts'

const numbers = JSON.parse(readFileSync(new URL('../config/scoring.json', import.meta.url), 'utf8')) as Numbers
const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const FACE = badgeOf([0.75])

/** One person with a face check, `reports` against them, vouched for by and vouching for these. */
const one = (address: string, reports = 0, vouchedBy: string[] = [], vouchedFor: string[] = []): Person => ({ address, badge: FACE, reports, vouchedBy, vouchedFor })
const names = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)

/** Each scenario: who, everyone in it, and whose numbers its line shows. */
const SCENARIOS: Array<{ who: string; people: Person[]; of: string }> = (() => {
  const ten = names(10, 'f')
  const five = names(5, 'v')
  const family = names(3, 'family')
  return [
    { who: 'A newcomer: no vouch, no report', people: [one('a')], of: 'a' },
    { who: 'Vouched for by one newcomer', people: [one('a', 0, ['b']), one('b', 0, [], ['a'])], of: 'a' },
    { who: 'Vouched for by five newcomers', people: [one('a', 0, five), ...five.map((v) => one(v, 0, [], ['a']))], of: 'a' },
    { who: 'Ten friends all vouching for each other', people: ten.map((f) => one(f, 0, ten, ten)), of: 'f0' },
    { who: 'Reported once by a newcomer, no vouch', people: [one('a', 0.4)], of: 'a' },
    { who: 'Vouched for by five newcomers, reported once by a newcomer', people: [one('a', 0.4, five), ...five.map((v) => one(v, 0, [], ['a']))], of: 'a' },
    { who: 'One of 100 people reported by one newcomer who reports them all', people: [one('a', 0.4 / 100)], of: 'a' },
    { who: 'Vouched for by three family members, then reported by two buyers', people: [one('a', 0.8, family), ...family.map((f) => one(f, 0, [], ['a']))], of: 'a' },
    { who: 'One of those family members', people: [one('a', 0.8, family), ...family.map((f) => one(f, 0, [], ['a']))], of: 'family0' },
  ]
})()

/** A scenario's line as the README writes it: who, vouches, reports, trust to one decimal, trust as shown, New, Judgment and voice as shown. */
function lineOf(s: (typeof SCENARIOS)[number]): string {
  const p = s.people.find((x) => x.address === s.of)!
  const n = settle(s.people, numbers).settled.get(s.of)!
  /** A sum to at most three decimals, as written: 0.375, 0.004, 0. */
  const sum = (x: number) => String(Math.round(x * 1000) / 1000)
  return `| ${s.who} | ${sum(n.vouches)} | ${sum(p.reports)} | ${(Math.round(n.trust * 1000) / 10).toFixed(1)} | ${shown(n.trust, numbers)} | ${n.isNew ? 'yes' : 'no'} | ${shown(n.judgment, numbers)} | ${shown(n.voice, numbers)} |`
}

test("README.md's scenario table is what this code works out, line by line, in its order", () => {
  const lines = SCENARIOS.map(lineOf)
  const table = README.split('\n').filter((line) => SCENARIOS.some((s) => line.startsWith(`| ${s.who} |`)))
  assert.deepEqual(table, lines, `the table, as this code gives it:\n${lines.join('\n')}`)
})
