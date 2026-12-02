// A small Forest on loopback for the tests: this repo's host (its host API, host/src/plug.ts), the
// index's place file built from a small world in GeoNames' formats (geonames.ts), a stand-in
// verifier whose key the test's lists name, people with seeds, profiles with real verifications made
// from the verification circuit's committed proving files, reports proofs and trust proofs made from
// the index's own lists with theirs, entries and handshakes' taps signed with their main keys, and
// the index itself, with
// lists written to a directory of its own and markets of its own: test/markets/, so no test depends
// on what a market in the pinned checkout holds.

import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mainKey, type MainKey, pointOf, seedNumber, stampNumberOf } from '@foundationforest/keys'
import { b64u, entry, hex, type SignedEntry, type SignedMessage, signMessage, write } from '@foundationforest/folders'
import { PEOPLE, TAP_BODY } from '@foundationforest/markets'
import { REPORTS_WIDTH, TRUST_WIDTH, buildList, proofBytes, proveReports, proveTrust, proveVerification, signStamp, toBytes32, verifierKeyOf } from '@foundationforest/proofs'

import { Host } from '../../host/src/plug.ts'
import { buildFixture, serveSources } from './geonames.ts'
import { type Index, ROOT, startIndex } from '../src/index.ts'

export const STANDARD = join(ROOT, '../standard')
export const VERIFICATION_FILES = {
  wasm: join(STANDARD, 'proofs/verification/setup/verification.wasm'),
  zkey: join(STANDARD, 'proofs/verification/setup/verification.zkey'),
}
const filesOf = (circuit: string) => ({ wasm: join(STANDARD, `proofs/${circuit}/setup/${circuit}.wasm`), zkey: join(STANDARD, `proofs/${circuit}/setup/${circuit}.zkey`) })
export const REPORTS_FILES = filesOf('reports')
export const TRUST_FILES = filesOf('trust')

export const tmp = (name: string) => mkdtempSync(join(tmpdir(), `index-${name}-`))

/**
 * A markets checkout of the tests' own, as the markets package reads one: each market in
 * test/markets/, directory.json written from them in name order as the markets' check writes it,
 * with the pinned checkout's People, labels.json, people and then each market's labels,
 * and the pinned checkout's build/lists.json, the shared lists a choice may take. Wardrobe's number
 * is 11, so the colors' cycle through ten is tested, and it has no description; matches names no
 * icon, so its first letter is.
 */
export const MARKETS = (() => {
  const dir = tmp('markets')
  const own = join(ROOT, 'test/markets')
  mkdirSync(join(dir, 'markets'))
  mkdirSync(join(dir, 'build'))
  copyFileSync(join(ROOT, '../markets/build/lists.json'), join(dir, 'build/lists.json'))
  const markets = readdirSync(own)
    .sort()
    .map((file) => {
      copyFileSync(join(own, file), join(dir, 'markets', file))
      return JSON.parse(readFileSync(join(own, file), 'utf8')) as { name: string; summary: string; description?: string; status: string; icon?: string; number: number; roles: unknown[] }
    })
  const { people } = JSON.parse(readFileSync(join(ROOT, '../markets/directory.json'), 'utf8')) as { people: unknown }
  writeFileSync(join(dir, 'directory.json'), JSON.stringify({ people, markets: markets.map(({ name, summary, description, status, icon, number, roles }) => ({ name, summary, description, status, ...(icon && { icon }), number, roles })) }))
  const labels = [PEOPLE, ...markets.flatMap((m) => (m.roles as Array<{ role: string }>).map((r) => `${m.name}/${r.role}`))]
  writeFileSync(join(dir, 'labels.json'), JSON.stringify(labels))
  return dir
})()

/** A verifier: a name and a key that signs stamps. */
export type Verifier = { name: string; privateKey: Uint8Array; key: string }
export function verifier(name = 'verifier.test.example'): Verifier {
  const privateKey = new Uint8Array(randomBytes(32))
  return { name, privateKey, key: verifierKeyOf(privateKey) }
}

/** A verification as a profile entry carries it. */
export type ProofField = { circuit: 'verification'; verifier: string; verifierName: string; label: string; proof: string }

/** A person's profile under one label: its main key, and verifications from each verifier given. */
export type Profile = { seed: Uint8Array<ArrayBuffer>; label: string; key: MainKey; proofs: ProofField[] }

/** A stamp from `by` for this seed, and its verification for `label` (about a second each). */
export async function verification(seed: Uint8Array<ArrayBuffer>, label: string, by: Verifier): Promise<ProofField> {
  const stamp = signStamp(by.privateKey, { stampNumber: stampNumberOf(seedNumber(seed), by.name), facts: 1n, verifierName: by.name })
  const r = await proveVerification({ seed, stamp, label, artifacts: VERIFICATION_FILES })
  return { circuit: 'verification', verifier: r.verifier, verifierName: by.name, label, proof: b64u.encode(proofBytes(r.proof)) }
}

export async function profile(label: string, by: Verifier[] = [], seed = new Uint8Array(randomBytes(32))): Promise<Profile> {
  const proofs = []
  for (const v of by) proofs.push(await verification(seed, label, v))
  const key = await mainKey(seed, label)
  return { seed, label, key, proofs }
}

/** The profile entry a profile shows: its label, its hosts and proofs, and anything more. */
export function profileBody(p: Profile, hosts: string[], more: { [key: string]: unknown } = {}): { [key: string]: unknown } {
  return { label: p.label, hosts, proofs: p.proofs, ...more }
}

let clock = Date.now()
/** An entry time later than every one before, so a newer entry always wins. */
export const later = () => (clock = Math.max(clock + 1, Date.now()))

/** This repo's host on loopback: its host API alone, which takes every write; the credits stand in front of it. */
export async function startHost(): Promise<{ url: string; close(): Promise<void> }> {
  const host = new Host()
  const url = await host.listen(0, '127.0.0.1')
  return { url, close: () => host.close() }
}

/**
 * The index's place file, built from the small world in GeoNames' formats: Madrid and its section
 * Chamberí, Monterrey, Munich, Rome, and the rest of geonames.ts. Its path.
 */
export async function placeFile(): Promise<string> {
  const sources = await serveSources()
  const { file } = await buildFixture(sources)
  await sources.close()
  return file
}

/** Write signed entries to the host. */
export async function post(hostUrl: string, entries: SignedEntry[]): Promise<void> {
  const [out] = await write([hostUrl], entries)
  const refused = out!.results.filter((r) => !r.ok)
  if (out!.status !== 200 || refused.length) throw new Error(`the host refused: ${JSON.stringify(out)}`)
}

/** A profile's profile entry, naming the host, written there. */
export async function publishProfile(hostUrl: string, p: Profile, more: { [key: string]: unknown } = {}): Promise<void> {
  await post(hostUrl, [entry(p.key, 'profile', profileBody(p, [hostUrl], more) as never, later())])
}

export const at = (p: Profile, path: string, body: { [key: string]: unknown } | null) => entry(p.key, path, body as never, later())

/** A tap: one message from `from` to `to`, signed by `from`'s main key, saying only that it is a handshake (the markets' Handshakes). */
export const tap = (from: Profile, to: Profile | string, time = later()): SignedMessage => signMessage(from.key, typeof to === 'string' ? to : to.key.address, { ...TAP_BODY }, time)

/** A handshake between two profiles, as a review or a report carries it: a tap each way, a minute apart, `a`'s first. */
export function handshake(a: Profile, b: Profile): SignedMessage[] {
  const time = later()
  return [tap(a, b, time), tap(b, a, time + 60_000)]
}

export type Lists = {
  hosts: string[]
  keys?: Array<{ key: string; verifier: string; label: string; confidence: number; until?: string }>
  scoring?: { [key: string]: unknown }
  /** lists/apps.json's whole object; TEST_APPS unless given, and no file with null. */
  apps?: unknown
}

/** The apps the test lists name: one, with a message link holding the profile's address, and an about link holding the listing's too. */
export const TEST_APPS = [{ name: 'Forest app', message: 'https://app.test.example/message?to={address}', about: 'https://app.test.example/message?to={address}&listing={listing}' }]

/** The index's own numbers, config/scoring.json. */
export const SCORING = JSON.parse(readFileSync(join(ROOT, 'config/scoring.json'), 'utf8'))

/** A directory with lists/ and config/, the index's own but for what is given. */
export function listsDir(l: Lists): string {
  const dir = tmp('lists')
  mkdirSync(join(dir, 'lists'))
  mkdirSync(join(dir, 'config'))
  const about = 'For a test.'
  writeFileSync(join(dir, 'lists/hosts.json'), JSON.stringify({ about, hosts: l.hosts }))
  writeFileSync(join(dir, 'lists/verifiers.json'), JSON.stringify({ about, keys: l.keys ?? [] }))
  writeFileSync(join(dir, 'config/scoring.json'), JSON.stringify({ ...SCORING, about, ...l.scoring }))
  if (l.apps !== null) writeFileSync(join(dir, 'lists/apps.json'), JSON.stringify(l.apps ?? { about, apps: TEST_APPS }))
  return dir
}

/** The index over these lists; with no readSeconds, no pass of its own: the test asks for each. `now`, a clock of the test's, Date.now unless given; `places`, the place file it names places from, none unless given; `markets`, a markets checkout, MARKETS unless given. */
export async function index(l: Lists, options: { port?: number | null; dataDir?: string; readSeconds?: number; now?: () => number; places?: string; markets?: string } = {}): Promise<Index & { dataDir: string }> {
  const dataDir = options.dataDir ?? tmp('data')
  const i = await startIndex({
    dataDir,
    publicUrl: 'https://index.test.example',
    ...(options.places && { placesFile: options.places }),
    readSeconds: options.readSeconds ?? 0,
    listsRoot: listsDir(l),
    marketsDir: options.markets ?? MARKETS,
    port: options.port ?? null,
    hostname: '127.0.0.1',
    log: () => {},
    ...(options.now && { now: options.now }),
  })
  return Object.assign(i, { dataDir })
}

/** A page's JSON twin, through the index's own handler. */
export async function twin<T = { [key: string]: unknown }>(i: Index, path: string): Promise<{ status: number; body: T }> {
  const res = await i.pages.handle(new Request(`https://index.test.example${path}`))
  return { status: res.status, body: (await res.json()) as T }
}

export async function page(i: Index, path: string): Promise<{ status: number; text: string }> {
  const res = await i.pages.handle(new Request(`https://index.test.example${path}`))
  return { status: res.status, text: await res.text() }
}

export const cleanup = (dir: string) => rmSync(dir, { recursive: true, force: true })

/** The reports list as the index serves it. */
export type ReportsList = { index: string; root: string; time: number; signature: string; labels: string[]; proofDays: number; readSeconds: number; leaves: Array<{ profile: string; reports: number }> }
/** The trust list as the index serves it. */
export type TrustList = { index: string; root: string; time: number; signature: string; proofDays: number; readSeconds: number; leaves: Array<{ profile: string; trust: number; voice: number; new: number }> }

/** A list the index serves, built again from its leaves, as an app does: refused unless its root is the one served. */
function rebuilt(served: { root: string; leaves: Array<{ profile: string }> }, numbers: (l: never) => number[], width: number) {
  const list = buildList(served.leaves.map((l) => ({ profile: pointOf(l.profile), numbers: numbers(l as never).map(BigInt) })), width)
  if (hex.encode(toBytes32(list.root)) !== served.root) throw new Error('the leaves served do not make the root served')
  return list
}

/** A reports proof on the seed's People profile, made from the index's reports list as it serves it now, as a profile entry carries it; `labels` the labels walked, the list's own unless given. */
export async function reportsProofOf(i: Index, seed: Uint8Array, labels?: string[]): Promise<{ [key: string]: unknown }> {
  const { body } = await twin<ReportsList>(i, '/v1/lists/reports')
  const list = rebuilt(body, (l: { reports: number }) => [l.reports], REPORTS_WIDTH)
  const r = await proveReports({ seed, labels: labels ?? body.labels, list, profileLabel: PEOPLE, artifacts: REPORTS_FILES })
  return {
    circuit: 'reports',
    index: body.index,
    root: body.root,
    time: body.time,
    signature: body.signature,
    total: Number(r.total),
    slices: r.slices.map((s) => ({ labels: s.labels, total: Number(s.total), proof: b64u.encode(proofBytes(s.proof)) })),
  }
}

/** A trust proof on the seed's profile under `label`, copying its People profile's numbers from the index's trust list as it serves it now, as a profile entry carries it. */
export async function trustProofOf(i: Index, seed: Uint8Array, label: string): Promise<{ [key: string]: unknown }> {
  const { body } = await twin<TrustList>(i, '/v1/lists/trust')
  const list = rebuilt(body, (l: { trust: number; voice: number; new: number }) => [l.trust, l.voice, l.new], TRUST_WIDTH)
  const t = await proveTrust({ seed, label: PEOPLE, list, profileLabel: label, artifacts: TRUST_FILES })
  return { circuit: 'trust', index: body.index, root: body.root, time: body.time, signature: body.signature, label: PEOPLE, numbers: t.numbers.map(Number), proof: b64u.encode(proofBytes(t.proof)) }
}

/**
 * Each market profile's person shown fresh at `i`: their People profile, verified by `by`, with a
 * reports proof on the index's reports list, then each market profile with a trust proof copied from
 * it beside its own proofs; a pass after each. Each person a newcomer, unless the index holds more.
 */
export async function freshen(i: Index, hostUrl: string, by: Verifier, ...ps: Profile[]): Promise<void> {
  for (const p of ps) {
    const people = await profile(PEOPLE, [by], p.seed)
    await publishProfile(hostUrl, { ...people, proofs: [...people.proofs, await reportsProofOf(i, p.seed)] as never })
  }
  await i.pass()
  for (const p of ps) await publishProfile(hostUrl, { ...p, proofs: [...p.proofs, await trustProofOf(i, p.seed, p.label)] as never })
  await i.pass()
}
