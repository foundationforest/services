// The pages: the search and a listing's page answer, drawn from the JSON routes' own answers; a
// stranger's text never becomes markup, in text or in an attribute; no page holds a script, and every
// page is sent with a policy that allows none; GET / still answers JSON to a JSON reader; one market
// lists Top rated unless Newest is asked; the notice shows in the banner on every page and at GET /
// while it is set; a phone's top is one row, with Open the app at the end of a search page; the
// front's Newest is short, with See all; the footer is one quiet line.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { type Body, type Entry, entry } from '@foundationforest/hosts'
import { ANIMALS, animalOf, icon, loadIcons } from '../src/icons.ts'
import { COLOURS, NEWEST, colourOf, esc, wantsHtml } from '../src/pages.ts'
import { NO_PLACE } from '../src/search.ts'
import { FILL_READS } from '../src/api.ts'
import { PINNED, type Person, answer, fakeHost, fieldOf, handshake, ownProof, pagesOf, person, profileOf, roleAsking, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = 1_000_000
/** A market whose offers ask for a link. */
const M = roleAsking(['link'])
const LINK = fieldOf(M.label, 'link')
/** A market whose offers ask for a photo. */
const P = roleAsking(['photo'])
const PHOTO = fieldOf(P.label, 'photo')
const PRICE = fieldOf(M.label, 'price')
const NOTICE = 'Test network <b>& "all"</b>'

/** What a stranger writes, each a way text could try to become markup, a script or a style. */
const HOSTILE = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' onmouseover='alert(1)", '<style>body{display:none}</style>', '</title><svg onload=alert(1)>']
const TAGS = new Set(['html', 'head', 'meta', 'title', 'link', 'body', 'p', 'div', 'header', 'a', 'svg', 'polyline', 'line', 'path', 'form', 'input', 'label', 'span', 'button', 'nav', 'h1', 'h2', 'small', 'main', 'ol', 'li', 'time', 'img', 'ul', 'footer', 'article', 'dl', 'dt', 'dd', 'aside', 'section', 'strong', 'b', 'em', 'br', 'details', 'summary', 'datalist', 'option'])

const [seller, buyer, shop] = await Promise.all([person(70, M.label), person(71, M.other), person(72, P.label)])

/** One host serving these entries, and an index reading it, its clock at T + 1 hour. */
async function world(t: { after: (fn: () => unknown) => void }, served: Entry[], notice: string | null = NOTICE) {
  const host = await fakeHost((at) => pagesOf(served)(at))
  const started = await startIndex([host.url], { now: () => T + 3_600_000, notice })
  t.after(async () => {
    await started.index.close()
    host.server.close()
  })
  await started.index.pass()
  await started.index.pass()
  return { ...started, host }
}

const folder = async (p: Person, host: string) => [profileOf(p, [host], T), await ownProof(p, T)]

/** A page as a browser asks for it: its status, headers and HTML. */
async function page(url: string, path: string) {
  const res = await fetch(url + path, { headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } })
  return { status: res.status, headers: res.headers, html: await res.text() }
}

/** What every page holds to: sent with a policy that runs no script, and markup of only the tags the pages use, no handler, no script link. */
function holds(p: { headers: Headers; html: string }, where: string) {
  assert.equal(p.headers.get('content-type'), 'text/html; charset=utf-8', where)
  const csp = p.headers.get('content-security-policy')!
  // Images from any https origin, where a host's files redirect to, and from a listed host that is not https: these tests' on loopback.
  assert.match(csp, /^default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' https: http:\/\/127\.0\.0\.1:[0-9]+; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/, where)
  assert.doesNotMatch(csp, /script|unsafe/, where)
  assert.equal(p.headers.get('referrer-policy'), 'no-referrer', where)
  assert.equal(p.headers.get('set-cookie'), null, where)
  for (const [, name] of p.html.matchAll(/<\/?([a-zA-Z][^\s>/]*)/g)) assert.ok(TAGS.has(name!.toLowerCase()), `${where}: <${name}>`)
  for (const [tag] of p.html.matchAll(/<[a-zA-Z][^>]*>/g)) {
    // Each attribute's value is between double quotes, escaped, so with the values out only names are left.
    assert.doesNotMatch(tag.slice(1).replace(/"[^"]*"/g, '""'), /\son[a-z]+\s*=|\sstyle\s*=|['<]/i, where)
    for (const [, value] of tag.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) assert.match(value!, /^(\/|https?:\/\/|mailto:support@forest\.foundation\?subject=)/, `${where}: ${tag}`)
  }
}

test('the search and a listing\'s page, from their JSON, with a stranger\'s text always as text', async (t) => {
  const served: Entry[] = []
  const { index, url, host: h } = await world(t, served)
  served.push(...(await folder(seller, h.url)), ...(await folder(buyer, h.url)), ...(await folder(shop, h.url)))
  // A photo, and the first other field the market's preview names that is a choice, answered.
  const sha256 = 'ab'.repeat(32)
  const shown = PINNED.fields(P.label)!.find((f) => f.type === 'choice' && !f.when && PINNED.shapes.market(P.market)!.preview?.includes(f.name))!
  served.push(entry(shop.writer, 'listing/photo', { title: 'With a photo', [PHOTO.name]: answer(PHOTO, sha256), [shown.name]: answer(shown, shown.choices![0]!.value) }, T + 9, [{ sha256, type: 'image/jpeg', size: 10 }]))
  const body: Body = {
    title: HOSTILE[0]!,
    description: HOSTILE.join('\n'),
    [LINK.name]: `https://example.org/"><img/src=x/onerror=alert(1)>?q='&x="1"`,
    contact: `https://contact.example ${HOSTILE[2]}`,
    [PRICE.name]: answer(PRICE, { amount: '60', currency: 'USD' }),
  }
  served.push(entry(seller.writer, 'listing/one', body, T + 10))
  // Not listed: a link that is no web link does not fit, and becomes no link.
  served.push(entry(seller.writer, 'listing/two', { title: HOSTILE[3]!, [LINK.name]: 'javascript:alert(1)' }, T + 11))
  served.push(entry(buyer.writer, 'review/1', {
    subject: { profileId: seller.profileId }, score: '9', text: HOSTILE[4]!, listing: { folder: seller.folder, id: 'one' },
    handshake: handshake(seller, { folder: buyer.folder }, T + 5),
  }, T + 12))
  await index.pass()
  await index.pass()

  // The JSON says it is listed; the pages draw that answer.
  const json = await (await fetch(`${url}/v1/listings/${seller.folder}/one`)).json()
  assert.equal(json.listed, true, JSON.stringify([json.why, json.says]))

  const search = await page(url, `/listings?market=${M.market}&q=`)
  assert.equal(search.status, 200)
  holds(search, 'search')
  assert.ok(search.html.includes(`<a href="/listings/${seller.folder}/one">${esc(HOSTILE[0]!)}</a>`))
  // One market lists Top rated when no order is asked, and its JSON link says so; an empty parameter is not given.
  assert.ok(search.html.includes(`<link rel="alternate" type="application/json" href="/v1/listings?market=${M.market}&amp;order=top">`))
  assert.match(search.html, /<ul><li><a href="[^"]*" aria-current="true">Top rated<\/a><\/li><li><a href="[^"]*order=newest">Newest<\/a><\/li><\/ul>/)
  assert.ok((await page(url, `/listings?market=${M.market}&order=newest`)).html.includes(`href="/v1/listings?market=${M.market}&amp;order=newest"`))
  assert.ok(search.html.includes(`<p class="banner">${esc(NOTICE)}</p>`))
  // A card: a square with its market's icon on its colour, the title with the first price beside it;
  // an offer, in the market chosen, with no rating and no place: no quiet line.
  loadIcons([])
  const market = (name: string) => PINNED.shapes.market(name)!.icon
  assert.ok(search.html.includes(`<span class="pic m-${colourOf(M.market)} deep">${icon(market(M.market), 'fill', 28)}</span>`))
  assert.match(search.html, /<h2><a [^>]+>[^<]+<\/a><\/h2><span class="price">\$60<\/span><\/div><\/div><\/li>/)
  assert.doesNotMatch(search.html, /<time|class="chip"|Confidence|class="tag/)
  // A result with a photo still shows its market's icon, never the photo, nor the preview's fields;
  // the photo is on the listing's own page.
  const photoCard = (await page(url, `/listings?market=${P.market}`)).html
  assert.doesNotMatch(photoCard, /class="facts"|[0-9] photos?\b|<img/)
  assert.match(photoCard, /<span class="pic m-[a-z]+ deep"><svg [^]*?<\/svg><\/span>/)
  assert.match((await page(url, `/listings/${shop.folder}/photo`)).html, new RegExp(`<dt>${PHOTO.label}</dt>|class="photos"`))
  for (const words of ['Offers', 'Requests', 'Newest', 'Top rated', 'Everything', 'About']) assert.ok(search.html.includes(`>${words}</a>`), words)
  assert.doesNotMatch(search.html, />All<\/a>/)
  // Offers or requests: the one chosen links to both, the other to itself.
  const offers = await page(url, `/listings?market=${M.market}&side=offers`)
  assert.ok(offers.html.includes(`<li><a href="/listings?market=${M.market}" aria-current="true">Offers</a></li><li><a href="/listings?market=${M.market}&amp;side=requests">Requests</a></li>`))
  // The place names' credit, small, as GeoNames' license asks: its source, its license, and that they were adapted.
  assert.ok(search.html.includes('<small>Place names from <a href="https://www.geonames.org">GeoNames</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, adapted</small>'))
  // The top: the mark, the search with its place, and Open the app, in one header.
  assert.match(search.html, /<header class="top with-find">\s*<a class="home" href="\/" aria-label="Forest index"><svg class="mark"[^]*?<\/svg><\/a>\s*<form class="find" action="\/listings" method="get" role="search">[^]*?<div class="bar">[^]*?<div class="near">[^]*?<\/form><a class="to-app" href="https:\/\/app\.forest\.foundation">Open the app<\/a>\s*<\/header>/)
  // A market's page: its square and name as a menu to the others and Everything, its shape's line
  // for what it is, then the filters. The menu holds only markets that list something, even the one chosen.
  const listing = [M.market, P.market]
  const empty = PINNED.shapes.directory.markets.map((m) => m.name).filter((m) => !listing.includes(m))
  const name = (m: string) => `${m.charAt(0).toUpperCase()}${m.slice(1).replaceAll('-', ' ')}`
  const menu = (html: string) => /<details class="pick">[^]*?<\/details>/.exec(html)![0]
  assert.equal(
    menu(search.html),
    `<details class="pick"><summary><span class="pic m-${colourOf(M.market)} deep">${icon(market(M.market), 'fill', 18)}</span><h1>${name(M.market)}</h1>${icon('caret-down', 'bold', 16, 'caret')}</summary><ul class="menu">` +
      `<li><a href="/listings"><span class="pic all">${icon('squares-four', 'fill', 16)}</span>Everything</a></li>` +
      [...listing].sort().map((m) => `<li><a href="/listings?market=${m}"${m === M.market ? ' aria-current="page"' : ''}><span class="pic m-${colourOf(m)} deep">${icon(market(m), 'fill', 16)}</span>${name(m)}</a></li>`).join('') +
      '</ul></details>',
  )
  assert.ok(search.html.includes(`</details><p class="about">${esc(PINNED.shapes.market(M.market)!.summary)}</p><nav class="sort" aria-label="Show">`))
  assert.doesNotMatch(search.html, /class="markets"/)
  const chosen = (await page(url, `/listings?market=${empty[0]}`)).html
  assert.ok(menu(chosen).includes(`<h1>${name(empty[0]!)}</h1>`))
  assert.equal([...menu(chosen).matchAll(/<li>/g)].length, 3)
  assert.ok(!menu(chosen).includes(`market=${empty[0]}`))
  // Across markets: Everything, with no line.
  const everything = (await page(url, '/listings?q=test')).html
  assert.ok(menu(everything).startsWith(`<details class="pick"><summary><span class="pic all">${icon('squares-four', 'fill', 18)}</span><h1>Everything</h1>`))
  assert.ok(menu(everything).includes('<li><a href="/listings?q=test" aria-current="page"><span class="pic all">'))
  assert.doesNotMatch(everything, /class="about"/)
  assert.ok(chosen.includes('<p class="none">Nothing found.</p>'))
  const front = (await page(url, '/')).html
  holds({ headers: (await page(url, '/')).headers, html: front }, 'front')
  assert.doesNotMatch(front, /class="markets"|class="sort"|class="pick"/)
  assert.ok(front.includes(`<a class="tile m-${colourOf(M.market)} deep" href="/listings?market=${M.market}">${icon(market(M.market), 'fill', 24)}${icon(market(M.market), 'regular', 86, 'big')}<div><b>`))
  assert.equal([...front.matchAll(/<a class="tile m-[a-z]+ deep" href="\/listings\?market=[a-z-]+">(<svg [^]*?<\/svg>){2}<div><b>[^<]+<\/b><span>1 listing<\/span><\/div><\/a>/g)].length, 2)
  assert.ok(front.includes('<div class="head"><h1>Newest</h1></div>'))
  assert.ok(front.includes('<title>Forest index</title>'))
  // With no market chosen, a card's quiet line names its market.
  // Each part of a quiet line in a tag of its own, the dots drawn between by the stylesheet, never in the text.
  assert.ok(front.includes(`<p class="facts dots"><span>${PINNED.shapes.market(M.market)!.name.charAt(0).toUpperCase()}${M.market.slice(1).replaceAll('-', ' ')}</span></p>`))
  assert.doesNotMatch(front, /·<\/span>|<span>·/)

  const one = await page(url, `/listings/${seller.folder}/one`)
  assert.equal(one.status, 200)
  holds(one, 'listing')
  assert.match(one.html, /<header class="top">\s*<a class="home" href="\/" aria-label="Forest index"><svg class="mark"[^]*?<\/svg><\/a>\s*<a class="to-app" href="https:\/\/app\.forest\.foundation">Open the app<\/a>\s*<\/header>/)
  for (const text of HOSTILE) assert.ok(one.html.includes(esc(text)), text)
  // An https link becomes a link that sends no referrer; the contact never does.
  assert.ok(one.html.includes(`<a href="${esc(new URL(body[LINK.name] as string).href)}" rel="nofollow noopener noreferrer">${esc(body[LINK.name] as string)}</a>`))
  assert.ok(one.html.includes(`<dd>${esc(body.contact as string)}</dd>`))
  assert.ok(one.html.includes(`href="/v1/listings/${seller.folder}/one"`))
  assert.ok(one.html.includes('<h2 id="rv">Reviews</h2>'))
  assert.ok(one.html.includes(`<strong>${seller.profileId.slice(0, 6)}…</strong>`))
  // The way back to its market, with its square; the lead: the title, the price, not again as a row,
  // and the date; the person as the app draws them, their animal from the listing's folder id, and
  // three numbers, a word where there is none.
  assert.ok(one.html.includes(`<a class="back" href="/listings?market=${M.market}">${icon('arrow-left', 'bold', 18)}<span class="pic m-${colourOf(M.market)} deep">${icon(market(M.market), 'fill', 15)}</span>${PINNED.shapes.market(M.market)!.name.charAt(0).toUpperCase()}${M.market.slice(1).replaceAll('-', ' ')}</a>`))
  assert.doesNotMatch(one.html, /class="kind"/)
  assert.match(one.html, /<h1>[^<]+<\/h1>\s*<p class="price">\$60<\/p>\s*<p class="mute dots"><time datetime="[0-9-]+">[0-9]+ [A-Z][a-z]+ [0-9]{4}<\/time><\/p>/)
  assert.ok(one.html.includes(`<span class="avatar m-${colourOf(M.market)}" aria-hidden="true">${icon(animalOf(seller.folder), 'regular', 27)}<span class="corner">${icon(market(M.market), 'fill', 11)}</span></span>`))
  assert.ok(one.html.includes(`<span class="avatar small m-${colourOf(M.market)}" aria-hidden="true">${icon(animalOf(buyer.profileId), 'regular', 21)}</span>`), 'a review\'s writer by their profile id')
  // Tell Forest: a mail to Forest naming the listing by its folder id and id, as the app's does.
  assert.ok(one.html.includes(`<a class="tell" href="mailto:support@forest.foundation?subject=${esc(encodeURIComponent(`About the listing "${HOSTILE[0]}" at ${seller.folder}/one`))}">`))
  assert.ok(!one.html.includes(`<dt>${PRICE.label}</dt>`))
  assert.match(one.html, /<div><dt>Rating<\/dt><dd class="word">Not yet<\/dd><\/div>/)
  assert.ok(one.html.includes('#confidence-trust-and-voice">What these mean</a>'))

  const two = await page(url, `/listings/${seller.folder}/two`)
  assert.equal(two.status, 200)
  holds(two, 'a listing not listed')
  assert.match(two.html, /<p class="said">This index does not list it: it does not fit what its market asks\. It says: /)
  assert.ok(two.html.includes(`<dd>javascript:alert(1)</dd>`))
  assert.ok(two.html.includes(esc(HOSTILE[3]!)))

  // Held nowhere, or no listing's path: a page, never JSON.
  const missing = await page(url, `/listings/${seller.folder}/none`)
  assert.equal(missing.status, 404)
  holds(missing, '404')
  assert.equal((await page(url, '/listings/x/y')).status, 400)
  assert.equal((await page(url, '/nowhere')).status, 404)
  const bad = await page(url, `/listings?market=${encodeURIComponent(HOSTILE[1]!)}`)
  assert.equal(bad.status, 400)
  holds(bad, '400')
  assert.match(bad.html, /<p class="said">This search could not be read\.<br><small class="mute">market: [^<]+<\/small><\/p>/)
  // A place it does not know, in one short line on the page, alone; the JSON's why does not change.
  const nowhere = await page(url, '/listings?where=Qqzzx')
  assert.equal(nowhere.status, 400)
  assert.ok(nowhere.html.includes('<main>\n  \n  <p class="said">No place found for “Qqzzx”.</p>\n</main>'))
  assert.ok(nowhere.html.includes('name="where" type="text" value="Qqzzx"'), 'the form stays filled')
  assert.deepEqual(await (await fetch(url + '/v1/listings?where=Qqzzx')).json(), { error: 'bad_request', why: NO_PLACE })
  assert.ok(bad.html.includes(`name="market" value="${esc(HOSTILE[1]!)}"`), 'the form stays filled')

  // The files the pages load, from the index itself, the same to a JSON reader; the tab icons linked as forest.foundation links them.
  for (const [path, type] of [['/pages.css', 'text/css; charset=utf-8'], ['/figtree.woff2', 'font/woff2'], ['/icon.svg', 'image/svg+xml'], ['/icon-180.png', 'image/png']]) {
    const res = await fetch(url + path, { headers: { accept: 'application/json' } })
    assert.deepEqual([res.status, res.headers.get('content-type')], [200, type])
    assert.ok((await res.bytes()).length > 300)
  }
  assert.ok(one.html.includes('<link rel="icon" href="/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/icon-180.png">'))
  assert.equal((await fetch(url + '/listings', { method: 'POST' })).status, 405)
})

test('a search page fills itself from the next cursors when its JSON pages come back short, at most FILL_READS reads, and More goes on from the last', async (t) => {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served)(at))
  t.after(() => host.server.close())
  served.push(...(await folder(seller, host.url)))
  for (let i = 0; i < 12; i++) served.push(entry(seller.writer, `listing/n${i}`, { title: `Listing ${i}` }, T + 100 + i))
  // Each JSON page visits one listing, so each comes back with one and a cursor.
  const open = async (searchPage: number) => {
    const started = await startIndex([host.url], { now: () => T + 3_600_000, choices: { searchScan: 1, searchPage } })
    t.after(() => started.index.close())
    await started.index.pass()
    await started.index.pass()
    return started.url
  }
  const path = `/listings?market=${M.market}&order=newest`
  const three = await open(3)
  const one = await (await fetch(`${three}/v1${path}`)).json()
  assert.equal(one.listings.length, 1, 'the JSON does not change')
  const cards = (html: string) => [...html.matchAll(/<li class="result card">/g)].length
  const filled = (await page(three, path)).html
  assert.equal(cards(filled), 3)
  let cursor = one.cursor
  for (let i = 1; i < 3; i++) cursor = (await (await fetch(`${three}/v1/listings?market=${M.market}&order=newest&after=${cursor}`)).json()).cursor
  assert.ok(filled.includes(`<a class="btn more" href="/listings?market=${M.market}&amp;after=${cursor}&amp;order=newest">More</a>`))
  assert.equal(cards((await page(await open(20), path)).html), FILL_READS)
})

/** The stylesheet's queries: a laptop's, and a phone's, below it. */
const LAPTOP = '(min-width: 900px)'
const PHONE = '(max-width: 899.98px)'

/** The declarations of one rule of pages.css: outside every @media block, or inside the one of `media`. */
function rule(selector: string, media?: string): string {
  const css = readFileSync(new URL('../src/pages.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '')
  // A block ends at its first closing brace at the start of a line: the rules inside are indented.
  const text = media === undefined ? css.replace(/@media [^{]*\{[^]*?\n\}/g, '') : css.slice(css.indexOf(`@media ${media} {`), css.indexOf('\n}', css.indexOf(`@media ${media} {`)))
  assert.ok(media === undefined || css.includes(`@media ${media} {`), media)
  const found = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').map((x) => x.trim()).includes(selector))
  assert.equal(found.length, 1, `${selector} in ${media ?? 'the base'}`)
  return found[0]![2]!
}

test('a phone\'s top is one row: the mark, the search and the place\'s pin, filled while a place is set; Open the app at the end of a search page; the footer one quiet line', async (t) => {
  const { url } = await world(t, [])
  const front = (await page(url, '/')).html
  const near = (await page(url, '/listings?where=Chamber%C3%AD')).html
  // On a phone the mark, the search and the place, one row, and Open the app not there; on a laptop
  // one row as before, Open the app at its end.
  assert.match(rule('.top.with-find'), /grid-template-areas: "home bar near";/)
  assert.match(rule('.top.with-find .home'), /grid-area: home;/)
  assert.match(rule('.bar'), /grid-area: bar;/)
  assert.match(rule('.near'), /grid-area: near;/)
  assert.match(rule('.top.with-find .to-app'), /display: none;/)
  assert.match(rule('.top.with-find', LAPTOP), /grid-template-areas: "home bar near \. app";/)
  assert.match(rule('.top.with-find .to-app', LAPTOP), /display: inline-flex;/)
  // The place on a phone: a round pin, its name read aloud, not shown, filled while a place is set,
  // and the x for anywhere beside its open field; on a laptop the pill with its name, as before.
  assert.match(rule('.near summary', PHONE), /width: 44px; height: 44px;/)
  assert.match(rule('.near summary > span', PHONE), /clip-path: inset\(50%\);/)
  assert.match(rule('.near summary .caret', PHONE), /display: none;/)
  assert.match(rule('.near.set summary', PHONE), /background: var\(--btn-bg\);/)
  assert.match(rule('.near details[open] ~ .clear', PHONE), /display: grid;/)
  assert.match(rule('.near summary .within', LAPTOP), /display: inline;/)
  assert.match(front, /<div class="near"><details><summary><svg [^]*?<\/svg><span>Anywhere<\/span>/)
  assert.match(near, /<div class="near set"><details><summary><svg [^]*?<\/svg><span>Chamberí<span class="within">, Madrid<\/span><\/span>/)
  // Open the app: in the top, for a laptop, and at the end of a search page, above the footer's line, for a phone.
  const foot = (html: string) => /<footer class="foot">[^]*?<\/footer>/.exec(html)![0]
  const line = '<p class="dots"><a href="https://github.com/foundationforest/services/tree/main/index">About</a><small>Place names from <a href="https://www.geonames.org">GeoNames</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, adapted</small></p>'
  for (const html of [front, near]) {
    assert.match(html, /<\/form><a class="to-app" href="https:\/\/app\.forest\.foundation">Open the app<\/a>\s*<\/header>/)
    assert.equal(foot(html), `<footer class="foot">\n  <a class="to-app" href="https://app.forest.foundation">Open the app</a>\n  ${line}\n</footer>`)
  }
  assert.match(rule('.foot .to-app', LAPTOP), /display: none;/)
  // A page with no search keeps Open the app in its one-row top, and its footer is the line alone.
  const none = (await page(url, '/nowhere')).html
  assert.match(none, /<header class="top">\s*<a class="home"[^]*?<\/a>\s*<a class="to-app" href="https:\/\/app\.forest\.foundation">Open the app<\/a>\s*<\/header>/)
  assert.equal(foot(none), `<footer class="foot">\n  ${line}\n</footer>`)
  // The footer's line is About and the place names' credit alone: no JSON, Forest, Privacy or Terms.
  // The JSON is linked in the head, for a reader that asks, nowhere on the page, and answers there.
  for (const html of [front, near, none]) assert.doesNotMatch(foot(html), /JSON|Privacy|Terms|>Forest<|\/v1\//)
  assert.ok(near.includes('<link rel="alternate" type="application/json" href="/v1/listings?where=Chamber%C3%AD">'))
  assert.doesNotMatch(near.slice(near.indexOf('<body>')), /\/v1\//)
  assert.equal((await fetch(`${url}/v1/listings?where=Chamber%C3%AD`)).status, 200)
})

test('the front shows the NEWEST newest, a phone the first 6, then See all, the newest across markets', async (t) => {
  const served: Entry[] = []
  const host = await fakeHost((at) => pagesOf(served)(at))
  t.after(() => host.server.close())
  served.push(...(await folder(seller, host.url)))
  for (let i = 0; i < 12; i++) served.push(entry(seller.writer, `listing/n${i}`, { title: `Listing ${i}` }, T + 100 + i))
  // Each JSON page visits one listing, so each read of a page adds one card, as many as FILL_READS.
  const started = await startIndex([host.url], { now: () => T + 3_600_000, choices: { searchScan: 1 } })
  t.after(() => started.index.close())
  await started.index.pass()
  await started.index.pass()
  assert.equal(NEWEST, 8)
  assert.ok(FILL_READS > NEWEST)
  const front = (await page(started.url, '/')).html
  const newest = /<ol class="results newest">([^]*?)<\/ol>/.exec(front)![1]!
  assert.deepEqual([...newest.matchAll(/<h2><a [^>]+>([^<]+)<\/a>/g)].map((m) => m[1]), [11, 10, 9, 8, 7, 6, 5, 4].map((i) => `Listing ${i}`))
  assert.match(front, /<\/ol>\s*<a class="btn more" href="\/listings\?order=newest">See all<\/a>\s*<\/main>/)
  assert.doesNotMatch(front, />More<\/a>/)
  // A phone shows the first 6, so the end of the page is near.
  assert.match(rule('.newest > :nth-child(n + 7)', PHONE), /display: none;/)
  // See all: the newest across markets, a page of them with More.
  const all = (await page(started.url, '/listings?order=newest')).html
  assert.equal([...all.matchAll(/<li class="result card">/g)].length, FILL_READS)
  assert.ok(all.includes('<h1>Everything</h1>'))
  assert.match(all, /<a class="btn more" href="\/listings\?order=newest&amp;after=[^"]+">More<\/a>/)
})

test('GET / still answers JSON to a JSON reader, with the notice, and a page to a browser', async (t) => {
  const { url } = await world(t, [])
  for (const accept of [undefined, 'application/json', '*/*']) {
    const res = await fetch(url + '/', accept ? { headers: { accept } } : {})
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8', String(accept))
    assert.equal(res.headers.get('vary'), 'accept')
    assert.equal((await res.json()).notice, NOTICE)
  }
  const home = await page(url, '/')
  assert.equal(home.status, 200)
  holds(home, 'GET /')
  assert.equal(home.headers.get('vary'), 'accept')
  assert.ok(home.html.includes('<h1>Newest</h1>'))
  assert.ok(home.html.includes('<p class="none">Nothing here yet.</p>'))
  assert.doesNotMatch(home.html, /class="tiles"/, 'with no listing anywhere, no tiles')
  assert.ok(home.html.includes('href="/v1/listings"'), 'its JSON is the search\'s')
  const found = await page(url, '/listings?q=nothing')
  assert.ok(found.html.includes('<p class="none">Nothing found.</p>'))
  assert.ok(found.html.includes('<h1>Everything</h1>'))
  assert.ok(found.html.includes('<title>“nothing” · Forest index</title>'))
})

test('with no notice set, no banner, and GET / says null', async (t) => {
  const { url } = await world(t, [], null)
  assert.equal((await (await fetch(url + '/')).json()).notice, null)
  assert.doesNotMatch((await page(url, '/')).html, /class="banner"/)
})

test('before its first numbers, a market lists Newest instead of Top rated, and asked for Top rated says it is not ready', async (t) => {
  const { index, url } = await startIndex([])
  t.after(() => index.close())
  const market = PINNED.shapes.directory.markets[0]!.name
  const listed = await page(url, `/listings?market=${market}`)
  assert.equal(listed.status, 200)
  assert.ok(listed.html.includes(`href="/v1/listings?market=${market}&amp;order=newest"`))
  assert.match(listed.html, /aria-current="true">Newest<\/a>/)
  const top = await page(url, `/listings?market=${market}&order=top`)
  assert.equal(top.status, 503)
  assert.ok(top.html.includes('<p class="said">Top rated is not ready yet'))
})

test('the place: Anywhere, or the place searched with an x for the same search anywhere; open where its words found none', async (t) => {
  const { url } = await world(t, [])
  const anywhere = (await page(url, '/')).html
  assert.match(anywhere, /<summary><svg [^]*?<\/svg><span>Anywhere<\/span>/)
  assert.doesNotMatch(anywhere, /class="clear"/)
  const near = (await page(url, '/listings?q=bike&where=Chamber%C3%AD')).html
  // Its caption: the town's name, then what it stands within, which a phone leaves out.
  assert.ok(near.includes('<span>Chamberí<span class="within">, Madrid</span></span>'))
  assert.ok(near.includes('<a class="clear" href="/listings?q=bike" aria-label="Anywhere">'))
  assert.ok(near.includes('name="where" type="text" value="Chamberí"'))
  assert.match((await page(url, '/listings?where=Qqzzx')).html, /<details open><summary>/)
})

test('a person\'s animal by the app\'s rule, and a market\'s icon that Phosphor lacks drawn as a tag', () => {
  let h = 2166136261
  for (const c of 'abc') h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  assert.equal(animalOf('abc'), ANIMALS[h % 7])
  loadIcons(['no-such-icon'])
  assert.equal(icon('no-such-icon', 'fill', 20), icon('tag', 'fill', 20))
  assert.match(icon('tag', 'regular', 20, 'big'), /^<svg class="big" width="20" height="20" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="[^"]+"\/><\/svg>$/)
})

test('a market\'s colour: its own, or one of eight from its name, the same each time, as the app picks it; and what asks for a page', () => {
  const own = { tutoring: 'red', 'home-repair': 'orange', 'stays-work': 'gold', 'sports-coaching': 'teal', tours: 'blue', 'software-development': 'indigo', 'goods-selling': 'purple', 'language-exchange': 'pink' }
  for (const [market, colour] of Object.entries(own)) assert.equal(colourOf(market), colour, market)
  assert.deepEqual(COLOURS, ['red', 'orange', 'gold', 'teal', 'blue', 'indigo', 'purple', 'pink'])
  for (const market of ['pet-sitting', 'home-cleaning', 'volunteering']) {
    let h = 0
    for (const c of market) h = (h * 31 + c.charCodeAt(0)) >>> 0
    assert.equal(colourOf(market), COLOURS[h % 8], market)
  }
  assert.equal(esc(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;')
  assert.ok(wantsHtml('text/html,application/xhtml+xml'))
  assert.ok(!wantsHtml('application/json'))
  assert.ok(!wantsHtml('*/*'))
  assert.ok(!wantsHtml(undefined))
})

test('every result\'s square is its market\'s deep colour, a request\'s too, as the market\'s tile; and Request leads its quiet line', async (t) => {
  const looks = PINNED.shapes.directory.markets.find((m) => !m.roles.some((r) => r.listings === 'offers'))!
  const partner = await person(74, `${looks.name}/${looks.roles[0]!.role}`)
  const served: Entry[] = []
  const { index, url, host: h } = await world(t, served)
  served.push(...(await folder(buyer, h.url)), ...(await folder(partner, h.url)))
  served.push(entry(buyer.writer, 'listing/wanted', { title: 'Wanted' }, T + 20), entry(partner.writer, 'listing/tandem', { title: 'Tandem' }, T + 21))
  await index.pass()
  await index.pass()
  const front = (await page(url, '/')).html
  assert.match(front, new RegExp(`<span class="pic m-${colourOf(M.market)} deep">[^]*?<h2><a href="/listings/${buyer.folder}/wanted">Wanted</a></h2></div>\\s*<p class="facts dots"><span class="req">Request</span>`))
  assert.match(front, new RegExp(`<span class="pic m-${colourOf(looks.name)} deep">[^]*?<h2><a href="/listings/${partner.folder}/tandem">Tandem</a></h2></div>\\s*<p class="facts dots"><span class="req">Request</span>`))
  assert.doesNotMatch(front, /class="pic [^"]*light/)
  const wanted = (await page(url, `/listings/${buyer.folder}/wanted`)).html
  assert.match(wanted, /<p class="mute dots"><span class="req">Request<\/span><time /)
  assert.ok(wanted.includes(`<a class="back" href="/listings?market=${M.market}">${icon('arrow-left', 'bold', 18)}<span class="pic m-${colourOf(M.market)} deep">`), 'its way back too')
})

test('the eight market colours: cream on each deep one at 4.6:1 or more, green on each light one, a person\'s disc, at 7:1 or more', () => {
  const css = readFileSync(new URL('../src/pages.css', import.meta.url), 'utf8')
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
    return (x! + 0.05) / (y! + 0.05)
  }
  for (const colour of COLOURS) {
    const deep = new RegExp(`--${colour}: (#[0-9a-f]{6});`).exec(css)?.[1]
    const light = new RegExp(`--${colour}-light: (#[0-9a-f]{6});`).exec(css)?.[1]
    assert.ok(deep && light, colour)
    assert.ok(contrast(deep, '#f7f3e8') >= 4.6, `${colour} deep ${deep}: ${contrast(deep, '#f7f3e8')}`)
    assert.ok(contrast(light, '#123b2b') >= 7, `${colour} light ${light}: ${contrast(light, '#123b2b')}`)
    assert.ok(css.includes(`.m-${colour} { --m: var(--${colour}); --m-light: var(--${colour}-light); }`), colour)
  }
  assert.equal([...css.matchAll(/^\.m-[a-z]+ \{/gm)].length, 8)
})
