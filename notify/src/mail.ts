// Resend: sending a message, adding a contact to a segment, and checking what its webhook reports.
//
// A message is `POST <base>/emails`, plain text, with an `Idempotency-Key` the caller makes from the
// email and its day, so a message sent again that day, after an answer was lost, goes once: Resend
// keeps a key for a day, answers the same body as it did, and refuses another body (409). A contact
// is `POST <base>/contacts`. Resend's webhook is signed as Svix signs (Resend's docs point there):
// HMAC-SHA256, under the secret's bytes after `whsec_`, over `<svix-id>.<svix-timestamp>.<raw body>`,
// in base64, one or more `v1,<signature>` in `svix-signature`, the time within five minutes.

import { createHmac, timingSafeEqual } from 'node:crypto'

export const RESEND_URL = 'https://api.resend.com'

/** A request that has not answered by then is let go: unanswered. */
const SEND_TIMEOUT_MS = 15_000

/** How far a webhook's time may be from this service's clock. */
const WEBHOOK_WINDOW_S = 300

export type Message = { to: string; subject: string; text: string; headers?: Record<string, string>; key: string }

export type Mailer = {
  base: string
  apiKey: string
  from: string
  fetch: typeof fetch
}

/**
 * What came of a request: Resend took it (2xx), refused it (any other answer), or did not answer
 * (no answer, or none in time), so it may have been taken.
 */
export type Outcome = 'taken' | 'refused' | 'unanswered'

async function post(m: Mailer, path: string, body: object, headers: Record<string, string> = {}): Promise<Outcome> {
  let res: Response
  try {
    res = await m.fetch(`${m.base}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${m.apiKey}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
  } catch {
    return 'unanswered'
  }
  await res.body?.cancel().catch(() => {})
  return res.ok ? 'taken' : 'refused'
}

/** Send one message. */
export function send(m: Mailer, message: Message): Promise<Outcome> {
  const body = { from: m.from, to: [message.to], subject: message.subject, text: message.text, ...(message.headers && { headers: message.headers }) }
  return post(m, '/emails', body, { 'idempotency-key': message.key })
}

/** Add an email to a segment, as a new contact with the address alone: no name, nothing else. */
export function addContact(m: Mailer, email: string, segment: string): Promise<Outcome> {
  return post(m, '/contacts', { email, segments: [{ id: segment }] })
}

/** Whether a webhook's body was signed with this secret, within five minutes of `nowMs`. */
export function signedWebhook(secret: string, headers: { id?: string; timestamp?: string; signature?: string }, body: Buffer, nowMs: number): boolean {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !/^[0-9]{1,12}$/.test(timestamp)) return false
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > WEBHOOK_WINDOW_S) return false
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest()
  return signature.split(' ').some((part) => {
    const [version, value] = part.split(',')
    if (version !== 'v1' || !value) return false
    const given = Buffer.from(value, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}

/** The emails a webhook event says to remove: every recipient of a hard bounce or a complaint. */
export function toRemove(event: unknown): string[] {
  const e = event as { type?: unknown; data?: { to?: unknown; bounce?: { type?: unknown } } } | null
  if (!e || typeof e !== 'object' || !e.data || typeof e.data !== 'object') return []
  const hard = (e.type === 'email.bounced' && e.data.bounce?.type === 'Permanent') || e.type === 'email.complained'
  const to = Array.isArray(e.data.to) ? e.data.to : []
  return hard ? to.filter((t): t is string => typeof t === 'string') : []
}
