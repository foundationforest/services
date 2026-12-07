// This README says what the code does: its choices are choices.ts's, and the codes its API lists
// are every code the standard has a host answer.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CODES } from '@foundationforest/hosts'
import { CHOICES } from '../src/choices.ts'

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
    if (Array.isArray(value)) assert.deepEqual(quoted(cell), value, key)
    else assert.equal(Number(/[\d,]+/.exec(cell)![0].replaceAll(',', '')), value, key)
  }
})

test('its API lists every code a host answers, and no other', () => {
  const listed = new Set(table('## Its API').flatMap((cells) => quoted(cells[2]!)))
  assert.deepEqual([...listed].sort(), CODES.filter((c) => c !== 'locked').sort(), 'locked is a reader’s code, never a host’s')
})
