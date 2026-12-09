// A gift's ticket, as host-next checks it: for that host, the reference the app sent and the count
// the check's gift gives, signed by the verifier's sponsor key; the same reference gives the same
// ticket; anything but a reference is refused; and what the file keeps of it, a hash.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { base58 } from '@scure/base'

import { giftReference, newSalt, redeemGift } from '../../host-next/client/client.ts'
import { Host } from '../../host-next/src/host.ts'

import { referenceHash, ticketFor } from '../src/gift.ts'
import { INFO, secretFrom } from '../src/secret.ts'
import { secretJson } from './fakes.ts'

const sponsor = await secretFrom(secretJson().bytes).ed25519(INFO.sponsor)
const dir = mkdtempSync(join(tmpdir(), 'forest-gift-'))
const host = new Host({ dataDir: dir, money: { sponsors: [sponsor.publicKey] } })
await host.listen()
const gift = { origin: host.origin, credits: { face: 2, id: 3 } }
after(async () => {
  await host.close()
  rmSync(dir, { recursive: true, force: true })
})

const randomFolder = () => base58.encode(crypto.getRandomValues(new Uint8Array(32)))

test('a ticket for the reference, of the check’s gift, which the host takes from the sponsor it lists', async () => {
  for (const [check, n] of [['face', 2], ['id', 3]] as const) {
    const folder = randomFolder()
    const salt = newSalt()
    const reference = await giftReference(folder, salt)
    const ticket = ticketFor(gift, check, reference, sponsor)
    assert.notEqual(ticket, 'bad_gift')
    assert.deepEqual(ticket.split('.').slice(0, 2), [sponsor.publicKey, String(n)], 'it names the sponsor and the check’s credits')
    assert.equal(ticketFor(gift, check, reference, sponsor), ticket, 'the same reference, the same ticket')
    assert.equal(await redeemGift(host.origin, folder, salt, ticket), n * 1_000_000)
    assert.equal(host.store.balance({ folder }), n * 1_000_000, 'the folder holds the gift, in millionths of a credit')
  }
  assert.deepEqual(host.money!.bill(), { [sponsor.publicKey]: 5 }, 'the host bills the sponsor what its tickets gave')
})

test('anything but a reference is bad_gift', () => {
  for (const reference of ['nope', 7, null, {}, '1'.repeat(31)]) {
    assert.equal(ticketFor(gift, 'face', reference, sponsor), 'bad_gift', JSON.stringify(reference))
  }
})

test('what the file keeps of the reference: a hash of it', () => {
  const [a, b] = ['7DnNQWuv73SsNFLxVwWVCkiVf8kALjb49FdZTbndc7KA', '2JuNCurwpbDj4YDaMEPQprnGod5cAJFZrAdqHVQogyr9']
  assert.deepEqual(referenceHash(a), referenceHash(a))
  assert.notDeepEqual(referenceHash(a), referenceHash(b))
  assert.equal(referenceHash(a).length, 32)
})
