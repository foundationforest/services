// Starting: what cannot be had stops the start before the file is opened, and a file that is not this
// index's, or of a layout it does not know, is refused and left as it was.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { CHOICES } from '../src/choices.ts'
import { Index } from '../src/index.ts'
import { LISTED, PINNED, scratch } from './world.ts'

const start = (dataDir: string, cellDegrees: number = CHOICES.cellDegrees) => new Index({ dataDir, lists: { hosts: [], verifiers: LISTED }, url: 'https://index.test', shapes: PINNED, choices: { ...CHOICES, cellDegrees }, log: () => {} })

test('a grid whose cells do not divide 360 stops the start before the file is made', async () => {
  const dataDir = scratch()
  assert.throws(() => start(dataDir, 0.7), /cellDegrees is 0.7: it must divide 360/)
  assert.throws(() => start(dataDir, 0), /cellDegrees is 0/)
  assert.equal(existsSync(join(dataDir, 'index', 'index.sqlite')), false)
  // One that divides it, in tenths too.
  await start(scratch(), 0.1).close()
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
