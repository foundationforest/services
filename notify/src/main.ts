// The notifications service as a service: its settings from the environment, then it answers, and
// sends the morning's emails every 15 minutes, until stopped.
//
//   DATA_DIR            where its file and link key go, in notify/ inside it (./data)
//   PUBLIC_URL          where it is reached, an https origin with no port (required): a host
//                       refuses a push endpoint on a port
//   APP_URL             where the morning email's link goes, an https URL (required)
//   RESEND_API_KEY      Resend's API key (required). A secret
//   RESEND_WEBHOOK_SECRET  Resend's webhook signing secret, `whsec_…`: without it, bounces and
//                       complaints are not taken. A secret
//   FROM                who the emails are from (Forest <notifications@forest.foundation>)
//   SEND_HOUR           the local hour, 0 to 23, from which a morning email may go (8)
//   MAX_CONFIRMS_A_DAY  confirmation messages a day over all emails (1000)
//   WAITLIST_SEGMENT    the id of the waitlist's segment at Resend: without it, there is no
//                       waitlist
//   MAX_WAITLIST_A_DAY  emails added to the waitlist a day (1000)
//   SEEN_QUIET_SECONDS  seconds after POST /v1/seen in which a ping to its addresses marks no news
//                       (20)
//   PORT                where it listens, a port from 1 to 65535 (8080)

import { resolve } from 'node:path'
import { Notify } from './notify.ts'

const env = process.env

const publicUrl = env.PUBLIC_URL ?? ''
const parsed = URL.parse(publicUrl)
if (parsed?.protocol !== 'https:' || parsed.origin !== publicUrl || parsed.port) throw new Error('PUBLIC_URL is an https origin with no port, https://host, and nothing more')
const appUrl = env.APP_URL ?? ''
if (URL.parse(appUrl)?.protocol !== 'https:') throw new Error('APP_URL is an https URL')
const resendKey = env.RESEND_API_KEY
if (!resendKey) throw new Error('RESEND_API_KEY is not set')
const webhookSecret = env.RESEND_WEBHOOK_SECRET || undefined
if (webhookSecret && !/^whsec_[A-Za-z0-9+/=]+$/.test(webhookSecret)) throw new Error('RESEND_WEBHOOK_SECRET is whsec_ and base64')
const from = env.FROM || 'Forest <notifications@forest.foundation>'
const waitlistSegment = env.WAITLIST_SEGMENT || undefined
if (waitlistSegment && !/^[A-Za-z0-9_-]{1,100}$/.test(waitlistSegment)) throw new Error("WAITLIST_SEGMENT is a segment's id at Resend: letters, digits and dashes")
const whole = (name: string, fallback: string, min: number, max: number) => {
  const text = env[name] || fallback
  const n = Number(text)
  if (!/^[0-9]+$/.test(text) || n < min || n > max) throw new Error(`${name} is a whole number from ${min} to ${max}`)
  return n
}
const sendHour = whole('SEND_HOUR', '8', 0, 23)
const maxConfirmsADay = whole('MAX_CONFIRMS_A_DAY', '1000', 1, 10_000_000)
const maxWaitlistADay = whole('MAX_WAITLIST_A_DAY', '1000', 1, 10_000_000)
const seenQuietSeconds = whole('SEEN_QUIET_SECONDS', '20', 0, 3600)
const port = whole('PORT', '8080', 1, 65_535)

const notify = new Notify({ dataDir: resolve(env.DATA_DIR ?? './data'), publicUrl, appUrl, resendKey, from, sendHour, maxConfirmsADay, maxWaitlistADay, seenQuietSeconds, ...(webhookSecret && { webhookSecret }), ...(waitlistSegment && { waitlistSegment }) })
await notify.listen(port, true)
console.log(`notify at ${publicUrl}, listening on port ${port}, sending from ${sendHour}:00 local, bounces ${webhookSecret ? 'taken' : 'not taken'}, waitlist ${waitlistSegment ? 'open' : 'off'}`)
notify.run()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    notify.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  })
}
