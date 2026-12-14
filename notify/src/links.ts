// The codes in the links this service emails: what a confirm link or a stop link needs, locked so
// only this service can read it and nobody can make one. A code is AES-256-GCM over a small JSON
// object, under the link key, a random 32 bytes it makes at its first start at
// DATA_DIR/notify/link.key, as base64url: 12 bytes of nonce, then the locked text and its tag.
//
//   confirm  { k: 'c', e: email, h: the secret's hash, z: zone, l: lang, t: when the message went }
//   stop     { k: 's', e: email }
//
// A confirm code carries what it confirms, so an email already confirmed keeps its hash, zone and
// language till the new link is pressed, and nothing waits in the file meanwhile. It works only while
// `t` is the email's `asked` (its newest confirmation message) and for 7 days. A stop code works as
// long as the email is held.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type ConfirmCode = { k: 'c'; e: string; h: string; z: string; l: string; t: number }
export type StopCode = { k: 's'; e: string }
export type Code = ConfirmCode | StopCode

/** The link key at `path`, made there at the first start, readable by this process's user alone. */
export function linkKey(path: string): Buffer {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  }
  const key = readFileSync(path)
  if (key.length !== 32) throw new Error(`${path} is not a link key: 32 bytes`)
  return key
}

export function lock(key: Buffer, code: Code): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const text = Buffer.concat([cipher.update(JSON.stringify(code), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, text, cipher.getAuthTag()]).toString('base64url')
}

/** What a code says, or null for one this key did not lock. */
export function open(key: Buffer, code: unknown): Code | null {
  if (typeof code !== 'string' || code.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(code)) return null
  const bytes = Buffer.from(code, 'base64url')
  if (bytes.length < 12 + 16 + 2) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(bytes.length - 16))
    const text = Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]).toString('utf8')
    const value = JSON.parse(text) as Code
    return value.k === 'c' || value.k === 's' ? value : null
  } catch {
    return null
  }
}
