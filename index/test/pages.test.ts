// The pages: the search and a listing's page answer, drawn from the JSON routes' own answers; a
// stranger's text never becomes markup, in text or in an attribute; no page holds a script, and every
// page is sent with a policy that allows none; GET / still answers JSON to a JSON reader; the notice
// shows on every page and at GET / while it is set.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Body, type Entry, entry } from '@foundationforest/hosts'
import { colourOf, esc, wantsHtml } from '../src/pages.ts'
import { NO_PLACE } from '../src/search.ts'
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
const TAGS = new Set(['html', 'head', 'meta', 'title', 'link', 'body', 'p', 'div', 'header', 'a', 'svg', 'polyline', 'line', 'path', 'form', 'input', 'label', 'span', 'button', 'nav', 'h1', 'h2', 'small', 'main', 'ol', 'li', 'time', 'img', 'ul', 'footer', 'article', 'dl', 'dt', 'dd', 'aside', 'section', 'strong', 'b', 'em', 'br', 'circle'])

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
  assert.match(csp, /^default-src 'none'; style-src 'self'; font-src 'self'; img-src [^;]+; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/, where)
  assert.doesNotMatch(csp, /script|unsafe/, where)
  assert.equal(p.headers.get('referrer-policy'), 'no-referrer', where)
  assert.equal(p.headers.get('set-cookie'), null, where)
  for (const [, name] of p.html.matchAll(/<\/?([a-zA-Z][^\s>/]*)/g)) assert.ok(TAGS.has(name!.toLowerCase()), `${where}: <${name}>`)
  for (const [tag] of p.html.matchAll(/<[a-zA-Z][^>]*>/g)) {
    // Each attribute's value is between double quotes, escaped, so with the values out only names are left.
    assert.doesNotMatch(tag.slice(1).replace(/"[^"]*"/g, '""'), /\son[a-z]+\s*=|\sstyle\s*=|['<]/i, where)
    for (const [, value] of tag.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) assert.match(value!, /^(\/|https?:\/\/)/, `${where}: ${tag}`)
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
  assert.ok(search.html.includes(`<link rel="alternate" type="application/json" href="/v1/listings?market=${M.market}">`), 'an empty parameter is not given')
  assert.ok(search.html.includes(`<p class="strip">${esc(NOTICE)}</p>`))
  // A card: in one market, the tag is the role and side; the title with the first price beside it;
  // no rating and no place, so no quiet line. Its photo, when it has one; never the preview's fields.
  const role = M.label.split('/')[1]!
  assert.ok(search.html.includes(`>${role.charAt(0).toUpperCase()}${role.slice(1).replaceAll('-', ' ')} offers</span>`))
  assert.match(search.html, /<h2><a [^>]+>[^<]+<\/a><\/h2><span class="price">\$60<\/span><\/div>\s*<\/div>/)
  assert.doesNotMatch(search.html, /<time|class="chip"|Confidence/)
  const photoCard = (await page(url, `/listings?market=${P.market}`)).html
  assert.doesNotMatch(photoCard, /class="facts"|[0-9] photos?\b/)
  assert.match(photoCard, /<li class="result card"><img class="thumb" src="[^"]+\/v1\/files\/(ab){32}"/)
  assert.match((await page(url, `/listings/${shop.folder}/photo`)).html, new RegExp(`<dt>${PHOTO.label}</dt>|class="photos"`))
  for (const words of ['All', 'Offers', 'Requests', 'Newest', 'Top rated', 'Everything', 'About this index', 'This page as JSON']) assert.ok(search.html.includes(`>${words}</a>`), words)
  // Its markets: those that list something, and the one chosen; the front: a tile for each that lists something.
  const listing = [M.market, P.market]
  const empty = PINNED.shapes.directory.markets.map((m) => m.name).filter((m) => !listing.includes(m))
  const row = (html: string) => [...html.matchAll(/<nav class="markets"[^]*?<\/nav>/g)][0]![0]
  assert.equal([...row(search.html).matchAll(/<a /g)].length, 3)
  const chosen = (await page(url, `/listings?market=${empty[0]}`)).html
  assert.equal([...row(chosen).matchAll(/<a /g)].length, 4)
  assert.ok(chosen.includes('<p class="none">Nothing found.</p>'))
  const front = (await page(url, '/')).html
  holds({ headers: (await page(url, '/')).headers, html: front }, 'front')
  assert.doesNotMatch(front, /class="markets"|class="sort"/)
  assert.equal([...front.matchAll(/<a class="tile m-[a-z]+ deep" href="\/listings\?market=[a-z-]+"><b>[^<]+<\/b><span>1 offer<\/span><\/a>/g)].length, 2)
  assert.ok(front.includes('<div class="head"><h1>Newest</h1></div>'))
  assert.ok(front.includes(` · ${role} offers</span>`), 'with no market chosen, a tag names it')

  const one = await page(url, `/listings/${seller.folder}/one`)
  assert.equal(one.status, 200)
  holds(one, 'listing')
  for (const text of HOSTILE) assert.ok(one.html.includes(esc(text)), text)
  // An https link becomes a link that sends no referrer; the contact never does.
  assert.ok(one.html.includes(`<a href="${esc(new URL(body[LINK.name] as string).href)}" rel="nofollow noopener noreferrer">${esc(body[LINK.name] as string)}</a>`))
  assert.ok(one.html.includes(`<dd>${esc(body.contact as string)}</dd>`))
  assert.ok(one.html.includes(`href="/v1/listings/${seller.folder}/one"`))
  assert.ok(one.html.includes('<h2 id="rv">Reviews</h2>'))
  assert.ok(one.html.includes(`<strong>${seller.profileId.slice(0, 6)}…</strong>`))
  // The lead: the price in bold, not again as a row; the person in three numbers, a word where there is none.
  assert.match(one.html, /<p class="facts mute"><b>\$60<\/b> · <time datetime="[0-9-]+">[0-9]+ [A-Z][a-z]+ [0-9]{4}<\/time><\/p>/)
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
  // A place it does not know, in a person's words on the page; the JSON's why does not change.
  const nowhere = await page(url, '/listings?where=Qqzzx')
  assert.equal(nowhere.status, 400)
  assert.ok(nowhere.html.includes('<p class="said">No place found for &quot;Qqzzx&quot;. Try a town&#39;s name.</p>'))
  assert.ok(nowhere.html.includes('name="where" type="text" value="Qqzzx"'), 'the form stays filled')
  assert.deepEqual(await (await fetch(url + '/v1/listings?where=Qqzzx')).json(), { error: 'bad_request', why: NO_PLACE })
  assert.ok(bad.html.includes(`name="market" value="${esc(HOSTILE[1]!)}"`), 'the form stays filled')

  // The files the pages load, from the index itself.
  for (const [path, type] of [['/pages.css', 'text/css; charset=utf-8'], ['/figtree.woff2', 'font/woff2']]) {
    const res = await fetch(url + path)
    assert.deepEqual([res.status, res.headers.get('content-type')], [200, type])
    assert.ok((await res.bytes()).length > 1000)
  }
  assert.equal((await fetch(url + '/listings', { method: 'POST' })).status, 405)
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
  assert.ok(found.html.includes('<h1>“nothing”</h1>'))
})

test('with no notice set, no strip, and GET / says null', async (t) => {
  const { url } = await world(t, [], null)
  assert.equal((await (await fetch(url + '/')).json()).notice, null)
  assert.doesNotMatch((await page(url, '/')).html, /class="strip"/)
})

test('a market\'s colour: its own, or one of seven from its name, the same each time; and what asks for a page', () => {
  assert.equal(colourOf('tutoring'), 'pink')
  assert.equal(colourOf('software-development'), 'orchid')
  let n = 0
  for (const c of 'pet-sitting') n = (n * 31 + c.codePointAt(0)!) >>> 0
  assert.equal(colourOf('pet-sitting'), ['lavender', 'coral', 'lime', 'sky', 'pink', 'orchid', 'teal'][n % 7])
  assert.equal(esc(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;')
  assert.ok(wantsHtml('text/html,application/xhtml+xml'))
  assert.ok(!wantsHtml('application/json'))
  assert.ok(!wantsHtml('*/*'))
  assert.ok(!wantsHtml(undefined))
})
