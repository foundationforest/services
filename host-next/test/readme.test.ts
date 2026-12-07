// This README says what the code does: its choices are choices.ts's, a price as credits; the codes
// its API lists for the host API are every code the standard has a host answer, and for the credit
// routes, every code of the money's own.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CODES } from '@foundationforest/hosts'
import { millionthsOf } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import { MONEY_CODES } from '../src/money.ts'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
/** A section's table, each line its cells. */
const table = (heading: string) => {
  const section = readme.split(heading)[1]!.split('\n## ')[0]!.split('\n### ')[0]!
  return section
    .split('\n')
    .filter((l) => l.startsWith('|') && !l.startsWith('|---'))
    .slice(1)
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
}
const quoted = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)

test('its choices are choices.ts’s', () => {
  const said = new Map<string, string>()
  for (const [, key, value] of table('### Its choices')) for (const k of quoted(key!)) said.set(k, value!)
  assert.deepEqual([...said.keys()].filter((k) => k in CHOICES).sort(), Object.keys(CHOICES).sort(), 'every choice, once')
  for (const [key, value] of Object.entries(CHOICES)) {
    const cell = said.get(key)!
    if (Array.isArray(value)) {
      assert.deepEqual(quoted(cell), value, key)
      continue
    }
    // The cell's first number: credits, as millionths, or a count.
    const [, number, credits] = /([\d.,]+)( credits?\b)?/.exec(cell)!
    assert.equal(credits ? millionthsOf(number) : Number(number!.replaceAll(',', '')), value, key)
  }
})

test('its API lists every code a host answers, and no other; and for the credit routes, every code of the money’s own', () => {
  const codes = (credit: boolean) => new Set(table('## Its API').filter(([request]) => credit === /\/credits\/|private-token-issuer-directory/.test(request!)).flatMap((cells) => quoted(cells[2]!)))
  assert.deepEqual([...codes(false)].sort(), CODES.filter((c) => c !== 'locked').sort(), 'locked is a reader’s code, never a host’s')
  assert.deepEqual([...codes(true)].sort(), [...MONEY_CODES].sort())
})
