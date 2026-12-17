// The service on loopback, with a stand-in Resend and a clock the tests set: asking and confirming,
// what a secret can do, pings, seen and its quiet time, the morning send, stop links and their one-click POST, the
// limits on confirmation messages, a lost answer from Resend, the 7 days, the waitlist and its one
// email, and Resend's webhook.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, afterEach, before, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CONFIRM_DAYS, MAX_ADDRESSES, hashOf, localAt } from '../src/notify.ts'
import { LAYOUTS, Store } from '../src/store.ts'
import { sendWaitlist } from '../src/waitlist.ts'
import { DAY, HOUR, NIGHT, World, ZONE } from './world.ts'

let w: World
let n = 0
/** The app's origin, as a browser sends it. */
const APP = 'https://app.forest.foundation'
/** A fresh email for each test. */
const fresh = () => `person${++n}@example.com`

const morning = async () => {
  w.clock += 5 * HOUR // 09:00 in Monterrey
  await w.notify.tick()
}

describe('notify', () => {
  before(async () => {
    w = await World.start()
  })
  after(() => w.close())
  beforeEach(() => {
    w.clock = NIGHT
    w.resend.refuse = false
  })

  test('no email before confirming', async () => {
    const email = fresh()
    const { secret, res } = await w.ask(email)
    assert.equal(res.status, 202)
    assert.equal(w.resend.to(email).length, 1, 'the confirmation message alone')
    const { address } = (await (await w.req('POST', '/v1/addresses', undefined, secret)).json()) as { address: string }
    assert.equal(await w.ping(address), 201)
    await morning()
    assert.equal(w.news(email).length, 0)
    const view = (await (await w.req('GET', '/v1/emails', undefined, secret)).json()) as { confirmed: boolean; addresses: number }
    assert.deepEqual(view, { confirmed: false, zone: ZONE, lang: 'en', addresses: 1 })
  })

  test('a link opened by GET alone confirms nothing; its button confirms', async () => {
    const email = fresh()
    const { secret } = await w.ask(email)
    const link = w.confirmLink(email)
    const page = await w.req('GET', link)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<form method="post" action="\/v1\/confirm">/)
    assert.ok(html.includes(email))
    await w.req('GET', link)
    await w.req('HEAD', link)
    let view = (await (await w.req('GET', '/v1/emails', undefined, secret)).json()) as { confirmed: boolean }
    assert.equal(view.confirmed, false)
    assert.equal((await w.press(link)).status, 200)
    view = (await (await w.req('GET', '/v1/emails', undefined, secret)).json()) as { confirmed: boolean }
    assert.equal(view.confirmed, true)
  })

  test('two pings and one morning give one email, saying only that there is news', async () => {
    const email = fresh()
    const { address, endpoint } = await w.subscribed(email)
    assert.equal(endpoint, `https://notify.example/p/${address}`)
    assert.equal(await w.ping(address), 201)
    assert.equal(await w.ping(address), 201)
    await w.notify.tick()
    assert.equal(w.news(email).length, 0, 'not before the morning')
    await morning()
    await w.notify.tick()
    const news = w.news(email)
    assert.equal(news.length, 1)
    const m = news[0]!
    assert.equal(m.subject, 'You have news in Forest')
    assert.ok(m.text.includes('https://app.example'))
    assert.ok(!m.text.includes(address) && !m.text.includes(email), 'no address, no email')
    assert.match(m.headers['List-Unsubscribe']!, /^<https:\/\/notify\.example\/v1\/stop\?code=[A-Za-z0-9_-]+>$/)
    assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  })

  test('seen before the morning gives none', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    await w.ping(address)
    assert.equal((await w.req('POST', '/v1/seen', { addresses: [address] })).status, 200)
    await morning()
    assert.equal(w.news(email).length, 0)
  })

  test('a ping in the quiet time after seen brings no email; one after it does', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    await w.ping(address)
    assert.equal((await w.req('POST', '/v1/seen', { addresses: [address] })).status, 200)
    w.clock += 10_000 // the host's ping for what the person did, held back 10 seconds
    assert.equal(await w.ping(address), 201, 'answered as always')
    await morning()
    assert.equal(w.news(email).length, 0)
    await w.ping(address)
    await w.notify.tick()
    assert.equal(w.news(email).length, 1)
  })

  test('seen again starts the quiet time again', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    const news = () => Number(w.notify.store.get('SELECT news FROM addresses WHERE address = ?', address)!.news)
    await w.req('POST', '/v1/seen', { addresses: [address] })
    w.clock += 15_000
    await w.req('POST', '/v1/seen', { addresses: [address] })
    w.clock += 15_000 // 30 seconds after the first, 15 after the second
    await w.ping(address)
    assert.equal(news(), 0)
    w.clock += 5_000 // 20 after the second
    await w.ping(address)
    assert.equal(news(), 1)
    await morning()
    assert.equal(w.news(email).length, 1)
  })

  test('when an address was seen is kept for its quiet time, and not after', async () => {
    const { address } = await w.subscribed(fresh())
    await w.req('POST', '/v1/seen', { addresses: [address] })
    const seen = () => w.notify.store.get('SELECT seen FROM addresses WHERE address = ?', address)!.seen
    await w.notify.tick()
    assert.equal(seen(), NIGHT)
    w.clock += 20_000
    await w.notify.tick()
    assert.equal(seen(), null)
  })

  test('a file of layout 2 opens with what it held, and gains when an address was seen and the waitlist', async () => {
    const x = await World.start()
    const email = fresh()
    const { address } = await x.subscribed(email)
    await x.notify.close()
    await x.resend.close()
    // The same file as layout 2 left it: the column and the table dropped, its version set back.
    const file = new DatabaseSync(join(x.dir, 'notify', 'notify.sqlite'))
    file.exec(`ALTER TABLE addresses DROP COLUMN seen; DROP TABLE waitlist; PRAGMA user_version = 2`)
    file.close()
    const y = new Store(join(x.dir, 'notify', 'notify.sqlite'))
    try {
      assert.equal(Number(y.get('PRAGMA user_version')!.user_version), LAYOUTS.length)
      assert.deepEqual({ ...y.get('SELECT email, news, seen FROM addresses WHERE address = ?', address) }, { email, news: 0, seen: null })
      assert.equal(Number(y.get('SELECT count(*) AS n FROM waitlist')!.n), 0)
    } finally {
      y.close()
      rmSync(x.dir, { recursive: true, force: true })
    }
  })

  test('nothing twice on one local day; the next day, again', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    await w.ping(address)
    await morning()
    assert.equal(w.news(email).length, 1)
    await w.ping(address)
    w.clock += 10 * HOUR // 19:00, the same day there
    await w.notify.tick()
    assert.equal(w.news(email).length, 1)
    w.clock += 6 * HOUR // 01:00 the next day: before the morning
    await w.notify.tick()
    assert.equal(w.news(email).length, 1)
    w.clock += 7 * HOUR // 08:00
    await w.notify.tick()
    assert.equal(w.news(email).length, 2)
  })

  test('the morning is the zone the app gave', async () => {
    const tokyo = fresh()
    const monterrey = fresh()
    const t = await w.subscribed(tokyo, 'Asia/Tokyo')
    const m = await w.subscribed(monterrey)
    await w.ping(t.address)
    await w.ping(m.address)
    w.clock = Date.UTC(2026, 11, 14, 23, 30) // 08:30 the 15th in Tokyo, 17:30 the 14th in Monterrey
    await w.notify.tick()
    assert.equal(w.news(tokyo).length, 1)
    assert.equal(w.news(monterrey).length, 1, 'past 8 in Monterrey too')
    w.clock = Date.UTC(2026, 11, 15, 12, 0) // 06:00 the 15th in Monterrey, 21:00 in Tokyo
    await w.ping(t.address)
    await w.ping(m.address)
    await w.notify.tick()
    assert.equal(w.news(tokyo).length, 1, 'Tokyo had its one on the 15th')
    assert.equal(w.news(monterrey).length, 1, 'not yet 8 on the 15th in Monterrey')
  })

  test('a round that runs past midnight gives one email on the new day', async () => {
    const x = await World.start()
    try {
      const first = 'a@example.com'
      const second = 'b@example.com'
      const a = await x.subscribed(first)
      const b = await x.subscribed(second)
      await x.ping(a.address)
      await x.ping(b.address)
      x.clock = Date.UTC(2026, 11, 15, 5, 59, 30) // 23:59:30 the 14th in Monterrey
      x.resend.before = async (to) => {
        if (to === first) x.clock = Date.UTC(2026, 11, 15, 6, 0, 30) // 00:00:30 the 15th, while its send goes
      }
      await x.notify.tick()
      x.resend.before = undefined
      await x.ping(a.address)
      await x.ping(b.address)
      x.clock = Date.UTC(2026, 11, 15, 14, 0) // 08:00 the 15th
      await x.notify.tick()
      const on15 = (email: string) => x.news(email).filter((m) => localAt(ZONE, m.at).day === '2026-12-15').length
      assert.equal(on15(first), 1)
      assert.equal(on15(second), 1, 'not one just past midnight, then another at 8')
    } finally {
      await x.close()
    }
  })

  test('410 for an unknown address, and a ping with a body is refused', async () => {
    assert.equal(await w.ping(randomBytes(32).toString('base64url')), 410)
    assert.equal(await w.ping('nonsense'), 410)
    const email = fresh()
    const { address } = await w.subscribed(email)
    const withBody = await fetch(`${w.base}/p/${address}`, { method: 'POST', body: 'hello' })
    assert.equal(withBody.status, 400)
    await morning()
    assert.equal(w.news(email).length, 0, 'a refused ping marks nothing')
    assert.equal((await fetch(`${w.base}/p/${address}`)).status, 405)
  })

  test("stop removes everything, and later pings answer 410", async () => {
    const email = fresh()
    const { secret, address } = await w.subscribed(email)
    await w.ping(address)
    await morning()
    const stop = new URL(w.news(email)[0]!.headers['List-Unsubscribe']!.slice(1, -1))
    const page = await w.req('GET', stop.pathname + stop.search)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /<form method="post" action="\/v1\/stop">/)
    assert.equal(await w.ping(address), 201, 'opening the page removes nothing')
    const code = stop.searchParams.get('code')!
    const pressed = await fetch(`${w.base}/v1/stop`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `code=${code}` })
    assert.equal(pressed.status, 200)
    assert.equal(await w.ping(address), 410)
    assert.equal((await w.req('GET', '/v1/emails', undefined, secret)).status, 401)
    assert.equal(w.notify.store.get('SELECT count(*) AS n FROM addresses WHERE email = ?', email)!.n, 0)
  })

  test("a mail provider's one-click POST (RFC 8058) stops at once", async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    await w.ping(address)
    await morning()
    const stop = new URL(w.news(email)[0]!.headers['List-Unsubscribe']!.slice(1, -1))
    const res = await fetch(`${w.base}${stop.pathname}${stop.search}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
    assert.equal(res.status, 200)
    assert.equal(await w.ping(address), 410)
  })

  test('the same answer for a known and an unknown email', async () => {
    const known = fresh()
    await w.subscribed(known)
    const answers = []
    for (const email of [known, fresh(), known]) {
      const res = await w.req('POST', '/v1/emails', { email, zone: ZONE, lang: 'en', id: hashOf(randomBytes(32)) })
      const headers: string[] = []
      res.headers.forEach((value, name) => void (name !== 'date' && name !== 'keep-alive' && headers.push(`${name}: ${value}`)))
      answers.push({ status: res.status, body: await res.text(), headers })
    }
    await w.notify.idle()
    assert.deepEqual(answers[0], answers[1])
    assert.deepEqual(answers[1], answers[2])
  })

  test('a wrong secret gets nothing', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    for (const secret of [randomBytes(32).toString('base64url'), 'short', '']) {
      for (const [method, path] of [['GET', '/v1/emails'], ['PUT', '/v1/emails'], ['DELETE', '/v1/emails'], ['POST', '/v1/addresses'], ['DELETE', `/v1/addresses/${address}`]] as const) {
        const res = await w.req(method, path, method === 'PUT' ? { zone: 'UTC' } : undefined, secret || undefined)
        assert.equal(res.status, 401, `${method} ${path}`)
        assert.deepEqual(await res.json(), { error: 'unknown_secret' })
      }
    }
    await w.ping(address)
    await morning()
    assert.equal(w.news(email).length, 1, 'all held')
  })

  test("asking again for a confirmed email keeps its secret till the new link is pressed", async () => {
    const email = fresh()
    const first = await w.subscribed(email)
    w.clock += DAY
    const second = await w.ask(email, 'Europe/Lisbon', 'pt-BR')
    assert.equal((await w.req('GET', '/v1/emails', undefined, second.secret)).status, 401, 'not before the link')
    assert.equal((await w.req('GET', '/v1/emails', undefined, first.secret)).status, 200)
    assert.equal((await w.press(w.confirmLink(email))).status, 200)
    assert.equal((await w.req('GET', '/v1/emails', undefined, first.secret)).status, 401)
    const view = (await (await w.req('GET', '/v1/emails', undefined, second.secret)).json()) as object
    assert.deepEqual(view, { confirmed: true, zone: 'Europe/Lisbon', lang: 'pt-BR', addresses: 1 }, 'its addresses stay')
  })

  test('only the newest confirm link works, for 7 days', async () => {
    const email = fresh()
    await w.ask(email)
    const old = w.confirmLink(email)
    w.clock += DAY
    await w.ask(email)
    const newest = w.confirmLink(email)
    assert.notEqual(old, newest)
    assert.equal((await w.press(old)).status, 404)
    assert.equal((await w.req('GET', old)).status, 404)
    w.clock += CONFIRM_DAYS * DAY + 1
    assert.equal((await w.press(newest)).status, 404)
  })

  test('one confirmation message per email per day, and a cap a day over all', async () => {
    const email = fresh()
    await w.ask(email)
    await w.ask(email)
    w.clock += 23 * HOUR
    await w.ask(email)
    assert.equal(w.resend.to(email).length, 1)
    w.clock += 2 * HOUR
    await w.ask(email)
    assert.equal(w.resend.to(email).length, 2)

    const capped = await World.start({ maxConfirmsADay: 2 })
    try {
      const emails = [fresh(), fresh(), fresh()]
      for (const e of emails) assert.equal((await capped.ask(e)).res.status, 202)
      assert.equal(capped.resend.sent.length, 2)
      capped.clock += DAY
      await capped.ask(emails[2]!)
      assert.equal(capped.resend.sent.length, 3, 'a new day, a new count')
    } finally {
      await capped.close()
    }
  })

  test('a message Resend does not take leaves the email as it was, so the app can ask again', async () => {
    const email = fresh()
    w.resend.refuse = true
    const { secret } = await w.ask(email)
    assert.equal((await w.req('GET', '/v1/emails', undefined, secret)).status, 401)
    w.resend.refuse = false
    const again = await w.ask(email)
    assert.equal((await w.req('GET', '/v1/emails', undefined, again.secret)).status, 200)
    assert.equal(w.resend.to(email).length, 1)
  })

  test('a lost answer, then a second ask, gives one confirmation, and its link still confirms', async () => {
    const email = fresh()
    w.resend.lose = 'after'
    const first = await w.ask(email)
    assert.equal(w.resend.to(email).length, 1, 'Resend took it; its answer was lost')
    const link = w.confirmLink(email)
    w.clock += HOUR
    const second = await w.ask(email)
    assert.equal(w.resend.to(email).length, 1, 'the same key that day: no second message')
    assert.equal((await w.press(link)).status, 200, 'the link that went still works')
    assert.equal((await w.req('GET', '/v1/emails', undefined, first.secret)).status, 200)
    assert.equal((await w.req('GET', '/v1/emails', undefined, second.secret)).status, 401, "the link is the first ask's")
  })

  test('an ask whose message never reached Resend can be asked again at once', async () => {
    const email = fresh()
    w.resend.lose = 'before'
    await w.ask(email)
    assert.equal(w.resend.to(email).length, 0)
    w.clock += HOUR
    const again = await w.ask(email)
    assert.equal(w.resend.to(email).length, 1)
    assert.equal((await w.press(w.confirmLink(email))).status, 200)
    const view = (await (await w.req('GET', '/v1/emails', undefined, again.secret)).json()) as { confirmed: boolean }
    assert.equal(view.confirmed, true)
  })

  test('`confirms` counts no refused message, and is empty two days later', async () => {
    const x = await World.start({ maxConfirmsADay: 1 })
    try {
      const counted = () => Number(x.notify.store.get('SELECT coalesce(sum(count), 0) AS n FROM confirms')!.n)
      x.resend.refuse = true
      await x.ask(fresh())
      assert.equal(counted(), 0, 'a refused message is not counted')
      x.resend.refuse = false
      const email = fresh()
      await x.ask(email)
      assert.equal(x.resend.to(email).length, 1, 'so it did not spend the cap of 1')
      assert.equal(counted(), 1)
      x.clock += 2 * DAY
      await x.notify.tick()
      assert.equal(Number(x.notify.store.get('SELECT count(*) AS n FROM confirms')!.n), 0)
    } finally {
      await x.close()
    }
  })

  test('a morning email Resend does not take is tried again, its news kept', async () => {
    const email = fresh()
    const { address } = await w.subscribed(email)
    await w.ping(address)
    w.resend.refuse = true
    await morning()
    assert.equal(w.news(email).length, 0)
    w.resend.refuse = false
    w.clock += 15 * 60_000
    await w.notify.tick()
    assert.equal(w.news(email).length, 1)
  })

  test('an email not confirmed in 7 days goes, with its addresses', async () => {
    const email = fresh()
    const { secret } = await w.ask(email)
    const { address } = (await (await w.req('POST', '/v1/addresses', undefined, secret)).json()) as { address: string }
    w.clock += CONFIRM_DAYS * DAY - HOUR
    await w.notify.tick()
    assert.equal(await w.ping(address), 201)
    w.clock += 2 * HOUR
    await w.notify.tick()
    assert.equal(await w.ping(address), 410)
    assert.equal((await w.req('GET', '/v1/emails', undefined, secret)).status, 401)
  })

  test('an email removed while an earlier morning email is going gets none', async () => {
    const x = await World.start()
    try {
      const first = 'a@example.com'
      const second = 'b@example.com'
      const a = await x.subscribed(first)
      const b = await x.subscribed(second)
      await x.ping(a.address)
      await x.ping(b.address)
      x.resend.before = async (to) => {
        if (to === first) assert.equal((await x.req('DELETE', '/v1/emails', undefined, b.secret)).status, 200)
      }
      x.clock += 5 * HOUR
      await x.notify.tick()
      assert.equal(x.news(first).length, 1)
      assert.equal(x.news(second).length, 0, 'removed before its turn')
    } finally {
      await x.close()
    }
  })

  test('removing an email keeps the day between two confirmation messages, and nothing past it', async () => {
    const x = await World.start()
    try {
      const email = fresh()
      const { secret } = await x.ask(email)
      assert.equal((await x.req('DELETE', '/v1/emails', undefined, secret)).status, 200)
      await x.ask(email)
      assert.equal(x.resend.to(email).length, 1, 'not again within the day')
      x.clock += 7 * HOUR
      const sub = await x.subscribed(fresh())
      assert.equal((await x.req('DELETE', '/v1/emails', undefined, sub.secret)).status, 200)
      x.clock += 18 * HOUR
      await x.notify.tick()
      assert.equal(Number(x.notify.store.get('SELECT count(*) AS n FROM asks')!.n), 1, "the first email's line went after its day")
      const file = readFileSync(join(x.dir, 'notify', 'notify.sqlite'))
      assert.ok(!file.includes(Buffer.from(email)), 'no email in the file once it is removed')
      await x.ask(email)
      assert.equal(x.resend.to(email).length, 2, 'the next day, again')
    } finally {
      await x.close()
    }
  })

  test('an unconfirmed email asked for with another secret drops the addresses made before', async () => {
    const email = fresh()
    const first = await w.ask(email)
    const { address } = (await (await w.req('POST', '/v1/addresses', undefined, first.secret)).json()) as { address: string }
    await w.ping(address)
    w.clock += DAY
    const second = await w.ask(email)
    assert.equal(await w.ping(address), 410, 'gone with the old secret')
    assert.equal((await w.press(w.confirmLink(email))).status, 200)
    const view = (await (await w.req('GET', '/v1/emails', undefined, second.secret)).json()) as object
    assert.deepEqual(view, { confirmed: true, zone: ZONE, lang: 'en', addresses: 0 })
    w.clock += 5 * HOUR
    await w.notify.tick()
    assert.equal(w.news(email).length, 0)
  })

  test('addresses: at most 50 an email, each removed by its own email alone', async () => {
    const a = await w.subscribed(fresh())
    const b = await w.subscribed(fresh())
    for (let i = 1; i < MAX_ADDRESSES; i++) assert.equal((await w.req('POST', '/v1/addresses', undefined, a.secret)).status, 201)
    const over = await w.req('POST', '/v1/addresses', undefined, a.secret)
    assert.equal(over.status, 400)
    assert.deepEqual(await over.json(), { error: 'too_many' })
    assert.equal((await w.req('DELETE', `/v1/addresses/${a.address}`, undefined, b.secret)).status, 404)
    assert.equal((await w.req('DELETE', `/v1/addresses/${a.address}`, undefined, a.secret)).status, 200)
    assert.equal(await w.ping(a.address), 410)
    assert.equal(await w.ping(b.address), 201)
  })

  test('PUT and DELETE /v1/emails', async () => {
    const email = fresh()
    const { secret, address } = await w.subscribed(email)
    const put = await w.req('PUT', '/v1/emails', { zone: 'Asia/Tokyo', lang: 'es-mx' }, secret)
    assert.deepEqual(await put.json(), { confirmed: true, zone: 'Asia/Tokyo', lang: 'es-MX', addresses: 1 })
    assert.equal((await w.req('PUT', '/v1/emails', { zone: 'Mars/Olympus' }, secret)).status, 400)
    assert.equal((await w.req('PUT', '/v1/emails', { color: 'red' }, secret)).status, 400)
    assert.equal((await w.req('DELETE', '/v1/emails', undefined, secret)).status, 200)
    assert.equal(await w.ping(address), 410)
  })

  test('bad asks are refused before anything is looked up', async () => {
    const id = hashOf(randomBytes(32))
    for (const body of [
      { email: 'nobody', zone: ZONE, lang: 'en', id },
      { email: 'a@example.com', zone: 'Nowhere/Here', lang: 'en', id },
      { email: 'a@example.com', zone: ZONE, lang: '!!', id },
      { email: 'a@example.com', zone: ZONE, lang: 'en', id: 'abc' },
      { email: 'a@example.com', zone: ZONE, lang: 'en' },
      { email: 'a@example.com', zone: ZONE, lang: 'en', id, more: 1 },
    ]) {
      const res = await w.req('POST', '/v1/emails', body)
      assert.equal(res.status, 400)
      assert.deepEqual(await res.json(), { error: 'bad_request' })
    }
    assert.equal((await w.req('POST', '/v1/emails', 'not json')).status, 400)
    await w.notify.idle()
  })

  test('texts fall back to English; a page is in its email’s language', async () => {
    const email = fresh()
    await w.ask(email, ZONE, 'fr-CA')
    assert.equal(w.resend.to(email)[0]!.subject, 'Confirm your email for Forest')
    const page = await (await w.req('GET', w.confirmLink(email))).text()
    assert.match(page, /<html lang="fr-CA">/)
  })

  test('the app calls from any origin with its secret', async () => {
    const res = await w.req('OPTIONS', '/v1/addresses', undefined, undefined, { origin: 'https://app.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' })
    assert.equal(res.status, 204)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
    assert.match(res.headers.get('access-control-allow-headers')!, /authorization/)
  })

  test('nothing of an email or a secret is in the file but what What it keeps lists', async () => {
    const email = fresh()
    const { secret } = await w.subscribed(email)
    const file = readFileSync(join(w.dir, 'notify', 'notify.sqlite'))
    assert.ok(!file.includes(Buffer.from(secret)), 'the secret itself never')
    assert.ok(!file.includes(Buffer.from(secret, 'base64url')))
  })
})

describe('the waitlist', () => {
  let v: World
  before(async () => {
    v = await World.start()
  })
  after(() => v.close())
  beforeEach(() => {
    v.clock = NIGHT
    v.resend.refuse = false
  })

  /** An add to the waitlist, as an app sends it from its origin: its whole answer, but the date. */
  const add = async (x: World, email: string) => {
    const res = await x.req('POST', '/v1/waitlist', { email }, undefined, { origin: APP })
    const headers: string[] = []
    res.headers.forEach((value, name) => void (name !== 'date' && name !== 'keep-alive' && headers.push(`${name}: ${value}`)))
    return { status: res.status, body: await res.text(), headers }
  }
  const kept = (x: World) => x.notify.store.all('SELECT email, added FROM waitlist ORDER BY added, email').map((r) => ({ ...r }))
  const sendOnce = (x: World) => sendWaitlist(x.notify.store, { base: x.resend.url, apiKey: 're_test', from: 'Forest <notifications@forest.foundation>', fetch }, 'https://app.example', () => x.clock, 0)
  /** Empties the waitlist between tests. */
  afterEach(() => void v.notify.store.run('DELETE FROM waitlist'))

  test('a good email is kept once, with when it was added, and nothing else; no message goes', async () => {
    const email = fresh()
    const first = await add(v, email)
    assert.equal(first.status, 202)
    assert.deepEqual(JSON.parse(first.body), { ok: true })
    assert.ok(first.headers.includes('access-control-allow-origin: *'), 'readable from the app')
    v.clock += HOUR
    assert.equal((await add(v, email.toUpperCase())).status, 202)
    assert.equal((await add(v, email)).status, 202)
    assert.deepEqual(kept(v), [{ email, added: NIGHT }], 'one copy, its first time')
    assert.deepEqual(v.notify.store.all('PRAGMA table_info(waitlist)').map((c) => c.name), ['email', 'added'])
    await v.notify.idle()
    assert.equal(v.resend.sent.length, 0, 'no confirm step')
  })

  test('the same answer for a new and a known email', async () => {
    const known = fresh()
    await add(v, known)
    const answers = [await add(v, known), await add(v, fresh()), await add(v, known)]
    assert.equal(answers[0]!.status, 202)
    assert.deepEqual(answers[0], answers[1])
    assert.deepEqual(answers[1], answers[2])
  })

  test('a bad email is refused', async () => {
    for (const body of [{ email: 'nobody' }, { email: 'a@example.com', more: 1 }, {}, { email: 7 }]) {
      const res = await v.req('POST', '/v1/waitlist', body)
      assert.equal(res.status, 400)
      assert.deepEqual(await res.json(), { error: 'bad_request' })
    }
    assert.equal((await v.req('POST', '/v1/waitlist', 'not json')).status, 400)
    assert.equal((await v.req('GET', '/v1/waitlist')).status, 405)
    assert.deepEqual(kept(v), [])
  })

  test("a browser's preflight from the app's origin is let through", async () => {
    const res = await v.req('OPTIONS', '/v1/waitlist', undefined, undefined, { origin: APP, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' })
    assert.equal(res.status, 204)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
    assert.match(res.headers.get('access-control-allow-methods')!, /\bPOST\b/)
    assert.match(res.headers.get('access-control-allow-headers')!, /\bcontent-type\b/)
  })

  test("a day's cap, counted in the file, and the next day in UTC again", async () => {
    const x = await World.start({ maxWaitlistADay: 2 })
    try {
      const [a, b, c] = [fresh(), fresh(), fresh()]
      for (const email of [a, a, b, c]) assert.equal((await add(x, email)).status, 202)
      assert.deepEqual(kept(x).map((r) => r.email), [a, b], 'the second a kept once; c past the cap, with the same answer')
      await x.notify.close()
      x.open({ maxWaitlistADay: 2 })
      x.base = await x.notify.listen()
      await add(x, c)
      assert.equal(kept(x).length, 2, 'a restart keeps the count')
      x.clock += DAY
      await add(x, c)
      assert.deepEqual(kept(x).map((r) => r.email), [a, b, c])
    } finally {
      await x.close()
    }
  })

  test('the one email goes once to each, then each is deleted; one Resend refuses stays for the next run', async () => {
    const emails = [fresh(), fresh(), fresh()]
    for (const email of emails) await add(v, email)
    v.resend.refuse = true
    assert.deepEqual(await sendOnce(v), { sent: 0, kept: 3 })
    assert.equal(kept(v).length, 3)
    v.resend.refuse = false
    assert.deepEqual(await sendOnce(v), { sent: 3, kept: 0 })
    for (const email of emails) {
      const got = v.resend.to(email)
      assert.equal(got.length, 1)
      assert.equal(got[0]!.subject, 'Face checks are open again on Forest')
      assert.match(got[0]!.text, /^Face checks are open again on Forest: https:\/\/app\.example\n/)
    }
    assert.deepEqual(kept(v), [])
    const file = readFileSync(join(v.dir, 'notify', 'notify.sqlite'))
    for (const email of emails) assert.ok(!file.includes(Buffer.from(email)), 'deleted, and overwritten in the file')
    assert.deepEqual(await sendOnce(v), { sent: 0, kept: 0 })
    assert.equal(v.resend.sent.filter((s) => emails.includes(s.to)).length, 3, 'nothing a second time')
  })

  test('a lost answer stays; run again that day, it goes once', async () => {
    const email = fresh()
    await add(v, email)
    v.resend.lose = 'after'
    assert.deepEqual(await sendOnce(v), { sent: 0, kept: 1 })
    assert.deepEqual(await sendOnce(v), { sent: 1, kept: 0 })
    assert.equal(v.resend.to(email).length, 1)
    assert.deepEqual(kept(v), [])
  })

  test('the command makes no file where there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forest-notify-none-'))
    try {
      const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/send-waitlist.ts', import.meta.url))], {
        env: { PATH: process.env.PATH, DATA_DIR: dir, APP_URL: 'https://app.example', RESEND_API_KEY: 're_test' },
        encoding: 'utf8',
      })
      assert.notEqual(run.status, 0)
      assert.match(run.stderr, /no file at/)
      assert.ok(!existsSync(join(dir, 'notify')))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("Resend's webhook", () => {
  const secret = `whsec_${randomBytes(24).toString('base64')}`
  let r: World
  before(async () => {
    r = await World.start({ webhookSecret: secret })
  })
  after(() => r.close())

  const post = (event: object, sign = secret, at = Math.floor(r.clock / 1000)) => {
    const body = JSON.stringify(event)
    const id = `msg_${randomBytes(8).toString('hex')}`
    const key = Buffer.from(sign.slice('whsec_'.length), 'base64')
    const signature = createHmac('sha256', key).update(`${id}.${at}.${body}`).digest('base64')
    return r.req('POST', '/v1/resend', body, undefined, { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': String(at), 'svix-signature': `v1,${signature}` })
  }

  test('a hard bounce and a complaint remove their email; a soft bounce does not', async () => {
    const hard = await r.subscribed(fresh())
    const complained = await r.subscribed(fresh())
    const soft = await r.subscribed(fresh())
    const emailOf = (s: { secret: string }) => r.notify.emailOfSecret(s.secret)!
    const [h, c, s] = [emailOf(hard), emailOf(complained), emailOf(soft)]
    assert.equal((await post({ type: 'email.bounced', data: { to: [h], bounce: { type: 'Permanent' } } })).status, 200)
    assert.equal((await post({ type: 'email.complained', data: { to: [`Someone <${c}>`] } })).status, 200)
    assert.equal((await post({ type: 'email.bounced', data: { to: [s], bounce: { type: 'Temporary' } } })).status, 200)
    assert.equal(await r.ping(hard.address), 410)
    assert.equal(await r.ping(complained.address), 410)
    assert.equal(await r.ping(soft.address), 201)
  })

  test('an unsigned, wrongly signed or old webhook removes nothing', async () => {
    const kept = await r.subscribed(fresh())
    const email = r.notify.emailOfSecret(kept.secret)!
    const event = { type: 'email.bounced', data: { to: [email], bounce: { type: 'Permanent' } } }
    assert.equal((await post(event, `whsec_${randomBytes(24).toString('base64')}`)).status, 401)
    assert.equal((await post(event, secret, Math.floor(r.clock / 1000) - 600)).status, 401)
    assert.equal((await r.req('POST', '/v1/resend', event)).status, 401)
    assert.equal(await r.ping(kept.address), 201)
  })

  test('without its secret the route is off', async () => {
    const off = await World.start()
    try {
      assert.equal((await off.req('POST', '/v1/resend', {})).status, 404)
    } finally {
      await off.close()
    }
  })
})
