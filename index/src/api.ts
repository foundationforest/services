// What the index answers: JSON, to GET and HEAD, to anyone (CORS `*`), with no sign-up and nothing
// logged of a request. The README's Its API gives each route's answer (test/readme.test.ts holds ROUTES to
// it). An id goes in the path, so a link can name it; what is asked about is public anyway.
//
// Errors are `{ error }`: 400 `bad_request` (a search's and the place picker's add `why`, the
// parameter and what it takes), 404 `unknown` (a route or an id it does not hold), 405 `method`,
// and 500 `failed`, a failure of its own, logged with its route and never with the id, the search or
// the place's name asked: an error SQLite raises on a search or a place's name is logged by its
// code alone, since its words can quote them.

import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { idBytesOf } from '@foundationforest/hosts'
import { profileIdNumber } from '@foundationforest/keys'
import type { Index } from './index.ts'
import { captionOf, heldFields, listingAnswer, namer, shapesOf } from './listings.ts'
import { KEPT, LISTINGS, PROOFS, isListing } from './paths.ts'
import { CREDIT, type Places } from './places.ts'
import { parseQuery, search } from './search.ts'
import type { Row } from './store.ts'

export const ROUTES = [
  'GET /',
  'GET /v1/folders/<folder id>',
  'GET /v1/profiles/<profile id>',
  'GET /v1/seen?after=<n>',
  'GET /v1/markets',
  'GET /v1/listings?<filters>',
  'GET /v1/listings/<folder id>/<listing id>',
  'GET /v1/places?q=<words>',
] as const

/**
 * Where it publishes, whole, what it remembers beyond what the hosts serve: the README's promise 2
 * points to this list, so a route that adds to what it remembers is added here.
 */
export const REMEMBERS = ['/v1/seen'] as const

/** What GET / says it is: true of any copy, whoever runs it. */
const ABOUT = 'A Forest index: it reads the hosts it lists, checks every entry and verification proof itself, and says which folders count, by profile id, and which listings are listed, with a search, at /v1/. Its code: https://github.com/foundationforest/services/tree/main/index'

const HEADERS = { 'access-control-allow-origin': '*', 'content-type': 'application/json; charset=utf-8' }

type Answer = { status: number; body: unknown }
const ok = (body: unknown): Answer => ({ status: 200, body })
const fail = (status: number, error: string, why?: string): Answer => ({ status, body: why === undefined ? { error } : { error, why } })

/** Each route by its first segment after /v1/, with how many segments follow it. */
const SEGMENTS: Record<string, number[]> = { folders: [1], profiles: [1], seen: [0], markets: [0], listings: [0, 2], places: [0] }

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
      const [, kind, rest] = /^\/v1\/([a-z]+)((?:\/[^/]*)*)$/.exec(url.pathname) ?? []
      const ids = rest ? rest.slice(1).split('/') : []
      const known = url.pathname === '/' || (kind !== undefined && Object.hasOwn(SEGMENTS, kind) && SEGMENTS[kind]!.includes(ids.length))
      route = url.pathname === '/' ? '/' : known ? `/v1/${kind}` : '?'
      if (!known) out = fail(404, 'unknown')
      else if (req.method !== 'GET' && req.method !== 'HEAD') out = fail(405, 'method')
      else if (route === '/') out = ok(about(index))
      else if (kind === 'folders') out = folder(index, ids[0]!)
      else if (kind === 'profiles') out = profile(index, ids[0]!)
      else if (kind === 'seen') out = seen(index, url.searchParams)
      else if (kind === 'markets') out = ok(markets(index))
      else if (kind === 'places') out = places(index, url.searchParams)
      else if (ids.length) out = listing(index, ids[0]!, ids[1]!)
      else out = listings(index, url.searchParams)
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
    ...shapesOf(index.store),
    paths: KEPT,
    remembers: REMEMBERS,
    readSeconds: index.readSeconds,
    folders: count(index, 'SELECT count(*) AS n FROM folders'),
    counted: count(index, 'SELECT count(*) AS n FROM folders WHERE counts = 1'),
    profileIds: count(index, 'SELECT count(DISTINCT profile_id) AS n FROM folders WHERE counts = 1'),
    listings: count(index, 'SELECT coalesce(sum(listed), 0) AS n FROM tally'),
    places: placesOf(index.places),
  }
}

/** The place file's credit and where it came from: when it was built and each file it was built from, times in ms. */
const placesOf = (places: Places) => {
  const ms = (time: string | null) => {
    const t = time === null ? NaN : Date.parse(time)
    return Number.isNaN(t) ? null : t
  }
  const about = places.about()
  return { credit: CREDIT, built: ms(about.built), sources: about.sources.map((s) => ({ url: s.url, bytes: s.bytes, sha256: s.sha256, modified: ms(s.modified) })), counts: about.counts }
}

const num = (v: Row[string] | undefined): number | null => (v === null || v === undefined ? null : Number(v))

function folder(index: Index, id: string): Answer {
  if (!idBytesOf(id)) return fail(400, 'bad_request')
  const f = index.store.get('SELECT * FROM folders WHERE folder = ?', id)
  // Held but not counted yet: it says so, as every folder it holds can be read here.
  if (!f && index.store.get('SELECT 1 FROM entries WHERE folder = ? LIMIT 1', id))
    return ok({ folder: id, counts: false, why: 'uncounted', profileId: null, profile: null, proofs: [], ignored: [], listings: { listed: 0, notListed: [] } })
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
    listings: {
      listed: Number(index.store.get('SELECT count(*) AS n FROM listings WHERE folder = ? AND listed = 1', id)!.n),
      notListed: index.store
        .all('SELECT id, entry, why, says FROM listings WHERE folder = ? AND listed = 0 ORDER BY id LIMIT ?', id, index.choices.folderListings)
        .map((l) => ({ id: l.id, entry: l.entry, why: l.why, says: l.says ?? null })),
    },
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
  const rows = index.store.all('SELECT n, key, profile_id, first FROM seen WHERE n > ? ORDER BY n LIMIT ?', after, index.choices.seenPage)
  return ok({
    seen: rows.map((r) => ({ key: r.key, profileId: r.profile_id, first: Number(r.first) })),
    cursor: rows.length ? Number(rows.at(-1)!.n) : after,
  })
}

/** The markets at the pinned shapes, as their directory gives them, with how many listings are listed on each side. */
function markets(index: Index) {
  const tally = new Map(index.store.all('SELECT market, side, listed FROM tally').map((r) => [`${r.market} ${r.side}`, Number(r.listed)]))
  return {
    ...shapesOf(index.store),
    markets: index.pinned.shapes.directory.markets.map((m) => ({
      name: m.name,
      summary: m.summary,
      status: m.status,
      icon: m.icon ?? null,
      roles: m.roles.map((r) => ({ role: r.role, listings: r.listings })),
      offers: tally.get(`${m.name} offers`) ?? 0,
      requests: tally.get(`${m.name} requests`) ?? 0,
    })),
  }
}

/** One listing a folder holds, listed or not, by its id. */
function listing(index: Index, folder: string, id: string): Answer {
  if (!idBytesOf(folder) || !isListing(LISTINGS + id)) return fail(400, 'bad_request')
  const row = index.store.get('SELECT * FROM listings WHERE folder = ? AND id = ?', folder, id)
  if (!row) return fail(404, 'unknown')
  return ok(listingAnswer(index.store, row, heldFields(index.store, folder, id, String(row.entry)), index.lists.hosts, namer(index.pinned, index.places)))
}

/**
 * What a search or a place's name asks, answered; an error SQLite raises on it is a 500 logged by
 * its code alone, since its words can quote what was asked.
 */
function asked(index: Index, route: string, answer: () => Answer): Answer {
  try {
    return answer()
  } catch (err) {
    const e = err as { code?: unknown; errcode?: unknown; errstr?: unknown }
    if (e?.code !== 'ERR_SQLITE_ERROR') throw err
    index.log(`500 GET ${route}: SQLite ${String(e.errcode)} ${String(e.errstr)}`)
    return fail(500, 'failed')
  }
}

/** A page of a search, with the place it was asked for and that place's caption. */
function listings(index: Index, params: URLSearchParams): Answer {
  return asked(index, '/v1/listings', () => {
    const q = parseQuery(index.pinned, index.choices, params, index.places)
    if ('why' in q) return fail(400, 'bad_request', q.why)
    const n = namer(index.pinned, index.places)
    const place = q.where?.value as { lat: string; lon: string; radiusKm: number } | undefined
    const where = place ? { lat: place.lat, lon: place.lon, radiusKm: place.radiusKm, caption: q.where!.caption ?? captionOf(n, place) } : null
    return ok({ order: 'newest', where, ...search(index.store, index.pinned, index.choices, q, index.now(), index.lists.hosts, n) })
  })
}

/** The place picker: up to 8 places whose names start with these words, best first, each a place as the shapes write one. */
function places(index: Index, params: URLSearchParams): Answer {
  for (const key of new Set(params.keys())) if (key !== 'q') return fail(400, 'bad_request', `${key}: not a parameter this route takes`)
  const q = params.getAll('q')
  if (q.length !== 1) return fail(400, 'bad_request', q.length ? 'q: given once at most' : "q: the start of a place's name")
  return asked(index, '/v1/places', () =>
    ok({
      places: index.places.find(q[0]!).map((p) => ({ name: p.name, context: p.context, caption: p.caption, country: p.country, lat: String(p.lat), lon: String(p.lon), radiusKm: p.radiusKm })),
    }),
  )
}
