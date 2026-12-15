// A service on loopback, with a stand-in Resend on loopback and a clock the tests set.

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Notify, type NotifyOptions, hashOf } from '../src/notify.ts'

export type Sent = { to: string; subject: string; text: string; headers: Record<string, string>; key: string; at: number }

/**
 * Resend, as far as this service uses it.
 *
 * `POST /emails` keeps each message once a key, as Resend's idempotency keys do: the same key with
 * the same body answers as before and sends nothing; with another body, 409
 * `invalid_idempotent_request`. Each message is stamped with `clock` when it is taken.
 * `POST /contacts` keeps each contact's whole body, by its email; an email already a contact is
 * refused, 409.
 *
 * `refuse` makes it answer 500 to everything. `lose` drops the connection on the next message, its
 * answer lost: `'after'` once it has taken it, `'before'` without taking it. `before`, when set, runs
 * before each message is taken.
 */
export class FakeResend {
  readonly sent: Sent[] = []
  readonly contacts = new Map<string, Record<string, unknown>>()
  refuse = false
  lose: 'after' | 'before' | false = false
  before: ((to: string) => Promise<void>) | undefined
  clock: () => number = Date.now
  url = ''
  private server: Server | undefined
  /** Each idempotency key, with the body it came with. */
  private readonly keys = new Map<string, string>()

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const parts: Buffer[] = []
      req.on('data', (c: Buffer) => parts.push(c))
      req.on('end', async () => {
        if (req.method !== 'POST' || req.headers.authorization !== 'Bearer re_test') return void res.writeHead(401).end()
        if (this.refuse) return void res.writeHead(500).end()
        const text = Buffer.concat(parts).toString('utf8')
        const answer = (status: number, body: object) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
        if (req.url === '/contacts') {
          const b = JSON.parse(text) as { email: string }
          if (this.contacts.has(b.email)) return answer(409, { name: 'validation_error' })
          this.contacts.set(b.email, b)
          return answer(201, { object: 'contact', id: randomBytes(8).toString('hex') })
        }
        if (req.url !== '/emails') return answer(404, { name: 'not_found' })
        const key = String(req.headers['idempotency-key'])
        const before = this.keys.get(key)
        if (before !== undefined && before !== text) return answer(409, { name: 'invalid_idempotent_request' })
        const b = JSON.parse(text) as { to: string[]; subject: string; text: string; headers?: Record<string, string> }
        const lose = this.lose
        this.lose = false
        if (lose === 'before') return void req.socket.destroy()
        const at = this.clock()
        await this.before?.(b.to[0]!)
        if (before === undefined) {
          this.keys.set(key, text)
          this.sent.push({ to: b.to[0]!, subject: b.subject, text: b.text, headers: b.headers ?? {}, key, at })
        }
        if (lose === 'after') return void req.socket.destroy()
        answer(200, { id: key })
      })
    })
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  to(email: string): Sent[] {
    return this.sent.filter((s) => s.to === email)
  }

  close(): Promise<void> {
    this.server!.closeAllConnections()
    return new Promise((resolve) => this.server!.close(() => resolve()))
  }
}

/** 2026-12-14 at 04:00 in Monterrey (UTC-6), before the morning. */
export const NIGHT = Date.UTC(2026, 11, 14, 10, 0)
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const ZONE = 'America/Monterrey'

export class World {
  clock = NIGHT
  readonly resend = new FakeResend()
  notify!: Notify
  base = ''
  dir = ''

  static async start(o: Partial<NotifyOptions> = {}): Promise<World> {
    const w = new World()
    w.resend.clock = () => w.clock
    await w.resend.start()
    w.dir = mkdtempSync(join(tmpdir(), 'forest-notify-'))
    w.open(o)
    w.base = await w.notify.listen()
    return w
  }

  open(o: Partial<NotifyOptions> = {}): void {
    this.notify = new Notify({
      dataDir: this.dir,
      publicUrl: 'https://notify.example',
      appUrl: 'https://app.example',
      resendKey: 're_test',
      from: 'Forest <notifications@forest.foundation>',
      sendHour: 8,
      maxConfirmsADay: 1000,
      maxWaitlistADay: 1000,
      seenQuietSeconds: 20,
      resendUrl: this.resend.url,
      now: () => this.clock,
      log: () => {},
      ...o,
    })
  }

  async close(): Promise<void> {
    await this.notify.close()
    await this.resend.close()
    rmSync(this.dir, { recursive: true, force: true })
  }

  /** A request to the service, a JSON body when given an object. */
  async req(method: string, path: string, body?: unknown, secret?: string, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(`${this.base}${path}`, {
      method,
      headers: { ...(body !== undefined && typeof body !== 'string' && { 'content-type': 'application/json' }), ...(secret && { authorization: `Bearer ${secret}` }), ...headers },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    })
  }

  /** An app's ask: a new secret, its hash sent as `id`. The secret, and the answer. */
  async ask(email: string, zone = ZONE, lang = 'en'): Promise<{ secret: string; res: Response }> {
    const secret = randomBytes(32)
    const res = await this.req('POST', '/v1/emails', { email, zone, lang, id: hashOf(secret) })
    await this.notify.idle()
    return { secret: secret.toString('base64url'), res }
  }

  /** The link in the newest confirmation message to an email, as a path. */
  confirmLink(email: string): string {
    const m = this.resend.to(email).filter((s) => s.subject.startsWith('Confirm')).at(-1)
    if (!m) throw new Error(`no confirmation message to ${email}`)
    const url = new URL(/https:\/\/notify\.example\/v1\/confirm\?code=[A-Za-z0-9_-]+/.exec(m.text)![0])
    return url.pathname + url.search
  }

  /** The button on a confirm link's page, pressed. */
  press(path: string): Promise<Response> {
    const code = new URL(path, 'https://notify.example').searchParams.get('code')!
    return fetch(`${this.base}${new URL(path, 'https://notify.example').pathname}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `code=${code}` })
  }

  /** An email asked for and confirmed, with one address. */
  async subscribed(email: string, zone = ZONE): Promise<{ secret: string; address: string; endpoint: string }> {
    const { secret } = await this.ask(email, zone)
    const done = await this.press(this.confirmLink(email))
    if (done.status !== 200) throw new Error('not confirmed')
    const made = (await (await this.req('POST', '/v1/addresses', undefined, secret)).json()) as { address: string; endpoint: string }
    return { secret, ...made }
  }

  /** A host's ping, as the host sends it: a POST with no body. */
  async ping(address: string): Promise<number> {
    const res = await fetch(`${this.base}/p/${address}`, { method: 'POST', headers: { ttl: '86400', urgency: 'high', topic: 'forest', authorization: 'vapid t=x, k=y' }, redirect: 'error' })
    await res.body?.cancel()
    return res.status
  }

  /** The morning emails (not confirmation messages) to an email. */
  news(email: string): Sent[] {
    return this.resend.to(email).filter((s) => !s.subject.startsWith('Confirm'))
  }
}
