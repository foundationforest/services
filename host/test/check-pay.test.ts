// The host check's payment (scripts/check-host.ts): items paid from the stock at the rates the host's
// directory gives; a rate of 0 spends no piece.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newKey } from '@foundationforest/keys'
import { startItem } from '@foundationforest/conversations'
import type { Piece, Service } from '../client/client.ts'
import { payFrom } from '../scripts/check-host.ts'
import { folderOf } from './world.ts'

test('a rate of 0 spends no piece of the stock', async () => {
  const a = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'check/pay')
  const item = await startItem(a.writer, newKey(), 'http://127.0.0.1:9', [a.id], Date.now())
  const stock: Piece[] = Array.from({ length: 3 }, (_, i) => ({ service: 'http://127.0.0.1:9', piece: `p${i}` }))
  const free: Service = { origin: 'http://127.0.0.1:9', key: new Uint8Array(0), unit: 'writes at this host', piece: 50_000, rates: { entry: 0, item: 0, file: 0 }, packs: [] }
  assert.equal(await payFrom(stock, free)('http://127.0.0.1:9', item.bytes), undefined)
  assert.equal(stock.length, 3, 'every piece left')
})
