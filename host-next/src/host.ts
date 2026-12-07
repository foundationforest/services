// The host: the eleven requests of the standard's host API (standard-next/hosts/README.md, Hosts),
// each checked in the order the standard gives and by its hosts library, and nothing more. Its own
// part is what it keeps (store.ts, files.ts) and what it chooses (choices.ts). The steps follow the
// standard's own test host (standard-next/hosts/test/host.ts) one for one, so a reader can hold the
// two side by side; where this host differs, a comment says why.
//
// Every write of entries, items, knocks or flags is one transaction, synchronous from its first check
// to its commit: a later entry in a request sees an earlier one's profile entry, and a hook that
// charges (task 2) charges in the same commit that stores.

import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { check } from '@foundationforest/keys'
import {
  type Entry,
  HostError,
  type Item,
  type Knock,
  type KnocksRequestFields,
  MAX_FUTURE_MS,
  PATH,
  PROFILE_PATH,
  REQUEST_WINDOW_MS,
  canonical,
  checkFlag,
  checkProfileSignature,
  checkSignedBy,
  checkUpdate,
  hostsOf,
  isDelete,
  isMediaType,
  isNewer,
  keysOf,
  knockOf,
  normalizeOrigin,
  readEntry,
  readItem,
  readKnock,
  readKnocksRequest,
  splitEntries,
  startOf,
} from '@foundationforest/hosts'
import { CHOICES, type Choices, FREE, type Hooks } from './choices.ts'
import { type Files, type FilesAt, filesAt } from './files.ts'
import { blocks, bytesOf, concat, splitUnits, u32, utf8 } from './standard.ts'
import { type HeldProfile, type PageLimits, Store } from './store.ts'

/** One result of a write: an entry's, an item's, a knock's, a flag's, or a file's. */
export type Answer = { id?: string; number?: number; ok: boolean; error?: string; message?: string }
type Result = Answer & { i: number }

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
  now?: () => number
}

const FILE_PATH = /^\/v1\/files\/([0-9a-f]{64})$/
/** How often bytes that failed to delete are tried again. */
const SWEEP_MS = 60_000
/** What GET / answers: what this is, true of any copy, whoever runs it. */
const ABOUT = "A Forest host: it keeps each profile's folder, its files and the conversations at it, and answers the host API at /v1/. Its code: https://github.com/foundationforest/services/tree/main/host-next\n"

const refusal = (err: unknown, id?: string): Answer => ({ ...(id && { id }), ok: false, error: err instanceof HostError ? err.code : 'invalid', message: (err as Error).message })
const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export class Host {
  readonly store: Store
  readonly files: Files
  readonly choices: Choices
  readonly hooks: Hooks
  /** Its own origin: what a profile entry names it by. */
  origin: string
  /** Where it listens, once it does. */
  url = ''
  private readonly now: () => number
  private readonly locks = new Map<string, Promise<unknown>>()
  private sweeping?: Promise<void>
  private sweepAgain = false
  private timer?: NodeJS.Timeout
  private server?: Server

  constructor(options: HostOptions) {
    mkdirSync(options.dataDir, { recursive: true })
    this.store = new Store(join(options.dataDir, 'host.sqlite'))
    this.files = filesAt(options.files ?? { kind: 'disk', dir: join(options.dataDir, 'files') })
    this.choices = options.choices ?? CHOICES
    this.hooks = options.hooks ?? FREE
    this.now = options.now ?? Date.now
    const origin = options.origin === undefined ? '' : normalizeOrigin(options.origin)
    if (origin === null) throw new Error(`${options.origin} is not an origin a profile entry can name`)
    this.origin = origin
  }

  private get limits(): PageLimits {
    return { count: this.choices.pageCount, bytes: this.choices.pageBytes }
  }

  // ------------------------------------------------------------------------------------------
  // Entries: Taking an entry in, in the host API's order.

  /** Entries back to back, as a request carries them. Throws HostError `shape` where the blocks do not add up. */
  accept(bytes: Uint8Array, payment?: string): Result[] {
    const units = splitEntries(bytes)
    if (units.length > this.choices.maxBatch) return [{ i: 0, ok: false, error: 'batch', message: `at most ${this.choices.maxBatch} entries a request` }]
    const now = this.now()
    // The profile entries this request reads, each read once, and replaced as it takes a newer one.
    const profiles = new Map<string, HeldProfile | undefined>()
    return this.store.tx(() => units.map((one, i) => ({ i, ...this.acceptOne(one, now, profiles, payment) })))
  }

  private acceptOne(bytes: Uint8Array, now: number, profiles: Map<string, HeldProfile | undefined>, payment?: string): Answer {
    const size = bytes.length
    let e: Entry
    try {
      e = readEntry(bytes)
    } catch (err) {
      return size > this.choices.maxEntry ? this.tooLarge() : refusal(err)
    }
    const { folder, path } = e.fields
    if (!profiles.has(folder)) profiles.set(folder, this.store.profile(folder))
    const profile = profiles.get(folder)
    // Step 4's MUST NOT: a profile entry for a folder held here, no larger than the one held, is
    // never refused by this host's choice, its size included. Only such an entry gets past a size
    // the host would refuse, and only such an entry is never put to the hook.
    const owed = path === PROFILE_PATH && profile !== undefined && size <= profile.size
    if (size > this.choices.maxEntry && !owed) return { id: e.id, ...this.tooLarge() }
    const refuse = (error: string, message: string): Answer => ({ id: e.id, ok: false, error, message })
    if (e.fields.time > now + MAX_FUTURE_MS) return refuse('future', 'dated more than ten minutes ahead')
    if (this.store.hasEntry(e.id)) return { id: e.id, ok: true, message: 'already here' }
    if (path === PROFILE_PATH) {
      if (!checkProfileSignature(e)) return refuse('signature', 'the main key it names did not sign it')
      if (profile) {
        if (!isNewer(e, profile.entry)) return refuse('older', 'a newer profile entry is already here')
        try {
          checkUpdate(profile.entry, e)
        } catch (err) {
          return refusal(err, e.id)
        }
      }
      if (!owed) {
        const take = this.hooks.entry({ entry: e, size, ...(profile && { replaces: profile.size }), joining: !profile || isDelete(profile.entry) }, payment)
        if (!take.take) return refuse('refused', take.reason)
      }
      this.store.takeEntry(e)
      profiles.set(folder, { entry: e, size })
      return { id: e.id, ok: true }
    }
    const body = profile?.entry.fields.body
    if (!profile || !hostsOf(body).includes(this.origin)) return refuse('elsewhere', profile ? "the folder's profile entry here does not name this host" : 'no profile entry for this folder here')
    const key = keysOf(body).find((k) => k.id === e.fields.key && k.rights.includes('write'))
    if (!key || key.end !== undefined) return refuse('unlisted', 'the profile entry here lists no such key with write, not ended')
    if (!checkSignedBy(e, bytesOf(key.signing)!)) return refuse('signature', 'the key it names did not sign it')
    if (e.fields.time < startOf(body)) return refuse('older', 'dated before the folder started again')
    const heldBytes = this.store.atPath(folder, path)
    if (heldBytes && !isNewer(e, readEntry(heldBytes))) return refuse('older', 'a newer version is already here')
    const take = this.hooks.entry({ entry: e, size, ...(heldBytes && { replaces: heldBytes.length }), joining: false }, payment)
    if (!take.take) return refuse('refused', take.reason)
    this.store.takeEntry(e)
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
      // Written; now, in one transaction, still named, then the hook, then kept: else deleted.
      const answer = this.store.tx((): Answer => {
        const names = this.store.names(sha256)
        let out: Answer
        if (!names.length) out = { ok: false, error: 'unnamed', message: 'no current entry or item here names these bytes' }
        else if (!names.some((n) => n.type === type && n.size === size)) out = { ok: false, error: 'shape', message: 'no current entry or item here names these bytes with this type and size' }
        else {
          const take = this.hooks.file({ sha256, type, size, ...this.store.namedBy(sha256) }, payment)
          out = take.take ? { ok: true } : { ok: false, error: 'refused', message: take.reason }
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
    const hash = sha256Hex(item.bytes)
    const number = this.store.itemNumber(hash)
    if (number !== undefined) return { number, ok: true, message: 'already here' }
    const take = this.hooks.item({ item, size: bytes.length }, payment)
    if (!take.take) return { ok: false, error: 'refused', message: take.reason }
    return { number: this.store.addItem(item, hash, now), ok: true }
  }

  // ------------------------------------------------------------------------------------------
  // Knocks and flags: Taking a knock in, Raising a flag, Listing and removing knocks.

  /** Knocks back to back, as a request carries them. Throws HostError `shape` where the blocks do not add up. */
  leaveKnocks(bytes: Uint8Array, payment?: string): Result[] {
    const units = splitUnits(bytes, 2)
    if (units.length > this.choices.maxBatch) return [{ i: 0, ok: false, error: 'batch', message: `at most ${this.choices.maxBatch} knocks a request` }]
    const now = this.now()
    return this.store.tx(() => units.map((one, i) => ({ i, ...this.leaveKnock(one, now, payment) })))
  }

  private leaveKnock(bytes: Uint8Array, now: number, payment?: string): Answer {
    if (bytes.length > this.choices.maxKnock) return { ok: false, error: 'size', message: `larger than the ${this.choices.maxKnock} bytes this host takes` }
    let k: Knock
    try {
      k = readKnock(bytes)
    } catch (err) {
      return refusal(err)
    }
    const { to, knock: id, count } = k.fields
    const profile = this.store.profile(to)?.entry
    if (!profile || !hostsOf(profile.fields.body).includes(this.origin)) return { ok: false, error: 'elsewhere', message: profile ? "the folder's profile entry here does not name this host" : 'no profile entry for this folder here' }
    const listed = knockOf(profile.fields.body)
    if (listed?.key === undefined) return { ok: false, error: 'closed', message: 'the folder takes no knocks: its profile entry lists no knock key' }
    if (this.store.isClosed(to, id)) return { ok: false, error: 'closed', message: 'this knock id was removed here' }
    if (this.store.hasKnock(to, id)) return { ok: true, message: 'already here' }
    if (count !== listed.count) return { ok: false, error: 'count', message: `the profile entry here lists knock key ${listed.count}` }
    const take = this.hooks.knock({ knock: k, size: bytes.length }, payment)
    if (!take.take) return { ok: false, error: 'refused', message: take.reason }
    this.store.addKnock(k, now)
    return { ok: true }
  }

  /** Flags, as a request lists them: each raised on the knock it names, which moves to the end of its folder's list. */
  raiseFlags(flags: unknown[]): Result[] {
    const now = this.now()
    return this.store.tx(() =>
      flags.map((flag, i): Result => {
        try {
          checkFlag(flag)
        } catch (err) {
          return { i, ...refusal(err) }
        }
        if (this.store.isClosed(flag.to, flag.knock)) return { i, ok: false, error: 'closed', message: 'this knock id was removed here' }
        if (!this.store.hasKnock(flag.to, flag.knock)) return { i, ok: false, error: 'unknown', message: 'no knock with this id for this folder here' }
        this.store.raise(flag.to, flag.knock, now)
        return { i, ok: true }
      }),
    )
  }

  /**
   * A signed list or remove request, checked in the host API's order: its fields, then its time,
   * then the folder's profile entry here, the key it lists, and the signature. The request, or why not.
   */
  knocksRequest(bytes: Uint8Array, request: 'list' | 'remove'): { value: KnocksRequestFields } | Answer {
    let r: ReturnType<typeof readKnocksRequest>
    try {
      r = readKnocksRequest(bytes)
    } catch (err) {
      return refusal(err)
    }
    const { value } = r
    if (value.request !== request) return { ok: false, error: 'shape', message: `this takes a ${request} request` }
    if (Math.abs(value.time - this.now()) > REQUEST_WINDOW_MS) return { ok: false, error: 'time', message: 'dated more than ten minutes from this host’s clock' }
    const profile = this.store.profile(value.folder)?.entry
    if (!profile) return { ok: false, error: 'elsewhere', message: 'no profile entry for this folder here' }
    const key = keysOf(profile.fields.body).find((k) => k.id === value.key && k.rights.includes('read-conversations'))
    if (!key || key.end !== undefined) return { ok: false, error: 'unlisted', message: 'the profile entry here lists no such key with read-conversations, not ended' }
    let signed = false
    try {
      signed = check(bytesOf(key.signing)!, r.signed, r.signature)
    } catch {
      // Not a full signature.
    }
    if (!signed) return { ok: false, error: 'signature', message: 'the key it names did not sign it' }
    return r
  }

  // ------------------------------------------------------------------------------------------
  // HTTP

  /** Listen on loopback, or on every address when `everywhere`, as a service does. */
  async listen(port = 0, everywhere = false): Promise<string> {
    await this.files.tidy()
    this.store.recover()
    await this.sweep()
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS)
    this.timer.unref()
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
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
    if (this.server) {
      this.server.closeAllConnections()
      await new Promise<void>((resolve) => this.server!.close(() => resolve()))
    }
    await this.idle()
    this.store.close()
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = URL.parse(req.url ?? '/', 'http://host.invalid')
    if (!url) return void res.writeHead(400, CORS).end()
    if (url.pathname === '/' && req.method === 'GET') return void res.writeHead(200, { ...CORS, 'content-type': 'text/plain; charset=utf-8' }).end(ABOUT)
    const file = FILE_PATH.exec(url.pathname)?.[1]
    const methods = file ? ['GET', 'PUT'] : (ROUTES[url.pathname] ?? [])
    if (!methods.length) return void res.writeHead(404, CORS).end()
    if (req.method === 'OPTIONS') return void res.writeHead(204, { ...CORS, ...PREFLIGHT, 'access-control-allow-methods': methods.join(', ') }).end()
    if (!methods.includes(req.method ?? '')) return void res.writeHead(405, { ...CORS, allow: methods.join(', ') }).end()
    const payment = req.headers['forest-payment'] as string | undefined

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
      const body = await readBody(req, Math.min(ask.read, this.choices.maxFile))
      if (!body) return ask.read > this.choices.maxFile ? unread(res, 413) : unread(res, 400, { ok: false, error: 'shape', message: 'longer than any size named for these bytes' })
      const answer = await this.upload(file, type, body, payment)
      return sendJson(res, answer.ok ? 200 : 400, answer)
    }

    const body = await readBody(req, LIMIT[url.pathname]!(this.choices))
    if (!body) return unread(res, 413)
    const after = afterOf(url)
    if (after === undefined) return void res.writeHead(400, CORS).end()
    if (req.method === 'GET') {
      const page = this.store.entries(after, this.limits)
      return sendPage(res, page.cursor, page.entries)
    }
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
        return sendPage(res, page.cursor, page.items.map((h) => concat(hostBlock({ number: h.number, time: h.time }), h.bytes)))
      }
      case '/v1/knocks/list': {
        const r = this.knocksRequest(body, 'list')
        if (!('value' in r)) return sendJson(res, 400, r)
        const page = this.store.knocks(r.value.folder, after, this.limits)
        // A knock taken after the cursor whole; one only flagged after it, its flag alone.
        const one = (h: (typeof page.knocks)[number]) =>
          h.taken > after ? concat(hostBlock({ time: h.time, ...(h.flag !== null && { flag: h.flag }) }), h.bytes) : concat(hostBlock({ knock: h.knock, flag: h.flag! }), u32(0), u32(0))
        return sendPage(res, page.cursor, page.knocks.map(one))
      }
      case '/v1/knocks/remove': {
        const r = this.knocksRequest(body, 'remove')
        if (!('value' in r)) return sendJson(res, 400, r)
        this.store.removeKnock(r.value.folder, r.value.knock!)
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

/** The most bytes each path reads in a request's body. */
const LIMIT: { [path: string]: (c: Choices) => number } = {
  '/v1/entries': (c) => c.maxRequest,
  '/v1/items': (c) => c.maxRequest,
  '/v1/knocks': (c) => c.maxRequest,
  '/v1/flags': (c) => c.maxFlags,
  '/v1/folder': (c) => c.maxAsk,
  '/v1/conversation': (c) => c.maxAsk,
  '/v1/knocks/list': (c) => c.maxAsk,
  '/v1/knocks/remove': (c) => c.maxAsk,
}

/** Any page may read anything here, so an app in a browser can: a host has no login and no cookie. */
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'forest-cursor' }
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

/** The first block of an item or a knock on a page: the host's own text. */
function hostBlock(value: { [key: string]: number | string }): Uint8Array {
  return blocks(utf8(canonical(value)))
}

function sendPage(res: ServerResponse, cursor: number, parts: Uint8Array[]) {
  res.writeHead(200, { ...CORS, 'content-type': 'application/octet-stream', 'forest-cursor': String(cursor) }).end(Buffer.concat(parts))
}

function sendJson(res: ServerResponse, status: number, value: object) {
  res.writeHead(status, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(value))
}

/** An answer before the body is read, or after it was cut off: the connection closes, so what is left is never read. */
function unread(res: ServerResponse, status: number, value?: object) {
  const headers = { ...CORS, connection: 'close', ...(value && { 'content-type': 'application/json' }) }
  res.writeHead(status, headers).end(value && JSON.stringify(value))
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
 * The one thing it logs: a request it failed on (500), by its path and the error's message, with
 * any folder id, address, knock id or key id in them taken out. No query, no body, no network address.
 */
export function logFailure(path: string, err: unknown): void {
  const text = `500 ${path}: ${err instanceof Error ? err.message : String(err)}`
  console.error(text.replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, '…').replace(/\b[0-9a-f]{32,}\b/g, '…'))
}
