// Counts by network address, for the one route anyone can call that makes Stripe work: a payment
// page (money.ts). In memory only, and each address under a key drawn at start, so no address is
// kept as it is; a restart forgets the counts.

import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const HOUR_MS = 3_600_000
/** The most addresses counted at once: past it, the oldest hour is forgotten first. */
const ADDRESSES_COUNTED = 100_000

/** `limit` an hour from each address's first: whether one more is allowed now. */
export function perAddress(limit: number, now: () => number): (address: string) => boolean {
  const key = randomBytes(32)
  const counts = new Map<string, { from: number; count: number }>()
  return (address) => {
    const at = now()
    const id = createHmac('sha256', key).update(address).digest('base64url')
    let counted = counts.get(id)
    if (!counted || at - counted.from >= HOUR_MS) {
      counts.delete(id)
      counted = { from: at, count: 0 }
      counts.set(id, counted)
    }
    // Oldest first: each hour ended, and the oldest past ADDRESSES_COUNTED, forgotten.
    for (const [other, c] of counts) {
      if (counts.size <= ADDRESSES_COUNTED && at - c.from < HOUR_MS) break
      counts.delete(other)
    }
    if (counted.count >= limit) return false
    counted.count++
    return true
  }
}

/** The address a request came from: Railway's edge gives it in `X-Real-IP`; on loopback, the socket's. */
export function addressOf(req: IncomingMessage): string {
  const real = req.headers['x-real-ip']
  return typeof real === 'string' && real ? real : (req.socket.remoteAddress ?? '')
}
