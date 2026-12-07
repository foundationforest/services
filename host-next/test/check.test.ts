// The standard's host check against this host, on loopback: every check ok, none unchecked, run
// twice with one seed (the second run deletes and starts again the folders the first left), with
// files on disk and in a bucket.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkHost } from '../../standard-next/hosts/dist/check.js'
import { CREDENTIALS, s3Stub } from './s3.ts'
import { startHost } from './world.ts'

async function checkTwice(url: string) {
  const seed = crypto.getRandomValues(new Uint8Array(32))
  for (const run of ['first', 'second']) {
    const results = await checkHost(url, { seed })
    assert.ok(results.length >= 15, `${run} run: ${results.length} checks`)
    assert.deepEqual(results.filter((r) => r.status !== 'ok'), [], `${run} run: every check ok`)
  }
}

describe('the host check', () => {
  test('passes twice with one seed, files on disk', async () => {
    const host = await startHost()
    try {
      await checkTwice(host.url)
    } finally {
      await host.close()
    }
  })

  test('passes twice with one seed, files in a bucket', async () => {
    const s3 = await s3Stub()
    const host = await startHost({ files: { kind: 's3', endpoint: s3.url, bucket: 'forest', ...CREDENTIALS } })
    try {
      await checkTwice(host.url)
      assert.ok(s3.objects.size > 0, 'the check’s files went to the bucket')
    } finally {
      await host.close()
      await s3.close()
    }
  })
})
