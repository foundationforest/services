// The fetch guard, which every fetch the index makes goes through: https only, only public
// network addresses (a name checked on what it resolves to), each redirect checked the same way,
// and a time and a size limit. Tests reach their servers on loopback, which only a test allows.

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { FetchRefused, guardedFetch, isAllowed } from '../src/fetch.ts'

/** A source file's code, its comments left out. */
const src = (file: string) =>
  readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
    .join('\n')

test('main.ts never turns the loopback setting on: the index it starts reads through the guard as it is', () => {
  const main = src('main.ts')
  assert.doesNotMatch(main, /loopback|guardedFetch|fetch\s*:/)
  assert.match(src('index.ts'), /this\.fetch = o\.fetch \?\? guardedFetch\(\)/)
  for (const file of readdirSync(new URL('../src/', import.meta.url))) {
    if (file !== 'fetch.ts') assert.doesNotMatch(src(file), /loopback\s*:\s*true/, file)
  }
})

test('which network addresses it reaches: public ones only, IPv6 only in global unicast, loopback only when a test allows it', () => {
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '2a00:1450:4001::1', '3ffe::1', '::ffff:1.1.1.1']) assert.equal(isAllowed(ip), true, ip)
  for (const ip of [
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '127.0.0.1',
    '0.0.0.0',
    '100.64.0.1',
    '169.254.169.254',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe',
    '2002:a9fe:a9fe::1',
    // IPv4 written the translated way, outside global unicast.
    '::ffff:0:a9fe:a9fe',
    '::ffff:0:7f00:1',
    // Global unicast's own parts that are not public: protocol assignments, Teredo, documentation.
    '2001::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:1ff::1',
    '2001:db8::1',
    '3fff::1',
    '3fff:fff::1',
    // Anything else in IPv6: discard, NAT64, site-local, multicast, and what is not yet assigned.
    '100::1',
    '64:ff9b:1::1',
    'fec0::1',
    'ff02::1',
    '4000::1',
    'not an IP',
  ])
    assert.equal(isAllowed(ip), false, ip)
  assert.equal(isAllowed('127.0.0.1', true), true)
  assert.equal(isAllowed('::1', true), true)
  assert.equal(isAllowed('10.0.0.1', true), false)
})

test('a private, loopback or link-local network address, a name that resolves to one, and http are refused before anything is sent', async () => {
  const guarded = guardedFetch()
  for (const url of ['https://10.0.0.1/', 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/latest/meta-data/', 'https://[::ffff:127.0.0.1]/', 'https://localhost/', 'http://example.com/']) {
    // Why, in words that name no network address: a host's failure keeps them.
    await assert.rejects(guarded(url), (err: Error) => err instanceof FetchRefused && !/[0-9]+\.[0-9]+\.[0-9]+|::|localhost|example/.test(err.message), url)
  }
  // With loopback allowed, as tests run: still https only, but for http to 127.0.0.1 and ::1.
  await assert.rejects(guardedFetch({ loopback: true })('http://10.0.0.1/'), FetchRefused)
})

/** A server on loopback answering with `handle`; its URL. */
async function serve(t: { after: (fn: () => unknown) => void }, handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handle)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test('a redirect to a private or link-local network address is refused; redirects are followed at most as many times as it says', async (t) => {
  const url = await serve(t, (req, res) => {
    const to = { '/private': 'https://10.0.0.1/', '/metadata': 'https://169.254.169.254/latest/meta-data/', '/http': 'http://example.com/', '/again': '/again', '/once': '/end' }[req.url!]
    if (to) res.writeHead(302, { location: to }).end()
    else res.writeHead(200).end('here')
  })
  const guarded = guardedFetch({ loopback: true, redirects: 2 })
  for (const path of ['/private', '/metadata', '/http']) await assert.rejects(guarded(url + path), (err: Error) => err instanceof FetchRefused && !/10\.0\.0\.1|169\.254|example/.test(err.message), path)
  await assert.rejects(guarded(url + '/again'), /redirects again, after 2 redirects/)
  // A redirect to where the checks allow is followed.
  assert.equal(await (await guarded(url + '/once')).text(), 'here')
  await assert.rejects(guardedFetch({ loopback: true })(url + '/once', { redirect: 'error' }), FetchRefused)
  assert.equal((await guardedFetch({ loopback: true })(url + '/once', { redirect: 'manual' })).status, 302)
})

test('an answer over the size limit, declared or not, and one past the time limit, fail', async (t) => {
  const url = await serve(t, (req, res) => {
    if (req.url === '/declared') return void res.writeHead(200, { 'content-length': 2000 }).end(new Uint8Array(2000))
    if (req.url === '/streamed') {
      res.writeHead(200)
      for (let i = 0; i < 4; i++) res.write(new Uint8Array(500))
      return void res.end()
    }
    if (req.url === '/slow-body') return void res.writeHead(200).write('a start, and nothing more')
    // /silent: no answer at all.
  })
  const guarded = guardedFetch({ loopback: true, bytes: 1000, seconds: 0.3 })
  await assert.rejects(guarded(url + '/declared'), /an answer of 2000 bytes, over 1000/)
  await assert.rejects(async () => (await guarded(url + '/streamed')).arrayBuffer(), /an answer over 1000 bytes/)
  await assert.rejects(guarded(url + '/silent'), (err: Error) => err.name === 'TimeoutError')
  await assert.rejects(async () => (await guarded(url + '/slow-body')).text(), (err: Error) => err.name === 'TimeoutError')
  // Within both, it is an answer as fetch gives it.
  assert.equal((await guardedFetch({ loopback: true, bytes: 2000 })(url + '/declared')).status, 200)
})
