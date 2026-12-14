// What each write costs, on a host that charges (src/money.ts's hooks): entries and items by their
// size from a balance, a profile entry only above the largest its folder paid for, a delete over a
// live entry free, a file once from the first that can pay of those naming it, a knock with a piece
// of its own; what stays free; a refusal that says the price and never the balance; and the money
// tables, which keep no time, no order, and nothing that ties a gift or a knock to a folder.

import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { type Entry, entry, fileOf, lockFile, profileEntry, readEntry } from '@foundationforest/hosts'
import { addressOf, flagsFor, knock, leaveKnocks, listKnocks, listRequest, messageItem, raiseFlags, startItem } from '@foundationforest/conversations'
import { base64urlnopad as b64u } from '@scure/base'
import { DIRECTORY_PATH, MILLION, PATHS, type Piece, buy, collect, creditsText, giftReference, knockPayment, newSalt, pieceList, redeemGift, serviceAt, spendInto, spentBy } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import type { Host } from '../src/host.ts'
import { priceOf } from '../src/money.ts'
import { body, buyer, first, folderOf, gift, moneyHost, newKey, piecesOf, post, profile, put, read, scratch, sponsorOf } from './world.ts'

const { dataPerKB, filePerKB } = CHOICES
const data = (e: { bytes: Uint8Array }) => priceOf(e.bytes.length, dataPerKB)
const balance = (host: Host, f: { id: string }) => host.store.balance({ folder: f.id })
const entries = async (host: Host, ...es: Entry[]) => (await post(host.url, '/v1/entries', Buffer.concat(es.map((e) => e.bytes)))).map((r) => r.ok || r.error)
const seed = () => crypto.getRandomValues(new Uint8Array(32))
/** The folder's profile entry the host holds. */
const held = (host: Host, f: { id: string }) => host.store.profile(f.id)!.entry

describe('what a write costs', () => {
  test('its size at its rate, in millionths of a credit, rounded up, with no minimum: 0.0036 credits per 1,000 bytes of data, 0.00037 of a file', async () => {
    assert.deepEqual([0, 1, 1000, 1001, 5000].map((n) => priceOf(n, dataPerKB)), [0, 4, 3600, 3604, 18_000])
    assert.deepEqual([1, 1000, 200_000].map((n) => priceOf(n, filePerKB)), [1, 370, 74_000])
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await folderOf(seed(), 'money/a')
      await gift(host, sponsor, f.id, 1)
      const t = Date.now()
      const p = await first(f, [host.origin], t)
      const e = entry(f.writer, 'listing/a', body('a'), t + 1)
      assert.deepEqual(await entries(host, p, e), [true, true])
      assert.equal(balance(host, f), MILLION - data(p) - data(e))
    } finally {
      await host.close()
    }
  })

  test('its directory gives its rates, so an app works out what a write costs before it writes', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const directory = await (await fetch(`${host.origin}${DIRECTORY_PATH}`)).json()
      assert.deepEqual(directory['forest-credit'].rates, { entry: '0.0036', item: '0.0036', file: '0.00037' })
      const service = (await serviceAt(host.origin))!
      assert.deepEqual(service.rates, { entry: dataPerKB, item: dataPerKB, file: filePerKB })
      // A start, the folder's first profile entry, priced from the directory alone, is what the host takes.
      const f = await folderOf(seed(), 'money/rates')
      await gift(host, sponsor, f.id, 1)
      const p = await first(f, [host.origin], Date.now())
      assert.deepEqual(await entries(host, p), [true])
      assert.equal(balance(host, f), MILLION - priceOf(p.bytes.length, service.rates.entry))
    } finally {
      await host.close()
    }
  })

  test('a profile entry pays only for the bytes above the largest its folder has paid for here, which outlives leaving and a delete', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await folderOf(seed(), 'money/b')
      await gift(host, sponsor, f.id, 1)
      const t = Date.now()
      const p1 = await first(f, [host.origin], t)
      assert.deepEqual(await entries(host, p1), [true])
      let paid = MILLION - data(p1)
      const k = await newKey(f)
      const p2 = await profile(f, { ...f.body, keys: [...(f.body.keys ?? []), k.listed] }, t + 1)
      assert.deepEqual(await entries(host, p2), [true])
      paid -= priceOf(p2.bytes.length - p1.bytes.length, dataPerKB)
      assert.equal(balance(host, f), paid, 'the larger one: only the bytes above the first')
      // Leaving, then starting again with one key: free, as it is smaller than the largest paid for.
      const again = await first(f, [host.origin], t + 3)
      assert.ok(again.bytes.length < p2.bytes.length)
      assert.deepEqual(await entries(host, profileEntry(f.main, null, t + 2), again), [true, true])
      assert.equal(balance(host, f), paid, 'a delete and a new start no larger: free')
      // Leaving for another host, then coming back: each no larger, free too.
      const here = f.body
      const away = await profile(f, { ...here, hosts: ['https://a.example'] }, t + 4)
      const back = await profile(f, here, t + 5)
      assert.deepEqual(await entries(host, away, back), [true, true])
      assert.equal(balance(host, f), paid, 'leaving and coming back no larger: free')
      const k2 = await newKey(f)
      const k3 = await newKey(f)
      const p4 = await profile(f, { ...f.body, keys: [...(f.body.keys ?? []), k2.listed, k3.listed] }, t + 6)
      assert.deepEqual(await entries(host, p4), [true])
      assert.equal(balance(host, f), paid - priceOf(p4.bytes.length - p2.bytes.length, dataPerKB), 'larger than any before: the bytes above the largest')
      assert.equal(host.store.profileMark(f.id), p4.bytes.length)
    } finally {
      await host.close()
    }
  })

  test('leaving is free up to the largest profile entry paid for here plus a full list of hosts; above that it pays its extra bytes', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await folderOf(seed(), 'money/room')
      await gift(host, sponsor, f.id, 1)
      const t = Date.now()
      assert.deepEqual(await entries(host, await first(f, [host.origin], t)), [true])
      const here = f.body
      const mark = host.store.profileMark(f.id)
      let paid = balance(host, f)
      // Leaving, padded with a field of its own to exactly `size` bytes.
      const leaving = async (size: number, time: number) => {
        const at = (n: number) => profile(f, { ...here, hosts: ['https://elsewhere.example'], about: 'x'.repeat(n) }, time)
        const e = await at(size - (await at(0)).bytes.length)
        assert.equal(e.bytes.length, size)
        return e
      }
      const room = CHOICES.leavingRoom
      assert.deepEqual(await entries(host, await leaving(mark + room, t + 1)), [true])
      assert.equal(balance(host, f), paid, 'up to the bound: free')
      assert.equal(host.store.profileMark(f.id), mark, 'and the mark stays')
      assert.deepEqual(await entries(host, await profile(f, here, t + 2)), [true])
      assert.equal(balance(host, f), paid, 'coming back no larger than the mark: free')
      assert.deepEqual(await entries(host, await leaving(mark + room + 1_000, t + 3)), [true])
      paid -= priceOf(1_000, dataPerKB)
      assert.equal(balance(host, f), paid, 'above it: its extra bytes')
      assert.equal(host.store.profileMark(f.id), mark + 1_000, 'and the mark rises by them alone')
    } finally {
      await host.close()
    }
  })

  test('of a folder it does not hold, it takes only a delete at profile or a profile entry that names this host', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const t = Date.now() + 1
      const left = balance(host, f)
      const large = async (time: number, hosts: string[]) => {
        const keys = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(async () => (await newKey(f)).listed))
        return profile(f, { ...f.body, hosts, keys: [...(f.body.keys ?? []), ...keys] }, time)
      }
      const away = await profile(f, { ...f.body, hosts: ['https://elsewhere.example'] }, t)
      assert.deepEqual(await entries(host, away), [true], 'leaving')
      assert.deepEqual(await entries(host, await large(t + 1, ['https://elsewhere.example']), await large(t + 2, ['https://another.example'])), ['refused', 'refused'], 'a second and a third, large, naming other hosts')
      const deleted = profileEntry(f.main, null, t + 3)
      assert.deepEqual(await entries(host, deleted), [true], 'a delete')
      const elsewhere = await first(f, ['https://elsewhere.example'], t + 4)
      assert.deepEqual(await entries(host, elsewhere), ['refused'], 'a new start naming another host')
      assert.deepEqual(host.store.entries(0, { count: 100, bytes: 1e9 }, f.id).entries.map((e) => readEntry(e).id), [deleted.id], 'it keeps the delete alone')
      assert.equal(balance(host, f), left, 'and charged nothing')
      assert.deepEqual(await entries(host, await first(f, [host.origin], t + 5)), [true], 'a new start naming this host')
    } finally {
      await host.close()
    }
  })

  test('a delete is free over a live entry; over nothing, or over a delete, it is paid', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const t = Date.now() + 1
      const e = entry(f.writer, 'listing/x', body('x'), t)
      assert.deepEqual(await entries(host, e), [true])
      let left = balance(host, f)
      assert.deepEqual(await entries(host, entry(f.writer, 'listing/x', null, t + 1)), [true])
      assert.equal(balance(host, f), left, 'over a live entry: free')
      const overDelete = entry(f.writer, 'listing/x', null, t + 2)
      const overNothing = entry(f.writer, 'listing/never', null, t + 3)
      assert.deepEqual(await entries(host, overDelete, overNothing), [true, true])
      left -= data(overDelete) + data(overNothing)
      assert.equal(balance(host, f), left)
    } finally {
      await host.close()
    }
  })

  test('a file pays once, at its upload: from the newest folder naming it that can pay, the next if it cannot, a conversation for one only items name; refused, it is not kept', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const a = await buyer(host, sponsor, 1, 'money/files-a')
      const b = await buyer(host, sponsor, 2, 'money/files-b')
      const small = crypto.getRandomValues(new Uint8Array(1000))
      const big = new Uint8Array(3_000_000).fill(7)
      const lone = new Uint8Array(3_000_000).fill(9)
      const t = Date.now() + 1
      const names = [fileOf(small, 'image/png'), fileOf(big, 'image/png')]
      assert.deepEqual(await entries(host, entry(b.writer, 'listing/f', body('b'), t, names), entry(a.writer, 'listing/f', body('a'), t + 1, names), entry(a.writer, 'listing/lone', body('a'), t + 2, [fileOf(lone, 'image/png')])), [true, true, true])
      const [ba, bb] = [balance(host, a), balance(host, b)]
      assert.equal((await put(host.url, small, 'image/png')).status, 200)
      assert.deepEqual([balance(host, a), balance(host, b)], [ba - priceOf(1000, filePerKB), bb], 'the newest folder naming it')
      assert.equal((await put(host.url, small, 'image/png')).answer.message, 'already here')
      assert.ok(balance(host, a) < priceOf(big.length, filePerKB))
      assert.equal((await put(host.url, big, 'image/png')).status, 200)
      assert.deepEqual([balance(host, a), balance(host, b)], [ba - priceOf(1000, filePerKB), bb - priceOf(big.length, filePerKB)], 'the next, as the newest cannot pay')
      const refused = await put(host.url, lone, 'image/png')
      assert.deepEqual([refused.status, refused.answer.error, refused.answer.message], [400, 'refused', `costs 1.11 credits, more than any balance of the folders and conversations naming it here holds; credits come in at ${PATHS.redeem}, and pieces are sold at ${DIRECTORY_PATH}`])
      assert.equal(refused.answer.payment, '1.11', 'its price beside the words, in its own field')
      assert.equal((await read(host.url, `/v1/files/${names[1]!.sha256}`)).status, 200)
      assert.equal(host.store.file(fileOf(lone, 'image/png').sha256), undefined, 'not kept')
      // A newer folder that names the same hash with another type does not pay for these bytes.
      const other = crypto.getRandomValues(new Uint8Array(1000))
      const right = fileOf(other, 'image/png')
      assert.deepEqual(await entries(host, entry(b.writer, 'listing/g', body('b'), t + 5, [right]), entry(a.writer, 'listing/g', body('a'), t + 6, [{ ...right, type: 'image/jpeg' }])), [true, true])
      const [ca, cb] = [balance(host, a), balance(host, b)]
      assert.equal((await put(host.url, other, 'image/png')).status, 200)
      assert.deepEqual([balance(host, a), balance(host, b)], [ca, cb - priceOf(1000, filePerKB)], 'the folder that named it so')

      // A locked file only an item names: its conversation pays.
      const key = newConversationKey()
      const address = await addressOf(key)
      await spendInto(host.origin, { conversation: address }, await piecesOf(host, b, 1))
      const locked = await lockFile(crypto.getRandomValues(new Uint8Array(5000)), 'image/jpeg')
      const items = [await startItem(b.writer, key, host.origin, [b.id], t + 3), await messageItem(b.writer, key, body('look'), t + 4, { files: [locked.file] })]
      assert.deepEqual((await post(host.url, '/v1/items', Buffer.concat(items.map((i) => i.bytes)))).map((r) => r.ok), [true, true])
      const before = host.store.balance({ conversation: address })
      assert.equal((await put(host.url, locked.bytes, 'application/octet-stream')).status, 200)
      assert.equal(host.store.balance({ conversation: address }), before - priceOf(locked.bytes.length, filePerKB))
    } finally {
      await host.close()
    }
  })

  test('a conversation’s balance pays its items; a piece pays its start and many short messages', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const key = newConversationKey()
      const address = await addressOf(key)
      const t = Date.now() + 1
      const start = await startItem(f.writer, key, host.origin, [f.id], t)
      assert.deepEqual((await post(host.url, '/v1/items', start.bytes)).map((r) => r.error), ['refused'], 'nothing paid into it yet')
      assert.equal(await spendInto(host.origin, { conversation: address }, await piecesOf(host, f, 1)), CHOICES.piece)
      const messages = await Promise.all(Array.from({ length: 10 }, (_, i) => messageItem(f.writer, key, body(`message ${i}`), t + 1 + i)))
      assert.deepEqual((await post(host.url, '/v1/items', Buffer.concat([start.bytes, ...messages.map((m) => m.bytes)]))).map((r) => r.ok), Array(11).fill(true))
      const left = CHOICES.piece - data(start) - messages.reduce((sum, m) => sum + data(m), 0)
      assert.equal(host.store.balance({ conversation: address }), left)
      const long = await messageItem(f.writer, key, body('x'.repeat(10_000)), t + 20)
      const [r] = await post(host.url, '/v1/items', long.bytes)
      assert.deepEqual([r!.error, r!.message?.split(';')[0]], ['refused', `costs ${creditsText(data(long))} credits, more than its conversation's balance here holds`])
      assert.equal(host.store.balance({ conversation: address }), left)
    } finally {
      await host.close()
    }
  })
})

describe('knocks', () => {
  test('each knock pays with its own piece, by position; one refused or already here spends nothing', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    const other = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const [g1, g2] = [await buyer(host, sponsor, 1, 'money/g1'), await buyer(host, sponsor, 1, 'money/g2')]
      const pieces = await piecesOf(host, f, 6)
      const key = newConversationKey()
      const knocks = [await knock(key, host.origin, held(host, g1)), await knock(key, host.origin, held(host, g2))]
      const [left] = await leaveKnocks([host.origin], knocks, { payment: knockPayment(knocks, () => pieces.slice(0, 2)) })
      assert.deepEqual(left!.results.map((r) => r.ok), [true, true])
      for (const p of pieces.slice(0, 2)) await assert.rejects(spendInto(host.origin, { folder: f.id }, [p]), /spent/, 'each knock spent its piece')

      // Already here, and for a folder the host does not hold: both answered before a piece is taken.
      const unheld = await folderOf(seed(), 'money/unheld')
      const two = [knocks[0]!, await knock(key, host.origin, await first(unheld, [host.origin], Date.now()))]
      const [again] = await leaveKnocks([host.origin], two, { payment: knockPayment(two, () => pieces.slice(2, 4)) })
      assert.deepEqual(again!.results.map((r) => (r.ok ? r.message : r.error)), ['already here', 'elsewhere'])
      assert.deepEqual(spentBy(again!.results, pieces.slice(2, 4)), { spent: [], kept: pieces.slice(2, 4) })
      assert.equal(await spendInto(host.origin, { folder: f.id }, pieces.slice(2, 4)), 2 * CHOICES.piece, 'neither piece was spent')

      // No piece, another host's piece, a spent one: refused, with why.
      const fresh = await knock(newConversationKey(), host.origin, held(host, g1))
      const theirs = await piecesOf(other, await buyer(other, sponsor, 1), 1)
      for (const [payment, why] of [
        [undefined, /^a knock here is paid with one piece, in the forest-payment header/],
        [`piece ${pieceList(theirs)[0]}`, /^its piece is not one this host sold$/],
        [`piece ${pieceList([pieces[0]!])[0]}`, /^its piece was spent$/],
      ] as const) {
        const [r] = await post(host.url, '/v1/knocks', fresh.bytes, payment === undefined ? {} : { 'forest-payment': payment })
        assert.equal(r!.error, 'refused')
        assert.match(r!.message!, why)
      }
    } finally {
      await host.close()
      await other.close()
    }
  })

  test('at most eight knocks a request when each carries a piece: nine are `batch`, and the standard’s client sends halves, each knock with its own piece', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const pieces = await piecesOf(host, f, 9)
      const knocks = await Promise.all(Array.from({ length: 9 }, () => knock(newConversationKey(), host.origin, held(host, f))))
      const payment = knockPayment(knocks, () => pieces)
      const all = Buffer.concat(knocks.map((k) => k.bytes))
      assert.deepEqual(await post(host.url, '/v1/knocks', all, { 'forest-payment': (await payment(host.origin, all))! }), [{ i: 0, ok: false, error: 'batch', message: 'at most 8 knocks a request' }])
      const [left] = await leaveKnocks([host.origin], knocks, { payment })
      assert.deepEqual(left!.results.map((r) => r.ok), Array(9).fill(true))
      for (const p of pieces) await assert.rejects(spendInto(host.origin, { folder: f.id }, [p]), /spent/)
    } finally {
      await host.close()
    }
  })
})

describe('free, and refused', () => {
  test('free with no credits left: reads, flags, lists, a profile entry no larger than the one held, and leaving; anything else is refused, saying its price and never the balance', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      // Its balance spent on pieces, down to less than one.
      const pieces = await piecesOf(host, f, Math.floor(balance(host, f) / CHOICES.piece))
      const left = balance(host, f)
      assert.ok(left < CHOICES.piece)
      const t = Date.now() + 1
      const large = entry(f.writer, 'listing/large', body('x'.repeat(20_000)), t)
      const [r] = await post(host.url, '/v1/entries', large.bytes)
      assert.deepEqual([r!.error, r!.message], ['refused', `costs ${creditsText(data(large))} credits, more than its folder's balance here holds; credits come in at ${PATHS.redeem}, and pieces are sold at ${DIRECTORY_PATH}`])
      assert.equal(r!.payment, creditsText(data(large)), 'its price in its own field, never the balance')
      assert.ok(!r!.message!.includes(String(left)) && !r!.message!.includes(creditsText(left)), 'never the balance')

      const key = newConversationKey()
      const k = await knock(key, host.origin, held(host, f))
      assert.ok((await post(host.url, '/v1/knocks', k.bytes, { 'forest-payment': `piece ${pieceList([pieces[0]!])[0]}` }))[0]!.ok)
      const [flagged] = await raiseFlags([host.origin], await flagsFor(key, [f.id]))
      assert.ok(flagged!.results[0]!.ok, 'a flag')
      assert.equal((await listKnocks(host.origin, f.writer, Date.now())).rows.length, 1, 'a list')
      assert.equal((await read(host.url, `/v1/entries?folder=${f.id}`)).status, 200, 'a read')
      const same = await profile(f, { ...f.body, start: t + 1 }, t + 1)
      assert.deepEqual(await entries(host, same), [true], 'an update no larger')
      assert.equal(balance(host, f), left)
      // Nothing left at all: leaving to a full list of hosts, so larger than any profile entry it paid
      // for; then a delete.
      assert.ok(host.store.take({ folder: f.id }, left))
      const away = await profile(f, { ...f.body, hosts: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `https://host-${i}.example.org`) }, t + 2)
      assert.ok(away.bytes.length > host.store.profileMark(f.id))
      assert.deepEqual(await entries(host, away, profileEntry(f.main, null, t + 3)), [true, true], 'leaving to more hosts, and a delete')
      assert.equal(balance(host, f), 0)
    } finally {
      await host.close()
    }
  })

  test('a write that fails after its charge gives the charge back: both commit, or neither', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    const error = console.error
    console.error = () => {}
    try {
      const f = await buyer(host, sponsor, 1)
      const before = balance(host, f)
      const takeEntry = host.store.takeEntry.bind(host.store)
      host.store.takeEntry = (e: Entry, held: boolean) => {
        if (e.fields.path === 'listing/boom') throw new Error('the disk is full')
        return takeEntry(e, held)
      }
      const t = Date.now() + 1
      const res = await fetch(`${host.url}/v1/entries`, { method: 'POST', body: Buffer.concat([entry(f.writer, 'listing/fine', body('fine'), t).bytes, entry(f.writer, 'listing/boom', body('boom'), t).bytes]) })
      assert.equal(res.status, 500)
      assert.equal(balance(host, f), before, 'nothing taken, not even for the entry before it')
      assert.equal(host.store.atPath(f.id, 'listing/fine'), undefined)
    } finally {
      console.error = error
      await host.close()
    }
  })
})

describe('what it keeps of the money', () => {
  test('no time, no order of arrival, and nothing that ties a gift to the folder it credited or a knock to the folder that bought its piece', async () => {
    const sponsor = sponsorOf()
    const dataDir = scratch()
    const host = await moneyHost(sponsor, { dataDir })
    try {
      const f = await folderOf(seed(), 'money/kept')
      const salt = newSalt()
      const reference = await giftReference(f.id, salt)
      await redeemGift(host.origin, f.id, salt, sponsor.ticket(host.origin, reference, 1))
      assert.deepEqual(await entries(host, await first(f, [host.origin], Date.now())), [true])
      const b = await buy((await serviceAt(host.origin))!, 1)
      const [piece] = await collect(host.origin, f.writer, b)
      const g = await buyer(host, sponsor, 1, 'money/kept-g')
      const k = await knock(newConversationKey(), host.origin, held(host, g))
      assert.ok((await post(host.url, '/v1/knocks', k.bytes, { 'forest-payment': `piece ${pieceList([piece!])[0]}` }))[0]!.ok)

      const db = new DatabaseSync(join(dataDir, 'host.sqlite'), { readOnly: true })
      try {
        const columns = (table: string) => (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name)
        const tables = { folder_balances: ['folder', 'millionths', 'profile'], conversation_balances: ['address', 'millionths'], spent: ['id'], buys: ['reference'], used: ['reference'], bill: ['sponsor', 'credits'] }
        for (const [table, want] of Object.entries(tables)) {
          assert.deepEqual(columns(table), want, table)
          assert.match((db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table) as { sql: string }).sql, /WITHOUT ROWID$/, `${table}: no row number`)
        }
        const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all().map((r) => ({ ...r }))
        // Two gifts, f's and g's: each by its reference alone.
        assert.ok(rows('used').some((r) => r.reference === reference) && rows('used').length === 2, 'each gift’s reference')
        assert.deepEqual(rows('buys'), [{ reference: b.reference }])
        assert.deepEqual(rows('spent'), [{ id: Buffer.from(b64u.decode(piece!.piece).subarray(2, 34)).toString('hex') }], 'the piece’s nonce alone')
        assert.deepEqual(rows('bill'), [{ sponsor: sponsor.id, credits: 2 }])
        for (const table of ['used', 'buys', 'spent', 'bill', 'knocks']) assert.ok(!JSON.stringify(rows(table)).includes(f.id), `${table} names nothing of the folder`)
      } finally {
        db.close()
      }
    } finally {
      await host.close()
    }
  })
})
