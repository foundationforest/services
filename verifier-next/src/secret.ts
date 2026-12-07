// The verifier's secret: 32 random bytes that every key the verifier uses is derived from. The
// secret itself signs nothing.
//
// It is made on the verifier's own machine, the first time the verifier starts without one, and kept
// in one file beside its database (`verifier-secret.json` in DATABASE_PATH's directory), on the same
// volume. The file is `{"secret":"<64 hex>"}`, readable by the verifier's own user only. Nothing
// prints or logs it. A copy of the file, locked with a passphrase, is kept away from the volume, so a
// lost volume does not lose it (README.md, "The image and the commands"); this code does not make it.
//
// What is derived from it, the same every time: the standard's recipe, its `hkdf` (HKDF-SHA512, an
// empty salt, the text's UTF-8 bytes as info), 32 bytes (`derive`).
//
//   face-key      the face key: a verifier key (the standard's `verifierKey`) from these 32 bytes,
//                 which `signPerson` takes, and which signs every face signature: its facts are the
//                 standard's facts list (facts.ts)
//   id-key        the ID key, a verifier key the same way, which signs every ID signature
//   strong-key    the strong key, a verifier key the same way, which signs every strong signature:
//                 an ID check on the strong way, where the person's government confirmed them
//   sponsor       the sponsor key, Ed25519, which signs the gift's tickets (gift.ts)
//   vendor-data   the key of the hash of a number each Didit session carries in its `vendor_data`
//                 (didit.ts), so the verifier knows which number a session it meets was opened for
//   fact-salt     the key each fact's salt is derived with, for its session and its name (facts.ts)
//   payment       the AES-256-GCM key a payment's number is locked under, inside the payment the
//                 verifier answers (server.ts), so the payment opens ID sessions for that number only
//                 and nothing keeps the two side by side
//   fingerprint   the key of the scrambled copies an ID signature keeps (fingerprint.ts)
//
// Each verifier key's facts recipe is fixed for good: a new recipe is a new key, under a new text
// here. Never `face-facts`, `id-facts`, `face`, `id` or `id-fields`, the texts of the running
// verifier's keys and of the recipes before them. None of these keys holds money.

import { createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { hkdf } from '@foundationforest/keys'
import { base58, hex } from '@scure/base'

/** The secret file's name, in the database's directory. */
export const SECRET_FILE = 'verifier-secret.json'

/** The texts each key is derived under. */
export const INFO = {
  face: 'face-key',
  id: 'id-key',
  strong: 'strong-key',
  sponsor: 'sponsor',
  vendorData: 'vendor-data',
  salt: 'fact-salt',
  payment: 'payment',
  fingerprint: 'fingerprint',
} as const

/** An Ed25519 key: its address (the public key in base58), and its signature of a message. */
export type Ed25519Key = { address: string; sign(message: Uint8Array): Uint8Array }

export type Secret = {
  /** 32 bytes derived from the secret under `info` (`derive`). */
  derive(info: string): Promise<Uint8Array>
  /** The Ed25519 key whose secret is `derive(info)`. */
  ed25519(info: string): Promise<Ed25519Key>
}

/** PKCS #8 for an Ed25519 secret (RFC 8410): this fixed header, then the 32 bytes. */
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')

/** The Ed25519 key with this 32-byte secret. */
export function ed25519(secret: Uint8Array): Ed25519Key {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, secret]), format: 'der', type: 'pkcs8' })
  // The public key: the last 32 bytes of its SubjectPublicKeyInfo.
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32)
  return { address: base58.encode(publicKey), sign: (message) => new Uint8Array(sign(null, message, key)) }
}

/** 32 bytes the standard's recipe derives from the secret under `info`. */
export const derive = (secret: Uint8Array, info: string): Promise<Uint8Array> => hkdf(secret, info, 32)

/** The secret from its 32 bytes. The bytes stay inside, for deriving. */
export function secretFrom(bytes: Uint8Array): Secret {
  const secret = new Uint8Array(bytes)
  return {
    derive: (info) => derive(secret, info),
    ed25519: async (info) => ed25519(await derive(secret, info)),
  }
}

/**
 * The secret from its file's text. On anything else it throws a message that quotes none of the
 * text, since the text is the secret and an error message ends up in a log (JSON's own parse errors
 * quote the text they fail on).
 */
export function parseSecret(text: string, source: string): Secret {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    value = undefined
  }
  const secret = (value as { secret?: unknown } | undefined)?.secret
  const valid = typeof value === 'object' && value !== null && Object.keys(value).join() === 'secret' && typeof secret === 'string' && /^[0-9a-f]{64}$/.test(secret)
  if (!valid) throw new Error(`${source} is not the verifier's secret: {"secret":"<64 lowercase hex>"}`)
  return secretFrom(hex.decode(secret as string))
}

/**
 * The secret from its file at `path`; with no file there, a new secret of 32 random bytes made here
 * and written to `path` first, readable by this user only and never over a file that exists. `made`
 * says which.
 */
export function loadOrMakeSecret(path: string): { secret: Secret; made: boolean } {
  const made = !existsSync(path)
  if (made) writeFileSync(path, JSON.stringify({ secret: hex.encode(randomBytes(32)) }), { flag: 'wx', mode: 0o600 })
  return { secret: parseSecret(readFileSync(path, 'utf8'), `the secret file ${path}`), made }
}
