// The gifts: the verifier gives a person credits at the host, as their sponsor: FACE_CREDITS with a
// number's first face signature, and ID_CREDITS with each new ID signature and each new strong
// signature (server.ts). A signature made alongside another carries none.
//
// The app sends the verifier the gift's reference: the SHA-256 of the folder the credits are for and
// a salt the app keeps (host-next's `giftReference`). The verifier's sponsor key signs a ticket for it
// (ticket.ts): that host, that reference, that many credits. The app redeems the ticket at the host
// with the folder and the salt, and the host adds the credits to that folder. The verifier sees the
// reference, never the folder, and keeps its hash only for the hour of the session the gift came with
// (store.ts), as the host sees the same reference beside the folder when it redeems the ticket, and so
// could tie that folder to a check. It pays nothing and holds no money: the host lists the verifier's
// sponsor key and counts what its tickets gave.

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
 * A gift's ticket for the reference the app sent, signed by the sponsor key; `bad_gift` for anything
 * but 32 bytes in base58. Ed25519 is deterministic: the same reference gives the same ticket.
 */
export function ticketFor(gift: Gift, kind: GiftKind, reference: unknown, sponsor: Ed25519Key): string | 'bad_gift' {
  if (!isReference(reference)) return 'bad_gift'
  const credits = gift.credits[kind]
  return ticket(sponsor.address, credits, sponsor.sign(ticketMessage(gift.origin, reference, credits)))
}

/**
 * What the file keeps of the reference a gift was given for, for its session's hour: its SHA-256. The
 * name, and the `buy` column it goes in, are from when a reference named a buy at the host.
 */
export function buyOf(reference: string): Uint8Array {
  return createHash('sha256').update(reference).digest()
}
