// The host's side of pieces: its piece key, the blind signatures it answers a paid buy with, and the
// check a piece passes when it is spent. The wire format (the challenge, a buy's reference, what a
// folder's key signs) is the buyer's side's, read from ../client/client.ts, so the two never differ.
//
// Node only, and synchronous where it can be, so a knock's piece is checked inside the transaction
// that stores the knock: privacypass-ts reads the buy and the piece, and writes the answer,
// unchanged; each signature is Node's own RSA (OpenSSL): a blind one is a raw `m^d mod n`, since
// privacypass-ts's `Issuer` signs with JavaScript big integers, hundreds of milliseconds a piece, and a
// piece's is RSASSA-PSS with SHA-384 and a 48-byte salt, which RSABSSA-SHA384-PSS-Deterministic's
// signatures are (RFC 9474).

import { constants, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, publicEncrypt, verify, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Token, genericBatched, publicVerif } from '@cloudflare/privacypass-ts'
import { PIECE_BYTES, PIECE_TYPE, challengeOf } from '../client/client.ts'

const { BLIND_RSA, getPublicKeyBytes } = publicVerif

const sha256 = (bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest())
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
/** Bytes in an array of their own: privacypass-ts reads a view's whole underlying buffer from its start. */
const own = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes)

/** The host's piece key: its RSA halves, the bytes its directory publishes (SubjectPublicKeyInfo, RSASSA-PSS), and their SHA-256, the key's id. */
export type PieceKey = { privateKey: KeyObject; publicKey: KeyObject; published: Uint8Array; id: Uint8Array }

/** The piece key from its private key, RSA-2048 in PKCS #8 (DER). Throws on any other kind or size. */
export async function keyFrom(pkcs8: Uint8Array): Promise<PieceKey> {
  const privateKey = createPrivateKey({ key: Buffer.from(pkcs8), format: 'der', type: 'pkcs8' })
  if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails?.modulusLength !== 2048) throw new Error('a piece key is RSA-2048')
  const publicKey = createPublicKey(privateKey)
  const spki = await crypto.subtle.importKey('spki', publicKey.export({ format: 'der', type: 'spki' }), { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify'])
  const published = await getPublicKeyBytes(spki)
  return { privateKey, publicKey, published, id: sha256(published) }
}

/**
 * A private key in the file at `path`, in PKCS #8 (DER): made there by `make` at the first start,
 * and read on every start after. The file is the only place it is kept: `wx`, so a key already
 * there is never written over, and 0600 in a 0700 directory, so only the host's own user reads it.
 */
export function keyFile(path: string, make: () => KeyObject): Uint8Array {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, make().export({ format: 'der', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })
  }
  return new Uint8Array(readFileSync(path))
}

/** The piece key in the file at `path`, RSA-2048, made at the first start (`keyFile`). */
export async function keyAt(path: string): Promise<PieceKey> {
  return keyFrom(keyFile(path, () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey))
}

/** How many pieces a buy's batched request asks for. Throws on bytes that are not one, or hold none. */
export function countOf(request: Uint8Array): number {
  let requests: genericBatched.TokenRequest[]
  try {
    requests = [...genericBatched.BatchedTokenRequest.deserialize(own(request))]
  } catch {
    throw new Error('not a batched request')
  }
  if (!requests.length) throw new Error('a buy is of one piece or more')
  return requests.length
}

/** RFC 9474's BlindSign: `s = m^d mod n`, then `s^e mod n` must give `m` back. Throws on a message the key cannot sign. */
function blindSign(key: PieceKey, blinded: Uint8Array): Uint8Array {
  const s = privateDecrypt({ key: key.privateKey, padding: constants.RSA_NO_PADDING }, blinded)
  if (!publicEncrypt({ key: key.publicKey, padding: constants.RSA_NO_PADDING }, s).equals(blinded)) throw new Error('signing failure')
  return new Uint8Array(s)
}

/**
 * The answer to a buy: a blind signature for each request under `key`, an empty slot for any other,
 * and how many slots it filled, which is what the buy pays for. Deterministic: the same buy gets the
 * same answer. It stays in memory until the buy is paid: an answer whose charge fails is never sent.
 */
export function answer(request: Uint8Array, key: PieceKey): { response: Uint8Array; filled: number } {
  const id = key.id.at(-1)
  const responses: genericBatched.OptionalTokenResponse[] = []
  let filled = 0
  for (const one of genericBatched.BatchedTokenRequest.deserialize(own(request))) {
    let response = null
    if (one.tokenType === PIECE_TYPE && one.truncatedTokenKeyId === id) {
      try {
        response = new publicVerif.TokenResponse(blindSign(key, (one.tokenRequest as InstanceType<typeof publicVerif.TokenRequest>).blindedMsg))
        filled++
      } catch {
        // A blinded message the key cannot sign: an empty slot, as for any other request.
      }
    }
    responses.push(new genericBatched.OptionalTokenResponse(response))
  }
  return { response: new genericBatched.GenericBatchTokenResponse(responses).serialize(), filled }
}

/** What a piece is named by on the spent list: its nonce, lowercase hex. */
export function pieceId(token: Token): string {
  return Buffer.from(token.authInput.nonce).toString('hex')
}

/** What `checkPiece` checks a piece against: the host's origin, as its challenge names it, and its key. */
export type PieceCheck = { challenge: Uint8Array; key: PieceKey }

/** A host's piece check, from its origin and its key: the challenge's digest is the same for every piece. */
export function pieceCheck(origin: string, key: PieceKey): PieceCheck {
  return { challenge: sha256(challengeOf(origin).serialize()), key }
}

/**
 * A piece's id, if it holds: base64url of PIECE_BYTES, in its one spelling, type 2, this host's
 * challenge, its key, and the signature. Null for anything else. Whether it is spent is the spent
 * list's to say.
 */
export function checkPiece(text: unknown, check: PieceCheck): string | null {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) return null
  const bytes = own(Buffer.from(text, 'base64url'))
  if (bytes.length !== PIECE_BYTES || Buffer.from(bytes).toString('base64url') !== text) return null
  let token: Token
  try {
    token = Token.deserialize(BLIND_RSA, bytes)
  } catch {
    return null
  }
  const input = token.authInput
  if (input.tokenType !== PIECE_TYPE || !same(input.challengeDigest, check.challenge) || !same(input.tokenKeyId, check.key.id)) return null
  const holds = verify('sha384', input.serialize(), { key: check.key.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 }, token.authenticator)
  return holds ? pieceId(token) : null
}
