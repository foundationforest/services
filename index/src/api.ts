// What the index answers: signed lists and JSON, to GET and HEAD, to anyone (CORS `*`), with no sign-up and nothing
// logged of a request; and two pages for a person with a browser, a search and a listing's, drawn from
// the same answers (pages.ts), with GET / a page to a request whose accept names HTML. The README's Its API gives each route's answer (test/readme.test.ts holds ROUTES to
// it). An id goes in the path, so a link can name it; what is asked about is public anyway.
//
// Errors are `{ error }`: 400 `bad_request` (a search's and the place picker's add `why`, the
// parameter and what it takes), 404 `unknown` (a route or an id it does not hold), 405 `method`,
// 503 `not_ready`, and 500 `failed`, a failure of its own, logged with its route and never with the
// id, the search or the place's name asked: an error SQLite raises on a search or a place's name is
// logged by its code alone, since its words can quote them.
//
// The two signed lists are served whole. The others are paged: a folder's reviews, reports and connections by path, `feedbackPage` a page;
// what was said about a profile id, by one, or of a listing, newest first, the cursor
// `<time>.<entry id>`; first seen, links and removed.json's lines in the order made, `seenPage` a
// page. Each row shown costs
// a few lookups by index, so no request holds the index.

import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { setImmediate as turn } from 'node:timers/promises'
import { type Body, idBytesOf, readEntry } from '@foundationforest/hosts'
import { profileIdNumber } from '@foundationforest/keys'
import type { Index } from './index.ts'
import { captionOf, heldFields, listingAnswer, namer, shapesOf } from './listings.ts'
import { KEPT, LISTINGS, PROOFS, isListing } from './paths.ts'
import { CREDIT, type Places } from './places.ts'
import { by } from './publication.ts'
import { loadIcons } from './icons.ts'
import { CSS, FONT, ICON, ICON_180, type ListingShown, NEWEST, type PageContext, type ReviewsShown, type SearchShown, listingPage, notePage, orderOf, pageHeaders, searchPage, searchParams, wantsHtml } from './pages.ts'
import { NO_PLACE, parseQuery, search } from './search.ts'
import type { Row, Store } from './store.ts'

export const ROUTES = [
  'GET /',
  'GET /v1/reports',
  'GET /v1/trust',
  'GET /v1/folders/<folder id>',
  'GET /v1/folders/<folder id>/feedback?after=<path>',
  'GET /v1/profiles/<profile id>',
  'GET /v1/profiles/<profile id>/reviews?after=<cursor>',
  'GET /v1/profiles/<profile id>/connections?after=<cursor>',
  'GET /v1/seen?after=<n>',
  'GET /v1/links?after=<n>',
  'GET /v1/removed?after=<n>',
  'GET /v1/markets',
  'GET /v1/listings?<filters>',
  'GET /v1/listings/<folder id>/<listing id>',
  'GET /v1/listings/<folder id>/<listing id>/reviews?after=<cursor>',
  'GET /v1/places?q=<words>',
  'GET /v1/places/listed?market=<market>',
  'GET /v1/places/cities',
  'GET /listings?<filters>',
  'GET /listings/<folder id>/<listing id>?after=<cursor>',
  'GET /pages.css',
  'GET /figtree.woff2',
  'GET /icon.svg',
  'GET /icon-180.png',
] as const

/**
 * Where it publishes, whole, what it remembers beyond what the hosts serve: the README's promise 2
 * points to this list, so a route that adds to what it remembers is added here.
 */
export const REMEMBERS = ['/v1/seen', '/v1/links', '/v1/reports', '/v1/trust'] as const

/** What GET / says it is: true of any copy, whoever runs it. */
const ABOUT = 'A Forest index: it reads the hosts it lists, checks every entry and verification proof itself, and says which folders count, by profile id, which listings are listed, with a search, which reviews, reports and connections count, and how much trust each profile has. It signs its reports and trust lists at /v1/. Its code: https://github.com/foundationforest/services/tree/main/index'

const HEADERS = { 'access-control-allow-origin': '*', 'content-type': 'application/json; charset=utf-8' }

type Answer = { status: number; body: unknown; arrays?: Record<string, AsyncGenerator<string>>; ignored?: string }

/** The two unbounded JSON answers. Seek the next batch after yielding, never holding
 * a statement or a transaction open for a slow reader. */
async function* array(read: (after: string) => Row[], key: string, show: (row: Row) => unknown) {
  let after = ''
  for (;;) {
    const rows = read(after)
    if (!rows.length) return
    yield (after ? ',' : '') + rows.map((r) => JSON.stringify(show(r))).join(',')
    if (rows.length < 100) return
    after = String(rows.at(-1)![key])
    await turn()
  }
}

async function* json(out: Answer) {
  yield JSON.stringify(out.body).slice(0, -1)
  if (out.ignored) {
    yield ',"ignored":'
    // Already JSON. The ids, paths and reasons here are ASCII.
    for (let i = 0; i < out.ignored.length; i += 65536) {
      yield out.ignored.slice(i, i + 65536)
      if (i + 65536 < out.ignored.length) await turn()
    }
  }
  for (const [name, items] of Object.entries(out.arrays!)) {
    yield `,"${name}":[`
    yield* items
    yield ']'
  }
  yield '}'
}

const ok = (body: unknown): Answer => ({ status: 200, body })
const fail = (status: number, error: string, why?: string): Answer => ({ status, body: why === undefined ? { error } : { error, why } })

/** Each route by its first segment after /v1/, with how many segments follow it, and the last segment's words where a route ends in one. */
const SEGMENTS: Record<string, number[]> = { reports: [0], trust: [0], folders: [1, 2], profiles: [1, 2], seen: [0], links: [0], removed: [0], markets: [0], listings: [0, 2, 3], places: [0, 1] }
const ENDS: Record<string, string[]> = { folders: ['feedback'], profiles: ['reviews', 'connections'], listings: ['reviews'], places: ['listed', 'cities'] }

export function serve(index: Index): Server {
  // The pages' icons, read once: the fixed ones and each market's at the pinned shapes.
  loadIcons(index.pinned.shapes.directory.markets.map((m) => m.icon))
  return createServer((req, res) => answer(index, req, res))
}

function answer(index: Index, req: IncomingMessage, res: ServerResponse): void {
  const url = URL.parse(req.url ?? '/', 'http://index.invalid')
  if (url && answerPage(index, req, res, url)) return
  let route = '?'
  let out: Answer
  try {
    if (!url) out = fail(400, 'bad_request')
    else {
      const [, kind, rest] = /^\/v1\/([a-z]+)((?:\/[^/]*)*)$/.exec(url.pathname) ?? []
      const ids = rest ? rest.slice(1).split('/') : []
      const sized = kind !== undefined && Object.hasOwn(SEGMENTS, kind) && SEGMENTS[kind]!.includes(ids.length)
      // A route of the longest kind ends in one of its words: /reviews, /connections, /feedback, /listed, /cities.
      const end = sized && ids.length === Math.max(...SEGMENTS[kind]!) && ids.length > 0 ? ids.at(-1)! : undefined
      const known = url.pathname === '/' || (sized && (end === undefined || ENDS[kind]!.includes(end)))
      route = url.pathname === '/' ? '/' : known ? `/v1/${kind}${end ? `/${end}` : ''}` : '?'
      const q = url.searchParams
      if (!known) out = fail(404, 'unknown')
      else if (req.method !== 'GET' && req.method !== 'HEAD') out = fail(405, 'method')
      else if (route === '/') out = ok(about(index))
      else if (kind === 'reports' || kind === 'trust') {
        const bytes = index.publication.lists.get(kind)
        if (bytes) {
          res.writeHead(200, { ...HEADERS, 'content-type': 'application/octet-stream', 'content-length': bytes.byteLength })
          res.end(req.method === 'HEAD' ? undefined : bytes)
          return
        }
        out = fail(503, 'not_ready')
      } else if (kind === 'folders') out = end ? folderFeedback(index, ids[0]!, q) : folder(index, ids[0]!)
      else if (kind === 'profiles') out = end === 'reviews' ? profileReviews(index, ids[0]!, q) : end ? profileConnections(index, ids[0]!, q) : profile(index, ids[0]!)
      else if (kind === 'seen') out = seen(index, q)
      else if (kind === 'links') out = links(index, q)
      else if (kind === 'removed') out = removed(index, q)
      else if (kind === 'markets') out = ok(markets(index))
      else if (kind === 'places') out = end === 'cities' ? cities(index, q) : end ? listedPlaces(index, q) : places(index, q)
      else if (end) out = listingReviews(index, ids[0]!, ids[1]!, q)
      else if (ids.length) out = listing(index, ids[0]!, ids[1]!)
      else out = listings(index, q)
    }
  } catch (err) {
    index.log(`500 ${req.method} ${route}: ${(err as Error).stack ?? String(err)}`)
    out = fail(500, 'failed')
  }
  // GET / answers a page or JSON by the request's accept, so a cache keeps the two apart.
  const headers = route === '/' ? { ...HEADERS, vary: 'accept' } : HEADERS
  res.writeHead(out.status, out.status === 405 ? { ...headers, allow: 'GET, HEAD' } : headers)
  if (req.method === 'HEAD') res.end()
  else if (out.arrays) {
    void pipeline(json(out), res).catch((err) => {
      if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE' && err.code !== 'ECONNRESET') index.log(`500 GET ${route}: ${err.code ?? 'stream failed'}`)
    })
  } else res.end(JSON.stringify(out.body))
}

const count = (index: Index, sql: string) => Number(index.store.get(sql)!.n)

function about(index: Index) {
  const totals = index.store.get('SELECT * FROM totals')!
  const state = index.store.get('SELECT time, settled, rounds FROM worked_out')!
  const signings = index.store.all('SELECT kind, time, days, lines FROM signed_lists')
  const signing = (kind: string) => {
    const l = signings.find((r) => r.kind === kind)
    return l ? { time: l.time, days: l.days, lines: l.lines } : null
  }
  const hosts = index.store.all('SELECT host, cursor, read, failed FROM hosts ORDER BY host')
  return {
    about: ABOUT,
    indexKey: index.publication.key,
    numbers: state.time === null ? null : { time: state.time, settled: state.settled === 1, rounds: state.rounds },
    signings: { reports: signing('reports'), trust: signing('trust') },
    url: index.url,
    notice: index.notice,
    hosts: index.lists.hosts.map((h) => {
      const r = hosts.find((row) => row.host === h)!
      return { host: h, cursor: Number(r.cursor), read: num(r.read), failed: r.failed ?? null }
    }),
    verifiers: index.lists.verifiers,
    ...shapesOf(index.store),
    paths: KEPT,
    remembers: REMEMBERS,
    readSeconds: index.readSeconds,
    removed: index.removals.length,
    folders: totals.folders,
    counted: totals.counted,
    profileIds: totals.ids,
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

/** removed.json's lines that name a folder, each `{ entry, date, reason }`, `entry` null for the whole folder. */
const removedLines = (index: Index, id: string) =>
  index.removals.filter((r) => r.folder === id).map((r) => ({ entry: r.entry ?? null, date: r.date, reason: r.reason }))

function folder(index: Index, id: string): Answer {
  if (!idBytesOf(id)) return fail(400, 'bad_request')
  const removed = removedLines(index, id)
  const none = { profileId: null, profile: null, proofs: [], indexProofs: [], ignored: [], listings: { listed: 0, notListed: [] }, removed }
  // Named alone in removed.json: it says so, though nothing of it is held.
  if (index.removed.folders.has(id)) return ok({ folder: id, counts: false, why: 'removed', ...none })
  const f = index.store.get('SELECT * FROM folders WHERE folder = ?', id)
  // Held but not counted yet: it says so, as every folder it holds can be read here.
  if (!f && index.store.get('SELECT 1 FROM entries WHERE folder = ? LIMIT 1', id)) return ok({ folder: id, counts: false, why: 'uncounted', ...none })
  if (!f) return fail(404, 'unknown')
  const read = (table: 'proofs' | 'index_proofs') => (after: string) =>
    index.store.all(`SELECT * FROM ${table} WHERE folder = ? AND path > ? ORDER BY path LIMIT 100`, id, after)
  const proofs = array(read('proofs'), 'path', (p) => ({
    key: String(p.path).slice(PROOFS.length), entry: p.entry, time: p.time, name: p.name,
    profileId: p.profile_id, seen: p.seen, why: p.why,
  }))
  const now = index.now()
  const chosen = index.store.get('SELECT chosen FROM numbers WHERE generation = ? AND profile_id = ?', index.store.generation(), f.profile_id)?.chosen
  const indexProofs = array(read('index_proofs'), 'path', (p) => {
    const [, kind, key] = String(p.path).split('/')
    const answer = JSON.parse(String(p.answer))
    const why = p.why ?? (now < Number(p.signing) ? 'future' : now > Number(p.expires) ? 'outdated' : null)
    return {
      kind, key, entry: p.entry, time: p.time, signingTime: p.signing, days: answer?.days ?? null,
      total: answer?.total ?? null, labels: answer?.labels ?? null, from: answer?.from ?? null, numbers: answer?.numbers ?? null,
      counts: why === null, used: why === null && chosen === p.entry, why,
    }
  })
  const body = {
    folder: id, counts: f.counts === 1, why: f.why, profileId: f.profile_id, removed,
    profile: f.profile === null ? null : { entry: f.profile, time: f.time, label: f.label, hosts: JSON.parse(String(f.hosts)) as string[] },
    listings: {
      // None while it does not count, also in the moment before its listings are worked out again.
      listed: f.counts === 1 ? f.listed : 0,
      notListed: index.store.all('SELECT id, entry, why, says FROM listings WHERE folder = ? AND listed = 0 ORDER BY id LIMIT ?', id, index.choices.folderListings),
    },
  }
  return { ...ok(body), arrays: { proofs, indexProofs }, ignored: String(f.ignored) }
}

function profile(index: Index, id: string): Answer {
  if (!profileIdOk(id)) return fail(400, 'bad_request')
  const s = index.store
  if (!s.get('SELECT 1 FROM proofs WHERE profile_id = ? AND why IS NULL LIMIT 1', id)) return fail(404, 'unknown')
  const counts = !!s.get('SELECT 1 FROM folders WHERE profile_id = ? LIMIT 1', id)
  const folders = array((after) => s.all(
    `SELECT DISTINCT folder FROM proofs WHERE profile_id = ? AND why IS NULL AND folder > ? ORDER BY folder LIMIT 100`, id, after,
  ), 'folder', ({ folder }) => {
    const f = s.get('SELECT counts, why FROM folders WHERE folder = ?', folder)!
    return { folder, counts: f.counts === 1, why: f.why }
  })
  return { ...ok({ profileId: id, counts, ...by(s, counts ? id : null, true) }), arrays: { folders } }
}

/** A whole number of `after`, 0 when none, or null for one written any other way. */
function counter(query: URLSearchParams): number | null {
  const text = query.get('after') ?? '0'
  return /^(0|[1-9][0-9]{0,15})$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null
}

function seen(index: Index, query: URLSearchParams): Answer {
  const after = counter(query)
  if (after === null) return fail(400, 'bad_request')
  const rows = index.store.all('SELECT n, key, profile_id, first FROM seen WHERE n > ? ORDER BY n LIMIT ?', after, index.choices.seenPage)
  return ok({
    seen: rows.map((r) => ({ key: r.key, profileId: r.profile_id, first: Number(r.first) })),
    cursor: rows.length ? Number(rows.at(-1)!.n) : after,
  })
}

/** Each link kept, in the order made: which profile id, with its label, a folder has counted with here, and when it stopped, if it did. */
function links(index: Index, query: URLSearchParams): Answer {
  const after = counter(query)
  if (after === null) return fail(400, 'bad_request')
  const rows = index.store.all('SELECT n, folder, profile_id, label, ended FROM links WHERE n > ? ORDER BY n LIMIT ?', after, index.choices.seenPage)
  return ok({
    links: rows.map((r) => ({ folder: r.folder, profileId: r.profile_id, label: r.label, ended: num(r.ended) })),
    cursor: rows.length ? Number(rows.at(-1)!.n) : after,
  })
}

/** removed.json's lines, in its order, each with its place in it from 1 (`n`). */
function removed(index: Index, query: URLSearchParams): Answer {
  const after = counter(query)
  if (after === null) return fail(400, 'bad_request')
  const page = index.removals.slice(after, after + index.choices.seenPage)
  return ok({
    removed: page.map((r, i) => ({ n: after + i + 1, date: r.date, reason: r.reason, folder: r.folder ?? null, entry: r.entry ?? null })),
    cursor: after + page.length,
  })
}

/** A newest-first cursor, `<time>.<entry id>`: undefined when none is given, null when it is written any other way. */
function newestCursor(query: URLSearchParams): [number, string] | undefined | null {
  const text = query.get('after')
  if (text === null) return undefined
  const m = /^(0|[1-9][0-9]{0,15})\.([0-9a-f]{64})$/.exec(text)
  return m && Number.isSafeInteger(Number(m[1])) ? [Number(m[1]), m[2]!] : null
}

/**
 * A page of rows newest first, `where` their index's own question and `[time, entry]` the cursor:
 * each row shown as `said` shows it, its body without its handshake, and the cursor of its last, null
 * at the end.
 */
function newestPage(index: Index, where: string, params: string[], after: [number, string] | undefined) {
  const page = index.choices.feedbackPage
  const sql = `SELECT * FROM feedback WHERE ${where}${after ? ' AND (time, entry) < (?, ?)' : ''} ORDER BY time DESC, entry DESC LIMIT ?`
  const rows = index.store.all(sql, ...params, ...(after ?? []), page + 1)
  const shown = rows.slice(0, page)
  return { rows: shown.map((r) => said(index.store, r, false)), cursor: rows.length > page ? `${shown.at(-1)!.time}.${shown.at(-1)!.entry}` : null }
}

/**
 * A review, a report or a connection as every route shows it: its row and its entry's body as held
 * (null when locked), whole, or without its handshake, some 23,000 characters, which `giver` stands
 * for. A connection that counts on its side counts when the profile id it is about holds a connection
 * back that counts on its side: one lookup, by index.
 */
function said(store: Store, r: Row, whole: boolean) {
  const held = store.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', r.folder, r.path, r.entry)
  const fields = held ? readEntry(held.bytes as Uint8Array).fields : null
  let [counts, why] = [r.counts === 1, (r.why as string | null) ?? null]
  if (r.kind === 'connection' && counts) {
    counts = store.get("SELECT 1 FROM feedback WHERE kind = 'connection' AND newest = 1 AND counts = 1 AND writer = ? AND about = ?", r.about, r.writer) !== undefined
    why = counts ? null : 'back'
  }
  const listing = r.listing === null ? null : String(r.listing).split('/')
  return {
    folder: r.folder,
    path: r.path,
    kind: r.kind,
    entry: r.entry,
    time: Number(r.time),
    writer: r.writer ?? null,
    subject: r.subject === null ? null : (JSON.parse(String(r.subject)) as unknown),
    about: r.about ?? null,
    listing: listing ? { folder: listing[0], id: listing[1] } : null,
    giver: r.giver ?? null,
    counts,
    why,
    says: r.says ?? null,
    body: fields && fields.locked === undefined && fields.body ? (whole ? fields.body : withoutHandshake(fields.body)) : null,
  }
}

const withoutHandshake = ({ handshake: _, ...rest }: Body): Body => rest

/** Every review, report and connection a folder holds, by path, after the path given. */
function folderFeedback(index: Index, id: string, query: URLSearchParams): Answer {
  const after = query.get('after') ?? ''
  if (!idBytesOf(id) || after.length > 200) return fail(400, 'bad_request')
  const page = index.choices.feedbackPage
  const rows = index.store.all('SELECT * FROM feedback WHERE folder = ? AND path > ? ORDER BY path LIMIT ?', id, after, page + 1)
  const shown = rows.slice(0, page)
  return ok({ folder: id, feedback: shown.map((r) => said(index.store, r, true)), cursor: rows.length > page ? String(shown.at(-1)!.path) : null })
}

/** A profile id, as its route takes it: a number below BN254's r in base58. */
function profileIdOk(id: string): boolean {
  try {
    profileIdNumber(id)
    return true
  } catch {
    return false
  }
}

/** How many reports count about a profile id, and each writer's newest review about it, newest first. */
function profileReviews(index: Index, id: string, query: URLSearchParams): Answer {
  const after = newestCursor(query)
  if (!profileIdOk(id) || after === null) return fail(400, 'bad_request')
  const page = newestPage(index, "kind = 'review' AND about = ? AND newest = 1", [id], after)
  const reports = index.store.get('SELECT reports FROM reported WHERE profile_id = ?', id)
  return ok({ profileId: id, reports: reports ? Number(reports.reports) : 0, reviews: page.rows, cursor: page.cursor })
}

/** A profile id's newest connection about each profile id, newest first. */
function profileConnections(index: Index, id: string, query: URLSearchParams): Answer {
  const after = newestCursor(query)
  if (!profileIdOk(id) || after === null) return fail(400, 'bad_request')
  const page = newestPage(index, "kind = 'connection' AND writer = ? AND newest = 1", [id], after)
  return ok({ profileId: id, connections: page.rows, cursor: page.cursor })
}

/** The reviews that name a listing among each writer's newest about each profile id, newest first, whether the listing is held or not. */
function listingReviews(index: Index, folder: string, id: string, query: URLSearchParams): Answer {
  const after = newestCursor(query)
  if (!idBytesOf(folder) || !isListing(LISTINGS + id) || after === null) return fail(400, 'bad_request')
  const page = newestPage(index, 'listing = ? AND newest = 1', [`${folder}/${id}`], after)
  return ok({ folder, id, reviews: page.rows, cursor: page.cursor })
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
  // Its entry no longer held: a count dropped it, and its row goes with the next few put (count.ts). Nothing of it is held to show.
  const fields = row && heldFields(index.store, folder, id, String(row.entry))
  if (!row || !fields) return fail(404, 'unknown')
  return ok(listingAnswer(index.store, row, fields, index.lists.hosts, namer(index.pinned, index.places)))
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
    if (q.order === 'top' && !index.publication.lists.size) return fail(503, 'not_ready')
    const n = namer(index.pinned, index.places)
    const place = q.where?.value as { lat: string; lon: string; radiusKm: number } | undefined
    const where = place ? { lat: place.lat, lon: place.lon, radiusKm: place.radiusKm, caption: q.where!.caption ?? captionOf(n, place) } : null
    return ok({ order: q.order, where, ...search(index.store, index.pinned, index.choices, q, index.now(), index.lists.hosts, n) })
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

/** The place picker's suggestions: the names of up to `placeNames` places listed listings are in, in one market or in every market. */
function listedPlaces(index: Index, params: URLSearchParams): Answer {
  for (const key of new Set(params.keys())) if (key !== 'market') return fail(400, 'bad_request', `${key}: not a parameter this route takes`)
  const market = params.getAll('market')
  if (market.length > 1) return fail(400, 'bad_request', 'market: given once at most')
  if (market.length && !index.pinned.shapes.market(market[0]!)) return fail(400, 'bad_request', 'market: a market GET /v1/markets lists, by its name')
  return ok({ market: market[0] ?? null, places: index.listedPlaces.names(market[0] ?? null) })
}

/** The cities the place picker suggests after the places listings are in: every town where at least `cityPeople` live, by the name that finds it. */
function cities(index: Index, params: URLSearchParams): Answer {
  const key = params.keys().next().value
  if (key !== undefined) return fail(400, 'bad_request', `${key}: not a parameter this route takes`)
  return ok({ people: index.choices.cityPeople, cities: index.listedPlaces.cities() })
}

/** The files the pages load, served by the index itself: the stylesheet, the font and the two icons. */
const ASSETS: Record<string, { bytes: Buffer; type: string }> = {
  '/pages.css': { bytes: CSS, type: 'text/css; charset=utf-8' },
  '/figtree.woff2': { bytes: FONT, type: 'font/woff2' },
  '/icon.svg': { bytes: ICON, type: 'image/svg+xml' },
  '/icon-180.png': { bytes: ICON_180, type: 'image/png' },
}

/**
 * A page, or a file a page loads, when the request asks for one: the search at /listings, and at /
 * when its accept names HTML; a listing's at /listings/<folder id>/<listing id>; and any other path
 * outside /v1/ whose accept names HTML, a page that says it holds nothing there. Each is drawn from
 * the answer its JSON route gives, and one that fails answers a page. Whether it answered.
 */
function answerPage(index: Index, req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  const path = url.pathname
  const asset = Object.hasOwn(ASSETS, path) ? ASSETS[path]! : null
  const ids = /^\/listings\/([^/]*)\/([^/]*)$/.exec(path)
  const html = wantsHtml(req.headers.accept)
  if (!asset && !ids && path !== '/listings' && !(html && (path === '/' || !path.startsWith('/v1/')))) return false
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' }).end('This page answers GET and HEAD.')
    return true
  }
  if (asset) {
    res.writeHead(200, { 'content-type': asset.type, 'content-length': asset.bytes.byteLength, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' })
    res.end(req.method === 'HEAD' ? undefined : asset.bytes)
    return true
  }
  const c: PageContext = { notice: index.notice, pinned: index.pinned, now: index.now() }
  const route = ids ? '/listings/<folder id>/<listing id>' : path === '/' || path === '/listings' ? path : '?'
  let status = 200
  let text: string
  try {
    if (ids) [status, text] = listingAnswerPage(index, c, ids[1]!, ids[2]!, url.searchParams)
    else if (path === '/' || path === '/listings') [status, text] = searchAnswerPage(index, c, path === '/' ? new URLSearchParams() : searchParams(url.searchParams))
    else [status, text] = [404, notePage(c, 'Nothing here', 'This index has no page here.')]
  } catch (err) {
    index.log(`500 ${req.method} ${route}: ${(err as Error).stack ?? String(err)}`)
    ;[status, text] = [500, notePage(c, 'Something failed', 'This index could not make this page. Try again in a moment.')]
  }
  const headers = { ...pageHeaders(index.lists.hosts), ...(path === '/' && { vary: 'accept' }) }
  res.writeHead(status, headers)
  res.end(req.method === 'HEAD' ? undefined : text)
  return true
}

/** Reads a page of the search page takes at most, the first one included, so one request cannot run on. */
export const FILL_READS = 10
type Filled = { listings: unknown[]; cursor: string | null }

/**
 * A search page filled: a page of the JSON can come back short, even empty, with a cursor, when its
 * time runs out (the README's Search, step 5), as it does on listings not read from the disk for a
 * while. So the page reads on from each cursor, as the JSON's next page would, and adds what comes,
 * till it holds `want` (`searchPage`, or the front's NEWEST) or the end, at most FILL_READS reads;
 * More then goes on from the last cursor read. Each read shows a profile id once, so one person can
 * show again in a later read, as on the JSON's next page; and a read can take the page past `want`,
 * never cut, since a cursor names only where a read stopped.
 */
function fill(index: Index, asked: URLSearchParams, page: Filled, want: number): void {
  for (let reads = 1; page.listings.length < want && page.cursor !== null && reads < FILL_READS; reads++) {
    const next = new URLSearchParams(asked)
    next.set('after', page.cursor)
    const more = listings(index, next)
    if (more.status !== 200) return
    const body = more.body as Filled
    page.listings.push(...body.listings)
    page.cursor = body.cursor
  }
}

/**
 * The search page, from the answer GET /v1/listings gives to the same parameters. In one market with
 * no order asked, the page lists Top rated, the order the index ranks by; till its first numbers are
 * published there is no Top rated, and it lists Newest instead of saying it cannot.
 */
function searchAnswerPage(index: Index, c: PageContext, params: URLSearchParams): [number, string] {
  let order = orderOf(params)
  let asked = order === 'top' && !params.has('order') ? new URLSearchParams([...params, ['order', 'top']]) : params
  let out = listings(index, asked)
  if (out.status === 503 && !params.has('order')) {
    order = 'newest'
    asked = new URLSearchParams([...params, ['order', 'newest']])
    out = listings(index, asked)
  }
  // The front shows only the NEWEST newest, so it reads no further.
  const front = ![...params.keys()].some((k) => k !== 'after')
  if (out.status === 200) fill(index, asked, out.body as Filled, front ? Math.min(NEWEST, index.choices.searchPage) : index.choices.searchPage)
  const body = out.body as { why?: string; error?: string }
  // A refusal in a person's words: a place it does not know as such, any other with the API's own why
  // beneath, for a developer. The JSON's 400 and its why do not change.
  const shown: SearchShown =
    out.status === 200
      ? { ok: out.body as Extract<SearchShown, { ok: unknown }>['ok'] }
      : out.status === 503
        ? { said: 'Top rated is not ready yet: this index has not worked out its numbers.' }
        : out.status !== 400
          ? { said: 'This index could not answer this search. Try again in a moment.' }
          : body.why === NO_PLACE
            ? { said: `No place found for “${params.get('where') ?? ''}”.`, place: true }
            : { said: 'This search could not be read.', ...(body.why !== undefined && { why: body.why }) }
  // The place picker's suggestions: the places listings are in, the market's or every market's, as
  // GET /v1/places/listed gives them, then the cities GET /v1/places/cities gives that are not among them.
  const market = params.get('market')
  const listed = index.listedPlaces.names(market !== null && index.pinned.shapes.market(market) ? market : null)
  const known = new Set(listed)
  const names = [...listed, ...index.listedPlaces.cities().filter((name) => !known.has(name))]
  return [out.status, searchPage(c, params, shown, markets(index).markets, order, names)]
}

/** A listing's page, from the answer GET /v1/listings/<folder id>/<listing id> gives, and its person's reviews from theirs. */
function listingAnswerPage(index: Index, c: PageContext, folder: string, id: string, query: URLSearchParams): [number, string] {
  const out = listing(index, folder, id)
  if (out.status === 400) return [400, notePage(c, 'No such listing', 'This link does not name a listing.')]
  if (out.status !== 200) return [404, notePage(c, 'Not here', 'This index holds no listing by that name.')]
  const l = out.body as ListingShown
  let reviews: ReviewsShown | null = null
  if (l.profileId !== null) {
    const after = query.get('after')
    const r = profileReviews(index, l.profileId, new URLSearchParams(after === null ? {} : { after }))
    if (r.status !== 200) return [400, notePage(c, 'No such page', 'This link does not name a page of reviews.')]
    reviews = r.body as ReviewsShown
  }
  return [200, listingPage(c, l, reviews, `/v1/listings/${folder}/${id}`)]
}
