// The host: the requests of the standard's host API, hosts' five (the standard's hosts/README.md,
// Hosts) and the six conversations add (conversations/README.md), each checked in the order the
// standard gives and by its libraries, and nothing more: an entry by hosts' intake check, a knock and
// a list or remove request by conversations', the ones their test hosts
// (@foundationforest/conversations/test-host, built on hosts') run. Its own part is what it keeps
// (store.ts, files.ts) and what it chooses (choices.ts): its sizes, before those checks, and its
// hooks, after them. The steps follow the test hosts one for one, so a reader can hold them side by
// side; where this host differs, a comment says why.
//
// It holds a folder while the folder's profile entry here names it. For one it does not hold, a
// delete at `profile` or a profile entry that names other hosts, it keeps that profile entry and
// nothing else: the folder's other entries, the files only they named, its knocks and its push
// subscriptions go in the transaction that takes it. Its balance stays, and its closed knock ids.
//
// Every write of entries, items, knocks or flags is one transaction, synchronous from its first check
// to its commit: a later entry in a request sees an earlier one's profile entry, and a hook that
// charges does it in the same commit that stores. Made with `money`, its hooks are money.ts's, which
// charge, and it answers money.ts's routes beside the host API. Made with `pushes`, it answers
// pushes.ts's route too, and pings a folder's push subscriptions after a write of knocks or flags
// for it commits.
//
// Under load, two caps (choices.ts): requests in flight that check a key's signature, and bytes of
// writes' bodies held in memory. Past either, a request is answered busy, 503 with Retry-After,
// before its body is read, as the standard lets a host: nothing is taken, paid or stored, and the
// standard's client sends it once more. Reads are never counted, so they are always answered.

import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import {
  type Answer,
  type Entry,
  type Here,
  HostError,
  PATH,
  PROFILE_PATH,
  type Result,
  blocks,
  canonical,
  checkEntryIn,
  hostsOf,
  isDelete,
  isMediaType,
  normalizeOrigin,
  readEntry,
  refusal,
  splitEntries,
  splitUnits,
} from '@foundationforest/hosts'
import { type Item, type KnockHere, checkFlag, checkKnockIn, checkKnocksRequest, readItem } from '@foundationforest/conversations'
import { CHOICES, type Choices, FREE, type Hooks } from './choices.ts'
import { BucketUnavailable, type Files, type FilesAt, filesAt } from './files.ts'
import { PATHS, PUSH_PATH } from '../client/client.ts'
import { MONEY_ROUTES, Money, type MoneyOptions } from './money.ts'
import { type PushOptions, Pushes } from './pushes.ts'
import { PaymentUnavailable } from './stripe.ts'
import { type HeldProfile, type PageLimits, Store } from './store.ts'

export type HostOptions = {
  /** Where the database lives, and the files when they are on disk. */
  dataDir: string
  /** Where the bytes of files are: on disk at `<dataDir>/files` unless given. */
  files?: FilesAt
  /** Its own origin, what a profile entry names it by: from PUBLIC_ORIGIN; its loopback address once it listens, when not given. */
  origin?: string
  choices?: Choices
  /** Each costly request's take or refuse: FREE, taking all, unless given. */
  hooks?: Hooks
  /** Charge for every write, by money.ts's hooks, and answer its routes: what main.ts always gives. Not with `hooks`. */
  money?: MoneyOptions
  /** Ping folders' push subscriptions, and answer pushes.ts's route: what main.ts always gives. */
  pushes?: PushOptions
  now?: () => number
}

const FILE_PATH = /^\/v1\/files\/([0-9a-f]{64})$/
/** How often bytes that failed to delete are tried again. */
const SWEEP_MS = 60_000
/** What GET / answers: what this is, true of any copy, whoever runs it. */
const ABOUT = "A Forest host: it keeps each profile's folder, its files and the conversations at it, and answers the host API at /v1/. Its code: https://github.com/foundationforest/services/tree/main/host\n"

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export class Host {
  readonly store: Store
  readonly files: Files
  readonly choices: Choices
  readonly hooks: Hooks
  /** Its money, when it charges. */
  readonly money?: Money
  /** Its push pings, when it pings. */
  readonly pushes?: Pushes
  /** Its own origin: what a profile entry names it by. */
  origin: string
  /** Where it listens, once it does. */
  url = ''
  /** What the caps count now: requests in flight that check a key's signature, and bytes of writes' bodies held. */
  readonly load = { checking: 0, held: 0 }
  private readonly now: () => number
  private readonly locks = new Map<string, Promise<unknown>>()
  private sweeping?: Promise<void>
  private sweepAgain = false
  private timer?: NodeJS.Timeout
  private server?: Server

  constructor(options: HostOptions) {
    mkdirSync(options.dataDir, { recursive: true })
    this.choices = options.choices ?? CHOICES
    this.store = new Store(join(options.dataDir, 'host.sqlite'), this.choices.profilesKept)
    this.files = filesAt(options.files ?? { kind: 'disk', dir: join(options.dataDir, 'files') })
    this.now = options.now ?? Date.now
    if (options.money && options.hooks) throw new Error('a host charges by money.ts’s hooks, or by its own: not both')
    if (options.money) this.money = new Money({ store: this.store, origin: () => this.origin, choices: this.choices, options: options.money, now: this.now, dataDir: options.dataDir })
    this.hooks = this.money?.hooks ?? options.hooks ?? FREE
    if (options.pushes) this.pushes = new Pushes({ store: this.store, origin: () => this.origin, choices: this.choices, options: options.pushes, now: this.now, dataDir: options.dataDir })
    const origin = options.origin === undefined ? '' : normalizeOrigin(options.origin)
    if (origin === null) throw new Error(`${options.origin} is not an origin a profile entry can name`)
    this.origin = origin
  }

  private get limits(): PageLimits {
    return { count: this.choices.pageCount, bytes: this.choices.pageBytes }
  }

  /**
   * This host as the standard's intake checks ask it: its clock, its origin, and lookups into what it
   * holds. A request of entries gives its own `profile` lookup, the profile entries it has read.
   */
  private here(now: number, profile = (folder: string) => this.store.profile(folder)?.entry): Here & KnockHere {
    return {
      now,
      origin: this.origin,
      profile,
      holdsEntry: (id) => this.store.hasEntry(id),
      entryAt: (folder, path) => {
        const bytes = this.store.atPath(folder, path)
        return bytes && readEntry(bytes)
      },
      holdsKnock: (folder, knock) => this.store.hasKnock(folder, knock),
      closed: (folder, knock) => this.store.isClosed(folder, knock),
    }
  }

  // ------------------------------------------------------------------------------------------
  // Entries: Taking an entry in, in the host API's order.

  /** Entries back to back, as a request carries them. Throws HostError `shape` where the blocks do not add up. */
  accept(bytes: Uint8Array, payment?: string): Result[] {
    const units = splitEntries(bytes)
    if (units.length > this.choices.maxBatch) return [{ i: 0, ok: false, error: 'batch', message: `at most ${this.choices.maxBatch} entries a request` }]
    // The profile entries this request reads, each read once, and replaced as it takes a newer one:
    // the size step's, and the intake checks' `profile` lookup.
    const profiles = new Map<string, HeldProfile | undefined>()
    const here = this.here(this.now(), (folder) => this.heldProfile(profiles, folder)?.entry)
    return this.store.tx(() => units.map((one, i) => ({ i, ...this.acceptOne(one, here, profiles, payment) })))
  }

  /** A folder's profile entry here, with its size, as the request has read it. */
  private heldProfile(profiles: Map<string, HeldProfile | undefined>, folder: string): HeldProfile | undefined {
    if (!profiles.has(folder)) profiles.set(folder, this.store.profile(folder))
    return profiles.get(folder)
  }

  /** Whether a profile entry names this host, so that with it here the host holds its folder: a delete names none. */
  private names(profile: Entry): boolean {
    return hostsOf(profile.fields.body).includes(this.origin)
  }

  private acceptOne(bytes: Uint8Array, here: Here, profiles: Map<string, HeldProfile | undefined>, payment?: string): Answer {
    const size = bytes.length
    let e: Entry
    try {
      e = readEntry(bytes)
    } catch (err) {
      return size > this.choices.maxEntry ? this.tooLarge() : refusal(err)
    }
    const { folder, path } = e.fields
    const profile = this.heldProfile(profiles, folder)
    const held = path === PROFILE_PATH && profile !== undefined && this.names(profile.entry) ? profile.size : undefined
    // The standard's MUST NOT: a profile entry for a folder held here, no larger than the one held,
    // is never refused by this host's choice, its size included. And its own: leaving, a profile entry
    // that names this host no longer, a delete at `profile` among them, no larger than the one held
    // and a full list of hosts (`leavingRoom`), so a folder can always leave, stopped or not, and no
    // more than a list of hosts goes in free. Only such an entry gets past a size the host would
    // refuse, and only such an entry is never put to the hook.
    const free = held !== undefined && (size <= held || (!this.names(e) && size <= held + this.choices.leavingRoom))
    if (size > this.choices.maxEntry && !free) return { id: e.id, ...this.tooLarge() }
    const checked = checkEntryIn(e, here)
    if (checked) return checked
    if (this.store.isRemoved('entry', e.id)) return { id: e.id, ok: false, error: 'refused', message: 'removed here by whoever runs this host' }
    // A folder stopped writing here can still leave and keep an update that does not grow, as above,
    // and take an entry down; anything else is refused with a code of its own.
    if (!free && !isDelete(e) && this.store.isStopped(folder)) return { id: e.id, ok: false, error: 'stopped', message: 'this folder was stopped writing here by whoever runs this host: it can leave, and take entries down' }
    if (path === PROFILE_PATH) {
      // Its own choices, for a folder it does not hold: its first profile entry only when it names
      // this host; after that, only a delete at `profile`, or a profile entry that names this host
      // again. Any other would be kept and served for nothing: this host holds none of the folder.
      const naming = this.names(e)
      if (!naming && !profile) return { id: e.id, ok: false, error: 'refused', message: "this host takes a folder's first profile entry only when it names this host" }
      if (!naming && !isDelete(e) && !this.names(profile!.entry)) return { id: e.id, ok: false, error: 'refused', message: 'of a folder this host does not hold, it takes only a delete at profile, or a profile entry that names this host' }
      if (!free) {
        const take = this.hooks.entry({ entry: e, size }, payment)
        if (!take.take) return { id: e.id, ok: false, error: 'refused', message: take.reason, ...(take.payment !== undefined && { payment: take.payment }) }
      }
      this.store.takeEntry(e, naming)
      this.pushes?.held(e)
      profiles.set(folder, { entry: e, size })
      return { id: e.id, ok: true }
    }
    const take = this.hooks.entry({ entry: e, size }, payment)
    if (!take.take) return { id: e.id, ok: false, error: 'refused', message: take.reason, ...(take.payment !== undefined && { payment: take.payment }) }
    this.store.takeEntry(e, true)
    return { id: e.id, ok: true }
  }

  private tooLarge(): Answer {
    return { ok: false, error: 'size', message: `larger than the ${this.choices.maxEntry} bytes this host takes` }
  }

  // ------------------------------------------------------------------------------------------
  // Files: Taking a file in. The steps that need only the request's headers come first, so the
  // body is read only for bytes a current entry or item here names with exactly that size.

  /**
   * A file's checks before its body: its type, and that a current entry or an item here names it
   * with that type and the size declared. The size to read, or the answer.
   */
  private fileAsk(sha256: string, type: string, declared: number | undefined): { read: number } | Answer {
    if (!isMediaType(type)) return { ok: false, error: 'shape', message: 'content-type is a media type, type/subtype in lower case' }
    if (this.store.isRemoved('file', sha256)) return { ok: false, error: 'refused', message: 'removed here by whoever runs this host' }
    const names = this.store.names(sha256)
    if (!names.length) return { ok: false, error: 'unnamed', message: 'no current entry or item here names these bytes' }
    const sizes = names.filter((n) => n.type === type && (declared === undefined || n.size === declared)).map((n) => n.size)
    if (!sizes.length) return { ok: false, error: 'shape', message: 'no current entry or item here names these bytes with this type and size' }
    return { read: Math.max(...sizes) }
  }

  /** The rest, once the bytes are read: their hash, then the host's choice, then keep them. */
  private async upload(sha256: string, type: string, bytes: Uint8Array, payment?: string): Promise<Answer> {
    const size = bytes.length
    if (!this.store.names(sha256).some((n) => n.type === type && n.size === size)) return { ok: false, error: 'shape', message: 'no current entry or item here names these bytes with this type and size' }
    if (sha256Hex(bytes) !== sha256) return { ok: false, error: 'hash', message: 'the bytes do not hash to their name' }
    if (this.store.file(sha256)) return { ok: true, message: 'already here' }
    if (!this.choices.types.includes(type)) return { ok: false, error: 'refused', message: `this host takes files of type ${this.choices.types.join(', ')}` }
    return this.locked(sha256, async () => {
      if (this.store.file(sha256)) return { ok: true, message: 'already here' }
      this.store.pend(sha256)
      try {
        await this.files.put(sha256, type, bytes)
      } catch (err) {
        this.store.tx(() => this.store.doom(sha256))
        void this.sweep()
        throw err
      }
      // Written; now, in one transaction, not removed while it was written, still named, then the
      // hook, then kept: else deleted.
      const answer = this.store.tx((): Answer => {
        const names = this.store.names(sha256)
        let out: Answer
        if (this.store.isRemoved('file', sha256)) out = { ok: false, error: 'refused', message: 'removed here by whoever runs this host' }
        else if (!names.length) out = { ok: false, error: 'unnamed', message: 'no current entry or item here names these bytes' }
        else if (!names.some((n) => n.type === type && n.size === size)) out = { ok: false, error: 'shape', message: 'no current entry or item here names these bytes with this type and size' }
        else {
          const take = this.hooks.file({ sha256, type, size, ...this.store.namedBy(sha256, type, size) }, payment)
          out = take.take ? { ok: true } : { ok: false, error: 'refused', message: take.reason, ...(take.payment !== undefined && { payment: take.payment }) }
        }
        if (out.ok) this.store.keep(sha256, type, size)
        else this.store.doom(sha256)
        return out
      })
      if (!answer.ok) void this.sweep()
      return answer
    })
  }

  /** Run with the hash's lock: one upload or delete of the same bytes at a time. */
  private async locked<T>(sha256: string, run: () => Promise<T>): Promise<T> {
    const mine = (this.locks.get(sha256) ?? Promise.resolve()).then(run, run)
    const tail = mine.catch(() => {})
    this.locks.set(sha256, tail)
    try {
      return await mine
    } finally {
      if (this.locks.get(sha256) === tail) this.locks.delete(sha256)
    }
  }

  /** Delete the bytes no entry or item names any more, from the disk or bucket; again while more come. */
  private sweep(): Promise<void> {
    this.sweepAgain = true
    // Cleared once it has settled, never before it is set: a sweep with nothing to do ends at once.
    this.sweeping ??= this.sweepAll().finally(() => {
      this.sweeping = undefined
      if (this.sweepAgain) void this.sweep()
    })
    return this.sweeping
  }

  private async sweepAll(): Promise<void> {
    try {
      while (this.sweepAgain) {
        this.sweepAgain = false
        for (let batch = this.store.doomed(100); batch.length; batch = this.store.doomed(100)) {
          for (const sha256 of batch) {
            await this.locked(sha256, async () => {
              if (!this.store.isDoomed(sha256)) return
              await this.files.delete(sha256)
              this.store.forget(sha256)
            })
          }
        }
      }
    } catch (err) {
      // Tried again at the next sweep.
      logFailure('sweep', err)
    }
  }

  /** Once every delete started is done: for tests. */
  async idle(): Promise<void> {
    while (this.sweeping) await this.sweeping
  }

  // ------------------------------------------------------------------------------------------
  // Conversations: Taking an item in.

  /** Items back to back, as a request carries them. Throws HostError `shape` where the blocks do not add up. */
  addItems(bytes: Uint8Array, payment?: string): Result[] {
    const units = splitUnits(bytes, 2)
    if (units.length > this.choices.maxBatch) return [{ i: 0, ok: false, error: 'batch', message: `at most ${this.choices.maxBatch} items a request` }]
    const now = this.now()
    return this.store.tx(() => units.map((one, i) => ({ i, ...this.addItem(one, now, payment) })))
  }

  private addItem(bytes: Uint8Array, now: number, payment?: string): Answer {
    if (bytes.length > this.choices.maxItem) return { ok: false, error: 'size', message: `larger than the ${this.choices.maxItem} bytes this host takes` }
    let item: Item
    try {
      item = readItem(bytes)
    } catch (err) {
      return refusal(err)
    }
    if (this.store.isRemoved('conversation', item.fields.address)) return { ok: false, error: 'refused', message: 'this conversation was deleted here by whoever runs this host' }
    const hash = sha256Hex(item.bytes)
    const number = this.store.itemNumber(hash)
    if (number !== undefined) return { number, ok: true, message: 'already here' }
    const take = this.hooks.item({ item, size: bytes.length }, payment)
    if (!take.take) return { ok: false, error: 'refused', message: take.reason, ...(take.payment !== undefined && { payment: take.payment }) }
    return { number: this.store.addItem(item, hash, now), ok: true }
  }

  // ------------------------------------------------------------------------------------------
  // Knocks and flags: Taking a knock in, Raising a flag, Listing and removing knocks.

  /** Knocks back to back, as a request carries them. Throws HostError `shape` where the blocks do not add up. */
  leaveKnocks(bytes: Uint8Array, payment?: string): Result[] {
    const units = splitUnits(bytes, 2)
    // Charging, each knock's piece rides in the header, so fewer a request.
    const max = this.money ? this.choices.maxPaidKnocks : this.choices.maxBatch
    if (units.length > max) return [{ i: 0, ok: false, error: 'batch', message: `at most ${max} knocks a request` }]
    const here = this.here(this.now())
    const taken: string[] = []
    const results = this.store.tx(() => units.map((one, i) => ({ i, ...this.leaveKnock(one, i, here, taken, payment) })))
    this.pushes?.ping(taken)
    return results
  }

  /** One knock: taken, its folder added to `taken`, or why not. */
  private leaveKnock(bytes: Uint8Array, i: number, here: KnockHere, taken: string[], payment?: string): Answer {
    if (bytes.length > this.choices.maxKnock) return { ok: false, error: 'size', message: `larger than the ${this.choices.maxKnock} bytes this host takes` }
    const k = checkKnockIn(bytes, here)
    if ('ok' in k) return k
    const take = this.hooks.knock({ knock: k, size: bytes.length, i }, payment)
    if (!take.take) return { ok: false, error: 'refused', message: take.reason, ...(take.payment !== undefined && { payment: take.payment }) }
    this.store.addKnock(k, here.now)
    taken.push(k.fields.to)
    return { ok: true }
  }

  /** Flags, as a request lists them: each raised on the knock it names, which moves to the end of its folder's list. */
  raiseFlags(flags: unknown[]): Result[] {
    const now = this.now()
    const raised: string[] = []
    const results = this.store.tx(() =>
      flags.map((flag, i): Result => {
        try {
          checkFlag(flag)
        } catch (err) {
          return { i, ...refusal(err) }
        }
        if (this.store.isClosed(flag.to, flag.knock)) return { i, ok: false, error: 'closed', message: 'this knock id was removed here' }
        if (!this.store.hasKnock(flag.to, flag.knock)) return { i, ok: false, error: 'unknown', message: 'no knock with this id for this folder here' }
        this.store.raise(flag.to, flag.knock, now)
        raised.push(flag.to)
        return { i, ok: true }
      }),
    )
    this.pushes?.ping(raised)
    return results
  }

  /**
   * A signed list or remove request, checked in the host API's order: its fields, then its time,
   * then the folder's profile entry here, the key it lists, and the signature. The request, or why not.
   */
  knocksRequest(bytes: Uint8Array, request: 'list' | 'remove') {
    return checkKnocksRequest(bytes, request, this.here(this.now()))
  }

  // ------------------------------------------------------------------------------------------
  // HTTP

  /** Listen on loopback, or on every address when `everywhere`, as a service does. */
  async listen(port = 0, everywhere = false): Promise<string> {
    await this.money?.open()
    this.pushes?.open()
    await this.files.tidy()
    this.store.recover()
    await this.sweep()
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS)
    this.timer.unref()
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
        // A client that hung up mid-request is no failure of this host's: nothing to log or answer.
        if (hungUp(req, err)) return void res.destroy()
        logFailure(URL.parse(req.url ?? '/', 'http://host.invalid')?.pathname ?? '?', err)
        if (!res.headersSent) res.writeHead(500, CORS).end()
        else res.destroy()
      })
    })
    await new Promise<void>((resolve) => (everywhere ? this.server!.listen(port, resolve) : this.server!.listen(port, '127.0.0.1', resolve)))
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
    this.origin ||= this.url
    return this.url
  }

  async close(): Promise<void> {
    clearInterval(this.timer)
    this.money?.close()
    if (this.server) {
      this.server.closeAllConnections()
      await new Promise<void>((resolve) => this.server!.close(() => resolve()))
    }
    await this.idle()
    await this.pushes?.close()
    this.store.close()
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = URL.parse(req.url ?? '/', 'http://host.invalid')
    if (!url) return void res.writeHead(400, CORS).end()
    if (url.pathname === '/' && req.method === 'GET') return void res.writeHead(200, { ...CORS, 'content-type': 'text/plain; charset=utf-8' }).end(ABOUT)
    const file = FILE_PATH.exec(url.pathname)?.[1]
    const money = this.money && MONEY_ROUTES[url.pathname]
    const push = this.pushes && url.pathname === PUSH_PATH
    const methods = file ? ['GET', 'PUT'] : money ? [money.method] : push ? ['GET', 'POST'] : (ROUTES[url.pathname] ?? [])
    if (!methods.length) return void res.writeHead(404, CORS).end()
    if (req.method === 'OPTIONS') return void res.writeHead(204, { ...CORS, ...PREFLIGHT, 'access-control-allow-methods': methods.join(', ') }).end()
    if (!methods.includes(req.method ?? '')) return void res.writeHead(405, { ...CORS, allow: methods.join(', ') }).end()
    // A place under the caps, before any body is read. A file's bytes take theirs once its headers
    // pass their checks, the only point where the size it is read to is known (serve).
    const post = req.method === 'POST'
    const limit = post ? WRITES[url.pathname] : undefined
    const leave = this.enter(post && CHECKS.has(url.pathname), limit ? Math.min(declaredSize(req) ?? limit(this.choices), limit(this.choices)) : 0)
    if (!leave) return busy(req, res, this.choices)
    try {
      await this.serve(req, res, url, file, money, push)
    } finally {
      leave()
    }
  }

  /**
   * A place under the caps: `checks` for a request that checks a key's signature, `bytes` for the
   * body a write is read to. The function that gives it back once the answer is done, or undefined
   * when a cap is full. One write alone always has a place, whatever its size.
   */
  private enter(checks: boolean, bytes: number): (() => void) | undefined {
    const { load, choices } = this
    if (checks && load.checking >= choices.maxChecking) return undefined
    if (bytes > 0 && load.held > 0 && load.held + bytes > choices.maxHeld) return undefined
    if (checks) load.checking++
    load.held += bytes
    return () => {
      if (checks) load.checking--
      load.held -= bytes
    }
  }

  private async serve(req: IncomingMessage, res: ServerResponse, url: URL, file: string | undefined, money: (typeof MONEY_ROUTES)[string] | undefined, push: boolean | undefined) {
    const payment = req.headers['forest-payment'] as string | undefined

    if (money) {
      const body = await readBody(req, money.limit(this.choices))
      if (!body) return unread(res, 413)
      const answer = await this.money!.handle(url.pathname, body)
      if (answer.failure) logFailure(url.pathname, answer.failure, answer.status)
      if (answer.type) return void res.writeHead(answer.status, { ...CORS, 'content-type': answer.type }).end(answer.body as Uint8Array)
      return sendJson(res, answer.status, answer.body as object)
    }

    if (push && req.method === 'GET') return sendJson(res, 200, { key: this.pushes!.key })
    if (push) {
      const body = await readBody(req, this.choices.maxAsk)
      if (!body) return unread(res, 413)
      const answer = this.pushes!.register(body)
      return sendJson(res, answer.status, answer.body)
    }

    if (file && req.method === 'GET') {
      const held = this.store.file(file)
      const served = held && (await this.files.serve(file, this.choices.linkSeconds))
      if (!held || !served) return void res.writeHead(404, CORS).end()
      // no-store: the link works for a few minutes only, so the redirect is never kept.
      if ('link' in served) return void res.writeHead(302, { ...CORS, location: served.link, 'cache-control': 'no-store' }).end()
      // nosniff: a browser shows the bytes only as the type they came in with.
      res.writeHead(200, { ...CORS, 'content-type': held.type, 'content-length': served.size, 'x-content-type-options': 'nosniff' })
      return pipeline(served.stream, res).catch(() => res.destroy())
    }
    if (file) {
      const type = (req.headers['content-type'] ?? '').trim()
      const declared = declaredSize(req)
      if (declared !== undefined && declared > this.choices.maxFile) return unread(res, 413)
      const ask = this.fileAsk(file, type, declared)
      if (!('read' in ask)) return unread(res, 400, ask)
      // With no size declared, read no further than the largest size named, or than it takes.
      const read = Math.min(ask.read, this.choices.maxFile)
      const leave = this.enter(false, read)
      if (!leave) return busy(req, res, this.choices)
      try {
        const body = await readBody(req, read)
        if (!body) return ask.read > this.choices.maxFile ? unread(res, 413) : unread(res, 400, { ok: false, error: 'shape', message: 'longer than any size named for these bytes' })
        const answer = await this.upload(file, type, body, payment)
        return sendJson(res, answer.ok ? 200 : 400, answer)
      } finally {
        leave()
      }
    }

    if (req.method === 'GET') {
      const after = afterOf(url)
      if (after === undefined) return void res.writeHead(400, CORS).end()
      const page = this.store.entries(after, this.limits)
      return sendPage(res, page.cursor, page.entries)
    }
    const body = await readBody(req, LIMIT[url.pathname]!(this.choices))
    if (!body) return unread(res, 413)
    switch (url.pathname) {
      case '/v1/folder': {
        const asked = readAsk(new TextDecoder().decode(body))
        if (!asked) return void res.writeHead(400, CORS).end()
        const page = this.store.entries(asked.after, this.limits, asked.folder, asked.paths)
        return sendPage(res, page.cursor, page.entries)
      }
      case '/v1/conversation': {
        const asked = readConversationAsk(new TextDecoder().decode(body))
        if (!asked) return void res.writeHead(400, CORS).end()
        const page = this.store.items(asked.address, asked.after, this.limits)
        return sendPage(res, page.cursor, page.items.map((h) => Buffer.concat([hostBlock({ number: h.number, time: h.time }), h.bytes])))
      }
      case '/v1/knocks/list': {
        const r = this.knocksRequest(body, 'list')
        if (!('value' in r)) return sendJson(res, 400, r)
        // The cursor, signed with the rest of the request.
        const after = r.value.after!
        const page = this.store.knocks(r.value.folder, after, this.limits)
        // A knock taken after the cursor whole; one only flagged after it, its flag and two empty blocks.
        const one = (h: (typeof page.knocks)[number]) =>
          h.taken > after ? Buffer.concat([hostBlock({ time: h.time, ...(h.flag !== null && { flag: h.flag }) }), h.bytes]) : hostBlock({ knock: h.knock, flag: h.flag! }, EMPTY, EMPTY)
        return sendPage(res, page.cursor, page.knocks.map(one))
      }
      case '/v1/knocks/remove': {
        const r = this.knocksRequest(body, 'remove')
        if (!('value' in r)) return sendJson(res, 400, r)
        this.store.removeKnock(r.value.folder, r.value.knock!, this.choices.maxClosed)
        return sendJson(res, 200, { ok: true })
      }
    }
    let results: Result[]
    try {
      if (url.pathname === '/v1/flags') {
        const flags = JSON.parse(new TextDecoder().decode(body)) as unknown
        if (!Array.isArray(flags)) throw new HostError('shape', 'flags are a list')
        results = this.raiseFlags(flags)
      } else results = url.pathname === '/v1/items' ? this.addItems(body, payment) : url.pathname === '/v1/knocks' ? this.leaveKnocks(body, payment) : this.accept(body, payment)
    } catch (err) {
      // A body whose blocks do not add up, or flags that are not a list: 400, as the standard says.
      if (err instanceof HostError || err instanceof SyntaxError) return void res.writeHead(400, CORS).end()
      throw err
    }
    // Bytes no entry names any more go from the disk or bucket after the commit.
    if (url.pathname === '/v1/entries') void this.sweep()
    res.writeHead(200, { ...CORS, 'content-type': 'application/x-ndjson' }).end(results.map((r) => JSON.stringify(r) + '\n').join(''))
  }
}

/** The host API's paths, each with the methods it takes; a file's path takes GET and PUT. */
const ROUTES: { [path: string]: string[] } = {
  '/v1/entries': ['GET', 'POST'],
  '/v1/folder': ['POST'],
  '/v1/items': ['POST'],
  '/v1/conversation': ['POST'],
  '/v1/knocks': ['POST'],
  '/v1/flags': ['POST'],
  '/v1/knocks/list': ['POST'],
  '/v1/knocks/remove': ['POST'],
}

/** The most bytes each path reads in a write's body, which counts toward maxHeld (choices.ts). */
const WRITES: { [path: string]: (c: Choices) => number } = {
  '/v1/entries': (c) => c.maxRequest,
  '/v1/items': (c) => c.maxRequest,
  '/v1/knocks': (c) => c.maxRequest,
  '/v1/flags': (c) => c.maxFlags,
}

/** The most bytes each path reads in a request's body: a write's, or a read's, list's or remove's ask. */
const LIMIT: { [path: string]: (c: Choices) => number } = {
  ...WRITES,
  '/v1/folder': (c) => c.maxAsk,
  '/v1/conversation': (c) => c.maxAsk,
  '/v1/knocks/list': (c) => c.maxAsk,
  '/v1/knocks/remove': (c) => c.maxAsk,
}

/** The POST paths whose requests check a key's signature, which count toward maxChecking (choices.ts). */
const CHECKS = new Set(['/v1/entries', '/v1/knocks/list', '/v1/knocks/remove', PATHS.buy, PATHS.balance, PUSH_PATH])

/** Any page may read anything here, so an app in a browser can: a host has no login and no cookie. Retry-After is no header a browser shows a page unless told, and the standard's client reads it. */
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'forest-cursor, retry-after' }
const PREFLIGHT = { 'access-control-allow-headers': 'content-type, forest-payment', 'access-control-max-age': '86400' }

/** A URL's `after`: 0 when absent, else a whole number from 0; undefined for anything else. */
function afterOf(url: URL): number | undefined {
  const after = url.searchParams.get('after')
  const asked = after === null ? 0 : Number(after)
  return Number.isSafeInteger(asked) && asked >= 0 ? asked : undefined
}

/** A folder read's body: `{ folder, paths?, after? }` and nothing else, or undefined. */
function readAsk(body: string): { folder: string; paths?: string[]; after: number } | undefined {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return undefined
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { folder, paths, after = 0, ...rest } = value as { [key: string]: unknown }
  if (Object.keys(rest).length || typeof folder !== 'string' || !Number.isSafeInteger(after) || (after as number) < 0) return undefined
  if (paths !== undefined && (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && PATH.test(p)))) return undefined
  return { folder, after: after as number, ...(paths !== undefined && { paths: paths as string[] }) }
}

/** A conversation read's body: `{ address, after? }` and nothing else, or undefined. */
function readConversationAsk(body: string): { address: string; after: number } | undefined {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return undefined
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { address, after = 0, ...rest } = value as { [key: string]: unknown }
  if (Object.keys(rest).length || typeof address !== 'string' || !Number.isSafeInteger(after) || (after as number) < 0) return undefined
  return { address, after: after as number }
}

const EMPTY = new Uint8Array(0)

/** The first block of an item or a knock on a page, the host's own text, and any blocks after it. */
function hostBlock(value: { [key: string]: number | string }, ...rest: Uint8Array[]): Uint8Array {
  return blocks(Buffer.from(canonical(value)), ...rest)
}

function sendPage(res: ServerResponse, cursor: number, parts: Uint8Array[]) {
  res.writeHead(200, { ...CORS, 'content-type': 'application/octet-stream', 'forest-cursor': String(cursor) }).end(Buffer.concat(parts))
}

function sendJson(res: ServerResponse, status: number, value: object) {
  res.writeHead(status, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(value))
}

/**
 * Busy, past a cap, before the body is read: 503 with Retry-After in whole seconds, and nothing
 * done. For a body of a declared length no larger than any this host takes, the connection stays
 * open, unlike `unread`'s: Node reads the rest and drops it, so a browser still sending reads this
 * answer, not a reset, and sends again. Any other body could go on for good, so it closes.
 */
function busy(req: IncomingMessage, res: ServerResponse, choices: Choices) {
  const declared = declaredSize(req)
  const open = declared !== undefined && declared <= choices.maxFile
  res.writeHead(503, { ...CORS, ...(!open && { connection: 'close' }), 'retry-after': String(choices.busySeconds) }).end()
}

/** An answer before the body is read, or after it was cut off: the connection closes, so what is left is never read. */
function unread(res: ServerResponse, status: number, value?: object) {
  const headers = { ...CORS, connection: 'close', ...(value && { 'content-type': 'application/json' }) }
  res.writeHead(status, headers).end(value && JSON.stringify(value))
}

/**
 * Whether a request failed because its client hung up: its body stopped before its end, or the
 * connection was reset or closed under it, by Node's codes for each.
 */
function hungUp(req: IncomingMessage, err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  return (req.destroyed && !req.complete) || code === 'ECONNRESET' || code === 'EPIPE' || code === 'ERR_STREAM_PREMATURE_CLOSE'
}

/** The body's size as the request declares it, if it does. */
function declaredSize(req: IncomingMessage): number | undefined {
  const length = req.headers['content-length']
  return length === undefined ? undefined : Number(length)
}

/** The body, if it is no larger than `limit`; undefined, read no further, if it is. */
async function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array | undefined> {
  const declared = declaredSize(req)
  if (declared !== undefined && declared > limit) return undefined
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * What an error may put in a log line: a code as Node and SQLite write theirs (`ENOSPC`,
 * `ERR_SQLITE_ERROR`, a whole number), Stripe its types, codes and params (`api_error`,
 * `line_items[0][price]`), S3 its codes (`SlowDown`, `XAmzContentSHA256Mismatch`,
 * `KMS.DisabledException`) and a class its name (`Http2Error`), 64 characters at most. Never a run of
 * 32 hex characters, in either case, as a hash is written; nor a run of 32 letters and digits with a
 * digit among them, as a folder id or a key is in base58; nor a Stripe key's or a payment's shape,
 * even where one would pass as a code.
 */
const CODE = /^(?:[a-z0-9_.[\]]{1,64}|[A-Z][A-Z0-9_]{0,63}|[A-Z][A-Za-z0-9.]{0,63})$/
const HEX = /[0-9a-f]{32}/i
const BASE58 = /(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{32}/
const STRIPE = /^(?:sk|rk|pk|cs)_(?:test|live)_/
const loggable = (code: unknown): code is string | number =>
  typeof code === 'number' ? Number.isSafeInteger(code) : typeof code === 'string' && CODE.test(code) && !HEX.test(code) && !BASE58.test(code) && !STRIPE.test(code)

/**
 * The kind of error, never its message, which can carry anything: a payment's id, a push address, a
 * piece of a body. Its class; its name where that says more (a timeout's `TimeoutError`); Node's code
 * (`ENOSPC`) or its cause's (a fetch that failed, `ECONNREFUSED`); SQLite's number (13, full); and
 * what Stripe or the bucket answered, its HTTP status and codes. Each only when shaped as a code; with
 * none, `Error`.
 */
function kindOf(err: unknown): string {
  if (!(err instanceof Error)) return typeof err
  const { name, code, errcode, cause } = err as Error & { code?: unknown; errcode?: unknown }
  const answered = err instanceof PaymentUnavailable || err instanceof BucketUnavailable ? [err.status, ...err.codes] : []
  const kind = [err.constructor.name, name === 'Error' || name === err.constructor.name ? undefined : name, code, (cause as { code?: unknown } | undefined)?.code, errcode, ...answered]
  // Never empty: a class whose name passes as no code is still an error.
  return kind.filter(loggable).join(' ') || 'Error'
}

/**
 * The one thing it logs beside its start line (main.ts): what failed, and the error's kind. What
 * failed is a request, by its status and its route, 500 for one this host failed on and 502 for one
 * Stripe failed on, a file's route without its hash; or `sweep`, deleting a file's bytes. No message,
 * no query, no body, no network address.
 */
export function logFailure(path: string, err: unknown, status = 500): void {
  console.error(`${status} ${FILE_PATH.test(path) ? '/v1/files/…' : path}: ${kindOf(err)}`)
}
