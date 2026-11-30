// The foundation's host: the host API (plug.ts, over storage.ts), run with this service's choices.
// It takes anyone's entries, inbox entries and the files a current entry names, as the standard's
// host API says; every number it uses is in `choice` below, in plug.ts's defaults, or a setting,
// and README.md says each in words.
//
// Around the host API, one thing only: a front that answers `GET /` with one line saying what this
// is, sells and takes credits (credits.ts), turns the morning email on and off (email.ts) when it
// has Resend's key, and hands every other request, untouched, to the host API, in the same process:
// one server, on one port.
//
// Every write is paid for in credits, from its folder's balance here, at the price of what it
// stores: the host API asks this host's choices (`entryChoice`, `fileChoice`, `inboxChoice`). An
// entry is claimed by its id as its price is taken, so two copies pay once. A file's bytes are
// stored first: their price is reserved on a folder whose current entry names them, then taken once
// the host API answers that it stored them, or released; the front stores one upload of the same
// bytes at a time. The host API asks about a folder's first profile entry, so joining costs a
// write, and never about a later one, so leaving and updating are free. An inbox entry is paid like
// an entry, by its bytes, from the balance of the folder its request's payment names, signed over
// its id by that folder's key; nothing goes to the recipient. Reads are free.
//
// Taking your own things down is free: a null body over a live entry costs nothing. A null body
// where nothing stands is a write like any other.
//
// Where it keeps things is storage.ts's: a data directory (DATA_DIR) with a SQLite file per folder,
// and the files on disk there or in an S3-compatible bucket (FILES=s3). The credits keep their own
// file and their key in DATA_DIR/credits.

import { mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { canDo, encodeEntry, encodeInbox, entryId, inboxId, unsignedOf } from '@foundationforest/folders'

import { PAYMENT_HEADER, challengeOf } from '../credits/credit.ts'
import { keyAt, refuse } from '../credits/seller.ts'

import { type Answer, BALANCE_PATH, BUY_PATH, Credits, DIRECTORY_PATH, SPEND_PATH, millionthsOf } from './credits.ts'
import { Email, type EmailConfig, ID, STOPPED_PAGE, STOP_PAGE } from './email.ts'
import { type EntryChoice, type FileChoice, type FileDriver, Host, type HostOptions, type InboxChoice, defaultFileChoice, logFailure } from './plug.ts'

/** What `GET /` says: what this is, for anyone who opens it. */
export const LABEL =
  'A Forest host, run by the Forest Foundation: the code and the choices in foundationforest/services, ' +
  'host/README.md. Anyone can write here, paying in credits.\n'

/** This host's choices: each number the host API takes as an option. */
export const choice = {
  /** Days an entry that stopped being current or counting, an inbox entry, and a file no current entry names are kept. */
  keepDays: 30,
  /** Lines one request may carry. */
  maxBatch: 100,
  /** Lines one page holds at most. */
  maxPageLines: 1000,
  /** Bytes one page holds at most, though always one line. */
  maxPageBytes: 4 * 1024 * 1024,
  /** The largest file it takes. Its types are the host API's default: png, jpeg, mp4 and a locked file's. */
  maxFileBytes: 50_000_000,
  /**
   * The largest entry it takes, as large as a file: each write is paid by the byte, so its size
   * needs no other cap. Inbox entries stay the host API's 65,536 bytes: a message, which anyone
   * leaves in anyone's folder.
   */
  maxEntryBytes: 50_000_000,
} as const satisfies HostOptions

export type Config = {
  /** The data directory: the host API's storage, and the credits' file and key in `credits/`. */
  dir: string
  /** Where file bytes go: disk in `dir`, or a bucket. */
  files: FileDriver
  port: number
  /** Its public origin, `https://host`: the name its credits carry, and that a ticket names. */
  origin: string
  /** One credit's price, in US cents. */
  priceCents: number
  /** The most credits one buy may ask for. */
  maxBuy: number
  /** The sponsors whose tickets pay for a buy here, by address. */
  sponsors: string[]
  /** What a kilobyte costs, in credits as decimal text: `entry` on the disk, `file` in the bucket. */
  rates: { entry: string; file: string }
  /** The morning email, with Resend's key; none without it. */
  email?: EmailConfig
}

/** The bucket's settings, with FILES=s3; the first four are needed. */
const BUCKET_NEEDED = ['FILES_ENDPOINT', 'FILES_BUCKET', 'FILES_ACCESS_KEY_ID', 'FILES_SECRET_ACCESS_KEY']

function fileDriver(env: Record<string, string | undefined>): FileDriver {
  const kind = env.FILES || 'disk'
  if (kind === 'disk') return { kind: 'disk' }
  if (kind !== 's3') throw new Error('FILES is disk or s3')
  const missing = BUCKET_NEEDED.filter((name) => !env[name])
  if (missing.length) throw new Error(`FILES=s3 needs ${BUCKET_NEEDED.join(', ')}; missing: ${missing.join(', ')}`)
  new URL(env.FILES_ENDPOINT!)
  const style = env.FILES_STYLE || undefined
  if (style !== undefined && style !== 'path' && style !== 'virtual') throw new Error('FILES_STYLE is path or virtual')
  return {
    kind: 's3',
    endpoint: env.FILES_ENDPOINT!,
    bucket: env.FILES_BUCKET!,
    accessKeyId: env.FILES_ACCESS_KEY_ID!,
    secretAccessKey: env.FILES_SECRET_ACCESS_KEY!,
    // storage.ts signs with whatever region it is given, `auto` included; us-east-1 when none.
    ...(env.FILES_REGION && { region: env.FILES_REGION }),
    ...(style && { style }),
  }
}

function whole(name: string, value: string, least = 0): number {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < least) throw new Error(`${name} must be a whole number of at least ${least}`)
  return n
}

/** Reads the settings README.md lists. */
export function readConfig(env: Record<string, string | undefined> = process.env): Config {
  const dir = env.DATA_DIR?.trim()
  if (!dir) throw new Error('DATA_DIR is needed: where the folders, the credits and their key are kept')
  const origin = env.PUBLIC_ORIGIN?.trim() ?? ''
  if (!URL.canParse(origin) || new URL(origin).origin !== origin) throw new Error('PUBLIC_ORIGIN is needed, an origin: https://host')
  try {
    challengeOf(origin)
  } catch {
    throw new Error('PUBLIC_ORIGIN is https, or http only on loopback')
  }
  const rates = { entry: (env.ENTRY_PER_KB || '0.003').trim(), file: (env.FILE_PER_KB || '0.00031').trim() }
  millionthsOf('ENTRY_PER_KB', rates.entry)
  millionthsOf('FILE_PER_KB', rates.file)
  return {
    ...emailConfig(env),
    dir,
    files: fileDriver(env),
    port: whole('PORT', env.PORT || '8080'),
    origin,
    priceCents: whole('CREDIT_PRICE_CENTS', env.CREDIT_PRICE_CENTS || '1', 1),
    maxBuy: whole('MAX_BUY', env.MAX_BUY || '1000', 1),
    sponsors: (env.SPONSORS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    rates,
  }
}

/** The morning email's settings: none without RESEND_API_KEY. Neither error quotes the key. */
function emailConfig(env: Record<string, string | undefined>): { email?: EmailConfig } {
  const key = env.RESEND_API_KEY?.trim()
  if (!key) return {}
  if (!/^re_\S+$/.test(key)) throw new Error('RESEND_API_KEY is a Resend API key: re_…')
  const app = (env.APP_URL || 'https://app.forest.foundation').trim()
  if (!URL.canParse(app) || !['https:', 'http:'].includes(new URL(app).protocol)) throw new Error('APP_URL is the app’s address: https://…')
  return { email: { key, from: (env.EMAIL_FROM || 'Forest <notify@forest.foundation>').trim(), app } }
}

/**
 * An entry's price, from its own folder's balance: its canonical bytes, kept on the disk. The host
 * API asks about a folder's first profile entry too, so it is priced like any. A null body over a
 * live entry takes it down, for free. `host` is the host API the entry is going into, for what
 * stands there.
 */
export function paidEntries(credits: Credits, host: () => Host): EntryChoice {
  return (entry) => {
    if (entry.body === null && host().view(entry.profile).current.get(entry.path)?.entry.body) return null
    return credits.charge(entry.profile, credits.entryPrice(Buffer.byteLength(encodeEntry(entry))), entryId(unsignedOf(entry)))
  }
}

/**
 * An inbox entry's price, kept on the disk, from the balance of the folder its line's payment names:
 * the request's payment is `balance <folder>.<key>.<signature> …`, one for each line in order, each
 * signed over that line's inbox entry's id. No inbox entry's id is kept, as an entry's is: the host
 * API refuses one already here (`duplicate`) before it asks, and this choice never waits, so no
 * other request is taken between that check and the store, and an inbox entry here is paid once.
 */
export function paidInbox(credits: Credits): InboxChoice {
  return (entry, _stored, { payment, line }) => {
    const [kind, ...list] = (payment ?? '').trim().split(/ +/)
    return credits.inbox(kind === 'balance' ? list[line] : undefined, inboxId(entry), credits.entryPrice(Buffer.byteLength(encodeInbox(entry))))
  }
}

/**
 * A file's bytes, paid for once stored: the host API's own types, then their price, kept in the
 * bucket, reserved on the first of the folders naming them that can pay it, the newest naming entry
 * first: the folder whose app is uploading, almost always. The front takes it once they are stored,
 * or releases it.
 */
export function paidFiles(credits: Credits): FileChoice {
  return async (file, folders) => {
    const refused = await defaultFileChoice(file, folders)
    if (refused) return refused
    let first: string | null = null
    for (const { folder } of folders) {
      const short = credits.reserve(file.sha256, folder, credits.filePrice(file.size))
      if (!short) return null
      first ??= short
    }
    return first
  }
}

/**
 * The host API, with a file's price settled from what the host API answers as it stores the bytes:
 * its handler stores them through `putFile`, so this one is the one it calls. One upload of the
 * same bytes is stored at a time, so a second finds them stored and pays nothing. The price
 * paidFiles reserved is taken once the host API answers that it stored them (`ok` and no message),
 * or released on any other answer, or when storing them fails.
 */
class PaidHost extends Host {
  readonly #credits: Credits
  /** The last upload of each bytes' name still storing. */
  readonly #storing = new Map<string, Promise<unknown>>()

  constructor(credits: Credits, options: HostOptions) {
    super(options)
    this.#credits = credits
  }

  override putFile(name: string, type: string, bytes: Uint8Array) {
    const answered = (this.#storing.get(name) ?? Promise.resolve()).then(async () => {
      try {
        const answer = await super.putFile(name, type, bytes)
        this.#credits.settle(name, answer.ok && answer.message === undefined)
        return answer
      } catch (err) {
        this.#credits.settle(name, false)
        throw err
      }
    })
    // The next upload of these bytes waits for this one, whatever it came to.
    const done = answered.catch(() => {})
    this.#storing.set(name, done)
    void done.then(() => {
      if (this.#storing.get(name) === done) this.#storing.delete(name)
    })
    return answered
  }
}

export type RunningHost = {
  url: string
  host: Host
  credits: Credits
  /** The morning email, when it has Resend's key. */
  email?: Email
  server: Server
  close(): Promise<void>
}

/** A credit route's body read whole: a buy of the most credits is a little over 260 bytes each. */
const MAX_CREDIT_BODY = 512 * 1024
/** An email route's body read whole: the most profiles, each signed, are under 10 KB. */
const MAX_EMAIL_BODY = 64 * 1024
const CORS = { 'access-control-allow-origin': '*' }

function send(res: ServerResponse, answered: Answer): void {
  const body = answered.body instanceof Uint8Array ? answered.body : JSON.stringify(answered.body)
  res.writeHead(answered.status, { ...CORS, 'content-type': answered.type ?? 'application/json' }).end(body)
}

async function readBytes(req: IncomingMessage, max = MAX_CREDIT_BODY): Promise<Uint8Array | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > max) return undefined
    chunks.push(chunk as Buffer)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

/** The credit routes (credits.ts); false for any other path, which goes to the host API. */
function creditRoute(credits: Credits, path: string, req: IncomingMessage, res: ServerResponse): boolean {
  const routes = [DIRECTORY_PATH, BUY_PATH, SPEND_PATH]
  if (!routes.includes(path) && !path.startsWith(BALANCE_PATH)) return false
  if (req.method === 'OPTIONS') {
    req.resume()
    res.writeHead(204, { ...CORS, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': `content-type, ${PAYMENT_HEADER}`, 'access-control-max-age': '86400' }).end()
    return true
  }
  if (req.method === 'GET' && path === DIRECTORY_PATH) {
    req.resume()
    send(res, { status: 200, body: credits.directory(), type: 'application/private-token-issuer-directory' })
    return true
  }
  if (req.method === 'GET' && path.startsWith(BALANCE_PATH)) {
    req.resume()
    send(res, credits.balanceOf(path.slice(BALANCE_PATH.length)))
    return true
  }
  if (req.method !== 'POST' || (path !== BUY_PATH && path !== SPEND_PATH)) {
    req.resume()
    send(res, refuse('method', 405))
    return true
  }
  readBytes(req)
    .then(async (bytes) => {
      if (!bytes) return send(res, refuse('too_big', 413))
      if (path === BUY_PATH) return send(res, await credits.seller.collect(bytes, req.headers[PAYMENT_HEADER] as string | undefined))
      let body: unknown
      try {
        body = JSON.parse(Buffer.from(bytes).toString('utf8'))
      } catch {
        body = undefined
      }
      send(res, await credits.spend(body))
    })
    .catch((err: unknown) => {
      // A request dropped while it arrived gets no 500, so it logs none.
      if (!res.headersSent && !res.destroyed) {
        logFailure(path, err)
        res.writeHead(500, CORS)
      }
      res.end()
    })
  return true
}

const EMAIL_STOP = /^\/email\/stop\/([^/]+)$/
const EMAIL_CHANGE = /^\/email\/([^/]+)$/

/** A JSON body, or undefined for one that is not. */
function jsonOf(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    return undefined
  }
}

/**
 * The email routes (email.ts), with the morning email on; false for any other path, which goes to
 * the host API. The stop link's GET only shows its button: a mail scanner opens every link in an
 * email, and stops nothing. An email address is only ever in a body, never in a path, which front
 * doors log.
 */
function emailRoute(email: Email | undefined, path: string, req: IncomingMessage, res: ServerResponse): boolean {
  const stop = EMAIL_STOP.exec(path)?.[1]
  const change = stop === undefined && path !== '/email/confirm' ? EMAIL_CHANGE.exec(path)?.[1] : undefined
  if (!email || (path !== '/email' && path !== '/email/confirm' && !(stop ?? change)?.match(ID))) return false
  if (req.method === 'OPTIONS') {
    req.resume()
    res.writeHead(204, { ...CORS, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' }).end()
    return true
  }
  if (stop && (req.method === 'GET' || req.method === 'POST')) {
    req.resume()
    if (req.method === 'POST') email.stop(stop)
    send(res, req.method === 'GET' ? STOP_PAGE : STOPPED_PAGE)
    return true
  }
  if (req.method !== 'POST' || stop) {
    req.resume()
    send(res, refuse('method', 405))
    return true
  }
  readBytes(req, MAX_EMAIL_BODY)
    .then(async (bytes) => {
      if (!bytes) return send(res, refuse('too_big', 413))
      const body = jsonOf(bytes)
      send(res, path === '/email' ? await email.on(body) : path === '/email/confirm' ? email.confirm(body) : email.change(change!, body))
    })
    .catch((err: unknown) => {
      if (!res.headersSent && !res.destroyed) {
        // The id is the key to that email address's emails: never in the log.
        logFailure(change ? '/email/<id>' : path, err)
        res.writeHead(500, CORS)
      }
      res.end()
    })
  return true
}

/**
 * The whole host. `test`, for tests only: a clock the host API and the morning email share, whose
 * mornings the test runs itself (`email.morning()`), and a stand-in Resend.
 */
export async function startHost(config: Config, test: { now?: () => number; resendUrl?: string } = {}): Promise<RunningHost> {
  const creditsDir = join(config.dir, 'credits')
  mkdirSync(creditsDir, { recursive: true })
  const creditKey = await keyAt(join(creditsDir, 'key.der'))
  // A buy, or an inbox entry, is paid from a folder's balance by its main key, or by an access key
  // its profile entry here lists with message and no until: the switch that lets a key send
  // messages for it.
  const keyCounts = (folder: string, key: string) => key === folder || canDo(host.view(folder).current.get('profile')?.entry.body, key, 'message')
  const credits = new Credits(creditsDir, { origin: config.origin, creditKey, priceCents: config.priceCents, maxBuy: config.maxBuy, sponsors: config.sponsors, rates: config.rates, keyCounts })
  const host: Host = new PaidHost(credits, {
    dir: config.dir,
    files: config.files,
    ...(test.now && { now: test.now }),
    ...choice,
    entryChoice: paidEntries(credits, () => host),
    fileChoice: paidFiles(credits),
    inboxChoice: paidInbox(credits),
  })
  const email = config.email && new Email({ ...config.email, dir: join(config.dir, 'email'), origin: config.origin, host, now: test.now, resendUrl: test.resendUrl })

  // The host API's own server options, its request timeout among them, for every request here.
  const server = createServer(host.serverOptions(), (req, res) => {
    // A URL no URL parser reads (`//`, `/\`) is refused here: thrown in this handler, it would stop
    // the process.
    const path = URL.parse(req.url ?? '/', 'http://host.invalid')?.pathname
    if (path === undefined) {
      req.resume()
      return void res.writeHead(400, CORS).end()
    }
    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      req.resume()
      res.writeHead(200, { ...CORS, 'content-type': 'text/plain; charset=utf-8' })
      return void res.end(req.method === 'HEAD' ? undefined : LABEL)
    }
    if (creditRoute(credits, path, req, res)) return
    if (emailRoute(email, path, req, res)) return
    void host.serve(req, res)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, resolve)
  })
  host.pruneEveryHour()
  // A test's clock is not the real one, so a test runs its own mornings.
  if (!test.now) email?.everyQuarterHour()

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    host,
    credits,
    ...(email && { email }),
    server,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
      email?.close()
      await host.close()
      credits.close()
    },
  }
}
