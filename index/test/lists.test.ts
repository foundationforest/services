// The hosts and verifier lists in lists/, as shipped and as a person might replace them, and the
// file the index keeps: its own, inside DATA_DIR/index/, never one it did not make.

import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Index } from '../src/index.ts'
import { checkHosts, checkVerifiers, readLists } from '../src/lists.ts'
import { LISTED, samplePlaces, scratch, testSecret } from './world.ts'

test('the lists as shipped: the foundation\'s host, the verifier\'s three keys, and the test people\'s', () => {
  const lists = readLists()
  assert.deepEqual(lists.hosts, ['https://host.forest.foundation'])
  assert.deepEqual(
    lists.verifiers.map((v) => [v.name, v.confidence]),
    [
      ['verifier.forest.foundation', 75],
      ['verifier.forest.foundation', 95],
      ['verifier.forest.foundation', 99],
      ['Forest test people, not real', 75],
    ],
  )
  assert.deepEqual(lists.verifiers.map((v) => v.key), [
    '26ef9ff08cbd96a2fc884bfeae1837a139be1f497caabe9e5f61029f193e2496',
    '43af71814ebc5c52a82f1424c92562c83d0a7e8a1e5a057cdf2d21cccc15ee01',
    '5e13f885e2e9d40c06c49ed687b847555aeac3d5a91015f7e6f2b33b5a865d19',
    'a6a7b8ae4cf08b5fcc080bca411a8a641d8794268ca1e29cd67efb4360e6442d',
  ])
})

test('a list that is not exactly right stops the start, and says why', () => {
  const key = LISTED[0]!.key
  for (const [value, why] of [
    [{ hosts: [] }, /at least one host/],
    [{ hosts: ['https://host.example/'] }, /not an https origin/],
    [{ hosts: ['http://host.example'] }, /not an https origin/],
    [{ hosts: ['http://127.0.0.1:4000'] }, /not an https origin/],
    [{ hosts: ['https://a.example', 'https://a.example'] }, /twice/],
    [{ hosts: ['https://a.example'], more: 1 }, /does not take: more/],
  ] as const)
    assert.throws(() => checkHosts(value), why)
  for (const [value, why] of [
    [{ keys: [{ key: key.toUpperCase(), name: 'v', confidence: 1 }] }, /64 lowercase hex/],
    // A typo in a real key: 64 hex characters, but no point of the curve.
    [{ keys: [{ key: '00'.repeat(32), name: 'v', confidence: 1 }] }, /no point of the curve/],
    [{ keys: [{ key: `${key.slice(0, 63)}${key.at(-1) === '0' ? '1' : '0'}`, name: 'v', confidence: 1 }] }, /no point of the curve/],
    [{ keys: [{ key, name: '', confidence: 1 }] }, /name/],
    [{ keys: [{ key, name: 'v', confidence: 101 }] }, /0 to 100/],
    [{ keys: [{ key, name: 'v', confidence: 1.5 }] }, /0 to 100/],
    [{ keys: [{ key, name: 'v', confidence: 1, until: -1 }] }, /ms since 1970/],
    [{ keys: [{ key, name: 'v', confidence: 1, face: true }] }, /does not take: face/],
    [{ keys: [{ key, name: 'v' }] }, /needs confidence/],
    [{ keys: [LISTED[0], LISTED[0]] }, /twice/],
  ] as const)
    assert.throws(() => checkVerifiers(value), why)
  assert.deepEqual(checkVerifiers({ keys: [{ key, name: 'v', confidence: 0, until: 5 }] }), [{ key, name: 'v', confidence: 0, until: 5 }])
})

test('its file is its own, in index/ inside DATA_DIR: what else is there stays, and a file it did not make is refused', async () => {
  const dataDir = scratch()
  writeFileSync(join(dataDir, 'index.sqlite'), 'the old index\'s file')
  const index = new Index({ secret: testSecret, dataDir, lists: { hosts: ['https://host.example'], verifiers: LISTED }, url: 'https://index.test', log: () => {}, places: await samplePlaces() })
  await index.close()
  assert.deepEqual(readdirSync(dataDir).sort(), ['index', 'index.sqlite'])
  assert.deepEqual(readdirSync(join(dataDir, 'index')), ['index.sqlite'])

  const other = scratch()
  mkdirSync(join(other, 'index'))
  const db = new DatabaseSync(join(other, 'index', 'index.sqlite'))
  db.exec('CREATE TABLE something (x)')
  db.close()
  const places = await samplePlaces()
  assert.throws(() => new Index({ secret: testSecret, dataDir: other, lists: { hosts: ['https://host.example'], verifiers: LISTED }, url: 'https://index.test', places }), /is not this index's file/)
})
