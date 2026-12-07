// What the host keeps: all of it across a restart; only what counts, the rest gone from the
// database file's bytes and from the disk or bucket; the same entries as the standard's own test
// host after any sequence of writes; and a copy of its database taken mid-write opens.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { type Entry, type ProfileBody, endKey, entry, fileOf, isDelete, knock, listRequest, profileEntry, readEntry, startItem } from '@foundationforest/hosts'
import { Host } from '../src/host.ts'
import { Store } from '../src/store.ts'
import { CREDENTIALS, type S3Stub, s3Stub } from './s3.ts'
import { type Folder, body, first, folderOf, newKey, post, profile, put, read, scratch } from './world.ts'

const ORIGIN = 'http://127.0.0.1:9'
const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const ids = (bytes: Uint8Array[]) => bytes.map((b) => readEntry(b).id)
/** Whether `needle` stands anywhere in `haystack`. */
const holds = (haystack: Uint8Array, needle: Uint8Array) => Buffer.from(haystack).indexOf(Buffer.from(needle)) !== -1
const ALL_ROWS = { count: 1e9, bytes: 1e12 }

describe('what the host keeps', () => {
  test('everything, across a restart: entries, files, conversations, knocks and flags, byte for byte', async () => {
    const dataDir = scratch()
    const seed = crypto.getRandomValues(new Uint8Array(32))
    const [a, b] = [await folderOf(seed, 'keep/a'), await folderOf(seed, 'keep/b')]
    const photo = crypto.getRandomValues(new Uint8Array(500))
    const reads = async (host: Host) => {
      const out = [
        await read(host.url, '/v1/entries?after=0'),
        await read(host.url, '/v1/folder', { folder: a.id }),
        await read(host.url, '/v1/folder', { folder: a.id, paths: ['listing'], after: 1 }),
        await read(host.url, '/v1/conversation', { address: conversation }),
        await read(host.url, `/v1/files/${sha256Hex(photo)}`),
      ]
      // A list request is dated: one made now serves both reads.
      const list = await fetch(`${host.url}/v1/knocks/list?after=0`, { method: 'POST', body: new Uint8Array(listed.bytes) })
      return [...out.map((r) => [r.status, r.cursor, Buffer.from(r.bytes).toString('base64')]), [list.status, list.headers.get('forest-cursor'), Buffer.from(await list.arrayBuffer()).toString('base64')]]
    }
    let conversation = ''
    let listed: { bytes: Uint8Array } = { bytes: new Uint8Array() }

    let host = new Host({ dataDir, origin: ORIGIN })
    await host.listen()
    let before: unknown[]
    try {
      const t = Date.now()
      const pa = await first(a, [ORIGIN], t)
      const pb = await first(b, [ORIGIN], t)
      const results = await post(host.url, '/v1/entries', Buffer.concat([pa.bytes, pb.bytes, entry(a.writer, 'listing/one', body('one'), t + 1, [fileOf(photo, 'image/png')]).bytes, entry(a.writer, 'about', body('about'), t + 2).bytes]))
      assert.ok(results.every((r) => r.ok), JSON.stringify(results))
      assert.equal((await put(host.url, photo, 'image/png')).status, 200)
      const key = newConversationKey()
      const start = await startItem(a.writer, key, [a.id, b.id], t + 3)
      conversation = start.fields.address
      assert.ok((await post(host.url, '/v1/items', start.bytes))[0]!.ok)
      const k = await knock(a.writer, key, ORIGIN, pb, t + 4)
      assert.ok((await post(host.url, '/v1/knocks', k.bytes))[0]!.ok)
      assert.ok((await post(host.url, '/v1/flags', JSON.stringify([{ to: b.id, knock: k.fields.knock }])))[0]!.ok)
      listed = listRequest(b.writer, Date.now())
      before = await reads(host)
    } finally {
      await host.close()
    }

    host = new Host({ dataDir, origin: ORIGIN })
    await host.listen()
    try {
      assert.deepEqual(await reads(host), before)
    } finally {
      await host.close()
    }
  })

  for (const where of ['disk', 'bucket'] as const) {
    test(`only what counts: a replaced entry, a deleted folder and their files are gone from the database file and the ${where}`, async () => {
      const dataDir = scratch()
      const s3: S3Stub | undefined = where === 'bucket' ? await s3Stub() : undefined
      const host = new Host({ dataDir, origin: ORIGIN, ...(s3 && { files: { kind: 's3' as const, endpoint: s3.url, bucket: 'forest', ...CREDENTIALS } }) })
      await host.listen()
      const held = async () => {
        const out: string[] = []
        for await (const name of host.files.list()) out.push(name)
        return out.sort()
      }
      const database = () => readFileSync(join(dataDir, 'host.sqlite'))
      try {
        const seed = crypto.getRandomValues(new Uint8Array(32))
        const a = await folderOf(seed, 'drop/a')
        const b = await folderOf(seed, 'drop/b')
        const [one, two] = [crypto.getRandomValues(new Uint8Array(300)), crypto.getRandomValues(new Uint8Array(400))]
        const t = Date.now()
        const pb = await first(b, [ORIGIN], t)
        const x = entry(a.writer, 'listing/x', body('x'), t + 1, [fileOf(one, 'image/png')])
        const y = entry(a.writer, 'listing/y', body('y'), t + 1, [fileOf(two, 'image/jpeg')])
        const results = await post(host.url, '/v1/entries', Buffer.concat([(await first(a, [ORIGIN], t)).bytes, pb.bytes, x.bytes, y.bytes]))
        assert.ok(results.every((r) => r.ok), JSON.stringify(results))
        assert.equal((await put(host.url, one, 'image/png')).status, 200)
        assert.equal((await put(host.url, two, 'image/jpeg')).status, 200)
        const k = await knock(b.writer, newConversationKey(), ORIGIN, (await host.store.profile(a.id))!.entry, t + 2)
        assert.ok((await post(host.url, '/v1/knocks', k.bytes))[0]!.ok)
        await host.idle()
        assert.deepEqual(await held(), [sha256Hex(one), sha256Hex(two)].sort())
        for (const e of [x, y]) assert.ok(holds(database(), e.signature.subarray(0, 64)))

        // x replaced, by an entry naming no file: x and its file go.
        assert.ok((await post(host.url, '/v1/entries', entry(a.writer, 'listing/x', body('x, again'), t + 5).bytes))[0]!.ok)
        await host.idle()
        assert.ok(!holds(database(), x.signature.subarray(0, 64)), 'x is gone from the database file')
        assert.ok(!holds(database(), Buffer.from(x.id)), 'and so is its id')
        assert.deepEqual(await held(), [sha256Hex(two)])
        assert.equal((await read(host.url, `/v1/files/${sha256Hex(one)}`)).status, 404)

        // a's folder deleted at its profile: y, its file, and the knock left for a go; the delete stays.
        const gone = profileEntry(a.main, null, t + 6)
        assert.ok((await post(host.url, '/v1/entries', gone.bytes))[0]!.ok)
        await host.idle()
        for (const e of [y]) assert.ok(!holds(database(), e.signature.subarray(0, 64)))
        assert.ok(!holds(database(), k.locked.subarray(0, 64)), 'the knock is gone from the database file')
        assert.deepEqual(await held(), [])
        assert.deepEqual(ids(host.store.entries(0, ALL_ROWS, a.id).entries), [gone.id])
        assert.ok(!existsSync(join(dataDir, 'host.sqlite-journal')), 'no journal outlives a write')
        if (where === 'disk') assert.deepEqual(readdirSync(join(dataDir, 'files')), [])
      } finally {
        await host.close()
        await s3?.close()
      }
    })
  }

  test('the same entries as the standard’s own test host, after any sequence of writes', async () => {
    // The standard's test host is no export of its package: loaded from its source, by a path the
    // type-check does not follow.
    const testHost = '../../standard-next/hosts/test/host.ts'
    const { TestHost } = (await import(testHost)) as { TestHost: new (o: { now: () => number; origin: string }) => { accept(bytes: Uint8Array): Promise<Array<{ ok: boolean; error?: string; message?: string }>>; held(folder: string): Entry[]; read(): { entries: Entry[] } } }
    let t = Date.now()
    const now = () => t
    const ours = new Host({ dataDir: scratch(), origin: ORIGIN, now })
    const theirs = new TestHost({ now, origin: ORIGIN })
    // A small seeded random, so a failure comes back the same.
    let state = 0x5eed
    const random = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
    const names = [1, 2, 3].map((n) => fileOf(new Uint8Array([n]), 'image/png'))

    const seed = crypto.getRandomValues(new Uint8Array(32))
    type Keyed = { writer: Folder['writer']; end?: number; listed: boolean }
    const folders: Array<{ f: Folder; keys: Keyed[]; deleted: boolean }> = []
    for (const label of ['same/a', 'same/b']) {
      const f = await folderOf(seed, label)
      folders.push({ f, keys: [{ writer: f.writer, listed: true }, { ...(await newKey(f)), listed: false }], deleted: false })
    }
    const sent: Entry[] = []
    // What the sequence came to, so the test shows it reached each case.
    const seen = new Set<string>()
    let heldBefore = 0
    let lastTaken: Entry | undefined
    const both = async (e: Entry, what: string) => {
      sent.push(e)
      const [mine] = ours.accept(e.bytes)
      const [theirsOne] = await theirs.accept(e.bytes)
      const outcome = (r: { ok: boolean; error?: string; message?: string }) => [r.ok, r.error ?? null, r.message === 'already here']
      assert.deepEqual(outcome(mine!), outcome(theirsOne!), `${what}: ${JSON.stringify(mine)} against ${JSON.stringify(theirsOne)}`)
      seen.add(mine!.message === 'already here' ? 'already here' : (mine!.error ?? 'ok'))
      if (mine!.ok) lastTaken = e
      const count = ours.store.db.prepare('SELECT count(*) AS n FROM entries').get()!.n as number
      if (mine!.ok && count <= heldBefore && mine!.message !== 'already here') seen.add('dropped')
      heldBefore = count
      for (const { f } of folders) {
        const held = ids(ours.store.entries(0, ALL_ROWS, f.id).entries).sort()
        assert.deepEqual(held, theirs.held(f.id).map((x) => x.id).sort(), `${what}: what the folder holds`)
      }
      const named = (ours.store.db.prepare('SELECT DISTINCT sha256 FROM names WHERE entry IS NOT NULL ORDER BY sha256').all() as Array<{ sha256: string }>).map((r) => r.sha256)
      const theirsNamed = [...new Set(folders.flatMap(({ f }) => theirs.held(f.id).filter((x) => !isDelete(x)).flatMap((x) => (x.fields.files ?? []).map((n) => n.sha256))))].sort()
      assert.deepEqual(named, theirsNamed, `${what}: the files named`)
    }

    for (const x of folders) await both(await first(x.f, [ORIGIN], t), 'a first profile entry')
    for (let step = 0; step < 70; step++) {
      t += 1 + Math.floor(random() * 2_000)
      const x = pick(folders)
      const r = random()
      if (r < 0.55) {
        const k = pick(x.keys)
        const time = random() < 0.08 ? t - 100_000 : random() < 0.08 ? t + 700_000 : t + Math.floor(random() * 6_000) - 3_000
        const deletes = random() < 0.2
        const files = !deletes && random() < 0.3 ? [pick(names)] : undefined
        await both(entry(k.writer, pick(['listing/a', 'listing/b', 'about', 'about/more']), deletes ? null : body(`step ${step}`), time, files), `step ${step}: an entry`)
      } else if (r < 0.62 && sent.length) {
        await both(random() < 0.5 && lastTaken ? lastTaken : pick(sent), `step ${step}: an entry sent again`)
      } else {
        const change = random()
        const was = x.f.body
        if (x.deleted || change < 0.08) {
          if (x.deleted) {
            const k = await newKey(x.f)
            x.f.writer = k.writer
            // A folder started again lists only its new key; the old ones still sign, unlisted.
            for (const old of x.keys) old.listed = false
            x.keys.push({ writer: k.writer, listed: true })
            x.deleted = false
            await both(await first(x.f, [ORIGIN], t), `step ${step}: a folder started again`)
          } else {
            x.deleted = true
            await both(profileEntry(x.f.main, null, t), `step ${step}: a delete at profile`)
          }
        } else if (change < 0.3) {
          await both(await profile(x.f, { ...was, start: t - Math.floor(random() * 4_000) }, t), `step ${step}: a later start`)
        } else if (change < 0.55) {
          const live = x.keys.filter((k) => k.listed && k.end === undefined)
          if (!live.length) continue
          const k = pick(live)
          k.end = t - Math.floor(random() * 5_000)
          await both(await profile(x.f, (await endKey(x.f.main.secret, was, k.writer.id, k.end)) as ProfileBody, t), `step ${step}: a key ended`)
        } else if (change < 0.8) {
          const k = await newKey(x.f)
          x.keys.push({ writer: k.writer, listed: true })
          await both(await profile(x.f, { ...was, keys: [...(was.keys ?? []), k.listed] }, t), `step ${step}: a key added`)
        } else if (change < 0.9) {
          await both(await profile(x.f, { ...was, hosts: random() < 0.5 ? ['https://elsewhere.example'] : [ORIGIN] }, t), `step ${step}: hosts changed`)
        } else {
          await both(pick(sent.filter((e) => e.fields.folder === x.f.id && e.fields.path === 'profile')), `step ${step}: an earlier profile entry sent again`)
        }
      }
    }
    for (const outcome of ['ok', 'already here', 'older', 'unlisted', 'elsewhere', 'future', 'dropped']) assert.ok(seen.has(outcome), `the sequence reached ${outcome}: ${[...seen].join(', ')}`)
    // And the feed, in the order taken.
    assert.deepEqual(ids(ours.store.entries(0, ALL_ROWS).entries), theirs.read().entries.map((e) => e.id))
    ours.store.close()
  })

  test('a copy of the database taken in the middle of a write opens, as it was before the write', () => {
    const dir = scratch()
    const file = join(dir, 'host.sqlite')
    const store = new Store(file)
    store.removeKnock('folder', 'kept')
    // A small cache, so the write spills to the file before it commits.
    store.db.exec('PRAGMA cache_size = 2')
    const copy = scratch()
    store.tx(() => {
      for (let i = 0; i < 3_000; i++) store.removeKnock('folder', `knock ${i} ${'x'.repeat(100)}`)
      assert.ok(existsSync(`${file}-journal`), 'a write in progress keeps a journal')
      copyFileSync(file, join(copy, 'host.sqlite'))
      copyFileSync(`${file}-journal`, join(copy, 'host.sqlite-journal'))
    })
    store.close()
    const opened = new Store(join(copy, 'host.sqlite'))
    try {
      assert.deepEqual(opened.db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check), ['ok'])
      assert.deepEqual(opened.db.prepare('SELECT knock FROM closed').all().map((r) => r.knock), ['kept'])
    } finally {
      opened.close()
    }
  })

  test('a database in any other layout is refused and left as it is', () => {
    const file = join(scratch(), 'host.sqlite')
    const other = new Store(file)
    other.db.exec('PRAGMA user_version = 7')
    other.close()
    const before = readFileSync(file)
    assert.throws(() => new Store(file), /not this host's database/)
    assert.deepEqual(readFileSync(file), before)
  })
})
