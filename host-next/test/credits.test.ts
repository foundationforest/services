// The credit routes (src/money.ts), through the client an app uses (client/client.ts): buys paid
// from a folder's balance, signed by one of its keys, and paid once; pieces spent into any balance,
// all or none, each once; balances read; gifts redeemed once and billed to their sponsor; packs
// through a stand-in Stripe (stripe.ts); and the piece key, made once.

import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { newKey as newConversationKey, sign } from '@foundationforest/keys'
import { endKey, profileEntry } from '@foundationforest/hosts'
import { addressOf } from '@foundationforest/conversations'
import { genericBatched, publicVerif } from '@cloudflare/privacypass-ts'
import { base58, base64urlnopad as b64u } from '@scure/base'
import { DIRECTORY_PATH, HostSaid, MILLION, PATHS, balanceAt, balanceRead, buy, buyMessage, checkout, collect, referenceOf, giftReference, newSalt, pieceList, redeemPayments, redeemGift, serviceAt, spendInto } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import type { Host } from '../src/host.ts'
import { StripeClient } from '../src/stripe.ts'
import { STRIPE_KEY, stripeStub } from './stripe.ts'
import { buyer, folderOf, moneyHost, newKey, piecesOf, post, profile, scratch, sponsorOf, startHost } from './world.ts'

/** A credit route asked directly: its status and its code. */
async function refused(host: Host, path: string, body: unknown): Promise<[number, string | undefined]> {
  const res = await fetch(`${host.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  return [res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error]
}

/** A host's refusal, by its status and code. */
const said = (status: number, code: string) => (err: unknown) => err instanceof HostSaid && err.status === status && err.code === code

const randomId = () => base58.encode(crypto.getRandomValues(new Uint8Array(32)))

describe('buys', () => {
  test('a folder buys pieces from its balance, signed by a key its profile entry lists with write and no end; the same buy again is paid once', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const before = await balanceAt(host.origin, f.writer)
      const service = (await serviceAt(host.origin))!
      assert.equal(service.piece, CHOICES.piece)
      const b = await buy(service, 3)
      const pieces = await collect(host.origin, f.writer, b)
      assert.equal(pieces.length, 3)
      assert.equal(await balanceAt(host.origin, f.writer), before - 3 * CHOICES.piece)
      assert.deepEqual(await collect(host.origin, f.writer, b), pieces, 'sent again after a lost answer: the same pieces')
      assert.equal(await balanceAt(host.origin, f.writer), before - 3 * CHOICES.piece, 'and nothing more taken')
      assert.equal(await spendInto(host.origin, { folder: f.id }, pieces), 3 * CHOICES.piece)
      assert.equal(await balanceAt(host.origin, f.writer), before)
    } finally {
      await host.close()
    }
  })

  test('refused, taking nothing: a key listed without write, or ended, or not listed; a folder with no profile entry here; a signature for another host; a balance short of the price, which is all it says', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const reading = await newKey(f, ['read'])
      const conversing = await newKey(f, ['read-conversations', 'write-conversations'])
      const ending = await newKey(f, ['write'])
      const unlisted = await newKey(f, ['write'])
      const t = Date.now()
      const listed = await profile(f, { ...f.body, keys: [...(f.body.keys ?? []), reading.listed, conversing.listed, ending.listed] }, t)
      const ended = profileEntry(f.main, await endKey(f.main.secret, listed.fields.body!, ending.writer.id, t + 1), t + 1)
      assert.deepEqual((await post(host.url, '/v1/entries', Buffer.concat([listed.bytes, ended.bytes]))).map((r) => r.ok), [true, true])
      const service = (await serviceAt(host.origin))!
      const before = await balanceAt(host.origin, f.writer)
      for (const w of [reading.writer, conversing.writer, ending.writer, unlisted.writer]) await assert.rejects(collect(host.origin, w, await buy(service, 1)), said(403, 'not_signed'))

      const stranger = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'money/stranger')
      await assert.rejects(collect(host.origin, stranger.writer, await buy(service, 1)), said(403, 'not_signed'), 'a folder whose profile entry is not here')

      const b = await buy(service, 1)
      const elsewhere = sign(f.writer.key, buyMessage('https://elsewhere.example', f.id, b.reference, 1))
      assert.deepEqual(await refused(host, PATHS.buy, { folder: f.id, key: f.writer.id, request: b64u.encode(b.request), signature: b64u.encode(elsewhere) }), [403, 'not_signed'], 'signed for another host')

      await assert.rejects(collect(host.origin, f.writer, await buy(service, 20)), (err: unknown) => {
        assert.ok(said(402, 'not_paid')(err))
        assert.match((err as Error).message, /costs 1 credit, more than the folder's balance here holds$/)
        assert.doesNotMatch((err as Error).message, new RegExp(String(before)), 'never the balance')
        return true
      })
      assert.equal(await balanceAt(host.origin, f.writer), before, 'nothing taken')
    } finally {
      await host.close()
    }
  })

  test('a buy pays for the slots it fills: a request for another key gets an empty slot, and costs nothing', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const before = await balanceAt(host.origin, f.writer)
      const service = (await serviceAt(host.origin))!
      const slots = [...genericBatched.BatchedTokenRequest.deserialize((await buy(service, 3)).request)]
      const other = slots[1]!.tokenRequest as InstanceType<typeof publicVerif.TokenRequest>
      slots[1] = new genericBatched.TokenRequest(new publicVerif.TokenRequest((other.truncatedTokenKeyId + 1) % 256, other.blindedMsg, publicVerif.BLIND_RSA))
      const request = new genericBatched.BatchedTokenRequest(slots).serialize()
      const signature = sign(f.writer.key, buyMessage(host.origin, f.id, await referenceOf(request), 3))
      const res = await fetch(`${host.url}${PATHS.buy}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder: f.id, key: f.writer.id, request: b64u.encode(request), signature: b64u.encode(signature) }) })
      assert.equal(res.status, 200)
      const answered = [...genericBatched.GenericBatchTokenResponse.deserialize(new Uint8Array(await res.arrayBuffer()))]
      assert.deepEqual(answered.map((slot) => slot.tokenResponse !== null), [true, false, true])
      assert.equal(await balanceAt(host.origin, f.writer), before - 2 * CHOICES.piece, 'two pieces, for the two slots filled')
    } finally {
      await host.close()
    }
  })

  test('a folder that left, its profile entry here naming another host: no balance read and no buy, until it comes back; its balance waits', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const before = await balanceAt(host.origin, f.writer)
      const service = (await serviceAt(host.origin))!
      const t = Date.now()
      const here = f.body
      const left = await profile(f, { ...here, hosts: ['https://elsewhere.example'] }, t)
      assert.deepEqual((await post(host.url, '/v1/entries', left.bytes)).map((r) => r.ok), [true])
      // Its profile entry may have grown a few bytes, paid for: what is left is the balance here now.
      const waiting = host.store.balance({ folder: f.id })
      assert.ok(waiting > before - CHOICES.piece)
      await assert.rejects(balanceAt(host.origin, f.writer), said(403, 'not_signed'))
      await assert.rejects(collect(host.origin, f.writer, await buy(service, 1)), said(403, 'not_signed'))
      const back = await profile(f, here, t + 1)
      assert.deepEqual((await post(host.url, '/v1/entries', back.bytes)).map((r) => r.ok), [true])
      assert.equal(await balanceAt(host.origin, f.writer), waiting, 'all of it, back with the folder')
    } finally {
      await host.close()
    }
  })

  test('refused: a body that is not a buy, and more pieces than a buy or a spend takes', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor, { choices: { ...CHOICES, maxBuy: 2, maxSpend: 2 } })
    try {
      const f = await buyer(host, sponsor, 1)
      const service = (await serviceAt(host.origin))!
      await assert.rejects(collect(host.origin, f.writer, await buy(service, 3)), said(400, 'too_many'))
      const pieces = [...(await collect(host.origin, f.writer, await buy(service, 2))), ...(await collect(host.origin, f.writer, await buy(service, 1)))]
      await assert.rejects(spendInto(host.origin, { folder: f.id }, pieces), said(400, 'too_many'))
      const b = await buy(service, 1)
      const good = { folder: f.id, key: f.writer.id, request: b64u.encode(b.request), signature: 'AA' }
      for (const [body, code] of [
        [{ ...good, request: 'AAAA' }, 'not_a_buy'],
        [{ ...good, more: 1 }, 'bad_request'],
        [{ ...good, folder: 'x' }, 'bad_request'],
        ['not json', 'bad_request'],
      ] as const) assert.deepEqual(await refused(host, PATHS.buy, body), [400, code], JSON.stringify(body))
    } finally {
      await host.close()
    }
  })
})

describe('spends', () => {
  test('pieces go into any balance, a folder’s or a conversation’s, held here or not, all of them or none; a piece spends once, and only where it was sold', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    const other = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      const [p0, p1, p2, p3] = await piecesOf(host, f, 4)
      const nobody = randomId()
      assert.equal(await spendInto(host.origin, { folder: nobody }, [p0!]), CHOICES.piece, 'a folder the host holds nothing for')
      assert.equal(host.store.balance({ folder: nobody }), CHOICES.piece)
      const address = await addressOf(newConversationKey())
      assert.equal(await spendInto(host.origin, { conversation: address }, [p1!]), CHOICES.piece)
      assert.equal(await balanceAt(host.origin, { conversation: address }), CHOICES.piece)

      await assert.rejects(spendInto(host.origin, { folder: f.id }, [p2!, p0!]), said(409, 'spent'))
      assert.equal(await spendInto(host.origin, { folder: f.id }, [p2!]), CHOICES.piece, 'the one not spent before was not taken')
      await assert.rejects(spendInto(host.origin, { folder: f.id }, [p3!, p3!]), said(400, 'bad_request'))

      const theirs = await piecesOf(other, await buyer(other, sponsor, 1), 1)
      await assert.rejects(spendInto(host.origin, { folder: f.id }, theirs), said(400, 'piece'), 'a piece another host sold')
      const changed = b64u.decode(pieceList([p3!])[0]!)
      changed[changed.length - 1]! ^= 1
      await assert.rejects(spendInto(host.origin, { folder: f.id }, [changed]), said(400, 'piece'), 'a piece whose signature does not hold')
      assert.equal(await spendInto(host.origin, { folder: f.id }, [p3!]), CHOICES.piece)
    } finally {
      await host.close()
      await other.close()
    }
  })
})

describe('balance reads', () => {
  test('a folder’s, to a key it lists with write and no end, signed within ten minutes of the host’s clock; a conversation’s, by its address', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const f = await buyer(host, sponsor, 1)
      assert.equal(await balanceAt(host.origin, f.writer), host.store.balance({ folder: f.id }))
      const reading = await newKey(f, ['read'])
      assert.ok((await post(host.url, '/v1/entries', (await profile(f, { ...f.body, keys: [...(f.body.keys ?? []), reading.listed] }, Date.now())).bytes))[0]!.ok)
      for (const [body, what] of [
        [balanceRead(host.origin, f.writer, Date.now() - 11 * 60_000), 'signed eleven minutes ago'],
        [balanceRead(host.origin, reading.writer), 'by a key listed without write'],
        [{ ...balanceRead(host.origin, f.writer), folder: randomId() }, 'for another folder'],
        [balanceRead('https://elsewhere.example', f.writer), 'for another host'],
      ] as const) assert.deepEqual(await refused(host, PATHS.balance, body), [403, 'not_signed'], what)
      assert.equal(await balanceAt(host.origin, { conversation: randomId() }), 0, 'a conversation never paid into')
    } finally {
      await host.close()
    }
  })
})

describe('gifts', () => {
  test('a sponsor’s ticket adds its credits to the folder, once; the bill counts them', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const folder = randomId()
      const salt = newSalt()
      const ticket = sponsor.ticket(host.origin, await giftReference(folder, salt), 10)
      assert.equal(await redeemGift(host.origin, folder, salt, ticket), 10 * MILLION)
      assert.equal(host.store.balance({ folder }), 10 * MILLION)
      await assert.rejects(redeemGift(host.origin, folder, salt, ticket), said(409, 'used'))
      const again = newSalt()
      assert.equal(await redeemGift(host.origin, folder, again, sponsor.ticket(host.origin, await giftReference(folder, again), 5)), 5 * MILLION)
      assert.deepEqual(host.money!.bill(), { [sponsor.id]: 15 })
    } finally {
      await host.close()
    }
  })

  test('refused, adding nothing: a ticket for another host, another folder or salt, another number of credits, or by a sponsor it does not take', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      const folder = randomId()
      const salt = newSalt()
      const reference = await giftReference(folder, salt)
      const ticket = sponsor.ticket(host.origin, reference, 10)
      const [id, , signature] = ticket.split('.')
      for (const [body, what] of [
        [{ folder, salt, ticket: sponsor.ticket('https://elsewhere.example', reference, 10) }, 'for another host'],
        [{ folder: randomId(), salt, ticket }, 'into another folder'],
        [{ folder, salt: newSalt(), ticket }, 'with another salt'],
        [{ folder, salt, ticket: `${id}.11.${signature}` }, 'its credits changed'],
        [{ folder, salt, ticket: sponsorOf().ticket(host.origin, reference, 10) }, 'by a sponsor it does not take'],
      ] as const) assert.deepEqual(await refused(host, PATHS.redeem, body), [403, 'not_signed'], what)
      assert.deepEqual(await refused(host, PATHS.redeem, { folder, ticket }), [400, 'bad_request'])
      assert.equal(host.store.balance({ folder }), 0)
      assert.deepEqual(host.money!.bill(), {})
    } finally {
      await host.close()
    }
  })
})

describe('payments', () => {
  const PRICES = { price_small: { unit_amount: 500, currency: 'usd' }, price_large: { unit_amount: 2500, currency: 'usd' } }
  const APP = 'https://app.example'
  const paymentHost = (stripe: { url: string }, dataDir = scratch()) =>
    startHost({ dataDir, money: { payments: { stripe: new StripeClient({ secretKey: STRIPE_KEY, baseUrl: stripe.url }), packs: { 500: 'price_small', 2500: 'price_large' }, appOrigins: [APP] } } })

  test('a pack: Stripe’s page, its payment kept first, then redeemed into the folder once paid, once', async () => {
    const stripe = await stripeStub(PRICES)
    const host = await paymentHost(stripe)
    try {
      assert.deepEqual((await serviceAt(host.origin))!.packs, [
        { credits: 500, price: { amount: 500, currency: 'usd' } },
        { credits: 2500, price: { amount: 2500, currency: 'usd' } },
      ])
      const folder = randomId()
      const kept: string[] = []
      const url = await checkout(host.origin, folder, 500, `${APP}/#/credits`, (payment) => void kept.push(payment))
      assert.equal(kept.length, 1, 'kept before the page is opened')
      const session = stripe.sessions.get(kept[0]!)!
      assert.equal(url, session.url)
      assert.deepEqual([session.metadata, session.price, session.success_url], [{ forest: 'credits', folder, credits: '500' }, 'price_small', `${APP}/#/credits`])

      assert.deepEqual(await redeemPayments(host.origin, kept), { added: 0, left: kept }, 'not paid yet: kept')
      stripe.pay(kept[0]!)
      assert.deepEqual(await redeemPayments(host.origin, kept), { added: 500 * MILLION, left: [] })
      assert.equal(host.store.balance({ folder }), 500 * MILLION)
      assert.deepEqual(await refused(host, PATHS.redeem, { payment: kept[0] }), [409, 'used'])
      assert.deepEqual(await redeemPayments(host.origin, kept), { added: 0, left: [] }, 'redeemed before: dropped')

      const late = await checkout(host.origin, folder, 2500, APP, () => {})
      const expired = [...stripe.sessions.values()].find((s) => s.url === late)!.id
      stripe.expire(expired)
      assert.deepEqual(await refused(host, PATHS.redeem, { payment: expired }), [410, 'expired'])
      stripe.other('cs_test_theirs')
      for (const payment of ['cs_test_nothere', 'cs_test_theirs']) assert.deepEqual(await refused(host, PATHS.redeem, { payment }), [404, 'unknown'], payment)
      assert.deepEqual(await redeemPayments(host.origin, [expired, 'cs_test_nothere']), { added: 0, left: [] }, 'expired or unknown: dropped')
      assert.equal(host.store.balance({ folder }), 500 * MILLION)
    } finally {
      await host.close()
      await stripe.close()
    }
  })

  test('refused: a return page on an origin it does not list, a pack it does not sell; and with no Stripe, no packs', async () => {
    const stripe = await stripeStub(PRICES)
    const host = await paymentHost(stripe)
    const none = await startHost({ money: {} })
    try {
      const folder = randomId()
      for (const [body, code] of [
        [{ folder, credits: 500, returnUrl: 'https://elsewhere.example/' }, 'bad_return_url'],
        [{ folder, credits: 500, returnUrl: 'not a page' }, 'bad_return_url'],
        [{ folder, credits: 100, returnUrl: APP }, 'bad_request'],
        [{ folder: 'x', credits: 500, returnUrl: APP }, 'bad_request'],
      ] as const) assert.deepEqual(await refused(host, PATHS.payment, body), [400, code], JSON.stringify(body))
      assert.equal(stripe.sessions.size, 0)
      assert.deepEqual((await serviceAt(none.origin))!.packs, [])
      for (const [path, body] of [[PATHS.payment, { folder, credits: 500, returnUrl: APP }], [PATHS.redeem, { payment: 'cs_test_any' }]] as const) {
        assert.deepEqual(await refused(none, path, body), [503, 'not_for_sale'], path)
      }
    } finally {
      await host.close()
      await none.close()
      await stripe.close()
    }
  })

  test('Stripe failing: 502 payment_unavailable, logged by its status and codes, naming no payment; a pack’s price null until Stripe answers', async () => {
    const stripe = await stripeStub(PRICES)
    const host = await paymentHost(stripe)
    const logged: string[] = []
    const log = console.error
    console.error = (text: string) => void logged.push(text)
    try {
      const folder = randomId()
      const kept: string[] = []
      await checkout(host.origin, folder, 500, APP, (p) => void kept.push(p))
      stripe.pay(kept[0]!)
      stripe.fail(true)
      for (const [path, body] of [[PATHS.payment, { folder, credits: 500, returnUrl: APP }], [PATHS.redeem, { payment: kept[0] }]] as const) {
        assert.deepEqual(await refused(host, path, body), [502, 'payment_unavailable'], path)
      }
      assert.deepEqual(await redeemPayments(host.origin, kept), { added: 0, left: kept }, 'kept, to redeem later')
      assert.deepEqual(logged.slice(0, 2), ['502 /credits/payment: Stripe answered 500 to a new payment (api_error)', '502 /credits/redeem: Stripe answered 500 to a payment (api_error)'])
      assert.ok(logged.every((l) => !l.includes('cs_test') && !l.includes(folder)), 'no payment and no folder in the log')

      const later = await paymentHost(stripe)
      try {
        assert.deepEqual((await serviceAt(later.origin))!.packs.map((p) => p.price), [null, null])
      } finally {
        await later.close()
      }
      stripe.fail(false)
      assert.deepEqual(await redeemPayments(host.origin, kept), { added: 500 * MILLION, left: [] })
    } finally {
      console.error = log
      await host.close()
      await stripe.close()
    }
  })
})

describe('the piece key', () => {
  test('made at the first start, read by its owner alone, and the same on every start after', async () => {
    const dataDir = scratch()
    const first = await startHost({ dataDir, money: {} })
    const key = (await serviceAt(first.origin))!.key
    await first.close()
    assert.equal(statSync(join(dataDir, 'credits', 'key.der')).mode & 0o777, 0o600)
    assert.equal(statSync(join(dataDir, 'credits')).mode & 0o777, 0o700)
    const again = await startHost({ dataDir, money: {} })
    try {
      assert.deepEqual((await serviceAt(again.origin))!.key, key)
    } finally {
      await again.close()
    }
  })

  test('a host that does not charge has none of the credit routes', async () => {
    const host = await startHost()
    try {
      for (const path of [DIRECTORY_PATH, ...Object.values(PATHS)]) assert.equal((await fetch(`${host.url}${path}`, { method: path === DIRECTORY_PATH ? 'GET' : 'POST' })).status, 404, path)
    } finally {
      await host.close()
    }
  })
})
