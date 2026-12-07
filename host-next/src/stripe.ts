// Card packs: Stripe's API, and what the host asks of it.
//
// A pack is a number of credits a card pays for, at the price of one Stripe Price, both settings
// (main.ts, STRIPE_PACKS). The host asks Stripe what each Price is (`price`: its amount and currency,
// for its directory); makes a Checkout Session for one pack (`checkout`), Stripe's own page, which
// sends the person back to the app's page, marked with the folder and the credits it pays for; and
// later asks whether that session was paid (`paid`). Of a session it reads its id, its page's
// address, its status, whether it is paid and its mark. Everything else Stripe answers, the payer's
// email, name and what they paid with among it, is dropped the moment the answer is parsed.
//
// No webhook: the app keeps the session's id from the moment it is made, and redeems it, so the host
// asks Stripe then. Stripe sends the person back to the app's page as it is, paid or not, with no id
// in its address.
//
// Stripe's API as its documents give it (docs.stripe.com, Prices and Checkout Sessions, API version
// STRIPE_VERSION): form-encoded, the key as a Bearer token; `GET /v1/prices/{id}`, its `unit_amount`
// in the currency's smallest unit and its `currency`, lower case; `POST /v1/checkout/sessions`;
// `GET /v1/checkout/sessions/{id}`, a 404 for a session Stripe does not have, its `status` `open`,
// `complete` or `expired`, and its `payment_status` `paid` once the money is taken. This needs the
// key's Prices: Read and Checkout Sessions: Write, and nothing else. A refusal is `{error: {type,
// code, param, message}}`: the thrown error keeps its status, type, code and param, and never its
// message.

/** The Stripe API version this code and its stand-in (test/stripe.ts) follow, sent with every request, as verifier-next's. */
export const STRIPE_VERSION = '2026-10-28.endive'

/** A Stripe Checkout Session's id, which is a card payment's id here: `cs_test_…` or `cs_live_…`. */
export const PAYMENT = /^cs_(test|live)_[A-Za-z0-9]{1,200}$/

/** The mark each session the host makes carries, as its `metadata[forest]`, so one made with the same key for anything else credits nothing. */
const MARK = 'credits'

/** A Price, as Stripe gives it: its amount, in the currency's smallest unit (500 for $5), and its currency, lower case (`usd`). */
export type Price = { amount: number; currency: string }

/** What a session the host made says: paid, with the folder and credits it was made for; not yet; or expired unpaid. Null for one Stripe does not have, or that is not the host's. */
export type Paid = { paid: true; folder: string; credits: number } | { paid: false; expired: boolean } | null

export interface Packs {
  /** What a Price is. Throws if Stripe can't answer, or answers a Price with no amount. */
  price(price: string): Promise<Price>
  /** A Checkout page for one pack: Stripe's own, sending the person back to `returnUrl`. Its id and the page. */
  checkout(price: string, returnUrl: string, mark: { folder: string; credits: number }): Promise<{ payment: string; url: string }>
  /** Whether a session was paid, and what for. Throws if Stripe can't answer. */
  paid(payment: string): Promise<Paid>
}

/**
 * Stripe could not be asked, refused, or answered something other than what was asked. Its message
 * names no payment. With an answer, its HTTP status; with a refusal, its error's `type`, `code` and
 * `param`, as Stripe sent them.
 */
export class PaymentUnavailable extends Error {
  readonly status: number | undefined
  readonly codes: unknown[]
  constructor(message: string, answer?: { status: number; codes?: unknown[] }) {
    super(message)
    this.status = answer?.status
    this.codes = answer?.codes ?? []
  }
}

const object = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

async function body(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return object(await res.json())
  } catch {
    throw new PaymentUnavailable('Stripe answered something that is not JSON', { status: res.status })
  }
}

/** Stripe refused `what`: its status, and its error's type, code and param. Its message is dropped. */
async function refused(res: Response, what: string): Promise<PaymentUnavailable> {
  let error: Record<string, unknown> = {}
  try {
    error = object(object(await res.json())?.error) ?? {}
  } catch {
    // No JSON: the status alone says why.
  }
  const codes = [error.type, error.code, error.param].filter((code) => code !== undefined)
  return new PaymentUnavailable(`Stripe answered ${res.status} to ${what}`, { status: res.status, codes })
}

export class StripeClient implements Packs {
  readonly #secretKey: string
  readonly #baseUrl: string

  /** `baseUrl` is for tests, against a stand-in on this machine; it is no setting. */
  constructor(options: { secretKey: string; baseUrl?: string }) {
    this.#secretKey = options.secretKey
    this.#baseUrl = (options.baseUrl ?? 'https://api.stripe.com').replace(/\/+$/, '')
  }

  async price(price: string): Promise<Price> {
    const res = await this.#fetch(`/v1/prices/${encodeURIComponent(price)}`, { method: 'GET' })
    if (!res.ok) throw await refused(res, 'a price')
    const json = await body(res)
    const amount = json?.unit_amount
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 || typeof json?.currency !== 'string' || !/^[a-z]{3}$/.test(json.currency)) {
      throw new PaymentUnavailable('Stripe answered a price without an amount and a currency', { status: res.status })
    }
    return { amount, currency: json.currency }
  }

  /** Back to `returnUrl` paid or not: the app redeems the payment it kept to learn which. */
  async checkout(price: string, returnUrl: string, mark: { folder: string; credits: number }): Promise<{ payment: string; url: string }> {
    const res = await this.#fetch('/v1/checkout/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        mode: 'payment',
        'line_items[0][price]': price,
        'line_items[0][quantity]': '1',
        success_url: returnUrl,
        cancel_url: returnUrl,
        'metadata[forest]': MARK,
        'metadata[folder]': mark.folder,
        'metadata[credits]': String(mark.credits),
      }).toString(),
    })
    if (!res.ok) throw await refused(res, 'a new payment')
    const json = await body(res)
    if (typeof json?.id !== 'string' || !PAYMENT.test(json.id) || typeof json.url !== 'string') throw new PaymentUnavailable('Stripe answered a new payment without an id or a page', { status: res.status })
    return { payment: json.id, url: json.url }
  }

  async paid(payment: string): Promise<Paid> {
    const res = await this.#fetch(`/v1/checkout/sessions/${encodeURIComponent(payment)}`, { method: 'GET' })
    if (res.status === 404) return null
    if (!res.ok) throw await refused(res, 'a payment')
    const session = await body(res)
    const metadata = object(session?.metadata)
    if (!session || metadata?.forest !== MARK) return null
    const credits = Number(metadata.credits)
    if (typeof metadata.folder !== 'string' || !Number.isSafeInteger(credits) || credits < 1) return null
    if (session.status === 'complete' && session.payment_status === 'paid') return { paid: true, folder: metadata.folder, credits }
    return { paid: false, expired: session.status === 'expired' }
  }

  async #fetch(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(this.#baseUrl + path, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${this.#secretKey}`, 'stripe-version': STRIPE_VERSION },
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      // The network error may carry the URL, which carries the payment: it is not passed on.
      throw new PaymentUnavailable('Stripe could not be reached')
    }
  }
}
