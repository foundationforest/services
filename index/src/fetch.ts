// Every fetch this index makes goes through `guardedFetch`, so what it checks holds for every one:
//
//   - https only;
//   - only to a public network address: in IPv4, never a private, loopback, link-local, shared
//     (CGNAT), reserved, documentation or multicast one, an IPv4 one written in IPv6 included; in
//     IPv6, only global unicast (2000::/3), less its protocol assignments, 6to4 and documentation,
//     so every other form of IPv6 is refused. A name is checked on the network addresses it
//     resolves to, in the lookup the connection itself uses, so a name cannot resolve one way when
//     checked and another when connected to; a network address written in the URL is checked
//     before anything is sent;
//   - a redirect is followed only to a URL that passes the same checks, at most CHOICES.redirects;
//     `redirect: 'manual'` gives the redirect back, and `redirect: 'error'` refuses it, as fetch does;
//   - CHOICES.fetchSeconds for the whole answer, body included, and CHOICES.fetchBytes at most.
//
// A refusal says why in words of its own and names no network address and no URL a redirect gave:
// the reason is kept as the host's failure and shown at GET /, and the README promises it keeps no
// network address.
//
// It is undici's own fetch (what Node's fetch is), through an Agent whose connections look names
// up through the check above; no proxy is used. `loopback` lets tests reach http on 127.0.0.1 and
// ::1, where they run their hosts; main.ts never sets it.

import { type LookupAddress, lookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { Agent, Response, fetch as undiciFetch } from 'undici'
import { CHOICES } from './choices.ts'

/** A fetch this guard refused, and why. */
export class FetchRefused extends Error {}

const BLOCKED = new BlockList()
for (const [ip, prefix] of [
  ['0.0.0.0', 8], // this network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // shared, CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
] as const)
  BLOCKED.addSubnet(ip, prefix, 'ipv4')
// IPv6: only global unicast, less the parts of it that are not public.
const GLOBAL6 = new BlockList()
GLOBAL6.addSubnet('2000::', 3, 'ipv6')
const BLOCKED6 = new BlockList()
for (const [ip, prefix] of [
  ['2001::', 23], // protocol assignments, Teredo among them
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, which carries any IPv4 one
  ['3fff::', 20], // documentation
] as const)
  BLOCKED6.addSubnet(ip, prefix, 'ipv6')

const MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i

/** Whether a network address (an IP) is one a fetch may reach: public, or loopback when `loopback` is set. */
export function isAllowed(ip: string, loopback = false): boolean {
  const mapped = MAPPED.exec(ip)?.[1]
  if (mapped !== undefined) return isAllowed(mapped, loopback)
  const family = isIP(ip)
  if (family === 0) return false
  if (loopback && (ip === '127.0.0.1' || ip === '::1')) return true
  if (family === 4) return !BLOCKED.check(ip, 'ipv4')
  return GLOBAL6.check(ip, 'ipv6') && !BLOCKED6.check(ip, 'ipv6')
}

/** The URL's scheme and, when it names a network address, that: refused unless allowed. */
function checkUrl(url: URL, loopback: boolean): void {
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  const loop = host === '127.0.0.1' || host === '::1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && loop)) throw new FetchRefused('a URL that is not https')
  if (isIP(host) && !isAllowed(host, loopback)) throw new FetchRefused('a URL at a network address that is not public')
}

type LookupOptions = { family?: number | string; all?: boolean; [option: string]: unknown }
type LookupCallback = (err: Error | null, ip: string | LookupAddress[], family?: number) => void

/** dns.lookup, as a connection calls it, refusing a name any of whose network addresses is not allowed. */
function guardedLookup(loopback: boolean) {
  return (hostname: string, options: LookupOptions | number, callback: LookupCallback): void => {
    const asked: LookupOptions = typeof options === 'number' ? { family: options } : options
    lookup(hostname, { ...asked, all: true } as Parameters<typeof lookup>[1] & { all: true }, (err, ips) => {
      if (err) return callback(err, [])
      const refused = ips.find((a) => !isAllowed(a.address, loopback))
      if (refused || !ips.length) return callback(new FetchRefused(refused ? 'a name at a network address that is not public' : 'a name at no network address'), [])
      if (asked.all) callback(null, ips)
      else callback(null, ips[0]!.address, ips[0]!.family)
    })
  }
}

const REDIRECT = new Set([301, 302, 303, 307, 308])
const NULL_BODY = new Set([101, 103, 204, 205, 304])

export type GuardOptions = { loopback?: boolean; seconds?: number; bytes?: number; redirects?: number }

/** A fetch, as the global one is called, that checks every request as this file says. */
export function guardedFetch(options: GuardOptions = {}): typeof fetch {
  const loopback = options.loopback === true
  const seconds = options.seconds ?? CHOICES.fetchSeconds
  const bytes = options.bytes ?? CHOICES.fetchBytes
  const redirects = options.redirects ?? CHOICES.redirects
  const agent = new Agent({ connect: { lookup: guardedLookup(loopback) as never } })

  const guarded = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    let url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const timeout = AbortSignal.timeout(seconds * 1000)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    const mode = init.redirect ?? 'follow'
    let method = (init.method ?? 'GET').toUpperCase()
    let body = init.body
    for (let hops = 0; ; hops++) {
      checkUrl(url, loopback)
      let res: Response
      try {
        res = await undiciFetch(url, { ...(init as object), method, body: body as never, signal, redirect: 'manual', dispatcher: agent })
      } catch (err) {
        throw refusalIn(err) ?? err
      }
      const location = res.headers.get('location')
      if (!REDIRECT.has(res.status) || location === null || mode === 'manual') return limited(res, bytes)
      await res.body?.cancel()
      if (mode === 'error') throw new FetchRefused('an answer that redirects')
      if (hops === redirects) throw new FetchRefused(`an answer that redirects again, after ${redirects} redirects`)
      url = new URL(location, url)
      // As fetch does: a 303, or a 301 or 302 after a POST, goes on as a GET with no body.
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET'
        body = undefined
      }
    }
  }
  return guarded as unknown as typeof fetch
}

/** The guard's own refusal, if that is what a failed fetch comes down to. */
export function refusalIn(err: unknown): FetchRefused | undefined {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) if (e instanceof FetchRefused) return e
  return undefined
}

/** The answer with its body cut off, as an error, past `max` bytes. */
function limited(res: Response, max: number): Response {
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > max) {
    void res.body?.cancel()
    throw new FetchRefused(`an answer of ${declared} bytes, over ${max}`)
  }
  if (!res.body || NULL_BODY.has(res.status)) return res
  let seen = 0
  // undici's stream types and the DOM's differ only in name.
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.length
        if (seen > max) controller.error(new FetchRefused(`an answer over ${max} bytes`))
        else controller.enqueue(chunk)
      },
    }) as never,
  )
  return new Response(counted as never, { status: res.status, statusText: res.statusText, headers: res.headers })
}
