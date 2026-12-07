// What a verifier's signature's facts are made from.
//
// A verifier's signature is the standard's (verifiers/README.md, The verifier's signature): the
// person's number at this verifier and one number, `facts`, signed with the standard's `signPerson`.
// Each of this verifier's three keys makes facts by the standard's facts list (verifiers/README.md,
// The facts list): `factsNumber` of the list the signature carries beside it, under `factList`, so
// the person can show some of them with the standard's facts proof. Each fact is a name, a value and
// a salt; every value is text.
//
//   face key     model, the face model's name (`opencv-sface-2021dec`, face.ts), and embedding, the
//                512 bytes it gives for the check's selfie, as base64url text
//   ID key       those two, then each text field Didit read on the document, under Didit's own name
//   strong key   (didit.ts's `fieldsOf`), in the order of the names, as JavaScript sorts them, then
//                confirmed_by: how the identity was confirmed, `photo` on the photo way, or on the
//                strong way the government step as Didit names it (ways.json: the register, or the
//                wallet the person signed in with)
//
// The salts are the standard's kind, each a number below BN254's order, but derived rather than drawn
// (`saltsOf`): the first 31 bytes, read big-endian, of HMAC-SHA256, under the key the verifier's
// secret derives under `fact-salt` (secret.ts), of the session's id, a 0 byte and the fact's name. The
// standard takes any salt below that order, drawn or not. So a session signed again within its hour
// (server.ts) gives the same list, the same facts and the same signature, as the person's app lost
// the first answer; the signatures one session gives, face, ID and strong, take the same session's
// salts, and the verifier tells whether the face signature a number holds is the one this session
// signed by their facts. To anyone without the secret they are random; whoever holds it already holds
// every facts number the verifier signed.

import { createHmac } from 'node:crypto'

import type { Fact } from '@foundationforest/verifiers'
import { base64urlnopad } from '@scure/base'

import { DOCUMENT_FIELDS, type Document } from './didit.ts'

/** The face key's facts, by name, in their list's order. */
export const FACE_FACTS = ['model', 'embedding'] as const

/**
 * The ID key's facts, and the strong key's, by name, in their list's order: `extra_fields.<its key>`
 * stands for each of a document's own.
 */
export const ID_FACTS = [...FACE_FACTS, ...[...DOCUMENT_FIELDS, 'extra_fields.<its key>'].sort(), 'confirmed_by'] as const

/** How the photo way confirms who a document is for, as `confirmed_by` says it: by its photo, matched to a live selfie. */
export const PHOTO = 'photo'

/** The recipe, as `GET /` names it. */
export const RECIPE = "the standard's facts list (verifiers/README.md, The facts list): factsNumber of the list beside the signature, under factList"

/** A session's salts, one for each fact's name (`saltsOf`). */
export type Salts = (name: string) => string

/**
 * The salts of a session's facts: for each name, the first 31 bytes of HMAC-SHA256 under `key` of the
 * session's id, a 0 byte and the name, read big-endian, so below BN254's order, in decimal text.
 */
export function saltsOf(key: Uint8Array, sessionId: string): Salts {
  return (name) => BigInt('0x' + createHmac('sha256', key).update(sessionId).update(Uint8Array.of(0)).update(name).digest('hex').slice(0, 62)).toString()
}

const fact = (name: string, value: string, salts: Salts): Fact => ({ name, value, salt: salts(name) })

/** The face key's list: the face model's name, and the selfie's embedding as base64url text. */
export function faceList(model: string, embedding: Uint8Array, salts: Salts): Fact[] {
  return [fact('model', model, salts), fact('embedding', base64urlnopad.encode(embedding), salts)]
}

/** The ID key's list, and the strong key's: the face key's two, every field of the document in the order of their names, and how it was confirmed. */
export function idList(model: string, embedding: Uint8Array, document: Document, confirmedBy: string, salts: Salts): Fact[] {
  return [...faceList(model, embedding, salts), ...Object.keys(document).sort().map((name) => fact(name, document[name]!, salts)), fact('confirmed_by', confirmedBy, salts)]
}
