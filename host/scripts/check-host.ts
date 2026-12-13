// The standard's host check against a running copy of this host, paid as an app pays: conversations'
// check, which runs hosts' checks, then its own, with the same folders:
//
//   SEED=<64 hex> [SPONSOR_KEY=<64 hex>] npm run check-host -- https://host.example
//
// SEED is the check's own seed, a test person's: the check's two folders and a bank folder
// (`check/bank`) derive from it. The bank folder pays. It posts its profile entry once, listing one
// access key with `write`, then each run buys pieces from its balance and spends some into the two
// check folders' balances, by their folder ids, so their entries and files are paid from them; the
// check's payment pays the rest from the body each request carries (`payFrom`): a knock with a piece
// of its own, by position; items by pieces spent first into their conversation's balance.
//
// SPONSOR_KEY is a sponsor's Ed25519 secret, 32 bytes, whose public key the host's SPONSORS lists:
// with it, a run first tops the bank folder up with a gift to what the run needs. Without it, the
// bank folder must hold that already. It prints each check and exits 1 unless every one is ok.
//
// test/check.test.ts runs the same `checkPaid` against a host on loopback, so the two never differ.

import { createPrivateKey, createPublicKey, sign as signEd25519 } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accessKey, mainKey } from '@foundationforest/keys'
import { type Payment, type Writer, folderIdOf, giveNotes, listKey, normalizeOrigin, profileEntry, splitUnits } from '@foundationforest/hosts'
import { readItem, readKnock } from '@foundationforest/conversations'
import { CHECK_LABELS, type CheckOptions, type HostCheck, checkHost } from '@foundationforest/conversations/check'
import { base58, base64urlnopad as b64u } from '@scure/base'
import { HostSaid, MILLION, type Piece, type Service, balanceAt, bought, giftReference, newSalt, pieceList, priceOf, redeemGift, serviceAt, spendInto, ticketMessage } from '../client/client.ts'

/** The bank folder's label, beside the check's own. */
export const BANK_LABEL = 'check/bank'
/** The bank folder's one access key: its id fixed, so each run derives the same key from the seed. */
const BANK_KEY_ID = '0'.repeat(31) + '1'
/** Pieces for one run: into each check folder's balance (a run takes about 0.1 credits from the first, 2 pieces), and for its knocks and items (about 13). */
export const FOLDER_PIECES = 4
export const OTHER_PIECES = 16
export const RUN_PIECES = CHECK_LABELS.length * FOLDER_PIECES + OTHER_PIECES
/** What the bank folder keeps for its own profile entry, the first time: a credit, more than its size costs. */
const PROFILE_MILLIONTHS = MILLION

/** Each unit `read` reads, or null where one does not read. */
function readAll<T>(units: Uint8Array[], read: (bytes: Uint8Array) => T): T[] | null {
  try {
    return units.map(read)
  } catch {
    return null
  }
}

/** The check's payment, from a stock of pieces: one for each knock; for items, enough spent into each conversation's balance first, at the rates the host's directory gives. */
export function payFrom(stock: Piece[], service: Service): Payment {
  return async (host, body) => {
    let units: Uint8Array[]
    try {
      units = splitUnits(body, 2)
    } catch {
      return undefined
    }
    const knocks = readAll(units, readKnock)
    if (knocks?.length) return `piece ${pieceList(knocks.map(() => stock.pop()!)).join(' ')}`
    const items = readAll(units, readItem)
    const owed = new Map<string, number>()
    for (const [i, item] of (items ?? []).entries()) owed.set(item.fields.address, (owed.get(item.fields.address) ?? 0) + priceOf(units[i]!.length, service.rates.item))
    // A rate of 0 owes nothing: no piece is spent (`splice(-0)` would take them all).
    for (const [address, price] of owed) if (price > 0) await spendInto(host, { conversation: address }, stock.splice(-Math.ceil(price / service.piece)))
    return undefined
  }
}

/** A sponsor from its Ed25519 secret: its public key as SPONSORS lists it, in base58, and the tickets it signs. */
export function sponsorFrom(secret: Uint8Array) {
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), secret]), format: 'der', type: 'pkcs8' })
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  const id = base58.encode(spki.subarray(spki.length - 32))
  /** A ticket for a gift's reference at a host: `<sponsor>.<credits>.<signature>`. */
  const ticket = (origin: string, reference: string, credits: number) => `${id}.${credits}.${b64u.encode(signEd25519(null, ticketMessage(origin, reference, credits), privateKey))}`
  return { id, ticket }
}
export type Sponsor = ReturnType<typeof sponsorFrom>

/** The bank folder of a seed: its main key, and its one access key as a writer. */
async function bankOf(seed: Uint8Array) {
  const main = await mainKey(seed, BANK_LABEL)
  const id = folderIdOf(main.publicKey)
  return { main, writer: { folder: id, id: BANK_KEY_ID, key: await accessKey(main.secret, BANK_KEY_ID) } as Writer }
}

/** The bank folder's balance at the host, or null while the host holds no profile entry for it. */
async function bankBalance(origin: string, writer: Writer): Promise<number | null> {
  try {
    return await balanceAt(origin, writer)
  } catch (err) {
    if (err instanceof HostSaid && err.code === 'not_signed') return null
    throw err
  }
}

/**
 * The host check, run once against the host at `origin` with this seed, paid from its bank folder,
 * topped up by `sponsor`'s gift if given: conversations' unless another is given, such as hosts'.
 */
export async function checkPaid(origin: string, seed: Uint8Array, sponsor?: Sponsor, check: (url: string, options: CheckOptions) => Promise<HostCheck[]> = checkHost): Promise<HostCheck[]> {
  const service = await serviceAt(origin)
  if (!service) throw new Error(`${origin} sells no pieces`)
  const bank = await bankOf(seed)
  const balance = await bankBalance(origin, bank.writer)
  const needed = RUN_PIECES * service.piece + (balance === null ? PROFILE_MILLIONTHS : 0)
  if ((balance ?? 0) < needed) {
    const short = needed - (balance ?? 0)
    if (!sponsor) throw new Error(`the bank folder ${bank.writer.folder} holds ${balance ?? 0} millionths of a credit, ${short} short of a run: give it credits, or set SPONSOR_KEY`)
    const salt = newSalt()
    const credits = Math.ceil(short / MILLION)
    await redeemGift(origin, bank.writer.folder, salt, sponsor.ticket(origin, await giftReference(bank.writer.folder, salt), credits))
  }
  if (balance === null) {
    const key = await accessKey(bank.main.secret, BANK_KEY_ID)
    const body = await giveNotes(bank.main.secret, { hosts: [origin], label: BANK_LABEL, keys: [listKey(key, BANK_KEY_ID, ['write'])] })
    const res = await fetch(`${origin}/v1/entries`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(profileEntry(bank.main, body, Date.now()).bytes) })
    const said = (await res.text()).trim()
    if (!res.ok || !(JSON.parse(said.split('\n')[0] || '{}') as { ok?: boolean }).ok) throw new Error(`the bank folder's profile entry: ${res.status} ${said}`)
  }
  const stock: Piece[] = []
  for (let left = RUN_PIECES; left > 0; left -= 100) stock.push(...(await bought(service, bank.writer, Math.min(left, 100))))
  for (const label of CHECK_LABELS) await spendInto(origin, { folder: folderIdOf((await mainKey(seed, label)).publicKey) }, stock.splice(-FOLDER_PIECES))
  return check(origin, { seed, payment: payFrom(stock, service) })
}

/** 32 bytes from 64 hex characters in the environment, or null when not set. */
function hex32(name: string): Uint8Array | null {
  const value = process.env[name]
  if (!value) return null
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error(`${name} is 64 hex characters, lower case`)
  return new Uint8Array(Buffer.from(value, 'hex'))
}

/** The command: the check against the origin it is given, each check printed, exit 1 unless every one is ok, or a reason why it could not run. */
async function main(): Promise<boolean> {
  const origin = normalizeOrigin(process.argv[2] ?? '')
  if (!origin) throw new Error('npm run check-host -- https://host.example: the host’s origin')
  const seed = hex32('SEED')
  if (!seed) throw new Error('SEED is not set: the check’s seed, 64 hex characters')
  const sponsorKey = hex32('SPONSOR_KEY')
  const results = await checkPaid(origin, seed, sponsorKey ? sponsorFrom(sponsorKey) : undefined)
  for (const r of results) console.log(`${r.status.padEnd(9)} ${r.name}${r.why ? `: ${r.why}` : ''}`)
  const ok = results.filter((r) => r.status === 'ok').length
  console.log(`${ok} of ${results.length} checks ok`)
  return ok === results.length
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main().then(
    (ok) => (ok ? 0 : 1),
    (err: unknown) => {
      console.error(`check-host: ${(err as Error).message}`)
      return 1
    },
  )
}
