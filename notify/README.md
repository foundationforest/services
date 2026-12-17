# notify

## In short

- **What:** A small helper. When a profile of yours has news, the host pings an address, and notify turns that into at most one email a morning that says only "there is news". It also keeps a waitlist for free face checks: an email left there gets one email when they open again, and is then deleted.
- **Why:** So a host never needs your email. Notify never learns which folders are yours: it knows your email, one random address per profile, and when each was pinged. Our app turns it on only when you ask.
- **Holds:** An email never says who, what or which profile. The stop link removes your email and its addresses, with one press on its page. ([Promises](#promises))
- **Stops:** Whoever runs both the host and notify can tie a folder to an email, and today we run both. ([Limits](#limits))
- **On the test network:** some of this runs differently until the real launch. [The list](https://github.com/foundationforest/.github/blob/main/profile/README.md#on-the-test-network) says what, and what replaces it.

## What it is

A notifications service: a push service a host pings when a folder has news, which then emails
the person who asked for it, at most once a morning, that there is news in Forest, and nothing
more. It also keeps a waitlist for free face checks: an email left on it gets one email when they
open again, and is then deleted. The Forest Foundation's code; anyone can run another, and an app
picks which one it uses. It keeps each email asked for with its time zone and language, each address
with whether it has news, and each email on the waitlist with when it was added
([What it keeps](#what-it-keeps)). No key of yours, no account, nothing about a folder.

## How it works

| Word | What it is |
|---|---|
| secret | 32 random bytes the app makes and keeps for one email; this service keeps only its SHA-256, the `id` |
| address | 32 random bytes this service makes, in base64url, for one email; its push endpoint is `<PUBLIC_URL>/p/<address>` |
| ping | What a host sends an address when its folder has news: a `POST` with no body ([the host's Pushes](../host/README.md#pushes)) |
| news | That an address was pinged since its news was last cleared: one bit, nothing of what or how many |
| morning | From `SEND_HOUR` on, each day, in the time zone the app gave |

1. **Asking.** The app makes a secret and sends `POST /v1/emails` with the email, a time zone (IANA,
   such as `America/Monterrey`), a language tag and the secret's hash. The answer is `202` whatever
   the email, before anything is looked up. Then the email gets one message with a confirm link,
   unless one went to it within a day (even if the email was removed since), the day's cap over all
   emails is reached, or the `id` is another email's secret. An email not yet confirmed and asked
   for with another secret loses the addresses the old one made. A message Resend refuses leaves the
   email as it was; one it does not answer leaves it as asked, its link working if the message went.
   Either way the app can ask again, and the message's idempotency key, made from the email and the
   day in UTC, keeps Resend from sending a second one that day.
2. **Confirming.** The link opens a page with one button; only the button's `POST` confirms, so a
   mail scanner that opens links confirms nothing. Only the newest link to an email works, for 7
   days. An email asked for again with another secret keeps its old one, its zone and language till
   the new link's button is pressed; the new link carries them, locked, so nothing waits in the file.
   An email not confirmed 7 days after its newest message goes, with its addresses.
3. **Addresses.** With the secret as a bearer token, the app makes an address, up to 50 an email,
   and registers its endpoint at a host for one folder, with the host's `registerPush`
   (`host/client/client.ts`). The host keeps one push endpoint per folder and access key, so the app
   registers it under an access key of its own. This service never learns a folder id.
4. **Pings.** A ping to an address it holds marks news, unless it comes in the quiet time after a
   seen (5), and is answered `201`; to one it does not hold, `410`, so the host drops it. A ping with a body is refused. Who pings is not checked.
5. **Seen.** When the person, or their AI app, has read what is new, the app sends
   `POST /v1/seen` with the addresses, and their news is cleared. For `SEEN_QUIET_SECONDS` after, a
   ping to them marks no news: a host holds a folder's ping up to 10 seconds, and pings a folder for
   the knocks and flags its own person left too, so the ping for what the person just did can land
   after they read it. A new seen starts the quiet time again.
6. **The morning.** Every 15 minutes, each confirmed email whose zone is at `SEND_HOUR` or later,
   read just before its own email goes, that got no morning email yet that local day, and that has
   an address with news, gets one email through Resend; then its addresses' news is cleared. One
   that Resend does not take, or does not answer, keeps its news and is tried again 15 minutes
   later, with the same idempotency key, made from the email and that local day, so one Resend took
   goes once.
7. **Stopping.** The morning email says only that there is news, with a link to `APP_URL` and a
   stop link, and carries `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058). The stop link
   opens a page with one button, which removes the email and its addresses; a mail app's one-click
   `POST` to the same link removes them at once. The app can remove everything too, with
   `DELETE /v1/emails`.
8. **Bounces and complaints.** With `RESEND_WEBHOOK_SECRET` set, Resend's webhook reports each hard
   bounce and complaint at `POST /v1/resend`, signed (Svix's HMAC-SHA256, within five minutes), and
   the email goes with its addresses.
9. **The waitlist.** When free face checks run out, the app sends `POST /v1/waitlist` with an email.
   The answer is `202` whatever the email: new, already on it, or past the day's cap. The email is
   kept, lowercased, with when it was added, and nothing else: no name, no folder, nothing that ties
   it to a Forest. The same email again keeps one copy, its first time. At most `MAX_WAITLIST_A_DAY`
   are added a day in UTC, counted from the file. Nothing is sent to it then: no confirm step.
10. **The waitlist's one email.** When free face checks open again, someone at the foundation runs
    a command ([How we run it](#the-waitlists-one-email)); nothing runs it by itself. Each email on
    the waitlist when it starts gets one email through Resend, that face checks are open again, with
    a link to `APP_URL`, and is deleted once Resend takes it. One Resend refuses or does not answer
    stays for the next run; a run again that day sends it once, with the same idempotency key, made
    from the email and the day in UTC.

**The links.** A confirm link and a stop link each carry a code: what the link acts on, as JSON,
locked with AES-256-GCM under the link key, so only this service can read or make one. A confirm
code holds the email, the new secret's hash, zone and language, and when its message went; a stop
code, the email.

**The texts.** Every word a person reads, the three emails and the pages, is in `src/texts.ts`, by
language; a language it has no texts for falls back to its first part, then to English.

### What it keeps

One SQLite file of its own, `DATA_DIR/notify/notify.sqlite`, five tables, each column here in
backticks. Nothing else in `DATA_DIR` is touched; `secure_delete` overwrites what it deletes. No
request is logged, no network address kept, nothing tracks an open or a click.

| Table | What | For how long |
|---|---|---|
| `emails` | Each email (`email`), lowercased: its time zone (`zone`) and language (`lang`), its secret's SHA-256 (`hash`), when it was confirmed (`confirmed`), when its newest confirmation message was sent (`asked`), and the local day of its last morning email (`sent`) | Till stopped, removed by the app, a hard bounce or complaint, or 7 days unconfirmed |
| `addresses` | Each address (`address`), its email (`email`), whether it has news (`news`), and when the app last said it was seen (`seen`), that only till the first round of the morning send after its quiet time | With its email, or till the app removes it |
| `confirms` | How many confirmation messages Resend took or did not answer (`count`) on one day in UTC (`day`), over all emails: one line | Till the next day in UTC, then gone at the next round of the morning send |
| `asks` | When a confirmation message last went (`asked`) to an email, by the email's HMAC-SHA256 (`hash`) under a key made from the link key, never the email itself | A day, then gone at the next round of the morning send |
| `waitlist` | Each email left on the waitlist (`email`), lowercased, and when it was added (`added`) | Till Resend takes its one email, then deleted |

| Elsewhere | What | For how long |
|---|---|---|
| `DATA_DIR/notify/link.key` | The link key: 32 random bytes, made at the first start | As long as it runs |
| Resend | Each message sent: the email, its subject and text, when | As Resend's own terms say |

## Its API

The app's routes answer JSON to any origin (`access-control-allow-origin: *`); a secret goes as
`authorization: Bearer <secret>`, in base64url. A body is at most 64 KB. Errors are `{ error }`:
400 `bad_request`, 401 `unknown_secret` (the same for a secret it never held), 400 `too_many`, 404
`not_found`, 405 `method`, 413 `too_large`, 401 `not_signed` (a webhook), 500 `failed`.

| Request | Body | Answer |
|---|---|---|
| `GET /` | | `{ about, url }` |
| `POST /v1/emails` | `{ email, zone, lang, id }`, `id` the secret's SHA-256 in base64url | `202 { ok: true }`, whatever the email |
| `GET /v1/emails` | secret | `{ confirmed, zone, lang, addresses }`, `addresses` how many |
| `PUT /v1/emails` | secret; `{ zone?, lang? }` | as `GET` |
| `DELETE /v1/emails` | secret | `{ ok: true }`: the email and its addresses gone |
| `POST /v1/addresses` | secret | `201 { address, endpoint }`; `too_many` past 50 |
| `DELETE /v1/addresses/<address>` | secret | `{ ok: true }`; `not_found` for one not its email's |
| `POST /v1/seen` | `{ addresses }`, up to 1,000, no secret | `{ ok: true }`: their news cleared |
| `POST /p/<address>` | none | `201`, or `410` for one it does not hold; `400` with a body |
| `GET /v1/confirm?code=<code>` | | a page with one button |
| `POST /v1/confirm` | form, `code` | a page: confirmed, or the link no longer works |
| `GET /v1/stop?code=<code>` | | a page with one button |
| `POST /v1/stop` | form `code`, or `?code=` with RFC 8058's one-click body | a page: stopped |
| `POST /v1/resend` | Resend's webhook, signed | `{ ok: true }`; `404` without `RESEND_WEBHOOK_SECRET` |
| `POST /v1/waitlist` | `{ email }`, no secret | `202 { ok: true }`, whatever the email |

## How we run it

### Its choices

| Choice | In the code | Here |
|---|---|---|
| Between two confirmation messages to one email, at least | `src/notify.ts` | a day |
| A confirm link works, and an unconfirmed email stays | `CONFIRM_DAYS` | 7 days |
| Addresses an email | `MAX_ADDRESSES` | 50 |
| Addresses a `POST /v1/seen` | `MAX_SEEN` | 1,000 |
| Between two rounds of the morning send | `TICK_MINUTES` | 15 minutes |
| Between two of the waitlist's emails | `SEND_GAP_MS` | 600 ms |

### Settings

| Variable | Default | What |
|---|---|---|
| `PUBLIC_URL` | required | Where it is reached: an https origin with no port, since a host takes no push endpoint on a port |
| `APP_URL` | required | Where the morning email's link goes, an https URL |
| `RESEND_API_KEY` | required | Resend's API key. A secret |
| `RESEND_WEBHOOK_SECRET` | none: bounces and complaints not taken | Resend's webhook signing secret, `whsec_…`, for `POST /v1/resend`. A secret |
| `FROM` | `Forest <notifications@forest.foundation>` | Who the emails are from |
| `SEND_HOUR` | `8` | The local hour, 0 to 23, from which a morning email may go |
| `MAX_CONFIRMS_A_DAY` | `1000` | Confirmation messages a day in UTC, over all emails |
| `MAX_WAITLIST_A_DAY` | `1000` | Emails added to the waitlist a day in UTC |
| `SEEN_QUIET_SECONDS` | `20` | Seconds, 0 to 3600, after `POST /v1/seen` in which a ping to its addresses marks no news |
| `DATA_DIR` | `./data` | Its file and link key go in `notify/` inside it |
| `PORT` | `8080` | A port, from 1 to 65535 |

It refuses to start without a required setting, or with one that is not what it says.

### The image and the commands

One replica, never more, since everything it keeps is in one SQLite file written by one process
(and, while it runs, the waitlist's command), and a volume for `DATA_DIR`. `deploy/Dockerfile`, built from the repo root: Node 24.23.0,
`npm ci --omit=dev`, then `node src/main.ts`. It uses nothing of the standard.

```
cd notify && npm ci
npm run check && npm test
PUBLIC_URL=https://notify.example APP_URL=https://app.example RESEND_API_KEY=re_… npm start
```

A host pings it only once its host name is in that host's `PUSH_HOSTS`.

`test/` runs it on loopback with a stand-in Resend and a clock the tests set, through every route,
the morning in several zones and across midnight, seen and its quiet time, the limits, a lost answer
from Resend, the waitlist and its one email, a file of an older layout and the webhook, and holds
this README's What it keeps and Its API to the code.

### The waitlist's one email

When free face checks open again, run this in a shell in the running service, in its image's
directory, `/services/notify`, where its volume and settings are (`DATA_DIR`, `APP_URL`,
`RESEND_API_KEY`, `FROM`):

```
npm run send-waitlist
```

It sends each email on the waitlist the one email, one every 600 ms to stay under Resend's rate
limit, deletes each once Resend takes it, and prints how many went and how many are kept. It ends
with 1 while any is kept: run it again. It runs beside the service, each waiting for the other on the
file; the route stays open, so an email left while it runs waits for the next run.

## Promises

- **It keeps what What it keeps lists, and nothing else: no folder id, no request, no network
  address, nothing of an open or a click. An email on the waitlist gets one email, then is
  deleted.**
- **A morning email says only that there is news: never who, what, which profile or how many.**
- **Nothing is emailed but the one confirmation message until its button is pressed, and then at
  most one email a morning.**
- **One press on a stop link, or one click in a mail app, removes the email and every address at
  once.**
- **It answers an ask the same whether or not it holds the email, and a secret it never held the
  same as a wrong one.**

## Limits

- Whoever runs the host and this service can join a folder to an email: the host knows which folder
  each endpoint is for, and this service which email each address is.
- Anyone who knows an address can cause one email a morning to its owner, and clear its news,
  since `POST /v1/seen` takes no secret.
- A message from someone else whose ping lands within `SEEN_QUIET_SECONDS` of a seen brings no
  email; the person is in the app then.
- The morning is the zone the app gave, not where the person is.
- News that comes while a morning email goes is cleared with it; news after it waits for the next
  morning.
- A confirmation message Resend does not take, or does not answer, is not tried again: the app asks
  again.
- A confirmation message Resend took but did not answer does not stop a second one the next day in
  UTC, even within a day of it.
- Anyone can have one confirmation message a day sent to any email, since an ask needs only the
  email; nothing more goes to it till its button is pressed.
- A flood of asks can spend the day's cap, so other people's confirmation messages wait for the next
  day in UTC.
- An email is lowercased, so two inboxes that differ only in case are one here.
- Its texts are in English alone.
- A new link key makes every link already sent stop working; the next morning email carries a new
  stop link. It also forgets which emails were sent a confirmation message within the day.
- Bounces and complaints are taken only with `RESEND_WEBHOOK_SECRET` set.
- Anyone can put any email on the waitlist, with no confirm step: it gets the one email.
- Nobody can take an email off the waitlist through this service before the one email.
- An email past the day's cap is not added to the waitlist, and nothing tells the person: the
  answer is the same.
- A flood of adds can spend the waitlist's day's cap, so other people's emails are not added that
  day in UTC.
- The waitlist's one email goes only when someone runs its command; one Resend refuses or does not
  answer waits for the next run.
- Resend sees each email address and when each email goes.
- The platform in front of it can log each request's network address and path, an address among
  them.

## FAQ

**Why does a confirm link carry the new secret, not the file?** So an email already confirmed keeps
working while a new ask waits, and an ask by someone else changes nothing till the person presses
the button in their own inbox; and the file keeps no second secret meanwhile.

**Why does opening a link do nothing?** Mail scanners and link previews open links. Only a press on
the page's button, or a mail app's one-click `POST`, acts.

**Why is a ping not checked?** A host signs its pings with a key of its own, and any host can ping;
there is no list of hosts to keep. The worst a stranger who knows an address can do is one email a
morning, which Limits says.

**Why answer every ask the same?** So nobody can ask this service whether someone uses Forest.
