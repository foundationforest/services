// The hooks: what each is asked, with the request's forest-payment; a refusal answered `refused`
// with its reason; never asked for a profile entry of a folder held here no larger than the one
// held, so a person can always update and leave; and asked inside the write's transaction, so a
// hook that fails leaves nothing written. And the log line a failure leaves: what failed and the
// error's kind, never a message, a hash or an id.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, test } from 'node:test'
import { newKey as newConversationKey } from '@foundationforest/keys'
import { entry, fileOf, lockFile, profileEntry } from '@foundationforest/hosts'
import { knock, messageItem, startItem } from '@foundationforest/conversations'
import { type EntryAsk, FREE, type FileAsk, type Hooks, type ItemAsk, type KnockAsk } from '../src/choices.ts'
import { BucketUnavailable } from '../src/files.ts'
import { logFailure } from '../src/host.ts'
import { body, first, folderOf, newKey, post, profile, put, startHost } from './world.ts'

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** Hooks that write down each ask and its payment, and take what `take` says. */
function asked(take: (kind: string, ask: unknown) => boolean = () => true) {
  const asks: Array<{ kind: string; ask: unknown; payment?: string }> = []
  const hook =
    (kind: string) =>
    (ask: unknown, payment?: string) => {
      asks.push({ kind, ask, ...(payment !== undefined && { payment }) })
      return take(kind, ask) ? { take: true as const } : { take: false as const, reason: `no ${kind} today` }
    }
  const hooks: Hooks = { entry: hook('entry'), file: hook('file'), item: hook('item'), knock: hook('knock') }
  return { hooks, asks }
}

describe('the hooks', () => {
  test('each costly write asks its hook, with its payment; a refusal is `refused`, with the hook’s reason', async () => {
    const { hooks, asks } = asked((kind, ask) => kind !== 'entry' || (ask as EntryAsk).entry.fields.path !== 'listing/no')
    const host = await startHost({ hooks })
    try {
      const pay = { 'forest-payment': 'a payment' }
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'hooks/a')
      const t = Date.now()
      const p = await first(f, [host.origin], t)
      const photo = crypto.getRandomValues(new Uint8Array(200))
      const yes = entry(f.writer, 'listing/yes', body('yes'), t + 1, [fileOf(photo, 'image/png')])
      const results = await post(host.url, '/v1/entries', Buffer.concat([p.bytes, yes.bytes, entry(f.writer, 'listing/no', body('no'), t + 1).bytes]), pay)
      assert.deepEqual(results.map((r) => [r.ok, r.error, r.message]), [[true, undefined, undefined], [true, undefined, undefined], [false, 'refused', 'no entry today']])
      assert.deepEqual(
        asks.map((a) => [a.kind, Object.keys(a.ask as object).sort().join(), (a.ask as EntryAsk).entry.fields.path, (a.ask as EntryAsk).size, a.payment]),
        [
          ['entry', 'entry,size', 'profile', p.bytes.length, 'a payment'],
          ['entry', 'entry,size', 'listing/yes', yes.bytes.length, 'a payment'],
          ['entry', 'entry,size', 'listing/no', entry(f.writer, 'listing/no', body('no'), t + 1).bytes.length, 'a payment'],
        ],
      )

      // A file a folder's entry names, and a locked one a conversation's message names: the file
      // hook is told which folders and which conversations name it.
      const key = newConversationKey()
      const start = await startItem(f.writer, key, host.origin, [f.id], t + 2)
      const locked = await lockFile(crypto.getRandomValues(new Uint8Array(300)), 'image/jpeg')
      const message = await messageItem(f.writer, key, body('look'), t + 3, { files: [locked.file] })
      assert.deepEqual((await post(host.url, '/v1/items', Buffer.concat([start.bytes, message.bytes]), pay)).map((r) => r.number), [1, 2])
      asks.length = 0
      assert.equal((await put(host.url, photo, 'image/png', pay)).status, 200)
      assert.equal((await put(host.url, locked.bytes, 'application/octet-stream', pay)).status, 200)
      assert.deepEqual(
        asks.map((a) => [a.kind, a.ask, a.payment]),
        [
          ['file', { sha256: sha256Hex(photo), type: 'image/png', size: 200, folders: [f.id], conversations: [] } satisfies FileAsk, 'a payment'],
          ['file', { sha256: sha256Hex(locked.bytes), type: 'application/octet-stream', size: locked.bytes.length, folders: [], conversations: [start.fields.address] } satisfies FileAsk, 'a payment'],
        ],
      )

      // An item and a knock, each asked with its size.
      asks.length = 0
      const again = await messageItem(f.writer, key, body('again'), t + 4)
      await post(host.url, '/v1/items', again.bytes)
      const k = await knock(key, host.origin, p)
      await post(host.url, '/v1/knocks', k.bytes, pay)
      assert.deepEqual(
        asks.map((a) => [a.kind, (a.ask as ItemAsk | KnockAsk).size, a.payment]),
        [
          ['item', again.bytes.length, undefined],
          ['knock', k.bytes.length, 'a payment'],
        ],
      )
    } finally {
      await host.close()
    }
  })

  test('never asked for a profile entry of a folder held here, no larger than the one held: a person can always update and leave', async () => {
    let held = false
    const { hooks, asks } = asked(() => !held)
    const host = await startHost({ hooks })
    try {
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'hooks/b')
      const t = Date.now()
      assert.ok((await post(host.url, '/v1/entries', (await first(f, [host.origin], t)).bytes))[0]!.ok)
      held = true
      asks.length = 0
      // The same body again, later: no larger, so taken unasked.
      const same = await profile(f, { ...f.body, start: t + 1 }, t + 1)
      assert.deepEqual((await post(host.url, '/v1/entries', same.bytes)).map((r) => r.ok), [true])
      // A key more: larger, so asked, and this hook refuses it.
      const k = await newKey(f)
      const larger = await profile(f, { ...f.body, keys: [...(f.body.keys ?? []), k.listed] }, t + 2)
      assert.deepEqual((await post(host.url, '/v1/entries', larger.bytes)).map((r) => r.error), ['refused'])
      // Leaving: a delete at profile, smaller than any profile entry, taken unasked.
      assert.deepEqual((await post(host.url, '/v1/entries', profileEntry(f.main, null, t + 3).bytes)).map((r) => r.ok), [true])
      assert.deepEqual(
        asks.map((a) => (a.ask as EntryAsk).size),
        [larger.bytes.length],
        'asked once, for the larger one',
      )
    } finally {
      await host.close()
    }
  })

  test('a hook that fails leaves nothing of the request written, and is logged by its route and kind alone', async () => {
    const hooks: Hooks = {
      ...FREE,
      entry: (ask) => {
        // A message that carries what a real one could: a payment's id and a push address.
        if (ask.entry.fields.path === 'listing/boom') throw new Error('the charge failed for cs_test_a1B2c3 at https://fcm.googleapis.com/fcm/send/abc')
        return { take: true }
      },
    }
    const host = await startHost({ hooks })
    const logged: unknown[] = []
    const error = console.error
    console.error = (...args: unknown[]) => logged.push(args)
    try {
      const f = await folderOf(crypto.getRandomValues(new Uint8Array(32)), 'hooks/c')
      const t = Date.now()
      const res = await fetch(`${host.url}/v1/entries`, { method: 'POST', body: Buffer.concat([(await first(f, [host.origin], t)).bytes, entry(f.writer, 'listing/boom', body('boom'), t + 1).bytes]) })
      assert.equal(res.status, 500)
      assert.equal(host.store.profile(f.id), undefined, 'the profile entry before it in the request is not kept either')
      assert.deepEqual(logged, [['500 /v1/entries: Error']], 'what failed and the error’s kind, never its message')
    } finally {
      console.error = error
      await host.close()
    }
  })
})

test('the log line: codes with digits and dots, never a hash, an id or a Stripe key, and never an empty kind', () => {
  const logged: unknown[] = []
  const error = console.error
  console.error = (...args: unknown[]) => logged.push(args[0])
  try {
    const coded = (code: unknown) => Object.assign(new Error('a message that names cs_test_a1B2c3'), { code })
    const hex = 'ab12'.repeat(16)
    class Http2Error extends Error {}
    logFailure('/v1/entries', new Http2Error('x'))
    logFailure('sweep', new BucketUnavailable('x', { status: 400, codes: ['XAmzContentSHA256Mismatch'] }))
    logFailure('sweep', new BucketUnavailable('x', { status: 400, codes: ['KMS.DisabledException'] }))
    logFailure('/v1/entries', coded('ENOSPC'))
    logFailure('/v1/entries', coded(hex.toUpperCase()))
    logFailure('/v1/entries', coded(`file_${hex}`))
    logFailure('/v1/entries', coded('7g6wJ6KJeacYUqnGufApreUbAZxgqTt84p5vb3wHZFXW'))
    logFailure('/v1/entries', coded('sk_live_abc'))
    logFailure('/v1/entries', new (class extends Error {})('x'))
    logFailure(`/v1/files/${'0'.repeat(64)}`, 'thrown text')
    logFailure('/credits/payment', coded('api_error'), 502)
  } finally {
    console.error = error
  }
  assert.deepEqual(logged, [
    '500 /v1/entries: Http2Error',
    '500 sweep: BucketUnavailable 400 XAmzContentSHA256Mismatch',
    '500 sweep: BucketUnavailable 400 KMS.DisabledException',
    '500 /v1/entries: Error ENOSPC',
    '500 /v1/entries: Error',
    '500 /v1/entries: Error',
    '500 /v1/entries: Error',
    '500 /v1/entries: Error',
    '500 /v1/entries: Error',
    '500 /v1/files/…: string',
    '502 /credits/payment: Error api_error',
  ])
})
