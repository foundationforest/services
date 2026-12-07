// The standard's host check against this host, charging as main.ts makes it, on loopback: every
// check ok, none unchecked, run twice with one seed (the second run deletes and starts again the
// folders the first left), with files on disk and in a bucket.
//
// It pays as an app does. A sponsor's gift funds a folder, which buys pieces from its balance; before
// each run, pieces are spent into the balances of the check's two folders, by their folder ids, so
// their entries and files are paid from them. The check's payment pays the rest, from the body each
// request carries: a knock with a piece of its own, by position; items by pieces spent first into
// their conversation's balance, by the address each names.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { mainKey } from '@foundationforest/keys'
import { type Payment, folderIdOf, readItem, readKnock, splitUnits } from '@foundationforest/hosts'
import { CHECK_LABELS, checkHost } from '@foundationforest/hosts/check'
import { MILLION, type Piece, pieceList, spendInto } from '../client/client.ts'
import { CHOICES } from '../src/choices.ts'
import { priceOf } from '../src/money.ts'
import type { Host } from '../src/host.ts'
import { CREDENTIALS, s3Stub } from './s3.ts'
import { type Sponsor, buyer, moneyHost, piecesOf, sponsorOf } from './world.ts'

/** Each unit `read` reads, or null where one does not read. */
function readAll<T>(units: Uint8Array[], read: (bytes: Uint8Array) => T): T[] | null {
  try {
    return units.map(read)
  } catch {
    return null
  }
}

/** The check's payment, from a stock of pieces: one for each knock; for items, enough spent into each conversation's balance first. */
function payFrom(stock: Piece[]): Payment {
  return async (host, body) => {
    let units: Uint8Array[]
    try {
      units = splitUnits(body, 2)
    } catch {
      return undefined
    }
    const knocks = readAll(units, readKnock)
    if (knocks?.length) return `piece ${pieceList(knocks.map(() => stock.pop()!)).join(' ')}`
    const items = readAll(units, readItem)
    const owed = new Map<string, number>()
    for (const [i, item] of (items ?? []).entries()) owed.set(item.fields.address, (owed.get(item.fields.address) ?? 0) + priceOf(units[i]!.length, CHOICES.dataPerKB))
    for (const [address, price] of owed) await spendInto(host, { conversation: address }, stock.splice(-Math.ceil(price / CHOICES.piece)))
    return undefined
  }
}

/** Pieces for one run: into each check folder's balance (a run takes about 0.36 credits from the first, 7 pieces), and for its knocks and items (about 12). */
const FOLDER_PIECES = 10
const OTHER_PIECES = 16
const RUN_PIECES = 2 * FOLDER_PIECES + OTHER_PIECES

async function checkTwice(host: Host, sponsor: Sponsor) {
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const folders = await Promise.all(CHECK_LABELS.map(async (label) => folderIdOf((await mainKey(seed, label)).publicKey)))
  // Both runs' pieces, and a credit for the bank's own profile entry.
  const bank = await buyer(host, sponsor, Math.ceil((2 * RUN_PIECES * CHOICES.piece) / MILLION) + 1)
  for (const run of ['first', 'second']) {
    const stock = await piecesOf(host, bank, RUN_PIECES)
    for (const folder of folders) await spendInto(host.origin, { folder }, stock.splice(-FOLDER_PIECES))
    const results = await checkHost(host.url, { seed, payment: payFrom(stock) })
    assert.ok(results.length >= 15, `${run} run: ${results.length} checks`)
    assert.deepEqual(results.filter((r) => r.status !== 'ok'), [], `${run} run: every check ok`)
  }
}

describe('the host check, charging', () => {
  test('passes twice with one seed, files on disk', async () => {
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor)
    try {
      await checkTwice(host, sponsor)
    } finally {
      await host.close()
    }
  })

  test('passes twice with one seed, files in a bucket', async () => {
    const s3 = await s3Stub()
    const sponsor = sponsorOf()
    const host = await moneyHost(sponsor, { files: { kind: 's3', endpoint: s3.url, bucket: 'forest', ...CREDENTIALS } })
    try {
      await checkTwice(host, sponsor)
      assert.ok(s3.objects.size > 0, 'the check’s files went to the bucket')
    } finally {
      await host.close()
      await s3.close()
    }
  })
})
