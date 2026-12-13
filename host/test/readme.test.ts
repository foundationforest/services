// This README says what the code does: its choices are choices.ts's, a price as credits; the codes
// its API lists for the host API are every code the standard has a host answer, hosts' and
// conversations', for the credit routes, every code of the money's own, and for the push route,
// every code of the pushes' own; its database table names every table store.ts makes; its credit
// routes are the client's; and one word, payment, for what Stripe takes.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ALL_CODES } from '@foundationforest/conversations'
import { PATHS, millionthsOf } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import { MONEY_CODES } from '../src/money.ts'
import { PUSH_CODES } from '../src/pushes.ts'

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

test('its API lists every code a host answers, and no other; for the credit routes, every code of the money’s own; for the push route, the pushes’', () => {
  const routeOf = (request: string) => (/\/credits\/|private-token-issuer-directory/.test(request) ? 'money' : /\/push\b/.test(request) ? 'push' : 'host')
  const codes = (route: string) => new Set(table('## Its API').filter(([request]) => routeOf(request!) === route).flatMap((cells) => quoted(cells[2]!)))
  // `stopped` is this host's own, for a folder whose writes whoever runs it stopped (Removals): the
  // standard names no such code.
  assert.deepEqual([...codes('host')].sort(), [...ALL_CODES.filter((c) => c !== 'locked' && c !== 'unreachable'), 'stopped'].sort(), 'locked is a reader’s code and unreachable a client’s, never a host’s')
  assert.deepEqual([...codes('money')].sort(), [...MONEY_CODES].sort())
  assert.deepEqual([...codes('push')].sort(), [...PUSH_CODES].sort())
})

test('what it keeps: every table of the database, each named once', () => {
  const made = [...readFileSync(new URL('../src/store.ts', import.meta.url), 'utf8').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/g)].map((m) => m[1]!)
  const named = table('### The database').flatMap(([tables]) => quoted(tables!))
  assert.deepEqual(named.toSorted(), made.toSorted())
})

test('its credit routes are the client’s, and what Stripe takes has one name, payment', () => {
  const routes = table('## Its API').map(([request]) => /^`(?:GET|POST|PUT) ([^`?]+)/.exec(request!)?.[1])
  for (const path of Object.values(PATHS)) assert.ok(routes.includes(path), path)
  assert.doesNotMatch(readme, /\bcards?\b/i)
})
