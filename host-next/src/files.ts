// The bytes of files, on a disk or in an S3 bucket, by their SHA-256. Their type is in the
// database (store.ts, `files`), so a disk holds the bytes alone and a bucket is told the type with
// each upload only so its links serve it. Taken from today's host (host/src/storage.ts), with one
// change: a write on disk is durable (the file and its directory synced) before the database names
// it, so a copy of the volume never names bytes it lacks.

import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

const HASH = /^[0-9a-f]{64}$/
/** Milliseconds an S3 request may take. */
const S3_TIMEOUT_MS = 60_000

/** Where the bytes are: a directory, or an S3 bucket. */
export type FilesAt = { kind: 'disk'; dir: string } | ({ kind: 's3' } & S3Options)

export type S3Options = {
  /** The service's origin, such as `https://s3.example.com`. */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** `us-east-1` when not given. */
  region?: string
  /** `path` (endpoint/bucket/key, the default) or `virtual` (bucket.endpoint/key). */
  style?: 'path' | 'virtual'
}

/** How a file is served: its bytes as a stream, or a link to them that works for a while. */
export type Served = { stream: Readable; size: number } | { link: string }

export type Files = {
  put(sha256: string, type: string, bytes: Uint8Array): Promise<void>
  serve(sha256: string, seconds: number): Promise<Served | undefined>
  delete(sha256: string): Promise<void>
  /** Every hash held, for tests and for checking a restored copy. */
  list(): AsyncIterable<string>
  /** At a start: delete what a write cut short left (a disk's temporary files; a bucket keeps no half object). */
  tidy(): Promise<void>
}

export function filesAt(at: FilesAt): Files {
  return at.kind === 's3' ? s3Files(at) : diskFiles(at.dir)
}

const object = (sha256: string) => {
  if (!HASH.test(sha256)) throw new Error('not a SHA-256')
  return sha256
}

// ------------------------------------------------------------------------------------------
// Disk: <dir>/<sha256> holds the bytes. Each is written to a temporary name, synced, renamed, and
// the directory synced, so a reader never sees half a file and a crash never loses one named.

function diskFiles(dir: string): Files {
  let made: Promise<unknown> | undefined
  const ready = () => (made ??= mkdir(dir, { recursive: true }))
  const sync = async (path: string, flags: string) => {
    const handle = await open(path, flags)
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  }
  return {
    async put(sha256, _type, bytes) {
      await ready()
      const file = join(dir, object(sha256))
      const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`
      const handle = await open(temporary, 'w')
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temporary, file)
      await sync(dir, 'r')
    },
    async serve(sha256) {
      // Opened before it is served, so bytes deleted meanwhile are still read whole.
      let handle
      try {
        handle = await open(join(dir, object(sha256)), 'r')
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw err
      }
      const { size } = await handle.stat()
      return { stream: handle.createReadStream(), size }
    },
    async delete(sha256) {
      await rm(join(dir, object(sha256)), { force: true })
    },
    async *list() {
      await ready()
      for (const name of await readdir(dir)) if (HASH.test(name)) yield name
    },
    async tidy() {
      await ready()
      for (const name of await readdir(dir)) if (name.endsWith('.tmp')) await rm(join(dir, name), { force: true })
    },
  }
}

// ------------------------------------------------------------------------------------------
// S3: any S3-compatible service, each request signed with AWS Signature Version 4 by hand.

/** Where an object, or the bucket itself when `key` is empty, lives. */
export function s3Url(options: Pick<S3Options, 'endpoint' | 'bucket' | 'style'>, key: string): URL {
  const endpoint = new URL(options.endpoint)
  if (options.style === 'virtual') return new URL(`${endpoint.protocol}//${options.bucket}.${endpoint.host}/${key}`)
  return new URL(`${endpoint.origin}/${options.bucket}/${key}`)
}

const sha256Hex = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const hmac = (key: Uint8Array | string, data: string) => createHmac('sha256', key).update(data).digest()
/** RFC 3986's unreserved characters stay; everything else is percent-encoded, as SigV4 asks. */
const uriEncode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

type Credentials = Pick<S3Options, 'accessKeyId' | 'secretAccessKey' | 'region'>

/** SigV4's signature of a canonical request, at `amzDate` (`YYYYMMDDTHHMMSSZ`), and the scope it names. */
function sigV4(canonical: string, amzDate: string, credentials: Credentials): { scope: string; signature: string } {
  const region = credentials.region ?? 'us-east-1'
  const day = amzDate.slice(0, 8)
  const scope = `${day}/${region}/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), 's3'), 'aws4_request')
  return { scope, signature: createHmac('sha256', key).update(toSign).digest('hex') }
}

/** A URL's path and query as SigV4 writes them: each segment and each name and value encoded, the query sorted by name. */
function canonicalUrl(url: URL): [path: string, query: string] {
  const path = url.pathname.split('/').map((segment) => uriEncode(decodeURIComponent(segment))).join('/')
  const query = [...url.searchParams].map(([k, v]) => [uriEncode(k), uriEncode(v)]).sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&')
  return [path, query]
}

/**
 * The headers that sign a request: SigV4 over `host`, every header given, and the payload's
 * SHA-256. `amzDate` is `YYYYMMDDTHHMMSSZ`.
 */
export function signS3(request: { method: string; url: URL; headers: Record<string, string>; payloadHash: string; amzDate: string }, credentials: Credentials): Record<string, string> {
  const headers: Record<string, string> = { ...request.headers, host: request.url.host, 'x-amz-content-sha256': request.payloadHash, 'x-amz-date': request.amzDate }
  const names = Object.keys(headers).map((n) => n.toLowerCase()).sort()
  const lower = Object.fromEntries(Object.entries(headers).map(([n, v]) => [n.toLowerCase(), v.trim().replace(/\s+/g, ' ')]))
  const canonical = [request.method, ...canonicalUrl(request.url), ...names.map((n) => `${n}:${lower[n]}`), '', names.join(';'), request.payloadHash].join('\n')
  const { scope, signature } = sigV4(canonical, request.amzDate, credentials)
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }
}

/**
 * A link that GETs an object with no key of its own, for `seconds` from `amzDate`: SigV4 in its
 * query, `host` the one header signed, the payload unsigned, as S3's presigned URLs are.
 */
export function presignS3(request: { url: URL; amzDate: string; seconds: number }, credentials: Credentials): URL {
  const url = new URL(request.url)
  const scope = sigV4('', request.amzDate, credentials).scope
  for (const [name, value] of [['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'], ['X-Amz-Credential', `${credentials.accessKeyId}/${scope}`], ['X-Amz-Date', request.amzDate], ['X-Amz-Expires', String(request.seconds)], ['X-Amz-SignedHeaders', 'host']]) url.searchParams.set(name!, value!)
  const canonical = ['GET', ...canonicalUrl(url), `host:${url.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  url.searchParams.set('X-Amz-Signature', sigV4(canonical, request.amzDate, credentials).signature)
  return url
}

/**
 * The bucket refused a request: its HTTP status, and its error's `Code` as S3 writes one
 * (`AccessDenied`, `SlowDown`), the two things host.ts logs. The rest of its answer, which names the
 * object and so a file's hash, is dropped.
 */
export class BucketUnavailable extends Error {
  readonly status: number
  readonly codes: unknown[]
  constructor(message: string, answer: { status: number; codes: unknown[] }) {
    super(message)
    this.status = answer.status
    this.codes = answer.codes
  }
}

/** Now, as SigV4 writes a time: `YYYYMMDDTHHMMSSZ`. */
const amzNow = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

function s3Files(options: S3Options): Files {
  const send = async (method: string, url: URL, body?: Uint8Array, headers: Record<string, string> = {}) => {
    const signed = signS3({ method, url, headers, payloadHash: sha256Hex(body ?? new Uint8Array()), amzDate: amzNow() }, options)
    delete signed.host
    return fetch(url, { method, headers: signed, ...(body && { body: new Uint8Array(body) }), signal: AbortSignal.timeout(S3_TIMEOUT_MS) })
  }
  const fail = async (what: string, res: Response): Promise<never> => {
    const code = /<Code>([^<]{1,64})<\/Code>/.exec((await res.text()).slice(0, 2000))?.[1]
    throw new BucketUnavailable(`the bucket answered ${res.status} to a ${what}`, { status: res.status, codes: code === undefined ? [] : [code] })
  }
  return {
    async put(sha256, type, bytes) {
      const res = await send('PUT', s3Url(options, object(sha256)), bytes, { 'content-type': type })
      if (!res.ok) await fail('write', res)
      await res.body?.cancel()
    },
    async serve(sha256, seconds) {
      return { link: presignS3({ url: s3Url(options, object(sha256)), amzDate: amzNow(), seconds }, options).href }
    },
    async delete(sha256) {
      const res = await send('DELETE', s3Url(options, object(sha256)))
      if (!res.ok && res.status !== 404) await fail('delete', res)
      await res.body?.cancel()
    },
    async *list() {
      for (let token: string | undefined; ; ) {
        const url = s3Url(options, '')
        url.searchParams.set('list-type', '2')
        if (token !== undefined) url.searchParams.set('continuation-token', token)
        const res = await send('GET', url)
        if (!res.ok) await fail('list', res)
        const xml = await res.text()
        for (const [, key] of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) if (HASH.test(key!)) yield key!
        const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1]
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || next === undefined) return
        token = next.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!)
      }
    },
    async tidy() {},
  }
}
