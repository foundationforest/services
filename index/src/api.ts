// What the index answers: JSON, to GET and HEAD, to anyone (CORS `*`), with no sign-up and nothing
// logged of a request. The README's Its API gives each route's answer (test/readme.test.ts holds ROUTES to
// it). An id goes in the path, so a link can name it; what is asked about is public anyway.
//
// Errors are `{ error }`: 400 `bad_request`, 404 `unknown` (a route or an id it does not hold), 405
// `method`, and 500 `failed`, a failure of its own, logged with its route and never with the id
// asked.

import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { idBytesOf } from '@foundationforest/hosts'
import { profileIdNumber } from '@foundationforest/keys'
import { CHOICES } from './choices.ts'
import type { Index } from './index.ts'
import { KEPT, PROOFS } from './paths.ts'
import type { Row } from './store.ts'

export const ROUTES = ['GET /', 'GET /v1/folders/<folder id>', 'GET /v1/profiles/<profile id>', 'GET /v1/seen?after=<n>'] as const

/** What GET / says it is: true of any copy, whoever runs it. */
const ABOUT = 'A Forest index: it reads the hosts it lists, checks every entry and verification proof itself, and says which folders count, by profile id, at /v1/. Its code: https://github.com/foundationforest/services/tree/main/index'

const HEADERS = { 'access-control-allow-origin': '*', 'content-type': 'application/json; charset=utf-8' }

type Answer = { status: number; body: unknown }
const ok = (body: unknown): Answer => ({ status: 200, body })
const fail = (status: number, error: string): Answer => ({ status, body: { error } })

export function serve(index: Index): Server {
  return createServer((req, res) => answer(index, req, res))
}

function answer(index: Index, req: IncomingMessage, res: ServerResponse): void {
  const url = URL.parse(req.url ?? '/', 'http://index.invalid')
  let route = '?'
  let out: Answer
  try {
    if (!url) out = fail(400, 'bad_request')
    else {
      const [, kind, id, more] = /^\/v1\/(folders|profiles|seen)(?:\/([^/]*))?(\/.*)?$/.exec(url.pathname) ?? []
      route = url.pathname === '/' ? '/' : kind ? `/v1/${kind}` : '?'
      const known = route === '/' || (route !== '?' && more === undefined && (kind === 'seen') === (id === undefined))
      if (!known) out = fail(404, 'unknown')
      else if (req.method !== 'GET' && req.method !== 'HEAD') out = fail(405, 'method')
      else if (route === '/') out = ok(about(index))
      else if (kind === 'folders') out = folder(index, id!)
      else if (kind === 'profiles') out = profile(index, id!)
      else out = seen(index, url.searchParams)
    }
  } catch (err) {
    index.log(`500 ${req.method} ${route}: ${(err as Error).stack ?? String(err)}`)
    out = fail(500, 'failed')
  }
  res.writeHead(out.status, out.status === 405 ? { ...HEADERS, allow: 'GET, HEAD' } : HEADERS).end(JSON.stringify(out.body))
}

const count = (index: Index, sql: string) => Number(index.store.get(sql)!.n)

function about(index: Index) {
  const hosts = index.store.all('SELECT host, cursor, read, failed FROM hosts ORDER BY host')
  return {
    about: ABOUT,
    url: index.url,
    hosts: index.lists.hosts.map((h) => {
      const r = hosts.find((row) => row.host === h)!
      return { host: h, cursor: Number(r.cursor), read: num(r.read), failed: r.failed ?? null }
    }),
    verifiers: index.lists.verifiers,
    paths: KEPT,
    readSeconds: index.readSeconds,
    folders: count(index, 'SELECT count(*) AS n FROM folders'),
    counted: count(index, 'SELECT count(*) AS n FROM folders WHERE counts = 1'),
    profileIds: count(index, 'SELECT count(DISTINCT profile_id) AS n FROM folders WHERE counts = 1'),
  }
}

const num = (v: Row[string] | undefined): number | null => (v === null || v === undefined ? null : Number(v))

function folder(index: Index, id: string): Answer {
  if (!idBytesOf(id)) return fail(400, 'bad_request')
  const f = index.store.get('SELECT * FROM folders WHERE folder = ?', id)
  if (!f) return fail(404, 'unknown')
  const proofs = index.store.all('SELECT * FROM proofs WHERE folder = ? ORDER BY path', id)
  return ok({
    folder: id,
    counts: f.counts === 1,
    why: f.why ?? null,
    profileId: f.profile_id ?? null,
    profile: f.profile === null ? null : { entry: f.profile, time: num(f.time), label: f.label ?? null, hosts: JSON.parse(String(f.hosts)) as string[] },
    proofs: proofs.map((p) => ({
      key: String(p.path).slice(PROOFS.length),
      entry: p.entry,
      time: num(p.time),
      name: p.name ?? null,
      profileId: p.profile_id ?? null,
      seen: num(p.seen),
      why: p.why ?? null,
    })),
    ignored: JSON.parse(String(f.ignored)) as unknown[],
  })
}

function profile(index: Index, id: string): Answer {
  try {
    profileIdNumber(id)
  } catch {
    return fail(400, 'bad_request')
  }
  const folders = index.store.all(
    `SELECT folders.folder, folders.counts, folders.why FROM folders
     WHERE folders.folder IN (SELECT folder FROM proofs WHERE profile_id = ? AND why IS NULL) ORDER BY folders.folder`,
    id,
  )
  if (!folders.length) return fail(404, 'unknown')
  const list = folders.map((f) => ({ folder: f.folder, counts: f.counts === 1, why: f.why ?? null }))
  return ok({ profileId: id, counts: list.some((f) => f.counts), folders: list })
}

function seen(index: Index, query: URLSearchParams): Answer {
  const text = query.get('after') ?? '0'
  if (!/^(0|[1-9][0-9]{0,15})$/.test(text) || !Number.isSafeInteger(Number(text))) return fail(400, 'bad_request')
  const after = Number(text)
  const rows = index.store.all('SELECT n, key, profile_id, first FROM seen WHERE n > ? ORDER BY n LIMIT ?', after, CHOICES.seenPage)
  return ok({
    seen: rows.map((r) => ({ key: r.key, profileId: r.profile_id, first: Number(r.first) })),
    cursor: rows.length ? Number(rows.at(-1)!.n) : after,
  })
}
