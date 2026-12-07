# host

The host keeps your profiles' folders (listings, reviews, photos, inbox) and serves them to anyone. A
folder is a profile's entries on a host, each signed by its main key or an access key its profile
entry lists. A small write costs a fraction of a cent, paid from the folder's balance of credits,
prepaid units of this host's writes; a message is paid from its sender's folder. Your first credits
are a gift from the verifier. The Forest Foundation runs this copy, at
https://host.forest.foundation. Anyone can run another; the main way is this code, or their own that
passes the standard's host check
([folders](https://github.com/foundationforest/standards/blob/e61a9ae9e2c2c7032e569514393e8f7e8146daeb/folders/README.md#hosts)). It
keeps copies: the entries signed for each profile (a locked one as an envelope only the keys it was
locked to open), its inbox entries, locked too, and the files its current entries name. Anyone can
copy a folder out; the main way is the person's app reading every entry and file and writing them to
another host. The only things here no key signed are a folder's balance of credits, an inbox
entry's outside (its sender signs inside the lock) and, if you turn it on, the morning email: once a
day, in your morning, a count of what's new on the profiles you chose, sent to your email address,
never what a message says ([Email](#email)). No key of yours, no account.

## How it works

Two parts, in one process. The standard holds only what two strangers' programs must agree on, so a
host's code lives with whoever runs it, and the host check keeps it honest.

- **The host API** (`src/plug.ts`, over `src/storage.ts`) answers the seven requests every host
  answers. It checks every entry, inbox entry and file as the standard says before it keeps
  anything.
- **The front** (`src/host.ts`), the only part the internet reaches, answers `GET /` with one line
  saying what this is, answers the credit routes and, with Resend's key, the email routes
  (`src/email.ts`), and hands every other request, untouched, to the host API: one server, on one
  port. The credits stand in front of the host API, never inside it: the host API knows only the
  three hooks it asks, so each part is tested, and changes, alone. The email stands there too, and
  reads what the host API holds as any reader does.

**Who writes.** The host API takes an entry signed by the folder's main key, or by an access key the
folder's current profile entry here lists with `write`; any other key is refused (`unlisted`), and
no access key writes the profile entry. At each path it keeps the entry that counts and is newest,
as every reader works it out (the standard's `viewFolder`). An access key that ended, listed with
`until`, keeps the entries it wrote by then, and its new writes are refused (`unlisted`).

**The three hooks** `src/host.ts` gives the host API, with this host's numbers:

| Hook | What it decides |
|---|---|
| `entryChoice` | Charges an entry to its own folder's balance, or refuses it (`refused`, with the price and the balance). Asked about every entry but a profile entry, and about a profile entry only while the folder has no entry here: a folder's first entry costs a write, whatever it is, and leaving or updating after that is free |
| `fileChoice` | Takes the host API's file types, then reserves the bytes' price on a folder whose current entry names them, the newest naming entry's folder first, until one can pay. The front takes it once the host API has stored them, or releases it |
| `inboxChoice` | Charges an inbox entry to the folder its request's payment names, signed by that folder's key, or refuses it (`refused`, with the price and the balance) |

**Inboxes.** The host API takes an inbox entry for any folder whose profile entry here has `openKey`
(the public encryption key envelopes for it are locked to), from any folder that pays for it, and
lists any inbox to anyone, after a cursor: only the envelopes protect it. It checks no sender and no
signature inside; that is the recipient's app's. Nobody deletes an inbox entry: it goes after the
keep days.

**Files.** A file is the bytes an entry's body names in `files`, by SHA-256, type and size. A locked
entry may name locked files: each is a file locked to a key made for it alone, named by the locked
bytes' hash and size and the type `application/octet-stream`, so what it is stays inside the
envelope; a locked entry naming any other type is refused (`files`). The host API takes them only
while a current entry here names them with that type and size, keeps them while one does, and for
the keep days after. Bytes several folders name are stored once. The front stores one upload of the
same bytes at a time, so a second finds them stored and pays nothing. From a bucket, a read is a
redirect to a short-lived link straight to the bytes there.

**Where it keeps things,** in the data directory (`DATA_DIR`):

| Where | What |
|---|---|
| `folders/<address>.sqlite` | One SQLite file per folder: its entries and its inbox. With the host stopped, deleting the file removes the folder; the files only it named go keep days after the next prune |
| `host.sqlite` | The log numbering every folder's entries in the order taken, which files each folder's current entries name, and which files are stored. `rebuild(dir)` makes it again, all but when each stored file stopped being named: it dates each file no current entry names at the rebuild |
| `files/`, or a bucket | The files, on disk or, with `FILES=s3`, in any S3-compatible bucket. It serves only the bytes `host.sqlite` lists as stored |
| `credits/credits.sqlite` | The spent list, the reference of each buy it was paid for, its sponsors' bill, the balances, and the id of each entry it took a price for |
| `credits/key.der` | The credit key |
| `email/email.sqlite` | The morning email's: each email address turned on, and what goes with it ([Email](#email)) |

- A new number, an entry's or an inbox entry's, is the larger of the last plus 1 and the clock in
  microseconds, so a rebuilt `host.sqlite` or folder file never reuses one, unless the clock is set
  back.
- A folder file in any other layout, a host's from before folders among them, is refused and left
  as it was.
- A folder file it cannot open is left out of the feed and the prune, which go on with the rest and
  log one line, any address taken out; its own read answers 500. A host may withhold an entry, never
  forge one.

### Credits

`credits/` sells and takes them, and `src/credits.ts` keeps the balances and the prices. The buyer's
side is `client/client.ts`: the end-to-end test and the reference app buy with it, the MCP server
pays for its messages with it, and the host's own credit code reads the wire format from it.

**A credit** is a Privacy Pass credit (the IETF's standard for tokens that cannot be tied to their
buy) of type 2, Blind RSA (RFC 9576, 9577, 9578). The host signs it blind, over a number only the
buyer's app knows, so when it comes back to be spent the host sees a good signature and nothing that
ties it to the buy.

- Every credit answers one challenge: type 2, the host's name (from `PUBLIC_ORIGIN`) as its
  `issuer_name`, no redemption context and no origin info, so credits can be bought ahead and kept.
- Its bytes: type (2), nonce (32), the challenge's SHA-256 (32), the key's id, SHA-256 of the key
  (32), and the signature (256): 354 bytes, in base64url. Its spent-list id is its nonce, in hex.
- The signature is RSABSSA-SHA384-PSS-Deterministic (RFC 9474) over the first 98 bytes, by Node's
  own RSA (OpenSSL), hundreds of times faster than privacypass-ts's JavaScript `Issuer`.
- **The credit key** is RSA-2048, made at the first start in `credits/key.der` (PKCS #8, readable by
  its own user only) and read on every start after. It is in no setting.

**Its directory,** `GET /.well-known/private-token-issuer-directory`, is Privacy Pass's (RFC 9578),
with one more field:

```
{ "issuer-request-uri": "/credits/buy",
  "token-keys": [{ "token-type": 2, "token-key": <base64url> }],
  "forest-credit": { "unit": "writes at this host", "price": <decimal text>,
                     "entry": <decimal text>, "file": <decimal text> } }
```

`price` is a credit's price in dollars; `entry` and `file` are what 1,000 bytes cost, in credits, on
the disk and in the bucket. An app takes the latest type 2 key whose `not-before` has passed; this
host lists one, with no `not-before`.

**Buying,** in three steps:

1. **The buy.** The app makes `n` blinded requests in one batch, as
   `draft-ietf-privacypass-batched-tokens` writes it, and keeps each nonce and blinding's inverse.
   The buy's reference is the SHA-256 of its bytes, in base58.
2. **Get signed.** Anyone holding the buy sends its bytes to `POST /credits/buy` with a payment, one
   of the ways below, in `Forest-Payment`, and gets the `n` blind signatures. The payment signs the
   reference: it pays for that buy here, of `n` credits, and no other. A buy is paid once: collected
   again, whatever pays, it gets the same answer, and nothing more is billed or taken.
3. **Finish.** The app unblinds each signature, checks it against the host's key, and keeps them.

**Anyone can pay for any buy; the main way is the person's app, from its wallet,** the Profiles
folder's balance. Other ways (a card, say) are added beside these two, each signing UTF-8 text. The
host sees what paid and the blinded buy, never which spends they become: a credit says nothing about
who paid for it.

| Way | `Forest-Payment` | Signed by, over |
|---|---|---|
| A sponsor's ticket | `ticket <sponsor's address>.<n>.<signature>` | An Ed25519 key in `SPONSORS`, over `forest credit ticket\n<origin>\n<reference>\n<n>`. The host keeps a bill of how many credits each sponsor's tickets paid for |
| A folder's balance | `balance <folder>.<key>.<signature>` | The folder's main key (then `key` is the folder), or an access key its profile entry here lists with `message`, over `forest credit balance\n<origin>\n<folder>\n<reference>\n<n>`. The host takes `n` credits from the balance, or refuses (`not_paid`, with what it holds) |

**A folder's balance** is kept in millionths of a credit. Anyone can add credits to any folder, a
whole credit each; the main way is the person's own app, right after a buy. A spend marks them spent
and adds them in one transaction, all or none; the spent list ties no credit to a folder. The
folder's writes, the messages it sends and the buys it pays for draw from it. Its main key pays from
it, and so does an access key its profile entry here lists with `message`: for what it sends, and
for any buy, so such a key can spend the whole balance. Credits move between
folders only as blind credits and are never refunded; each is a cent of writes here, and nothing
anywhere else.

**Who reads a balance:** only the keys that may pay a buy from it, the folder's main key and an
access key its profile entry here lists with `message` and no `until`, since a balance anyone could
read would show a wallet falling just as a new folder's balance rises, and tie the two. The app
sends `{ folder, key, time, sig }` to `POST /credits/balance`: `time` in milliseconds since 1970,
and `sig` the key's signature over `forest balance\n<origin>\n<folder>\n<time>`. The host
answers `{ folder, credits }` only within ten minutes of `time`, either way (the standard's
allowance for a clock ahead), so a copy of one read stops working then. No other answer gives a balance to anyone
without such a key: a spend says how many credits it added; a refusal for want of credits gives what
the folder holds only to a request its key signed, a buy or an inbox entry, and the price alone for
an entry or a file, which anyone holding them can send.

**What a write costs:** what it stores, counted as at least 1,000 bytes, rounded up to a millionth:
an entry's or an inbox entry's canonical text at `ENTRY_PER_KB`, on the disk; a file's bytes at
`FILE_PER_KB`, in the bucket. An entry pays from its own folder, an inbox entry from its sender's
(below), a file from a folder whose current entry names it, once: an entry is claimed by its id as
its price is taken, and stored bytes cost nothing again. Taking your own things down is free: a null
body over a live entry costs nothing. A null body where nothing stands takes nothing down, so it is
paid like any other entry, or an empty folder could fill paths for free.

**An inbox entry is paid by its sender's folder,** in its request's `Forest-Payment`:
`balance <folder>.<key>.<signature> …`, one for each line, in order, each signed over
`forest inbox\n<origin>\n<that inbox entry's id>` by the folder's main key, or an access key its
profile entry here lists with `message` and no `until`. The host takes the entry's price from that
folder's balance, or refuses it (`refused`, with the price and the balance); nothing goes to the
recipient. It keeps nothing of which folder paid for which inbox entry: one already here is refused
by its id (`duplicate`) before its price, so sent again it costs nothing.

### Email

The morning email is off until a person turns it on, in their app. Then, once a day in their
morning, this host emails them a count of what's new on the profiles they chose, with a button that
opens the app, and never what a message says: the host cannot open one. The host sends it, since it
already sees what arrives, through Resend's API.

**Turning it on,** in two calls:

1. The app sends an email address, a time zone and the profiles to count, each signed by its main
   key over `forest email\n<origin>\n<profile>\n<email address>` (`client/email.ts`), so nobody
   gets counts for profiles that are not theirs. Each is a folder here whose profile entry's label
   is a market and a role, `<market>/<role>`, which name it in the email. The host emails a 6-digit
   code, and answers an id.
2. The app sends the id and the code. A code works for 15 minutes, and five wrong ones delete it.

The id is the app's, and in every stop link: with it the app changes the profiles and the time zone,
which needs no code, or turns it off. A profile counts for one email address at a time: confirming
one, or a change, takes its profiles away from any other, and one left with none is deleted. So a
new email address is turned on as the first was, with a new code, and the old one goes once it
confirms.

**Each morning,** between 8:00 and 9:00 in the person's time zone, looking every quarter hour, the
host counts what arrived since its last email to that address (at first, since it was confirmed),
at most the 30 days it keeps an inbox entry:

| What | Counted |
|---|---|
| Messages | The inbox entries that arrived for each profile |
| Reviews, vouches, reports | The entries this host took at `review/<id>`, `vouch/<id>` or `report/<id>`, in any folder, whose `subject` is one of the profiles: once each, a changed one again, a deleted one not |

Something new: one email. Nothing new: none. One a day at most, by the day where the person is, and
Resend's idempotency key, `<id>/<that day>`, takes that day's email once.

**The email** is from `Forest <notify@forest.foundation>`, its subject `3 new on Forest`: "You have
3 new messages and 1 review.", then "On your Tutoring tutor and Goods selling seller.", each profile
with something new named by its market and role; an Open Forest button to the app; and at the foot
"You turned this on in Forest. Stop these emails". Light HTML, with a text version. Its stop link
opens a page with one Stop button, and its `List-Unsubscribe` header gives a mail app's own one-tap
Unsubscribe (RFC 8058).

**What it keeps,** in `email/email.sqlite`, and nothing else:

| What | For how long |
|---|---|
| For each email address turned on: its id, the email address, its time zone, the profiles' addresses, when it was confirmed and when it last sent | Until it is turned off |
| Until it is confirmed: its code, when that was sent, and the wrong tries | Until it is confirmed; all of it is deleted if that is not within 15 minutes |
| In memory only: when codes went to each email address | A day, so nobody floods one; a restart forgets it |

- **With email on, this host learns which profiles are one person's, and that person's email
  address.** It publishes neither: readers and indexes still see each profile on its own.
- **Turning it off deletes all of it,** at once, from the app or the stop link: the file overwrites
  what it deletes (SQLite's `secure_delete`), so none of it stays there. Only the times codes went
  stay in memory, up to a day: forgetting them at a stop would let anyone stop and start past the
  limits.
- **It keeps no count:** each morning it works them out from the inbox entries and entries it holds
  anyway.
- **Resend sees each email it sends:** the email address, the counts and the profiles' names.

## Its API

| Route | What | Refused |
|---|---|---|
| `GET /` | One line saying what this is | |
| `POST /v1/entries` | NDJSON of canonical entries; one NDJSON result each | `unlisted`, `refused` (with price and balance), the standard's checks |
| `POST /v1/entries/read` | `{ profile, after? }`: that folder's entries after the cursor, as NDJSON in the order taken; header `forest-cursor` | |
| `GET /v1/entries?after=` | Every folder's entries after the cursor, the same way | |
| `POST /v1/inbox` | NDJSON of canonical inbox entries, with a balance payment for each in `Forest-Payment`; one result each | `no_inbox` (no `openKey` here), `refused` (with price and balance) |
| `POST /v1/inbox/read` | `{ to, after? }`: the inbox entries left for that folder after the cursor, in arrival order; `forest-cursor` | |
| `PUT /v1/files/<sha256>` | The bytes, `content-type` their type | `unnamed` (no current entry names them), `shape` (another type or size), `hash`, `size`, `refused` (no folder can pay); `413` when declared over 50,000,000 bytes, unread |
| `GET /v1/files/<sha256>` | The bytes, with their type; from a bucket, `302` to a link to them there | |
| `GET /.well-known/private-token-issuer-directory` | [Its directory](#credits) | |
| `POST /credits/buy` | A buy's bytes, as `application/private-token-generic-batch-request`, with `Forest-Payment`, a ticket or a balance; answers its blind signatures | `not_a_buy`, `too_many` (over `MAX_BUY`), `bad_payment`, `not_paid` (402, with what to pay) |
| `POST /credits/spend` | `{ folder, credits }`, 1 to 100 credits in base64url, all into that folder or none; answers `{ added }`, how many it added | `bad_request`, `credit` (402: one does not hold, or twice), `spent` (409) |
| `POST /credits/balance` | `{ folder, key, time, sig }`, signed by one of the folder's keys ([Who reads a balance](#credits)); answers `{ folder, credits }`, the balance, up to six decimals | `bad_request`, `not_signed` (403: not a key that may pay a buy from it, not signed here, or its time over ten minutes from the host's clock) |
| `POST /email` | `{ email, timeZone, profiles: [{ profile, sig }] }`: emails a code to the email address; answers `{ id }` | `bad_request`, `not_signed` (a profile's main key did not sign it for this email address here), `not_here` (no folder here whose label is a market and a role), `too_soon` (429: past the limits on codes), `not_sent` (502: Resend did not take it) |
| `POST /email/confirm` | `{ id, code }`: turns it on; answers `{ id }` | `bad_request`, `code` (wrong, or expired) |
| `POST /email/<id>` | `{ timeZone, profiles }`, listed as for `POST /email`: changes them, with no code; answers `{ id }` | `unknown` (404), `bad_request`, `not_signed`, `not_here` |
| `GET /email/stop/<id>` | A page with one Stop button | |
| `POST /email/stop/<id>` | Turns it off, deleting all of it; answers a page saying so, whatever the id | |

A credit or email route asked with another method answers `method` (405), and a POST body over
512 KB, 64 KB for an email route, `too_big` (413). The email routes are here only with
`RESEND_API_KEY`; without it, they are the host API's 404. A line that fails in a way none of the standard's codes names answers `invalid`.
This host's own codes, `invalid` and the credit routes', are in `src/codes.ts`, which an app can
import; the standard's checks are the standard's to list.

## How we run it

Every number is set in this directory: `src/host.ts` (`choice`), `src/plug.ts` (its `DEFAULT_*`,
`MAX_HEADER_BYTES`), `src/credits.ts` (`MILLIONTHS`, `KILOBYTE`, `SPEND_MAX`), `src/storage.ts`
(`LINK_SECONDS`), `src/email.ts` (`emailChoice`), or a setting.

- **One credit is one US cent,** and a price is our cost divided by 0.6: 40% of it is our margin.
  The cost is keeping a gigabyte 10 years at Railway's prices:

  | A gigabyte | On the disk: entries, inbox entries | In the bucket: files |
  |---|---|---|
  | Kept, a month | $0.15 | $0.015 |
  | Kept 10 years, and uploaded | $18.00 | $1.80, and $0.05 uploaded: $1.85 |
  | ÷ 0.6 | $30.00 | $3.08 |
  | 1,000 bytes, in credits | **0.003** | **0.00031**, 0.000308 rounded up |

  A write is paid once. A current entry, and the files current entries name, stay as long as we run
  the host; an inbox entry, or a version another replaced, goes after 30 days. The 10 years is how
  we price a write, since storage keeps getting cheaper. A 1 kB entry costs 0.003, a 200 kB photo
  0.062, a 50 MB video 15.5, and a message its bytes, about 0.003 a kilobyte: about 0.015 for a
  short one locked to two keys.
- **Buying:** at most **1,000** credits a buy, **100** a spend. `SPONSORS`: the verifier's sponsor.
- **Sizes:** entries up to **50,000,000 bytes**, as large as a file, since each write is paid by the
  byte; inbox entries up to **65,536**, a message's. **100** lines a request, its body at most a
  full batch of the largest inbox entries or one largest entry, so a batch of large entries gets 413
  and the client sends it again in halves; its headers up to **64 KiB**, room for a full batch's
  payment, about **18 KB**, under the 32 KB Railway's edge takes. A page holds at most **1,000**
  lines and **4,194,304 bytes**, but always at least one line. A read request is at most 1,024
  bytes. A request has **60 seconds** to arrive in full, or gets 408.
- **Files:** png, jpeg, mp4 and `application/octet-stream`, a locked file's, up to 50,000,000 bytes
  each, read through a link straight from the bucket, good for **5 minutes**, whose egress Railway
  does not charge. A browser app that fetches one needs the bucket's CORS to let any origin GET: a
  setting of the bucket's, not of this code.
- **Keeps** an entry that stopped being current or counting, an inbox entry, and a file no current
  entry names for **30 days**, by its own clock, pruning every hour. A current entry stays.
- **Its speed,** on one core of the machine this was written on: about **175 entries a second**
  checked and stored, about 9,800 served (`npm run bench`); pure JavaScript checks about 235
  signatures a second there.
- **Who may write:** anyone who pays, with the folder's main key or an access key listed with
  `write`; the main way is the person's app, writing each entry to every host its profile entry
  names. It refuses no write by its own choice but for its price, an inbox entry's included: no
  other rate limit. **Who may read:** anyone, any folder and any inbox, for free; the
  main way is an index reading every page, or an app reading one profile.
- **The morning email:** from `Forest <notify@forest.foundation>`, through Resend with a
  sending-only key, its button to https://app.forest.foundation. It looks every **15 minutes** and
  sends between **8:00 and 9:00** where the person is. A code works for **15 minutes**, and **5**
  wrong ones delete it; codes go to one email address at most once a **minute** and **5** times a
  day, and **100** an hour from the whole host. At most **50** profiles an email address. When
  Resend answers 429, it asks again up to **3** times.
- **Public:** every entry here (a locked one as an envelope), every file, the directory. **Seen by
  this host alone:** every folder's balance, and every buy and spend; it answers a balance only to
  its folder's keys. **Secret:** the credit key, the bucket's key and Resend's key. **Kept, not
  published:** what `credits/credits.sqlite` and `email/email.sqlite` hold.
- **Where:** Railway, one replica of `deploy/Dockerfile` built from the repo root, the data
  directory on its volume, files in a Railway bucket (`FILES=s3`).

### Settings

The credit key is a file on the volume, never a setting; the settings hold only the bucket's key,
Resend's key and this host's choices. One that cannot be read (a partial bucket, a price not decimal text) stops it.

| Setting | Default | What |
|---|---|---|
| `DATA_DIR` | required | The folders, the credits and their key |
| `PUBLIC_ORIGIN` | required | Its public origin, `https://<host>`: the name every credit's challenge carries and every ticket signs, so a credit and a ticket count here only. A host cannot learn this from a request, so it must be the address apps use |
| `PORT` | `8080` | |
| `FILES` | `disk` | `disk`, in `DATA_DIR/files`; or `s3`, a bucket |
| `FILES_ENDPOINT`, `FILES_BUCKET` | none | The bucket, needed with `s3` |
| `FILES_ACCESS_KEY_ID`, `FILES_SECRET_ACCESS_KEY` | none | The bucket's key, needed with `s3` |
| `FILES_REGION` | `us-east-1` | The region requests are signed for |
| `FILES_STYLE` | `path` | `path` or `virtual`, as the bucket's service asks |
| `CREDIT_PRICE_CENTS` | `1` | One credit's price, in whole US cents |
| `ENTRY_PER_KB` | `0.003` | Each 1,000 bytes of an entry or inbox entry, on the disk, in credits: decimal text, at most six decimals |
| `FILE_PER_KB` | `0.00031` | Each 1,000 bytes of a file, in the bucket, the same |
| `MAX_BUY` | `1000` | The most credits one buy may ask for |
| `SPONSORS` | none | The sponsors whose tickets pay for a buy, by address, comma-separated |
| `RESEND_API_KEY` | none: no email | Resend's API key, `re_…`, a sending-only one. A secret |
| `EMAIL_FROM` | `Forest <notify@forest.foundation>` | Who the morning email is from: an address at a domain Resend sends for |
| `APP_URL` | `https://app.forest.foundation` | Where the email's button goes |

### Run it

```sh
./standard.sh                         # from the repo root: the standard at STANDARD, built
cd host && npm ci                     # the standard's packages by name, linked into standard/
npm run check && npm test
DATA_DIR=./data PUBLIC_ORIGIN=http://127.0.0.1:8080 npm start
npm run bench                         # its speed on this machine
SEED=<64 hex characters> npm run check-host -- https://host.forest.foundation
SEED=<64 hex characters> npm run check-email -- https://host.example you@example.com
```

`check-host` runs the standard's host check, unchanged, against any host (`check-host.ts`): it
writes from two profiles of one seed, `check/a` and `check/b`, and an access key it makes, pays for
each inbox entry from `check/b`'s balance, and prints each check ok, unchecked or FAILED, exiting 1
on a failure. Give it a `SEED` whose two folders hold credits, or the rest is unchecked. Each run
costs `check/a` about 0.05 credits and `check/b` about 0.07.

`check-email`, for developers, turns the morning email on at any host for `check/a` of `SEED`, asks
for the code it emails, and leaves `check/a` one message from `check/b`, paid from its balance, so
the next morning brings "1 new on Forest" (`check-email.ts`).

`test/` covers, on loopback: the host check against the host API and the whole host, paying; the
host API and its storage, the S3 driver and its links among it; every price, payment and refusal
above; the credits client alone, against Cloudflare's own Privacy Pass issuer; the morning email,
on a clock the tests move, against a stand-in Resend; and this README's own codes, as
`src/codes.ts` lists them.

## Promises

- **It answers the standard's host API.** The standard's host check
  (`@foundationforest/folders/check`) passes against it, and anyone can run it against the deployed
  copy. The front adds the line at `/`, the credit routes and the price of each write, and nothing
  else.
- **Taking your own things down, and leaving, are free; joining costs a write.** A delete of a live
  entry costs nothing. A folder's first entry costs a write, whatever it is; later profile entries,
  which leave this host or update the list, the host API never asks about.
- **No sign-ups, and no network-address logs.** Reading and writing need nothing but your keys: a
  folder's balance is a number next to its address, and an entry's signature is its only proof. The
  morning email is the one optional extra, off until you turn it on. Neither part logs or keeps a
  network address, and it logs no request but one it answers 500: its path and the error's message,
  any address taken out.
- **A credit says nothing about who paid for it, as long as the host gave everyone the same key.**
  It signed the credit blind and never saw its nonce.
- **A credit is spent once, a buy's credits are signed once, and a write is paid once.** A second
  payment for the same buy gives nothing more, collecting a buy again gives the same credits, and
  the same entry or bytes sent again cost nothing.

## Limits

- **Anyone who pays can write here** anything the host API accepts, an inbox entry in any inbox with
  `openKey` among it; choosing what to show is the recipient's app's.
- **An entry is read and checked before its price is asked,** so anyone can make the host read up to
  50 MB a request it then refuses.
- **A sender needs a balance at each of the recipient's hosts, and, for an access key, its profile
  entry there:** a host takes a message's price only from a balance it holds, and checks the key
  against the profile entry it holds.
- **A reader that refuses redirects cannot read a file from the bucket:** each read is one.
- **Anyone can list any inbox:** whom each entry is for, when it came and its size, never who wrote
  it or what it says.
- **Anyone can see when each folder is written:** the feed gives every folder's entries in the order
  this host took them, and each entry carries its own `time`.
- **This host sees which folder paid for an inbox entry** as it takes it, and keeps nothing of it;
  readers and indexes still see no sender.
- **Only this host can see a wallet fund a folder:** it sees the wallet fall just as the new
  folder's balance rises, so it can tie every folder an app funds this way to the same wallet.
- **A copy of a balance read reads the balance** until ten minutes after its time.
- **Anyone holding an entry, or bytes an entry names, that are not here yet can send them:** they
  are paid as any write, and the answer shows whether the folder held the price.
- **A credit names nobody, so it is a bearer credit:** whoever holds its bytes can spend it.
- **One key for everyone, as far as the app can tell:** a host could give one person a key of their
  own, and blinding holds only for a real RSA key. An app can compare keys with others; this code
  cannot prevent it.
- **Not post-quantum:** a large quantum computer could break RSA-2048 and make credits, though never
  link a spend to its buy.
- **A sponsor's bill is counted, not capped.**
- **The batch is a draft:** `draft-ietf-privacypass-batched-tokens` is not an RFC; its encoding is
  `privacypass-ts` 0.9.0's.
- **The credits code is not audited.**
- **Reads are free and not in the price:** a folder read very often costs the host more than its
  writes paid.
- **Bytes are paid by one folder that names them;** another naming them pays only for its entry.
- **A stop between storing bytes and taking their price** leaves them stored and unpaid: the
  reservation is in this one process's memory.
- **Slow for a busy folder:** about 175 entries a second on one core.
- **A folder file it cannot open is withheld from the feed;** a reader whose cursor passed it gets
  its entries later from that folder's own read, or the feed from the start.
- **One machine, one replica:** more is a change to `src/storage.ts` first.
- **Railway's own request logs exist.**
- **The morning email counts only what this host takes:** a review written to another host, or a
  message left only there, is not in it.
- **Every inbox entry counts as a message,** a stranger's too: its sender is locked inside, so which
  to show is the app's.
- **A morning the host is down for sends nothing;** the next morning counts it.
- **The limits on codes are in memory:** a restart forgets them.

## FAQ

**Why a balance per folder, and not a credit shown with each write?**
A write costs a fraction of a credit, and the host API takes entries in batches. A balance takes
credits once, through one route, and every write after draws from it.

**Why is a file paid at its upload, by a folder that names it?**
An upload is not signed; the entry naming the bytes is, and anyone may upload what it names. So the
price goes to a folder whose current entry names them, the newest first, since its app is almost
always the uploader; one that cannot pay is passed over, so naming someone else's bytes from an
empty folder blocks nothing. Priced with the entry, a profile entry's photo would be free, since a
host never refuses a later profile entry but for its size.

**Why Privacy Pass, and why type 2?**
It is the IETF's standard for exactly this, with maintained libraries. Type 2 (Blind RSA) fits:
anyone can check a type 2 credit with the host's public key, so the app knows what it holds, where
only the host can check type 1; its blinding state is plain bytes, so a buy someone pays days later
finishes on another device; and it is the most widely deployed, in Apple's Private Access Tokens and
at Cloudflare. The cost: 354 bytes a credit rather than 146, and one RSA signature each.

**Why is a credit never refunded?**
A refund pays someone back, so the host would need to know whom, and a credit names nobody.

**Why does the host send the email, and not the app?**
Something has to run each morning while the app is closed, and the host already does: it sees each
inbox entry and entry as it arrives, so it counts them without keeping a copy of anything.

**Why does the stop link open a page, and not stop at once?**
Mail scanners open every link in an email before the person does, so a link that stopped at once
would stop the emails of people who never tapped it. A mail app's own Unsubscribe button, from the
`List-Unsubscribe` header, stops them in one tap.

**Why one email address per profile?**
So a new email address needs no route of its own: it is turned on as the first was, and takes the
profiles once its code confirms. And a person never gets two emails about one profile.

**Can I run it at home?**
Yes, once it is reachable with an address and HTTPS, which at home means a tunnel.
