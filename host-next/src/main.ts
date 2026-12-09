// The host as a service: its settings from the environment, then it listens until stopped.
//
//   DATA_DIR        where the database lives, and the files on disk (./data)
//   PUBLIC_ORIGIN   its own origin, what profile entries name it by (required)
//   PORT            where it listens (8080)
//   FILES           disk (the default) or s3
//   FILES_ENDPOINT, FILES_BUCKET, FILES_ACCESS_KEY_ID, FILES_SECRET_ACCESS_KEY, FILES_REGION
//   (us-east-1), FILES_STYLE (path or virtual): the bucket, when FILES is s3
//   SPONSORS        the sponsors whose tickets it takes: Ed25519 public keys in base58, by commas
//   STRIPE_SECRET_KEY, STRIPE_PACKS (credits:Price id, by commas), APP_ORIGINS (by commas): payment
//                   packs, and the apps' origins Stripe's page sends a person back to; no packs
//                   without the first two
//   PUSH_HOSTS      the push services' hosts it pings, by commas, a leading dot for any name under
//                   one (pushes.ts's PUSH_HOSTS)
//
// It always charges (money.ts), and pings push subscriptions (pushes.ts).

import { resolve } from 'node:path'
import type { FilesAt } from './files.ts'
import { Host } from './host.ts'
import type { MoneyOptions } from './money.ts'
import { PUSH_HOSTS } from './pushes.ts'
import { StripeClient } from './stripe.ts'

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

/** A comma list, each one trimmed, none empty. */
const list = (name: string): string[] => (env[name] ?? '').split(',').map((v) => v.trim()).filter(Boolean)

/** A setting that names an origin: `https://host`, written as its origin is. */
function origin(name: string, value: string): string {
  let url: URL | null = null
  try {
    url = new URL(value)
  } catch {
    // Refused below.
  }
  if (url?.origin !== value) throw new Error(`${name} is origins, https://host, by commas`)
  return value
}

let payments: MoneyOptions['payments']
if (env.STRIPE_SECRET_KEY) {
  // Never quoted: it is a secret.
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(env.STRIPE_SECRET_KEY)) throw new Error('STRIPE_SECRET_KEY is a Stripe secret key, sk_…, or a restricted one, rk_…')
  const packs: { [credits: number]: string } = {}
  for (const pack of list('STRIPE_PACKS')) {
    const m = /^([1-9][0-9]{0,8}):(price_[A-Za-z0-9]+)$/.exec(pack)
    if (!m || packs[Number(m[1])]) throw new Error('STRIPE_PACKS is <credits>:<Price id>, by commas, each number of credits once: 500:price_…')
    packs[Number(m[1])] = m[2]!
  }
  if (!Object.keys(packs).length) throw new Error('STRIPE_SECRET_KEY needs STRIPE_PACKS, the packs it sells')
  const appOrigins = list('APP_ORIGINS').map((o) => origin('APP_ORIGINS', o))
  if (!appOrigins.length) throw new Error('STRIPE_SECRET_KEY needs APP_ORIGINS, the apps Stripe’s page sends a person back to')
  payments = { stripe: new StripeClient({ secretKey: env.STRIPE_SECRET_KEY }), packs, appOrigins }
}

const pushHosts = env.PUSH_HOSTS === undefined ? PUSH_HOSTS : list('PUSH_HOSTS')
for (const h of pushHosts) if (!/^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) throw new Error('PUSH_HOSTS is host names, by commas, a leading dot for any name under one: fcm.googleapis.com,.notify.windows.com')

const host = new Host({ dataDir, files, origin: need('PUBLIC_ORIGIN'), money: { sponsors: list('SPONSORS'), ...(payments && { payments }) }, pushes: { hosts: pushHosts } })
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
