// The buyer's side (client/client.ts) alone, against Cloudflare's own Privacy Pass `Issuer` and `Origin`:
// the directory, the buy, the pieces finished and listed, a buy finished later from what the app
// keeps, every answer that must finish nothing, and the host's own blind signing (src/pieces.ts),
// which answers as Cloudflare's `Issuer` does, byte for byte. Then the rest an app does with it: the
// texts a key signs, a gift's reference, credits as text, a knock's payment and what it spent,
// payments kept and redeemed, and when to refill. The host's routes through this client are
// credits.test.ts.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { Token, genericBatched, publicVerif } from '@cloudflare/privacypass-ts'
import { knock } from '@foundationforest/conversations'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { base58, base64urlnopad as b64u } from '@scure/base'
import {
  PIECE_TYPE,
  type Pending,
  balanceMessage,
  buy,
  buyMessage,
  challengeOf,
  checkPending,
  checkout,
  creditsText,
  finish,
  giftReference,
  knockPayment,
  millionthsOf,
  newSalt,
  pieceList,
  redeemPayments,
  referenceOf,
  refillDelay,
  serviceOf,
  spentBy,
  ticketMessage,
} from '../client/client.ts'
import { answer, checkPiece, keyFrom, pieceCheck } from '../src/pieces.ts'
import { first, folderOf } from './world.ts'

const { BLIND_RSA, BlindRSAMode, Issuer, Origin, getPublicKeyBytes } = publicVerif
const T = Date.UTC(2026, 9, 9)

/** A stand-in host: an RSA-2048 piece key, Cloudflare's `Issuer` for it, and its directory. */
async function service(origin: string) {
  const keys = await Issuer.generateKey(BlindRSAMode.PSS, { modulusLength: 2048, publicExponent: Uint8Array.from([1, 0, 1]) })
  const issuer = new Issuer(BlindRSAMode.PSS, new URL(origin).host, keys.privateKey, keys.publicKey)
  const key = await getPublicKeyBytes(keys.publicKey)
  const directory = {
    'issuer-request-uri': `${origin}/credits/buy`,
    'token-keys': [{ 'token-type': 2, 'token-key': b64u.encode(key), 'not-before': T / 1000 - 60 }],
    'forest-credit': { unit: 'writes at this host', piece: '0.05', rates: { entry: '0.0036', item: '0.0036', file: '0.00037' }, packs: [{ credits: 500, price: { amount: 500, currency: 'usd' } }, { credits: 2500, price: null }] },
  }
  // What a host does with a paid buy: sign every request in it, blind, and answer.
  const answered = async (bytes: Uint8Array) => (await new genericBatched.Issuer(issuer).issue(genericBatched.BatchedTokenRequest.deserialize(bytes))).serialize()
  return { origin, keys, key, directory, answer: answered, info: serviceOf(origin, directory, T) }
}
const stand = await service('https://host-a.example')
const other = await service('https://host-b.example')

test('a host is what its Privacy Pass directory says, and its forest-credit entry', () => {
  const s = stand.info
  assert.deepEqual(s.key, stand.key)
  assert.deepEqual([s.unit, s.piece, s.rates, s.packs], ['writes at this host', 50_000, { entry: 3600, item: 3600, file: 370 }, stand.directory['forest-credit'].packs])
  const d = stand.directory
  const later = { 'token-type': 2, 'token-key': b64u.encode(other.key), 'not-before': T / 1000 + 3600 }
  assert.deepEqual(serviceOf(stand.origin, { ...d, 'token-keys': [...d['token-keys'], later] }, T).key, stand.key, 'a key counts from its not-before')
  assert.deepEqual(serviceOf(stand.origin, { ...d, 'token-keys': [...d['token-keys'], later] }, T + 7200_000).key, other.key, 'then the latest counts')
  const credit = d['forest-credit']
  const bad: [string, unknown][] = [
    ['no forest-credit', { ...d, 'forest-credit': undefined }],
    ['no unit', { ...d, 'forest-credit': { ...credit, unit: '' } }],
    ['a piece worth 0', { ...d, 'forest-credit': { ...credit, piece: '0' } }],
    ['a piece as a number', { ...d, 'forest-credit': { ...credit, piece: 0.05 } }],
    ['no rates', { ...d, 'forest-credit': { ...credit, rates: undefined } }],
    ['no file rate', { ...d, 'forest-credit': { ...credit, rates: { entry: '0.0036', item: '0.0036' } } }],
    ['a rate as a number', { ...d, 'forest-credit': { ...credit, rates: { ...credit.rates, entry: 0.0036 } } }],
    ['no packs', { ...d, 'forest-credit': { ...credit, packs: undefined } }],
    ['a pack of no credits', { ...d, 'forest-credit': { ...credit, packs: [{ credits: 0, price: null }] } }],
    ['a pack priced in nothing', { ...d, 'forest-credit': { ...credit, packs: [{ credits: 5, price: { amount: 5 } }] } }],
    ['no type 2 key', { ...d, 'token-keys': [{ ...d['token-keys'][0], 'token-type': 1 }] }],
  ]
  for (const [why, dir] of bad) assert.throws(() => serviceOf(stand.origin, dir, T), Error, why)
  assert.throws(() => serviceOf('http://host-a.example', d, T), /origin/, 'https, or loopback')
  assert.equal(challengeOf(stand.origin).issuerName, 'host-a.example')
  assert.equal(challengeOf(stand.origin).redemptionContext.length, 0, 'no context: bought ahead and kept')
})

test('a buy: blinded requests, and the reference its signature names', async () => {
  const b = await buy(stand.info, 3)
  assert.equal(b.reference, base58.encode(createHash('sha256').update(b.request).digest()))
  assert.equal(b.reference, await referenceOf(b.request))
  assert.equal([...genericBatched.BatchedTokenRequest.deserialize(b.request)].length, 3)
  assert.equal(b.pending.blinds.length, 3)
  for (const blind of b.pending.blinds) {
    const nonce = Buffer.from(b64u.decode(blind.nonce))
    assert.equal(Buffer.from(b.request).indexOf(nonce), -1, 'the nonce a piece will carry is nowhere in the buy')
  }
  await assert.rejects(buy(stand.info, 0), /one or more/)
  await assert.rejects(buy(stand.info, 1.5), /one or more/)
})

test('the pieces: finished from the answer, each a Privacy Pass token Cloudflare’s origin checks, listed for a spend', async () => {
  const b = await buy(stand.info, 2)
  const pieces = await finish(b.pending, await stand.answer(b.request))
  assert.equal(pieces.length, 2)
  for (const [i, p] of pieces.entries()) {
    assert.equal(p.service, stand.origin)
    const token = Token.deserialize(BLIND_RSA, b64u.decode(p.piece))
    assert.equal(token.authInput.tokenType, PIECE_TYPE)
    assert.deepEqual(token.authInput.nonce, b64u.decode(b.pending.blinds[i]!.nonce), 'it carries the nonce the app kept')
    assert.equal(await new Origin(BlindRSAMode.PSS).verify(token, stand.keys.publicKey), true, 'a Privacy Pass token, as Cloudflare checks one')
  }
  const list = pieceList(pieces)
  assert.deepEqual(list, pieces.map((p) => p.piece), 'each piece as the app keeps it')
  assert.deepEqual(pieceList(pieces.map((p) => b64u.decode(p.piece))), list, 'the same from bytes')
  assert.throws(() => pieceList([...list, 'AAAA']), /not a piece/)
})

test('the host’s own blind signing answers as Cloudflare’s Issuer does, and its check takes Cloudflare’s pieces, of its own host and key alone', async () => {
  const key = await keyFrom(new Uint8Array(await crypto.subtle.exportKey('pkcs8', stand.keys.privateKey)))
  assert.deepEqual(key.published, stand.key, 'the key the directory publishes')
  const b = await buy(stand.info, 2)
  const { response: answered, filled } = answer(b.request, key)
  assert.deepEqual(answered, await stand.answer(b.request), 'byte for byte: RSABSSA-SHA384-PSS-Deterministic')
  assert.equal(filled, 2, 'both slots filled')
  const pieces = await finish(b.pending, answered)
  const ids = pieces.map((p) => checkPiece(p.piece, pieceCheck(stand.origin, key)))
  assert.deepEqual(ids, b.pending.blinds.map((blind) => Buffer.from(b64u.decode(blind.nonce)).toString('hex')), 'each by its nonce')
  assert.equal(checkPiece(pieces[0]!.piece, pieceCheck(other.origin, key)), null, 'another host’s challenge')
  const o = await buy(other.info, 1)
  const [theirs] = await finish(o.pending, await other.answer(o.request))
  assert.equal(checkPiece(theirs!.piece, pieceCheck(stand.origin, key)), null, 'another key’s piece')
  const changed = b64u.decode(pieces[0]!.piece)
  changed[changed.length - 1]! ^= 1
  for (const text of [b64u.encode(changed), `${pieces[0]!.piece}=`, pieces[0]!.piece.slice(1), 42]) assert.equal(checkPiece(text, pieceCheck(stand.origin, key)), null, String(text))
})

test('the same buy answered twice gives the same pieces; what the app keeps finishes it later', async () => {
  const b = await buy(stand.info, 2)
  const once = await stand.answer(b.request)
  const again = await stand.answer(b.request)
  assert.deepEqual(again, once, 'a lost answer costs nothing: sending again signs the same')
  const kept = JSON.parse(JSON.stringify(b.pending)) as Pending
  checkPending(kept)
  assert.deepEqual(await finish(kept, again), await finish(b.pending, once))
})

test('refused: an answer for another buy, an empty slot, a slot too few; a pending buy of another shape', async () => {
  const mine = await buy(stand.info, 1)
  const theirs = await buy(stand.info, 1)
  await assert.rejects(finish(mine.pending, await stand.answer(theirs.request)), /does not hold for this buy/)
  const empty = new genericBatched.GenericBatchTokenResponse([new genericBatched.OptionalTokenResponse(null)]).serialize()
  await assert.rejects(finish(mine.pending, empty), /holds no piece/)
  const two = await buy(stand.info, 2)
  await assert.rejects(finish(two.pending, await stand.answer(mine.request)), /1 slots for 2 pieces/)
  const ok: Pending = { service: 'https://host-a.example', key: 'AA', request: 'AA', blinds: [{ nonce: 'AA', inverse: 'AA' }] }
  checkPending(ok)
  for (const p of [null, { ...ok, more: 1 }, { ...ok, service: 'host-a.example' }, { ...ok, blinds: [] }, { ...ok, blinds: [{ nonce: 'AA' }] }]) assert.throws(() => checkPending(p))
})

test('what a key signs, and what a sponsor signs: each names its host and what it is for', () => {
  const folder = base58.encode(new Uint8Array(32).fill(1))
  const reference = base58.encode(new Uint8Array(32).fill(2))
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  assert.equal(text(buyMessage(stand.origin, folder, reference, 3)), `forest credit buy\nhttps://host-a.example\n${folder}\n${reference}\n3`)
  assert.equal(text(balanceMessage(stand.origin, folder, T)), `forest balance\nhttps://host-a.example\n${folder}\n${T}`)
  assert.equal(text(ticketMessage(stand.origin, reference, 10)), `forest credit ticket\nhttps://host-a.example\n${reference}\n10`, 'a ticket’s text, unchanged')
  assert.throws(() => buyMessage(stand.origin, 'x', reference, 3), /folder id/)
  assert.throws(() => buyMessage(stand.origin, folder, reference, 0), /one or more/)
  assert.throws(() => balanceMessage(stand.origin, folder, -1), /whole milliseconds/)
})

test('a gift’s reference: SHA-256 of the folder id’s bytes and the salt’s, so the sponsor sees neither', async () => {
  const folder = base58.encode(new Uint8Array(32).fill(3))
  const salt = newSalt()
  assert.equal(base58.decode(salt).length, 32)
  assert.notEqual(newSalt(), salt)
  const bytes = Buffer.concat([base58.decode(folder), base58.decode(salt)])
  assert.equal(await giftReference(folder, salt), base58.encode(createHash('sha256').update(bytes).digest()))
  assert.notEqual(await giftReference(folder, newSalt()), await giftReference(folder, salt), 'a new salt, a new reference')
  await assert.rejects(giftReference(folder, 'short'), /salt/)
})

test('credits as text, in millionths: at most six decimals, and back', () => {
  for (const [text, millionths] of [['0', 0], ['0.05', 50_000], ['0.0036', 3_600], ['1', 1_000_000], ['1.11', 1_110_000], ['0.000001', 1], ['500', 500_000_000]] as const) {
    assert.equal(millionthsOf(text), millionths, text)
    assert.equal(creditsText(millionths), text, String(millionths))
  }
  for (const text of ['0.0000001', '.5', '01', '1.', '-1', '1e3', 5, '']) assert.equal(millionthsOf(text), null, String(text))
})

test('a knock’s payment: each knock’s own piece, by position, in each half; none for anything else', async () => {
  const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'client/knocks')
  const p = await first(f, [stand.origin], T)
  const knocks = await Promise.all(Array.from({ length: 4 }, () => knock(newConversationKey(), stand.origin, p)))
  const b = await buy(stand.info, 4)
  const pieces = await finish(b.pending, await stand.answer(b.request))
  const payment = knockPayment(knocks, (host) => (host === stand.origin ? pieces : []))
  const list = pieceList(pieces)
  const body = (...ks: number[]) => Buffer.concat(ks.map((i) => knocks[i]!.bytes))
  assert.equal(await payment(stand.origin, body(0, 1, 2, 3)), `piece ${list.join(' ')}`)
  assert.equal(await payment(stand.origin, body(3, 1)), `piece ${list[3]} ${list[1]}`, 'a half: its own knocks’ pieces')
  assert.equal(await payment(other.origin, body(0)), undefined, 'a host that sold no piece given')
  assert.equal(await payment(stand.origin, p.bytes), undefined, 'not knocks')
  const stranger = await knock(newConversationKey(), stand.origin, p)
  assert.equal(await payment(stand.origin, Buffer.concat([knocks[0]!.bytes, stranger.bytes])), undefined, 'a knock it has no piece for')
  const results = [
    { i: 0, ok: true },
    { i: 1, ok: true, message: 'already here' },
    { i: 2, ok: false, error: 'refused' },
    { i: 3, ok: true },
  ]
  assert.deepEqual(spentBy(results, pieces), { spent: [pieces[0], pieces[3]], kept: [pieces[1], pieces[2]] }, 'already here and refused spend nothing')
})

test('payments: kept before the page opens; redeemed, used, expired or unknown ones dropped, the rest kept', async () => {
  const order: string[] = []
  const answers: Record<string, [number, object]> = {
    cs_test_paid: [200, { added: 500_000_000 }],
    cs_test_used: [409, { error: 'used' }],
    cs_test_expired: [410, { error: 'expired' }],
    cs_test_unknown: [404, { error: 'unknown' }],
    cs_test_waiting: [402, { error: 'not_paid' }],
    cs_test_down: [502, { error: 'payment_unavailable' }],
  }
  const fake = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { payment?: string }
    if (url.endsWith('/credits/payment')) {
      order.push('asked')
      return Response.json({ payment: 'cs_test_new', url: 'https://checkout.stripe.com/c/pay/cs_test_new' })
    }
    if (body.payment === 'cs_test_offline') throw new TypeError('fetch failed')
    const [status, json] = answers[body.payment!]!
    return Response.json(json, { status })
  }) as typeof fetch
  const url = await checkout(stand.origin, 'folder', 500, 'https://app.example', (payment) => void order.push(`kept ${payment}`), fake)
  order.push(`opened ${url}`)
  assert.deepEqual(order, ['asked', 'kept cs_test_new', 'opened https://checkout.stripe.com/c/pay/cs_test_new'])
  await assert.rejects(checkout(stand.origin, 'folder', 500, 'https://app.example', () => Promise.reject(new Error('the disk is full')), fake), /disk is full/, 'not kept: no page')
  assert.deepEqual(await redeemPayments(stand.origin, [...Object.keys(answers), 'cs_test_offline'], fake), { added: 500_000_000, left: ['cs_test_waiting', 'cs_test_down', 'cs_test_offline'] })
})

test('a stock runs low, and is refilled at a random time in the next hour, never at once', () => {
  assert.equal(refillDelay(() => 0), 0)
  assert.equal(refillDelay(() => 0.5), 1_800_000)
  assert.ok(refillDelay(() => 0.999_999_9) < 3_600_000)
  const delays = Array.from({ length: 100 }, () => refillDelay())
  assert.ok(delays.every((d) => Number.isInteger(d) && d >= 0 && d < 3_600_000) && new Set(delays).size > 90)
})
