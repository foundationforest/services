// The waitlist for free face checks. An email left on it is kept with when it was added, and nothing
// else: no name, no folder, nothing that ties it to a Forest. When free face checks open again, a
// command run by hand (send-waitlist.ts), never this service by itself, sends each email on it the one
// email that says so, and deletes each email once Resend has taken its message.

import { createHash } from 'node:crypto'
import { type Mailer, send } from './mail.ts'
import type { Store } from './store.ts'
import { fill, textsFor } from './texts.ts'

const DAY_MS = 86_400_000

/** Between two of the one email's messages, so a long list stays under Resend's rate limit. */
export const SEND_GAP_MS = 600

/**
 * `POST /v1/waitlist`, after its answer is fixed: the email kept with when it was added, once (the
 * same email again keeps its first time), unless `maxADay` were added already that day in UTC.
 */
export function joinWaitlist(store: Store, email: string, now: number, maxADay: number): void {
  store.tx(() => {
    const today = now - (now % DAY_MS)
    if (Number(store.get('SELECT count(*) AS n FROM waitlist WHERE added >= ?', today)!.n) >= maxADay) return
    store.run('INSERT OR IGNORE INTO waitlist (email, added) VALUES (?, ?)', email, now)
  })
}

export type Sent = { sent: number; kept: number }

/**
 * The one email to every email on the waitlist when it starts, one after another, each deleted once
 * Resend takes its message. One Resend refuses or does not answer stays, for the next run. The
 * idempotency key is the email and the day in UTC, so a run again that day, after a lost answer, sends
 * it once.
 */
export async function sendWaitlist(store: Store, mailer: Mailer, appUrl: string, now: () => number = Date.now, gapMs = SEND_GAP_MS): Promise<Sent> {
  const emails = store.all('SELECT email FROM waitlist ORDER BY added, email').map((row) => String(row.email))
  const t = textsFor('en')
  const text = fill(t.waitlistBody, { app: appUrl })
  let sent = 0
  for (const [i, email] of emails.entries()) {
    if (i && gapMs) await new Promise((resolve) => setTimeout(resolve, gapMs))
    const day = new Date(now()).toISOString().slice(0, 10)
    const key = `waitlist-${createHash('sha256').update(`${email}\n${day}`).digest('base64url')}`
    if ((await send(mailer, { to: email, subject: t.waitlistSubject, text, key })) !== 'taken') continue
    store.run('DELETE FROM waitlist WHERE email = ?', email)
    sent++
  }
  return { sent, kept: emails.length - sent }
}
