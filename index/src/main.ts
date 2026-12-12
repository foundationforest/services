// The index as a service: its settings from the environment, its lists from lists/, then it reads
// and answers until stopped. It has no secret.
//
//   DATA_DIR      where its file goes, in index/ inside it (./data)
//   PORT          where it listens (8080)
//   PUBLIC_URL    where it is reached, shown at GET / (required)
//   READ_SECONDS  seconds from the end of one pass to the start of the next (30)
//
// Every fetch goes through the guard as it is (fetch.ts), loopback never allowed.

import { resolve } from 'node:path'
import { Index, READ_SECONDS } from './index.ts'
import { readLists } from './lists.ts'

const env = process.env

const url = env.PUBLIC_URL
if (!url) throw new Error('PUBLIC_URL is not set')
if (URL.parse(url)?.protocol !== 'https:') throw new Error('PUBLIC_URL is an https URL')
const readSeconds = Number(env.READ_SECONDS ?? READ_SECONDS)
if (!Number.isInteger(readSeconds) || readSeconds < 1) throw new Error('READ_SECONDS is a whole number of seconds, from 1')
const port = Number(env.PORT ?? 8080)

const index = new Index({ dataDir: resolve(env.DATA_DIR ?? './data'), lists: readLists(), url, readSeconds })
await index.listen(port, true)
console.log(`index at ${url}, listening on port ${port}, reading ${index.lists.hosts.join(' ')} every ${readSeconds} s, counting ${index.lists.verifiers.length} verifier keys`)
index.run()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    index.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  })
}
