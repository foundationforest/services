// The index as a service: its settings from the environment, its lists from lists/, then it reads
// and answers until stopped. Its secret comes only from the environment.
//
//   INDEX_SECRET 32 random bytes in lowercase hex, required
//   DATA_DIR      where its file goes, in index/ inside it (./data)
//   PORT          where it listens, a port from 1 to 65535 (8080)
//   PUBLIC_URL    where it is reached, an https origin, shown at GET / (required)
//   READ_SECONDS  seconds from the end of one pass to the start of the next (30)
//   DROP_LINKS    folder ids, spaces between: the links of each go while it does not count (none)
//   NOTICE        one line every page shows on top, and GET / carries as `notice` (none): its words
//                 live only here, never in the code
//
// Every fetch goes through the guard as it is (fetch.ts), loopback never allowed. Its place file is
// index/places.sqlite, which the image builds (deploy/Dockerfile) and `npm run places` makes.

import { resolve } from 'node:path'
import { idBytesOf } from '@foundationforest/hosts'
import { fileURLToPath } from 'node:url'
import { Index, READ_SECONDS } from './index.ts'
import { readLists } from './lists.ts'
import { FILE } from './places.ts'

const env = process.env

const url = env.PUBLIC_URL
if (!url) throw new Error('PUBLIC_URL is not set')
const parsed = URL.parse(url)
if (parsed?.protocol !== 'https:' || parsed.origin !== url) throw new Error('PUBLIC_URL is an https origin, https://host, and nothing more')
const readSeconds = Number(env.READ_SECONDS ?? READ_SECONDS)
if (!Number.isInteger(readSeconds) || readSeconds < 1) throw new Error('READ_SECONDS is a whole number of seconds, from 1')
const portText = env.PORT ?? '8080'
const port = Number(portText)
if (!/^[0-9]{1,5}$/.test(portText) || port < 1 || port > 65_535) throw new Error('PORT is a port, a whole number from 1 to 65535')

// Never said back: a start that fails prints its error, and this setting is kept out of the repo so that no id of it is written anywhere.
const drops = (env.DROP_LINKS ?? '').split(/\s+/).filter(Boolean)
if (!drops.every((id) => idBytesOf(id))) throw new Error('DROP_LINKS holds something that is not a folder id')
const notice = env.NOTICE?.trim() || null
const places = fileURLToPath(new URL(`../${FILE}`, import.meta.url))
const secret = env.INDEX_SECRET
if (!secret || !/^[0-9a-f]{64}$/.test(secret)) throw new Error('INDEX_SECRET must be 32 bytes in lowercase hex')
const index = new Index({ secret: Uint8Array.from(Buffer.from(secret, 'hex')), dataDir: resolve(env.DATA_DIR ?? './data'), lists: readLists(), url, readSeconds, places, drops, notice })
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
