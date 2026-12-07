// The verifier's secret and what is derived from it (src/secret.ts): every key by the standard's
// recipe, HKDF-SHA512 with an empty salt and the text as info, 32 bytes, held to known values and
// made again by hand with node:crypto; the three verifier keys under texts no key used before.
//
//   npm test

import assert from 'node:assert/strict'
import { hkdfSync } from 'node:crypto'
import { test } from 'node:test'

import { hkdf } from '@foundationforest/keys'
import { verifierKey } from '@foundationforest/verifiers'
import { hex } from '@scure/base'

import { INFO, derive, ed25519, secretFrom } from '../src/secret.ts'

/** A secret for the test: the bytes 1 to 32. */
const secret = Uint8Array.from({ length: 32 }, (_, i) => i + 1)

test('every key: the standard’s recipe, HKDF-SHA512, an empty salt, the text as info, 32 bytes', async () => {
  const known = {
    'face-key': '6fecfc2366cd34aec2301c09c042c179108054b7c4b814f767ce86a17cebe3b2',
    'id-key': '65465c0688c2046c749afdced291f04f9108d81ce7589d6ce05c93d26e66cb75',
    'strong-key': 'cd4ab98be1a8111094fca50cf4bdabd997d8dcda05e53885a49513b36141d8a0',
    sponsor: 'a0ebddd60a430ecd848b342252e7a2fa2709d88807e26cd84df23cd9db593d50',
    'vendor-data': 'f8e141a7d2e8aa1b81c987855e928f15efd188e0e4b7bc8e7e821a2c43794998',
    'fact-salt': '88393c930442d19424e6b33a0f06216c62bd9b5ee1d268dc1341767d5020da6c',
    payment: 'dc06ed9296e2b11a11fa9aea1c788af8f8c431ae6b5c206b895c4b9576b38b41',
    fingerprint: 'a15eb013e0b28b84df0b3f52c2ca59949aebe75bcac5cb7dbab570f363e3b2b7',
  }
  assert.deepEqual(Object.values(INFO), Object.keys(known), 'each text, once')
  for (const [info, value] of Object.entries(known)) {
    assert.equal(hex.encode(await derive(secret, info)), value, info)
    assert.equal(hex.encode(await hkdf(secret, info, 32)), value, `${info}, the standard’s own`)
    assert.equal(hex.encode(new Uint8Array(hkdfSync('sha512', secret, new Uint8Array(0), info, 32))), value, `${info}, by node:crypto`)
    assert.equal(hex.encode(await secretFrom(secret).derive(info)), value, `${info}, through the secret`)
  }
  assert.equal((await secretFrom(secret).ed25519(INFO.sponsor)).address, ed25519(hex.decode(known.sponsor)).address, 'the sponsor key, from its 32 bytes')
})

test('the three verifier keys: under their own texts, never one an old key used, each its own key', async () => {
  assert.deepEqual([INFO.face, INFO.id, INFO.strong], ['face-key', 'id-key', 'strong-key'])
  const old = ['face-facts', 'id-facts', 'face', 'id', 'id-fields']
  for (const info of Object.values(INFO)) assert.equal(old.includes(info), false, info)
  const keys = await Promise.all([INFO.face, INFO.id, INFO.strong].map(async (info) => verifierKey(await derive(secret, info)).key))
  assert.equal(new Set(keys).size, 3)
})
