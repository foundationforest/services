// The gifts: the verifier gives the host credits the person's app buys, as their sponsor:
// FACE_CREDITS with a number's first face signature, and ID_CREDITS with each new ID signature and
// each new strong signature (server.ts). A signature made alongside another carries none.
//
// The app makes one buy at the host, of exactly the credits the check's gift gives, and keeps what
// finishes it; it sends the verifier the buy's reference. The verifier's sponsor key signs a ticket for it
// (ticket.ts): that host, that buy, that many credits. The app collects the buy at the host with the
// ticket. The verifier sees the buy's reference, never the credits: the host signs them blind, and it
// keeps a hash of the buy only for the hour of the session the gift came with (store.ts), as the host
// can make the same hash, and so tie what the buy paid for to a check. It pays
// nothing and holds no money: the host lists the verifier's sponsor key and counts what its tickets
// paid for.

import { createHash } from 'node:crypto'

import { base58 } from '@scure/base'

import type { Ed25519Key } from './secret.ts'
import { ticket, ticketMessage } from './ticket.ts'

/** Which gift: the face signature's, or an ID check's, either way. */
export type GiftKind = 'face' | 'id'

/** The gifts: the host's origin, and how many of its credits each gift's ticket gives; 0 for none. */
export type Gift = { origin: string; credits: Record<GiftKind, number> }

function isReference(text: unknown): text is string {
  try {
    return typeof text === 'string' && base58.decode(text).length === 32 && base58.encode(base58.decode(text)) === text
  } catch {
    return false
  }
}

/**
 * A gift's ticket for the buy the app sent, signed by the sponsor key; `bad_gift` for anything but a
 * buy's reference. Ed25519 is deterministic: the same reference gives the same ticket.
 */
export function ticketFor(gift: Gift, kind: GiftKind, reference: unknown, sponsor: Ed25519Key): string | 'bad_gift' {
  if (!isReference(reference)) return 'bad_gift'
  const credits = gift.credits[kind]
  return ticket(sponsor.address, credits, sponsor.sign(ticketMessage(gift.origin, reference, credits)))
}

/** What the file keeps of the buy a gift was given for: the SHA-256 of its reference. */
export function buyOf(reference: string): Uint8Array {
  return createHash('sha256').update(reference).digest()
}
