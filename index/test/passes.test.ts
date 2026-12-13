// Fair passes: a pass reads at most CHOICES.pages of a host before it counts, and the next goes on
// from the cursor at once; a folder that cannot be counted does not stop the others; and a count,
// however long, lets requests be answered between two folders.

import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import type { Entry } from '@foundationforest/hosts'
import { CHOICES } from '../src/choices.ts'
import { type Person, fakeHost, get, pagesOf, person, profileOf, rows, startIndex } from './world.ts'

const T = 1_000
const now = () => 100_000

/** Persons with a profile entry each, at this host: no proof, so a folder's count is its view alone. */
async function folders(n: number, first: number, host: string): Promise<{ persons: Person[]; entries: Entry[] }> {
  const persons = await Promise.all(Array.from({ length: n }, (_, i) => person(first + i)))
  return { persons, entries: persons.map((p) => profileOf(p, [host], T)) }
}

test('a host with more than a pass reads is read over passes, with a count between, and the next pass starts at once', async (t) => {
  let entries: Entry[] = []
  const host = await fakeHost((after) => pagesOf(entries, 1)(after))
  // Two passes' worth and two more, a page each.
  const all = 2 * CHOICES.pages + 2
  entries = (await folders(all, 60, host.url)).entries
  const { index, url } = await startIndex([host.url], { now, readSeconds: 1_000 })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  assert.equal(await index.pass(), true)
  const about = (await get(url, '/')).body
  assert.deepEqual([about.hosts[0].cursor, about.hosts[0].read, about.folders], [CHOICES.pages, null, CHOICES.pages])

  // Run: its first pass reads ten more pages, and the one after goes on at once, not readSeconds later.
  index.run()
  for (let waited = 0; (await get(url, '/')).body.folders < all; waited += 20) {
    assert.ok(waited < 10_000, 'the next pass did not start at once')
    await sleep(20)
  }
  const after = (await get(url, '/')).body
  assert.deepEqual([after.hosts[0].cursor, typeof after.hosts[0].read], [all, 'number'])
})

test('a folder that cannot be counted is logged with its folder id and stays touched; the others are counted, and no first-seen row goes', async (t) => {
  let entries: Entry[] = []
  const host = await fakeHost((after) => pagesOf(entries)(after))
  const { persons, entries: made } = await folders(2, 130, host.url)
  entries = made
  const broken = (await person(132)).folder
  const { index, logs } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  // Bytes no entry is made of, as if held for a folder: reading them throws.
  index.store.run('INSERT INTO entries (host, id, folder, path, time, bytes, cursor) VALUES (?, ?, ?, ?, ?, ?, ?)', host.url, 'not an entry', broken, 'profile', T, new Uint8Array([1, 2, 3]), 0)
  index.store.run('INSERT INTO touched (folder) VALUES (?)', broken)
  await index.pass()
  assert.deepEqual(rows(index, 'folders').map((r) => r.folder), persons.map((p) => p.folder).sort())
  assert.deepEqual(rows(index, 'touched'), [{ folder: broken }])
  assert.ok(logs.length >= 1 && logs.every((l) => l.startsWith(`folder ${broken} could not be counted: `)), logs.join('\n'))

  // A first-seen row whose proof a count took away, and no folder counted shows: kept while one could
  // not be counted, since it may show it.
  index.store.run('INSERT INTO seen (key, profile_id, first) VALUES (?, ?, ?)', 'a key', 'a profile id', T)
  index.store.run('INSERT INTO seen_check (key, profile_id) VALUES (?, ?)', 'a key', 'a profile id')
  await index.pass()
  assert.equal(rows(index, 'seen').length, 1)
  // Counted at last, the row goes.
  index.store.run('DELETE FROM entries WHERE folder = ?', broken)
  await index.pass()
  assert.deepEqual([rows(index, 'seen'), rows(index, 'seen_check'), rows(index, 'touched')], [[], [], []])
})

test('a long count lets a request be answered between two folders', async (t) => {
  let entries: Entry[] = []
  const host = await fakeHost((after) => pagesOf(entries)(after))
  entries = (await folders(30, 140, host.url)).entries
  const { index, url } = await startIndex([host.url], { now })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  await index.read()
  assert.equal(rows(index, 'touched').length, 30)
  // The count is started, and the request sent once it has let go after its first folder.
  const counting = index.count()
  const answered = await get(url, '/')
  const left = rows(index, 'touched').length
  await counting
  assert.equal(answered.status, 200)
  assert.ok(left > 0, 'the request was answered only once the count had ended')
  assert.equal(rows(index, 'touched').length, 0)
})
