// A sponsor's ticket: what the verifier signs to give a person credits at a service that lists its
// sponsor key. The verifier is a client of credits here, not a seller: it never sees a credit or the
// folder it goes to, only the gift's reference. The wire format is the one host-next checks
// (host-next/src/money.ts).

import { base58, base64urlnopad } from '@scure/base'

function base58Bytes(text: unknown, what: string): Uint8Array {
  try {
    const bytes = base58.decode(text as string)
    if (bytes.length === 32 && base58.encode(bytes) === text) return bytes
  } catch {
    // Refused below.
  }
  throw new Error(`${what} is 32 bytes in base58`)
}

/** A service's origin, as a profile entry's `hosts` writes it: https, or http on loopback for tests. */
function checkOrigin(origin: string): void {
  const url = new URL(origin)
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('a service is an origin: https, or http on loopback for tests')
  }
}

/**
 * What a sponsor signs, with Ed25519, to give credits: the service, the gift's reference and how many
 * credits. So a ticket gives that many credits at that service, for that reference, and no other.
 */
export function ticketMessage(origin: string, reference: string, credits: number): Uint8Array {
  checkOrigin(origin)
  base58Bytes(reference, 'reference')
  if (!Number.isSafeInteger(credits) || credits < 1) throw new RangeError('a ticket is for one credit or more')
  return new TextEncoder().encode(`forest credit ticket\n${origin}\n${reference}\n${credits}`)
}

/** A ticket as a redeem carries it (host-next's `POST /credits/redeem`): the sponsor's public key, the credits, and its signature of `ticketMessage`, base64url. */
export function ticket(sponsor: string, credits: number, signature: Uint8Array): string {
  base58Bytes(sponsor, 'sponsor')
  if (signature.length !== 64) throw new Error('a signature is 64 bytes')
  return `${sponsor}.${credits}.${base64urlnopad.encode(signature)}`
}
