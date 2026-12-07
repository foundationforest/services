// A Stripe stand-in on loopback, for the card packs: the Prices it knows, the Checkout Sessions the
// host makes, each paid or expired by the test, and Stripe failing on demand. It checks the key and
// the API version on every request, and the fields a session is made with.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { STRIPE_VERSION } from '../src/stripe.ts'

export const STRIPE_KEY = 'sk_test_forest'

type Session = { id: string; url: string; status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid'; metadata: Record<string, string>; price: string; success_url: string }

export async function stripeStub(prices: Record<string, { unit_amount: number; currency: string }>) {
  const sessions = new Map<string, Session>()
  let failing = false
  let made = 0
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (req.headers.authorization !== `Bearer ${STRIPE_KEY}` || req.headers['stripe-version'] !== STRIPE_VERSION) return send(401, { error: { type: 'invalid_request_error', code: 'api_key_invalid' } })
    if (failing) return send(500, { error: { type: 'api_error', message: 'a message that names cs_test_secret' } })
    const url = new URL(req.url!, 'http://stripe.invalid')
    const price = /^\/v1\/prices\/([^/]+)$/.exec(url.pathname)?.[1]
    if (price && req.method === 'GET') return prices[price] ? send(200, { id: price, ...prices[price] }) : send(404, { error: { type: 'invalid_request_error', code: 'resource_missing' } })
    if (url.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
      const form = new URLSearchParams(Buffer.concat(chunks).toString())
      const metadata: Record<string, string> = {}
      for (const [k, v] of form) if (k.startsWith('metadata[')) metadata[k.slice(9, -1)] = v
      if (form.get('mode') !== 'payment' || !prices[form.get('line_items[0][price]') ?? ''] || form.get('line_items[0][quantity]') !== '1' || !form.get('success_url')) return send(400, { error: { type: 'invalid_request_error' } })
      const id = `cs_test_${++made}${Math.random().toString(36).slice(2, 10)}`
      const session: Session = { id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', metadata, price: form.get('line_items[0][price]')!, success_url: form.get('success_url')! }
      sessions.set(id, session)
      return send(200, session)
    }
    const id = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname)?.[1]
    if (id && req.method === 'GET') {
      const session = sessions.get(id)
      // What Stripe answers beside: the payer, which the host drops.
      return session ? send(200, { ...session, customer_details: { email: 'payer@example.com', name: 'A Payer' } }) : send(404, { error: { type: 'invalid_request_error', code: 'resource_missing' } })
    }
    send(404, { error: { type: 'invalid_request_error' } })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sessions,
    /** The person paid on Stripe's page. */
    pay: (id: string) => Object.assign(sessions.get(id)!, { status: 'complete', payment_status: 'paid' }),
    /** The page expired, unpaid. */
    expire: (id: string) => Object.assign(sessions.get(id)!, { status: 'expired' }),
    /** A session made with the same key for something else: the verifier's ID check, say. */
    other: (id: string) => sessions.set(id, { id, url: '', status: 'complete', payment_status: 'paid', metadata: { check: 'id' }, price: '', success_url: '' }),
    fail: (on: boolean) => void (failing = on),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
