// The host as a service: its settings from the environment, then it listens until stopped.
//
//   DATA_DIR        where the database lives, and the files on disk (./data)
//   PUBLIC_ORIGIN   its own origin, what profile entries name it by (required)
//   PORT            where it listens (8080)
//   FILES           disk (the default) or s3
//   FILES_ENDPOINT, FILES_BUCKET, FILES_ACCESS_KEY_ID, FILES_SECRET_ACCESS_KEY, FILES_REGION
//   (us-east-1), FILES_STYLE (path or virtual): the bucket, when FILES is s3

import { resolve } from 'node:path'
import type { FilesAt } from './files.ts'
import { Host } from './host.ts'

const env = process.env
const need = (name: string): string => {
  const value = env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

const dataDir = resolve(env.DATA_DIR ?? './data')
const files: FilesAt =
  env.FILES === 's3'
    ? {
        kind: 's3',
        endpoint: need('FILES_ENDPOINT'),
        bucket: need('FILES_BUCKET'),
        accessKeyId: need('FILES_ACCESS_KEY_ID'),
        secretAccessKey: need('FILES_SECRET_ACCESS_KEY'),
        ...(env.FILES_REGION && { region: env.FILES_REGION }),
        ...(env.FILES_STYLE === 'virtual' && { style: 'virtual' as const }),
      }
    : { kind: 'disk', dir: resolve(dataDir, 'files') }
if (env.FILES !== undefined && env.FILES !== 'disk' && env.FILES !== 's3') throw new Error('FILES is disk or s3')

const host = new Host({ dataDir, files, origin: need('PUBLIC_ORIGIN') })
await host.listen(Number(env.PORT ?? 8080), true)
console.log(`host-next at ${host.origin}, listening on port ${env.PORT ?? 8080}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    host.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  })
}
