// The end-to-end test: Forest end to end. Two people from two seeds, a seller who offers and a
// buyer who asks, in a market of the directory at MARKETS picked by its roles, never named (MARKET
// below). Each one's device is the reference app (mcp/test/app.ts), unchanged: it holds
// the seed and the stamp, keeps the Profiles folder, finds the person's profiles from the seed by the
// markets' labels list, makes each profile with its verification, and
// at the connect page makes the AI's connection folder, with an access key for the profile ticked,
// and hands the MCP server the pointer to it. What it has no method for, the device does here with
// the standard's pieces: the stamp and its gift asked for, the credits, the reports proofs, the
// trust proofs, the taps of a handshake, a review and a report written again with it, and the
// connections. Each
// person's AI is the MCP SDK's own client (mcp/test/setup.ts), logging in through the end-to-end
// test's connect page and calling the MCP server's tools, which read the connection and act in the
// person's folder with that access key. Against the end-to-end test's own verifier, host, index and
// MCP server, on loopback (services.ts), with no chain and no secret.
//
//   ../standard.sh
//   (cd ../verifier && npm ci) && (cd ../host && npm ci) && (cd ../index && npm ci) && (cd ../mcp && npm ci)
//   npm ci && npm run e2e                      # the end-to-end test
//   npm run e2e -- <deployed.json>             # the deployed check: each service it names answers
//
//    1. keys: a seed each, and from it each person's market profile's address, their People
//       profile's, and the stamp number at the end-to-end test's verifier
//       (keys/'s stampNumberOf);
//    2. stamps: the end-to-end test's verifier's face check (its stand-in Didit passes it), asked
//       with the face stamp's gift, one buy at the host; a stamp for each, kept on the person's
//       device, then asked back from the verifier by its stamp number;
//    3. credits: each buy collected at the host with the gift's ticket, finished, and spent into the
//       wallet, the Profiles folder's balance;
//    4. profiles: the stamp kept in the Profiles folder, each profile's folder funded from the wallet
//       (a buy paid from its balance, its credits spent into the folder), and each profile, its
//       profile entry with its label and a verification made on the device: the market profile,
//       and People, label people, in no market. Making them writes nothing to the Profiles folder,
//       which holds no label/ entry;
//    5. logins: each AI logs in through the connect page, where the person ticks their market
//       profile and their app makes the connection folder, funded from the wallet with one credit,
//       lists an access key in the profile entry with every switch, writes its note and its access
//       entry, and hands the MCP server the pointer;
//    6. MCP server: the seller's AI writes a listing, paid from the profile's balance; the buyer's
//       finds it through the index's search and messages the seller, paid from the buyer's balance
//       by its bytes, the seller's balance as it was; the seller's reads its conversations, the
//       buyer's market, role and checks as the index shows them, and replies the same way; the
//       buyer's reads the reply;
//    7. the review: the buyer's AI reviews the seller, naming the listing;
//    8. the end-to-end test's index counts it all: both market profiles, the listing, its two lists
//       signed with no leaf; and each market profile Outdated, with no trust proof; the review,
//       carrying no handshake, which no AI can make, does not count, saying why;
//    9. trust: each device proves its reports from the reports list onto its People profile, then,
//       once the trust list holds it, copies its numbers onto its market profile with a trust proof:
//       each market profile shows trust 50 and New. Then the handshake: each device taps the other's
//       market profile, a message by its main key left in the other's inbox, and reads the other's
//       tap from its own; the buyer's device writes the review again with both taps, and it counts;
//   10. connected: the seller's app adds its People profile to its AI's connection, and with no new
//       login, the AI vouches for the buyer's People profile, which counts for nothing, saying why;
//       each device writes a connection about the other's People profile, and both trusts move;
//   11. a report: the seller's AI reports the buyer's market profile, with no handshake, which
//       counts for nothing; the seller's device writes it again with the same taps; the reports list
//       holds it, and the buyer's trust moves only once the buyer's device shows a new reports proof,
//       and then the seller's Judgment falls with it;
//   12. ended: the seller's app ends its AI's connection; the MCP server refuses the AI's next call,
//       401; what the keys wrote is still on the host and the listing still counts at the index, and
//       a new write by either is refused;
//   13. a new device, for each person: from the seed alone, with the markets' labels list, it finds
//       both profiles, each by asking the host for the folder its label gives, the stamp in the
//       Profiles folder, and the buyer's AI's connection (the seller's ended); finding writes nothing;
//   14. addresses: no answer either AI received holds one of its own person's addresses;
//   15. balances: what each folder's credits came to, each read with that folder's key, since the
//       host answers a balance to nobody else.
// Then, passed or failed, what the end-to-end test started stops, and the run exits 0 or 1. What it
// did is in what it prints.

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

import { type Body, type Key, type SignedMessage, b64u, encodeEntry, encodeInbox, entry, hex, leave, proofsOf, readAll, readFolder, readInbox, signMessage, verificationCheck, write } from '@foundationforest/folders'
import { inboxEntryOf, lockCount, openInbox, openLocked } from '@foundationforest/folders/locked'
import { HANDSHAKE, PEOPLE, TAP_BODY, loadMarkets } from '@foundationforest/markets'
import { accessKey, checkBytes, mainKey, newSeed, openingHalf, pointOf, seedNumber, stampNumberOf, unpackSignature } from '@foundationforest/keys'
import {
  REPORTS_WIDTH,
  type SignedStamp,
  TRUST_WIDTH,
  buildList,
  checkReports,
  checkTrust,
  checkVerification,
  factListOf,
  proofBytes,
  proveReports,
  proveTrust,
  signedBytes,
  stampFromJson,
  stampSigned,
  toBytes32,
} from '@foundationforest/proofs'

import { BUY_TYPE, DIRECTORY_PATH, PAYMENT_HEADER, type Pending, balanceAt, buy, finish, inboxPayment, serviceOf, spendInto } from '../host/client/client.ts'
import { type Numbers, badgeOf, settle, shown as rounded } from '../index/src/rank.ts'
import { whyOf } from '../index/src/reviews.ts'
import { App } from '../mcp/test/app.ts'
import { aiApp, logIn } from '../mcp/test/setup.ts'
import { FACE_CONFIDENCE, type Running, VERIFIER_NAME, checkDeployed, named, readServices, startServices } from './services.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const servicesFile = process.argv[2] ? resolve(process.argv[2]) : join(here, 'services.json')
const cfg = readServices(servicesFile)
const filesOf = (circuit: string) => ({ wasm: join(repo, `standard/proofs/${circuit}/setup/${circuit}.wasm`), zkey: join(repo, `standard/proofs/${circuit}/setup/${circuit}.zkey`) })
const REPORTS_FILES = filesOf('reports')
const TRUST_FILES = filesOf('trust')
/** The markets at MARKETS, through the markets package, from the checkout standard.sh made: the directory, and each market's file. */
const MARKETS = loadMarkets(join(repo, 'markets'))
const DIRECTORY = MARKETS.directory
/**
 * Where the two people deal, read from the directory and never named, so a market changing or a new
 * one never stops the end-to-end test: the first market with a role that offers and one that
 * requests, whose listings hold a description to search by. The seller takes the first role that
 * offers, the buyer the first that requests.
 */
const MARKET = DIRECTORY.markets.find((m) => m.roles.some((r) => r.listings === 'offers') && m.roles.some((r) => r.listings === 'requests') && MARKETS.market(m.name)!.listing.description?.piece === 'text') ?? none('no market in the directory has a role that offers, one that requests, and a description')
const SIDES = { seller: MARKET.roles.find((r) => r.listings === 'offers')!.role, buyer: MARKET.roles.find((r) => r.listings === 'requests')!.role }
/** Stops the run, saying why. */
function none(why: string): never {
  throw new Error(why)
}
/** How many of the host's credits the end-to-end test's verifier's face stamp gives each person: its own default. */
const CREDITS = 10
/** And its ID stamp, which no one in the end-to-end test takes: its own default. */
const ID_CREDITS = 100
/** What each person's app funds each profile with from the wallet: the market profile, and People. */
const PROFILE_CREDITS = 3
const PEOPLE_CREDITS = 2
/** A credit, in millionths: the unit a balance is kept in. */
const CREDIT = 1_000_000
/** What the person's app lets each AI do in the profile ticked, unless the person chooses fewer: every switch. */
const SWITCHES = ['read-inbox', 'read', 'write', 'message']
/** How long to wait for the index to show what was done: it reads every 5 seconds. */
const INDEX_WAIT = 2 * 60_000
/** The numbers the end-to-end test's index works by: its own, from index/config. */
const SCORING = JSON.parse(readFileSync(join(repo, 'index/config/scoring.json'), 'utf8')) as Numbers

const started = Date.now()
const say = (line: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s] ${line}`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor<T>(what: string, ms: number, get: () => Promise<T | null | undefined | false>, every = 2000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    try {
      const got = await get()
      if (got) return got
    } catch (err) {
      if (Date.now() > until) throw err
    }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await sleep(every)
  }
}

async function json(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(url, init)
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const post = (url: string, body: unknown) => json(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// ---- A person's AI ----

/** A tool refused, in its words. */
class Refused extends Error {}

/** A person's AI: the MCP SDK's client on the MCP server, logged in as the person let it, and every answer it got. */
class AI {
  readonly answers: string[] = []
  private readonly c: Awaited<ReturnType<typeof aiApp>>
  constructor(c: Awaited<ReturnType<typeof aiApp>>) {
    this.c = c
  }

  /** One tool, as a chat calls it: its answer, or its refusal, in its words. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const r = (await this.c.client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }> }
    const text = r.content[0]?.text ?? ''
    this.answers.push(text)
    if (r.isError) throw new Refused(`${name}: ${text}`)
    return JSON.parse(text)
  }

  /** The access token its login got: for the end-to-end test to ask the MCP server with it directly. */
  token = () => this.c.app.tokens()!.access_token

  close = () => this.c.client.close()
}

/**
 * The connect page: a stand-in for the Forest app's, where the person whose turn it is ticks the
 * profiles their AI acts in, and their app makes the connection and hands back its pointer. One MCP
 * server sends every login to one page, and the two people log in one after the other.
 */
async function connectPage(): Promise<{ url: string; at: { app: App; profiles: string[] } | null; close: () => void }> {
  const page: { url: string; at: { app: App; profiles: string[] } | null; close: () => void } = { url: '', at: null, close: () => server.close() }
  const server = createServer((req, res) => {
    const q = new URL(req.url ?? '/', 'http://x').searchParams
    if (!page.at) return void res.writeHead(409).end('nobody is at the connect page')
    page.at.app.connect(q.get('connector')!, q.get('request')!, { profiles: page.at.profiles }).then(
      (to) => res.writeHead(302, { location: to }).end(),
      (err: Error) => res.writeHead(500).end(err.message),
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  page.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/connect`
  return page
}

// ---- A person, as their device holds them ----

type Person = {
  role: 'seller' | 'buyer'
  label: string
  /** The seed, which the device keeps behind its unlock; here, in memory for the run. */
  seed: Uint8Array
  /** The market profile's address. */
  address: string
  /** People's address. */
  people: string
  stampNumber: bigint
  stamp?: SignedStamp
  /** The buy the face stamp's gift pays for, its bytes and what finishes it, and the gift's ticket. */
  gift?: { buy: Uint8Array; pending: Pending; ticket: string }
  app?: App
  ai?: AI
  /** The address of the access key the person's app handed the MCP server for the profile. */
  key?: string
  /** The address of their AI's connection folder. */
  connection?: string
}

/** Each folder's own key, by the folder's address, as the person's device holds it: what reads the folder's balance (`held`). */
const folderKeys = new Map<string, Key>()
const kept = (key: Key) => (folderKeys.set(key.address, key), key)

async function person(role: Person['role']): Promise<Person> {
  const seed = newSeed()
  const label = `${MARKET.name}/${SIDES[role]}`
  kept(await mainKey(seed, ''))
  return {
    role,
    label,
    seed,
    address: kept(await mainKey(seed, label)).address,
    people: kept(await mainKey(seed, PEOPLE)).address,
    stampNumber: stampNumberOf(seedNumber(seed), VERIFIER_NAME),
  }
}

/** Every address of one person's: each profile's, the Profiles folder's, and their AI's connection folder's. What no answer to their AI holds. */
async function addressesOf(p: Person, labels: string[]): Promise<string[]> {
  const out = [(await mainKey(p.seed, '')).address, p.connection!]
  for (const label of labels) out.push((await mainKey(p.seed, label)).address)
  return out
}

// ---- The steps ----

let services: Running | undefined
let page: Awaited<ReturnType<typeof connectPage>> | undefined
const people: Person[] = []

/**
 * The face check, as the app does it, asked with its gift: the gift read in the verifier's
 * `GET /`, one buy at its host of exactly its credits, a session opened for the stamp number, the
 * check (the stand-in passes it), the stamp number and the buy's reference sent, and a stamp, with
 * its list beside it, and a ticket back, checked. The app keeps the stamp on the device, as safely as
 * a key, and the buy to finish later.
 */
async function faceStamp(p: Person) {
  const verifier = services!.verifier
  const about = await json(`${verifier.url}/`)
  assert.deepEqual(about.body.gift, { face: CREDITS, host: services!.host, id: ID_CREDITS, sponsor: verifier.sponsor }, 'the loop verifier gives ten of its host’s credits with a face stamp, and a hundred with an ID stamp')
  const directory = await json(`${services!.host}${DIRECTORY_PATH}`)
  assert.equal(directory.status, 200, `${services!.host} publishes its credits`)
  const b = await buy(serviceOf(services!.host, directory.body), CREDITS)
  const session = await post(`${verifier.url}/face/session`, { stampNumber: p.stampNumber.toString() })
  assert.equal(session.status, 201, `a session: ${JSON.stringify(session.body)}`)
  const got = await post(`${verifier.url}/face/stamp`, { sessionId: session.body.sessionId, stampNumber: p.stampNumber.toString(), gift: b.reference })
  assert.equal(got.status, 200, `a stamp: ${JSON.stringify(got.body)}`)
  const stamp = stampFromJson(got.body.stamp)
  assert.ok(stampSigned(stamp), 'the verifier signed it')
  assert.equal(stamp.verifier, verifier.keys.face, 'with its face key, which the loop index lists')
  assert.equal(stamp.stampNumber, p.stampNumber, 'for this person’s stamp number')
  assert.equal(stamp.verifierName, VERIFIER_NAME, 'under the loop verifier’s name')
  assert.equal(typeof got.body.gift?.ticket, 'string', `the gift's ticket: ${JSON.stringify(got.body.gift)}`)
  assert.equal(got.body.gift.ticket.split('.')[0], verifier.sponsor, 'signed by the verifier’s sponsor key')
  p.stamp = stamp
  p.gift = { buy: b.buy, pending: b.pending, ticket: got.body.gift.ticket }
  // A device that lost its stamp asks for it again by its stamp number: the same stamp comes back.
  const back = await post(`${verifier.url}/stamp`, { stampNumber: p.stampNumber.toString() })
  assert.equal(back.status, 200, `the stamp asked back: ${JSON.stringify(back.body)}`)
  const own = (x: SignedStamp) => ({ stampNumber: x.stampNumber, facts: x.facts, verifier: x.verifier, verifierName: x.verifierName, signature: x.signature })
  assert.deepEqual(own(stampFromJson(back.body.face)), own(stamp), 'asked back by its stamp number, it is the one signed')
  const model = factListOf(stamp).find((fact) => fact.name === 'model')?.value
  say(`${p.role}: a stamp from the loop verifier's face check, its facts the list beside it, model ${String(model)}, kept on the device, the same asked back by its stamp number, and the gift's ticket for ${CREDITS} credits, buy ${b.reference}`)
}

/** The gift's credits, as the app collects them: the buy sent to the host with its ticket, the credits finished, and spent into the wallet, the Profiles folder's balance. */
async function collectGift(p: Person) {
  const service = serviceOf(services!.host, (await json(`${services!.host}${DIRECTORY_PATH}`)).body)
  const res = await fetch(service.requestUri, { method: 'POST', headers: { 'content-type': BUY_TYPE, [PAYMENT_HEADER]: `ticket ${p.gift!.ticket}` }, body: p.gift!.buy as Uint8Array<ArrayBuffer> })
  assert.equal(res.status, 200, `${services!.host} takes the gift's ticket: ${await res.clone().text()}`)
  const credits = await finish(p.gift!.pending, new Uint8Array(await res.arrayBuffer()))
  assert.equal(credits.length, CREDITS)
  const wallet = (await mainKey(p.seed, '')).address
  assert.equal(await spendInto(services!.host, wallet, credits), CREDITS, 'all of them taken')
  assert.equal(await balance(wallet), CREDITS, 'and in the wallet, read with the Profiles folder’s main key')
  say(`${p.role}: ${CREDITS} credits collected with the gift's ticket, finished, and in the wallet, the Profiles folder ${wallet}'s balance`)
}

/** A folder's balance at the host, read with the folder's own key, as credits. */
async function balance(folder: string): Promise<number> {
  const key = folderKeys.get(folder)
  assert.ok(key, `the run holds the key of ${folder}`)
  return balanceAt(services!.host, key)
}

/** A folder's balance at the host, read with the folder's own key, in millionths of a credit. */
async function held(folder: string): Promise<number> {
  return Math.round((await balance(folder)) * CREDIT)
}

/** What an entry or an inbox entry of `bytes` costs at the host, in millionths: a kilobyte at least, at the rate its directory gives for the disk. */
async function entryPrice(bytes: number): Promise<number> {
  const rate = Math.round(Number((await json(`${services!.host}${DIRECTORY_PATH}`)).body['forest-credit'].entry) * CREDIT)
  return Math.ceil((Math.max(bytes, 1000) * rate) / 1000)
}

/** The newest inbox entry left for `folder` at the host, as its bytes are kept. */
async function newestInbox(folder: string): Promise<number> {
  const page = await readInbox(services!.host, folder)
  return Buffer.byteLength(encodeInbox(page.entries.at(-1)!.entry))
}

/** Every entry the host holds in the person's Profiles folder, by path and id, as any reader reads them. */
async function profilesFolder(p: Person): Promise<Array<{ path: string; id: string }>> {
  return (await readAll(services!.host, { profile: (await mainKey(p.seed, '')).address })).entries.map((c) => ({ path: c.entry.path, id: c.id }))
}

/** A folder's current profile entry's body, as any reader reads it from the host. */
async function profileEntry(address: string): Promise<Body | null> {
  return (await readFolder([services!.host], address, Date.now())).current.get('profile')?.entry.body ?? null
}

/**
 * A profile of the person's, as their device makes it: the app adds it, its profile entry with a
 * verification made on the device from the stamp it keeps and `more` proofs after it, and lists it
 * in the Profiles folder. Read back as any reader reads it, its verification checked as any reader
 * checks it. Its folder holds credits first: the app writes only where the host takes it.
 */
async function profile(p: Person, label: string, more: Body[] = []) {
  const address = await p.app!.addProfile(label, { proofs: more })
  const shown = await profileEntry(address)
  assert.ok(shown, `the host took ${label}'s profile entry`)
  assert.deepEqual([shown.label, shown.market, shown.role, shown.pay], [label, undefined, undefined, undefined], 'its label, and no market, role or pay')
  assert.ok(typeof shown.openKey === 'string', 'its open key, so it takes messages')
  const verification = proofsOf(shown).find((x) => x.circuit === 'verification')
  const check = verificationCheck(verification, address)
  assert.ok(check && (await checkVerification(check)), 'its verification checks')
  assert.equal(verification!.verifier, p.stamp!.verifier, 'from the stamp the device keeps')
  return address
}

/**
 * A person's AI logs in: its first call to act gets the challenge, the person's browser goes
 * through the connect page, where they tick their profile, and their app makes the connection
 * folder, funded from the wallet with one credit, lists an access key in the profile entry with every switch, writes
 * its note and its access entry, and hands the MCP server the pointer; the code becomes a login.
 * Read back from the host: one access key listed; its note, at a random id, locked to the main key
 * alone, found by opening the folder's notes, holding the connection folder's key; and the
 * connection folder, found from the seed, its entries locked to two keys, with one access entry,
 * for that key.
 */
async function logInAs(p: Person) {
  const mcp = services!.mcp
  const c = await aiApp(mcp)
  page!.at = { app: p.app!, profiles: [p.label] }
  try {
    await logIn(c)
  } finally {
    page!.at = null
  }
  p.ai = new AI(c)
  assert.deepEqual((await p.ai.call('list_my_profiles')).profiles.map((x: { label: string; can: string[] }) => ({ label: x.label, can: x.can })), [{ label: p.label, can: SWITCHES }], 'it acts in this profile, by its label, with every switch')
  const keys = await p.app!.keys(p.label)
  assert.equal(keys.length, 1, 'one access key in the profile entry')
  assert.deepEqual(keys[0]!.can, SWITCHES)
  p.key = keys[0]!.key
  const main = await mainKey(p.seed, p.label)
  const note = await p.app!.note(p.label, p.key)
  assert.ok(note && lockCount(note.locked) === 1, 'its note, at key/<id>, locked to one key')
  const opened = await openLocked(note.locked, (await openingHalf(main.secret)).identity)
  assert.deepEqual([opened.key, opened.connector], [p.key, mcp], 'which the main key opens, naming the key and this mcp')
  const found = await p.app!.connections()
  assert.equal(found.length, 1, 'one connection, found from the seed')
  const conn = found[0]!
  assert.equal(opened.connection, b64u.encode(conn.key.secret), 'the note holds the connection folder’s key')
  assert.deepEqual(conn.view.current.get('profile')?.entry.body, { hosts: [services!.host] }, 'the connection folder’s profile entry holds only its hosts')
  assert.equal(lockCount(conn.view.current.get('connection')!.entry.body as { private: string }), 2, 'its connection entry locked to two keys: its own and the mcp’s')
  assert.equal(conn.access.length, 1, 'one access entry')
  assert.deepEqual([conn.access[0]!.body.label, (await accessKey(b64u.decode(conn.access[0]!.body.key as string))).address], [p.label, p.key], 'for this profile and this key')
  kept(conn.key)
  p.connection = conn.address
  say(`${p.role}: its AI logged in, and acts in ${p.label} with the access key ${p.key}: ${SWITCHES.join(', ')}, its note locked to the main key; its connection folder ${conn.address}, funded from the wallet with one credit`)
}

async function main() {
  say('the services: the loop’s own verifier, host, index and mcp, on loopback')
  page = await connectPage()
  services = await startServices({ appUrl: page.url, say })
  const s = services
  say(`verifier ${s.verifier.url} (${s.verifier.name}, face key ${s.verifier.keys.face}, ID key ${s.verifier.keys.id}, sponsor ${s.verifier.sponsor}), host ${s.host}, index ${s.index.url} (${s.index.address}), mcp ${s.mcp}`)

  // 1. Keys.
  const seller = await person('seller')
  const buyer = await person('buyer')
  people.push(seller, buyer)
  say(`two people, each from a seed: seller ${seller.address}, buyer ${buyer.address}, and their People profiles ${seller.people} and ${buyer.people}`)

  // 2. Stamps, each asked with its gift.
  for (const p of [seller, buyer]) await faceStamp(p)

  // 3. Credits: the gift's buys, collected with their tickets, land in each wallet.
  for (const p of [seller, buyer]) await collectGift(p)

  // 4. Profiles: the stamp kept in the Profiles folder, paid from its own balance, the wallet; the
  // profile's folder funded from the wallet; then the profile. Each app funds its AI's connection
  // folder from the wallet too, as it makes it (pay). Making the profiles writes nothing to the
  // Profiles folder: the host holds the same entries there before and after, and none under label/.
  for (const p of [seller, buyer]) {
    p.app = new App({ seed: p.seed, hosts: [s.host], labels: MARKETS.labels, pay: (folder) => p.app!.fund(folder, 1) })
    const wallet = (await mainKey(p.seed, '')).address
    await p.app.keep(p.stamp!)
    const kept = await profilesFolder(p)
    const before = await held(wallet)
    await p.app.fund(p.address, PROFILE_CREDITS)
    assert.deepEqual([await held(wallet), await held(p.address)], [before - PROFILE_CREDITS * CREDIT, PROFILE_CREDITS * CREDIT], 'funded from the wallet: a buy paid from its balance, its credits spent into the profile’s folder')
    const made = await profile(p, p.label)
    await p.app.fund(p.people, PEOPLE_CREDITS)
    await profile(p, PEOPLE)
    assert.deepEqual(await profilesFolder(p), kept, 'making both profiles wrote nothing to the Profiles folder')
    say(`${p.role}: its profile on the host, ${made}, with a verification, and its People profile, ${p.people}, funded from its wallet with ${PROFILE_CREDITS} and ${PEOPLE_CREDITS} credits, each a buy paid from its balance; its Profiles folder ${wallet} holds the same ${kept.length} entries as before them, its profile entry and its stamp`)
  }
  for (const p of [seller, buyer]) assert.deepEqual((await profilesFolder(p)).filter((e) => e.path.startsWith('label/')), [], `no entry under label/ in the ${p.role}'s Profiles folder`)

  // 5. Logins: each AI acts in its person's profile, with every switch.
  for (const p of [seller, buyer]) await logInAs(p)

  // 6. MCP server: every call through the AI's own client.
  const [market, sellerRole] = seller.label.split('/') as [string, string]
  const read = await seller.ai!.call('list_markets', { name: market })
  type Words = Array<{ name: string; question: string }>
  const asks = (kind: 'listing' | 'review') => (read.roles[sellerRole] as { [kind: string]: Words })[kind]!.map((f) => f.name)
  assert.ok(asks('listing').includes('description') && asks('review').includes('listing') && read.fields.listing.description.takes, 'the seller’s AI reads what its listing and a review about it ask, and how each answer is written')
  // A description, and a price where the market has one: one answer, for the whole deal, which every price may be.
  const offer = {
    description: 'A test listing, written by an AI through the MCP server by the end-to-end test.',
    ...(read.fields.listing.price?.piece === 'price' && { price: { amount: '2', currency: 'USD' } }),
  }
  const beforeListing = await held(seller.address)
  const posted = await seller.ai!.call('post_listing', { label: seller.label, id: 'offer', fields: offer })
  assert.equal(posted.posted, 'offer')
  assert.equal(posted.link, `${new URL(page!.url).origin}/#/${seller.label}/listing/offer`, 'with the link to it in the app, where photos are added')
  const listingAddress = `${seller.address}/listing/offer`
  const onHost = (await readFolder([s.host], seller.address, Date.now())).current.get('listing/offer')?.entry
  assert.equal(onHost?.body?.description, offer.description, 'on the host, and current')
  assert.equal(onHost?.key, seller.key, 'signed by the access key the seller’s app handed over')
  const listingPrice = await entryPrice(Buffer.byteLength(encodeEntry(onHost!)))
  assert.equal(await held(seller.address), beforeListing - listingPrice, 'paid from the profile’s balance, at its price')
  say(`mcp: the seller's AI wrote ${listingAddress}, signed by its access key, paid from the profile's balance: ${listingPrice / CREDIT} credits`)

  /**
   * A message the AI of `from` sends `to`, and its copy in the sender's folder, as the Forest app
   * keeps one: each one's price, by its bytes, from the sender's balance, and nothing from the
   * recipient's.
   */
  const sentPaths = async (address: string) => [...(await readFolder([s.host], address, Date.now())).current.keys()].filter((p) => p.startsWith('sent/'))
  const message = async (from: Person, to: string, text: string) => {
    const [fromBefore, toBefore] = [await held(from.address), await held(to)]
    const copiesBefore = await sentPaths(from.address)
    const sent = await from.ai!.call('send_message', { label: from.label, to, text })
    assert.deepEqual([sent.sent, sent.from], [true, from.label])
    const price = await entryPrice(await newestInbox(to))
    const [copyPath] = (await sentPaths(from.address)).filter((p) => !copiesBefore.includes(p))
    const copy = (await readFolder([s.host], from.address, Date.now())).current.get(copyPath!)?.entry
    assert.equal(copy?.key, from.key, 'its copy at sent/<id> in the sender’s folder, signed by the access key')
    const copyPrice = await entryPrice(Buffer.byteLength(encodeEntry(copy!)))
    assert.deepEqual([await held(from.address), await held(to)], [fromBefore - price - copyPrice, toBefore], 'each price from the sender, by its bytes, and the recipient’s balance as it was')
    return { price, copyPrice }
  }

  const found = await waitFor('the listing in the index’s search, through the mcp', INDEX_WAIT, async () => {
    const out = await buyer.ai!.call('search', { filters: { q: 'test listing', market, role: sellerRole } })
    return (out.answer.results as Array<{ profile: string; listing: { address: string } }> | undefined)?.find((r) => r.listing.address === listingAddress)
  })
  const text = 'Is Tuesday at six free? A test message, sent through mcp by e2e.'
  const paid = await message(buyer, found.profile, text)
  say(`mcp: the buyer’s AI found the listing in the index’s search, and messaged the seller, paid from the buyer's balance by its bytes: ${paid.price / CREDIT} credits, and ${paid.copyPrice / CREDIT} for its copy, and the seller's balance as it was`)

  // What the index shows of the buyer beside its message: its market, role and face check, from the
  // seller's AI's read of its conversations, which holds the message once the index shows the
  // buyer's check. What the buyer wrote sits under strangersWrote.
  type Talk = { with: { address: string; market?: string; role?: string; checks?: Array<{ label: string }> }; newest: { from: string; strangersWrote?: { text?: string } }; conversation?: string }
  const asked = await waitFor('the index to show the buyer, beside its message', INDEX_WAIT, async () => {
    const t = ((await seller.ai!.call('read_messages', { label: seller.label })).conversations as Talk[]).find((x) => x.newest.strangersWrote?.text === text)
    return t?.with.checks?.some((c) => c.label === 'face check') ? t : null
  })
  assert.equal(asked.with.address, buyer.address, 'from the buyer’s profile')
  assert.equal(asked.newest.from, 'them')
  assert.deepEqual([asked.with.market, asked.with.role], [MARKET.name, SIDES.buyer], 'the buyer’s market and role, as the index shows them')
  assert.equal(asked.conversation, `${new URL(page!.url).origin}/#/${seller.label}/messages/${buyer.address}`, 'and the link to the conversation in the app')
  const replyText = 'Tuesday at six, yes. A test reply, sent through mcp by e2e.'
  await message(seller, asked.with.address, replyText)
  say('mcp: the seller’s AI read it, from a sender whose profile entry counts, with the buyer’s market, role and face check as the index shows them, and replied, paid the same way')
  const replied = ((await buyer.ai!.call('read_messages', { label: buyer.label, with: seller.address })).messages as Array<{ from: string; strangersWrote?: { text?: string } }>).find((m) => m.strangersWrote?.text === replyText)
  assert.equal(replied?.from, 'them', 'the buyer’s AI reads the seller’s reply')
  say('mcp: the buyer’s AI read the reply')

  // 7. The review, written by the buyer's AI, naming the listing.
  const review = { subject: found.profile, score: '10', text: 'Clear and patient. A test review.', listing: listingAddress }
  const { subject, ...reviewFields } = review
  const written = await buyer.ai!.call('write_review', { label: buyer.label, kind: 'review', subject, fields: reviewFields })
  assert.match(written.path, /^review\/[0-9a-f]{16}$/)
  const reviewed = (await readFolder([s.host], buyer.address, Date.now())).current.get(written.path)?.entry
  assert.deepEqual([reviewed?.body?.listing, reviewed?.key], [listingAddress, buyer.key], 'on the host, naming the listing, signed by the buyer’s access key')
  say('the review: the buyer’s AI scored the seller 10, naming the listing')

  // 8. The end-to-end test's index counts it all: both market profiles under the face key, the
  // listing listed, and its two lists signed at its first pass with no leaf. Neither market profile
  // shows a trust proof yet, so each is Outdated. The review carries no handshake, which only the
  // two people's devices can make, so it does not count, saying why.
  const index = s.index
  const profilePage = (address: string) => json(`${index.url}/profiles/${address}.json`)
  type Shown = { kind: string; badge: number; ratings: { value: number | null; count: number }; trust: number | null; new: boolean; voice: number; statement: string; signature: string; people?: { judgment: number | null; connections: number; reports: number | null } }
  const shownOf = (v: Shown) => ({ trust: v.trust, new: v.new, voice: v.voice, ratings: v.ratings })
  const reviewAt = `${buyer.address}/${written.path}`
  const outdated = await waitFor('the index to count both market profiles, the listing, and the review as not counting', INDEX_WAIT, async () => {
    const [t, b] = await Promise.all([profilePage(seller.address), profilePage(buyer.address)])
    if (t.status !== 200 || b.status !== 200) return null
    for (const v of [t.body, b.body]) if (!v.checks.some((c: { key: string }) => c.key === s.verifier.keys.face)) return null
    if (!t.body.listings.some((l: { address: string; listed: boolean }) => l.address === listingAddress && l.listed)) return null
    const got = t.body.reviews.received.find((r: { address: string }) => r.address === reviewAt)
    return got ? { seller: t.body as Shown, buyer: b.body as Shown, review: got as { counted: boolean; why?: string } } : null
  })
  const face = Math.round(badgeOf([FACE_CONFIDENCE]) * 100)
  for (const v of [outdated.seller, outdated.buyer]) {
    assert.deepEqual([v.kind, v.badge, v.trust, v.voice], ['market', face, null, 0], 'a market profile with no trust proof: Outdated, its voice 0')
    const signature = unpackSignature(b64u.decode(v.signature))
    assert.ok(signature && checkBytes(index.address, new TextEncoder().encode(v.statement), signature), 'what each profile shows, signed by the index')
  }
  assert.deepEqual([outdated.review.counted, outdated.review.why], [false, whyOf('review').handshake], 'the review does not count: no handshake')
  assert.equal(JSON.stringify(outdated).includes(text) || JSON.stringify(outdated).includes(replyText), false, 'no message is anywhere in the index')
  say(`the index counts both market profiles under the face key, badge ${face}, and the listing; each Outdated, with no trust proof; the buyer's AI's review does not count: ${outdated.review.why}`)

  // 9. Trust. Each device proves its reports from the reports list onto its People profile,
  // walking every label the list stands for, then copies its People profile's numbers from the
  // trust list onto its market profile. Each list is built again on the device from what the index
  // serves, and its root and signature checked.
  type ReportsList = { index: string; root: string; time: number; signature: string; labels: string[]; leaves: Array<{ profile: string; reports: number }> }
  type TrustList = { index: string; root: string; time: number; signature: string; leaves: Array<{ profile: string; trust: number; voice: number; new: number }> }
  const listOf = async <T extends { root: string; time: number; signature: string; leaves: Array<{ profile: string }> }>(path: string, numbers: (l: never) => number[], width: number) => {
    const served = (await json(`${index.url}${path}`)).body as T
    const list = buildList(served.leaves.map((l) => ({ profile: pointOf(l.profile), numbers: numbers(l as never).map(BigInt) })), width)
    assert.equal(hex.encode(toBytes32(list.root)), served.root, `${path}: the leaves served make the root served`)
    assert.ok(checkBytes(index.address, signedBytes(list.root, served.time), unpackSignature(b64u.decode(served.signature))!), `${path}: signed by the index`)
    return { served, list }
  }
  const showReports = async (p: Person) => {
    const { served, list } = await listOf<ReportsList>('/v1/lists/reports', (l: { reports: number }) => [l.reports], REPORTS_WIDTH)
    assert.ok(!served.labels.includes(PEOPLE) && served.labels.includes(p.label), 'every market label, never people')
    const r = await proveReports({ seed: p.seed, labels: served.labels, list, profileLabel: PEOPLE, artifacts: REPORTS_FILES })
    assert.equal(r.address, p.people, 'proven onto People')
    const signature = b64u.decode(served.signature)
    assert.ok(await checkReports({ slices: r.slices, total: r.total, root: list.root, profile: p.people, index: index.address, time: served.time, signature, labels: served.labels }), 'it checks')
    const item = { circuit: 'reports', index: served.index, root: served.root, time: served.time, signature: served.signature, total: Number(r.total), slices: r.slices.map((x) => ({ labels: x.labels, total: Number(x.total), proof: b64u.encode(proofBytes(x.proof)) })) }
    await p.app!.showProofs(PEOPLE, [item])
    return { total: Number(r.total), slices: r.slices.length, time: served.time }
  }
  const showTrust = async (p: Person) => {
    const { served, list } = await listOf<TrustList>('/v1/lists/trust', (l: { trust: number; voice: number; new: number }) => [l.trust, l.voice, l.new], TRUST_WIDTH)
    const t = await proveTrust({ seed: p.seed, label: PEOPLE, list, profileLabel: p.label, artifacts: TRUST_FILES })
    assert.equal(t.address, p.address, 'proven onto the market profile')
    assert.ok(await checkTrust({ proof: t.proof, label: PEOPLE, numbers: t.numbers, root: list.root, profile: p.address, index: index.address, time: served.time, signature: b64u.decode(served.signature) }), 'it checks')
    await p.app!.showProofs(p.label, [{ circuit: 'trust', index: served.index, root: served.root, time: served.time, signature: served.signature, label: PEOPLE, numbers: t.numbers.map(Number), proof: b64u.encode(proofBytes(t.proof)) }])
    return t.numbers.map(Number)
  }
  for (const p of [seller, buyer]) {
    const r = await showReports(p)
    assert.equal(r.total, 0, 'no reports yet')
    say(`${p.role}: a reports proof on its People profile, ${r.slices} slices walking every market label, total ${r.total}, against the reports list signed at ${r.time}`)
  }
  // A newcomer, by the index's own numbers: trust 50, voice badge times a half, New.
  const newcomer = settle([{ address: 'a', badge: badgeOf([FACE_CONFIDENCE]), reports: 0, connected: [] }], SCORING).settled.get('a')!
  const leaf = [rounded(newcomer.trust, SCORING), rounded(newcomer.voice, SCORING), 1]
  await waitFor('both People profiles in the trust list', INDEX_WAIT, async () => {
    const t = (await json(`${index.url}/v1/lists/trust`)).body as TrustList
    return [seller, buyer].every((p) => t.leaves.some((l) => l.profile === p.people && [l.trust, l.voice, l.new].join() === leaf.join()))
  })
  for (const p of [seller, buyer]) {
    const numbers = await showTrust(p)
    assert.deepEqual(numbers, leaf, 'copying trust, voice and New')
    say(`${p.role}: a trust proof on its market profile, copying ${numbers.join(', ')} from its People profile, which it names nowhere`)
  }
  const voice = leaf[1]!
  const trusted = await waitFor('each market profile to show 50 and New', INDEX_WAIT, async () => {
    const [t, b] = await Promise.all([profilePage(seller.address), profilePage(buyer.address)])
    return t.body?.trust === leaf[0] && b.body?.trust === leaf[0] ? { seller: t.body as Shown, buyer: b.body as Shown } : null
  })
  for (const v of [trusted.seller, trusted.buyer]) assert.deepEqual(shownOf(v), { trust: 50, new: true, voice, ratings: { value: null, count: 0 } }, '50 and New, and no rating: the review carries no handshake')
  say(`the index shows each market profile at trust 50, New, voice ${voice}; the AI's review still carries no handshake`)

  // The handshake. Each device taps the other's market profile: a message signed by its main key,
  // its body only { handshake: true }, locked to the other and left in their inbox, paid from its
  // own folder. Each reads the other's tap from its own inbox, opened with its encryption key, which
  // checks the signature. The buyer's device then writes the review again, at its path, with both
  // taps, by its main key; the index counts it once it reads it.
  const tapTo = async (from: Person, to: Person): Promise<SignedMessage> => {
    const main = await mainKey(from.seed, from.label)
    const tap = signMessage(main, to.address, { ...TAP_BODY }, Date.now())
    const [o] = await leave([s.host], [await inboxEntryOf(tap, await profileEntry(to.address))], { payment: inboxPayment(main) })
    assert.ok(o!.status === 200 && o!.results.every((r) => r.ok), `${to.role}'s inbox takes the tap: ${JSON.stringify(o)}`)
    return tap
  }
  const tapFrom = async (p: Person, from: Person): Promise<SignedMessage> => {
    const identity = (await openingHalf((await mainKey(p.seed, p.label)).secret)).identity
    for (const { entry: left } of (await readInbox(s.host, p.address)).entries) {
      const { message } = await openInbox(left, identity).catch(() => ({ message: null }))
      if (message?.from === from.address && JSON.stringify(message.body) === JSON.stringify(TAP_BODY)) return message
    }
    return assert.fail(`no tap from the ${from.role} in the ${p.role}'s inbox`)
  }
  const sent = { buyer: await tapTo(buyer, seller), seller: await tapTo(seller, buyer) }
  const shook = { buyer: [sent.buyer, await tapFrom(buyer, seller)], seller: [sent.seller, await tapFrom(seller, buyer)] }
  assert.deepEqual(shook.buyer.map((t) => t.sig).sort(), shook.seller.map((t) => t.sig).sort(), 'each holds the same two taps')
  const again = async (p: Person, path: string, body: Body) => {
    const [o] = await write([s.host], [entry(await mainKey(p.seed, p.label), path, body, Date.now())])
    assert.ok(o!.status === 200 && o!.results.every((r) => r.ok), `the host takes the ${p.role}'s ${path}: ${JSON.stringify(o)}`)
  }
  await again(buyer, written.path, { ...review, [HANDSHAKE]: shook.buyer })
  const rated = await waitFor('the review, with its handshake, to count', INDEX_WAIT, async () => {
    const t = await profilePage(seller.address)
    return t.body?.reviews?.received.find((r: { address: string }) => r.address === reviewAt)?.counted ? (t.body as Shown) : null
  })
  assert.deepEqual(shownOf(rated), { trust: 50, new: true, voice, ratings: { value: 10, count: 1 } }, 'the seller: rated 10 by one')
  say(`the handshake: each device tapped the other's market profile through its inbox and read the other's tap; the buyer's device wrote the review again with both, and it counts: the seller rated 10 by one, at the buyer's voice`)

  // 10. Connected. The seller's app, finding its AI's connection from the seed alone, adds its People
  // profile to it, with every switch: one access key more, its note, its access entry. With no new
  // login, the seller's AI acts as both, and vouches for the buyer's People profile as People: the
  // vouch is written, and counts for nothing, saying why. Then each device writes a connection about
  // the other's People profile, by its main key, and once both hold one, both trusts move.
  await new App({ seed: seller.seed, hosts: [s.host], labels: MARKETS.labels }).addToConnection(seller.connection!, PEOPLE)
  assert.deepEqual((await seller.ai!.call('list_my_profiles')).profiles.map((x: { label: string; can: string[] }) => ({ label: x.label, can: x.can })), [PEOPLE, seller.label].sort().map((label) => ({ label, can: SWITCHES })), 'with no new login, both, by their labels')
  const peopleKey = (await seller.app!.keys(PEOPLE)).at(-1)!.key
  const vouch = await seller.ai!.call('write_review', { label: PEOPLE, kind: 'vouch', subject: buyer.people, fields: { text: 'I know them: real and honest. A test vouch.' } })
  assert.equal((await readFolder([s.host], seller.people, Date.now())).current.get(vouch.path)?.entry.key, peopleKey, 'on the host, signed by People’s access key')
  const vouchAt = `${seller.people}/${vouch.path}`
  const vouchWhy = await waitFor('the index to read the vouch', INDEX_WAIT, async () => (await profilePage(buyer.people)).body?.vouches?.received.find((v: { address: string }) => v.address === vouchAt)?.why)
  assert.equal(vouchWhy, whyOf('vouch').vouch)
  for (const [p, other] of [[seller, buyer], [buyer, seller]] as const) {
    const main = await mainKey(p.seed, PEOPLE)
    const [o] = await write([s.host], [entry(main, `connection/${hex.encode(crypto.getRandomValues(new Uint8Array(8)))}`, { subject: other.people }, Date.now())])
    assert.ok(o!.status === 200 && o!.results.every((r) => r.ok), `the host takes the ${p.role}'s connection: ${JSON.stringify(o)}`)
  }
  const personOf = (address: string, reports: number, connected: string[]) => ({ address, badge: badgeOf([FACE_CONFIDENCE]), reports, connected })
  const connected = settle([personOf('seller', 0, ['buyer']), personOf('buyer', 0, ['seller'])], SCORING).settled
  const movedTo = rounded(connected.get('buyer')!.trust, SCORING)
  const moved = await waitFor('the connection to move both trusts', INDEX_WAIT, async () => {
    const [b, t] = await Promise.all([profilePage(buyer.people), profilePage(seller.people)])
    return b.body?.trust === movedTo && t.body?.trust === movedTo ? (b.body as Shown) : null
  })
  assert.ok(Math.abs(moved.people!.connections - connected.get('buyer')!.connections) < 1e-9, "the buyer's connections, the seller's voice")
  say(`connected: the seller's app added its People profile to its AI's connection, from the seed alone; with no new login, the AI vouched for the buyer as People, signed by its access key ${peopleKey}, which counts for nothing: ${vouchWhy}; each device wrote a connection about the other's People profile, and both trusts went ${leaf[0]} to ${movedTo}`)

  // 11. A report in the market: the seller's AI reports the buyer's market profile, with no
  // handshake, so it counts for nothing, saying why. The seller's device writes it again, at its path,
  // with the same two taps the review carries. The reports list holds it, at the last voice the
  // seller's market profile showed; the buyer's numbers move only once the buyer's device shows a new
  // reports proof, and then the seller's Judgment falls, since the two are connected.
  const reportText = { text: 'Never paid. A test report.' }
  const reported = await seller.ai!.call('write_review', { label: seller.label, kind: 'report', subject: buyer.address, fields: reportText })
  const reportAt = `${seller.address}/${reported.path}`
  const reportWhy = await waitFor('the index to read the report', INDEX_WAIT, async () => (await profilePage(buyer.address)).body?.reports?.received.find((r: { address: string }) => r.address === reportAt)?.why)
  assert.equal(reportWhy, whyOf('report').handshake)
  await again(seller, reported.path, { subject: buyer.address, ...reportText, [HANDSHAKE]: shook.seller })
  await waitFor('the report in the reports list', INDEX_WAIT, async () => {
    const r = (await json(`${index.url}/v1/lists/reports`)).body as ReportsList
    return r.leaves.some((l) => l.profile === buyer.address && l.reports === voice)
  })
  assert.equal((await profilePage(buyer.people)).body.trust, movedTo, 'not yet in the buyer’s numbers')
  const proved = await showReports(buyer)
  assert.equal(proved.total, voice, 'the buyer’s reports proof: the seller’s report, at its voice')
  const fell = settle([personOf('seller', 0, ['buyer']), personOf('buyer', voice / SCORING.reportUnit, ['seller'])], SCORING).settled
  const [fellTo, judgment] = [rounded(fell.get('buyer')!.trust, SCORING), rounded(fell.get('seller')!.judgment, SCORING)]
  await waitFor('the buyer’s trust to fall, and the seller’s Judgment with it', INDEX_WAIT, async () => {
    const [b, t] = await Promise.all([profilePage(buyer.people), profilePage(seller.people)])
    return b.body?.trust === fellTo && t.body?.people?.judgment === judgment ? true : null
  })
  say(`a report: the seller's AI reported the buyer's market profile, which counts for nothing: ${reportWhy}; the seller's device wrote it again with the same taps, and the reports list held it, ${voice} hundredths; once the buyer's device showed a new reports proof, total ${proved.total}, the buyer's trust fell ${movedTo} to ${fellTo}, and the seller's Judgment 100 to ${judgment}`)

  // 12. Ended: the seller's app ends its AI's connection: its connection entry deleted, then each key
  // it holds ended, listed in its profile entry with until, with its note and its access entry
  // deleted. The MCP server answers the AI's next call 401, so it must log in again. What the keys
  // wrote is still on the host, and the listing still counts at the index; a new entry either signs
  // is refused. The device
  // holds the keys for that, opened from the connection's access entries before it ends, as it can.
  const access = (await seller.app!.connections()).find((c) => c.address === seller.connection)!.access
  const keys = await Promise.all(access.map(async (a) => ({ label: a.body.label as string, address: a.body.address as string, key: await accessKey(b64u.decode(a.body.key as string)) })))
  assert.deepEqual(keys.map((k) => k.label).sort(), [PEOPLE, seller.label].sort(), 'the connection holds both keys')
  await seller.app!.endConnection(seller.connection!)
  for (const label of [seller.label, PEOPLE]) {
    const listed = await seller.app!.keys(label)
    assert.ok(listed.length === 1 && listed[0]!.until !== undefined && listed[0]!.open === undefined, `${label}'s key, ended, with no open key`)
  }
  assert.equal(await seller.app!.note(seller.label, seller.key!), undefined, 'and no note about it')
  assert.deepEqual(await seller.app!.connections(), [], 'and no connection')
  const ended = await fetch(s.mcp, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${seller.ai!.token()}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_my_profiles', arguments: {} } }),
  })
  assert.equal(ended.status, 401, 'the mcp refuses the ended connection’s token')
  const why = ended.headers.get('www-authenticate') ?? ''
  assert.match(why, /error="invalid_token", error_description="the connection this login points to is gone"/)
  const next = await seller.ai!.call('post_listing', { label: seller.label, id: 'more', fields: { ...offer, description: 'Another test listing, after the connection ended.' } }).then(
    () => assert.fail('the mcp acted for an ended connection'),
    (err: Error) => err,
  )
  assert.ok(!(next instanceof Refused), `the AI's next call is refused before any tool, so it must log in again: ${next.message}`)
  assert.equal((await readFolder([s.host], seller.address, Date.now())).current.get('listing/offer')?.entry.key, seller.key, 'the listing its key wrote still counts')
  assert.equal((await readFolder([s.host], seller.people, Date.now())).current.get(vouch.path)?.entry.key, peopleKey, 'and the vouch is still there, as its key wrote it')
  for (const k of keys) {
    const [o] = await write([s.host], [entry({ profile: k.address, key: k.key }, 'notes/after', { text: 'After the key ended. A test entry.' }, Date.now())])
    assert.equal(o!.results[0]?.error, 'unlisted', `the host refuses a new entry by ${k.label}'s ended key`)
  }
  await waitFor('the index to read the seller’s key ended, and still list its listing', INDEX_WAIT, async () => {
    const t = await profilePage(seller.address)
    const listed = (t.body?.profile?.keys as Body[] | undefined)?.find((k) => k.key === seller.key)
    return listed?.until !== undefined && t.body.listings.some((l: { address: string; listed: boolean }) => l.address === listingAddress && l.listed) ? true : null
  })
  say(`ended: the seller's app ended its AI's connection; the MCP server answered its next call 401 (${why.split('error_description=')[1]}); the listing and the vouch its keys wrote are still on the host, the listing still counts at the index, and the host refused a new entry by either key`)

  // 13. A new device, for each person: from the seed alone, with the markets' labels list, it finds
  // both profiles, each by asking the host for the folder its label gives, the stamp in the Profiles
  // folder, and the connection: the buyer's, as the seller's ended. Finding writes nothing: the
  // host's feed takes nothing new.
  const feed = (await readAll(s.host)).cursor
  for (const p of [seller, buyer]) {
    const device = await App.find(p.seed, [s.host], MARKETS.labels)
    assert.deepEqual(device.labels, [PEOPLE, p.label].sort(), `both the ${p.role}'s profiles, People included`)
    for (const label of device.labels) assert.ok(await profileEntry((await mainKey(p.seed, label)).address), `${label}'s folder, on the host`)
    assert.equal(device.stamps.length, 1)
    assert.equal(stampFromJson(JSON.parse(device.stamps[0]!)).signature.S, p.stamp!.signature.S, 'its stamp, the one signed')
    const connections = await new App({ seed: p.seed, hosts: [s.host], labels: MARKETS.labels }).connections()
    assert.deepEqual(connections.map((c) => c.address), p === buyer ? [buyer.connection] : [], p === buyer ? 'the buyer’s connection' : 'none: the seller’s ended')
    say(`a new device found the ${p.role}'s ${device.labels.join(' and ')}, the stamp, and ${connections.length ? `its connection ${connections[0]!.address}` : 'no connection, as it ended'}, from the seed alone, asking the host for the ${MARKETS.labels.length} folders the markets' labels give`)
  }
  assert.equal((await readAll(s.host)).cursor, feed, 'finding wrote nothing: the host took nothing new')

  // 14. No answer either AI received holds one of its own person's addresses: each profile's, the
  // People profile's included, the Profiles folder's, and their connection folder's. An AI acting for
  // one person reads the other's addresses, as it must to message, review and report them.
  for (const [p, labels] of [[seller, [seller.label, PEOPLE]], [buyer, [buyer.label, PEOPLE]]] as const) {
    const own = (await addressesOf(p, [...labels])).map((a) => a.toLowerCase())
    const answers = p.ai!.answers.map((a) => a.toLowerCase())
    const held = own.filter((a) => answers.some((answer) => answer.includes(a)))
    assert.deepEqual(held, [], `an answer ${p.role}'s AI got holds one of ${p.role}'s own addresses`)
  }
  say(`no answer holds the person's own addresses: ${seller.ai!.answers.length} answers to the seller's AI, ${buyer.ai!.answers.length} to the buyer's`)

  // 15. Balances, each read with its folder's key: the connection folder's kept at the login, since
  // its note is gone once the connection ends.
  say(
    `balances: the seller's folder ${await balance(seller.address)} credits, the buyer's ${await balance(buyer.address)}, their People profiles' ${await balance(seller.people)} and ${await balance(buyer.people)}; ` +
      `the Profiles folders ${await balance((await mainKey(seller.seed, '')).address)} and ${await balance((await mainKey(buyer.seed, '')).address)}; ` +
      `the connection folders ${await balance(seller.connection!)} and ${await balance(buyer.connection!)}`,
  )
}

/** The deployed check: each service the file names answers, and the end-to-end test does not run. */
async function deployed() {
  say(`the deployed check: ${named(cfg).join(', ')}, as ${servicesFile} names them`)
  await checkDeployed(cfg, say)
}

let passed = false
try {
  await (named(cfg).length ? deployed() : main())
  passed = true
} catch (err) {
  console.error((err as Error).stack ?? String(err))
} finally {
  for (const p of people) await p.ai?.close().catch(() => {})
  await services?.stop().catch((err) => console.error(String(err)))
  page?.close()
  say(passed ? 'passed' : 'failed')
}
// The proofs' workers keep the process alive; the run is over either way.
process.exit(passed ? 0 : 1)
