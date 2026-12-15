// README.md says what the code holds: its consent screens are the texts GET / serves (FACE_CONSENT and
// CONSENT), and so are the line the person ticks (AGREE), the right to cancel (CANCEL_RIGHT) and what
// an app shows before the person deletes their face (DELETION); the
// codes its Its API lists are the server's (CODES); and what Stripe's page says by its Pay button is
// PAGE_TEXT; and its What it keeps names each table of the file, and each table's columns. Each is
// read from the README as an app reads it: the quote after each heading, every code in backticks from
// where errors are named to How we run it, the quote after **By the Pay button.**, and the rows of What
// it keeps whose first cell is a table's name.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import { CODES } from '../src/codes.ts'
import { AGREE, CANCEL_RIGHT, CONSENT, DELETION, FACE_CONSENT } from '../src/service.ts'
import { Store } from '../src/store.ts'
import { PAGE_TEXT } from '../src/stripe.ts'

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8')

/**
 * The quote right after a heading in README.md: each of its paragraphs one line however it wraps, and
 * a line break between them, as a consent screen's rows are served.
 */
function quoteAfter(heading: string): string {
  const block = README.slice(README.indexOf(heading)).split('\n\n')[1]!
  assert.match(block, /^> /, `a quote, right after ${heading}`)
  return block
    .split('\n>\n')
    .map((row) => row.split('\n').map((line) => line.replace(/^> /, '')).join(' '))
    .join('\n')
}

test('the consent screens, the line the person ticks, the right to cancel and the face deletion in README.md are what GET / serves, word for word', () => {
  assert.equal(quoteAfter("**The face check's consent screen.**"), FACE_CONSENT)
  assert.equal(quoteAfter("**The ID check's consent screen.**"), CONSENT)
  assert.equal(quoteAfter('**The line the person ticks.**'), AGREE)
  assert.equal(quoteAfter('**The right to cancel.**'), CANCEL_RIGHT)
  assert.equal(quoteAfter('**Deleting a face.**'), DELETION)
})

test("the codes README.md's Its API lists are CODES, each once", () => {
  const errors = README.slice(README.indexOf('Errors are `{"error": "<code>"}`'), README.indexOf('## How we run it'))
  const listed = [...errors.matchAll(/`(?:\d{3} )?([a-zA-Z_][a-zA-Z0-9_]*)`/g)].map(([, code]) => code!)
  assert.equal(new Set(CODES).size, CODES.length, 'no code twice in the list')
  assert.deepEqual(new Set(listed), new Set(CODES))
})

test("the text README.md says Stripe's page shows by its Pay button is the one the verifier sends", () => {
  const after = README.slice(README.indexOf('**By the Pay button.**'))
  assert.equal(/"([^"]+)"/.exec(after)?.[1], PAGE_TEXT)
})

test("README.md's What it keeps names each table of the file once, and each of its columns", () => {
  const dir = mkdtempSync(join(tmpdir(), 'forest-verifier-readme-'))
  try {
    const path = join(dir, 'verifier.sqlite')
    new Store(path).close()
    const db = new DatabaseSync(path, { readOnly: true })
    const file = new Map<string, string[]>()
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
      file.set(name as string, db.prepare(`PRAGMA table_info(${name as string})`).all().map((column) => column.name as string))
    }
    db.close()
    const keeps = README.slice(README.indexOf('### What it keeps'), README.indexOf('| Elsewhere |'))
    const rows = [...keeps.matchAll(/^\| `([a-z_]+)` \| (.+) \| .+ \|$/gm)].map(([, table, what]) => [table!, what!] as const)
    assert.deepEqual(rows.map(([table]) => table).sort(), [...file.keys()].sort(), 'each table, once')
    for (const [table, what] of rows) {
      const named = new Set([...what.matchAll(/`([a-z_]+)`/g)].map(([, name]) => name))
      for (const column of file.get(table)!) assert.ok(named.has(column), `${table}'s \`${column}\``)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
