// Credits at a host, the buyer's side: what an app does to put credits in a balance there, buy
// credit pieces from it, spend them, and pay a knock with one. The one copy: the host's tests and
// the verifier's import it by path, and so does an app. It reaches a host only through the fetch it
// is given, and runs in a browser or in Node. See ../README.md, Money.
//
// A credit is a cent. A balance is the credits a host keeps for a folder, by its folder id, or for a
// conversation, by its address, in millionths of a credit, and pays that folder's or conversation's
// writes by their size. Credits come in as a gift (a sponsor's ticket) or a pack (a payment),
// each into the folder the app names, and never come out. A piece is worth 1/20 of a credit: a
// Privacy Pass token of type 2 (RFC 9578), an RSA signature the host made blind over a nonce only the
// app knows. A folder buys pieces from its balance, signed by one of its keys; a piece spent later,
// into any balance or for a knock, shows the host a good signature and nothing that ties it to the
// buy. The blinding and the signatures are Cloudflare's privacypass-ts, unchanged; its type 2
// client keeps the blinding in memory only, so `buy` keeps it as bytes, to finish later.
//
// What an app keeps, for each host: a small stock of pieces, refilled at a random time once it runs
// low (STOCK, `refillDelay`), never right before a spend, so a buy and the spend after it are not
// side by side in time; a buy waiting for its answer (`Pending`); and each payment not yet
// redeemed, kept before Stripe's page opens (`checkout`), redeemed when the app starts
// (`redeemPayments`), so closing the page after paying loses nothing.
//
// It also registers a folder's push subscription at a host, this host's own (`registerPush`; see
// ../README.md, Pushes). A host that answers busy is waited on, a short while at most, and sent the
// same request once more, as the standard's client does (`send`).

import { AuthenticatorInput, Token, TokenChallenge, genericBatched, publicVerif } from '@cloudflare/privacypass-ts'
import { sign } from '@foundationforest/keys'
import { MAX_BUSY_WAIT_MS, type Payment, type Result, type Writer, splitUnits } from '@foundationforest/hosts'
import { type Knock } from '@foundationforest/conversations'
import { base58, base64urlnopad } from '@scure/base'

const { BLIND_RSA, BlindRSAMode, TokenRequest, convertRSASSAPSSToEnc } = publicVerif

/** The Privacy Pass token type a piece is: Blind RSA (2048-bit), RSABSSA-SHA384-PSS-Deterministic. */
export const PIECE_TYPE = 0x0002
/** Where a host publishes its piece key, what a piece is worth and its packs: Privacy Pass's issuer directory. */
export const DIRECTORY_PATH = '/.well-known/private-token-issuer-directory'
/** The header a knock's piece goes in: the standard's payment header. */
export const PAYMENT_HEADER = 'forest-payment'
/** The credit routes, each a POST of JSON. */
export const PATHS = { buy: '/credits/buy', spend: '/credits/spend', balance: '/credits/balance', payment: '/credits/payment', redeem: '/credits/redeem' } as const
/** A balance and a price are in millionths of a credit, so the fractions of a cent a write costs add up. */
export const MILLION = 1_000_000
/** A piece's size: type, nonce, challenge digest, key id, and the 256-byte signature. */
export const PIECE_BYTES = 2 + 32 + 32 + 32 + 256
/**
 * The stock an app keeps of a host's pieces: refilled up to `full` once it is down to `low`. Twenty
 * pieces are a cent, so pieces lost with a phone are little.
 */
export const STOCK = { low: 5, full: 20 } as const
/** A request to a host is given up after a minute, as the standard's reads are. */
const TIMEOUT_MS = 60_000

const suite = () => BLIND_RSA.suite[BlindRSAMode.PSS]()
const sha256 = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
const b64u = base64urlnopad
const utf8 = (text: string) => new TextEncoder().encode(text)

/**
 * Bytes in an array of their own. privacypass-ts reads a view's whole underlying buffer from its
 * start, so a piece or an answer that is a slice of a larger one (a Node Buffer from the pool, say)
 * would be read wrong without this copy.
 */
const own = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes)

/** A pack of credits a payment buys: how many, and its price in the currency's smallest unit, or null while the host does not know it. */
export type Pack = { credits: number; price: { amount: number; currency: string } | null }

/** A host that sells pieces, as its directory describes it. */
export type Service = {
  /** Its origin, `https://host[:port]`. Its pieces answer a challenge naming its host. */
  origin: string
  /** Its piece key: RSA-2048 in SubjectPublicKeyInfo with the RSASSA-PSS identifier, as Privacy Pass publishes it. */
  key: Uint8Array
  /** What one credit buys, in the host's own words. */
  unit: string
  /** What a piece is worth, in millionths of a credit. A knock costs one piece. */
  piece: number
  /** What each write costs, in millionths of a credit per 1,000 bytes: an entry's, an item's and a file's (`priceOf`). */
  rates: Rates
  /** The packs a payment buys: none when it sells none. */
  packs: Pack[]
}

/** Millionths of a credit per 1,000 bytes, for each kind of write a host charges by its size. */
export type Rates = { entry: number; item: number; file: number }

/** What `bytes` cost at `perKB` millionths of a credit per 1,000 bytes: rounded up to a millionth, no minimum. */
export function priceOf(bytes: number, perKB: number): number {
  return Math.floor((bytes * perKB + 999) / 1000)
}

/** A piece, as the app keeps it: the host's origin, and the piece's bytes in base64url. */
export type Piece = { service: string; piece: string }

/** A buy waiting for its answer, as the app keeps it: what `finish` needs, all of it bytes. */
export type Pending = {
  service: string
  /** The host's piece key, base64url. */
  key: string
  /** The batched request as sent, base64url: its SHA-256 is the buy's reference. */
  request: string
  /** One per piece: the nonce it will carry and the blinding's inverse, each base64url. */
  blinds: { nonce: string; inverse: string }[]
}

const isObject = (v: unknown): v is { [key: string]: unknown } => v !== null && typeof v === 'object' && !Array.isArray(v)

/** An origin as a profile entry's `hosts` writes it, and its host, the name its pieces' challenge carries. */
export function originOf(origin: string): { origin: string; host: string } {
  const url = new URL(origin)
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('a host is an origin: https, or http on loopback for tests')
  }
  return { origin, host: url.host }
}

/** Credits as decimal text, at most six decimals, in millionths: `0.05` is 50,000; `0` is 0. Null for anything else. */
export function millionthsOf(text: unknown): number | null {
  const m = typeof text === 'string' ? /^(0|[1-9][0-9]{0,8})(?:\.([0-9]{1,6}))?$/.exec(text) : null
  return m ? Number(m[1]) * MILLION + Number((m[2] ?? '').padEnd(6, '0')) : null
}

/** Millionths of a credit as credits in decimal text: 7,200 is `0.0072`. */
export function creditsText(millionths: number): string {
  const whole = Math.floor(millionths / MILLION)
  const part = String(millionths % MILLION).padStart(6, '0').replace(/0+$/, '')
  return part ? `${whole}.${part}` : String(whole)
}

/**
 * The host, from its Privacy Pass issuer directory (RFC 9578 §4) read at `origin`: the type 2 key
 * that counts at `now` (the latest whose not-before has passed), and its `forest-credit` entry: what
 * one credit buys, what a piece is worth, and its packs.
 */
export function serviceOf(origin: string, directory: unknown, now: number = Date.now()): Service {
  originOf(origin)
  if (!isObject(directory)) throw new Error('a directory is an object')
  const keys = Array.isArray(directory['token-keys']) ? directory['token-keys'] : []
  const current = keys
    .filter((k): k is { [key: string]: unknown } => isObject(k) && k['token-type'] === PIECE_TYPE && typeof k['token-key'] === 'string')
    .filter((k) => k['not-before'] === undefined || (typeof k['not-before'] === 'number' && k['not-before'] * 1000 <= now))
    .sort((a, b) => ((b['not-before'] as number | undefined) ?? 0) - ((a['not-before'] as number | undefined) ?? 0))[0]
  if (!current) throw new Error('the directory lists no type 2 key that counts now')
  const forest = directory['forest-credit']
  if (!isObject(forest)) throw new Error('the directory has no forest-credit entry')
  if (typeof forest.unit !== 'string' || !forest.unit) throw new Error('a host says what one credit buys')
  const piece = millionthsOf(forest.piece)
  if (!piece) throw new Error('a piece is worth credits, decimal text above 0')
  const given = isObject(forest.rates) ? forest.rates : {}
  const rates = Object.fromEntries((['entry', 'item', 'file'] as const).map((kind) => [kind, millionthsOf(given[kind])])) as { [K in keyof Rates]: number | null }
  if (Object.values(rates).some((rate) => rate === null)) throw new Error('rates give an entry’s, an item’s and a file’s, credits per 1,000 bytes as decimal text')
  if (!Array.isArray(forest.packs)) throw new Error('packs is a list')
  const packs = forest.packs.map((p): Pack => {
    if (!isObject(p) || !Number.isSafeInteger(p.credits) || (p.credits as number) < 1) throw new Error('a pack is of one credit or more')
    const price = p.price
    if (price !== null && !(isObject(price) && Number.isSafeInteger(price.amount) && (price.amount as number) >= 0 && typeof price.currency === 'string')) throw new Error('a pack’s price is { amount, currency }, or null')
    return { credits: p.credits as number, price: price === null ? null : { amount: price.amount as number, currency: price.currency as string } }
  })
  return { origin, key: b64u.decode((current['token-key'] as string).replace(/=+$/, '')), unit: forest.unit, piece, rates: rates as Rates, packs }
}

/** The one challenge every piece of this host answers: type 2, its host, no redemption context, no origin info, so pieces can be bought ahead and kept. */
export function challengeOf(origin: string): TokenChallenge {
  return new TokenChallenge(PIECE_TYPE, originOf(origin).host, new Uint8Array(0))
}

/** The bytes a piece's signature covers: type 2, the nonce, the challenge's digest, the key's id. */
async function tokenInput(origin: string, key: Uint8Array, nonce: Uint8Array): Promise<AuthenticatorInput> {
  return new AuthenticatorInput(BLIND_RSA, PIECE_TYPE, nonce, await sha256(challengeOf(origin).serialize()), await sha256(key))
}

/** The host's piece key, for Web Crypto's RSA-PSS. */
export const importKey = (key: Uint8Array) => crypto.subtle.importKey('spki', convertRSASSAPSSToEnc(key) as Uint8Array<ArrayBuffer>, BLIND_RSA.rsaParams, true, ['verify'])

/** A buy's reference, which its signature names: SHA-256 of its batched request, in base58. */
export async function referenceOf(request: Uint8Array): Promise<string> {
  return base58.encode(await sha256(own(request)))
}

/** 32 bytes in base58, in their one spelling, or a throw naming `what`. */
function base58Bytes(text: unknown, what: string): Uint8Array {
  try {
    const bytes = base58.decode(text as string)
    if (bytes.length === 32 && base58.encode(bytes) === text) return bytes
  } catch {
    // Refused below.
  }
  throw new Error(`${what} is 32 bytes in base58`)
}

function checkCount(count: number, what: string): void {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`${what} is of one or more`)
}

/**
 * What a folder's key signs to buy pieces with credits from the folder's balance: the host, the
 * folder, the buy's reference and how many pieces it holds, so it pays for that buy there alone.
 */
export function buyMessage(origin: string, folder: string, reference: string, count: number): Uint8Array {
  originOf(origin)
  base58Bytes(folder, 'a folder id')
  base58Bytes(reference, 'a reference')
  checkCount(count, 'a buy')
  return utf8(`forest credit buy\n${origin}\n${folder}\n${reference}\n${count}`)
}

/**
 * What a folder's key signs to read the folder's balance at a host: the host, the folder and the
 * time, so it reads there alone, and only near that time.
 */
export function balanceMessage(origin: string, folder: string, time: number): Uint8Array {
  originOf(origin)
  base58Bytes(folder, 'a folder id')
  if (!Number.isSafeInteger(time) || time < 0) throw new RangeError('a time is whole milliseconds since 1970')
  return utf8(`forest balance\n${origin}\n${folder}\n${time}`)
}

/**
 * What a sponsor signs, with Ed25519, for a gift: the host, the gift's reference and how many
 * credits it gives. The text is today's ticket's, byte for byte, so a sponsor signs it as before.
 */
export function ticketMessage(origin: string, reference: string, credits: number): Uint8Array {
  originOf(origin)
  base58Bytes(reference, 'a reference')
  checkCount(credits, 'a gift')
  return utf8(`forest credit ticket\n${origin}\n${reference}\n${credits}`)
}

/** A new salt for a gift: 32 random bytes in base58, which the app keeps until it redeems the gift. */
export function newSalt(): string {
  return base58.encode(crypto.getRandomValues(new Uint8Array(32)))
}

/**
 * A gift's reference, which the app sends the sponsor and the sponsor's ticket names: SHA-256 of the
 * folder id's 32 bytes and the salt's, in base58. The sponsor sees the reference, never the folder;
 * the host, given the folder and the salt, finds the same reference.
 */
export async function giftReference(folder: string, salt: string): Promise<string> {
  const bytes = new Uint8Array(64)
  bytes.set(base58Bytes(folder, 'a folder id'))
  bytes.set(base58Bytes(salt, 'a salt'), 32)
  return base58.encode(await sha256(bytes))
}

/**
 * A buy of `count` pieces: the requests, blinded so the host never sees what it signs; the reference
 * the buy's signature names it by; and what the app keeps to finish the pieces. Only the app holding
 * `pending` can finish them.
 */
export async function buy(service: Service, count: number): Promise<{ request: Uint8Array; reference: string; pending: Pending }> {
  checkCount(count, 'a buy')
  const key = await importKey(service.key)
  const keyId = await sha256(service.key)
  const requests: InstanceType<typeof genericBatched.TokenRequest>[] = []
  const blinds: Pending['blinds'] = []
  for (let i = 0; i < count; i++) {
    const nonce = crypto.getRandomValues(new Uint8Array(32))
    const { blindedMsg, inv } = await suite().blind(key, (await tokenInput(service.origin, service.key, nonce)).serialize())
    requests.push(new genericBatched.TokenRequest(new TokenRequest(keyId[keyId.length - 1]!, blindedMsg, BLIND_RSA)))
    blinds.push({ nonce: b64u.encode(nonce), inverse: b64u.encode(inv) })
  }
  const request = new genericBatched.BatchedTokenRequest(requests).serialize()
  return { request, reference: await referenceOf(request), pending: { service: service.origin, key: b64u.encode(service.key), request: b64u.encode(request), blinds } }
}

/** A pending buy's shape, as the app keeps it. Throws on any other. */
export function checkPending(value: unknown): asserts value is Pending {
  if (!isObject(value)) throw new Error('a pending buy is an object')
  for (const k of Object.keys(value)) if (!['service', 'key', 'request', 'blinds'].includes(k)) throw new Error(`unknown pending field ${k}`)
  originOf(value.service as string)
  for (const k of ['key', 'request'] as const) if (typeof value[k] !== 'string') throw new Error(`${k} is base64url`)
  if (!Array.isArray(value.blinds) || !value.blinds.length) throw new Error('blinds is a list, one per piece')
  for (const b of value.blinds as unknown[]) {
    if (!isObject(b) || Object.keys(b).sort().join() !== 'inverse,nonce' || typeof b.nonce !== 'string' || typeof b.inverse !== 'string') throw new Error('a blind is { nonce, inverse }')
  }
}

/**
 * The pieces, from the host's answer to a buy: each unblinded and its signature checked against the
 * host's key, so the app knows what it holds. Refuses an answer with an empty slot, or a signature
 * that does not hold, as for another buy; the same buy sent again gets the same answer.
 */
export async function finish(pending: Pending, answer: Uint8Array): Promise<Piece[]> {
  checkPending(pending)
  const keyBytes = b64u.decode(pending.key)
  const key = await importKey(keyBytes)
  const slots = [...genericBatched.GenericBatchTokenResponse.deserialize(own(answer))]
  if (slots.length !== pending.blinds.length) throw new Error(`the answer has ${slots.length} slots for ${pending.blinds.length} pieces`)
  const pieces: Piece[] = []
  for (const [i, slot] of slots.entries()) {
    const response = slot.tokenResponse
    if (!(response instanceof publicVerif.TokenResponse)) throw new Error(`slot ${i} holds no piece`)
    const blind = pending.blinds[i]!
    const input = await tokenInput(pending.service, keyBytes, b64u.decode(blind.nonce))
    let signature: Uint8Array
    try {
      signature = await suite().finalize(key, input.serialize(), response.blindSig, b64u.decode(blind.inverse))
    } catch {
      throw new Error(`slot ${i}: the signature does not hold for this buy`)
    }
    pieces.push({ service: pending.service, piece: b64u.encode(new Token(BLIND_RSA, input, signature).serialize()) })
  }
  return pieces
}

/** A piece's bytes, from the form the app keeps or as they are: exactly PIECE_BYTES, in an array of their own. */
export function pieceBytes(piece: Piece | Uint8Array | string): Uint8Array {
  const bytes = own(piece instanceof Uint8Array ? piece : b64u.decode(typeof piece === 'string' ? piece : piece.piece))
  if (bytes.length !== PIECE_BYTES) throw new Error(`not a piece: a piece is ${PIECE_BYTES} bytes`)
  return bytes
}

/** Pieces as a request carries them: each piece's bytes, base64url, in order. */
export function pieceList(pieces: (Piece | Uint8Array | string)[]): string[] {
  return pieces.map((piece) => b64u.encode(pieceBytes(piece)))
}

/** What a host answers: its JSON, or throws with its words. */
async function answered<T>(origin: string, res: Response, what: string): Promise<T> {
  const said = (await res.json().catch(() => ({}))) as { error?: string; detail?: string } & T
  if (!res.ok) throw new HostSaid(res.status, said.error, `${origin} ${what}: ${[said.error ?? res.status, said.detail].filter(Boolean).join(', ')}`)
  return said
}

/** A host's refusal: its status and its code, for an app to say in its own words. */
export class HostSaid extends Error {
  readonly status: number
  readonly code: string | undefined
  constructor(status: number, code: string | undefined, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * One request. A host that answers busy, 503 with Retry-After in whole seconds, has done nothing with
 * it, so after that wait, when it is the standard's MAX_BUSY_WAIT_MS or less, the same request goes
 * once more; the request's signal ends the wait too. Any other answer, a longer wait, or busy again,
 * is given as it is: so is a 503 with no Retry-After, such as `not_for_sale`.
 */
async function send(fetchWith: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const res = await fetchWith(url, init)
  const after = res.headers.get('retry-after')
  if (res.status !== 503 || after === null || !/^[0-9]+$/.test(after) || Number(after) * 1000 > MAX_BUSY_WAIT_MS) return res
  await res.body?.cancel()
  await wait(Number(after) * 1000, init.signal ?? undefined)
  return fetchWith(url, init)
}

/** A wait of `ms`, which `signal` ends early, with its reason. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

const postJson = (fetchWith: typeof fetch, url: string, body: unknown) =>
  send(fetchWith, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })

/** The host at `origin`, from its directory; null when it sells no pieces (its directory is not there). */
export async function serviceAt(origin: string, fetchWith: typeof fetch = fetch): Promise<Service | null> {
  const res = await send(fetchWith, `${origin}${DIRECTORY_PATH}`, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (res.status === 404) {
    await res.body?.cancel()
    return null
  }
  if (!res.ok) throw new Error(`${origin} answered ${res.status} for its directory`)
  return serviceOf(origin, await res.json())
}

/**
 * `count` pieces bought at the host with credits from the writer's folder's balance there, and
 * finished: the buy signed with the writer's key, which the folder's profile entry there lists with
 * `write` and no end. Sent again after a lost answer, the same buy gets the same answer, and nothing
 * more is taken. Throws with the host's words when it sells none.
 */
export async function bought(service: Service, writer: Writer, count: number, fetchWith: typeof fetch = fetch): Promise<Piece[]> {
  const b = await buy(service, count)
  return collect(service.origin, writer, b, fetchWith)
}

/** A buy made with `buy`, sent and finished: what `bought` does once the buy is made, so an app that kept it can send it again. */
export async function collect(origin: string, writer: Writer, b: { request: Uint8Array; reference: string; pending: Pending }, fetchWith: typeof fetch = fetch): Promise<Piece[]> {
  const count = b.pending.blinds.length
  const signature = sign(writer.key, buyMessage(origin, writer.folder, b.reference, count))
  const res = await postJson(fetchWith, `${origin}${PATHS.buy}`, { folder: writer.folder, key: writer.id, request: b64u.encode(b.request), signature: b64u.encode(signature) })
  if (!res.ok) await answered(origin, res, 'sold no pieces')
  return finish(b.pending, new Uint8Array(await res.arrayBuffer()))
}

/** A balance at a host: a folder's, by its folder id, or a conversation's, by its address. */
export type Balance = { folder: string } | { conversation: string }

/**
 * Pieces spent into a balance at the host at `origin`, up to 100 at once, all of them or none: the
 * millionths it added. Anyone can spend into any balance, so the host answers nothing of it.
 */
export async function spendInto(origin: string, into: Balance, pieces: (Piece | Uint8Array | string)[], fetchWith: typeof fetch = fetch): Promise<number> {
  const res = await postJson(fetchWith, `${origin}${PATHS.spend}`, { ...into, pieces: pieceList(pieces) })
  return (await answered<{ added: number }>(origin, res, 'took no pieces')).added
}

/** A read of a folder's balance at the host at `origin`, as its body carries it, signed at `time` by a key its profile entry there lists with `write` and no end. */
export function balanceRead(origin: string, writer: Writer, time: number = Date.now()): { folder: string; key: string; time: number; signature: string } {
  return { folder: writer.folder, key: writer.id, time, signature: b64u.encode(sign(writer.key, balanceMessage(origin, writer.folder, time))) }
}

/**
 * A balance at the host at `origin`, in millionths of a credit: a folder's, read with one of its
 * keys (`balanceRead`), since the host answers it to nobody else; a conversation's, by its address.
 */
export async function balanceAt(origin: string, of: Writer | { conversation: string }, fetchWith: typeof fetch = fetch): Promise<number> {
  const body = 'conversation' in of ? { conversation: of.conversation } : balanceRead(origin, of)
  return (await answered<{ balance: number }>(origin, await postJson(fetchWith, `${origin}${PATHS.balance}`, body), 'gave no balance')).balance
}

/** A gift redeemed into `folder`'s balance at the host at `origin`: the sponsor's ticket, and the salt its reference was made with. The millionths it added. */
export async function redeemGift(origin: string, folder: string, salt: string, ticket: string, fetchWith: typeof fetch = fetch): Promise<number> {
  return (await answered<{ added: number }>(origin, await postJson(fetchWith, `${origin}${PATHS.redeem}`, { folder, salt, ticket }), 'took no gift')).added
}

/**
 * A payment for a pack of `credits` into `folder`'s balance at the host at `origin`: Stripe's
 * page to open, once the payment's id is kept. `keep` is the app keeping it, and it is called before
 * this answers, so the page is never opened for a payment the app does not hold.
 */
export async function checkout(origin: string, folder: string, credits: number, returnUrl: string, keep: (payment: string) => void | Promise<void>, fetchWith: typeof fetch = fetch): Promise<string> {
  const { payment, url } = await answered<{ payment: string; url: string }>(origin, await postJson(fetchWith, `${origin}${PATHS.payment}`, { folder, credits, returnUrl }), 'opened no payment')
  await keep(payment)
  return url
}

/**
 * The payments an app holds, redeemed at the host at `origin`: the millionths they added, and
 * those still to keep, not yet paid. One redeemed before, or whose page expired unpaid, is dropped.
 */
export async function redeemPayments(origin: string, payments: string[], fetchWith: typeof fetch = fetch): Promise<{ added: number; left: string[] }> {
  let added = 0
  const left: string[] = []
  for (const payment of payments) {
    try {
      added += (await answered<{ added: number }>(origin, await postJson(fetchWith, `${origin}${PATHS.redeem}`, { payment }), 'redeemed no payment')).added
    } catch (err) {
      if (err instanceof HostSaid && (err.code === 'used' || err.code === 'expired' || err.code === 'unknown')) continue
      left.push(payment)
    }
  }
  return { added, left }
}

/** When to refill a stock that ran low: a random time in the next hour, so the buy does not sit beside the spend that ran it low. */
export function refillDelay(random: () => number = Math.random): number {
  return Math.floor(random() * 3_600_000)
}

/** The knocks a request carries, back to back, as the host splits them; null for a body that is not knocks. */
function knocksIn(body: Uint8Array): Uint8Array[] | null {
  try {
    return splitUnits(body, 2)
  } catch {
    return null
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * The payment for leaving `knocks` (the standard's leaveKnocks or knockMembers): each knock is paid
 * with one piece, `pieces(host)[i]` for `knocks[i]`, in the `forest-payment` header as
 * `piece <piece> …`, one for each knock the request carries, in order, and the same piece for a knock
 * in each half when the request is sent in halves. A host that sold no piece given gets none.
 */
export function knockPayment(knocks: Knock[], pieces: (host: string) => (Piece | undefined)[]): Payment {
  return (host, body) => {
    const units = knocksIn(body)
    const mine = pieces(host)
    if (!units) return undefined
    const paid: string[] = []
    for (const unit of units) {
      const i = knocks.findIndex((k) => sameBytes(k.bytes, unit))
      const piece = i < 0 ? undefined : mine[i]
      if (!piece) return undefined
      paid.push(pieceList([piece])[0]!)
    }
    return paid.length ? `piece ${paid.join(' ')}` : undefined
  }
}

/**
 * Which pieces a knock request spent, by its results: the piece of each knock taken. A knock
 * refused, or already here, spent nothing, and its piece goes back to the stock.
 */
export function spentBy<T>(results: Result[], pieces: T[]): { spent: T[]; kept: T[] } {
  const taken = new Set(results.filter((r) => r.ok && r.message !== 'already here').map((r) => r.i))
  return { spent: pieces.filter((_, i) => taken.has(i)), kept: pieces.filter((_, i) => !taken.has(i)) }
}

// ---------------------------------------------------------------------------------------------
// Push pings: this host's own, not the standard's (../README.md, Pushes)

/** Where a host gives its push key, and takes a folder's push subscriptions. */
export const PUSH_PATH = '/push'

/**
 * What a key the folder lists with `read-conversations` signs to register a push subscription at a
 * host, or to remove it (no endpoint): the host, the folder, the time and the endpoint, so it
 * registers there alone, only near that time, and only that endpoint.
 */
export function pushMessage(origin: string, folder: string, time: number, endpoint: string | null): Uint8Array {
  originOf(origin)
  base58Bytes(folder, 'a folder id')
  if (!Number.isSafeInteger(time) || time < 0) throw new RangeError('a time is whole milliseconds since 1970')
  if (endpoint !== null && (!endpoint || endpoint.includes('\n'))) throw new RangeError('an endpoint is a URL')
  return utf8(`forest push\n${origin}\n${folder}\n${time}\n${endpoint ?? ''}`)
}

/** A host's push key: the VAPID public key an app subscribes with (its `applicationServerKey`), base64url. */
export async function pushKey(origin: string, fetchWith: typeof fetch = fetch): Promise<string> {
  const res = await send(fetchWith, `${origin}${PUSH_PATH}`, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
  return (await answered<{ key: string }>(origin, res, 'gave no push key')).key
}

/**
 * The request that registers a push subscription for a writer's folder, or with none, removes the
 * one its key registered. Only the endpoint goes: a ping has no payload, so the host needs none of
 * the subscription's keys.
 */
export function pushRequest(origin: string, writer: Writer, subscription: { endpoint: string } | null, time: number = Date.now()) {
  const endpoint = subscription?.endpoint ?? null
  const signature = b64u.encode(sign(writer.key, pushMessage(origin, writer.folder, time, endpoint)))
  return { folder: writer.folder, key: writer.id, time, ...(endpoint !== null && { subscription: { endpoint } }), signature }
}

/**
 * Register a push subscription (`PushSubscription`, or its JSON) for a writer's folder at a host, in
 * place of the one its key had there; with null, remove it. The writer's key is one the folder's
 * profile entry there lists with `read-conversations`: one a device, since each key has one.
 */
export async function registerPush(origin: string, writer: Writer, subscription: { endpoint: string } | null, fetchWith: typeof fetch = fetch): Promise<void> {
  const res = await postJson(fetchWith, `${origin}${PUSH_PATH}`, pushRequest(origin, writer, subscription))
  await answered(origin, res, subscription ? 'took no push subscription' : 'removed no push subscription')
}
