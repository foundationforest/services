// What the tests share: scratch directories, folders of one seed with their keys, and a host to
// start and stop; and for a host that charges, a sponsor, its gifts, and a folder that buys pieces.

import { generateKeyPairSync, sign as signEd25519 } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type MainKey, accessKey, mainKey, newAccessKeyId } from '@foundationforest/keys'
import { type Body, type Entry, type ProfileBody, type Right, type Writer, folderIdOf, giveNotes, listKey, listKnock, profileEntry } from '@foundationforest/hosts'
import { base58, base64urlnopad as b64u } from '@scure/base'
import { type Piece, bought, giftReference, newSalt, redeemGift, serviceAt, ticketMessage } from '../client/client.ts'
import { Host, type HostOptions } from '../src/host.ts'

export const scratch = () => mkdtempSync(join(tmpdir(), 'host-'))

export const ALL: Right[] = ['read', 'write', 'read-conversations', 'write-conversations']

/** A folder: its main key and id, its writer (the access key it lists first), and its profile entry's body. */
export type Folder = { label: string; main: MainKey; id: string; writer: Writer; body: ProfileBody }

/** A folder of a seed, its first access key made but not yet listed. */
export async function folderOf(seed: Uint8Array, label: string): Promise<Folder> {
  const main = await mainKey(seed, label)
  const id = folderIdOf(main.publicKey)
  const key = newAccessKeyId()
  return { label, main, id, writer: { folder: id, id: key, key: await accessKey(main.secret, key) }, body: { hosts: [] } }
}

/** A new access key for a folder: its writer, and how its profile entry lists it. */
export async function newKey(f: Folder, rights: Right[] = ALL) {
  const id = newAccessKeyId()
  const key = await accessKey(f.main.secret, id)
  return { writer: { folder: f.id, id, key } as Writer, listed: listKey(key, id, rights) }
}

/** A folder's profile entry with this body, its notes given, kept as the folder's body. */
export async function profile(f: Folder, body: ProfileBody, time: number): Promise<Entry> {
  const e = profileEntry(f.main, await giveNotes(f.main.secret, body), time)
  f.body = e.fields.body as ProfileBody
  return e
}

/** A folder's first profile entry: at these hosts, its writer listed with every right, taking knocks. */
export async function first(f: Folder, hosts: string[], time: number): Promise<Entry> {
  const key = await accessKey(f.main.secret, f.writer.id)
  return profile(f, { hosts, label: f.label, start: time, knock: await listKnock(f.main.secret, 1), keys: [listKey(key, f.writer.id, ALL)] }, time)
}

export const body = (text: string): Body => ({ text })

/** A host on loopback in a scratch directory unless told otherwise. */
export async function startHost(options: Partial<HostOptions> = {}): Promise<Host> {
  const host = new Host({ dataDir: scratch(), ...options })
  await host.listen()
  return host
}

export type Result = { i: number; id?: string; number?: number; ok: boolean; error?: string; message?: string; payment?: unknown }

/** Entries, items or knocks back to back, or flags, in one request: the host's results. */
export async function post(url: string, path: string, body: Uint8Array | string, headers: Record<string, string> = {}): Promise<Result[]> {
  const res = await fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': typeof body === 'string' ? 'application/json' : 'application/octet-stream', ...headers }, body: typeof body === 'string' ? body : new Uint8Array(body) })
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`)
  return (await res.text()).split('\n').filter((l) => l).map((l) => JSON.parse(l) as Result)
}

/** Bytes put as a file: the status and the answer. */
export async function put(url: string, bytes: Uint8Array, type: string, headers: Record<string, string> = {}): Promise<{ status: number; answer: Result }> {
  const { createHash } = await import('node:crypto')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const res = await fetch(`${url}/v1/files/${sha256}`, { method: 'PUT', headers: { 'content-type': type, ...headers }, body: new Uint8Array(bytes) })
  return { status: res.status, answer: (await res.json().catch(() => ({}))) as Result }
}

/** A read: its status, cursor and bytes. */
export async function read(url: string, path: string, json?: object): Promise<{ status: number; cursor: string | null; bytes: Uint8Array }> {
  const res = await fetch(`${url}${path}`, json === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) })
  return { status: res.status, cursor: res.headers.get('forest-cursor'), bytes: new Uint8Array(await res.arrayBuffer()) }
}

/** A sponsor, as a verifier is one: its Ed25519 key as SPONSORS lists it, and the tickets it signs. */
export function sponsorOf() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const id = base58.encode(publicKey.export({ format: 'der', type: 'spki' }).subarray(12))
  /** A ticket for a gift's reference at a host: `<sponsor>.<credits>.<signature>`. */
  const ticket = (origin: string, reference: string, credits: number) => `${id}.${credits}.${b64u.encode(signEd25519(null, ticketMessage(origin, reference, credits), privateKey))}`
  return { id, ticket }
}
export type Sponsor = ReturnType<typeof sponsorOf>

/** A host that charges, on loopback, taking this sponsor's tickets. */
export const moneyHost = (sponsor: Sponsor, options: Partial<HostOptions> = {}) => startHost({ money: { sponsors: [sponsor.id] }, ...options })

/** A gift of `credits` redeemed into a folder's balance: a new salt, its reference, the sponsor's ticket. The millionths it added. */
export async function gift(host: Host, sponsor: Sponsor, folder: string, credits: number): Promise<number> {
  const salt = newSalt()
  return redeemGift(host.origin, folder, salt, sponsor.ticket(host.origin, await giftReference(folder, salt), credits))
}

/** A folder that buys pieces here: given `credits`, then its first profile entry posted, paid from them. */
export async function buyer(host: Host, sponsor: Sponsor, credits: number, label = 'money/buyer'): Promise<Folder> {
  const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), label)
  await gift(host, sponsor, f.id, credits)
  const [r] = await post(host.url, '/v1/entries', (await first(f, [host.origin], Date.now())).bytes)
  if (!r!.ok) throw new Error(`the buyer's profile entry: ${r!.error}, ${r!.message}`)
  return f
}

/** `count` of this host's pieces, bought by a folder from its balance, a hundred a buy at most. */
export async function piecesOf(host: Host, f: Folder, count: number): Promise<Piece[]> {
  const service = (await serviceAt(host.origin))!
  const pieces: Piece[] = []
  for (let left = count; left > 0; left -= 100) pieces.push(...(await bought(service, f.writer, Math.min(left, 100))))
  return pieces
}
