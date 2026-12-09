// Files: the host API's steps in order, a body never read past what is named, the bytes served from
// the disk or by a short link to the bucket, and bytes a stop cut short deleted at the next start.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { entry, fileOf } from '@foundationforest/hosts'
import { CHOICES } from '../src/choices.ts'
import { Host } from '../src/host.ts'
import { CREDENTIALS, s3Stub } from './s3.ts'
import { body, first, folderOf, post, put, read, scratch, startHost } from './world.ts'

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size))

/** A host holding one folder whose entry names these files. */
async function named(host: Host, files: Array<{ bytes: Uint8Array; type: string }>) {
  const f = await folderOf(random(32), 'files/a')
  const t = Date.now()
  const results = await post(host.url, '/v1/entries', Buffer.concat([(await first(f, [host.origin], t)).bytes, entry(f.writer, 'listing/a', body('a'), t + 1, files.map((x) => fileOf(x.bytes, x.type))).bytes]))
  assert.ok(results.every((r) => r.ok), JSON.stringify(results))
}

describe('files', () => {
  test('each step in the host API’s order, with its code', async () => {
    const host = await startHost()
    try {
      const [photo, text, other] = [random(700), random(300), random(700)]
      await named(host, [
        { bytes: photo, type: 'image/png' },
        { bytes: text, type: 'text/plain' },
      ])
      const status = async (bytes: Uint8Array, type: string, name = sha256Hex(bytes)) => {
        const res = await fetch(`${host.url}/v1/files/${name}`, { method: 'PUT', headers: { 'content-type': type }, body: new Uint8Array(bytes) })
        const answer = (await res.json()) as { error?: string; message?: string }
        return [res.status, answer.error ?? answer.message ?? 'ok']
      }
      assert.deepEqual(await status(photo, 'Image/PNG'), [400, 'shape'], 'not a media type')
      assert.deepEqual(await status(other, 'image/png'), [400, 'unnamed'], 'named by nothing here')
      assert.deepEqual(await status(photo, 'image/jpeg'), [400, 'shape'], 'named with another type')
      assert.deepEqual(await status(photo.subarray(1), 'image/png', sha256Hex(photo)), [400, 'shape'], 'named with another size')
      assert.deepEqual(await status(other, 'image/png', sha256Hex(photo)), [400, 'hash'], 'other bytes of the size named')
      assert.deepEqual(await status(text, 'text/plain'), [400, 'refused'], 'a type this host does not take')
      assert.deepEqual(await status(photo, 'image/png'), [200, 'ok'])
      assert.deepEqual(await status(photo, 'image/png'), [200, 'already here'])

      const got = await fetch(`${host.url}/v1/files/${sha256Hex(photo)}`)
      assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('content-length'), got.headers.get('x-content-type-options')], [200, 'image/png', '700', 'nosniff'])
      assert.deepEqual(new Uint8Array(await got.arrayBuffer()), photo)
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(text)}`)).status, 404, 'named, never taken')
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(other)}`)).status, 404)
    } finally {
      await host.close()
    }
  })

  test('a size larger than it takes is answered 413 before anything else, its body unread', async () => {
    const host = await startHost({ choices: { ...CHOICES, maxFile: 1_000 } })
    try {
      const big = random(2_000)
      await named(host, [{ bytes: big, type: 'image/png' }])
      // Declared larger than it takes: 413, whatever else is wrong with it.
      assert.equal((await put(host.url, big, 'image/png')).status, 413)
      assert.equal((await put(host.url, random(2_000), 'not a type')).status, 413)
      // No size declared: read only as far as it takes, then 413.
      const res = await fetch(`${host.url}/v1/files/${sha256Hex(big)}`, {
        method: 'PUT',
        headers: { 'content-type': 'image/png' },
        body: new ReadableStream({ start: (c) => (c.enqueue(big), c.close()) }),
        duplex: 'half',
      } as RequestInit)
      assert.equal(res.status, 413)
      assert.deepEqual([...host.store.db.prepare('SELECT sha256 FROM files').all()], [])
    } finally {
      await host.close()
    }
  })

  test('in a bucket: put there, and read by a redirect to a link that works a few minutes', async () => {
    const s3 = await s3Stub()
    const dataDir = scratch()
    const host = await startHost({ dataDir, files: { kind: 's3', endpoint: s3.url, bucket: 'forest', ...CREDENTIALS } })
    try {
      const clip = random(900)
      await named(host, [{ bytes: clip, type: 'video/mp4' }])
      assert.equal((await put(host.url, clip, 'video/mp4')).status, 200)
      assert.deepEqual([...s3.objects].map(([k, o]) => [k, o.type]), [[sha256Hex(clip), 'video/mp4']])
      assert.ok(!existsSync(join(dataDir, 'files')), 'nothing on disk')
      const res = await fetch(`${host.url}/v1/files/${sha256Hex(clip)}`, { redirect: 'manual' })
      const link = new URL(res.headers.get('location') ?? '')
      assert.deepEqual([res.status, res.headers.get('cache-control'), link.origin, link.searchParams.get('X-Amz-Expires')], [302, 'no-store', s3.url, String(CHOICES.linkSeconds)])
      const followed = await fetch(`${host.url}/v1/files/${sha256Hex(clip)}`)
      assert.deepEqual([followed.headers.get('content-type'), new Uint8Array(await followed.arrayBuffer())], ['video/mp4', clip])
    } finally {
      await host.close()
      await s3.close()
    }
  })

  test('a bucket that refuses: 500, logged by the route without the hash, the error’s kind, and the bucket’s status and code', async () => {
    const s3 = await s3Stub()
    const host = await startHost({ files: { kind: 's3', endpoint: s3.url, bucket: 'forest', ...CREDENTIALS, secretAccessKey: 'not-the-secret' } })
    const logged: unknown[][] = []
    const error = console.error
    console.error = (...args: unknown[]) => void logged.push(args)
    try {
      const clip = random(900)
      await named(host, [{ bytes: clip, type: 'video/mp4' }])
      assert.equal((await put(host.url, clip, 'video/mp4')).status, 500)
      assert.deepEqual(logged[0], ['500 /v1/files/…: BucketUnavailable 403 SignatureDoesNotMatch'])
    } finally {
      await host.close()
      console.error = error
      await s3.close()
    }
    // The bytes it could not write are left to delete, which the bucket refuses too.
    assert.ok(logged.every(([line]) => /^500 (\/v1\/files\/…|sweep): BucketUnavailable 403 SignatureDoesNotMatch$/.test(String(line))), JSON.stringify(logged))
  })

  test('bytes a stop cut short, or left to delete, are deleted at the next start', async () => {
    const dataDir = scratch()
    let host = new Host({ dataDir })
    const [cut, left, kept] = [random(100), random(100), random(100)]
    await host.listen()
    await named(host, [{ bytes: kept, type: 'image/png' }])
    assert.equal((await put(host.url, kept, 'image/png')).status, 200)
    // As a stop leaves them: bytes written but never kept, bytes due to be deleted, half a write.
    host.store.pend(sha256Hex(cut))
    writeFileSync(join(dataDir, 'files', sha256Hex(cut)), cut)
    host.store.tx(() => host.store.doom(sha256Hex(left)))
    writeFileSync(join(dataDir, 'files', sha256Hex(left)), left)
    writeFileSync(join(dataDir, 'files', `${sha256Hex(left)}.0a1b2c.tmp`), left)
    await host.close()

    host = new Host({ dataDir })
    await host.listen()
    try {
      await host.idle()
      assert.deepEqual(readdirSync(join(dataDir, 'files')), [sha256Hex(kept)])
      assert.deepEqual(host.store.doomed(10), [])
      assert.deepEqual([...host.store.db.prepare('SELECT sha256 FROM pending').all()], [])
      assert.equal((await read(host.url, `/v1/files/${sha256Hex(kept)}`)).status, 200)
    } finally {
      await host.close()
    }
  })
})
