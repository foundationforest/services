// Removals by whoever runs the host: the command run by hand beside the running host, on its own
// file, and what the host then serves and takes (README.md, Removals).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { describe, test } from 'node:test'
import { startItem } from '@foundationforest/conversations'
import { entry, fileOf } from '@foundationforest/hosts'
import { newKey } from '@foundationforest/keys'
import { CHOICES, FREE, type Hooks } from '../src/choices.ts'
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

  test('a file removed while its upload is under way is not kept, though another entry names it meanwhile', async () => {
    const dataDir = scratch()
    const host = await startHost({ dataDir })
    try {
      const f = await folderOf(random(32), 'removals/upload')
      const t = Date.now()
      const photo = random(600)
      const sha256 = sha256Hex(photo)
      const named = (path: string, time: number) => entry(f.writer, path, body(path), time, [fileOf(photo, 'image/png')]).bytes
      assert.ok((await post(host.url, '/v1/entries', Buffer.concat([(await first(f, [host.origin], t)).bytes, named('listing/a', t + 1)]))).every((r) => r.ok))
      // The bytes' write held until the removal lands and another entry names them again.
      const write = host.files.put.bind(host.files)
      let writing!: () => void
      let go!: () => void
      const started = new Promise<void>((resolve) => (writing = resolve))
      const held = new Promise<void>((resolve) => (go = resolve))
      host.files.put = async (...args) => {
        writing()
        await held
        return write(...args)
      }
      const upload = put(host.url, photo, 'image/png')
      await started
      assert.equal(remove(dataDir, 'file', sha256).status, 0)
      assert.deepEqual((await post(host.url, '/v1/entries', named('listing/b', t + 2))).map((r) => r.ok), [true], 'named again')
      go()
      assert.deepEqual((await upload).answer.error, 'refused')
      await host.idle()
      assert.equal(host.store.file(sha256), undefined)
      assert.equal((await read(host.url, `/v1/files/${sha256}`)).status, 404)
    } finally {
      await host.close()
    }
  })

  test('leaving, up to the profile entry held and a full list of hosts, is never refused and never put to the hook, at any size; a stopped folder writes no larger one', async () => {
    let open = true
    const hooks: Hooks = { ...FREE, entry: () => (open ? { take: true } : { take: false, reason: 'no credits' }) }
    const choices = { ...CHOICES }
    const host = await startHost({ hooks, choices })
    try {
      const t = Date.now()
      const room = CHOICES.leavingRoom
      const [f, g] = await Promise.all([folderOf(random(32), 'removals/f'), folderOf(random(32), 'removals/g')])
      const [joinedF, joinedG] = [await first(f, [host.origin], t), await first(g, [host.origin], t)]
      assert.ok((await post(host.url, '/v1/entries', Buffer.concat([joinedF.bytes, joinedG.bytes]))).every((r) => r.ok))
      const [hereF, hereG] = [f.body, g.body]
      /** Leaving, padded with a field of its own to exactly `size` bytes. */
      const leaving = async (folder: typeof f, here: typeof hereF, size: number, time: number) => {
        const at = (n: number) => profile(folder, { ...here, hosts: ['https://elsewhere.example'], about: 'x'.repeat(n) }, time)
        const e = await at(size - (await at(0)).bytes.length)
        assert.equal(e.bytes.length, size)
        return e
      }
      const results = async (bytes: Uint8Array) => (await post(host.url, '/v1/entries', bytes)).map((r) => r.ok || r.error)
      open = false
      host.store.stop(f.id)

      // A folder not stopped, its hook refusing everything: above the bound it is asked, and refused;
      // at the bound it is taken unasked.
      assert.deepEqual(await results((await leaving(g, hereG, joinedG.bytes.length + room + 1, t + 1)).bytes), ['refused'])
      assert.deepEqual(await results((await leaving(g, hereG, joinedG.bytes.length + room, t + 2)).bytes), [true])

      // A stopped folder: above the bound, stopped, so nothing it adds goes in.
      assert.deepEqual(await results((await leaving(f, hereF, joinedF.bytes.length + room + 1, t + 1)).bytes), ['stopped'])
      // Its profile entry at the largest entry this host takes: leaving to a full list of hosts is larger, and taken.
      choices.maxEntry = joinedF.bytes.length
      const away = await profile(f, { ...hereF, hosts: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `https://${'a'.repeat(60)}-${i}.example.org`) }, t + 2)
      assert.ok(away.bytes.length > choices.maxEntry && away.bytes.length <= joinedF.bytes.length + room)
      assert.deepEqual(await results(away.bytes), [true])
      assert.equal(host.store.profile(f.id)?.entry.id, away.id)
    } finally {
      await host.close()
    }
  })

  test('the command takes only what it names, in its one spelling', () => {
    const dataDir = scratch()
    for (const args of [[], ['entry'], ['drop', 'x'], ['entry', 'x'], ['file', 'ABC'], ['stop', 'not-a-folder']]) assert.equal(remove(dataDir, ...args).status, 2, args.join(' '))
  })
})
