// The host's money: what each write costs, the balances that pay it, the pieces it sells and takes,
// and the ways credits come in. A host made with `money` (host.ts) charges through these four
// hooks and answers these routes; main.ts always makes it so.
//
//   GET  /.well-known/private-token-issuer-directory  its piece key, what a piece is worth, its packs
//   POST /credits/redeem   { folder, salt, ticket }    a gift: a sponsor's ticket, into the folder
//                          { card }                   a card payment, once paid, into its folder
//   POST /credits/card     { folder, credits, returnUrl }  Stripe's page for a pack, into the folder
//   POST /credits/buy      { folder, key, request, signature }  pieces, paid from the folder's balance
//   POST /credits/spend    { folder | conversation, pieces }    pieces into a balance
//   POST /credits/balance  { folder, key, time, signature } or { conversation }   a balance
//
// What a write costs is its size at a rate (choices.ts), in millionths of a credit, rounded up, with
// no minimum, taken inside the transaction that stores it (host.ts): both commit, or neither. An
// entry pays from its folder's balance; a profile entry only for the bytes above the largest one its
// folder has paid for here, so updating and leaving and starting again cost nothing more; a delete
// over a live entry nothing. A file pays once, at its upload, from the first that can pay of the
// folders whose current entries name it, newest first, then the conversations whose items do. An
// item pays from its conversation's balance. A knock pays with one piece, given beside it in the
// request's forest-payment header, so it names no balance. Reads, flags, lists and removes are free.
//
// A balance is told only to a key that may buy with it (the folder's), or to whoever knows the
// conversation's address, as the host takes a conversation's writes from anyone; a refusal says the
// price, never the balance. Nothing here logs what it is sent: a Stripe failure is logged by host.ts,
// by its status and Stripe's codes alone.

import { createPublicKey, verify } from 'node:crypto'
import { join } from 'node:path'
import { check } from '@foundationforest/keys'
import { PROFILE_PATH, REQUEST_WINDOW_MS, isDelete, keysOf, readEntry } from '@foundationforest/hosts'
import { base58, base64urlnopad as b64u } from '@scure/base'
import { DIRECTORY_PATH, MILLION, PATHS, PIECE_TYPE, balanceMessage, buyMessage, creditsText, giftReference, referenceOf, ticketMessage } from '../client/client.ts'
import type { Choices, Hooks, Take } from './choices.ts'
import { type PieceCheck, type PieceKey, answer, checkPiece, countOf, keyAt, pieceCheck } from './pieces.ts'
import type { Holder, Store } from './store.ts'
import { PAYMENT, type Packs, PaymentUnavailable, type Price } from './stripe.ts'

/** The money's own codes, answered as `{error, detail?}` by a credit route: README.md's Its API says each, and test/readme.test.ts holds the two together. */
export const MONEY_CODES = ['bad_request', 'not_a_buy', 'too_many', 'not_signed', 'not_paid', 'piece', 'spent', 'used', 'unknown', 'expired', 'bad_return_url', 'not_for_sale', 'payment_unavailable'] as const
export type MoneyCode = (typeof MONEY_CODES)[number]

/** What one credit buys here, as the directory says it. */
export const UNIT = 'writes at this host'

/** The money's routes: each one's method, and the most bytes its body may hold. A buy holds up to `maxBuy` requests of about 260 bytes and a full signature, a spend up to `maxSpend` pieces, all in base64url. */
export const MONEY_ROUTES: { [path: string]: { method: 'GET' | 'POST'; limit: (c: Choices) => number } } = {
  [DIRECTORY_PATH]: { method: 'GET', limit: () => 0 },
  [PATHS.buy]: { method: 'POST', limit: (c) => 8 * 1024 + c.maxBuy * 400 },
  [PATHS.spend]: { method: 'POST', limit: (c) => 1024 + c.maxSpend * 500 },
  [PATHS.balance]: { method: 'POST', limit: (c) => c.maxAsk },
  [PATHS.card]: { method: 'POST', limit: (c) => c.maxAsk },
  [PATHS.redeem]: { method: 'POST', limit: (c) => c.maxAsk },
}

/** How the host takes money. */
export type MoneyOptions = {
  /** The sponsors whose tickets it takes, by their Ed25519 public key, 32 bytes in base58. */
  sponsors?: string[]
  /** Card packs: Stripe, each pack's credits and the Price it sells at, and the origins a `returnUrl` may be on. No cards without it. */
  cards?: { stripe: Packs; packs: { [credits: number]: string }; appOrigins: string[] }
}

/** What a route answers: a status, a body (JSON, or bytes with their type), and a failure for host.ts to log. */
export type MoneyAnswer = { status: number; body: unknown; type?: string; failure?: unknown }

const refuse = (error: MoneyCode, status: number, detail?: string): MoneyAnswer => ({ status, body: detail === undefined ? { error } : { error, detail } })
const ok = (body: unknown): MoneyAnswer => ({ status: 200, body })
const TAKE: Take = { take: true }

/** What `bytes` cost at `perKB` millionths of a credit per 1,000 bytes: rounded up to a millionth, no minimum. */
export function priceOf(bytes: number, perKB: number): number {
  return Math.floor((bytes * perKB + 999) / 1000)
}

const credits = (millionths: number) => `${creditsText(millionths)} credit${millionths === MILLION ? '' : 's'}`

/** 32 bytes in base58, in their one spelling: a folder id, an address, a salt, a reference, a sponsor's key. */
export function is32(text: unknown): text is string {
  try {
    return typeof text === 'string' && base58.decode(text).length === 32 && base58.encode(base58.decode(text)) === text
  } catch {
    return false
  }
}

/** Base64url in its one spelling, or null. */
export function bytesOf(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) return null
  try {
    const bytes = b64u.decode(text)
    return b64u.encode(bytes) === text ? bytes : null
  } catch {
    return null
  }
}

/** A body that is a JSON object with exactly these fields, or null. */
export function fields(body: Uint8Array, ...names: string[]): { [key: string]: unknown } | null {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return null
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return Object.keys(value).sort().join() === [...names].sort().join() ? (value as { [key: string]: unknown }) : null
}

/** A sponsor's ticket, as it writes one: `<sponsor>.<credits>.<signature>`. */
function readTicket(text: unknown): { sponsor: string; credits: number; signature: Uint8Array } | null {
  if (typeof text !== 'string') return null
  const [sponsor = '', count = '', signature = '', ...rest] = text.split('.')
  const sig = bytesOf(signature)
  if (rest.length || !is32(sponsor) || !sig || sig.length !== 64 || !/^[1-9][0-9]{0,8}$/.test(count)) return null
  return { sponsor, credits: Number(count), signature: sig }
}

/** An Ed25519 public key's DER prefix, for node:crypto. */
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex')

/** A balance too low for a price: thrown inside a transaction, so it is rolled back. */
class Short extends Error {}

/** What a Money is made with: the host's store, origin, choices, clock and directory, and how it takes money. */
export type MoneyWith = { store: Store; origin: () => string; choices: Choices; options: MoneyOptions; now: () => number; dataDir: string }

export class Money {
  readonly hooks: Hooks
  private readonly store: Store
  private readonly origin: () => string
  private readonly choices: Choices
  private readonly options: MoneyOptions
  private readonly now: () => number
  private readonly dataDir: string
  private key?: PieceKey
  private checked?: { origin: string; check: PieceCheck }
  private readonly sponsors: Set<string>
  private readonly prices = new Map<number, Price | null>()
  private timer?: NodeJS.Timeout

  constructor(made: MoneyWith) {
    this.store = made.store
    this.origin = made.origin
    this.choices = made.choices
    this.now = made.now
    this.dataDir = made.dataDir
    const options = (this.options = made.options)
    for (const s of options.sponsors ?? []) if (!is32(s)) throw new Error('a sponsor is an Ed25519 public key, 32 bytes in base58')
    this.sponsors = new Set(options.sponsors)
    for (const credits of Object.keys(options.cards?.packs ?? {})) this.prices.set(Number(credits), null)
    this.hooks = { entry: (ask) => this.entry(ask.entry, ask.size), file: (ask) => this.file(ask.size, ask.folders, ask.conversations), item: (ask) => this.item(ask.item.fields.address, ask.size), knock: (ask, payment) => this.knock(ask.i, payment) }
  }

  /** Its piece key, made at the first start; and each pack's price, asked of Stripe until it answers. */
  async open(): Promise<void> {
    this.key = await keyAt(join(this.dataDir, 'credits', 'key.der'))
    await this.askPrices()
    if ([...this.prices.values()].includes(null)) {
      this.timer = setInterval(() => void this.askPrices(), 60_000)
      this.timer.unref()
    }
  }

  close(): void {
    clearInterval(this.timer)
  }

  private async askPrices(): Promise<void> {
    for (const [credits, price] of this.prices) {
      if (price) continue
      try {
        this.prices.set(credits, await this.options.cards!.stripe.price(this.options.cards!.packs[credits]!))
      } catch {
        // Asked again in a minute: until then its price is null in the directory.
      }
    }
    if (![...this.prices.values()].includes(null)) clearInterval(this.timer)
  }

  /** The piece check, for the origin the host answers as now. */
  private get pieces(): PieceCheck {
    const origin = this.origin()
    if (this.checked?.origin !== origin) this.checked = { origin, check: pieceCheck(origin, this.key!) }
    return this.checked.check
  }

  /** How many credits each sponsor's tickets gave. */
  bill(): Record<string, number> {
    return this.store.bills()
  }

  /** The directory: Privacy Pass's (RFC 9578 §4), with its `forest-credit` entry. */
  directory(): Record<string, unknown> {
    const packs = [...this.prices].sort(([a], [b]) => a - b).map(([credits, price]) => ({ credits, price }))
    return {
      'issuer-request-uri': `${this.origin()}${PATHS.buy}`,
      'token-keys': [{ 'token-type': PIECE_TYPE, 'token-key': b64u.encode(this.key!.published) }],
      'forest-credit': { unit: UNIT, piece: creditsText(this.choices.piece), packs },
    }
  }

  // ------------------------------------------------------------------------------------------
  // What each write costs: the hooks, inside the transaction that stores it.

  private short(price: number, from: string): Take {
    return { take: false, reason: `costs ${credits(price)}, more than ${from} here holds; credits come in at ${PATHS.redeem}, and pieces are sold at ${DIRECTORY_PATH}` }
  }

  private entry(e: Parameters<Hooks['entry']>[0]['entry'], size: number): Take {
    const folder = e.fields.folder
    if (e.fields.path === PROFILE_PATH) {
      // Only the bytes above the largest profile entry its folder has paid for here.
      const mark = this.store.profileMark(folder)
      const price = priceOf(Math.max(0, size - mark), this.choices.dataPerKB)
      if (!this.store.take({ folder }, price)) return this.short(price, "its folder's balance")
      if (size > mark) this.store.markProfile(folder, size)
      return TAKE
    }
    // A delete over a live entry costs nothing; over nothing, or over a delete, it is paid.
    if (isDelete(e)) {
      const held = this.store.atPath(folder, e.fields.path)
      if (held && !isDelete(readEntry(held))) return TAKE
    }
    const price = priceOf(size, this.choices.dataPerKB)
    return this.store.take({ folder }, price) ? TAKE : this.short(price, "its folder's balance")
  }

  private file(size: number, folders: string[], conversations: string[]): Take {
    const price = priceOf(size, this.choices.filePerKB)
    const payers: Holder[] = [...folders.map((folder) => ({ folder })), ...conversations.map((conversation) => ({ conversation }))]
    for (const payer of payers) if (this.store.take(payer, price)) return TAKE
    return this.short(price, 'any balance of the folders and conversations naming it')
  }

  private item(address: string, size: number): Take {
    const price = priceOf(size, this.choices.dataPerKB)
    return this.store.take({ conversation: address }, price) ? TAKE : this.short(price, "its conversation's balance")
  }

  /** The piece for the knock at place `i`: the i-th of the header's `piece <piece> …`. */
  private knock(i: number, payment: string | undefined): Take {
    const pieces = payment !== undefined && /^piece( [A-Za-z0-9_-]+)+$/.test(payment) ? payment.split(' ').slice(1) : []
    const piece = pieces[i]
    if (piece === undefined) return { take: false, reason: `a knock here is paid with one piece, in the forest-payment header as \`piece <piece> …\`, one for each knock, in order; pieces are sold at ${DIRECTORY_PATH}` }
    const id = checkPiece(piece, this.pieces)
    if (id === null) return { take: false, reason: 'its piece is not one this host sold' }
    if (!this.store.spend([id])) return { take: false, reason: 'its piece was spent' }
    return TAKE
  }

  // ------------------------------------------------------------------------------------------
  // The routes

  /** A credit route's answer. */
  async handle(path: string, body: Uint8Array): Promise<MoneyAnswer> {
    try {
      switch (path) {
        case DIRECTORY_PATH:
          return ok(this.directory())
        case PATHS.buy:
          return await this.buy(body)
        case PATHS.spend:
          return this.spend(body)
        case PATHS.balance:
          return this.balance(body)
        case PATHS.card:
          return await this.card(body)
        case PATHS.redeem:
          return await this.redeem(body)
      }
    } catch (err) {
      if (err instanceof PaymentUnavailable) return { ...refuse('payment_unavailable', 502, 'Stripe did not answer; try again later'), failure: err }
      throw err
    }
    return refuse('bad_request', 404)
  }

  /** The signing key of a key the folder's profile entry here lists with `write` and no end, or null. */
  private writeKey(folder: string, key: unknown): Uint8Array | null {
    const held = this.store.profile(folder)
    if (!held || isDelete(held.entry)) return null
    const listed = keysOf(held.entry.fields.body).find((k) => k.id === key && k.rights.includes('write') && k.end === undefined)
    return listed ? bytesOf(listed.signing) : null
  }

  /** Whether a key the folder lists with `write` and no end signed `message`. */
  private signedBy(folder: string, key: unknown, message: Uint8Array, signature: unknown): boolean {
    const signing = this.writeKey(folder, key)
    const sig = bytesOf(signature)
    if (!signing || !sig) return false
    try {
      return check(signing, message, sig)
    } catch {
      return false
    }
  }

  private async buy(body: Uint8Array): Promise<MoneyAnswer> {
    const b = fields(body, 'folder', 'key', 'request', 'signature')
    if (!b || !is32(b.folder)) return refuse('bad_request', 400, 'a buy is { folder, key, request, signature }')
    const request = bytesOf(b.request)
    let count: number
    try {
      count = countOf(request ?? new Uint8Array())
    } catch {
      return refuse('not_a_buy', 400, "request is a Privacy Pass batched request of this host's pieces, base64url")
    }
    if (count > this.choices.maxBuy) return refuse('too_many', 400, `at most ${this.choices.maxBuy} pieces a buy`)
    const reference = await referenceOf(request!)
    if (!this.signedBy(b.folder, b.key, buyMessage(this.origin(), b.folder, reference, count), b.signature)) {
      return refuse('not_signed', 403, "signed by a key the folder's profile entry here lists with write and no end")
    }
    // A buy is paid once: sent again, the same answer, and nothing more is taken.
    const price = count * this.choices.piece
    try {
      this.store.tx(() => {
        if (this.store.paid(reference) && !this.store.take({ folder: b.folder as string }, price)) throw new Short()
      })
    } catch (err) {
      if (err instanceof Short) return refuse('not_paid', 402, `costs ${credits(price)}, more than the folder's balance here holds`)
      throw err
    }
    return { status: 200, body: answer(request!, this.key!), type: 'application/private-token-generic-batch-response' }
  }

  private spend(body: Uint8Array): MoneyAnswer {
    const b = fields(body, 'folder', 'pieces') ?? fields(body, 'conversation', 'pieces')
    const holder: Holder | null = b && is32(b.folder) ? { folder: b.folder } : b && is32(b.conversation) ? { conversation: b.conversation } : null
    if (!b || !holder || !Array.isArray(b.pieces) || !b.pieces.length) return refuse('bad_request', 400, 'a spend is { folder, pieces } or { conversation, pieces }, one piece or more')
    if (b.pieces.length > this.choices.maxSpend) return refuse('too_many', 400, `at most ${this.choices.maxSpend} pieces a spend`)
    const ids = b.pieces.map((p) => checkPiece(p, this.pieces))
    if (ids.includes(null)) return refuse('piece', 400, 'a piece this host did not sell')
    if (new Set(ids).size !== ids.length) return refuse('bad_request', 400, 'the same piece twice')
    const added = ids.length * this.choices.piece
    const spent = this.store.tx(() => {
      if (!this.store.spend(ids as string[])) return false
      this.store.add(holder, added)
      return true
    })
    return spent ? ok({ added }) : refuse('spent', 409, 'a piece was spent before: none of them is taken')
  }

  private balance(body: Uint8Array): MoneyAnswer {
    const c = fields(body, 'conversation')
    if (c && is32(c.conversation)) return ok({ balance: this.store.balance({ conversation: c.conversation }) })
    const b = fields(body, 'folder', 'key', 'time', 'signature')
    if (!b || !is32(b.folder) || !Number.isSafeInteger(b.time) || (b.time as number) < 0) return refuse('bad_request', 400, 'a balance read is { folder, key, time, signature } or { conversation }')
    if (Math.abs((b.time as number) - this.now()) > REQUEST_WINDOW_MS) return refuse('not_signed', 403, 'dated more than ten minutes from this host’s clock')
    if (!this.signedBy(b.folder, b.key, balanceMessage(this.origin(), b.folder, b.time as number), b.signature)) {
      return refuse('not_signed', 403, "signed by a key the folder's profile entry here lists with write and no end")
    }
    return ok({ balance: this.store.balance({ folder: b.folder }) })
  }

  private async card(body: Uint8Array): Promise<MoneyAnswer> {
    const cards = this.options.cards
    if (!cards) return refuse('not_for_sale', 503, 'this host sells no packs by card')
    const b = fields(body, 'folder', 'credits', 'returnUrl')
    const price = typeof b?.credits === 'number' ? cards.packs[b.credits] : undefined
    if (!b || !is32(b.folder) || !price) return refuse('bad_request', 400, `a card payment is { folder, credits, returnUrl }, credits one of the packs: ${Object.keys(cards.packs).join(', ')}`)
    let returnUrl: string | null = null
    try {
      const url = new URL(b.returnUrl as string)
      if (cards.appOrigins.includes(url.origin)) returnUrl = url.href
    } catch {
      // Refused below.
    }
    if (!returnUrl) return refuse('bad_return_url', 400, "returnUrl is a page on an app's origin this host lists")
    return ok(await cards.stripe.checkout(price, returnUrl, { folder: b.folder, credits: b.credits as number }))
  }

  private async redeem(body: Uint8Array): Promise<MoneyAnswer> {
    const card = fields(body, 'card')
    if (card) return this.redeemCard(card.card)
    const b = fields(body, 'folder', 'salt', 'ticket')
    const ticket = b && readTicket(b.ticket)
    if (!b || !is32(b.folder) || !is32(b.salt) || !ticket) return refuse('bad_request', 400, 'a redeem is { folder, salt, ticket } or { card }')
    const reference = await giftReference(b.folder, b.salt)
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, base58.decode(ticket.sponsor)]), format: 'der', type: 'spki' })
    if (!this.sponsors.has(ticket.sponsor) || !verify(null, ticketMessage(this.origin(), reference, ticket.credits), key, ticket.signature)) {
      return refuse('not_signed', 403, 'a ticket a sponsor this host takes signed for this folder and salt, here')
    }
    // The reference, and nothing beside it: not the folder, not when.
    const added = ticket.credits * MILLION
    const taken = this.store.tx(() => {
      if (!this.store.use(reference)) return false
      this.store.add({ folder: b.folder as string }, added)
      this.store.bill(ticket.sponsor, ticket.credits)
      return true
    })
    return taken ? ok({ added }) : refuse('used', 409, 'this gift was redeemed before')
  }

  private async redeemCard(payment: unknown): Promise<MoneyAnswer> {
    const cards = this.options.cards
    if (!cards) return refuse('not_for_sale', 503, 'this host sells no packs by card')
    if (typeof payment !== 'string' || !PAYMENT.test(payment)) return refuse('bad_request', 400, 'card is a card payment’s id, cs_…')
    const paid = await cards.stripe.paid(payment)
    if (!paid) return refuse('unknown', 404, 'no card payment this host made')
    if (!paid.paid) return paid.expired ? refuse('expired', 410, 'its page expired unpaid') : refuse('not_paid', 402, 'not paid yet')
    if (!is32(paid.folder)) return refuse('unknown', 404, 'no card payment this host made')
    const added = paid.credits * MILLION
    const taken = this.store.tx(() => {
      if (!this.store.use(payment)) return false
      this.store.add({ folder: paid.folder }, added)
      return true
    })
    return taken ? ok({ added }) : refuse('used', 409, 'this card payment was redeemed before')
  }
}
