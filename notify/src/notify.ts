// The notifications service: what each request does to what it keeps, and the morning send. The
// HTTP side is api.ts; the README says the same for a person.
//
// An email is asked for with the hash of a secret the app keeps; that secret, as a bearer token, then
// adds and removes its addresses. An address is a push endpoint a host pings, with no body, when one
// folder has news; the address keeps only that it has news. Every `tickMinutes`, each confirmed email
// whose zone has reached `sendHour`, that got nothing yet that local day, and that has an address
// with news, gets one email saying only that there is news, and its addresses' news is cleared.

import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { serve } from './api.ts'
import { type ConfirmCode, linkKey, lock, open } from './links.ts'
import { type Mailer, RESEND_URL, addContact, send, signedWebhook, toRemove } from './mail.ts'
import { Store } from './store.ts'
import { fill, textsFor } from './texts.ts'

const DAY_MS = 86_400_000
/** An email not confirmed this long after its newest confirmation message goes; so does that link. */
export const CONFIRM_DAYS = 7
/** Addresses an email may hold. */
export const MAX_ADDRESSES = 50
/** Addresses one `POST /v1/seen` may name. */
export const MAX_SEEN = 1000
/** Minutes between two morning sends. */
export const TICK_MINUTES = 15

export type NotifyOptions = {
  /** Its file and link key go in `notify/` inside this directory. */
  dataDir: string
  /** Where it is reached, an https origin: addresses' endpoints and the links in emails start with it. */
  publicUrl: string
  /** Where the morning email's link goes. */
  appUrl: string
  resendKey: string
  from: string
  /** The local hour, 0 to 23, from which a morning email may go. */
  sendHour: number
  /** Confirmation messages a day, over all emails. */
  maxConfirmsADay: number
  /** The waitlist's segment at Resend: without it, `POST /v1/waitlist` is off. */
  waitlistSegment?: string
  /** Emails added to the waitlist a day. */
  maxWaitlistADay: number
  /** Seconds after `POST /v1/seen` in which a ping to its addresses marks no news. */
  seenQuietSeconds: number
  /** Resend's webhook signing secret: without it, `POST /v1/resend` is off. */
  webhookSecret?: string
  /** Resend's API, unless a test gives its stand-in. */
  resendUrl?: string
  fetch?: typeof fetch
  now?: () => number
  log?: (line: string) => void
}

export type Ask = { email: string; zone: string; lang: string; id: string }

/** An email's own view, as `GET /v1/emails` answers it. */
export type View = { confirmed: boolean; zone: string; lang: string; addresses: number }

const b64u = (bytes: Buffer) => bytes.toString('base64url')
/** The hash an app sends as `id`, and the one a bearer secret is looked up by. */
export const hashOf = (secret: Buffer) => b64u(createHash('sha256').update(secret).digest())

/** A 32-byte value in base64url, no padding: 43 characters. */
export const is32 = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, 'base64url').toString('base64url') === v

/** An email, lowercased so one inbox is one row, or null. Lowercase is how nearly every mail system reads it anyway. */
export function emailOf(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 254) return null
  const e = v.trim().toLowerCase()
  const at = e.lastIndexOf('@')
  if (at < 1 || at > 64 || !/^[^\s@<>()",;:\\[\]]+@[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(e) || e.slice(at + 1).includes('..')) return null
  return e
}

const zones = new Map<string, Intl.DateTimeFormat>()
/** A time zone's formatter, or null for a name that is not an IANA zone. */
function zoneFormat(zone: string): Intl.DateTimeFormat | null {
  let f = zones.get(zone)
  if (f) return f
  if (typeof zone !== 'string' || zone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(zone)) return null
  try {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
  } catch {
    return null
  }
  zones.set(zone, f)
  return f
}
export const isZone = (zone: unknown): zone is string => typeof zone === 'string' && zoneFormat(zone) !== null

/** A language tag in its one spelling, or null. */
export function langOf(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 35) return null
  try {
    return Intl.getCanonicalLocales(v)[0] ?? null
  } catch {
    return null
  }
}

/** The local day, `YYYY-MM-DD`, and hour, 0 to 23, at `ms` in a zone. */
export function localAt(zone: string, ms: number): { day: string; hour: number } {
  const parts = Object.fromEntries(zoneFormat(zone)!.formatToParts(ms).map((p) => [p.type, p.value]))
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 }
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export class Notify {
  readonly store: Store
  readonly o: NotifyOptions
  readonly now: () => number
  readonly log: (line: string) => void
  private readonly key: Buffer
  /** The key an email is hashed under in `asks`, made from the link key, so the file alone cannot tell whether it holds an email. */
  private readonly askKey: Buffer
  private readonly mailer: Mailer
  /** Work answered before it ended (an ask's message), so a test, or a stop, can wait for it. */
  private readonly working = new Set<Promise<unknown>>()
  private ticking: Promise<void> | null = null
  /** The waitlist's adds on one day in UTC, in memory alone: nothing of the waitlist is in the file. */
  private waitlisted = { day: '', count: 0 }
  private timer: NodeJS.Timeout | undefined
  private server: Server | undefined

  constructor(o: NotifyOptions) {
    this.o = o
    const dir = join(o.dataDir, 'notify')
    mkdirSync(dir, { recursive: true })
    this.store = new Store(join(dir, 'notify.sqlite'))
    this.key = linkKey(join(dir, 'link.key'))
    this.askKey = createHmac('sha256', this.key).update('asks').digest()
    this.now = o.now ?? Date.now
    this.log = o.log ?? ((line) => console.log(line))
    this.mailer = { base: o.resendUrl ?? RESEND_URL, apiKey: o.resendKey, from: o.from, fetch: o.fetch ?? fetch }
  }

  // ------------------------------------------------------------------------------------------
  // Asking and confirming

  /**
   * `POST /v1/emails`: the request is answered the same before anything is looked up, and this runs
   * after. A confirmation message goes unless one went to this email within a day, the day's cap is
   * reached, or the id is another email's. A new or unconfirmed email takes the ask's hash, zone and
   * language at once; a confirmed one keeps its own till the new link is pressed.
   */
  ask(a: Ask): void {
    this.later(this.confirmMessage(a))
  }

  /** What `asks` keeps of an email: its HMAC-SHA256 under the ask key. */
  private askHash(email: string): string {
    return b64u(createHmac('sha256', this.askKey).update(email).digest())
  }

  /** One more confirmation message on `day`, in UTC, unless the day's cap is reached. Run in a transaction. */
  private countConfirm(day: string): boolean {
    const s = this.store
    const line = s.get('SELECT day, count FROM confirms')
    const count = line?.day === day ? Number(line.count) : 0
    if (count >= this.o.maxConfirmsADay) return false
    s.run('DELETE FROM confirms')
    s.run('INSERT INTO confirms (day, count) VALUES (?, ?)', day, count + 1)
    return true
  }

  private async confirmMessage(a: Ask): Promise<void> {
    const s = this.store
    const now = this.now()
    const today = utcDay(now)
    const mark = this.askHash(a.email)
    const before = s.tx(() => {
      // `asks` outlives a removed email, so a stop, a bounce or a delete does not open the day again.
      s.run('DELETE FROM asks WHERE asked <= ?', now - DAY_MS)
      if (s.get('SELECT 1 AS one FROM asks WHERE hash = ?', mark)) return null
      const holder = s.get('SELECT email FROM emails WHERE hash = ?', a.id)
      if (holder && holder.email !== a.email) return null
      // Counted before it goes, so asks in flight cannot pass the cap together; given back if refused.
      if (!this.countConfirm(today)) return null
      const row = s.get('SELECT * FROM emails WHERE email = ?', a.email)
      s.run('INSERT INTO asks (hash, asked) VALUES (?, ?)', mark, now)
      if (!row) s.run('INSERT INTO emails (email, zone, lang, hash, asked) VALUES (?, ?, ?, ?, ?)', a.email, a.zone, a.lang, a.id, now)
      else if (row.confirmed === null) {
        // Another secret: the addresses the old one made go, so the new one's press does not send for them.
        if (row.hash !== a.id) s.run('DELETE FROM addresses WHERE email = ?', a.email)
        s.run('UPDATE emails SET zone = ?, lang = ?, hash = ?, asked = ? WHERE email = ?', a.zone, a.lang, a.id, now, a.email)
      } else s.run('UPDATE emails SET asked = ? WHERE email = ?', now, a.email)
      return { row: row ?? null }
    })
    if (!before) return
    const code: ConfirmCode = { k: 'c', e: a.email, h: a.id, z: a.zone, l: a.lang, t: now }
    const t = textsFor(a.lang)
    const link = `${this.o.publicUrl}/v1/confirm?code=${lock(this.key, code)}`
    // The key is the email and the day in UTC: a message asked for again that day, after an answer
    // was lost, goes once. Its body differs (a new link), so Resend refuses it, and the email is put
    // back as the lost one left it, its link working.
    const key = `confirm-${hashOf(Buffer.from(`${a.email}\n${today}`))}`
    const outcome = await send(this.mailer, { to: a.email, subject: t.confirmSubject, text: fill(t.confirmBody, { email: a.email, link }), key })
    if (outcome === 'taken') return
    this.log(`a confirmation message was ${outcome}`)
    s.tx(() => {
      // Either way the app can ask again.
      s.run('DELETE FROM asks WHERE hash = ? AND asked = ?', mark, now)
      // Unanswered, it may have gone: the email stays as asked, so its link works if it did, and it stays counted.
      if (outcome === 'unanswered') return
      // Refused: the count given back, and the email as it was. Addresses an old secret made stay gone.
      s.run('UPDATE confirms SET count = count - 1 WHERE day = ?', today)
      s.run('DELETE FROM confirms WHERE count <= 0')
      const row = before.row
      if (!row) s.run('DELETE FROM emails WHERE email = ? AND asked = ?', a.email, now)
      else s.run('UPDATE emails SET zone = ?, lang = ?, hash = ?, asked = ? WHERE email = ? AND asked = ?', row.zone, row.lang, row.hash, row.asked, a.email, now)
    })
  }

  /** What a confirm link's code holds while it still works: the newest message's, within 7 days, its email held. */
  confirmable(code: unknown): ConfirmCode | null {
    const c = open(this.key, code)
    if (c?.k !== 'c' || this.now() - c.t > CONFIRM_DAYS * DAY_MS) return null
    const row = this.store.get('SELECT asked FROM emails WHERE email = ?', c.e)
    return row && Number(row.asked) === c.t ? c : null
  }

  /** The button on a confirm link's page: the email confirmed with the code's hash, zone and language. Whether it held. */
  confirm(code: unknown): ConfirmCode | null {
    return this.store.tx(() => {
      const c = this.confirmable(code)
      if (!c) return null
      const holder = this.store.get('SELECT email FROM emails WHERE hash = ?', c.h)
      if (holder && holder.email !== c.e) return null
      this.store.run('UPDATE emails SET hash = ?, zone = ?, lang = ?, confirmed = ? WHERE email = ?', c.h, c.z, c.l, this.now(), c.e)
      return c
    })
  }

  // ------------------------------------------------------------------------------------------
  // What a secret can do

  /** The email a bearer secret is the secret of, or null. */
  emailOfSecret(secret: string): string | null {
    if (!is32(secret)) return null
    const row = this.store.get('SELECT email FROM emails WHERE hash = ?', hashOf(Buffer.from(secret, 'base64url')))
    return row ? String(row.email) : null
  }

  view(email: string): View {
    const row = this.store.get('SELECT confirmed, zone, lang FROM emails WHERE email = ?', email)!
    const n = Number(this.store.get('SELECT count(*) AS n FROM addresses WHERE email = ?', email)!.n)
    return { confirmed: row.confirmed !== null, zone: String(row.zone), lang: String(row.lang), addresses: n }
  }

  change(email: string, zone: string | undefined, lang: string | undefined): void {
    if (zone !== undefined) this.store.run('UPDATE emails SET zone = ? WHERE email = ?', zone, email)
    if (lang !== undefined) this.store.run('UPDATE emails SET lang = ? WHERE email = ?', lang, email)
  }

  /** A new address for an email, or null when it holds MAX_ADDRESSES. */
  addAddress(email: string): { address: string; endpoint: string } | null {
    return this.store.tx(() => {
      const n = Number(this.store.get('SELECT count(*) AS n FROM addresses WHERE email = ?', email)!.n)
      if (n >= MAX_ADDRESSES) return null
      const address = b64u(randomBytes(32))
      this.store.run('INSERT INTO addresses (address, email, news) VALUES (?, ?, 0)', address, email)
      return { address, endpoint: `${this.o.publicUrl}/p/${address}` }
    })
  }

  /** Whether the email held that address, now removed. */
  removeAddress(email: string, address: string): boolean {
    return this.store.run('DELETE FROM addresses WHERE address = ? AND email = ?', address, email) > 0
  }

  remove(email: string): void {
    this.store.remove(email)
  }

  // ------------------------------------------------------------------------------------------
  // Pings, seen, stop, bounces

  /**
   * A host's ping: whether the address is held. It marks news, unless the app said the address was
   * seen within the quiet time: a host holds a ping up to 10 seconds, and pings a folder for what its
   * own person did too, so the ping for a person's own start can land after they read it.
   */
  ping(address: string): boolean {
    const quiet = this.now() - this.o.seenQuietSeconds * 1000
    return is32(address) && this.store.run('UPDATE addresses SET news = CASE WHEN seen IS NULL OR seen <= ? THEN 1 ELSE news END WHERE address = ?', quiet, address) > 0
  }

  /** `POST /v1/seen`: the addresses' news cleared, and their quiet time started again. */
  seen(addresses: string[]): void {
    const now = this.now()
    this.store.tx(() => {
      for (const a of addresses) this.store.run('UPDATE addresses SET news = 0, seen = ? WHERE address = ?', now, a)
    })
  }

  /** The email a stop link names, or null for a code this service did not make. */
  stoppable(code: unknown): string | null {
    const c = open(this.key, code)
    return c?.k === 's' ? c.e : null
  }

  /** The language an email's pages are in: its own, or English once it is gone. */
  langOf(email: string): string {
    const row = this.store.get('SELECT lang FROM emails WHERE email = ?', email)
    return row ? String(row.lang) : 'en'
  }

  /** A stop link pressed: its email and addresses gone. The email it named, or null. */
  stop(code: unknown): string | null {
    const email = this.stoppable(code)
    if (email) this.store.remove(email)
    return email
  }

  /** A webhook from Resend: whether it was signed; each hard bounce's and complaint's recipient removed. */
  webhook(headers: { id?: string; timestamp?: string; signature?: string }, body: Buffer): boolean {
    if (!this.o.webhookSecret || !signedWebhook(this.o.webhookSecret, headers, body, this.now())) return false
    let event: unknown
    try {
      event = JSON.parse(body.toString('utf8'))
    } catch {
      return true
    }
    for (const to of toRemove(event)) {
      const email = emailOf(/<([^>]+)>\s*$/.exec(to)?.[1] ?? to)
      if (email) this.store.remove(email)
    }
    return true
  }

  // ------------------------------------------------------------------------------------------
  // The waitlist

  /**
   * `POST /v1/waitlist`: the request is answered the same before this runs. The email goes to the
   * waitlist's segment at Resend, alone, unless the day's cap is reached; nothing of it is kept here.
   */
  waitlist(email: string): void {
    this.later(this.addToWaitlist(email))
  }

  private async addToWaitlist(email: string): Promise<void> {
    const today = utcDay(this.now())
    if (this.waitlisted.day !== today) this.waitlisted = { day: today, count: 0 }
    if (this.waitlisted.count >= this.o.maxWaitlistADay) return
    // Counted before it goes, as a confirmation message is, and given back if refused.
    this.waitlisted.count++
    const outcome = await addContact(this.mailer, email, this.o.waitlistSegment!)
    if (outcome === 'taken') return
    this.log(`a waitlist address was ${outcome}`)
    if (outcome === 'refused' && this.waitlisted.day === today) this.waitlisted.count--
  }

  // ------------------------------------------------------------------------------------------
  // The morning

  /** One round, the one running if one is: unconfirmed emails past 7 days, asks past a day, an old day's count and seen times past their quiet time go, then each email due gets its one email. */
  tick(): Promise<void> {
    this.ticking ??= this.round().finally(() => {
      this.ticking = null
    })
    return this.ticking
  }

  private async round(): Promise<void> {
    const s = this.store
    const start = this.now()
    s.tx(() => {
      const old = start - CONFIRM_DAYS * DAY_MS
      s.run('DELETE FROM addresses WHERE email IN (SELECT email FROM emails WHERE confirmed IS NULL AND asked < ?)', old)
      s.run('DELETE FROM emails WHERE confirmed IS NULL AND asked < ?', old)
      s.run('DELETE FROM asks WHERE asked <= ?', start - DAY_MS)
      s.run('DELETE FROM confirms WHERE day <> ?', utcDay(start))
      // When an address was last seen is kept for its quiet time, not after.
      s.run('UPDATE addresses SET seen = NULL WHERE seen <= ?', start - this.o.seenQuietSeconds * 1000)
    })
    const due = `SELECT email, zone, lang, sent FROM emails e WHERE confirmed IS NOT NULL
      AND EXISTS (SELECT 1 FROM addresses a WHERE a.email = e.email AND a.news = 1)`
    for (const { email: e } of s.all(due)) {
      const email = String(e)
      // Read again just before its send: one removed, seen or sent while an earlier send went is passed by.
      const row = s.get(`${due} AND e.email = ?`, email)
      if (!row) continue
      // Its local day and hour now, not at the round's start: a round that runs past midnight there
      // would otherwise mark the new day's email as the old day's, and send a second one that morning.
      const { day, hour } = localAt(String(row.zone), this.now())
      if (hour < this.o.sendHour || row.sent === day) continue
      const t = textsFor(String(row.lang))
      const stop = `${this.o.publicUrl}/v1/stop?code=${lock(this.key, { k: 's', e: email })}`
      // The key is the email and its local day: a morning email sent again that day after an answer
      // was lost goes once.
      const outcome = await send(this.mailer, {
        to: email,
        subject: t.newsSubject,
        text: fill(t.newsBody, { app: this.o.appUrl, stop }),
        headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        key: `news-${hashOf(Buffer.from(`${email}\n${day}`))}`,
      })
      if (outcome !== 'taken') {
        this.log(`a morning email was ${outcome}; the next round tries again`)
        continue
      }
      s.tx(() => {
        s.run('UPDATE emails SET sent = ? WHERE email = ?', day, email)
        s.run('UPDATE addresses SET news = 0 WHERE email = ?', email)
      })
    }
  }

  /** A round now, then one every TICK_MINUTES, until it closes. */
  run(): void {
    const round = () =>
      void this.tick().catch((err: unknown) => this.log(`a round failed: ${(err as Error).name}`))
    round()
    this.timer = setInterval(round, TICK_MINUTES * 60_000)
  }

  // ------------------------------------------------------------------------------------------

  private later(work: Promise<unknown>): void {
    const p = work.catch((err: unknown) => this.log(`a request's work failed: ${(err as Error).name}`)).finally(() => this.working.delete(p))
    this.working.add(p)
  }

  /** Every request's work answered before it ended, ended. */
  async idle(): Promise<void> {
    while (this.working.size) await Promise.allSettled([...this.working])
  }

  /** Listen on loopback, or everywhere when `everywhere`; its loopback URL. */
  async listen(port = 0, everywhere = false): Promise<string> {
    const server = (this.server = serve(this))
    await new Promise<void>((resolve) => (everywhere ? server.listen(port, resolve) : server.listen(port, '127.0.0.1', resolve)))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  async close(): Promise<void> {
    clearInterval(this.timer)
    if (this.server) {
      const server = this.server
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    await this.idle()
    await this.ticking
    this.store.close()
  }
}
