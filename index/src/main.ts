// The index, from its settings (README.md, Settings):
//
//   node src/main.ts            reads every READ_SECONDS and serves the pages
//   node src/main.ts rebuild    drops everything but when each proof was first seen, the
//                               signings of its lists and what it remembers (store.ts), reads the
//                               hosts again, works everything out, and exits; the next start serves
//                               what it read

import { join } from 'node:path'

import { rebuild, ROOT, startIndex } from './index.ts'
import { FILE } from './places.ts'

const env = process.env
function setting(name: string, fallback?: string): string {
  const value = env[name] ?? fallback
  if (value === undefined || value === '') throw new Error(`${name} is not set`)
  return value
}
function seconds(name: string, fallback: string): number {
  const value = Number(setting(name, fallback))
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} is a whole number of seconds from 1`)
  return value
}

const dataDir = setting('DATA_DIR')
const publicUrl = setting('PUBLIC_URL', 'https://index.forest.foundation')
if (!/^https?:\/\/[^/]+$/.test(publicUrl)) throw new Error('PUBLIC_URL is an origin, such as https://index.forest.foundation')
// The place file `npm run places` builds, in index/ itself (scripts/places.ts): missing, it stops the start.
const placesFile = join(ROOT, FILE)

if (process.argv[2] === 'rebuild') {
  await rebuild({ dataDir, publicUrl, placesFile })
  // Exits once the line is out, whatever is still open: a deploy's next command waits on it. Every
  // rebuild of the foundation's copy printed this and its deploy went no further, though none
  // checked a proof, so the curve's threads that index.ts stops never started; what held it is not
  // known.
  process.stdout.write('rebuilt: read the hosts again, and worked everything out\n', () => process.exit(0))
} else {
  const port = Number(setting('PORT', '8080'))
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('PORT is a port number')
  const index = await startIndex({ dataDir, publicUrl, placesFile, readSeconds: seconds('READ_SECONDS', '30'), port })
  console.log(`index ${index.address}, listening on ${port}`)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void index.close().then(() => process.exit(0)))
}
