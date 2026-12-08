// Push pings, this host's own: registering a subscription, refused unless a key the folder lists with
// read-conversations and no end signed it here, now, for an endpoint at a known push service, a few
// a folder; a ping, an empty POST signed with the host's VAPID key, after the commit of a knock taken
// or a flag raised, at most one a folder a window and one more at its end; and the drops: a push
// service's gone, a key ended, a profile entry no longer naming this host, a delete. A stand-in push
// service, the fetch the host is given, takes the pings.

import assert from 'node:assert/strict'
import { createPublicKey, verify } from 'node:crypto'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { type Entry, type ProfileBody, endKey, profileEntry } from '@foundationforest/hosts'
import { knock } from '@foundationforest/conversations'
import { base64urlnopad as b64u } from '@scure/base'
import { HostSaid, PUSH_PATH, pushKey, pushRequest, registerPush } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import type { Host } from '../src/host.ts'
import { type Folder, first, folderOf, newKey, post, profile, scratch, startHost } from './world.ts'

const WINDOW_MS = 400
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const at = (n: number | string) => ({ endpoint: `https://push.example/send/${n}` })

/** A stand-in push service: every ping it is sent, what it answers each endpoint (201 unless set), and a look at each ping as it comes. */
function pushService() {
  const pings: { url: string; method: string; headers: Headers; body: unknown }[] = []
  const answers = new Map<string, number>()
  const service = {
    pings,
    answers,
    onPing: (_url: string) => {},
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      pings.push({ url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body })
      service.onPing(url)
      return new Response(null, { status: answers.get(url) ?? 201 })
    }) as typeof fetch,
  }
  return service
}

/** A host that pings the stand-in, with a short window, in a directory of its own. */
async function pushHost(service = pushService(), dataDir = scratch()) {
  const host = await startHost({ dataDir, choices: { ...CHOICES, pushSeconds: WINDOW_MS / 1000 }, pushes: { hosts: ['push.example', '.push.test'], fetch: service.fetch } })
  return { host, service, dataDir }
}

/** A folder at this host, its writer listed with every right: its first profile entry, taken. */
async function folderAt(host: Host, label = 'push/folder'): Promise<{ f: Folder; p: Entry }> {
  const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), label)
  const p = await first(f, [host.origin], Date.now())
  assert.ok((await post(host.url, '/v1/entries', p.bytes))[0]!.ok)
  return { f, p }
}

/** A profile entry for the folder with its body changed, taken: the entry. */
async function update(host: Host, f: Folder, body: ProfileBody): Promise<Entry> {
  const e = await profile(f, body, Date.now())
  const [r] = await post(host.url, '/v1/entries', e.bytes)
  assert.ok(r!.ok, `${r!.error}: ${r!.message}`)
  return e
}

/** The pushes table as it is on the disk, through a connection of its own: what has committed. */
function onDisk(dataDir: string) {
  const db = new DatabaseSync(join(dataDir, 'host.sqlite'), { readOnly: true })
  try {
    return {
      columns: (db.prepare('PRAGMA table_info(pushes)').all() as { name: string }[]).map((c) => c.name),
      rows: (db.prepare('SELECT folder, key, endpoint FROM pushes ORDER BY endpoint').all() as { folder: string; key: string; endpoint: string }[]).map((r) => ({ ...r })),
    }
  } finally {
    db.close()
  }
}

const refused = (status: number, code: string) => (err: unknown) => err instanceof HostSaid && err.status === status && err.code === code

describe('push pings', () => {
  test('registering: one subscription a folder and key, replaced and removed; only folder, key and endpoint kept', async () => {
    const { host, dataDir } = await pushHost()
    try {
      const { f } = await folderAt(host)
      const other = await newKey(f)
      await update(host, f, { ...f.body, keys: [...f.body.keys!, other.listed] })
      await registerPush(host.origin, f.writer, at(1))
      await registerPush(host.origin, other.writer, { ...at(2), expirationTime: null, keys: { p256dh: 'p', auth: 'a' } } as { endpoint: string })
      await registerPush(host.origin, f.writer, at(3))
      assert.deepEqual(onDisk(dataDir), {
        columns: ['folder', 'key', 'endpoint'],
        rows: [
          { folder: f.id, key: other.writer.id, endpoint: at(2).endpoint },
          { folder: f.id, key: f.writer.id, endpoint: at(3).endpoint },
        ],
      })
      await registerPush(host.origin, f.writer, null)
      assert.deepEqual(onDisk(dataDir).rows, [{ folder: f.id, key: other.writer.id, endpoint: at(2).endpoint }])
    } finally {
      await host.close()
    }
  })

  test('refused: a key without read-conversations, ended or unlisted; another host or an old time; an endpoint not at a known push service; one too many', async () => {
    const { host, dataDir } = await pushHost()
    try {
      const { f } = await folderAt(host)
      const writes = await newKey(f, ['read', 'write'])
      const ended = await newKey(f)
      const stranger = await newKey(f)
      await update(host, f, { ...f.body, keys: [...f.body.keys!, writes.listed, ended.listed] })
      await update(host, f, (await endKey(f.main.secret, f.body, ended.writer.id, Date.now())) as ProfileBody)
      for (const w of [writes.writer, ended.writer, stranger.writer]) await assert.rejects(registerPush(host.origin, w, at(1)), refused(403, 'not_signed'))

      const send = (body: object) => fetch(`${host.url}${PUSH_PATH}`, { method: 'POST', body: JSON.stringify(body) })
      const said = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error]
      assert.deepEqual(await said(await send(pushRequest('https://other.example', f.writer, at(1)))), [403, 'not_signed'], 'signed for another host')
      assert.deepEqual(await said(await send(pushRequest(host.origin, f.writer, at(1), Date.now() - 11 * 60_000))), [403, 'not_signed'], 'eleven minutes old')
      assert.deepEqual(await said(await send({ ...pushRequest(host.origin, f.writer, at(1)), subscription: at(2) })), [403, 'not_signed'], 'signed for another endpoint')
      assert.deepEqual(await said(await send({ folder: f.id, key: f.writer.id })), [400, 'bad_request'])
      assert.deepEqual(await said(await send({ ...pushRequest(host.origin, f.writer, at(1)), subscription: 'https://push.example/x' })), [400, 'bad_request'])

      for (const endpoint of ['https://evil.example/x', 'http://push.example/x', 'https://push.example:8443/x', 'https://me@push.example/x', 'https://PUSH.example/x', 'https://push.example/x#a', 'https://push.test/x', `https://push.example/${'x'.repeat(2048)}`]) {
        await assert.rejects(registerPush(host.origin, f.writer, { endpoint }), refused(400, 'push_service'), endpoint)
      }
      await registerPush(host.origin, f.writer, { endpoint: 'https://a.push.test/x' })

      // At most five a folder: the writer's and four more; a sixth key is refused, and one of the five replaces its own.
      const more = await Promise.all([0, 1, 2, 3, 4].map(() => newKey(f, ['read-conversations'])))
      await update(host, f, { ...f.body, keys: [...f.body.keys!, ...more.map((k) => k.listed)] })
      for (const [i, k] of more.slice(0, 4).entries()) await registerPush(host.origin, k.writer, at(i))
      await assert.rejects(registerPush(host.origin, more[4]!.writer, at(4)), refused(400, 'too_many'))
      await registerPush(host.origin, more[0]!.writer, at('again'))
      assert.equal(onDisk(dataDir).rows.length, 5)
    } finally {
      await host.close()
    }
  })

  test('a knock taken pings each subscription once, after its commit: an empty POST, signed with the key GET /push gives, kept across a restart', async () => {
    const { host, service, dataDir } = await pushHost()
    let key = ''
    try {
      const { f } = await folderAt(host)
      const other = await newKey(f)
      const p = await update(host, f, { ...f.body, keys: [...f.body.keys!, other.listed] })
      await registerPush(host.origin, f.writer, at(1))
      await registerPush(host.origin, other.writer, at(2))
      const quiet = await folderAt(host, 'push/quiet')
      const k = await knock(newConversationKey(), host.origin, p)
      const seen: boolean[] = []
      service.onPing = () => {
        const db = new DatabaseSync(join(dataDir, 'host.sqlite'), { readOnly: true })
        seen.push(db.prepare('SELECT 1 FROM knocks WHERE folder = ? AND knock = ?').get(f.id, k.fields.knock) !== undefined)
        db.close()
      }
      const before = Math.floor(Date.now() / 1000)
      assert.ok((await post(host.url, '/v1/knocks', k.bytes))[0]!.ok)
      assert.ok((await post(host.url, '/v1/knocks', (await knock(newConversationKey(), host.origin, quiet.p)).bytes))[0]!.ok, 'a folder with no subscription')
      assert.deepEqual(service.pings.map((x) => x.url).sort(), [at(1).endpoint, at(2).endpoint])
      assert.deepEqual(seen, [true, true], 'committed, as another connection sees it, before the ping')

      key = await pushKey(host.origin)
      const point = b64u.decode(key)
      assert.equal(point.length, 65)
      const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u.encode(point.subarray(1, 33)), y: b64u.encode(point.subarray(33)) }, format: 'jwk' })
      for (const ping of service.pings) {
        assert.equal(ping.method, 'POST')
        assert.equal(ping.body, undefined, 'no payload')
        assert.equal(ping.headers.get('ttl'), '86400')
        assert.equal(ping.headers.get('urgency'), 'high')
        assert.equal(ping.headers.get('topic'), 'forest')
        const [, token, k64] = /^vapid t=([^,]+), k=(.+)$/.exec(ping.headers.get('authorization')!)!
        assert.equal(k64, key)
        const [head, claims, sig] = token!.split('.') as [string, string, string]
        assert.ok(verify('sha256', new TextEncoder().encode(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, b64u.decode(sig)), 'ES256 by the host’s key')
        assert.deepEqual(JSON.parse(new TextDecoder().decode(b64u.decode(head))), { typ: 'JWT', alg: 'ES256' })
        const { aud, exp, sub } = JSON.parse(new TextDecoder().decode(b64u.decode(claims))) as { aud: string; exp: number; sub: string }
        assert.equal(aud, 'https://push.example')
        assert.equal(sub, host.origin)
        assert.ok(exp >= before + 12 * 3600 && exp <= before + 12 * 3600 + 5, 'twelve hours')
      }
      const file = statSync(join(dataDir, 'push', 'key.der'))
      assert.equal(file.mode & 0o777, 0o600)
      assert.equal(statSync(join(dataDir, 'push')).mode & 0o777, 0o700)
    } finally {
      await host.close()
    }
    const again = await pushHost(pushService(), dataDir)
    try {
      assert.equal(await pushKey(again.host.origin), key, 'the same key after a restart')
    } finally {
      await again.host.close()
    }
  })

  test('at most one ping a folder a window, and one more at its end; nothing for a knock already here or refused', async () => {
    const { host, service } = await pushHost()
    try {
      const { f, p } = await folderAt(host)
      await registerPush(host.origin, f.writer, at(1))
      const k = await knock(newConversationKey(), host.origin, p)
      const flag = JSON.stringify([{ to: f.id, knock: k.fields.knock }])
      assert.ok((await post(host.url, '/v1/knocks', k.bytes))[0]!.ok)
      assert.equal(service.pings.length, 1, 'the first at once')
      await sleep(WINDOW_MS * 1.5)
      assert.equal(service.pings.length, 1, 'no news within its window: no more')

      const [here] = await post(host.url, '/v1/knocks', k.bytes)
      assert.equal(here!.message, 'already here')
      assert.equal((await post(host.url, '/v1/flags', JSON.stringify([{ to: f.id, knock: 'x'.repeat(43) }])))[0]!.ok, false)
      assert.equal(service.pings.length, 1, 'a knock already here, and a flag refused: nothing')

      assert.ok((await post(host.url, '/v1/flags', flag))[0]!.ok)
      assert.equal(service.pings.length, 2, 'a flag after the window: at once')
      assert.ok((await post(host.url, '/v1/flags', flag))[0]!.ok)
      assert.ok((await post(host.url, '/v1/flags', flag))[0]!.ok)
      assert.equal(service.pings.length, 2, 'two more within the window: held')
      await sleep(WINDOW_MS * 1.5)
      assert.equal(service.pings.length, 3, 'one more, at its end')
      await sleep(WINDOW_MS * 1.5)
      assert.equal(service.pings.length, 3, 'and then nothing')
    } finally {
      await host.close()
    }
  })

  test('drops: a push service’s gone, a key ended, a profile entry no longer naming this host, a delete', async () => {
    const { host, service, dataDir } = await pushHost()
    const endpoints = () => onDisk(dataDir).rows.map((r) => r.endpoint)
    try {
      const { f } = await folderAt(host)
      const keys = await Promise.all([0, 1, 2].map(() => newKey(f)))
      const p = await update(host, f, { ...f.body, keys: [...f.body.keys!, ...keys.map((k) => k.listed)] })
      await registerPush(host.origin, f.writer, at('gone'))
      await registerPush(host.origin, keys[0]!.writer, at('lost'))
      await registerPush(host.origin, keys[1]!.writer, at('down'))
      await registerPush(host.origin, keys[2]!.writer, at('ends'))
      service.answers.set(at('gone').endpoint, 410)
      service.answers.set(at('lost').endpoint, 404)
      service.answers.set(at('down').endpoint, 500)
      assert.ok((await post(host.url, '/v1/knocks', (await knock(newConversationKey(), host.origin, p)).bytes))[0]!.ok)
      await sleep(50)
      assert.deepEqual(endpoints(), [at('down').endpoint, at('ends').endpoint], '410 and 404 drop; 500 keeps')

      await update(host, f, (await endKey(f.main.secret, f.body, keys[2]!.writer.id, Date.now())) as ProfileBody)
      assert.deepEqual(endpoints(), [at('down').endpoint], 'its key ended')

      await update(host, f, { ...f.body, hosts: ['https://elsewhere.example'] })
      assert.deepEqual(endpoints(), [], 'the folder moved elsewhere')

      const { f: g } = await folderAt(host, 'push/deleted')
      await registerPush(host.origin, g.writer, at('deleted'))
      assert.deepEqual(endpoints(), [at('deleted').endpoint])
      assert.ok((await post(host.url, '/v1/entries', profileEntry(g.main, null, Date.now()).bytes))[0]!.ok)
      assert.deepEqual(endpoints(), [], 'its folder deleted')
    } finally {
      await host.close()
    }
  })
})
