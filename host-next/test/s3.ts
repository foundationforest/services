// A local S3 stand-in, path-style, for the tests: it checks each request's SigV4 signature and
// payload hash, or a link's, signed in its query, keeps objects in memory with their content-type,
// and lists one key a page. Taken from today's host's tests (host/test/storage.test.ts).

import { createHash } from 'node:crypto'
import { type IncomingMessage, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { presignS3, signS3 } from '../src/files.ts'

export const CREDENTIALS = { accessKeyId: 'FORESTTESTKEY', secretAccessKey: 'forest-test-secret' }
const sha256Hex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

export type S3Stub = { objects: Map<string, { type: string; bytes: Uint8Array }>; url: string; close: () => Promise<void> }

export async function s3Stub(): Promise<S3Stub> {
  const objects = new Map<string, { type: string; bytes: Uint8Array }>()
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks)
    const url = new URL(req.url!, `http://${req.headers.host}`)
    if (url.searchParams.has('X-Amz-Signature')) {
      // A link: the same link signed again, from its own date and seconds, gives its signature.
      const bare = new URL(url)
      for (const name of [...url.searchParams.keys()]) if (name.startsWith('X-Amz-')) bare.searchParams.delete(name)
      const again = presignS3({ url: bare, amzDate: url.searchParams.get('X-Amz-Date')!, seconds: Number(url.searchParams.get('X-Amz-Expires')) }, CREDENTIALS)
      const held = objects.get(url.pathname.split('/')[2]!)
      if (req.method !== 'GET' || again.href !== url.href) return void res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>')
      if (!held) return void res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>')
      return void res.writeHead(200, { 'content-type': held.type, 'content-length': held.bytes.length }).end(held.bytes)
    }
    const auth = req.headers.authorization ?? ''
    const signed = (/SignedHeaders=([^,]+)/.exec(auth)?.[1] ?? '').split(';').filter((n) => !['host', 'x-amz-content-sha256', 'x-amz-date'].includes(n))
    const payloadHash = String(req.headers['x-amz-content-sha256'])
    const expected = signS3({ method: req.method!, url, headers: Object.fromEntries(signed.map((n) => [n, String(req.headers[n])])), payloadHash, amzDate: String(req.headers['x-amz-date']) }, CREDENTIALS).authorization
    if (auth !== expected || payloadHash !== sha256Hex(body)) return void res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>')
    const [, bucket, key] = url.pathname.split('/')
    if (bucket !== 'forest') return void res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>')
    if (!key && req.method === 'GET') {
      const keys = [...objects.keys()].sort()
      const at = Number(url.searchParams.get('continuation-token') ?? 0)
      const more = at + 1 < keys.length
      const page = keys.slice(at, at + 1).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')
      return void res.writeHead(200, { 'content-type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${page}${more ? `<NextContinuationToken>${at + 1}</NextContinuationToken>` : ''}</ListBucketResult>`)
    }
    if (req.method === 'PUT') {
      objects.set(key!, { type: String(req.headers['content-type']), bytes: new Uint8Array(body) })
      return void res.writeHead(200).end()
    }
    if (req.method === 'DELETE') {
      objects.delete(key!)
      return void res.writeHead(204).end()
    }
    const held = objects.get(key!)
    if (!held) return void res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>')
    res.writeHead(200, { 'content-type': held.type, 'content-length': held.bytes.length }).end(req.method === 'HEAD' ? undefined : held.bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    objects,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
