// README.md says what the code holds: What it keeps names each table of the file and each of its
// columns; Its API lists each route (ROUTES) and each code (CODES); and the choices it names are the
// code's. Each is read from the README as a person reads it.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { CODES, ROUTES } from '../src/api.ts'
import { CONFIRM_DAYS, MAX_ADDRESSES, MAX_SEEN, TICK_MINUTES } from '../src/notify.ts'
import { Store } from '../src/store.ts'
import { SEND_GAP_MS } from '../src/waitlist.ts'

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const section = (from: string, to: string) => README.slice(README.indexOf(from), README.indexOf(to))

test("README.md's What it keeps names each table of the file once, and each of its columns", () => {
  const dir = mkdtempSync(join(tmpdir(), 'forest-notify-readme-'))
  try {
    const path = join(dir, 'notify.sqlite')
    new Store(path).close()
    const db = new DatabaseSync(path, { readOnly: true })
    const file = new Map<string, string[]>()
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
      file.set(name as string, db.prepare(`PRAGMA table_info(${name as string})`).all().map((column) => column.name as string))
    }
    db.close()
    const rows = [...section('### What it keeps', '| Elsewhere |').matchAll(/^\| `([a-z_]+)` \| (.+) \| .+ \|$/gm)].map(([, table, what]) => [table!, what!] as const)
    assert.deepEqual(rows.map(([table]) => table).sort(), [...file.keys()].sort(), 'each table, once')
    for (const [table, what] of rows) {
      const named = new Set([...what.matchAll(/`([a-z_]+)`/g)].map(([, name]) => name))
      assert.deepEqual([...named].sort(), [...file.get(table)!].sort(), `${table}: its columns, and no other`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("README.md's Its API lists each route, and the codes are CODES", () => {
  const api = section('## Its API', '## How we run it')
  const listed = [...api.matchAll(/^\| `([A-Z]+ [^`]+)` \|/gm)].map(([, route]) => route!)
  assert.deepEqual(listed.sort(), [...ROUTES].sort())
  const errors = api.slice(api.indexOf('Errors are'), api.indexOf('| Request |'))
  const codes = [...errors.matchAll(/\d{3}\s+`([a-z_]+)`/g)].map(([, code]) => code!)
  assert.deepEqual(new Set(codes), new Set(CODES))
})

test("README.md's choices are the code's", () => {
  const choices = section('### Its choices', '### Settings')
  assert.match(choices, new RegExp(`\\| \`CONFIRM_DAYS\` \\| ${CONFIRM_DAYS} days \\|`))
  assert.match(choices, new RegExp(`\\| \`MAX_ADDRESSES\` \\| ${MAX_ADDRESSES} \\|`))
  assert.match(choices, new RegExp(`\\| \`MAX_SEEN\` \\| ${MAX_SEEN.toLocaleString('en')} \\|`))
  assert.match(choices, new RegExp(`\\| \`TICK_MINUTES\` \\| ${TICK_MINUTES} minutes \\|`))
  assert.match(choices, new RegExp(`\\| \`SEND_GAP_MS\` \\| ${SEND_GAP_MS} ms \\|`))
})
