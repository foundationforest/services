// The waitlist's one email, run by hand when free face checks open again; nothing runs it by itself.
// It reads the service's own file and settings, so it runs where the service runs, beside it:
//
//   npm run send-waitlist
//
//   DATA_DIR        where the service's file is, in notify/ inside it (./data)
//   APP_URL         where the email's link goes, an https URL (required)
//   RESEND_API_KEY  Resend's API key (required). A secret
//   FROM            who the email is from (Forest <notifications@forest.foundation>)
//
// It sends each email on the waitlist the one email, deletes each email whose message Resend took,
// and says how many went and how many are kept. It ends with 1 while any is kept: run it again.

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { RESEND_URL } from './mail.ts'
import { Store } from './store.ts'
import { sendWaitlist } from './waitlist.ts'

const env = process.env
const appUrl = env.APP_URL ?? ''
if (URL.parse(appUrl)?.protocol !== 'https:') throw new Error('APP_URL is an https URL')
const resendKey = env.RESEND_API_KEY
if (!resendKey) throw new Error('RESEND_API_KEY is not set')
const from = env.FROM || 'Forest <notifications@forest.foundation>'
const file = join(resolve(env.DATA_DIR ?? './data'), 'notify', 'notify.sqlite')
// No file is a wrong DATA_DIR, not an empty waitlist: none is made.
if (!existsSync(file)) throw new Error(`no file at ${file}: set DATA_DIR as the service's`)

const store = new Store(file)
try {
  const { sent, kept } = await sendWaitlist(store, { base: RESEND_URL, apiKey: resendKey, from, fetch }, appUrl)
  console.log(`the waitlist's email went to ${sent}, now deleted; ${kept} kept${kept ? ', which Resend refused or did not answer: run it again' : ''}`)
  if (kept) process.exitCode = 1
} finally {
  store.close()
}
