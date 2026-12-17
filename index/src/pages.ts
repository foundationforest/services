// The index's pages: a search and a listing's page, for a person with a browser, drawn from the very
// answers the JSON routes give (api.ts calls the same functions and hands their answers here), so a
// page shows nothing its JSON does not. How an answer reads in English is the shapes' own wording,
// wording/read.mts in the checkout standard.sh fetched; this file names no market and no field but
// the shapes' shared title, description and contact.
//
// No script, no cookie, nothing from a third party: the stylesheet, the font and the icons come from
// this index, and a listing's photos, on its own page only, are links to its folder's hosts, as
// `files[].urls` gives them. The content security policy below allows no script in the browser too.
// Every string that came from an entry is a stranger's text: `h` escapes whatever it is given unless
// it is markup this file made (`Raw`), in text and in attributes alike, and a link answer becomes a
// link only when it is http or https.
//
// Nothing about a page is kept or logged.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Asked } from '@foundationforest/shapes'
// The shapes' wording, from the checkout itself: it sits beside format/ there, not in the package.
import { read, wordsOf } from '../../shapes/wording/read.mts'
import { animalOf, icon } from './icons.ts'
import type { Pinned } from './listings.ts'

/** Markup this file made: `h` puts it in as it is. Anything else it is given, it escapes. */
export class Raw {
  readonly html: string
  constructor(html: string) {
    this.html = html
  }
}

/** Text as HTML takes it, in an element or in an attribute between double quotes. */
export const esc = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

type Part = Raw | string | number | null | undefined | false | Part[]

const put = (v: Part): string => (v instanceof Raw ? v.html : Array.isArray(v) ? v.map(put).join('') : v === null || v === undefined || v === false ? '' : esc(String(v)))

/** Markup: what it is given is escaped, but markup `h` itself made. */
export const h = (strings: TemplateStringsArray, ...values: Part[]): Raw =>
  new Raw(strings.reduce((out, s, i) => out + s + (i < values.length ? put(values[i]!) : ''), ''))

/** The stylesheet, as the design made it, and the font, Figtree (SIL OFL 1.1), from its npm package, whose LICENSE travels with it. */
export const CSS = readFileSync(new URL('./pages.css', import.meta.url))
export const FONT = readFileSync(createRequire(import.meta.url).resolve('@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2'))
/** The tab icon and the phone's home screen icon: the Forest mark, as forest.foundation serves it. */
export const ICON = readFileSync(new URL('./icon.svg', import.meta.url))
export const ICON_180 = readFileSync(new URL('./icon-180.png', import.meta.url))

/**
 * What every page is sent with: no script source at all, styles and the font from this index alone,
 * forms only to itself, and no referrer, so a search never reaches a host or a linked site.
 *
 * Images from this index, its tab icons, which a browser fetches as images; from any https origin;
 * and from a host it reads that is not https (one on a developer's own machine). A host may answer a file with a redirect to its storage at another origin, as the
 * foundation's does, and the browser checks a redirect against `img-src` too: hosts alone would block
 * every photo. Wider is safe here because no stranger's text can become markup (`h`), so the only
 * images a page holds are the `files[].urls` the index names.
 */
export function pageHeaders(hosts: readonly string[]): Record<string, string> {
  const img = ["'self'", 'https:', ...hosts.filter((host) => !host.startsWith('https:'))].join(' ')
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'self'; font-src 'self'; img-src ${img}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  }
}

/** Whether a request's accept names HTML: a browser's does; the app's and an AI app's name JSON. */
export const wantsHtml = (accept: string | undefined): boolean => /(^|,)\s*text\/html\s*(;|,|$)/i.test(accept ?? '')

// A market's colour follows the app's rule, copied, since the two share a look and no code: eight
// colours, one a market, and any other market one of the eight from its name.
export const COLOURS = ['red', 'orange', 'gold', 'teal', 'blue', 'indigo', 'purple', 'pink'] as const
const KNOWN: Record<string, (typeof COLOURS)[number]> = {
  tutoring: 'red',
  'home-repair': 'orange',
  'stays-work': 'gold',
  'sports-coaching': 'teal',
  tours: 'blue',
  'software-development': 'indigo',
  'goods-selling': 'purple',
  'language-exchange': 'pink',
}
/** A market's colour: its own, or one of the eight from its name, the same each time, as the app picks it. */
export function colourOf(market: string): string {
  if (Object.hasOwn(KNOWN, market)) return KNOWN[market]!
  let h = 0
  for (const c of market) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return COLOURS[h % COLOURS.length]!
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** A time as its day and month in UTC, with the year when it is not this year's, or `always`. */
function dateOf(time: number, now: number, always = false): Raw {
  const d = new Date(time)
  if (Number.isNaN(d.getTime())) return h``
  const year = d.getUTCFullYear()
  const words = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${always || year !== new Date(now).getUTCFullYear() ? ` ${year}` : ''}`
  return h`<time datetime="${d.toISOString().slice(0, 10)}">${words}</time>`
}

/** A profile id as a person reads it: its first 6 characters. */
const short = (id: string) => `${id.slice(0, 6)}…`

/** An icon, as icons.ts draws it from Phosphor's package. */
const ico = (name: string | undefined, weight: 'regular' | 'fill' | 'bold', size: number, cls?: string) => new Raw(icon(name, weight, size, cls))

const MARK = new Raw('<svg class="mark" viewBox="0 0 40 40" width="30" height="30" fill="none" stroke="currentColor" stroke-width="4" aria-hidden="true"><polyline points="8,12 20,3 32,12"/><polyline points="8,22 20,13 32,22"/><polyline points="8,32 20,23 32,32"/><line x1="20" y1="24" x2="20" y2="38"/></svg>')

/** The index's README, which About and "What these mean" link. */
const README = 'https://github.com/foundationforest/services/tree/main/index'
/** Where Tell Forest writes, as the app's does. */
const SUPPORT = 'support@forest.foundation'

/** What every page shares: the index's notice, the shapes, its clock and the hosts it reads. */
export type PageContext = { notice: string | null; pinned: Pinned; now: number }

/** Open the app, at the top of a page, and at the end of a search page on a phone. */
const TO_APP = new Raw('<a class="to-app" href="https://app.forest.foundation">Open the app</a>')

/**
 * A whole page: the banner while a notice is set, the header, the body, and the footer: one quiet
 * line, About and the place names' credit, as GeoNames' license asks: its source, its license and
 * that the names were adapted. Its JSON is linked in its head, for a reader that asks, not on the
 * page. A page with no title of its own is "Forest index". On a search page the header holds the
 * search between the mark and Open the app: one row on a laptop; on a phone the mark, the search and
 * the place's pin, one row, with Open the app at the end of the page, in the footer, instead.
 */
function page(c: PageContext, title: string | null, json: string, body: Raw, find: Raw | null = null): string {
  return h`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${title === null ? 'Forest index' : `${title} · Forest index`}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon-180.png">
<link rel="stylesheet" href="/pages.css">
<link rel="alternate" type="application/json" href="${json}">
</head>
<body>
${c.notice === null ? '' : h`<p class="banner">${c.notice}</p>\n`}<div class="wrap">
<header class="top${find === null ? '' : ' with-find'}">
  <a class="home" href="/" aria-label="Forest index">${MARK}</a>
  ${find ?? ''}${TO_APP}
</header>
${body}
<footer class="foot">
  ${find === null ? '' : h`${TO_APP}\n  `}<p class="dots"><a href="${README}">About</a><small>Place names from <a href="https://www.geonames.org">GeoNames</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, adapted</small></p>
</footer>
</div>
</body>
</html>
`.html
}

// The answers this file draws, as the JSON routes give them (api.ts).
type By = { confidence: number | null; trust: number | null; voice: number | null; tag: string | null; rating: { value: number; count: number } | null }
type FileAt = { sha256: string; type: string; size: number; urls: string[] }
export type ListingShown = {
  folder: string; id: string; time: number; label: string | null; market: string | null; role: string | null; side: string | null
  profileId: string | null; by: By; listed: boolean; why: string | null; says: string | null
  body: { [field: string]: unknown } | null; captions: { [field: string]: string | null | Array<string | null> }; files: FileAt[]
}
type Said = { writer: string | null; folder: string; entry: string; time: number; counts: boolean; body: { [key: string]: unknown } | null }
type MarketShown = { name: string; summary: string; icon: string | null; offers: number; requests: number }
type Where = { lat: string; lon: string; radiusKm: number; caption: string | null } | null

const marketName = (name: string) => wordsOf(name)

/** A market's icon, as its shape names it. */
const iconOf = (c: PageContext, market: string | null): string | undefined => (market === null ? undefined : c.pinned.shapes.market(market)?.icon)

/**
 * A listing's square: its market's deep colour, as the market's tile, an offer or a request alike,
 * since Request on its line already says which.
 */
const paintOf = (l: ListingShown): string => `m-${colourOf(l.market ?? '')} deep`

/** The fields a listing's label asks, as `ask` gives them, or none. */
const askedOf = (c: PageContext, l: ListingShown): Asked[] => (l.market && l.role ? (c.pinned.fields(`${l.market}/${l.role}`) ?? []) : [])

/** A day as YYYY-MM-DD, for the wording's dates: this index's day in UTC, as a date filter's today is. */
const todayOf = (now: number) => new Date(now).toISOString().slice(0, 10)

/** An answer in words: a place as its caption, any other as the shapes' wording reads it, as a line or `full`. */
function answerWords(c: PageContext, l: ListingShown, f: Asked, full: boolean): string {
  const value = l.body![f.name]
  // A listing that does not fit still has its page: an answer that is not one its field takes shows as
  // it was written, since the wording reads only answers that fit.
  if (!fits(c, f, value)) return JSON.stringify(value)
  if (f.type === 'place') {
    const captions = l.captions[f.name]
    const values = Array.isArray(value) ? value : [value]
    const named = values.map((v, i) => {
      const caption = Array.isArray(captions) ? captions[i] : captions
      const radius = (v as { radiusKm?: unknown }).radiusKm
      // The shapes read a circle as around a point; the caption stands for the point's numbers.
      if (caption === null || caption === undefined) return read(f, v, c.pinned.shapes.lists, { today: todayOf(c.now), full })
      return full && typeof radius === 'number' && radius > 0 ? `Around ${caption}, ${radius} km` : caption
    })
    return named.join('; ')
  }
  return read(f, value, c.pinned.shapes.lists, { today: todayOf(c.now), full })
}

/** Whether an answer is one its field takes: one answer, or a list of them where the field takes several. */
function fits(c: PageContext, f: Asked, value: unknown): boolean {
  const list = Array.isArray(value) ? (f.several ? value : null) : [value]
  return list !== null && list.length > 0 && list.every((a) => c.pinned.shapes.checkAnswer(f, a) === null)
}

/** Text that came from an entry, or null. */
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/** A listing's title: its own, else the start of its description, as the shapes advise. */
function titleOf(l: ListingShown): string {
  const title = textOf(l.body?.title)
  if (title !== null) return title
  const words = textOf(l.body?.description)?.trim().replace(/\s+/g, ' ')
  if (!words) return 'No title'
  if ([...words].length <= 60) return words
  const cut = [...words].slice(0, 60).join('')
  return `${cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : cut.length)}…`
}

/** The first answered field of a type, in the order `ask` gives. */
const firstOf = (c: PageContext, l: ListingShown, type: string): Asked | undefined =>
  l.body === null ? undefined : askedOf(c, l).find((f) => f.type === type && Object.hasOwn(l.body!, f.name))

/** A listing's first price, read as a line, or null. */
function priceOf(c: PageContext, l: ListingShown): string | null {
  const f = firstOf(c, l, 'price')
  return f ? answerWords(c, l, f, false) : null
}

/** A listing's first place's caption, or null where it has none. */
function captionOf(c: PageContext, l: ListingShown): string | null {
  const f = firstOf(c, l, 'place')
  if (!f) return null
  const captions = l.captions[f.name]
  const first = Array.isArray(captions) ? captions[0] : captions
  return typeof first === 'string' ? first : null
}

/** A listing's photos, in the order its photo fields hold them: each the first place its file is fetched from. */
function photosOf(c: PageContext, l: ListingShown): string[] {
  if (!l.body) return []
  const urls: string[] = []
  for (const f of askedOf(c, l)) {
    if (f.type !== 'photo' || !Object.hasOwn(l.body, f.name)) continue
    const v = l.body[f.name]
    for (const sha of Array.isArray(v) ? v : [v]) {
      const url = l.files.find((x) => x.sha256 === sha && x.type.startsWith('image/'))?.urls[0]
      if (url) urls.push(url)
    }
  }
  return urls
}

/** Where a listing's page is. */
const listingPath = (l: { folder: string; id: string }) => `/listings/${encodeURIComponent(l.folder)}/${encodeURIComponent(l.id)}`

/** A rating as the pages show it: a star, the value as the JSON gives it, and how many in brackets. */
const starOf = (r: { value: number; count: number }) => h`<span class="star">${ico('star', 'fill', 14)}${String(r.value)} <small>(${r.count})</small></span>`

/**
 * A result card, one link: a square with its market's icon on its colour, never a photo, since every
 * photo is the original file at the person's host and a page of them is heavy on a phone; its
 * title with its first price; then one quiet line of what it has: Request for a request, its market
 * where none is chosen, its person's rating and its first place's caption.
 */
function card(c: PageContext, l: ListingShown, inMarket: boolean): Raw {
  const price = priceOf(c, l)
  const caption = captionOf(c, l)
  const parts: Raw[] = []
  if (l.side === 'requests') parts.push(h`<span class="req">Request</span>`)
  if (!inMarket && l.market !== null) parts.push(h`<span>${marketName(l.market)}</span>`)
  if (l.by.rating !== null) parts.push(starOf(l.by.rating))
  if (caption !== null) parts.push(h`<span>${caption}</span>`)
  return h`<li class="result card"><span class="pic ${paintOf(l)}">${ico(iconOf(c, l.market), 'fill', 28)}</span>
      <div class="text"><div class="line"><h2><a href="${listingPath(l)}">${titleOf(l)}</a></h2>${price === null ? '' : h`<span class="price">${price}</span>`}</div>${parts.length ? h`
      <p class="facts dots">${parts}</p>` : ''}</div></li>`
}

/** A search's own parameters, as the page and its JSON take them: empty ones are not given. */
export function searchParams(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams()
  for (const [key, value] of params) if (value.trim() !== '') out.append(key, value)
  return out
}

/** The same search with these parameters changed (undefined: left out), from its first page. */
function linkWith(params: URLSearchParams, change: Record<string, string | undefined>, keepAfter = false): string {
  const out = new URLSearchParams()
  for (const [key, value] of params) if (!Object.hasOwn(change, key) && (keepAfter || key !== 'after')) out.append(key, value)
  for (const [key, value] of Object.entries(change)) if (value !== undefined) out.set(key, value)
  const text = out.toString()
  return text ? `/listings?${text}` : '/listings'
}

/** What a search asked, in words: the market, the words and the place; with none, Newest. */
function understood(params: URLSearchParams, where: Where, c: PageContext): string {
  const market = params.get('market')
  const q = params.get('q')?.trim()
  const place = where ? placeWords(where, c) : ''
  const words = q ? `“${q}”` : ''
  const head = market ? (words ? `${words} in ${marketName(market)}` : marketName(market)) : words
  if (!head && !place) return 'Newest'
  if (!place) return head
  if (!where?.caption) return head ? `${head}, ${place.charAt(0).toLowerCase()}${place.slice(1)}` : place
  return head ? `${head} near ${place}` : `Near ${place}`
}

/** The place searched, in words: its caption, or the shapes' wording where no town is near. */
const placeWords = (where: NonNullable<Where>, c: PageContext) => where.caption ?? read({ type: 'place' } as Asked, where, c.pinned.shapes.lists)

/** The order a search page shows: Top rated in one market unless Newest is asked, Newest across markets. */
export function orderOf(params: URLSearchParams): 'top' | 'newest' {
  const asked = params.get('order')
  return asked === 'top' || (asked === null && params.has('market')) ? 'top' : 'newest'
}

export type SearchShown =
  | { ok: { where: Where; listings: ListingShown[]; cursor: string | null } }
  | { said: string; why?: string; place?: true }

/**
 * How many of the newest the front page shows, two across on a laptop; a phone shows the first 6
 * (pages.css), so its end is a short scroll away. See all is the same search across markets, newest
 * first, with Offers or Requests and More.
 */
export const NEWEST = 8
const SEE_ALL = '/listings?order=newest'

/** How many listings a market lists, in words: "1 listing", "128 listings". */
function countsOf(m: MarketShown): string {
  const n = m.offers + m.requests
  return `${n} ${n === 1 ? 'listing' : 'listings'}`
}

/**
 * The search bar, as the app's: the words, a round button, and beside it the place, a <details> that
 * opens to its field, in the same form so its field is sent open or not; with a place set, an x for
 * the same search anywhere. On a laptop the place is a pill with its name; on a phone a round pin,
 * filled while a place is set (`set`), whose x shows beside its open field (pages.css). It opens by
 * itself where its words found no place. Its field suggests `names` as a person types, a <datalist>
 * the browser draws, with no script.
 */
function findOf(c: PageContext, params: URLSearchParams, answer: SearchShown, names: string[]): Raw {
  const market = params.get('market')
  const side = params.get('side')
  const where = params.get('where')
  const found = 'ok' in answer ? answer.ok.where : null
  // A town's caption is its name, then what it stands within, which a phone leaves out (pages.css):
  // "Monterrey", where a laptop shows "Monterrey, Nuevo León".
  const cut = found?.caption ? found.caption.indexOf(', ') : -1
  const place = found
    ? cut > 0 ? h`${found.caption!.slice(0, cut)}<span class="within">${found.caption!.slice(cut)}</span>` : placeWords(found, c)
    : (where ?? 'Anywhere')
  const hidden = (name: string, value: string | null) => (value === null ? '' : h`<input type="hidden" name="${name}" value="${value}">`)
  return h`<form class="find" action="/listings" method="get" role="search">${hidden('market', market)}${hidden('side', side)}${hidden('order', params.get('order'))}
  <div class="bar">${ico('magnifying-glass', 'bold', 20)}<input name="q" type="search" value="${params.get('q') ?? ''}" placeholder="Search Forest" aria-label="Search" autocomplete="off" maxlength="200"><button class="go" type="submit" aria-label="Search">${ico('arrow-right', 'bold', 18)}</button></div>
  <div class="near${where === null ? '' : ' set'}"><details${'said' in answer && answer.place ? new Raw(' open') : ''}><summary>${ico('map-pin', 'fill', 18)}<span>${place}</span>${ico('caret-down', 'bold', 14, 'caret')}</summary><div class="field"><input name="where" type="text" value="${where ?? ''}" placeholder="A town or a neighbourhood" aria-label="Near" autocomplete="off" maxlength="100"${names.length ? new Raw(' list="places"') : ''}><button class="btn" type="submit">Search</button>${
    names.length ? h`<datalist id="places">${names.map((name) => h`<option>${name}`)}</datalist>` : ''
  }</div></details>${
    where === null ? '' : h`<a class="clear" href="${linkWith(params, { where: undefined })}" aria-label="Anywhere">${ico('x', 'bold', 16)}</a>`
  }</div>
</form>`
}

/**
 * Which market a search is in, as the page's heading: a <details> whose summary is the market's
 * square and its name, or Everything, and opens to Everything and each market that lists something,
 * the one chosen marked, each the same search there, with no script.
 */
function menuOf(params: URLSearchParams, markets: MarketShown[]): Raw {
  const market = params.get('market')
  const iconNamed = (name: string) => markets.find((m) => m.name === name)?.icon ?? undefined
  const square = (name: string | null, size: number) =>
    name === null ? h`<span class="pic all">${ico('squares-four', 'fill', size)}</span>` : h`<span class="pic m-${colourOf(name)} deep">${ico(iconNamed(name), 'fill', size)}</span>`
  const item = (name: string | null, href: string) =>
    h`<li><a href="${href}"${name === market ? new Raw(' aria-current="page"') : ''}>${square(name, 16)}${name === null ? 'Everything' : marketName(name)}</a></li>`
  const everything = item(null, linkWith(params, { market: undefined, order: undefined, ...fieldsOff(params) }))
  const listing = markets.filter((m) => m.offers + m.requests > 0).map((m) => item(m.name, linkWith(params, { market: m.name, ...fieldsOff(params) })))
  return h`<details class="pick"><summary>${square(market, 18)}<h1>${market === null ? 'Everything' : marketName(market)}</h1>${ico('caret-down', 'bold', 16, 'caret')}</summary><ul class="menu">${everything}${listing}</ul></details>`
}

/**
 * The search page. With nothing asked, the front: a tile for each market that lists something, then
 * the NEWEST newest and See all. With a filter, the market as a menu (menuOf), the line its shape
 * gives for what it is, offers or requests, and in one market Top rated or Newest; across markets the
 * menu says Everything, with no line. Then the results and More; a search it refuses, one line why, alone. The search
 * itself is in the page's header. `params` is what was asked; `order` the order the answer is in;
 * `names`, the place picker's suggestions.
 */
export function searchPage(c: PageContext, params: URLSearchParams, answer: SearchShown, markets: MarketShown[], order: 'top' | 'newest', names: string[]): string {
  const market = params.get('market')
  const side = params.get('side')
  const where = 'ok' in answer ? answer.ok.where : null
  // Its JSON is the same answer: a market's Top rated, when the page lists it, says so.
  const shown = new URLSearchParams(params)
  if (market !== null && !shown.has('order')) shown.set('order', order)
  const json = `/v1/listings${shown.size ? `?${shown}` : ''}`
  const filtered = [...params.keys()].some((k) => k !== 'order' && k !== 'after')
  const front = ![...params.keys()].some((k) => k !== 'after')
  const title = front ? 'Newest' : 'ok' in answer ? understood(params, where, c) : 'Search'
  // Offers or requests: the one chosen, chosen again, gives both.
  const sideLink = (value: string, words: string) =>
    h`<li><a href="${linkWith(params, { side: side === value ? undefined : value })}"${side === value ? new Raw(' aria-current="true"') : ''}>${words}</a></li>`
  const orderLink = (value: 'top' | 'newest', words: string) =>
    h`<li><a href="${linkWith(params, { order: value === 'top' ? undefined : value })}"${order === value ? new Raw(' aria-current="true"') : ''}>${words}</a></li>`
  let results: Raw
  if ('said' in answer) results = h`<p class="said">${answer.said}${answer.why === undefined ? '' : h`<br><small class="mute">${answer.why}</small>`}</p>`
  else if (!answer.ok.listings.length && answer.ok.cursor === null) results = h`<p class="none">${filtered ? 'Nothing found.' : 'Nothing here yet.'}</p>`
  else if (front)
    // The front's Newest: a few, so the end of the page is near on a phone, then the whole list.
    results = h`<ol class="results newest">
    ${answer.ok.listings.slice(0, NEWEST).map((l) => card(c, l, false))}
  </ol>
  <a class="btn more" href="${SEE_ALL}">See all</a>`
  else
    results = h`<ol class="results">
    ${answer.ok.listings.map((l) => card(c, l, market !== null))}
  </ol>${answer.ok.cursor === null ? '' : h`
  <a class="btn more" href="${linkWith(params, { after: answer.ok.cursor, ...(market !== null && { order }) }, true)}">More</a>`}`
  const listing = markets.filter((m) => m.offers + m.requests > 0)
  const tiles = front && listing.length
    ? h`<nav class="tiles" aria-label="Markets">
  ${listing.map((m) => h`<a class="tile m-${colourOf(m.name)} deep" href="${linkWith(new URLSearchParams(), { market: m.name })}">${ico(m.icon ?? undefined, 'fill', 24)}${ico(m.icon ?? undefined, 'regular', 86, 'big')}<div><b>${marketName(m.name)}</b><span>${countsOf(m)}</span></div></a>`)}
</nav>
`
    : ''
  // What the market is, in its shape's own words, as GET /v1/markets gives them.
  const about = market === null ? null : (markets.find((m) => m.name === market)?.summary ?? null)
  const head = 'said' in answer
    ? ''
    : front
      ? h`<div class="head"><h1>${title}</h1></div>`
      : h`<div class="head">${menuOf(params, markets)}${about === null ? '' : h`<p class="about">${about}</p>`}<nav class="sort" aria-label="Show"><ul>${sideLink('offers', 'Offers')}${sideLink('requests', 'Requests')}</ul>${
          market ? h`<ul>${orderLink('top', 'Top rated')}${orderLink('newest', 'Newest')}</ul>` : ''
        }</nav></div>`
  const body = h`${tiles}<main>
  ${head}
  ${results}
</main>`
  return page(c, front ? null : title, json, body, findOf(c, params, answer, names))
}

/** A market's field filters: another market does not ask them. */
const fieldsOff = (params: URLSearchParams): Record<string, undefined> => Object.fromEntries([...params.keys()].filter((k) => k.startsWith('f.')).map((k) => [k, undefined]))

/** Why a listing this index holds is not listed, in plain words. */
const NOT_LISTED: Record<string, string> = {
  folder: 'This index does not list it: the profile that posted it does not count here.',
  locked: 'This index does not list it: it is locked, so only the people it is for can read it.',
  fits: 'This index does not list it: it does not fit what its market asks.',
  time: 'This index does not list it: too many listings share its time, to the millisecond.',
}

/**
 * A person as the app draws someone: one of seven animals, picked from `id` by the app's rule, on
 * their market's light disc, with the market's icon in its corner where `corner` is given.
 */
function avatarOf(id: string, market: string | null, size: number, small: boolean, corner?: string): Raw {
  return h`<span class="avatar${small ? ' small' : ''} m-${colourOf(market ?? '')}" aria-hidden="true">${ico(animalOf(id), 'regular', size)}${
    corner === undefined ? '' : h`<span class="corner">${ico(corner, 'fill', 11)}</span>`
  }</span>`
}

/** The person: their animal, short profile id and role, three numbers with a word under each, and reports when any count. */
function personOf(c: PageContext, l: ListingShown, reports: number): Raw {
  const b = l.by
  const num = (word: string, value: Raw | string | number) => h`<div><dt>${word}</dt><dd>${value}</dd></div>`
  const word = (word: string, w: string) => h`<div><dt>${word}</dt><dd class="word">${w}</dd></div>`
  const trust = b.tag === 'new' ? word('Trust', 'New') : b.tag === 'outdated' ? word('Trust', 'Outdated') : b.trust === null ? word('Trust', 'Not yet') : num('Trust', b.trust)
  return h`<aside class="side">
    <section class="person card" aria-label="The person">
      <div class="who">${avatarOf(l.folder, l.market, 27, false, iconOf(c, l.market) ?? 'tag')}<div><strong>${short(l.profileId!)}</strong>${l.role ? h`<span>${wordsOf(l.role)}</span>` : ''}</div></div>
      <dl class="nums">${b.confidence === null ? word('Confidence', 'Not yet') : num('Confidence', b.confidence)}${
        b.rating === null ? word('Rating', 'Not yet') : num('Rating', h`${String(b.rating.value)}<small> (${b.rating.count})</small>`)
      }${trust}</dl>
      ${reports > 0 ? h`<p class="warn">${reports} ${reports === 1 ? 'report counts' : 'reports count'} against this person.</p>` : ''}
      <a class="what" href="${README}#confidence-trust-and-voice">What these mean</a>
    </section>
  </aside>`
}

/** A review, as the reviews about a profile id show it: the writer's animal and short profile id, the date, the score, the text. */
function reviewOf(r: Said, market: string | null, now: number): Raw {
  const score = textOf(r.body?.score)
  const text = textOf(r.body?.text)
  const writer = r.writer ?? r.folder
  return h`<article class="review card"><header>${avatarOf(writer, market, 21, true)}<div><strong>${short(writer)}</strong>${dateOf(r.time, now)}</div>${
    score === null ? '' : h`<b>${ico('star', 'fill', 14)}${score}</b>`
  }</header>${text === null ? '' : h`<p>${text}</p>`}</article>`
}

/** A link answer: a link only when it is http or https, else its words. */
function linkOf(text: string): Raw {
  const url = URL.parse(text)
  if (url && (url.protocol === 'http:' || url.protocol === 'https:')) return h`<a href="${url.href}" rel="nofollow noopener noreferrer">${text}</a>`
  return h`${text}`
}

export type ReviewsShown = { reports: number; reviews: Said[]; cursor: string | null }

/**
 * A listing's page: the way back to its market, with its square; its title, its first price, then
 * Request for a request, its first place in full and its date; photos, its description as written,
 * every other answer; the person and their reviews; and Tell Forest, a mail to Forest naming it as the
 * app's does, the way to report that Forest's online safety record lists.
 */
export function listingPage(c: PageContext, l: ListingShown, reviews: ReviewsShown | null, json: string): string {
  const title = titleOf(l)
  const asked = askedOf(c, l)
  const answered = (f: Asked) => l.body !== null && Object.hasOwn(l.body, f.name)
  const price = firstOf(c, l, 'price')
  const place = firstOf(c, l, 'place')
  const photos = photosOf(c, l)
  const description = textOf(l.body?.description)
  // The price and the place on top are not said again as rows.
  const rows = asked.filter((f) => answered(f) && f !== price && f !== place && f.name !== 'title' && f.name !== 'description' && f.type !== 'photo')
  const shown = reviews?.reviews.filter((r) => r.counts) ?? []
  const why = l.listed ? null : `${NOT_LISTED[l.why ?? ''] ?? 'This index does not list it.'}${l.says ? ` It says: ${l.says}` : ''}`
  const back = l.market ? `/listings?market=${encodeURIComponent(l.market)}` : '/listings'
  const tell = `mailto:${SUPPORT}?subject=${encodeURIComponent(`About the listing "${title}" at ${l.folder}/${l.id}`)}`
  const body = h`<a class="back" href="${back}">${ico('arrow-left', 'bold', 18)}${
    l.market === null ? 'Search' : h`<span class="pic ${paintOf(l)}">${ico(iconOf(c, l.market), 'fill', 15)}</span>${marketName(l.market)}`
  }</a>
<article class="offer">
  <div class="main">
    ${why === null ? '' : h`<p class="said">${why}</p>`}
    <header class="lead">
      <h1>${title}</h1>
      ${price ? h`<p class="price">${answerWords(c, l, price, false)}</p>` : ''}
      <p class="mute dots">${l.side === 'requests' ? h`<span class="req">Request</span>` : ''}${place ? h`<span>${answerWords(c, l, place, true)}</span>` : ''}${dateOf(l.time, c.now, true)}</p>
    </header>
    ${photos.length ? h`<div class="photos">${photos.map((u) => h`<img src="${u}" alt="">`)}</div>` : ''}
    ${description === null ? '' : h`<p class="words">${description}</p>`}
    ${rows.length ? h`<dl class="fields">${rows.map((f) => h`<div><dt>${f.label}</dt><dd>${f.type === 'link' && typeof l.body![f.name] === 'string' ? linkOf(l.body![f.name] as string) : answerWords(c, l, f, true)}</dd></div>`)}</dl>` : ''}
  </div>
  ${l.profileId === null ? '' : personOf(c, l, reviews?.reports ?? 0)}
  ${shown.length || reviews?.cursor ? h`<section class="reviews" aria-labelledby="rv"><h2 id="rv">Reviews</h2>
    ${shown.map((r) => reviewOf(r, l.market, c.now))}
    ${reviews?.cursor ? h`<a class="btn more" href="${listingPath(l)}?after=${reviews.cursor}">More</a>` : ''}
  </section>` : ''}
  <a class="tell" href="${tell}">${ico('envelope-simple', 'regular', 17)}Tell Forest about this</a>
</article>
`
  return page(c, l.market ? `${title} · ${marketName(l.market)}` : title, json, body)
}

/** A page that says one thing, for a listing this index does not hold, a path it has no page at, or a failure of its own. */
export function notePage(c: PageContext, title: string, line: string, json = '/v1/listings'): string {
  return page(c, title, json, h`
<main class="none">
  <h1>${title}</h1>
  <p>${line}</p>
  <p><a href="/listings">Search the listings</a></p>
</main>
`)
}
