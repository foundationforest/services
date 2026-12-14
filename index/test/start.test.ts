// Starting: what cannot be had stops the start before the file is opened, and a file that is not this
// index's, or of a layout it does not know, is refused and left as it was.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { CHOICES } from '../src/choices.ts'
import { Index } from '../src/index.ts'
import { APPLICATION_ID, LAYOUTS } from '../src/store.ts'
import { LISTED, PINNED, samplePlaces, scratch, testSecret } from './world.ts'

const places = await samplePlaces()
const start = (dataDir: string, cellDegrees: number = CHOICES.cellDegrees, file = places) =>
  new Index({ secret: testSecret, dataDir, lists: { hosts: [], verifiers: LISTED }, url: 'https://index.test', shapes: PINNED, choices: { ...CHOICES, cellDegrees }, log: () => {}, places: file })

test('a grid whose cells do not divide 360 stops the start before the file is made', async () => {
  const dataDir = scratch()
  assert.throws(() => start(dataDir, 0.7), /cellDegrees is 0.7: it must divide 360/)
  assert.throws(() => start(dataDir, 0), /cellDegrees is 0/)
  assert.equal(existsSync(join(dataDir, 'index', 'index.sqlite')), false)
  // One that divides it, in tenths too.
  await start(scratch(), 0.1).close()
})

test('a place file missing, or one that is no place file, stops the start before the file is made, in plain words', () => {
  const dataDir = scratch()
  const missing = join(scratch(), 'places.sqlite')
  assert.throws(() => start(dataDir, CHOICES.cellDegrees, missing), { message: `${missing} is missing: npm run places makes it` })
  const text = join(scratch(), 'places.sqlite')
  writeFileSync(text, 'not a place file')
  assert.throws(() => start(dataDir, CHOICES.cellDegrees, text), { message: `${text} is not a place file this index reads: npm run places makes one` })
  // Another SQLite file: the index's own, as one made by mistake.
  const other = join(scratch(), 'places.sqlite')
  const db = new DatabaseSync(other)
  db.exec('CREATE TABLE places (id INTEGER PRIMARY KEY)')
  db.close()
  assert.throws(() => start(dataDir, CHOICES.cellDegrees, other), /is not a place file this index reads/)
  assert.equal(existsSync(join(dataDir, 'index')), false)
})

test('a file with tables and no layout of this index is refused, and left as it was', () => {
  const dataDir = scratch()
  mkdirSync(join(dataDir, 'index'))
  const file = join(dataDir, 'index', 'index.sqlite')
  const other = new DatabaseSync(file)
  other.exec('CREATE TABLE notes (text TEXT)')
  other.close()
  const before = readFileSync(file)
  assert.throws(() => start(dataDir), /has tables and no layout/)
  assert.deepEqual(readFileSync(file), before)
})

test('a file of an older layout takes the new one, and a first-seen row the older count left behind goes at the next count', async () => {
  const dataDir = scratch()
  mkdirSync(join(dataDir, 'index'))
  const db = new DatabaseSync(join(dataDir, 'index', 'index.sqlite'))
  db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
  for (const step of LAYOUTS.slice(0, 2)) db.exec(step)
  db.exec('PRAGMA user_version = 2')
  // A row no proof shows: the older count could leave one when it stopped before its end.
  db.prepare('INSERT INTO seen (key, profile_id, first) VALUES (?, ?, ?)').run('a key', 'a profile id', 1)
  db.close()
  const index = start(dataDir)
  const plain = (sql: string) => index.store.all(sql).map((r) => ({ ...r }))
  assert.deepEqual([plain('PRAGMA user_version'), plain('SELECT key, profile_id FROM seen_check')], [[{ user_version: LAYOUTS.length }], [{ key: 'a key', profile_id: 'a profile id' }]])
  await index.pass()
  assert.deepEqual([plain('SELECT * FROM seen'), plain('SELECT * FROM seen_check')], [[], []])
  await index.close()
})

test('a missing or malformed index secret stops the start before the file opens and never appears in the error', () => {
  for (const secret of [undefined, 'wrong-length', 'A'.repeat(64)]) {
    const dir = scratch()
    const result = spawnSync(process.execPath, ['src/main.ts'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10_000,
      env: { PUBLIC_URL: 'https://index.example', DATA_DIR: dir, INDEX_SECRET: secret },
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /INDEX_SECRET must be/)
    if (secret) assert.ok(!result.stderr.includes(secret))
    assert.ok(!existsSync(join(dir, 'index')))
  }
})
