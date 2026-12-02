// End to end, on loopback, over real HTTP: this repo's host; two market profiles with real
// verifications from a stand-in verifier key the index lists, and the student's People profile;
// an offer and a review; the index reading the host on its own schedule, serving its two lists, the
// student proving its reports and copying its trust onto its market profile, and the index counting
// the review and serving the rating. Then `rebuild`: every table dropped but when each proof was
// first seen, the signings of its lists and what it remembers, read again, the same rating; in a process of its own,
// as `npm run rebuild` runs it, the process ends once it is done; `node src/main.ts rebuild`, with
// something still open, says so and exits; and a file an older copy wrote is rebuilt at start.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { ROOT, startIndex } from '../src/index.ts'
import { SEED_FILE } from '../src/seed.ts'
import { FILE, openStore, SHAPE } from '../src/store.ts'
import { DatabaseSync } from 'node:sqlite'
import { MARKETS, at, cleanup, handshake, index, listsDir, placeFile, verifier, post, profile, publishProfile, reportsProofOf, startHost, tmp, trustProofOf } from './world.ts'

/** A child process's exit code once its output is all read, or 'still running' once `ms` pass, when it is killed. */
function exitOf(child: ReturnType<typeof spawn>, ms: number): Promise<number | null | 'still running'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill()
      resolve('still running')
    }, ms)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

test('a review between two checked profiles, read from a host, counted once its writer shows a trust proof, and served', async () => {
  const host = await startHost()
  const by = verifier()
  const tutor = await profile('lessons/tutor', [by])
  const student = await profile('lessons/student', [by])
  const people = await profile('people', [by], student.seed)
  for (const p of [tutor, student, people]) await publishProfile(host.url, p)
  const offer = `${tutor.key.address}/listing/maths`
  await post(host.url, [at(tutor, 'listing/maths', { description: 'Maths for secondary school, online.', subjects: ['maths'], levels: ['secondary'], mode: ['online'], price: { amount: '25', currency: 'USD', per: 'hour' } })])
  await post(host.url, [at(student, 'review/maths', { subject: tutor.key.address, score: '8.5', text: 'Patient and clear.', listing: offer, handshake: handshake(student, tutor) })])

  const keys = [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }]
  // On its own schedule, a pass every second, as main.ts runs one every READ_SECONDS; the trust
  // list's window set apart from the reports list's, so each list is seen giving its own.
  const i = await index({ hosts: [host.url], keys, scoring: { trustProofDays: 20 } }, { port: 0, readSeconds: 1 })
  const get = async <T>(path: string) => {
    const res = await fetch(`${i.url}${path}`)
    return { status: res.status, body: (await res.json()) as T }
  }
  const until = async <T>(what: string, path: string, done: (body: T) => boolean): Promise<T> => {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
      const got = await get<T>(path)
      if (got.status === 200 && done(got.body)) return got.body
    }
    throw new Error(`the index served ${what} within a minute`)
  }
  // Both lists, signed at the first pass with no leaf; the student proves its reports, then copies
  // its trust onto its market profile from the trust list. Beside each list, what an app needs to
  // keep its proofs counted: how many days old a signing a proof on it may name, and the seconds
  // between passes.
  type Served = { proofDays: number; readSeconds: number; leaves: unknown[] }
  const reports = await until<Served>('its reports list', '/v1/lists/reports', () => true)
  await publishProfile(host.url, { ...people, proofs: [...people.proofs, await reportsProofOf(i, student.seed)] as never })
  const trust = await until<Served>("the student's leaf in its trust list", '/v1/lists/trust', (t) => t.leaves.length === 1)
  assert.deepEqual([reports.proofDays, reports.readSeconds, trust.proofDays, trust.readSeconds], [30, 1, 20, 1], 'each list its own window, and the seconds between passes')
  await publishProfile(host.url, { ...student, proofs: [...student.proofs, await trustProofOf(i, student.seed, 'lessons/student')] as never })

  type Profile = { checks: unknown[]; ratings: { value: number | null; count: number }; badge: number; trust: number | null; new: boolean; voice: number; listings: Array<{ listed: boolean }> }
  const p = await until<Profile>('the rating', `/profiles/${tutor.key.address}.json`, (b) => b.ratings.count === 1)
  assert.deepEqual(p.checks, [{ verifier: by.name, key: by.key, label: 'face check' }])
  // One 8.5 is a rating of 8.5, shown as it is. The tutor shows no trust proof: Outdated.
  assert.deepEqual({ ratings: p.ratings, badge: p.badge, trust: p.trust, voice: p.voice }, { ratings: { value: 8.5, count: 1 }, badge: 75, trust: null, voice: 0 })
  const s = (await get<Profile>(`/profiles/${student.key.address}.json`)).body
  assert.deepEqual([s.trust, s.new, s.voice], [50, true, 40])
  assert.equal(p.listings[0]!.listed, true)
  const found = (await get<{ total: number; results: Array<{ listing: { address: string }; ratings: { value: number } }> }>('/search.json?q=maths&market=lessons&role=tutor')).body
  assert.equal(found.total, 1)
  assert.equal(found.results[0]!.listing.address, offer)
  assert.equal(found.results[0]!.ratings.value, 8.5)
  const html = await (await fetch(`${i.url}/profiles/${tutor.key.address}`)).text()
  assert.ok(html.includes('Lessons tutor<span class="badges"><span class="vb lg" role="img" aria-label="Verified with a selfie"'))
  assert.match(html, /<span class="rated"><span class="rate"><svg[^>]*>.*?<\/svg>8\.5<\/span><span class="s">· 1 review<\/span> <span class="s">·<\/span> <span class="s">Trust<\/span> <span class="flag"[^>]*>Outdated<\/span><\/span>/)
  for (const n of ['8.5', '75']) assert.ok(html.includes(`<div class="num"><span class="d">${n}</span>`), n)
  // The listing's own page, over HTTP, at its address under /profiles.
  const listingPage = await fetch(`${i.url}/profiles/${tutor.key.address}/listing/maths`)
  assert.equal(listingPage.status, 200)
  assert.ok((await listingPage.text()).includes('<h1>Maths for secondary school, online.</h1><div class="prices"><p><span class="d">$25 an hour each</span></p></div>'))
  const { root, time } = (await get<{ root: string; time: number }>('/v1/lists/trust')).body
  const first = i.store.db.prepare('select first from seen where profile = ?').get(tutor.key.address)!.first
  await i.close()

  // rebuild: drops what the hosts give back, keeps when each proof was first seen, every signing,
  // and what it remembers: the student's last voice, and its review as written while its proof was
  // fresh.
  const store = openStore(i.dataDir)
  store.drop()
  assert.equal(store.db.prepare('select count(*) n from entries').get()!.n, 0)
  store.close()
  const again = await index({ hosts: [host.url], keys }, { dataDir: i.dataDir })
  assert.equal(again.address, i.address)
  await again.pass()
  assert.equal(again.store.db.prepare('select first from seen where profile = ?').get(tutor.key.address)!.first, first)
  assert.deepEqual({ ...again.store.db.prepare('select voice from voices where profile = ?').get(student.key.address) }, { voice: 40 })
  assert.equal(again.store.db.prepare('select count(*) n from fresh where address = ?').get(`${student.key.address}/review/maths`)!.n, 1)
  assert.deepEqual({ ...again.store.db.prepare('select value, count, badge from shown where profile = ?').get(tutor.key.address) }, { value: 8.5, count: 1, badge: 75 })
  assert.deepEqual({ ...again.store.db.prepare("select root, time from signed where list = 'trust' order by time desc limit 1").get() }, { root, time }, 'the same leaves: the same signing')
  await again.close()
  await host.close()
})

test('rebuild, in a process of its own as `npm run rebuild` runs it, ends the process once it is done, with a verification checked', async () => {
  const host = await startHost()
  const by = verifier()
  const tutor = await profile('lessons/tutor', [by])
  await publishProfile(host.url, tutor)
  const dataDir = tmp('rebuild')
  const keys = [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }]
  const options = { dataDir, publicUrl: 'https://index.test.example', listsRoot: listsDir({ hosts: [host.url], keys }), marketsDir: MARKETS }
  const run = `import { rebuild } from ${JSON.stringify(pathToFileURL(join(ROOT, 'src/index.ts')).href)}; await rebuild(JSON.parse(process.argv[1]))`
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', run, JSON.stringify(options)], { stdio: 'ignore' })
  // A rebuild of one profile takes a second or two; one that is done and still running never ends.
  const ended = await exitOf(child, 30_000)
  try {
    assert.equal(ended, 0)
    const store = openStore(dataDir)
    assert.equal(store.db.prepare('select count(*) n from profiles').get()!.n, 1, 'it read the profile, its verification checked')
    store.close()
  } finally {
    await host.close()
    cleanup(dataDir)
  }
})

test('`node src/main.ts rebuild`, with something still open, says it rebuilt and exits, keeping when the proof was first seen', async () => {
  const host = await startHost()
  const by = verifier()
  const tutor = await profile('lessons/tutor', [by])
  await publishProfile(host.url, tutor)
  // main.ts reads the lists in its own directory, so it runs from a copy of this one whose lists
  // name the loopback host and the test's verifier key, with the markets beside it as in the repo.
  const parent = tmp('main')
  const dir = join(parent, 'index')
  mkdirSync(dir)
  for (const f of ['src', 'package.json', 'llms.txt', 'skill.md']) cpSync(join(ROOT, f), join(dir, f), { recursive: true })
  // Its place file, as the image holds one beside src/: the small world's.
  cpSync(await placeFile(), join(dir, 'places.sqlite'))
  const lists = listsDir({ hosts: [host.url], keys: [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }] })
  for (const f of ['lists', 'config']) cpSync(join(lists, f), join(dir, f), { recursive: true })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'))
  symlinkSync(MARKETS, join(parent, 'markets'))
  // The data a deploy rebuilds: its seed, a signing of its trust list, and the tutor's proof first seen long ago.
  const dataDir = tmp('old')
  const old = openStore(dataDir)
  old.db.prepare('insert into seen values (?, ?, ?)').run(tutor.key.address, by.key, 1)
  old.db.prepare("insert into signed values ('trust', ?, 1, ?, null, 0)").run('00'.repeat(32), 'a signature')
  old.close()
  writeFileSync(join(dataDir, SEED_FILE), JSON.stringify({ seed: 'ab'.repeat(32) }), { mode: 0o600 })

  // As `npm run rebuild` runs it, with a timer that never ends loaded first: whatever a rebuild
  // leaves open, the deploy's next command must still start.
  const forever = 'data:text/javascript,setInterval(() => {}, 2 ** 30)'
  const env = { ...process.env, DATA_DIR: dataDir, PUBLIC_URL: 'https://index.test.example' }
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', forever, 'src/main.ts', 'rebuild'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  child.stdout!.on('data', (chunk) => (out += chunk))
  const ended = await exitOf(child, 30_000)
  try {
    assert.equal(ended, 0)
    assert.match(out, /^rebuilt: read the hosts again, and worked everything out$/m)
    const store = openStore(dataDir)
    assert.deepEqual({ ...store.db.prepare('select * from seen').get() }, { profile: tutor.key.address, key: by.key, first: 1 }, 'seen keeps its row')
    assert.equal(store.db.prepare('select counted from profiles where address = ?').get(tutor.key.address)!.counted, 1, 'it read the profile, its verification checked')
    assert.equal(store.db.prepare('select count(*) n from signed where time = 1').get()!.n, 1, 'the old signing is kept')
    store.close()
  } finally {
    await host.close()
    for (const d of [parent, lists, dataDir]) cleanup(d)
  }
})

test('a file an older copy of this code wrote is rebuilt when the index starts: every table dropped but seen, signed and listed, and the hosts read again', async () => {
  const host = await startHost()
  const by = verifier()
  const tutor = await profile('lessons/tutor', [by])
  await publishProfile(host.url, tutor)
  // The shape before this one: no user_version, the old tree's tables, ratings with uniqueness, and
  // a full-text table, which takes its own tables with it.
  const dataDir = tmp('older')
  const db = new DatabaseSync(join(dataDir, FILE))
  db.exec(`create table seen (profile text not null, key text not null, first integer not null, primary key (profile, key));
    create table roots (root text primary key, time integer not null, signature text not null, leaves integer not null);
    create table leaves (n integer primary key, profile text not null, score integer not null);
    create table words (writer text, subject text, word text, weight real);
    create table ratings (profile text primary key, value real, count integer, trust integer, uniqueness integer, sort real, statement text, signature text);
    create table profiles (address text primary key, body text not null, market text, role text, time integer not null);
    create virtual table listings_text using fts5 (address unindexed, text);`)
  db.prepare('insert into seen values (?, ?, ?)').run(tutor.key.address, by.key, 1)
  db.prepare("insert into roots values ('00', 1, 'a signature', 1)").run()
  db.close()

  const lines: string[] = []
  const keys = [{ key: by.key, verifier: by.name, label: 'face check', confidence: 0.75 }]
  const i = await startIndexFor(dataDir, host.url, keys, (line) => lines.push(line))
  try {
    assert.ok(lines.some((l) => l.startsWith('the stored data had an older shape, so it was rebuilt')), lines.join('\n'))
    assert.equal(i.store.rebuilt, true)
    const tables = (i.store.db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map((t) => t.name)
    for (const gone of ['roots', 'leaves', 'words']) assert.ok(!tables.includes(gone), gone)
    assert.equal((i.store.db.prepare('pragma user_version').get() as { user_version: number }).user_version, SHAPE)
    await i.pass()
    assert.deepEqual({ ...i.store.db.prepare('select first from seen where profile = ?').get(tutor.key.address) }, { first: 1 }, 'seen keeps its row')
    assert.equal(i.store.db.prepare('select counted from profiles where address = ?').get(tutor.key.address)!.counted, 1, 'it read the host again')
    assert.equal(i.store.db.prepare('select count(*) n from signed').get()!.n, 2, 'both lists signed')
  } finally {
    await i.close()
  }
  // Opened again, at this shape, nothing is rebuilt.
  const again = await startIndexFor(dataDir, host.url, keys, () => {})
  assert.equal(again.store.rebuilt, false)
  assert.equal(again.store.db.prepare('select count(*) n from profiles').get()!.n, 1)
  await again.close()
  await host.close()
  cleanup(dataDir)
})

/** The index over one host and these keys, on `dataDir`, logging to `log`, with no pass of its own. */
function startIndexFor(dataDir: string, host: string, keys: Array<{ key: string; verifier: string; label: string; confidence: number }>, log: (line: string) => void) {
  return startIndex({ dataDir, publicUrl: 'https://index.test.example', readSeconds: 0, listsRoot: listsDir({ hosts: [host], keys }), marketsDir: MARKETS, port: null, log })
}
