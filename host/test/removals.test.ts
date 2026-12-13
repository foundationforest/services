// Removals by whoever runs the host: the command run by hand beside the running host, on its own
// file, and what the host then serves and takes (README.md, Removals).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { describe, test } from 'node:test'
import { startItem } from '@foundationforest/conversations'
import { entry, fileOf } from '@foundationforest/hosts'
import { newKey } from '@foundationforest/keys'
import { body, first, folderOf, post, profile, put, read, scratch, startHost } from './world.ts'

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size))

/** The command, run as whoever runs the host runs it: its exit status and what it printed. */
function remove(dataDir: string, ...args: string[]): { status: number; out: string } {
  try {
    const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/remove.ts', ...args], { env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { status: 0, out: out.trim() }
  } catch (err) {
    const e = err as { status: number; stderr: string }
    return { status: e.status, out: e.stderr.trim() }
  }
}

describe('removals by whoever runs the host', () => {
  test('an entry, a file and a conversation removed, each kept from coming back; a folder stopped, which can still take down and leave', async () => {
    const dataDir = scratch()
    const host = await startHost({ dataDir })
    try {
      const f = await folderOf(random(32), 'removals/a')
      const t = Date.now()
      const photo = random(600)
      const joined = await first(f, [host.origin], t)
      const listing = entry(f.writer, 'listing/a', body('a'), t + 1, [fileOf(photo, 'image/png')])
      const other = entry(f.writer, 'listing/b', body('b'), t + 1)
      assert.ok((await post(host.url, '/v1/entries', Buffer.concat([joined.bytes, listing.bytes, other.bytes]))).every((r) => r.ok))
      assert.equal((await put(host.url, photo, 'image/png')).status, 200)

      // A file: no longer served, and its bytes never taken again.
      assert.deepEqual(remove(dataDir, 'file', sha256Hex(photo)), { status: 0, out: 'removed; its bytes go at the next sweep, and are kept from coming back' })
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(photo)}`)).status, 404)
      assert.equal((await put(host.url, photo, 'image/png')).answer.error, 'refused')

      // An entry: gone from the folder, and refused if it comes again.
      assert.deepEqual(remove(dataDir, 'entry', listing.id), { status: 0, out: 'removed, and kept from coming back' })
      const paths = async () => (await read(host.url, '/v1/folder', { folder: f.id })).bytes.length
      const before = await paths()
      assert.deepEqual((await post(host.url, '/v1/entries', listing.bytes)).map((r) => [r.ok, r.error, r.message]), [[false, 'refused', 'removed here by whoever runs this host']])
      assert.equal(await paths(), before)

      // A folder stopped: a write refused with its own code; taking an entry down and leaving are taken.
      assert.equal(remove(dataDir, 'stop', f.id).status, 0)
      const refused = await post(host.url, '/v1/entries', entry(f.writer, 'listing/c', body('c'), t + 2).bytes)
      assert.deepEqual(refused.map((r) => [r.ok, r.error]), [[false, 'stopped']])
      assert.deepEqual((await post(host.url, '/v1/entries', entry(f.writer, 'listing/b', null, t + 2).bytes)).map((r) => r.ok), [true], 'a delete')
      assert.equal(remove(dataDir, 'unstop', f.id).status, 0)
      assert.deepEqual((await post(host.url, '/v1/entries', entry(f.writer, 'listing/c', body('c'), t + 3).bytes)).map((r) => r.ok), [true], 'let write again')
      assert.equal(remove(dataDir, 'stop', f.id).status, 0)
      const left = await profile(f, { ...f.body, hosts: ['https://elsewhere.example'] }, t + 4)
      assert.deepEqual((await post(host.url, '/v1/entries', left.bytes)).map((r) => r.ok), [true], 'leaving, never refused')

      // A conversation: its items gone, and no item taken there again.
      const b = await folderOf(random(32), 'removals/b')
      assert.ok((await post(host.url, '/v1/entries', (await first(b, [host.origin], t)).bytes)).every((r) => r.ok))
      const item = await startItem(b.writer, newKey(), host.origin, [b.id], t + 1)
      const address = item.fields.address
      assert.deepEqual((await post(host.url, '/v1/items', item.bytes)).map((r) => r.ok), [true])
      assert.deepEqual(remove(dataDir, 'conversation', address), { status: 0, out: '1 items deleted; no item is taken there again' })
      assert.equal((await read(host.url, '/v1/conversation', { address })).bytes.length, 0)
      assert.deepEqual((await post(host.url, '/v1/items', item.bytes)).map((r) => [r.ok, r.error]), [[false, 'refused']])

      // A profile entry removed takes its folder, as a delete at profile would.
      const c = await folderOf(random(32), 'removals/c')
      const joinedC = await first(c, [host.origin], t)
      assert.ok((await post(host.url, '/v1/entries', Buffer.concat([joinedC.bytes, entry(c.writer, 'listing/a', body('a'), t + 1).bytes]))).every((r) => r.ok))
      assert.equal(remove(dataDir, 'entry', joinedC.id).status, 0)
      assert.equal((await read(host.url, '/v1/folder', { folder: c.id })).bytes.length, 0, 'nothing of it held')
    } finally {
      await host.close()
    }
  })

  test('the command takes only what it names, in its one spelling', () => {
    const dataDir = scratch()
    for (const args of [[], ['entry'], ['drop', 'x'], ['entry', 'x'], ['file', 'ABC'], ['stop', 'not-a-folder']]) assert.equal(remove(dataDir, ...args).status, 2, args.join(' '))
  })
})
