// The verifier's secret and what is derived from it (src/seed.ts): each key the running verifier
// derives with the old standard's `hkdf` is the same here, byte for byte, so the same secret carries
// over; the three verifier keys are new, under texts no key used before.
//
//   npm test

import assert from 'node:assert/strict'
import { hkdfSync } from 'node:crypto'
import { test } from 'node:test'

import { verifierKey } from '@foundationforest/verifiers'
import { hex } from '@scure/base'

import { INFO, derive, seedFrom } from '../src/seed.ts'

/** A secret for the test: the bytes 1 to 32. */
const secret = Uint8Array.from({ length: 32 }, (_, i) => i + 1)

test('the keys kept from before: HKDF-SHA256, an empty salt, the text as info, 32 bytes, the values the old standard’s `hkdf` gives for the same secret', async () => {
  // What the old standard's `hkdf` (standard/keys, at STANDARD) gives for this secret and each text.
  const before = {
    sponsor: 'e079b7e183ce94cabd8590db5de9193ac445db855a1b0141843dbd7ee505d117',
    'vendor-data': 'a3b643dc06fee32b2909afa3f34ad89ad7ebfa126bb65d4135791a25deac25d8',
    'fact-salt': '031da74292bacf8be6f17a1416d961661f65e24a635cdf7aa3ac7d46c0bdff62',
    payment: 'cd88278d1c18e6978eac1e2b5813a4eb5683a3bccf753c22748561631a23aaac',
    fingerprint: 'f8de65b402c229081f91332b2d6f06e690478cb2650b5e76c8339dc1e8019ccf',
  }
  const { sponsor, vendorData, salt, payment, fingerprint } = INFO
  assert.deepEqual([sponsor, vendorData, salt, payment, fingerprint], Object.keys(before), 'their texts unchanged')
  for (const [info, value] of Object.entries(before)) {
    assert.equal(hex.encode(derive(secret, info)), value, info)
    assert.equal(hex.encode(new Uint8Array(hkdfSync('sha256', secret, new Uint8Array(0), info, 32))), value, `${info}, by node:crypto`)
    assert.equal(hex.encode(await seedFrom(secret).derive(info)), value, `${info}, through the secret`)
  }
})

test('the three verifier keys: under their own texts, never one an old key used, each its own key', () => {
  assert.deepEqual([INFO.face, INFO.id, INFO.strong], ['face-key', 'id-key', 'strong-key'])
  const old = ['face-facts', 'id-facts', 'face', 'id', 'id-fields']
  for (const info of Object.values(INFO)) assert.equal(old.includes(info), false, info)
  assert.equal(new Set(Object.values(INFO)).size, Object.keys(INFO).length, 'no text twice')
  const keys = [INFO.face, INFO.id, INFO.strong].map((info) => verifierKey(derive(secret, info)).key)
  assert.equal(new Set(keys).size, 3)
  for (const info of old) assert.equal(keys.includes(verifierKey(derive(secret, info)).key), false, info)
})
