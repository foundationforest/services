// A service on loopback, with a stand-in Resend on loopback and a clock the tests set.

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Notify, type NotifyOptions, hashOf } from '../src/notify.ts'

export type Sent = { to: string; subject: string; text: string; headers: Record<string, string>; key: string }

/** Resend, as far as this service uses it: `POST /emails`, every message kept; `refuse` makes it answer 500, and `before`, when set, runs before each answer. */
export class FakeResend {
  readonly sent: Sent[] = []
  refuse = false
  before: ((to: string) => Promise<void>) | undefined
  url = ''
  private server: Server | undefined
  private readonly keys = new Set<string>()

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const parts: Buffer[] = []
      req.on('data', (c: Buffer) => parts.push(c))
      req.on('end', async () => {
        if (req.method !== 'POST' || req.url !== '/emails' || req.headers.authorization !== 'Bearer re_test') return void res.writeHead(401).end()
        if (this.refuse) return void res.writeHead(500).end()
        const key = String(req.headers['idempotency-key'])
        const b = JSON.parse(Buffer.concat(parts).toString('utf8')) as { to: string[]; subject: string; text: string; headers?: Record<string, string> }
        await this.before?.(b.to[0]!)
        if (!this.keys.has(key)) {
          this.keys.add(key)
          this.sent.push({ to: b.to[0]!, subject: b.subject, text: b.text, headers: b.headers ?? {}, key })
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: key }))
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
