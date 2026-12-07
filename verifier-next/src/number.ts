// A person's number at this verifier, as it travels and as the file keeps it. The device derives it
// from the seed and this verifier's name (the standard's `verifierNumber`, keys/README.md) and sends
// it as decimal text; the verifier signs for it and keeps it as its 32 bytes, big-endian.

import { BN254_R } from '@foundationforest/keys'

/** A number below BN254's order as decimal text, as the device writes it: no sign, no leading zero. */
const DECIMAL = /^(0|[1-9][0-9]{0,76})$/

/** A number at this verifier from its decimal text, or null. */
export function numberIn(value: unknown): bigint | null {
  if (typeof value !== 'string' || !DECIMAL.test(value)) return null
  const n = BigInt(value)
  return n < BN254_R ? n : null
}

/** A number below 2^256 as its 32 bytes, big-endian. */
export function toBytes32(n: bigint): Uint8Array {
  if (n < 0n || n >> 256n !== 0n) throw new RangeError('a number of 32 bytes')
  return Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 0xffn))
}

/** 32 bytes, big-endian, as a number. */
export function fromBytes32(bytes: Uint8Array): bigint {
  if (bytes.length !== 32) throw new RangeError('32 bytes')
  return bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n)
}
