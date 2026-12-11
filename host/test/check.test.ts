// The standard's host checks against this host, charging as main.ts makes it, on loopback: every
// check ok, none unchecked, with one seed, hosts' check alone, then conversations', which runs
// hosts' checks and its own, twice (each run deletes and starts again the folders the run before
// left), with files on disk and in a bucket. Each run is scripts/check-host.ts's
// `checkPaid`, as the "Check a host" workflow runs it against a deployed copy: paid from the seed's
// bank folder, a sponsor's gift topping it up first; without the sponsor, a bank folder short of a
// run stops it before anything is spent.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkHost as hostsCheck } from '@foundationforest/hosts/check'
import { checkPaid, sponsorFrom } from '../scripts/check-host.ts'
import type { Host } from '../src/host.ts'
import { CREDENTIALS, s3Stub } from './s3.ts'
import { moneyHost } from './world.ts'

const random32 = () => crypto.getRandomValues(new Uint8Array(32))

async function checkTwice(host: Host, sponsor: ReturnType<typeof sponsorFrom>) {
  const seed = random32()
  const hosts = await checkPaid(host.origin, seed, sponsor, hostsCheck)
  assert.equal(hosts.length, 8, `hosts' check: ${hosts.length} checks`)
  assert.deepEqual(hosts.filter((r) => r.status !== 'ok'), [], "hosts' check: every check ok")
  for (const run of ['first', 'second']) {
    const results = await checkPaid(host.origin, seed, sponsor)
    assert.deepEqual(results.slice(0, 8).map((r) => r.name), hosts.map((r) => r.name), `${run} run: hosts' checks first`)
    assert.equal(results.length, 16, `${run} run: ${results.length} checks`)
    assert.deepEqual(results.filter((r) => r.status !== 'ok'), [], `${run} run: every check ok`)
  }
  return seed
}

describe('the host check, charging', () => {
  test('passes twice with one seed, files on disk; with no sponsor, a bank folder short of a run stops it', async () => {
    const sponsor = sponsorFrom(random32())
    const host = await moneyHost(sponsor)
    try {
      const seed = await checkTwice(host, sponsor)
      await assert.rejects(checkPaid(host.origin, seed), /short of a run: give it credits, or set SPONSOR_KEY/)
    } finally {
      await host.close()
    }
  })

  test('passes twice with one seed, files in a bucket', async () => {
    const s3 = await s3Stub()
    const sponsor = sponsorFrom(random32())
    const host = await moneyHost(sponsor, { files: { kind: 's3', endpoint: s3.url, bucket: 'forest', ...CREDENTIALS } })
    try {
      await checkTwice(host, sponsor)
      assert.ok(s3.objects.size > 0, 'the check’s files went to the bucket')
    } finally {
      await host.close()
      await s3.close()
    }
  })
})
