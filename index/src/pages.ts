// The index's pages: a search and a listing's page, for a person with a browser, drawn from the very
// answers the JSON routes give (api.ts calls the same functions and hands their answers here), so a
// page shows nothing its JSON does not. How an answer reads in English is the shapes' own wording,
// wording/read.mts in the checkout standard.sh fetched; this file names no market and no field but
// the shapes' shared title, description and contact.
//
// No script, no cookie, nothing from a third party: the stylesheet and the font come from this index,
// and a listing's photos are links to its folder's hosts, as `files[].urls` gives them. The content
// security policy below makes that so in the browser too. Every string that came from an entry is a
// stranger's text: `h` escapes whatever it is given unless it is markup this file made (`Raw`), in
// text and in attributes alike, and a link answer becomes a link only when it is http or https.
//
// Nothing about a page is kept or logged.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Asked } from '@foundationforest/shapes'
// The shapes' wording, from the checkout itself: it sits beside format/ there, not in the package.
import { read, wordsOf } from '../../shapes/wording/read.mts'
import type { Pinned } from './listings.ts'
import { CREDIT } from './places.ts'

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

/**
 * What every page is sent with: no script source at all, styles and the font from this index alone,
 * images only from the hosts it reads, forms only to itself; and no referrer, so a search never
 * reaches a host or a linked site.
 */
export function pageHeaders(hosts: readonly string[]): Record<string, string> {
  const img = hosts.length ? hosts.join(' ') : "'none'"
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'self'; font-src 'self'; img-src ${img}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  }
}

/** Whether a request's accept names HTML: a browser's does; the app's and an AI app's name JSON. */
export const wantsHtml = (accept: string | undefined): boolean => /(^|,)\s*text\/html\s*(;|,|$)/i.test(accept ?? '')

// A market's colour follows the app's rule, copied, since the two share a look and no code.
const COLOURS = ['lavender', 'coral', 'lime', 'sky', 'pink', 'orchid', 'teal'] as const
const KNOWN: Record<string, (typeof COLOURS)[number]> = {
  'goods-selling': 'lavender', 'stays-free': 'lavender',
  'home-cleaning': 'coral', 'stays-work': 'coral',
  'home-gardening': 'lime', volunteering: 'lime',
  'home-repair': 'sky', tours: 'sky',
  'language-exchange': 'pink', tutoring: 'pink',
  'software-development': 'orchid',
  'sports-coaching': 'teal',
}
/** A market's colour: its own, or one of the seven from its name, the same each time. */
export function colourOf(market: string): string {
  if (Object.hasOwn(KNOWN, market)) return KNOWN[market]!
  let n = 0
  for (const c of market) n = (n * 31 + c.codePointAt(0)!) >>> 0
  return COLOURS[n % 7]!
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

const STAR = new Raw('<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z"/></svg>')
const MARK = new Raw('<svg class="mark" viewBox="0 0 40 40" width="30" height="30" fill="none" stroke="currentColor" stroke-width="4" aria-hidden="true"><polyline points="8,12 20,3 32,12"/><polyline points="8,22 20,13 32,22"/><polyline points="8,32 20,23 32,32"/><line x1="20" y1="24" x2="20" y2="38"/></svg>')
const BACK = new Raw('<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>')

/** The index's README, which "About this index" and "What these mean" link. */
const README = 'https://github.com/foundationforest/services/tree/main/index'
const LOOK = new Raw('<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>')

/** What every page shares: the index's notice, the shapes, its clock and the hosts it reads. */
export type PageContext = { notice: string | null; pinned: Pinned; now: number }

/** A whole page: the strip while a notice is set, the header, the body, and the footer: its links, then the place names' credit. */
function page(c: PageContext, title: string, json: string, body: Raw): string {
  return h`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${title} · Forest index</title>
<link rel="stylesheet" href="/pages.css">
<link rel="alternate" type="application/json" href="${json}">
</head>
<body>
${c.notice === null ? '' : h`<p class="strip">${c.notice}</p>\n`}<div class="wrap">
<header class="top">
  <a href="/" aria-label="Forest index">${MARK}</a>
  <a class="to-app" href="https://app.forest.foundation">Open the app</a>
</header>
${body}
<footer class="foot">
  <nav><a href="${README}">About this index</a><a href="${json}">This page as JSON</a><a href="https://forest.foundation">Forest</a><a href="https://forest.foundation/privacy">Privacy</a><a href="https://forest.foundation/terms">Terms</a></nav>
  <p>${CREDIT}</p>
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
type MarketShown = { name: string; offers: number; requests: number }
type Where = { lat: string; lon: string; radiusKm: number; caption: string | null } | null

const marketName = (name: string) => wordsOf(name)

/**
 * The tag of a listing, in its market's colour, deep for an offer and light for a request: its role
 * and side, "Tutor offers", and its market before them where no one market is chosen.
 */
function tagOf(l: ListingShown, inMarket: boolean): Raw {
  if (l.market === null || l.role === null || l.side === null) return h``
  const words = inMarket ? `${wordsOf(l.role)} ${l.side}` : `${marketName(l.market)} · ${l.role} ${l.side}`
  return h`<span class="tag m-${colourOf(l.market)} ${l.side === 'offers' ? 'deep' : 'light'}">${words}</span>`
}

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

/** A result card, one link: its photo, its tag, its title with its price, then the rating and the place. */
function card(c: PageContext, l: ListingShown, inMarket: boolean): Raw {
  const photo = photosOf(c, l)[0]
  const price = priceOf(c, l)
  const caption = captionOf(c, l)
  const rating = l.by.rating
  const facts = rating === null && caption === null ? '' : h`
        <p class="facts">${rating === null ? '' : h`${STAR}${rating.value.toFixed(1)} (${rating.count})`}${caption === null ? '' : h`<span>${rating === null ? '' : '· '}${caption}</span>`}</p>`
  return h`<li class="result card">${photo ? h`<img class="thumb" src="${photo}" alt="" loading="lazy">` : ''}
      <div class="text">
        ${tagOf(l, inMarket)}
        <div class="line"><h2><a href="${listingPath(l)}">${titleOf(l)}</a></h2>${price === null ? '' : h`<span class="price">${price}</span>`}</div>${facts}
      </div>
    </li>`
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
  let place = ''
  if (where) place = where.caption ?? read({ type: 'place' } as Asked, where, c.pinned.shapes.lists)
  const words = q ? `“${q}”` : ''
  const head = market ? (words ? `${words} in ${marketName(market)}` : marketName(market)) : words
  if (!head && !place) return 'Newest'
  if (!place) return head
  if (!where?.caption) return head ? `${head}, ${place.charAt(0).toLowerCase()}${place.slice(1)}` : place
  return head ? `${head} near ${place}` : `Near ${place}`
}

export type SearchShown =
  | { ok: { where: Where; listings: ListingShown[]; cursor: string | null } }
  | { said: string; why?: string }

/** How many listings a market lists, in words: "3 offers · 1 request", a side with none left out. */
function countsOf(m: MarketShown): string {
  const side = (n: number, one: string) => (n === 0 ? [] : [`${n} ${n === 1 ? one : `${one}s`}`])
  return [...side(m.offers, 'offer'), ...side(m.requests, 'request')].join(' · ')
}

/**
 * The search page. With nothing asked, the front: a tile for each market that lists something, then
 * the newest. With a filter, the markets that list something and the one chosen, what was understood,
 * side and order. Then the results and More.
 */
export function searchPage(c: PageContext, params: URLSearchParams, answer: SearchShown, markets: MarketShown[]): string {
  const market = params.get('market')
  const side = params.get('side')
  const order = params.get('order') ?? 'newest'
  const where = 'ok' in answer ? answer.ok.where : null
  const json = `/v1/listings${params.size ? `?${params}` : ''}`
  const filtered = [...params.keys()].some((k) => k !== 'order' && k !== 'after')
  const front = ![...params.keys()].some((k) => k !== 'after')
  const title = front ? 'Newest' : 'ok' in answer ? understood(params, where, c) : 'Search'
  const listing = markets.filter((m) => m.offers + m.requests > 0)
  const count = (m: MarketShown) => (side === 'offers' ? m.offers : side === 'requests' ? m.requests : m.offers + m.requests)
  const sideLink = (value: string | undefined, words: string) =>
    h`<li><a href="${linkWith(params, { side: value })}"${(side ?? undefined) === value ? new Raw(' aria-current="true"') : ''}>${words}</a></li>`
  const orderLink = (value: string, words: string) =>
    h`<li><a href="${linkWith(params, { order: value === 'newest' ? undefined : value })}"${order === value ? new Raw(' aria-current="true"') : ''}>${words}</a></li>`
  let results: Raw
  if ('said' in answer) results = h`<p class="said">${answer.said}${answer.why === undefined ? '' : h`<br><small class="mute">${answer.why}</small>`}</p>`
  else if (!answer.ok.listings.length && answer.ok.cursor === null) results = h`<p class="none">${filtered ? 'Nothing found.' : 'Nothing here yet.'}</p>`
  else
    results = h`<ol class="results">
    ${answer.ok.listings.map((l) => card(c, l, market !== null))}
  </ol>${answer.ok.cursor === null ? '' : h`
  <a class="btn more" href="${linkWith(params, { after: answer.ok.cursor }, true)}">More</a>`}`
  const nav = front
    ? listing.length
      ? h`<nav class="tiles" aria-label="Markets">
  ${listing.map((m) => h`<a class="tile m-${colourOf(m.name)} deep" href="${linkWith(new URLSearchParams(), { market: m.name })}"><b>${marketName(m.name)}</b><span>${countsOf(m)}</span></a>`)}
</nav>`
      : ''
    : h`<nav class="markets" aria-label="Markets">
  <a href="${linkWith(params, { market: undefined, order: undefined, ...fieldsOff(params) })}"${market ? '' : new Raw(' aria-current="page"')}>Everything</a>
  ${markets.filter((m) => m.offers + m.requests > 0 || m.name === market).map(
    (m) => h`<a href="${linkWith(params, { market: m.name, ...fieldsOff(params) })}"${market === m.name ? new Raw(' aria-current="page"') : ''}>${marketName(m.name)}${count(m) > 0 ? h` <small>${count(m)}</small>` : ''}</a>`,
  )}
</nav>`
  const head = front
    ? h`<div class="head"><h1>${title}</h1></div>`
    : h`<div class="head">
    <h1>${title}</h1>
    <nav class="sort" aria-label="Show">
      <ul>${sideLink(undefined, 'All')}${sideLink('offers', 'Offers')}${sideLink('requests', 'Requests')}</ul>
      ${market ? h`<ul>${orderLink('newest', 'Newest')}${orderLink('top', 'Top rated')}</ul>` : ''}
    </nav>
  </div>`
  const body = h`<form class="find" action="/listings" method="get" role="search">
  ${market ? h`<input type="hidden" name="market" value="${market}">` : ''}${side ? h`<input type="hidden" name="side" value="${side}">` : ''}<label><span class="hide">Search</span><input name="q" type="search" value="${params.get('q') ?? ''}" placeholder="Search" autocomplete="off" maxlength="200"></label>
  <label><span class="hide">Near</span><input name="where" type="text" value="${params.get('where') ?? ''}" placeholder="Near" autocomplete="off" maxlength="100"></label>
  <button class="btn" type="submit" aria-label="Search">${LOOK}<span>Search</span></button>
</form>
${nav}
<main>
  ${head}
  ${results}
</main>`
  return page(c, front ? 'Forest index' : title, json, body)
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

/** The person, compact: their short profile id and role, three numbers with a word under each, and reports when any count. */
function personOf(l: ListingShown, reports: number): Raw {
  const b = l.by
  const num = (word: string, value: Raw | string | number) => h`<div><dt>${word}</dt><dd>${value}</dd></div>`
  const word = (word: string, w: string) => h`<div><dt>${word}</dt><dd class="word">${w}</dd></div>`
  const trust = b.tag === 'new' ? word('Trust', 'New') : b.tag === 'outdated' ? word('Trust', 'Outdated') : b.trust === null ? word('Trust', 'Not yet') : num('Trust', b.trust)
  return h`<aside class="side">
    <section class="person card" aria-label="The person">
      <p class="who"><strong>${short(l.profileId!)}</strong>${l.role ? h`<span class="mute">${wordsOf(l.role)}</span>` : ''}</p>
      <dl class="nums">
        ${b.confidence === null ? word('Confidence', 'Not yet') : num('Confidence', b.confidence)}
        ${b.rating === null ? word('Rating', 'Not yet') : num('Rating', h`${b.rating.value.toFixed(1)}<small> (${b.rating.count})</small>`)}
        ${trust}
      </dl>
      ${reports > 0 ? h`<p class="warn">${reports} ${reports === 1 ? 'report counts' : 'reports count'} against this person.</p>` : ''}
      <a class="what" href="${README}#confidence-trust-and-voice">What these mean</a>
    </section>
  </aside>`
}

/** A review, as the reviews about a profile id show it: the writer's short profile id, the date, the score, the text. */
function reviewOf(r: Said, now: number): Raw {
  const score = textOf(r.body?.score)
  const text = textOf(r.body?.text)
  return h`<article class="review card">
      <header><strong>${short(r.writer ?? r.folder)}</strong>${dateOf(r.time, now)}${score === null ? '' : h`<b>${STAR}${score}</b>`}</header>
      ${text === null ? '' : h`<p>${text}</p>`}
    </article>`
}

/** A link answer: a link only when it is http or https, else its words. */
function linkOf(text: string): Raw {
  const url = URL.parse(text)
  if (url && (url.protocol === 'http:' || url.protocol === 'https:')) return h`<a href="${url.href}" rel="nofollow noopener noreferrer">${text}</a>`
  return h`${text}`
}

export type ReviewsShown = { reports: number; reviews: Said[]; cursor: string | null }

/** A listing's page: its tag, title and one quiet line, photos, its description as written, every other answer, the person and their reviews. */
export function listingPage(c: PageContext, l: ListingShown, reviews: ReviewsShown | null, json: string): string {
  const title = titleOf(l)
  const asked = askedOf(c, l)
  const answered = (f: Asked) => l.body !== null && Object.hasOwn(l.body, f.name)
  const price = firstOf(c, l, 'price')
  const place = firstOf(c, l, 'place')
  const quiet = [place && answerWords(c, l, place, false)].filter((x): x is string => !!x)
  const photos = photosOf(c, l)
  const description = textOf(l.body?.description)
  // The price in the lead is not said again as a row.
  const rows = asked.filter((f) => answered(f) && f !== price && f.name !== 'title' && f.name !== 'description' && f.type !== 'photo')
  const shown = reviews?.reviews.filter((r) => r.counts) ?? []
  const why = l.listed ? null : `${NOT_LISTED[l.why ?? ''] ?? 'This index does not list it.'}${l.says ? ` It says: ${l.says}` : ''}`
  const back = l.market ? `/listings?market=${encodeURIComponent(l.market)}` : '/listings'
  const body = h`
<a class="back" href="${back}">${BACK}${l.market ? marketName(l.market) : 'Search'}</a>
<article class="offer">
  <div class="main">
    ${why === null ? '' : h`<p class="said">${why}</p>`}
    <header class="lead">
      <p>${tagOf(l, true)}</p>
      <h1>${title}</h1>
      <p class="facts mute">${price ? h`<b>${answerWords(c, l, price, false)}</b> · ` : ''}${quiet.map((q) => h`${q} · `)}${dateOf(l.time, c.now, true)}</p>
    </header>
    ${photos.length ? h`<div class="photos">${photos.map((u) => h`<img src="${u}" alt="">`)}</div>` : ''}
    ${description === null ? '' : h`<p class="words">${description}</p>`}
    ${rows.length ? h`<dl class="fields">
      ${rows.map((f) => h`<div><dt>${f.label}</dt><dd>${f.type === 'link' && typeof l.body![f.name] === 'string' ? linkOf(l.body![f.name] as string) : answerWords(c, l, f, true)}</dd></div>`)}
    </dl>` : ''}
  </div>
  ${l.profileId === null ? '' : personOf(l, reviews?.reports ?? 0)}
  ${shown.length || reviews?.cursor ? h`<section class="reviews" aria-labelledby="rv">
    <h2 id="rv">Reviews</h2>
    ${shown.map((r) => reviewOf(r, c.now))}
    ${reviews?.cursor ? h`<a class="btn more" href="${listingPath(l)}?after=${reviews.cursor}">More</a>` : ''}
  </section>` : ''}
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
