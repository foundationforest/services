// What the tests share: scratch directories, two verifier keys this index lists and one it does not,
// persons with their folders and real verification proofs, the real host on loopback, a host that
// serves whatever a test gives it, an index reading through the guard with loopback allowed, with the
// place file built from the sample in geonames.ts, and the pinned shapes, from which a test picks a
// market by what its listings ask, never by its name.

import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Body, type Entry, type Json, type Writer, entry, folderIdOf, listKey, profileEntry, write } from '@foundationforest/hosts'
import { signText } from '@foundationforest/conversations'
import { type AccessKey, type MainKey, accessKey, mainKey, newAccessKeyId, profileId, profileIdNumber, signMain, verifierNumber } from '@foundationforest/keys'
import type { Asked, FieldType, Subject } from '@foundationforest/shapes'
import { VERIFICATION_VERSION, factsNumber, madeForOf, signPerson, verifierKey } from '@foundationforest/verifiers'
import { CHOICES as HOST_CHOICES } from '../../host/src/choices.ts'
import { Host } from '../../host/src/host.ts'
// The circuit driven by hand, as the standard exports it for tests: a proof made for a folder the
// seed does not give, which the public functions never make.
import { prove } from '../../standard/verifiers/dist/proof.js'
import { secretNumber, signatureFor, verificationInput } from '../../standard/verifiers/dist/verification.js'
import { guardedFetch } from '../src/fetch.ts'
import { Index, type IndexOptions } from '../src/index.ts'
import { Pinned } from '../src/listings.ts'
import type { Verifier } from '../src/lists.ts'
import { PROOFS } from '../src/paths.ts'
import { buildFixture, serveSources } from './geonames.ts'

export const testSecret = crypto.getRandomValues(new Uint8Array(32))
export const scratch = () => mkdtempSync(join(tmpdir(), 'index-'))

const setup = fileURLToPath(new URL('../../standard/verifiers/proof/verification/setup/', import.meta.url))
const ARTIFACTS = { wasm: join(setup, 'verification.wasm'), zkey: join(setup, 'verification.zkey') }

export const NAME = 'verifier.test'
export const face = verifierKey(new Uint8Array(32).fill(1))
export const id = verifierKey(new Uint8Array(32).fill(2))
export const stranger = verifierKey(new Uint8Array(32).fill(3))
/** The list the tests' index counts: face and id, under NAME. */
export const LISTED: Verifier[] = [
  { key: face.key, name: NAME, confidence: 75 },
  { key: id.key, name: NAME, confidence: 95 },
]

export const LABEL = 'people'

/** A person's folder: the seed, the label its profile entry states, its main key, folder id and writer. */
export type Person = { seed: Uint8Array; label: string; main: MainKey; folder: string; writer: Writer; key: AccessKey; profileId: string }

/** A person of this seed, its folder the one the main key for `mainLabel` gives, stating `label`. */
export async function person(fill: number, label = LABEL, mainLabel = label): Promise<Person> {
  const seed = new Uint8Array(32).fill(fill)
  const main = await mainKey(seed, mainLabel)
  const folder = folderIdOf(main.publicKey)
  const keyId = newAccessKeyId()
  const key = await accessKey(main.secret, keyId)
  return { seed, label, main, folder, writer: { folder, id: keyId, key }, key, profileId: await profileId(seed, label) }
}

/** A person's profile entry: at these hosts, stating its label, its writer listed with `write`. */
export function profileOf(p: Person, hosts: string[], time: number, more: Body = {}): Entry {
  return profileEntry(p.main, { hosts, label: p.label, keys: [listKey(p.key, p.writer.id, ['write']) as unknown as Body], ...more }, time)
}

/** Another access key of a person's folder, with its writer: listed only where a test lists it. */
export async function another(p: Person) {
  const id = newAccessKeyId()
  const key = await accessKey(p.main.secret, id)
  return { key, id, writer: { folder: p.folder, id, key } }
}

/** A handshake `giver` gives, for `receiver`, signed by its main key: its bytes as a review carries them, in base64url. */
export function handshake(giver: Person, receiver: Subject, time: number): string {
  return Buffer.from(signText({ v: 1, folder: giver.folder, time, handshake: receiver }, (bytes) => signMain(giver.main, bytes)).bytes).toString('base64url')
}

/** The shapes the index reads: the checkout standard.sh fetched at the commit in SHAPES. */
export const PINNED = Pinned.load()

/**
 * A market's role, picked by what its listings ask: the first in the directory's order, on `side`,
 * whose listing asks a field of each type that holds whatever else is answered, and the market's role
 * on the other side, if it has one.
 */
export function roleAsking(types: FieldType[], side: 'offers' | 'requests' = 'offers'): { market: string; label: string; other: string } {
  for (const m of PINNED.shapes.directory.markets) {
    const role = m.roles.find((r) => r.listings === side && types.every((type) => PINNED.fields(`${m.name}/${r.role}`)!.some((f) => f.type === type && !f.when)))
    const other = m.roles.find((r) => r.listings !== side)
    if (role && other) return { market: m.name, label: `${m.name}/${role.role}`, other: `${m.name}/${other.role}` }
  }
  throw new Error(`no market in the pinned shapes asks ${types.join(', ')} of its ${side}`)
}

/** The first field of a type a label's listing asks, one that holds whatever else is answered. */
export const fieldOf = (label: string, type: FieldType): Asked => PINNED.fields(label)!.find((f) => f.type === type && !f.when)!

/** An answer as a field takes it: in a list when it takes several. */
export const answer = (f: Asked, v: Json): Json => (f.several ? [v] : v)

const proofs = new Map<string, Body>()

/**
 * A verification proof's body: `seed` signed by `key` under `name`, for its profile id at `label`,
 * made for `folder`. Made once per test file for each.
 */
export async function proofBody(seed: Uint8Array, label: string, folder: string, key = face, name = NAME): Promise<Body> {
  const at = `${seed[0]} ${label} ${folder} ${key.key} ${name}`
  const made = proofs.get(at)
  if (made) return made
  const signature = await signPerson(key, { name, number: await verifierNumber(seed, name), facts: factsNumber([]) })
  const read = await signatureFor(seed, signature)
  const pid = await profileId(seed, label)
  const { input, publicNumbers } = verificationInput(await secretNumber(seed), read, label, profileIdNumber(pid), madeForOf(folder))
  const body: Body = { name, profileId: pid, version: VERIFICATION_VERSION, proof: await prove(input, publicNumbers, ARTIFACTS) }
  proofs.set(at, body)
  return body
}

/** A person's own proof, under `key`, as their folder keeps it. */
export const ownProof = async (p: Person, time: number, key = face): Promise<Entry> => entry(p.writer, PROOFS + key.key, await proofBody(p.seed, p.label, p.folder, key), time)

/** snarkjs keeps its curve's worker threads alive in a global of ffjavascript's. */
export const stopCurve = () => (globalThis as { curve_bn128?: { terminate(): Promise<void> } }).curve_bn128?.terminate()

/** The real host, on loopback, in a scratch directory. */
export async function startHost(pageCount?: number): Promise<Host> {
  const host = new Host({ dataDir: scratch(), ...(pageCount !== undefined && { choices: { ...HOST_CHOICES, pageCount } }) })
  await host.listen()
  return host
}

/** Entries written to a host, each taken. */
export async function put(host: string, ...entries: Entry[]): Promise<void> {
  const [outcome] = await write([host], entries)
  assert.equal(outcome?.status, 200, `${outcome?.error}: ${outcome?.message}`)
  for (const r of outcome.results) assert.ok(r.ok, `${r.error}: ${r.message}`)
  assert.equal(outcome.results.length, entries.length)
}

/** A host that serves, for each `after`, what `page` gives: a cursor and the bytes as they are. */
export async function fakeHost(page: (after: number) => { cursor: number; bytes: Uint8Array; status?: number }): Promise<{ url: string; server: Server; asked: number[] }> {
  const asked: number[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid')
    if (url.pathname !== '/v1/entries') return void res.writeHead(404).end()
    const after = Number(url.searchParams.get('after') ?? '0')
    asked.push(after)
    const { cursor, bytes, status } = page(after)
    res.writeHead(status ?? 200, { 'content-type': 'application/octet-stream', 'forest-cursor': String(cursor) }).end(bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, asked }
}

/** A fake host that serves these entries, `per` a page, each with the cursor after it: its position. */
export function pagesOf(entries: Entry[], per = entries.length || 1) {
  return (after: number) => {
    const page = entries.slice(after, after + per)
    return { cursor: after + page.length, bytes: concat(page.map((e) => e.bytes)) }
  }
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) out.set(p, (at += p.length) - p.length)
  return out
}

let sample: Promise<string> | undefined
/** The place file built from geonames.ts's sample, once a process, every index's unless a test gives its own. */
export function samplePlaces(): Promise<string> {
  sample ??= (async () => {
    const sources = await serveSources()
    try {
      return (await buildFixture(sources)).file
    } finally {
      await sources.close()
    }
  })()
  return sample
}

/** An index of these hosts, in a scratch directory unless given, reading through the guard with loopback allowed. */
export async function startIndex(hosts: string[], o: Partial<IndexOptions> = {}): Promise<{ index: Index; url: string; logs: string[] }> {
  const logs: string[] = []
  const index = new Index({ secret: testSecret, dataDir: scratch(), lists: { hosts, verifiers: LISTED }, url: 'https://index.test', fetch: guardedFetch({ loopback: true }), log: (l) => logs.push(l), places: await samplePlaces(), ...o })
  return { index, url: await index.listen(), logs }
}

/** The JSON an index answers at a path, with its status. */
export async function get(url: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(url + path)
  return { status: res.status, body: await res.json() }
}

/** Every row of a table as plain values, in the order of their text, but for the columns left out. */
export function rows(index: Index, table: string, without: string[] = []): Record<string, unknown>[] {
  const plain = index.store.all(`SELECT * FROM ${table}`).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !without.includes(k)).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v])))
  return plain.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
}
