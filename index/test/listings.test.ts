// Listings and search, end to end: the real host on loopback, folders in a market the pinned shapes
// hold, picked by what their listings ask, and the index answering over HTTP.

import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { type Entry, entry, lockedEntry } from '@foundationforest/hosts'
import { folderKey } from '@foundationforest/keys'
import { type Named, valuesOf } from '@foundationforest/shapes'
import { fold } from '../src/listings.ts'
import { PROOFS } from '../src/paths.ts'
import { CREDIT } from '../src/places.ts'
import { NO_PLACE } from '../src/search.ts'
import { PINNED, answer, face, fakeHost, fieldOf, get, ownProof, pagesOf, person, profileOf, proofBody, put, roleAsking, startHost, startIndex, stopCurve } from './world.ts'

after(stopCurve)

const T = Date.now() - 60_000
const OFFER = roleAsking(['text', 'place', 'date', 'choice', 'price', 'photo'])
const [text, place, date, choice, price, photo] = (['text', 'place', 'date', 'choice', 'price', 'photo'] as const).map((type) => fieldOf(OFFER.label, type))
const values = valuesOf(choice!, PINNED.shapes.lists) as [string, string, ...string[]]
const lisbon = { lat: '38.72', lon: '-9.14', radiusKm: 5 }
const eur = (amount: string) => ({ amount, currency: 'EUR' })
const porto = { lat: '41.15', lon: '-8.61', radiusKm: 5 }
const file = { sha256: 'ab'.repeat(32), type: 'image/jpeg', size: 1000 }
const q = (params: Record<string, unknown>) =>
  '/v1/listings?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' && !k.startsWith('f.') && k !== 'where' && k !== 'when' ? v : JSON.stringify(v)])).toString()
const ids = (body: { listings: { id: string }[] }) => body.listings.map((l) => l.id)

test('a market folder\'s listings are listed, say why when not, and are found by each filter, newest first, a page at a time', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url], { choices: { searchPage: 2 } })
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(70, OFFER.label)
  const b = await person(71, OFFER.other)
  const one = entry(
    a.writer,
    'listing/one',
    {
      [text!.name]: 'Café walk by the river',
      [place!.name]: lisbon,
      [date!.name]: answer(date!, { on: '2027-03-10' }),
      [choice!.name]: answer(choice!, values[0]),
      [price!.name]: { amount: '20', currency: 'EUR' },
      [photo!.name]: answer(photo!, file.sha256),
      contact: 'phone 555 0100',
    },
    T + 1,
    [file],
  )
  const two = entry(a.writer, 'listing/two', { [text!.name]: 'Night walk', [place!.name]: porto, [date!.name]: answer(date!, { on: '2027-05-01' }), [choice!.name]: answer(choice!, values[1]), [price!.name]: { amount: '50', currency: 'EUR' } }, T + 2)
  const three = entry(a.writer, 'listing/three', { [text!.name]: 'A TV' }, T + 3)
  const bad = entry(a.writer, 'listing/bad', { [choice!.name]: 'no such value' }, T + 4)
  const locked = await lockedEntry(a.writer, 'listing/locked', { [text!.name]: 'only for the folder key' }, T + 5, { count: 1, key: await folderKey(a.main.secret, 1) })
  const want = entry(b.writer, 'listing/want', { [text!.name]: 'Looking for a guide', [place!.name]: { lat: '38.71', lon: '-9.13', radiusKm: 3 }, [price!.name]: { amount: '30', currency: 'EUR' } }, T + 6)
  // Its profile entry names a host this index does not read too: no file is fetched from there.
  await put(host.url, profileOf(a, [host.url, 'https://elsewhere.example'], T, { folderKey: 1 }), await ownProof(a, T), one, two, three, bad, locked)
  await put(host.url, profileOf(b, [host.url], T), await ownProof(b, T), want)
  await index.pass()

  // What the shapes hold, with what is listed on each side.
  const markets = (await get(url, '/v1/markets')).body
  assert.equal(markets.shapes, PINNED.commit)
  assert.deepEqual(
    markets.markets.map((m: { name: string }) => m.name),
    PINNED.shapes.directory.markets.map((m) => m.name),
  )
  const m = markets.markets.find((x: { name: string }) => x.name === OFFER.market)
  assert.deepEqual([m.offers, m.requests], [3, 1])
  assert.equal(markets.markets.filter((x: { offers: number; requests: number }) => x.offers + x.requests > 0).length, 1)
  assert.deepEqual([(await get(url, '/')).body.listings, (await get(url, '/')).body.shapes], [4, PINNED.commit])

  // One listing: its body as written, and where each file is fetched from the folder's hosts this index reads.
  const shown = (await get(url, `/v1/listings/${a.folder}/one`)).body
  assert.deepEqual(shown, {
    folder: a.folder,
    id: 'one',
    by: { confidence: 75, trust: null, voice: null, tag: null, rating: null },
    entry: one.id,
    time: T + 1,
    label: OFFER.label,
    market: OFFER.market,
    role: OFFER.label.split('/')[1],
    side: 'offers',
    profileId: a.profileId,
    listed: true,
    why: null,
    says: null,
    body: one.fields.body,
    // Its place's caption, from the place file (here geonames.ts's sample): Madrid is the nearest town.
    captions: { [place!.name]: 'Madrid, Spain' },
    files: [{ ...file, urls: [`${host.url}/v1/files/${file.sha256}`] }],
  })
  // Not listed, and why: in the shapes' own words where it does not fit.
  const notFits = (await get(url, `/v1/listings/${a.folder}/bad`)).body
  assert.deepEqual([notFits.listed, notFits.why, notFits.says], [false, 'fits', PINNED.shapes.checkEntry(OFFER.label, 'listing', bad.fields.body)])
  assert.equal(typeof notFits.says, 'string')
  const notOpen = (await get(url, `/v1/listings/${a.folder}/locked`)).body
  assert.deepEqual([notOpen.listed, notOpen.why, notOpen.says, notOpen.body, notOpen.captions, notOpen.files], [false, 'locked', null, null, {}, []])
  assert.deepEqual(notFits.captions, {}, 'a body that does not fit: no captions')
  assert.deepEqual((await get(url, `/v1/folders/${a.folder}`)).body.listings, {
    listed: 3,
    notListed: [
      { id: 'bad', entry: bad.id, why: 'fits', says: notFits.says },
      { id: 'locked', entry: locked.id, why: 'locked', says: null },
    ],
  })
  assert.deepEqual(await get(url, `/v1/listings/${a.folder}/none`), { status: 404, body: { error: 'unknown' } })
  assert.deepEqual(await get(url, `/v1/listings/${a.folder}/Not_An_Id`), { status: 400, body: { error: 'bad_request' } })

  // Newest first, a page at a time; a profile id once a page, so a's older listings wait for its folder's search.
  const first = (await get(url, q({}))).body
  assert.deepEqual([first.order, ids(first)], ['newest', ['want', 'three']])
  const second = (await get(url, q({ after: first.cursor }))).body
  assert.deepEqual([ids(second), second.cursor], [['two'], null])
  const own = (await get(url, q({ folder: a.folder }))).body
  assert.deepEqual(ids(own), ['three', 'two'])
  assert.deepEqual(ids((await get(url, q({ folder: a.folder, after: own.cursor }))).body), ['one'])

  // By market and side.
  assert.deepEqual(ids((await get(url, q({ side: 'requests' }))).body), ['want'])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'offers', folder: a.folder }))).body), ['three', 'two'])

  // By words: text as written, choices in the shapes' words, case and accents aside; a short word on the listing's text; never the contact.
  assert.deepEqual(ids((await get(url, q({ q: 'CAFE river' }))).body), ['one'])
  assert.deepEqual(ids((await get(url, q({ q: 'walk', folder: a.folder }))).body), ['two', 'one'])
  assert.deepEqual(ids((await get(url, q({ q: 'tv' }))).body), ['three'])
  assert.deepEqual(ids((await get(url, q({ q: choice!.choices!.find((c) => c.value === values[1])!.label }))).body), ['two'])
  assert.deepEqual(ids((await get(url, q({ q: '555' }))).body), [])

  // By where and when in any market, keeping only listings that answer them.
  assert.deepEqual(ids((await get(url, q({ where: { lat: '38.7', lon: '-9.1', radiusKm: 10 } }))).body), ['want', 'one'])
  assert.deepEqual(ids((await get(url, q({ when: { on: '2027-03-10' } }))).body), ['one'])
  assert.deepEqual(ids((await get(url, q({ when: { from: '2027-04-25', to: '2027-05-02' } }))).body), ['two'])

  // By a market's own fields, with the shapes' match: an offer's price at most the one asked.
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, [`f.${choice!.name}`]: values[0] }))).body), ['one'])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, [`f.${choice!.name}`]: [values[0], values[1]], folder: a.folder }))).body), ['two', 'one'])
  // A value given again counts once.
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, [`f.${choice!.name}`]: Array(20).fill(values[0]) }))).body), ['one'])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'offers', [`f.${price!.name}`]: { amount: '30', currency: 'EUR' } }))).body), ['one'])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'requests', [`f.${price!.name}`]: { amount: '25', currency: 'EUR' } }))).body), ['want'])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'requests', [`f.${price!.name}`]: { amount: '35', currency: 'EUR' } }))).body), [])
  // A list matches when any of its answers does, each matched alone: a price is one answer a side.
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'offers', [`f.${price!.name}`]: [eur('10'), eur('30')] }))).body), ['one'])

  // What a search cannot take, and why.
  for (const [params, about] of [
    [{ [`f.${choice!.name}`]: values[0] }, `f.${choice!.name}`],
    [{ market: OFFER.market, 'f.noSuchField': '1' }, 'f.noSuchField'],
    [{ market: OFFER.market, [`f.${text!.name}`]: 'x' }, `f.${text!.name}`],
    [{ market: OFFER.market, [`f.${choice!.name}`]: 'no such value' }, `f.${choice!.name}`],
    [{ where: { lat: 'north', lon: '0', radiusKm: 1 } }, 'where'],
    [{ when: { on: '2027-02-30' } }, 'when'],
    [{ market: 'no-such-market' }, 'market'],
    [{ side: 'both' }, 'side'],
    [{ order: 'best' }, 'order'],
    [{ after: 'x' }, 'after'],
    [{ folder: 'x' }, 'folder'],
    [{ q: Array(11).fill('word').join(' ') }, 'q'],
    [{ q: 'w'.repeat(33) }, 'q'],
    [{ q: 'walk\0' }, 'q'],
    [{ where: [lisbon, porto] }, 'where'],
    [{ when: [{ on: '2027-03-10' }] }, 'when'],
    [{ market: OFFER.market, [`f.${place!.name}`]: [lisbon] }, `f.${place!.name}`],
    [{ market: OFFER.market, [`f.${choice!.name}`]: Array.from({ length: 17 }, (_, i) => `value ${i}`) }, `f.${choice!.name}`],
    [{ market: OFFER.market, [`f.${choice!.name}`]: [] }, `f.${choice!.name}`],
    [{ near: 'x' }, 'near'],
  ] as const) {
    const res = await get(url, q(params))
    assert.equal(res.status, 400, JSON.stringify(params))
    assert.equal(res.body.error, 'bad_request')
    assert.ok(res.body.why.startsWith(`${about}: `), res.body.why)
  }
  // An answer that does not fit, each of a list alone, is a 400 in checkAnswer's words.
  const spots = PINNED.shapes.directory.markets.flatMap((m) => m.roles.map((r) => ({ market: m.name, field: PINNED.fields(`${m.name}/${r.role}`)!.find((f) => f.name === 'spots') }))).find((x) => x.field)!
  const north = { ...lisbon, lat: '91' }
  const misfits: Array<[Record<string, unknown>, string, Named, unknown]> = [
    [{ market: OFFER.market, [`f.${price!.name}`]: {} }, `f.${price!.name}`, price!, {}],
    [{ market: OFFER.market, [`f.${price!.name}`]: [eur('10'), eur('ten')] }, `f.${price!.name}`, price!, eur('ten')],
    [{ market: OFFER.market, [`f.${choice!.name}`]: [values[0], 'no such value'] }, `f.${choice!.name}`, choice!, 'no such value'],
    [{ market: OFFER.market, [`f.${choice!.name}`]: [[values[0]]] }, `f.${choice!.name}`, choice!, [values[0]]],
    [{ market: OFFER.market, [`f.${place!.name}`]: north }, `f.${place!.name}`, place!, north],
    [{ market: spots.market, 'f.spots': null }, 'f.spots', spots.field!, null],
    [{ where: north }, 'where', { name: 'where', type: 'place' }, north],
    [{ when: { on: '2027-02-30' } }, 'when', { name: 'when', type: 'date' }, { on: '2027-02-30' }],
  ]
  for (const [params, key, field, wrong] of misfits) {
    const words = PINNED.shapes.checkAnswer(field, wrong)
    assert.notEqual(words, null, JSON.stringify(wrong))
    assert.deepEqual(await get(url, q(params)), { status: 400, body: { error: 'bad_request', why: `${key}: ${words}` } })
  }

  // A delete takes a listing away within the pass; a folder that stops counting lists nothing, and says so.
  await put(host.url, entry(a.writer, 'listing/two', null, T + 7))
  await index.pass()
  assert.deepEqual(await get(url, `/v1/listings/${a.folder}/two`), { status: 404, body: { error: 'unknown' } })
  assert.deepEqual(ids((await get(url, q({ folder: a.folder }))).body), ['three', 'one'])
  await put(host.url, entry(a.writer, PROOFS + face.key, null, T + 8))
  await index.pass()
  const gone = (await get(url, `/v1/listings/${a.folder}/one`)).body
  assert.deepEqual([gone.listed, gone.why, gone.profileId], [false, 'folder', null])
  assert.deepEqual(ids((await get(url, q({}))).body), ['want'])
  assert.deepEqual(((await get(url, '/v1/markets')).body.markets as { name: string; offers: number }[]).find((x) => x.name === OFFER.market)!.offers, 0)
  // Its proof back: listed again, from the entries already held.
  await put(host.url, entry(a.writer, PROOFS + face.key, await proofBody(a.seed, a.label, a.folder), T + 9))
  await index.pass()
  assert.deepEqual(ids((await get(url, q({ folder: a.folder }))).body), ['three', 'one'])
})

test('one profile id in many folders shows once a page; its folder search lists each', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  // The same seed and label in three folders, each with its own proof, made for that folder.
  const folders = [await person(72, OFFER.label), await person(72, OFFER.label, `${OFFER.label}-2`), await person(72, OFFER.label, `${OFFER.label}-3`)]
  const other = await person(73, OFFER.label)
  for (const [i, p] of folders.entries()) {
    const listings = [0, 1, 2].map((j) => entry(p.writer, `listing/l${i}${j}`, { [text!.name]: `listing ${i}${j}` }, T + 10 * i + j))
    await put(host.url, profileOf(p, [host.url], T), entry(p.writer, PROOFS + face.key, await proofBody(p.seed, p.label, p.folder), T), ...listings)
  }
  await put(host.url, profileOf(other, [host.url], T), await ownProof(other, T), entry(other.writer, 'listing/other', { [text!.name]: 'listing other' }, T))
  await index.pass()
  const page = (await get(url, q({}))).body
  assert.deepEqual([ids(page), page.cursor], [['l22', 'other'], null])
  for (const [i, p] of folders.entries()) assert.deepEqual(ids((await get(url, q({ folder: p.folder }))).body), [`l${i}2`, `l${i}1`, `l${i}0`])
})

test('a search visits at most searchScan listings a page: one that matches nothing comes back empty, with a cursor, till the end', async (t) => {
  const a = await person(74, OFFER.label)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served)(after))
  const { index, url } = await startIndex([host.url], { choices: { searchScan: 50 } })
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  served.push(profileOf(a, [host.url], T), await ownProof(a, T))
  for (let i = 0; i < 200; i++) served.push(entry(a.writer, `listing/l${i}`, { [price!.name]: { amount: '100', currency: 'EUR' } }, T + i))
  await index.pass()
  const pages: number[] = []
  let cursor: string | null = null
  do {
    const page: { listings: unknown[]; cursor: string | null } = (await get(url, q({ market: OFFER.market, [`f.${price!.name}`]: { amount: '1', currency: 'EUR' }, ...(cursor && { after: cursor }) }))).body
    assert.deepEqual(page.listings, [])
    pages.push(page.listings.length)
    cursor = page.cursor
  } while (cursor !== null)
  assert.equal(pages.length, 4)
})

test('a word in any script is found: a two-letter Korean one on the listing\'s own words, a longer one by the words index', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(72, OFFER.label)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T), entry(a.writer, 'listing/seoul', { [text!.name]: '서울 아파트' }, T + 1))
  await index.pass()
  for (const word of ['서울', '아파트']) assert.deepEqual(ids((await get(url, q({ q: word }))).body), ['seoul'], word)
})

test('an accent written apart from its letter is no character to the words index: па́ is a short word, looked for on the text, and па́рк finds парк', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(77, OFFER.label)
  await put(
    host.url,
    profileOf(a, [host.url], T),
    await ownProof(a, T),
    entry(a.writer, 'listing/bar', { [text!.name]: 'кафе бар' }, T + 1),
    entry(a.writer, 'listing/park', { [text!.name]: 'кафе парк' }, T + 2),
  )
  await index.pass()
  const found = async (words: string) => ids((await get(url, q({ q: words, folder: a.folder }))).body)
  assert.deepEqual(await found('кафе'), ['park', 'bar'])
  // Left to the words index, `па́` would be two characters, too short for it, and so found in every listing.
  assert.deepEqual(await found('кафе па\u0301'), ['park'])
  assert.deepEqual(await found('па\u0301рк'), ['park'])
})

test("fold drops the accents SQLite's words index drops, and no other", () => {
  // The words table's tokenizer, as store.ts makes it.
  const db = new DatabaseSync(':memory:')
  db.exec("CREATE VIRTUAL TABLE w USING fts5(text, tokenize = 'trigram remove_diacritics 1')")
  const insert = db.prepare('INSERT INTO w (rowid, text) VALUES (?, ?)')
  const marks: number[] = []
  for (let c = 0x80; c <= 0x10ffff; c++) if ((c < 0xd800 || c > 0xdfff) && /\p{M}/u.test(String.fromCodePoint(c))) marks.push(c)
  // Each mark between digits, which no mark joins into one character, composed as wordsOf composes a listing's words.
  db.exec('BEGIN')
  for (const c of marks) insert.run(c, `12${String.fromCodePoint(c)}34`.normalize('NFC'))
  db.exec('COMMIT')
  // A mark it drops leaves `1234` whole.
  const dropped = db.prepare(`SELECT rowid FROM w WHERE w MATCH '"1234"' ORDER BY rowid`).all().map((r) => Number(r.rowid))
  db.close()
  assert.ok(dropped.includes(0x301), 'the stress mark')
  assert.deepEqual(dropped, marks.filter((c) => fold(`2${String.fromCodePoint(c)}`) === '2'))
})

test('with no time to spare, a page visits one listing, and the next page starts after it', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url], { choices: { searchMs: 0 } })
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(73, OFFER.label)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T), ...['one', 'two', 'three'].map((name, i) => entry(a.writer, `listing/${name}`, { [text!.name]: name }, T + 1 + i)))
  await index.pass()
  const pages: string[][] = []
  for (let cursor: string | null | undefined; cursor !== null; ) {
    const page = (await get(url, q({ folder: a.folder, ...(cursor && { after: cursor }) }))).body
    pages.push(ids(page))
    cursor = page.cursor
  }
  assert.deepEqual(pages, [['three'], ['two'], ['one']])
})

test('listings at one ms take its 1,024 places, the next says why it is not listed; one at time 0 has its place', async (t) => {
  const a = await person(76, OFFER.label)
  const served: Entry[] = []
  const host = await fakeHost((after) => pagesOf(served, 200)(after))
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    host.server.close()
  })
  served.push(profileOf(a, [host.url], T), await ownProof(a, T), entry(a.writer, 'listing/zero', { [text!.name]: 'at time 0' }, 0))
  for (let i = 0; i < 1025; i++) served.push(entry(a.writer, `listing/l${i}`, { [text!.name]: `listing ${i}` }, T + 1))
  await index.pass()
  const held = index.store.all('SELECT id, n, listed, why FROM listings')
  const at = held.filter((r) => r.id !== 'zero')
  assert.deepEqual([at.filter((r) => r.listed === 1).length, at.filter((r) => r.why === 'time').length], [1024, 1])
  assert.ok(at.every((r) => (r.listed === 1 ? Number(r.n) >= (T + 1) * 1024 && Number(r.n) < (T + 2) * 1024 : r.n === null)))
  const zero = held.find((r) => r.id === 'zero')!
  assert.ok(zero.listed === 1 && Number(zero.n) >= 0 && Number(zero.n) < 1024, String(zero.n))
  const late = at.find((r) => r.why === 'time')!
  assert.deepEqual((await get(url, `/v1/listings/${a.folder}/${late.id}`)).body.why, 'time')
  // The one at time 0 is the last a folder's search finds.
  let last: string[] = []
  for (let cursor: string | null | undefined; cursor !== null; ) {
    const page = (await get(url, q({ folder: a.folder, ...(cursor && { after: cursor }) }))).body
    if (page.listings.length) last = ids(page)
    cursor = page.cursor
  }
  assert.equal(last.at(-1), 'zero')
})

test('an error SQLite raises on a search is answered 500 and logged by its code, never with the words searched', async (t) => {
  const { index, url, logs } = await startIndex([])
  t.after(() => index.close())
  const real = index.store.get.bind(index.store)
  index.store.get = (sql, ...params) => {
    if (sql.includes('MATCH')) throw Object.assign(new Error(`fts5: syntax error near "${String(params[0])}"`), { code: 'ERR_SQLITE_ERROR', errcode: 1, errstr: 'SQL logic error' })
    return real(sql, ...params)
  }
  assert.deepEqual(await get(url, q({ q: 'secretword' })), { status: 500, body: { error: 'failed' } })
  assert.deepEqual(logs, ['500 GET /v1/listings: SQLite 1 SQL logic error'])
})

test("a search's words hold whatever drives it: a listing without them is never shown", async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(78, OFFER.label)
  const b = await person(79, OFFER.other)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T), ...[1, 2, 3].map((i) => entry(a.writer, `listing/bike${i}`, { [text!.name]: `bicycle ${i}` }, T + i)))
  await put(host.url, profileOf(b, [host.url], T), await ownProof(b, T), entry(b.writer, 'listing/want', { [text!.name]: 'Looking for a guide' }, T + 4))
  await index.pass()
  // The side's one listing drives, and the words are checked on it: three listings hold them, none on that side.
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'requests', q: 'bicycle' }))).body), [])
  assert.deepEqual(ids((await get(url, q({ market: OFFER.market, side: 'offers', q: 'bicycle' }))).body), ['bike3'])
})

test('place names: the picker gives circles as the shapes write them, where takes a name, each listing its captions beside its body, and GET / names their source', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(80, OFFER.label)
  const near = entry(a.writer, 'listing/near', { [text!.name]: 'A walk in Chamberí', [place!.name]: { lat: '40.43', lon: '-3.7', radiusKm: 2 } }, T + 1)
  // In the South Pacific, past 30 degrees from any town of the sample.
  const sea = entry(a.writer, 'listing/sea', { [text!.name]: 'A walk at sea', [place!.name]: { lat: '-50', lon: '-120', radiusKm: 2 } }, T + 2)
  const anywhere = entry(a.writer, 'listing/anywhere', { [text!.name]: 'A walk anywhere' }, T + 3)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T), near, sea, anywhere)
  await index.pass()

  // The picker: up to 8 places, best first, each a circle as the shapes write one, with what to show.
  const picked = (await get(url, '/v1/places?q=madr')).body.places
  assert.deepEqual(picked.map((p: { caption: string }) => p.caption), ['Madrid, Spain', 'Madrid, Cundinamarca', 'Chamberí, Madrid'])
  assert.deepEqual(picked[0], { name: 'Madrid', context: 'Provincia de Madrid, Spain', caption: 'Madrid, Spain', country: 'ES', lat: '40.4165', lon: '-3.7026', radiusKm: 10 })
  for (const p of picked) assert.equal(PINNED.shapes.checkAnswer({ name: 'where', type: 'place' }, { lat: p.lat, lon: p.lon, radiusKm: p.radiusKm }), null)
  assert.equal((await get(url, `/v1/places?q=${encodeURIComponent('東京')}`)).body.places[0].name, '東京')
  for (const words of ['m', 'zzzz', 'a'.repeat(101), '']) assert.deepEqual(await get(url, `/v1/places?q=${words}`), { status: 200, body: { places: [] } }, words)
  for (const [path, why] of [
    ['/v1/places', "q: the start of a place's name"],
    ['/v1/places?q=ma&q=mo', 'q: given once at most'],
    ['/v1/places?q=ma&near=1', 'near: not a parameter this route takes'],
  ]) assert.deepEqual(await get(url, path!), { status: 400, body: { error: 'bad_request', why } })

  // where by a place's name: the circle the picker's first place is, said with its caption; the same
  // listings as that circle in JSON, which is said with its caption too.
  const named = (await get(url, '/v1/listings?where=chamberi')).body
  const chamberi = { lat: '40.434', lon: '-3.7038', radiusKm: 3 }
  assert.deepEqual([named.where, ids(named)], [{ ...chamberi, caption: 'Chamberí, Madrid' }, ['near']])
  const json = (await get(url, q({ where: chamberi }))).body
  assert.deepEqual([json.where, ids(json)], [named.where, ['near']])
  assert.deepEqual((await get(url, q({ where: { lat: '-50', lon: '-120', radiusKm: 2 } }))).body.where, { lat: '-50', lon: '-120', radiusKm: 2, caption: null })
  assert.equal((await get(url, q({}))).body.where, null)
  // Words that parse as JSON are words too: only an object or a list is a place in JSON.
  for (const words of ['zzzz', 'm', 'a'.repeat(101), 'false', 'true', 'null', '12'])
    assert.deepEqual(await get(url, `/v1/listings?where=${words}`), { status: 400, body: { error: 'bad_request', why: NO_PLACE } }, words)

  // Captions beside each body, shaped like it, the body as written; none for no place, null where no town is near.
  const page = (await get(url, q({ folder: a.folder }))).body.listings
  assert.deepEqual(
    page.map((l: { id: string; captions: unknown }) => [l.id, l.captions]),
    [
      ['anywhere', {}],
      ['sea', { [place!.name]: null }],
      ['near', { [place!.name]: 'Chamberí, Madrid' }],
    ],
  )
  assert.deepEqual(page.map((l: { body: unknown }) => l.body), [anywhere, sea, near].map((e) => e.fields.body))
  assert.deepEqual((await get(url, `/v1/listings/${a.folder}/near`)).body.captions, { [place!.name]: 'Chamberí, Madrid' })

  // GET / names the place names: the credit their license asks for, when the file was built, and each file it was built from.
  const about = (await get(url, '/')).body.places
  assert.equal(about.credit, CREDIT)
  assert.ok(Number.isSafeInteger(about.built) && about.built <= Date.now(), String(about.built))
  assert.deepEqual(about.counts, { towns: 40, countries: 15, names: 25, gone: 1 })
  assert.deepEqual(
    about.sources.map((s: { url: string; modified: number }) => [s.url.replace(/^.*\/dump\//, ''), s.modified]),
    ['countryInfo.txt', 'admin1CodesASCII.txt', 'admin2Codes.txt', 'cities500.zip'].map((f) => [f, Date.parse('Tue, 17 Nov 2026 02:51:17 GMT')]),
  )
  for (const s of about.sources) assert.ok(/^[0-9a-f]{64}$/.test(s.sha256) && s.bytes > 0)
})

test('a Greek word ending in sigma is found by the start of a longer one: ΟΣ finds ΟΣΑ', async (t) => {
  const host = await startHost()
  const { index, url } = await startIndex([host.url])
  t.after(async () => {
    await index.close()
    await host.close()
  })
  const a = await person(73, OFFER.label)
  await put(host.url, profileOf(a, [host.url], T), await ownProof(a, T), entry(a.writer, 'listing/osa', { [text!.name]: 'ΟΣΑ ΕΙΧΑ' }, T + 1))
  await index.pass()
  // Lower case turns a word's last Σ into ς: ΟΣ is ος, and ΟΣΑ is οσα.
  assert.equal('ΟΣ'.toLowerCase(), 'ος')
  for (const word of ['ΟΣ', 'ος', 'οσα']) assert.deepEqual(ids((await get(url, q({ q: word }))).body), ['osa'], word)
})
