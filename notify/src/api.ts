// What the service answers. The app's routes are JSON, open to any origin (CORS `*`, a bearer secret
// and no cookie); a link's routes are pages; a host's ping is a bare POST. Nothing of a request is
// logged: only a failure of its own, by its kind. The README's Its API gives each route (test/
// readme.test.ts holds ROUTES and CODES to it).

import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import { MAX_SEEN, type Notify, emailOf, is32, isZone, langOf } from './notify.ts'
import { fill, textsFor } from './texts.ts'

export const ROUTES = [
  'GET /',
  'POST /v1/emails',
  'GET /v1/emails',
  'PUT /v1/emails',
  'DELETE /v1/emails',
  'POST /v1/addresses',
  'DELETE /v1/addresses/<address>',
  'POST /v1/seen',
  'POST /p/<address>',
  'GET /v1/confirm?code=<code>',
  'POST /v1/confirm',
  'GET /v1/stop?code=<code>',
  'POST /v1/stop',
  'POST /v1/resend',
  'POST /v1/waitlist',
] as const

/** The JSON routes' codes, answered as `{ error }`. */
export const CODES = ['bad_request', 'unknown_secret', 'too_many', 'not_found', 'method', 'too_large', 'not_signed', 'failed'] as const
type Code = (typeof CODES)[number]

/** The most a request's body may hold. */
const MAX_BODY = 64 * 1024

const ABOUT = 'A Forest notifications service: a push service a host pings, which emails a person who asked for it at most once a morning that there is news in Forest, and nothing more. Its code: https://github.com/foundationforest/services/tree/main/notify'

const JSON_HEADERS = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

class TooLarge extends Error {}

export function serve(n: Notify): Server {
  return createServer((req, res) => {
    answer(n, req, res).catch((err: unknown) => {
      n.log(`500: ${(err as Error).name}`)
      if (!res.headersSent) json(res, 500, { error: 'failed' })
      else res.destroy()
    })
  })
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_HEADERS).end(JSON.stringify(body))
}
const fail = (res: ServerResponse, status: number, error: Code) => json(res, status, { error })

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY) throw new TooLarge()
    parts.push(chunk as Buffer)
  }
  return Buffer.concat(parts)
}

/** A JSON object of exactly some of `allowed`'s fields, with every one of `required`, or null. */
function objectOf(body: Buffer, required: string[], allowed: string[]): Record<string, unknown> | null {
  let v: unknown
  try {
    v = JSON.parse(body.toString('utf8'))
  } catch {
    return null
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (!Object.keys(o).every((k) => allowed.includes(k)) || !required.every((k) => k in o)) return null
  return o
}

const bearer = (req: IncomingMessage) => /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''

async function answer(n: Notify, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = URL.parse(req.url ?? '/', 'http://notify.invalid')
  const path = url?.pathname ?? ''
  const method = req.method ?? ''
  let body: Buffer
  try {
    body = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? Buffer.alloc(0) : await bodyOf(req)
  } catch (err) {
    if (err instanceof TooLarge) return fail(res, 413, 'too_large')
    throw err
  }

  // A host's ping: no body, nothing checked of who sent it.
  const ping = /^\/p\/([^/]+)$/.exec(path)
  if (ping) {
    if (method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end()
    if (body.length) return void res.writeHead(400).end()
    return void res.writeHead(n.ping(ping[1]!) ? 201 : 410).end()
  }

  if (path === '/v1/confirm' || path === '/v1/stop') return link(n, req, res, path, method, url!.searchParams, body)

  if (method === 'OPTIONS') {
    return void res
      .writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' })
      .end()
  }

  if (path === '/') return method === 'GET' ? json(res, 200, { about: ABOUT, url: n.o.publicUrl }) : fail(res, 405, 'method')

  if (path === '/v1/emails' && method === 'POST') {
    const o = objectOf(body, ['email', 'zone', 'lang', 'id'], ['email', 'zone', 'lang', 'id'])
    const email = o && emailOf(o.email)
    const lang = o && langOf(o.lang)
    if (!o || !email || !lang || !isZone(o.zone) || !is32(o.id)) return fail(res, 400, 'bad_request')
    n.ask({ email, zone: o.zone, lang, id: o.id })
    return json(res, 202, { ok: true })
  }

  if (path === '/v1/seen') {
    if (method !== 'POST') return fail(res, 405, 'method')
    const o = objectOf(body, ['addresses'], ['addresses'])
    const list = o?.addresses
    if (!Array.isArray(list) || list.length > MAX_SEEN || !list.every(is32)) return fail(res, 400, 'bad_request')
    n.seen(list)
    return json(res, 200, { ok: true })
  }

  if (path === '/v1/resend') {
    if (!n.o.webhookSecret) return fail(res, 404, 'not_found')
    if (method !== 'POST') return fail(res, 405, 'method')
    const h = (name: string) => (typeof req.headers[name] === 'string' ? (req.headers[name] as string) : undefined)
    const signed = n.webhook({ id: h('svix-id'), timestamp: h('svix-timestamp'), signature: h('svix-signature') }, body)
    return signed ? json(res, 200, { ok: true }) : fail(res, 401, 'not_signed')
  }

  // The waitlist for free face checks: the email is kept till its one email, and the answer is the
  // same whether it was new, known, or past the day's cap. It is always on, with no setting: the app
  // offers it only while free face checks are out. Its one limit is the day's cap, not a count by
  // network address, since this service keeps none.
  if (path === '/v1/waitlist') {
    if (method !== 'POST') return fail(res, 405, 'method')
    const o = objectOf(body, ['email'], ['email'])
    const email = o && emailOf(o.email)
    if (!email) return fail(res, 400, 'bad_request')
    n.waitlist(email)
    return json(res, 202, { ok: true })
  }

  const address = /^\/v1\/addresses\/([^/]+)$/.exec(path)
  if (path === '/v1/emails' || path === '/v1/addresses' || address) {
    const allowed = path === '/v1/emails' ? ['GET', 'PUT', 'DELETE'] : path === '/v1/addresses' ? ['POST'] : ['DELETE']
    if (!allowed.includes(method)) return fail(res, 405, 'method')
    const email = n.emailOfSecret(bearer(req))
    if (!email) return fail(res, 401, 'unknown_secret')
    if (path === '/v1/emails') {
      if (method === 'DELETE') {
        n.remove(email)
        return json(res, 200, { ok: true })
      }
      if (method === 'PUT') {
        const o = objectOf(body, [], ['zone', 'lang'])
        const lang = o?.lang === undefined ? undefined : langOf(o.lang)
        if (!o || lang === null || (o.zone !== undefined && !isZone(o.zone))) return fail(res, 400, 'bad_request')
        n.change(email, o.zone as string | undefined, lang)
      }
      return json(res, 200, n.view(email))
    }
    if (path === '/v1/addresses') {
      const made = n.addAddress(email)
      return made ? json(res, 201, made) : fail(res, 400, 'too_many')
    }
    return n.removeAddress(email, address![1]!) ? json(res, 200, { ok: true }) : fail(res, 404, 'not_found')
  }

  return fail(res, 404, 'not_found')
}

// ------------------------------------------------------------------------------------------------
// The links' pages. Opening a link (GET) only shows a page with one button; the button's POST acts,
// so a mail scanner that opens links does nothing. A stop link's POST with its code in the URL acts
// at once, as RFC 8058's one-click unsubscribe asks of `List-Unsubscribe-Post`.

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function page(res: ServerResponse, status: number, lang: string, title: string, text: string, form?: { action: string; code: string; button: string }): void {
  const button = form ? `<form method="post" action="${form.action}"><input type="hidden" name="code" value="${escape(form.code)}"><button type="submit">${escape(form.button)}</button></form>` : ''
  const html = `<!doctype html><html lang="${escape(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1.25rem;color:#1d2b1f}h1{font-size:1.5rem}button{font:inherit;padding:.7rem 1.4rem;border:0;border-radius:.5rem;background:#2f6b3a;color:#fff;cursor:pointer}</style></head><body><h1>${escape(title)}</h1><p>${escape(text)}</p>${button}</body></html>`
  res.writeHead(status, PAGE_HEADERS).end(html)
}

function link(n: Notify, req: IncomingMessage, res: ServerResponse, path: string, method: string, query: URLSearchParams, body: Buffer): void {
  if (method !== 'GET' && method !== 'POST') return void res.writeHead(405, { allow: 'GET, POST' }).end()
  // A form's POST carries the code in its body; a one-click POST, in the link's URL.
  const form = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded') ? new URLSearchParams(body.toString('utf8')) : null
  const code = (method === 'POST' && form?.get('code')) || query.get('code')
  const dead = (lang = 'en') => {
    const t = textsFor(lang)
    page(res, 404, lang, t.deadTitle, t.deadText)
  }

  if (path === '/v1/confirm') {
    if (method === 'GET') {
      const c = n.confirmable(code)
      if (!c) return dead()
      const t = textsFor(c.l)
      return page(res, 200, c.l, t.confirmTitle, fill(t.confirmAsk, { email: c.e }), { action: '/v1/confirm', code: code!, button: t.confirmButton })
    }
    const c = n.confirm(code)
    if (!c) return dead()
    const t = textsFor(c.l)
    return page(res, 200, c.l, t.confirmedTitle, fill(t.confirmedText, { email: c.e }))
  }

  if (method === 'GET') {
    const email = n.stoppable(code)
    if (!email) return dead()
    const lang = n.langOf(email)
    const t = textsFor(lang)
    return page(res, 200, lang, t.stopTitle, fill(t.stopAsk, { email }), { action: '/v1/stop', code: code!, button: t.stopButton })
  }
  const lang = n.langOf(n.stoppable(code) ?? '')
  const email = n.stop(code)
  if (!email) return dead()
  const t = textsFor(lang)
  return page(res, 200, lang, t.stoppedTitle, fill(t.stoppedText, { email }))
}
