// The host's push pings, its own and not the standard's: an app registers a Web Push subscription
// (RFC 8030) for a folder, and the host pings it when a knock for that folder is taken or a flag on
// one of its knocks is raised. A ping says nothing: the app reads what is new itself, with the
// standard's list request. A host made with `pushes` (host.ts) answers this route; main.ts always
// makes it so.
//
//   GET  /push   { key }: the host's VAPID public key (RFC 8292), which an app subscribes with
//   POST /push   { folder, key, time, subscription, signature }   registers a subscription;
//                the same with no `subscription` removes it
//
// A request is signed by a key the folder's profile entry here lists with
// `read-conversations` and no end, the entry naming this host, over the host, the folder, the time
// and the endpoint (../client/client.ts, pushMessage), within ten minutes of the host's clock. One
// subscription a folder and key: registering again replaces it. Of a subscription the host keeps
// only its endpoint, which must be at a push service it knows (PUSH_HOSTS), so no app points it at
// an address of its choosing; with no payload, it needs none of the subscription's keys.
//
// A ping is a POST with no body, signed with the host's VAPID key, to each of the folder's
// endpoints, after the transaction that took the knock or raised the flag commits: at most one a
// folder every `pushSeconds` (choices.ts), and one more at their end if more news came within them,
// kept in memory only. A push service answering gone (404, 410) drops that subscription; any other
// answer is ignored, and nothing is logged, since an endpoint names a device. A subscription also
// goes, inside the transaction that takes the folder's next profile entry, when that entry no longer
// lists its key with `read-conversations` and no end, no longer names this host, or is a delete.
// Nothing keeps when a ping was sent.

import { type KeyObject, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { join } from 'node:path'
import { check } from '@foundationforest/keys'
import { type Entry, hostsOf, isDelete, keysOf } from '@foundationforest/hosts'
import { REQUEST_WINDOW_MS } from '@foundationforest/conversations'
import { base64urlnopad as b64u } from '@scure/base'
import { pushMessage } from '../client/client.ts'
import type { Choices } from './choices.ts'
import { bytesOf, fields, is32 } from './money.ts'
import { keyFile } from './pieces.ts'
import type { Store } from './store.ts'

/** The push route's own codes, answered as `{error, detail?}`: README.md's Its API says each, and test/readme.test.ts holds the two together. */
export const PUSH_CODES = ['bad_request', 'not_signed', 'push_service', 'too_many'] as const
export type PushCode = (typeof PUSH_CODES)[number]

/** The push services' hosts a host pings by default: Chrome's (FCM), Firefox's, Safari's, and Edge's on Windows (WNS). A leading dot is any name under it. */
export const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '.notify.windows.com']

/** The longest endpoint a host keeps. */
const MAX_ENDPOINT = 2048
/** How long a push service keeps a ping it cannot deliver yet: a day. */
const TTL_SECONDS = 86_400
/** How long a ping's token is good for: half the day RFC 8292 allows at most. */
const TOKEN_SECONDS = 12 * 3600
/** A push service that has not answered by then is let go. */
const PING_TIMEOUT_MS = 10_000

export type PushOptions = {
  /** The push services' hosts it pings: PUSH_HOSTS unless given. */
  hosts?: string[]
  /** How it reaches them: the global fetch unless given. */
  fetch?: typeof fetch
}

export type PushAnswer = { status: number; body: object }

const refuse = (error: PushCode, status: number, detail: string): PushAnswer => ({ status, body: { error, detail } })
const OK: PushAnswer = { status: 200, body: { ok: true } }
const utf8 = (text: string) => new TextEncoder().encode(text)
const jsonPart = (value: object) => b64u.encode(utf8(JSON.stringify(value)))

/** What a Pushes is made with: the host's store, origin, choices, clock and directory, and its options. */
export type PushesWith = { store: Store; origin: () => string; choices: Choices; options: PushOptions; now: () => number; dataDir: string }

export class Pushes {
  /** The host's VAPID public key, an uncompressed P-256 point in base64url, once open. */
  key = ''
  private signing?: KeyObject
  private readonly store: Store
  private readonly origin: () => string
  private readonly choices: Choices
  private readonly now: () => number
  private readonly dataDir: string
  private readonly hosts: string[]
  private readonly fetch: typeof fetch
  /** The folders pinged within the last `pushSeconds`, and whether news came since. */
  private readonly quiet = new Map<string, { timer: NodeJS.Timeout; again: boolean }>()
  private readonly sending = new Set<Promise<void>>()
  private closed = false

  constructor(w: PushesWith) {
    this.store = w.store
    this.origin = w.origin
    this.choices = w.choices
    this.now = w.now
    this.dataDir = w.dataDir
    this.hosts = w.options.hosts ?? PUSH_HOSTS
    this.fetch = w.options.fetch ?? fetch
  }

  /** Read the VAPID key, P-256 in PKCS #8 (DER) at DATA_DIR/push/key.der, made there at the first start. */
  open(): void {
    const pkcs8 = keyFile(join(this.dataDir, 'push', 'key.der'), () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey)
    this.signing = createPrivateKey({ key: Buffer.from(pkcs8), format: 'der', type: 'pkcs8' })
    if (this.signing.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('a push key is P-256')
    const { x, y } = createPublicKey(this.signing).export({ format: 'jwk' })
    this.key = b64u.encode(new Uint8Array([4, ...b64u.decode(x!), ...b64u.decode(y!)]))
  }

  /** Stop pinging: no ping waits for its window any more, and every ping on its way is let finish. */
  async close(): Promise<void> {
    this.closed = true
    for (const { timer } of this.quiet.values()) clearTimeout(timer)
    this.quiet.clear()
    await Promise.allSettled(this.sending)
  }

  // ------------------------------------------------------------------------------------------
  // Registering

  /** A POST to /push: register a subscription, or remove one. */
  register(body: Uint8Array): PushAnswer {
    const b = fields(body, 'folder', 'key', 'time', 'subscription', 'signature') ?? fields(body, 'folder', 'key', 'time', 'signature')
    const s = b?.subscription as { endpoint?: unknown } | null | undefined
    if (!b || !is32(b.folder) || typeof b.key !== 'string' || !Number.isSafeInteger(b.time) || (b.time as number) < 0 || ('subscription' in b && (s === null || typeof s !== 'object' || Array.isArray(s) || typeof s.endpoint !== 'string'))) {
      return refuse('bad_request', 400, 'a push subscription is { folder, key, time, subscription, signature }, the subscription { endpoint }; the same with no subscription removes it')
    }
    const endpoint = s ? (s.endpoint as string) : null
    if (endpoint !== null && !this.known(endpoint)) return refuse('push_service', 400, `an https endpoint, at most ${MAX_ENDPOINT} characters, at a push service this host pings: ${this.hosts.join(', ')}`)
    if (Math.abs((b.time as number) - this.now()) > REQUEST_WINDOW_MS) return refuse('not_signed', 403, 'dated more than ten minutes from this host’s clock')
    if (!this.signedBy(b.folder, b.key, pushMessage(this.origin(), b.folder, b.time as number, endpoint), b.signature)) {
      return refuse('not_signed', 403, "signed by a key the folder's profile entry here, naming this host, lists with read-conversations and no end")
    }
    const folder = b.folder
    const key = b.key
    if (endpoint === null) {
      this.store.dropPush(folder, key)
      return OK
    }
    return this.store.tx(() => {
      const { count, held } = this.store.pushCount(folder, key)
      if (!held && count >= this.choices.maxPushes) return refuse('too_many', 400, `at most ${this.choices.maxPushes} push subscriptions a folder: one a key`)
      this.store.setPush(folder, key, endpoint)
      return OK
    })
  }

  /** Whether an endpoint is https at a push service this host pings, in its one spelling, with no port or user. */
  private known(endpoint: string): boolean {
    const url = endpoint.length <= MAX_ENDPOINT ? URL.parse(endpoint) : null
    if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.href !== endpoint) return false
    return this.hosts.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h))
  }

  /** Whether a key the folder's profile entry here lists with `read-conversations` and no end, the entry naming this host, signed `message`. */
  private signedBy(folder: string, key: string, message: Uint8Array, signature: unknown): boolean {
    const held = this.store.profile(folder)
    if (!held || isDelete(held.entry) || !hostsOf(held.entry.fields.body).includes(this.origin())) return false
    const listed = keysOf(held.entry.fields.body).find((k) => k.id === key && k.rights.includes('read-conversations') && k.end === undefined)
    const signing = listed && bytesOf(listed.signing)
    const sig = bytesOf(signature)
    if (!signing || !sig) return false
    try {
      return check(signing, message, sig)
    } catch {
      return false
    }
  }

  /**
   * A profile entry just taken for a folder: keep only the subscriptions of the keys it lists with
   * `read-conversations` and no end, and none when it is a delete or no longer names this host.
   * Inside the transaction that takes it.
   */
  held(e: Entry): void {
    const body = e.fields.body
    const keep = isDelete(e) || !hostsOf(body).includes(this.origin()) ? [] : keysOf(body).filter((k) => k.rights.includes('read-conversations') && k.end === undefined).map((k) => k.id)
    this.store.keepPushes(e.fields.folder, keep)
  }

  // ------------------------------------------------------------------------------------------
  // Pinging

  /** News for these folders, committed: ping each now, or at the end of its window if it was pinged within it. */
  ping(folders: Iterable<string>): void {
    for (const folder of new Set(folders)) {
      const waiting = this.quiet.get(folder)
      if (waiting) waiting.again = true
      else this.send(folder)
    }
  }

  private send(folder: string): void {
    if (this.closed) return
    const endpoints = this.store.pushesOf(folder)
    if (!endpoints.length) return
    for (const endpoint of endpoints) {
      const sent = this.post(endpoint).finally(() => this.sending.delete(sent))
      this.sending.add(sent)
    }
    const wait = {
      again: false,
      timer: setTimeout(() => {
        this.quiet.delete(folder)
        if (wait.again) this.send(folder)
      }, this.choices.pushSeconds * 1000).unref(),
    }
    this.quiet.set(folder, wait)
  }

  /** One ping: an empty POST, with the latest only kept (`Topic`) for a day, signed for the push service's origin. */
  private async post(endpoint: string): Promise<void> {
    try {
      const res = await this.fetch(endpoint, {
        method: 'POST',
        headers: { ttl: String(TTL_SECONDS), urgency: 'high', topic: 'forest', authorization: `vapid t=${this.token(new URL(endpoint).origin)}, k=${this.key}` },
        redirect: 'error',
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      })
      await res.body?.cancel()
      if ((res.status === 404 || res.status === 410) && !this.closed) this.store.dropEndpoint(endpoint)
    } catch {
      // A push service that does not answer: the next ping tries again.
    }
  }

  /** A VAPID token (RFC 8292): a JWT, ES256, for this push service, from this host, good for twelve hours. */
  private token(aud: string): string {
    const unsigned = `${jsonPart({ typ: 'JWT', alg: 'ES256' })}.${jsonPart({ aud, exp: Math.floor(this.now() / 1000) + TOKEN_SECONDS, sub: this.origin() })}`
    return `${unsigned}.${b64u.encode(sign('sha256', utf8(unsigned), { key: this.signing!, dsaEncoding: 'ieee-p1363' }))}`
  }
}
