// The place picker's suggestions: the names of the places listed listings are in, a list for each
// market and one for every market, each a name that, searched for as `where`, finds the listing it
// came from; given at GET /v1/places/listed and held by a search page's <datalist>; gone with their
// listings; the `placeNames` with the most listings. Then the cities of `cityPeople` people or more,
// each by the name that finds that very town, given at GET /v1/places/cities and held after them.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Body, entry } from '@foundationforest/hosts'
import { PINNED, fieldOf, get, ownProof, person, profileOf, put, roleAsking, startHost, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = Date.now() - 60_000
/** Two markets whose offers ask a text and a place. */
const A = roleAsking(['text', 'place'])
const B = (() => {
  for (const m of PINNED.shapes.directory.markets) {
    if (m.name === A.market) continue
    const role = m.roles.find((r) => r.listings === 'offers' && PINNED.fields(`${m.name}/${r.role}`)!.some((f) => f.type === 'place' && !f.when) && PINNED.fields(`${m.name}/${r.role}`)!.some((f) => f.type === 'text' && !f.when))
    if (role) return { market: m.name, label: `${m.name}/${role.role}` }
  }
  throw new Error('the pinned shapes hold one market whose offers ask a place')
})()
const at = (label: string, words: string, place?: Body) => ({ [fieldOf(label, 'text').name]: words, ...(place && { [fieldOf(label, 'place').name]: place }) })
/** In Chamberí, a section of Madrid; at the small Monterrey in Chiapas; in Monterrey, Nuevo León; far out at sea. */
const CHAMBERI = { lat: '40.434', lon: '-3.7038', radiusKm: 2 }
const CHIAPAS = { lat: '16.0611', lon: '-93.369', radiusKm: 1 }
const MONTERREY = { lat: '25.6844', lon: '-100.3172', radiusKm: 5 }
const SEA = { lat: '-50', lon: '-120', radiusKm: 2 }

async function world(t: { after: (fn: () => unknown) => void }, choices: { placeNames?: number; cityPeople?: number } = {}) {
  const host = await startHost()
  const started = await startIndex([host.url], { choices })
  t.after(async () => {
    await started.index.close()
    await host.close()
  })
  const [a, b] = await Promise.all([person(90, A.label), person(91, B.label)])
  await put(
    host.url,
    profileOf(a, [host.url], T), await ownProof(a, T), profileOf(b, [host.url], T), await ownProof(b, T),
    entry(a.writer, 'listing/chamberi', at(A.label, 'A walk in Chamberí', CHAMBERI), T + 1),
    entry(a.writer, 'listing/chiapas', at(A.label, 'A walk in the hills', CHIAPAS), T + 2),
    entry(a.writer, 'listing/sea', at(A.label, 'A walk at sea', SEA), T + 3),
    entry(a.writer, 'listing/anywhere', at(A.label, 'A walk anywhere'), T + 4),
    entry(b.writer, 'listing/monterrey', at(B.label, 'In Monterrey', MONTERREY), T + 5),
    entry(b.writer, 'listing/madrid', at(B.label, 'In Madrid', CHAMBERI), T + 6),
  )
  await started.index.pass()
  return { ...started, host, a, b }
}

/** A page as a browser asks for it. */
const page = async (url: string, path: string) => (await fetch(url + path, { headers: { accept: 'text/html' } })).text()

test('the place picker suggests the places listed listings are in, each by a name that, searched for, finds its listing', async (t) => {
  const { index, url, host, a } = await world(t)
  // A section by its city; a town that shares its name with a bigger one by its caption, with its
  // state; the sea and a listing with no place by nothing. In alphabetical order.
  assert.deepEqual((await get(url, '/v1/places/listed')).body, { market: null, places: ['Madrid', 'Monterrey', 'Monterrey, Chiapas'] })
  assert.deepEqual((await get(url, `/v1/places/listed?market=${A.market}`)).body, { market: A.market, places: ['Madrid', 'Monterrey, Chiapas'] })
  assert.deepEqual((await get(url, `/v1/places/listed?market=${B.market}`)).body, { market: B.market, places: ['Madrid', 'Monterrey'] })
  // Each name, searched for in its market, finds the listing it came from.
  for (const [market, name, ids] of [[A.market, 'Madrid', ['chamberi']], [A.market, 'Monterrey, Chiapas', ['chiapas']], [B.market, 'Monterrey', ['monterrey']], [B.market, 'Madrid', ['madrid']]] as const) {
    const found = (await get(url, `/v1/listings?market=${market}&order=newest&where=${encodeURIComponent(name)}`)).body
    assert.deepEqual(found.listings.map((l: { id: string }) => l.id), ids, name)
  }
  // A market chosen whose listings are elsewhere suggests none; a market these shapes do not hold, or a parameter it does not take, is refused.
  const other = PINNED.shapes.directory.markets.find((m) => m.name !== A.market && m.name !== B.market)!.name
  assert.deepEqual((await get(url, `/v1/places/listed?market=${other}`)).body, { market: other, places: [] })
  for (const [path, why] of [
    ['/v1/places/listed?market=nowhere', 'market: a market GET /v1/markets lists, by its name'],
    [`/v1/places/listed?market=${A.market}&market=${B.market}`, 'market: given once at most'],
    ['/v1/places/listed?q=ma', 'q: not a parameter this route takes'],
  ]) assert.deepEqual(await get(url, path!), { status: 400, body: { error: 'bad_request', why } })
  assert.equal((await get(url, '/v1/places/other')).status, 404)

  // A search page holds its market's list, or every market's, as the browser's suggestions for the
  // place's field, then the cities not among them; a market whose listings are elsewhere, the cities alone.
  const cities = (await get(url, '/v1/places/cities')).body.cities as string[]
  const options = (names: string[]) => names.map((n) => `<option>${n}`).join('')
  const market = await page(url, `/listings?market=${A.market}`)
  assert.ok(market.includes(`autocomplete="off" maxlength="100" list="places"><button class="btn" type="submit">Search</button><datalist id="places">${options(['Madrid', 'Monterrey, Chiapas', ...cities.filter((c) => c !== 'Madrid')])}</datalist></div>`))
  assert.ok((await page(url, '/')).includes(`<datalist id="places">${options(['Madrid', 'Monterrey', 'Monterrey, Chiapas', ...cities.filter((c) => c !== 'Madrid' && c !== 'Monterrey')])}</datalist>`))
  assert.ok((await page(url, `/listings?market=${other}`)).includes(`<datalist id="places">${options(cities)}</datalist>`))

  // A listing that goes takes its name with it, once a count has run.
  await put(host.url, entry(a.writer, 'listing/chiapas', null, T + 7))
  await index.pass()
  assert.deepEqual((await get(url, `/v1/places/listed?market=${A.market}`)).body.places, ['Madrid'])
  assert.deepEqual((await get(url, '/v1/places/listed')).body.places, ['Madrid', 'Monterrey'])
})

test('a list gives the placeNames names with the most listings', async (t) => {
  const { url } = await world(t, { placeNames: 1 })
  // Madrid has two listings, each Monterrey one.
  assert.deepEqual((await get(url, '/v1/places/listed')).body.places, ['Madrid'])
  assert.deepEqual((await get(url, `/v1/places/listed?market=${B.market}`)).body.places, ['Madrid'])
})

test('then the cities: every town of cityPeople people or more, each by the name that finds that very town, else by its caption', async (t) => {
  const { url, index } = await world(t)
  // The sample's towns of 500,000 people or more, by their own names, in alphabetical order.
  const big = { people: 500_000, cities: ['Athens', 'Bangkok', 'Dhaka', 'Madrid', 'Mexico City', 'Monterrey', 'Munich', 'Rome', 'Tokyo', 'Vienna'] }
  assert.deepEqual((await get(url, '/v1/places/cities')).body, big)
  // Each, searched for, finds that town: the biggest of its name.
  for (const name of big.cities) assert.deepEqual(index.places.where(name)?.name.split(', ')[0], name, name)
  assert.deepEqual(await get(url, '/v1/places/cities?q=ma'), { status: 400, body: { error: 'bad_request', why: 'q: not a parameter this route takes' } })
})

test('a city that shares its name with a bigger one is given by its caption, which finds it', async (t) => {
  const { url, index } = await world(t, { cityPeople: 100_000 })
  const { cities } = (await get(url, '/v1/places/cities')).body as { cities: string[] }
  // Madrid in Colombia, of 135,000 people, by its caption, since "Madrid" finds Spain's; Monterrey in
  // Chiapas is too small to be suggested; sections of a city count as towns do.
  assert.ok(cities.includes('Madrid') && cities.includes('Madrid, Cundinamarca'))
  assert.ok(cities.includes('Chamberí') && !cities.includes('Monterrey, Chiapas'))
  assert.deepEqual(index.places.where('Madrid, Cundinamarca'), { lat: 4.7325, lon: -74.2642, radiusKm: 3, name: 'Madrid, Cundinamarca' })
  assert.deepEqual(cities, [...cities].sort(new Intl.Collator('en').compare))
})
