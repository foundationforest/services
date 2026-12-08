// Under load: each cap (choices.ts's maxChecking and maxHeld) holds while reads are still answered.
// Past it, a request is answered 503 with Retry-After before its body is read, so nothing is taken,
// paid or stored; the standard's client, and host-next's own, answered busy once, wait and send it
// once more, and get through. A request is held in flight by sending its headers and half its body.

import assert from 'node:assert/strict'
import { type ClientRequest, type IncomingMessage, request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { entry, fileOf, upload, write } from '@foundationforest/hosts'
import { addressOf, startItem } from '@foundationforest/conversations'
import { DIRECTORY_PATH, PATHS, PUSH_PATH, balanceAt, spendInto } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import type { Host } from '../src/host.ts'
import { priceOf } from '../src/money.ts'
import { body, buyer, moneyHost, piecesOf, post, read, sponsorOf } from './world.ts'

/** A request sent with its headers and, of a body of `size` bytes, only `part`: the rest, and its answer, when told. */
function held(url: string, method: string, path: string, size: number, part: Uint8Array = new Uint8Array(0), type = 'application/octet-stream') {
  const req: ClientRequest = request(`${url}${path}`, { method, headers: { 'content-type': type, 'content-length': size } })
  const answer = new Promise<IncomingMessage>((resolve, reject) => req.on('response', resolve).on('error', reject))
  req.flushHeaders()
  if (part.length) req.write(part)
  return {
    /** The rest of the body, and the answer's status and text. */
    finish: async (rest: Uint8Array) => {
      req.end(rest)
      const res = await answer
      let text = ''
      for await (const chunk of res) text += chunk
      return { status: res.statusCode, text }
    },
    /** The answer while the body is still unsent: its status and headers, within 5 seconds. The request then stops. */
    answered: async () => {
      const res = await Promise.race([answer, sleep(5_000, undefined, { ref: false }).then(() => Promise.reject(new Error(`${method} ${path}: no answer before its body`)))]).finally(() => req.destroy())
      return { status: res.statusCode, retryAfter: res.headers['retry-after'], exposed: res.headers['access-control-expose-headers'] }
    },
  }
}

/** Until the host counts what a held request takes. */
async function until(done: () => boolean) {
  for (let i = 0; !done(); i++) {
    if (i > 400) throw new Error('the host never counted the held request')
    await sleep(5)
  }
}

/** A fetch that does `then` the first time the host answers 503, and keeps each status it saw. */
function watching(then: () => Promise<unknown>) {
  const seen: number[] = []
  let done: Promise<unknown> | undefined
  const fetchWith: typeof fetch = async (input, init) => {
    const res = await fetch(input, init)
    seen.push(res.status)
    if (res.status === 503) done ??= then()
    return res
  }
  return { fetchWith, seen, finished: () => done }
}

/** Every read answers 200 while a cap is full. */
async function readsAnswered(host: Host, folder: string, address: string, file?: string) {
  const reads = [
    await read(host.url, '/v1/entries?after=0'),
    await read(host.url, '/v1/folder', { folder }),
    await read(host.url, '/v1/conversation', { address }),
    await read(host.url, DIRECTORY_PATH),
    await read(host.url, PUSH_PATH),
    ...(file ? [await read(host.url, `/v1/files/${file}`)] : []),
  ]
  assert.deepEqual(
    reads.map((r) => r.status),
    reads.map(() => 200),
  )
}

describe('under load', () => {
  test('requests that check a key’s signature: past the cap, busy before the body, while reads, items and spends are answered; the clients send again and get through', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor, { choices: { ...CHOICES, maxChecking: 1 }, pushes: {} })
    try {
      const f = await buyer(host, sponsor, 5)
      const [piece] = await piecesOf(host, f, 1)
      const key = newConversationKey()
      const address = await addressOf(key)
      const t = Date.now()
      const one = entry(f.writer, 'listing/one', body('one'), t + 1)
      const two = entry(f.writer, 'listing/two', body('two'), t + 2)
      const before = host.store.balance({ folder: f.id })

      // One request of entries in flight fills the cap.
      const first = held(host.url, 'POST', '/v1/entries', one.bytes.length, one.bytes.subarray(0, 10))
      await until(() => host.load.checking === 1)

      // Another, its body never sent, is answered busy: the host read none of it, and nothing changed.
      for (const path of ['/v1/entries', '/v1/knocks/list', '/v1/knocks/remove', PATHS.buy, PATHS.balance, PUSH_PATH]) {
        assert.deepEqual(await held(host.url, 'POST', path, 1_000).answered(), { status: 503, retryAfter: '1', exposed: 'forest-cursor, retry-after' }, path)
      }
      assert.equal(host.store.atPath(f.id, 'listing/two'), undefined)
      assert.equal(host.store.balance({ folder: f.id }), before, 'nothing paid')

      // Meanwhile reads are answered, and what checks no key's signature is taken: a spend, an item.
      await readsAnswered(host, f.id, address)
      assert.equal(await spendInto(host.origin, { conversation: address }, [piece!]), CHOICES.piece)
      const [item] = await post(host.url, '/v1/items', (await startItem(f.writer, key, host.origin, [f.id], t)).bytes)
      assert.deepEqual([item!.ok, item!.number], [true, 1])
      // A host with no packs says so, with no Retry-After: no client waits on it.
      const payment = await fetch(`${host.url}${PATHS.payment}`, { method: 'POST', body: '{}' })
      assert.deepEqual([payment.status, payment.headers.get('retry-after'), await payment.json()], [503, null, { error: 'not_for_sale', detail: 'this host sells no packs' }])

      // The standard's client, answered busy, waits a second and sends again; by then the first is done.
      let firstAnswer: { status?: number; text: string } | undefined
      const w = watching(async () => (firstAnswer = await first.finish(one.bytes.subarray(10))))
      const [outcome] = await write([host.url], [two], { fetch: w.fetchWith })
      await w.finished()
      assert.deepEqual(w.seen, [503, 200])
      assert.deepEqual([outcome!.status, outcome!.results.map((r) => r.ok)], [200, [true]])
      assert.equal(firstAnswer!.status, 200)
      assert.equal(JSON.parse(firstAnswer!.text).ok, true)
      // Each entry stored, and paid, once.
      assert.ok(host.store.atPath(f.id, 'listing/one') && host.store.atPath(f.id, 'listing/two'))
      assert.equal(host.store.balance({ folder: f.id }), before - priceOf(one.bytes.length, CHOICES.dataPerKB) - priceOf(two.bytes.length, CHOICES.dataPerKB))
      assert.equal(host.load.checking, 0)

      // host-next's own client does the same for its routes.
      const again = held(host.url, 'POST', '/v1/knocks/list', 10, new Uint8Array(5))
      await until(() => host.load.checking === 1)
      const b = watching(() => again.finish(new Uint8Array(5)))
      assert.equal(await balanceAt(host.origin, f.writer, b.fetchWith), host.store.balance({ folder: f.id }))
      await b.finished()
      assert.deepEqual(b.seen, [503, 200])
    } finally {
      await host.close()
    }
  })

  test('writes’ bodies held in memory: past the cap, busy before the body, while reads are answered; one alone is always taken, and the standard’s client sends again and gets through', async () => {
    const sponsor = sponsorOf()
    const size = 1_000
    const host = await moneyHost(sponsor, { choices: { ...CHOICES, maxHeld: size }, pushes: {} })
    try {
      const f = await buyer(host, sponsor, 10)
      const random = (n: number) => crypto.getRandomValues(new Uint8Array(Math.min(n, 65_536))).subarray(0, n)
      const big = new Uint8Array(8_000_000).map((_, i) => i * 7)
      const [small, kept] = [random(size), random(100)]
      const names = [fileOf(small, 'image/png'), fileOf(big, 'image/png'), fileOf(kept, 'image/png')]
      const [listed] = await post(host.url, '/v1/entries', entry(f.writer, 'listing/a', body('a'), Date.now(), names).bytes)
      assert.ok(listed!.ok)
      assert.equal((await upload([host.url], kept, 'image/png'))[0]!.ok, true)
      const before = host.store.balance({ folder: f.id })

      // One upload in flight fills the cap.
      const first = held(host.url, 'PUT', `/v1/files/${names[0]!.sha256}`, size, small.subarray(0, 500), 'image/png')
      await until(() => host.load.held === size)

      // Another write, its body never sent, is answered busy: an upload, or a request of items.
      assert.deepEqual(await held(host.url, 'PUT', `/v1/files/${names[1]!.sha256}`, big.length, undefined, 'image/png').answered(), { status: 503, retryAfter: '1', exposed: 'forest-cursor, retry-after' })
      assert.deepEqual(await held(host.url, 'POST', '/v1/items', 500).answered(), { status: 503, retryAfter: '1', exposed: 'forest-cursor, retry-after' })
      assert.equal(host.store.file(names[1]!.sha256), undefined)
      assert.equal(host.store.balance({ folder: f.id }), before, 'nothing paid')

      // Meanwhile reads are answered, a file's among them.
      await readsAnswered(host, f.id, await addressOf(newConversationKey()), names[2]!.sha256)

      // The standard's client, answered busy while it sends 8 MB, waits and sends again; by then the
      // first upload is done, and the 8 MB, larger than the cap, is taken alone.
      let firstStatus: number | undefined
      const w = watching(async () => (firstStatus = (await first.finish(small.subarray(500))).status))
      const [outcome] = await upload([host.url], big, 'image/png', { fetch: w.fetchWith })
      await w.finished()
      assert.deepEqual(w.seen, [503, 200])
      assert.deepEqual([outcome!.status, outcome!.ok, firstStatus], [200, true, 200])
      // Each file kept, and paid, once.
      assert.ok(host.store.file(names[0]!.sha256) && host.store.file(names[1]!.sha256))
      assert.equal(host.store.balance({ folder: f.id }), before - priceOf(size, CHOICES.filePerKB) - priceOf(big.length, CHOICES.filePerKB))
      assert.equal(host.load.held, 0)
    } finally {
      await host.close()
    }
  })

  test('a client that hangs up mid-body is no failure of the host’s: nothing logged, its hold let go, the next request answered', async (t) => {
    const logged = t.mock.method(console, 'error', () => {})
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      for (const path of ['/v1/entries', '/v1/knocks/list', PATHS.buy]) {
        const req = request(`${host.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': 1_000 } })
        req.on('error', () => {})
        req.flushHeaders()
        req.write(new Uint8Array(10))
        await sleep(50)
        req.destroy()
      }
      await sleep(300)
      assert.deepEqual(logged.mock.calls.map((c) => c.arguments), [])
      assert.equal(host.load.held, 0)
      assert.equal((await read(host.url, '/v1/entries')).status, 200)
    } finally {
      await host.close()
    }
  })
})
