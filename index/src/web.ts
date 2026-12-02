// Every URL the index answers, GET and HEAD only, open to any origin, with no login and no request
// log. Each page answers at its path as HTML, and at the same path with `.json` as the object it is
// drawn from (pages/template.ts). The rest is JSON or text only, and the pages' fonts.

import { createServer, type Server } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { about } from './pages/about.ts'
import { home } from './pages/home.ts'
import { listing } from './pages/listing.ts'
import { market } from './pages/market.ts'
import { profile } from './pages/profile.ts'
import { search } from './pages/search.ts'
import { type Context, draw, esc, FONT_FILES, type Page, siteOf, urls } from './pages/template.ts'
import { listedLeaves, type ListName, newestSigning, WIDTH } from './signed.ts'

/** The address llms.txt and skill.md are written for; each copy serves them with its own PUBLIC_URL. */
export const WRITTEN_FOR = 'https://index.forest.foundation'

const PAGES: { [first: string]: Page<never> } = { markets: market, profiles: profile, search, about } as never
/** The pages with nothing after their name in their path. */
const ALONE = ['search', 'about']
const HEADERS = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=30, stale-while-revalidate=300' }
const TEXT = 'text/plain; charset=utf-8'

const answer = (status: number, type: string, body: string) => new Response(body, { status, headers: { ...HEADERS, 'content-type': type } })
const json = (value: unknown, status = 200) => answer(status, 'application/json; charset=utf-8', JSON.stringify(value))

export type Web = { handle(request: Request): Promise<Response> }

/** The pages over `ctx`, published at `base`. `root` is this directory, which holds llms.txt and skill.md. */
export function web(reads: Omit<Context, 'base'>, base: string, root: string): Web {
  const ctx: Context = { ...reads, base }
  const site = siteOf(ctx.markets, ctx.lists.apps)
  const files = Object.fromEntries(['llms.txt', 'skill.md'].map((f) => [f, readFileSync(join(root, f), 'utf8').replaceAll(WRITTEN_FOR, base)]))
  // The font's files as its package gives them, Figtree, the Forest app's, which every page's style
  // names at /fonts/. Cached for a day, not for good: their names carry no version, so a newer
  // package serves new bytes under the same name.
  const fonts = Object.fromEntries(FONT_FILES.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.woff2')).map((f) => [f, new Uint8Array(readFileSync(join(dir, f)))])))

  function sitemap(): string {
    const u = urls(base)
    const list = [
      u.home,
      u.about,
      ...ctx.markets.directory.markets.map((m) => u.market(m.name)),
      ...(ctx.store.db.prepare('select address from profiles where counted = 1 order by address').all() as Array<{ address: string }>).map((p) => u.profile(p.address)),
      ...(ctx.store.db.prepare('select address from listings where listed = 1 order by address').all() as Array<{ address: string }>).map((l) => u.listing(l.address)),
    ]
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${list.map((l) => `<url><loc>${esc(l)}</loc></url>\n`).join('')}</urlset>\n`
  }

  async function route(url: URL): Promise<Response> {
    const path = url.pathname
    if (path === '/robots.txt') return answer(200, TEXT, `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`)
    if (path === '/sitemap.xml') return answer(200, 'application/xml; charset=utf-8', sitemap())
    if (path === '/llms.txt') return answer(200, TEXT, files['llms.txt']!)
    if (path === '/skill.md') return answer(200, 'text/markdown; charset=utf-8', files['skill.md']!)
    if (path.startsWith('/fonts/')) {
      const name = path.slice('/fonts/'.length)
      if (!Object.hasOwn(fonts, name)) return answer(404, TEXT, 'Nothing here.\n')
      return new Response(fonts[name], { headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400', 'content-type': 'font/woff2' } })
    }
    // Each list whole, as its newest signing stands for it: no request takes one profile, since
    // asking for one would tell the index, and whoever logs its requests, which profile is the caller's.
    // Beside it, what an app needs to keep its proofs counted: how many days old a signing a proof
    // on it may name, when not the newest, and the seconds between passes.
    if (path === '/v1/lists/reports' || path === '/v1/lists/trust') {
      const list = path.slice('/v1/lists/'.length) as ListName
      const signing = newestSigning(ctx.store, list)
      if (!signing) return json({ error: 'not signed yet' }, 404)
      const leaves = listedLeaves(ctx.store, list).map((l) =>
        list === 'reports' ? { profile: l.profile, reports: l.numbers[0] } : { profile: l.profile, trust: l.numbers[0], voice: l.numbers[1], new: l.numbers[2] },
      )
      if (leaves.some((l) => Object.keys(l).length !== WIDTH[list] + 1)) throw new Error(`a ${list} leaf of another width`)
      const { root, time, signature, labels } = signing
      const proofDays = list === 'reports' ? ctx.lists.scoring.reportsProofDays : ctx.lists.scoring.trustProofDays
      return json({ index: ctx.self, root, time, signature, ...(list === 'reports' && { labels }), proofDays, readSeconds: ctx.readSeconds, leaves })
    }

    // What this index remembers, whole, so anyone can copy it and work every pass out again: each
    // market profile's last voice it showed, 0 to 100, with the time of the trust list's signing it
    // was copied from; and each version of a review or a report, by its entry's id, read while its
    // writer's proof was fresh, with when.
    if (path === '/v1/remembered') {
      const voices = ctx.store.db.prepare('select profile, voice, time from voices order by profile').all()
      const fresh = ctx.store.db.prepare('select entry, address, time from fresh order by address, entry').all()
      return json({ index: ctx.self, voices, fresh })
    }

    const twin = path === '/index.json' || (path.endsWith('.json') && path !== '/.json')
    const bare = path === '/index.json' ? '/' : twin ? path.slice(0, -'.json'.length) : path
    const [first, ...rest] = bare.split('/').slice(1).map((s) => decodeURIComponent(s))
    // A listing's page is its address under /profiles, `<profile>/listing/<id>`. An id may end in
    // .json, as a path's segment may; such a page's path is read as the twin of the listing without
    // it, as every path ending in .json is a twin.
    const isListing = first === 'profiles' && rest.length === 3 && rest[1] === 'listing'
    const page = bare === '/' ? (home as Page<never>) : isListing ? (listing as Page<never>) : PAGES[first ?? '']
    const alone = ALONE.includes(first ?? '')
    const params = alone ? [] : isListing ? [rest[0]!, rest[2]!] : rest
    if (!page || (alone && rest.length) || (bare !== '/' && !alone && !isListing && params.length !== 1)) return answer(404, TEXT, 'Nothing here.\n')
    const o = await page.data(ctx, params, url.searchParams)
    if (o === null) return twin ? json({ error: 'not found' }, 404) : answer(404, TEXT, 'Nothing here.\n')
    if (twin) return json(o)
    const pageUrl = `${base}${bare === '/' ? '/' : bare}${url.search}`
    return answer(200, 'text/html; charset=utf-8', draw(page, o, base, pageUrl, site))
  }

  return {
    async handle(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('GET only\n', { status: 405, headers: { ...HEADERS, allow: 'GET, HEAD', 'content-type': TEXT } })
      let url: URL
      try {
        url = new URL(request.url)
        decodeURIComponent(url.pathname)
      } catch {
        return answer(400, TEXT, 'That address is not written correctly.\n')
      }
      const res = await route(url)
      return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res
    },
  }
}

/** One request's answer: 400 for a URL that does not parse, 500 for a page that fails, logged with its error only. */
async function respond(pages: Web, path: string | undefined, method: string | undefined): Promise<Response> {
  let url: URL
  try {
    url = new URL(`http://index.invalid${path ?? '/'}`)
  } catch {
    return new Response('That address is not written correctly.\n', { status: 400, headers: { 'content-type': TEXT } })
  }
  try {
    return await pages.handle(new Request(url, { method: method === 'HEAD' || method === 'GET' ? method : 'POST' }))
  } catch (err) {
    console.error(`request failed: ${url.pathname}: ${(err as Error).message}`)
    return new Response('The index could not answer this.\n', { status: 500, headers: { 'content-type': TEXT } })
  }
}

/**
 * The pages on node:http. The URL the pages see is a fixed origin and the request's path: the Host
 * header is never read. Nothing about a request is logged, but a failed request's path and error.
 */
export function serve(pages: Web, port: number, hostname: string): Promise<Server> {
  const server = createServer(async (req, res) => {
    const response = await respond(pages, req.url, req.method)
    const headers: Record<string, string> = {}
    response.headers.forEach((v, k) => (headers[k] = v))
    res.writeHead(response.status, headers)
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  return new Promise((resolve) => server.listen(port, hostname, () => resolve(server)))
}
