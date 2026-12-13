// What the host keeps: all of it across a restart; only what counts, the rest gone from the
// database file's bytes and from the disk or bucket; the same as the standard's own test host after
// any sequence of writes, knocks, flags and removes, leaving and coming back included; and a copy of
// its database taken mid-write opens.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { type Entry, type ProfileBody, endKey, entry, fileOf, hostsOf, isDelete, profileEntry, readAll, readEntry } from '@foundationforest/hosts'
import { flagsFor, knock, listRequest, removeRequest, startItem } from '@foundationforest/conversations'
import { TestHost } from '@foundationforest/conversations/test-host'
import { CHOICES } from '../src/choices.ts'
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
      const list = await fetch(`${host.url}/v1/knocks/list`, { method: 'POST', body: new Uint8Array(listed.bytes) })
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
      const start = await startItem(a.writer, key, ORIGIN, [a.id, b.id], t + 3)
      conversation = start.fields.address
      assert.ok((await post(host.url, '/v1/items', start.bytes))[0]!.ok)
      const k = await knock(key, ORIGIN, pb)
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
        const k = await knock(newConversationKey(), ORIGIN, host.store.profile(a.id)!.entry)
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

  test('leaving: a profile entry that no longer names this host drops the folder’s entries, the files only they named and its knocks; that profile entry and its closed ids stay; a first one naming only others is refused', async () => {
    const host = new Host({ dataDir: scratch(), origin: ORIGIN })
    await host.listen()
    try {
      const seed = crypto.getRandomValues(new Uint8Array(32))
      const [a, b, c] = await Promise.all(['leave/a', 'leave/b', 'leave/c'].map((label) => folderOf(seed, label)))
      const [own, shared] = [crypto.getRandomValues(new Uint8Array(300)), crypto.getRandomValues(new Uint8Array(400))]
      const t = Date.now()
      const here = await first(a, [ORIGIN], t)
      const named = a.body
      const x = entry(a.writer, 'listing/x', body('x'), t + 1, [fileOf(own, 'image/png'), fileOf(shared, 'image/png')])
      const y = entry(b.writer, 'listing/y', body('y'), t + 1, [fileOf(shared, 'image/png')])
      assert.ok((await post(host.url, '/v1/entries', Buffer.concat([here.bytes, (await first(b, [ORIGIN], t)).bytes, x.bytes, y.bytes]))).every((r) => r.ok))
      for (const bytes of [own, shared]) assert.equal((await put(host.url, bytes, 'image/png')).status, 200)
      // Two ids closed, one of a knock held here and one never held; and one knock left live.
      const [held, never, live] = [newConversationKey(), newConversationKey(), newConversationKey()]
      for (const key of [held, live]) assert.ok((await post(host.url, '/v1/knocks', (await knock(key, ORIGIN, here)).bytes))[0]!.ok)
      for (const key of [held, never]) {
        const remove = removeRequest(a.writer, (await flagsFor(key, [a.id]))[0]!.knock, Date.now()).bytes
        assert.equal((await fetch(`${host.url}/v1/knocks/remove`, { method: 'POST', body: new Uint8Array(remove) })).status, 200)
      }
      const closed = () => (host.store.db.prepare('SELECT count(*) AS n FROM closed WHERE folder = ?').get(a.id) as { n: number }).n

      const away = await profile(a, { ...named, hosts: ['https://elsewhere.example'] }, t + 2)
      assert.ok((await post(host.url, '/v1/entries', away.bytes))[0]!.ok)
      await host.idle()
      assert.deepEqual(ids(host.store.entries(0, ALL_ROWS, a.id).entries), [away.id], 'only the profile entry that left')
      assert.equal(host.store.knocks(a.id, 0, ALL_ROWS).knocks.length, 0, 'no knock')
      assert.equal(closed(), 2, 'its closed ids stay')
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(own)}`)).status, 404, 'a file only it named')
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(shared)}`)).status, 200, 'a file another folder names')
      // A folder not held: its entries, knocks and lists are elsewhere.
      assert.equal((await post(host.url, '/v1/entries', entry(a.writer, 'listing/z', body('z'), t + 3).bytes))[0]!.error, 'elsewhere')
      assert.equal((await post(host.url, '/v1/knocks', (await knock(newConversationKey(), ORIGIN, here)).bytes))[0]!.error, 'elsewhere')
      const list = await fetch(`${host.url}/v1/knocks/list`, { method: 'POST', body: new Uint8Array(listRequest(a.writer, Date.now()).bytes) })
      assert.deepEqual([list.status, ((await list.json()) as { error: string }).error], [400, 'elsewhere'])

      const [refused] = await post(host.url, '/v1/entries', (await first(c, ['https://elsewhere.example'], t)).bytes)
      assert.deepEqual([refused!.ok, refused!.error], [false, 'refused'], 'a first profile entry naming only another host')
      assert.equal(host.store.profile(c.id), undefined, 'and nothing of it kept')

      // Back: held again, with only its profile entry, and its ids still closed.
      const back = await profile(a, named, t + 4)
      assert.ok((await post(host.url, '/v1/entries', back.bytes))[0]!.ok)
      assert.deepEqual(ids(host.store.entries(0, ALL_ROWS, a.id).entries), [back.id])
      for (const key of [held, never]) assert.equal((await post(host.url, '/v1/knocks', (await knock(key, ORIGIN, back)).bytes))[0]!.error, 'closed')
    } finally {
      await host.close()
    }
  })

  test('closed ids: of knocks it held, every one for good; of ids it never held, the latest `maxClosed` a folder', async () => {
    const host = new Host({ dataDir: scratch(), origin: ORIGIN, choices: { ...CHOICES, maxClosed: 2 } })
    await host.listen()
    try {
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'closed/a')
      const p = await first(f, [ORIGIN], Date.now())
      assert.ok((await post(host.url, '/v1/entries', p.bytes))[0]!.ok)
      const remove = async (key: Uint8Array) => {
        const bytes = removeRequest(f.writer, (await flagsFor(key, [f.id]))[0]!.knock, Date.now()).bytes
        assert.equal((await fetch(`${host.url}/v1/knocks/remove`, { method: 'POST', body: new Uint8Array(bytes) })).status, 200)
      }
      const left = async (key: Uint8Array) => (await post(host.url, '/v1/knocks', (await knock(key, ORIGIN, p)).bytes))[0]!
      const held = newConversationKey()
      assert.ok((await left(held)).ok)
      await remove(held)
      const never = [newConversationKey(), newConversationKey(), newConversationKey()]
      for (const key of never) await remove(key)
      // The first is removed again, so it counts as removed now: the latest two are the third and the first.
      await remove(never[0]!)
      assert.equal((await left(held)).error, 'closed', 'a knock it held: closed for good')
      assert.equal((await left(never[1]!)).ok, true, 'past the latest two of ids it never held: forgotten, and taken again')
      for (const key of [never[0]!, never[2]!]) assert.equal((await left(key)).error, 'closed', 'the latest two')
    } finally {
      await host.close()
    }
  })

  test('a folder read with paths: what is at a path asked or under one, in order, page by page, as the standard’s own test host reads it, however many paths it asks', async () => {
    const ours = new Host({ dataDir: scratch(), origin: ORIGIN, choices: { ...CHOICES, pageCount: 2 } })
    const theirs = new TestHost({ origin: ORIGIN })
    await ours.listen()
    await theirs.listen()
    try {
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'paths/a')
      const t = Date.now()
      // Paths that share a start but are not under one another: `listing.x`, `listing-x` and `listings` are not under `listing`.
      const at = ['listing', 'listing/a', 'listing/a/b', 'listing/a/b/c', 'listing.x', 'listing-x', 'listings', 'about', 'a/listing', 'listing/ab']
      const sent = [await first(f, [ORIGIN], t), ...at.map((path, i) => entry(f.writer, path, body(path), t + 1 + i))]
      for (const url of [ours.url, theirs.url]) assert.ok((await post(url, '/v1/entries', Buffer.concat(sent.map((e) => e.bytes)))).every((r) => r.ok))
      const many = Array.from({ length: 1500 }, (_, i) => `q${i}`)
      for (const paths of [['listing'], ['listing/a'], ['listing/a/b/c'], ['listing', 'listing/a'], ['about', 'listing.x'], ['profile'], ['a'], ['nothing'], [...many, 'listing/a', 'listing/a'], many]) {
        const [mine, standard] = await Promise.all([ours.url, theirs.url].map(async (url) => (await readAll(url, { folder: f.id, paths })).entries.map((e) => e.fields.path)))
        const expected = ['profile', ...at].filter((p) => paths.some((asked) => p === asked || p.startsWith(`${asked}/`)))
        assert.deepEqual(mine, expected, `${paths.slice(-3).join(', ')}: this host`)
        assert.deepEqual(standard, expected, `${paths.slice(-3).join(', ')}: the standard's test host`)
      }
    } finally {
      await ours.close()
      await theirs.close()
    }
  })

  test('a folder read with paths looks at one row for each path asked and one for each entry it gives, however large the folder', () => {
    const store = new Store(join(scratch(), 'host.sqlite'))
    try {
      // Stand-ins for entries the host took: the store reads only their fields, id and bytes.
      const take = (path: string, time: number) => store.takeEntry({ id: path, bytes: new Uint8Array([time % 256]), fields: { folder: 'f', path, time, key: 'k' } } as unknown as Entry, true)
      store.tx(() => {
        for (let i = 0; i < 3000; i++) take(i % 2 ? `listing/${i}` : `review/a/${i}`, i)
        take('listing', 3000)
      })
      const page = { count: 10, bytes: 1e9 }
      const many = Array.from({ length: 1500 }, (_, i) => `q${i}`)
      for (const [paths, given] of [[['nothing'], 0], [many, 0], [['listing'], 10], [['review/a'], 10], [['listing', 'review', 'listing/1'], 10], [[...many, 'listing/2999'], 1]] as const) {
        const read = store.entries(0, page, 'f', [...paths])
        assert.equal(read.entries.length, given, paths.slice(-2).join(', '))
        assert.ok(store.looked <= 2 * paths.length + given, `${paths.slice(-2).join(', ')}: looked at ${store.looked} rows`)
      }
      // Page by page, the cursor moves on, and each page looks at no more than it gives.
      let after = 0
      let pages = 0
      for (;;) {
        const read = store.entries(after, page, 'f', ['listing'])
        if (read.entries.length === 0) break
        assert.ok(store.looked <= 2 + read.entries.length)
        after = read.cursor
        pages++
      }
      assert.equal(pages, Math.ceil(1501 / 10))
    } finally {
      store.close()
    }
  })

  test('the same as the standard’s own test host after any sequence of writes, leaving and coming back included: entries, files named, knocks, flags, lists and removes', async () => {
    let t = Date.now()
    const now = () => t
    const ours = new Host({ dataDir: scratch(), origin: ORIGIN, now })
    const theirs = new TestHost({ now, origin: ORIGIN })
    await ours.listen()
    await theirs.listen()
    try {
      await sequence()
    } finally {
      await ours.close()
      await theirs.close()
    }

    async function sequence() {
    // A small seeded random, so a failure comes back the same.
    let state = 0x5eed
    const random = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
    const names = [1, 2, 3].map((n) => fileOf(new Uint8Array([n]), 'image/png'))
    const conversations = [newConversationKey(), newConversationKey(), newConversationKey()]

    const seed = crypto.getRandomValues(new Uint8Array(32))
    type Keyed = { writer: Folder['writer']; end?: number; listed: boolean }
    type Held = { f: Folder; keys: Keyed[]; deleted: boolean; started: boolean; profile?: Entry }
    const folders: Held[] = []
    for (const label of ['same/a', 'same/b', 'same/c']) {
      const f = await folderOf(seed, label)
      folders.push({ f, keys: [{ writer: f.writer, listed: true }, { ...(await newKey(f)), listed: false }], deleted: false, started: false })
    }
    const sent: Entry[] = []
    // What the sequence came to, so the test shows it reached each case.
    const seen = new Set<string>()
    let heldBefore = 0
    let lastTaken: Entry | undefined
    let lastKnock: Uint8Array | undefined
    const outcome = (r: { ok: boolean; error?: string; message?: string }) => [r.ok, r.error ?? null, r.message === 'already here']
    const note = (r: { ok: boolean; error?: string; message?: string }, what: string) => seen.add(r.message === 'already here' ? `${what} already here` : r.error ? `${what} ${r.error}` : `${what} ok`)
    /** Both hold the same for every folder: its entries, the files they name, its knocks as a list from the start serves them. */
    const same = async (what: string) => {
      for (const { f } of folders) {
        assert.deepEqual(ids(ours.store.entries(0, ALL_ROWS, f.id).entries).sort(), theirs.held(f.id).map((x) => x.id).sort(), `${what}: what the folder holds`)
        const writer = folders.find((x) => x.f === f)!.keys.find((k) => k.listed && k.end === undefined)?.writer
        if (!writer) continue
        const list = listRequest(writer, t).bytes
        const [a, b] = await Promise.all([ours.url, theirs.url].map((url) => fetch(`${url}/v1/knocks/list`, { method: 'POST', body: new Uint8Array(list) })))
        const [x, y] = [Buffer.from(await a!.arrayBuffer()), Buffer.from(await b!.arrayBuffer())]
        assert.deepEqual([a!.status, a!.headers.get('forest-cursor'), x.toString('base64')], [b!.status, b!.headers.get('forest-cursor'), y.toString('base64')], `${what}: the knock list`)
      }
      const named = (ours.store.db.prepare('SELECT DISTINCT sha256 FROM names WHERE entry IS NOT NULL ORDER BY sha256').all() as Array<{ sha256: string }>).map((r) => r.sha256)
      const theirsNamed = [...new Set(folders.flatMap(({ f }) => (theirs.holds(f.id) ? theirs.held(f.id) : []).filter((x) => !isDelete(x)).flatMap((x) => (x.fields.files ?? []).map((n) => n.sha256))))].sort()
      assert.deepEqual(named, theirsNamed, `${what}: the files named`)
    }
    const both = async (e: Entry, what: string) => {
      sent.push(e)
      const x = folders.find((h) => h.f.id === e.fields.folder)!
      const [mine] = ours.accept(e.bytes)
      // This host's own choice: a folder's first profile entry only when it names this host. The
      // standard's test host takes any; so this one is not sent to it.
      if (e.fields.path === 'profile' && !x.started && !hostsOf(e.fields.body).includes(ORIGIN)) {
        assert.deepEqual(outcome(mine!), [false, 'refused', false], `${what}: a first profile entry that does not name this host`)
        seen.add('first elsewhere refused')
        return
      }
      // And, of a folder it does not hold, only a delete at profile or a profile entry that names this
      // host. Checks the standard's test host also runs may answer first.
      if (e.fields.path === 'profile' && !theirs.holds(e.fields.folder) && !isDelete(e) && !hostsOf(e.fields.body).includes(ORIGIN)) {
        assert.ok(!mine!.ok || mine!.message === 'already here', `${what}: another profile entry of a folder this host does not hold: ${JSON.stringify(mine)}`)
        if (mine!.error === 'refused') {
          seen.add('away refused')
          return
        }
      }
      const [theirsOne] = await theirs.accept(e.bytes)
      assert.deepEqual(outcome(mine!), outcome(theirsOne!), `${what}: ${JSON.stringify(mine)} against ${JSON.stringify(theirsOne)}`)
      note(mine!, 'entry')
      if (mine!.ok && e.fields.path === 'profile') {
        x.started = true
        if (!isDelete(e)) x.profile = e
        if (!hostsOf(e.fields.body).includes(ORIGIN)) seen.add(isDelete(e) ? 'deleted' : 'left')
        else if (theirs.holds(e.fields.folder) && sent.some((s) => s !== e && s.fields.folder === e.fields.folder && s.fields.path === 'profile' && !hostsOf(s.fields.body).includes(ORIGIN))) seen.add('came back')
      }
      if (mine!.ok) lastTaken = e
      const count = ours.store.db.prepare('SELECT count(*) AS n FROM entries').get()!.n as number
      if (mine!.ok && count <= heldBefore && mine!.message !== 'already here') seen.add('dropped')
      heldBefore = count
      await same(what)
    }

    for (const x of folders.slice(0, 2)) await both(await first(x.f, [ORIGIN], t), 'a first profile entry')
    for (let step = 0; step < 160; step++) {
      t += 1 + Math.floor(random() * 2_000)
      const x = pick(folders)
      const r = random()
      if (!x.started) {
        // Its first profile entry: at times one naming only another host, which this host refuses.
        await both(await first(x.f, random() < 0.5 ? ['https://elsewhere.example'] : [ORIGIN], t), `step ${step}: a first profile entry`)
      } else if (r < 0.4) {
        const k = pick(x.keys)
        const time = random() < 0.08 ? t - 100_000 : random() < 0.08 ? t + 700_000 : t + Math.floor(random() * 6_000) - 3_000
        const deletes = random() < 0.2
        const files = !deletes && random() < 0.3 ? [pick(names)] : undefined
        await both(entry(k.writer, pick(['listing/a', 'listing/b', 'about', 'about/more']), deletes ? null : body(`step ${step}`), time, files), `step ${step}: an entry`)
      } else if (r < 0.45 && sent.length) {
        await both(random() < 0.5 && lastTaken ? lastTaken : pick(sent), `step ${step}: an entry sent again`)
      } else if (r < 0.7 && x.profile) {
        // Knocks, flags and removes, for this folder, from a few conversations.
        const key = pick(conversations)
        const kind = random()
        const flag = async () => {
          const flags = await flagsFor(key, [x.f.id])
          const [mine] = ours.raiseFlags(flags)
          const [theirsOne] = await theirs.raiseFlags(flags)
          assert.deepEqual(outcome(mine!), outcome(theirsOne!), `step ${step}: a flag: ${JSON.stringify(mine)} against ${JSON.stringify(theirsOne)}`)
          note(mine!, 'flag')
        }
        if (kind < 0.45) {
          // At times the last knock again.
          const bytes = lastKnock && random() < 0.25 ? lastKnock : (await knock(key, ORIGIN, x.profile)).bytes
          lastKnock = bytes
          const [mine] = ours.leaveKnocks(bytes)
          const [theirsOne] = await theirs.leaveKnocks(bytes)
          assert.deepEqual(outcome(mine!), outcome(theirsOne!), `step ${step}: a knock: ${JSON.stringify(mine)} against ${JSON.stringify(theirsOne)}`)
          note(mine!, 'knock')
          // At times its flag at once, a little later by the clock.
          if (mine!.ok && random() < 0.5) {
            t += 1
            await flag()
          }
        } else if (kind < 0.7) {
          await flag()
        } else {
          const writer = pick(x.keys).writer
          const id = (await flagsFor(key, [x.f.id]))[0]!.knock
          const remove = removeRequest(writer, id, t).bytes
          const answers = await Promise.all([ours.url, theirs.url].map(async (url) => {
            const res = await fetch(`${url}/v1/knocks/remove`, { method: 'POST', body: new Uint8Array(remove) })
            return [res.status, outcome((await res.json()) as { ok: boolean })]
          }))
          assert.deepEqual(answers[0], answers[1], `step ${step}: a remove`)
          seen.add(`remove ${answers[0]![0]}`)
          // The same conversation knocks and flags again, on its closed id.
          if (answers[0]![0] === 200) {
            const again = (await knock(key, ORIGIN, x.profile)).bytes
            const [mine] = ours.leaveKnocks(again)
            const [theirsOne] = await theirs.leaveKnocks(again)
            assert.deepEqual(outcome(mine!), outcome(theirsOne!), `step ${step}: a knock after a remove`)
            note(mine!, 'knock')
            await flag()
          }
        }
        await same(`step ${step}`)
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
        } else if (change < 0.5) {
          const live = x.keys.filter((k) => k.listed && k.end === undefined)
          if (!live.length) continue
          const k = pick(live)
          k.end = t - Math.floor(random() * 5_000)
          await both(await profile(x.f, (await endKey(x.f.main.secret, was, k.writer.id, k.end)) as ProfileBody, t), `step ${step}: a key ended`)
        } else if (change < 0.7) {
          const k = await newKey(x.f)
          x.keys.push({ writer: k.writer, listed: true })
          await both(await profile(x.f, { ...was, keys: [...(was.keys ?? []), k.listed] }, t), `step ${step}: a key added`)
        } else if (change < 0.9) {
          // Leaving, to another host, and coming back.
          await both(await profile(x.f, { ...was, hosts: (was.hosts as string[]).includes(ORIGIN) ? ['https://elsewhere.example'] : [ORIGIN] }, t), `step ${step}: hosts changed`)
        } else {
          await both(pick(sent.filter((e) => e.fields.folder === x.f.id && e.fields.path === 'profile')), `step ${step}: an earlier profile entry sent again`)
        }
      }
    }
    const reached = ['entry ok', 'entry already here', 'entry older', 'entry backward', 'entry unlisted', 'entry elsewhere', 'entry future', 'dropped', 'left', 'came back', 'deleted', 'first elsewhere refused', 'away refused', 'knock ok', 'knock already here', 'knock elsewhere', 'knock closed', 'flag ok', 'flag unknown', 'flag closed', 'remove 200', 'remove 400']
    for (const outcome of reached) assert.ok(seen.has(outcome), `the sequence reached ${outcome}: ${[...seen].join(', ')}`)
    // And the feed, in the order taken.
    assert.deepEqual(ids(ours.store.entries(0, ALL_ROWS).entries), theirs.read().entries.map((e) => e.id))
    }
  })

  test('a folder’s profile entry is read once while it is the one held: a newer one, or one rolled back, is read again', async () => {
    const host = new Host({ dataDir: scratch(), origin: ORIGIN })
    await host.listen()
    try {
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'keep/profiles')
      const t = Date.now()
      const p = await first(f, [ORIGIN], t)
      assert.ok((await post(host.url, '/v1/entries', p.bytes))[0]!.ok)
      const read = host.store.profile(f.id)!
      assert.equal(host.store.profile(f.id), read, 'kept, not read again')
      assert.equal(read.entry.id, p.id)
      // A newer one taken: that one is read.
      const newer = await profile(f, { ...f.body!, label: 'keep/profiles again' }, t + 1)
      assert.ok((await post(host.url, '/v1/entries', newer.bytes))[0]!.ok)
      assert.equal(host.store.profile(f.id)!.entry.id, newer.id)
      // One taken inside a write that is rolled back: read while it lasts, then the one held again.
      const rolled = await profile(f, { ...f.body!, label: 'keep/profiles rolled back' }, t + 2)
      assert.throws(() =>
        host.store.tx(() => {
          host.accept(rolled.bytes)
          assert.equal(host.store.profile(f.id)!.entry.id, rolled.id)
          throw new Error('rolled back')
        }),
      /rolled back/)
      assert.equal(host.store.profile(f.id)!.entry.id, newer.id)
    } finally {
      await host.close()
    }
  })

  test('profile entries kept in memory stay under profilesKept: past it, the least lately read goes first', async () => {
    const t = Date.now()
    const folders = await Promise.all(['a', 'b', 'c'].map((l) => folderOf(crypto.getRandomValues(new Uint8Array(32)), `keep/cap-${l}`)))
    const entries = await Promise.all(folders.map((f) => first(f, [ORIGIN], t)))
    // Room for two of them, not three.
    const room = entries[0]!.bytes.length + entries[1]!.bytes.length + Math.min(...entries.map((e) => e.bytes.length)) - 1
    const host = new Host({ dataDir: scratch(), origin: ORIGIN, choices: { ...CHOICES, profilesKept: room } })
    await host.listen()
    try {
      for (const e of entries) assert.ok((await post(host.url, '/v1/entries', e.bytes))[0]!.ok)
      const [a, b, c] = folders.map((f) => f.id)
      const readA = host.store.profile(a!)!
      const readB = host.store.profile(b!)!
      assert.equal(host.store.profile(a!), readA, 'a read again: now b is the least lately read')
      host.store.profile(c!)
      assert.equal(host.store.profile(a!), readA, 'a stays')
      assert.notEqual(host.store.profile(b!), readB, 'b went, and is read again')
    } finally {
      await host.close()
    }
  })

  test('a copy of the database taken in the middle of a write opens, as it was before the write', () => {
    const dir = scratch()
    const file = join(dir, 'host.sqlite')
    const store = new Store(file)
    store.removeKnock('folder', 'kept', CHOICES.maxClosed)
    // A small cache, so the write spills to the file before it commits.
    store.db.exec('PRAGMA cache_size = 2')
    const copy = scratch()
    store.tx(() => {
      for (let i = 0; i < 3_000; i++) store.removeKnock('folder', `knock ${i} ${'x'.repeat(100)}`, 10_000)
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

  test('a database in an older layout of this host is refused, saying so, and left as it is', () => {
    const file = join(scratch(), 'host.sqlite')
    const older = new Store(file)
    older.db.exec('PRAGMA user_version = 3')
    older.close()
    const before = readFileSync(file)
    assert.throws(() => new Store(file), /host\.sqlite is this host's database in an older layout \(version 3\), which this version does not read: refused and left as it is\. To start empty, move it away, or delete it/)
    assert.deepEqual(readFileSync(file), before)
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
