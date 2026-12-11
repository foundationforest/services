// A small bench: how many entries the host checks and stores a second, how many it serves, and how
// many items it takes, over loopback, the client in the same process, the host charging as main.ts
// makes it: each folder funded with a gift, the conversation with pieces. Everything is signed before
// the clock starts: what is timed is the host's work. Run on one core: `taskset -c 0 npm run bench`.

import { newKey as newConversationKey } from '@foundationforest/keys'
import { type Entry, entry } from '@foundationforest/hosts'
import { type Item, addressOf, messageItem } from '@foundationforest/conversations'
import { spendInto } from '../client/client.ts'
import { body, buyer, first, folderOf, gift, moneyHost, piecesOf, post, read, sponsorOf } from '../test/world.ts'

const FOLDERS = 5
const EACH = 200
const BATCH = 100

const sponsor = sponsorOf()
const host = await moneyHost(sponsor)
const seed = crypto.getRandomValues(new Uint8Array(32))
const t = Date.now()
const profiles: Entry[] = []
const entries: Entry[] = []
const items: Item[] = []
const key = newConversationKey()
for (let n = 0; n < FOLDERS; n++) {
  const f = await folderOf(seed, `bench/${n}`)
  // 200 short entries, about 0.2 credits, and its profile entry.
  await gift(host, sponsor, f.id, 5)
  profiles.push(await first(f, [host.origin], t))
  for (let i = 0; i < EACH; i++) entries.push(entry(f.writer, `listing/${i}`, body(`listing ${i} of folder ${n}`), t + 1 + i))
  if (n === 0) for (let i = 0; i < FOLDERS * EACH; i++) items.push(await messageItem(f.writer, key, body(`message ${i}`), t + i))
}
await post(host.url, '/v1/entries', Buffer.concat(profiles.map((e) => e.bytes)))
// 1,000 short messages, about 1.4 credits: 40 pieces.
await spendInto(host.origin, { conversation: await addressOf(key) }, await piecesOf(host, await buyer(host, sponsor, 3), 40))

const rate = (count: number, ms: number) => Math.round((count / ms) * 1000)
const timed = async (run: () => Promise<number>) => {
  const start = performance.now()
  const count = await run()
  return rate(count, performance.now() - start)
}

const taken = await timed(async () => {
  for (let i = 0; i < entries.length; i += BATCH) {
    const results = await post(host.url, '/v1/entries', Buffer.concat(entries.slice(i, i + BATCH).map((e) => e.bytes)))
    if (!results.every((r) => r.ok)) throw new Error(JSON.stringify(results.find((r) => !r.ok)))
  }
  return entries.length
})
const served = await timed(async () => {
  let count = 0
  for (let round = 0; round < 5; round++) {
    for (let after = 0, page = await read(host.url, '/v1/entries?after=0'); page.bytes.length; page = await read(host.url, `/v1/entries?after=${after}`)) {
      after = Number(page.cursor)
      count += Math.round(page.bytes.length / entries[0]!.bytes.length)
    }
  }
  return count
})
const itemsTaken = await timed(async () => {
  for (let i = 0; i < items.length; i += BATCH) {
    const results = await post(host.url, '/v1/items', Buffer.concat(items.slice(i, i + BATCH).map((x) => x.bytes)))
    if (!results.every((r) => r.ok)) throw new Error(JSON.stringify(results.find((r) => !r.ok)))
  }
  return items.length
})
await host.close()

console.log(`entries checked and stored: ${taken}/s (${BATCH} a request, ${entries.length} in ${FOLDERS} folders)`)
console.log(`entries served: ${served}/s (GET /v1/entries, pages of up to 1,000)`)
console.log(`items taken: ${itemsTaken}/s (${BATCH} a request)`)
