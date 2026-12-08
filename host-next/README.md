# host-next

The host on the new standard: it keeps your profiles' folders, the files their entries name, and
the conversations and knocks left at it, and serves them to anyone. The Forest Foundation builds it
here, beside the host it runs ([host/](../host/README.md)), whose place it takes when the services
move to the new standard; this copy is not deployed. Anyone can run a host; the main way is this
code, or their own that passes the standard's
[host check](https://github.com/foundationforest/standards/blob/main/hosts/README.md#the-host-check).
For as long as it runs, it keeps, as they came: each folder's current entries and its knocks, every
conversation's items, and the files these name; the balances that pay for them; and where to ping an
app when a knock reaches its folder. Nothing else. Each write is paid by its size, from a balance of
credits: an entry or a file from its folder's, an item from its conversation's. A knock is paid with
a piece, a twentieth of a credit. No key of yours, no account.

## How it works

| Word | What it is |
|---|---|
| folder | A profile's entries on a host, at its folder id: its main key's fingerprint |
| profile entry | The entry at `profile`, signed by the main key: the folder's hosts, its access keys with their rights, its knock key and its `start`, before which nothing counts |
| access key | A key the profile entry lists, with its rights and, once ended, its `end`: `write` signs the folder's other entries, `read-conversations` lists and removes its knocks |
| file | Bytes an entry or an item names by their SHA-256, type and size |
| conversation | Items at an address: a start, then messages. An item is locked; the host reads only its address and the files it names |
| knock | What a member of a conversation leaves for a folder, under a knock id, locked to the folder's knock key, so the folder's app finds the conversation. Removed, its id is closed here for good |
| flag | Raised on a knock by anyone who knows its id: the knock moves to the end of the folder's list |

**Every check is the standard's.** Each request is checked in the order the standard's host API
gives, by its hosts library (`@foundationforest/hosts`). An entry, a knock, and a list or remove
request go through the library's own intake checks, the ones its test host runs
(`@foundationforest/hosts/test-host`), so `src/host.ts` and the test host read side by side, step
for step. What this host adds is what it keeps (`src/store.ts`, `src/files.ts`) and what it chooses
(`src/choices.ts`): its sizes, before those checks, and its hooks, after them.

**What counts, and what goes.** Taking an entry drops, in the same transaction, what no longer
counts by the standard's
[Which entry counts](https://github.com/foundationforest/standards/blob/main/hosts/README.md#which-entry-counts):

- the entry it replaces at its path;
- on a delete at `profile`, every other entry of the folder and every knock left for it; the delete
  itself stays, and closed knock ids stay closed;
- on a profile entry, every entry dated before its `start`, every entry by a key it no longer lists
  with `write`, and every entry by an ended key dated after its end;
- then every file nothing here names any more: out of the database at once, off the disk or out of
  the bucket right after.

The standard's `viewFolder` gives the same, but checks every signature again. Every entry here was
checked as it came in, so the store applies the rules to what it holds; a test compares it with the
standard's test host after random sequences of writes.

**Files.** A file is taken only while a current entry or an item here names its hash with that type
and size. The checks that need only the request's headers come first: 413 for a declared size larger
than it takes, then the type, then whether anything names it; so a body is never read past a size
something names. Bytes are written to the disk (synced, then renamed) or the bucket before the
database names them, and leave the database before they are deleted. Bytes several folders name are
kept once. A read is answered from the disk with the bytes and their type; from a bucket, with a
redirect to a link that works for a few minutes.

**Conversations and knocks.** Each conversation's items are numbered 1, 2, 3 in the order taken,
with the host's time; the same bytes sent again are `already here`, with their number. A folder's
knocks are a list in the order taken, and a flag moves its knock to the end; a remove drops a knock
and closes its id.

**The hooks** (`Hooks` in `src/choices.ts`) are one for each write that costs the host. Each answers
take, or refuse with a reason, which the host sends back as `refused`. Here they are the money's,
which charge ([Money](#money)); a host made without money takes every write (`FREE`), as the tests
of the host API alone do.

| Hook | Asked with | Asked for |
|---|---|---|
| `entry` | The entry, its size, the size of the one it replaces, and whether its folder joins (holds no profile entry here, or a delete) | Every entry that passed every check, but a profile entry for a folder held here, no larger than the one held: that one is never asked, so a person can always update and leave |
| `file` | Its hash, type and size, the folders whose current entries name it, and the addresses of the conversations whose items do | Bytes that passed every check, once written; refused, they are deleted |
| `item` | The item and its size | Every item that passed every check |
| `knock` | The knock, its size, and its place in the request, from 0 | Every knock that passed every check |

Each is given the request's `forest-payment` header, and is asked inside the write's transaction, so
a hook that charges does it in the same commit that keeps, and one that fails leaves nothing of the
request written. A flag, a read, a list or a remove asks none.

**The database** is one SQLite file, `DATA_DIR/host.sqlite`:

| Table | What |
|---|---|
| `entries` | Each entry that counts, as it came, numbered in the order taken: the cursor, and a number is never used twice |
| `names` | Each file a held entry or item names, with its type and size |
| `files` | The bytes held, by hash, with the type they came in with |
| `pending`, `doomed` | Bytes being written, and bytes nothing names any more, until they are deleted: what a stop leaves, the next start deletes |
| `items` | Each conversation's items, numbered, with the host's time |
| `knocks`, `closed` | Each folder's knocks, with when each came and when its flag last rose; and the knock ids removed |
| `folder_balances`, `conversation_balances` | Each balance, in millionths of a credit; a folder's with the largest profile entry it has paid for here |
| `spent`, `buys`, `used` | Each piece spent, by its nonce; each buy paid, by its reference; each gift redeemed, by its reference, and each card payment, by its id. Each is keyed by what it lists, with no sequence number and no time, so none shows when, or in what order, anything came |
| `bill` | How many credits each sponsor's tickets gave |
| `pushes` | Each folder's push subscriptions: the folder, the key that registered each, and its endpoint, with no time ([Pushes](#pushes)) |

- It writes with a rollback journal and syncs each commit, so a copy of the volume taken at any
  moment opens, as it was before any write it caught halfway.
- What it drops is overwritten in the file (`secure_delete`), and the journal, which holds old bytes
  only while a write runs, is deleted after each.
- A file in any other layout, `host/`'s `host.sqlite` among them, is refused and left as it is.

The piece key, for pieces, is `DATA_DIR/credits/key.der`, RSA-2048; the push key, for pings,
`DATA_DIR/push/key.der`, P-256: each made at the first start and readable by the host's user alone.

### Money

| Word | What it is |
|---|---|
| credit | What a write here is priced in. Amounts are kept and sent in millionths of a credit, so the fractions a write costs add up |
| balance | Credits the host keeps for a folder, by its folder id, or for a conversation, by its address. It pays their writes, and a folder's buys; credits leave it no other way |
| gift | Credits a sponsor's ticket adds to a folder. A sponsor is anyone whose key is in `SPONSORS`; the main way is the verifier, which gives credits with its signatures |
| pack | Credits a card payment adds to a folder |
| piece | A twentieth of a credit that names nobody: a Privacy Pass token of type 2 (RFC 9578), an RSA signature this host made blind. It spends here only, once |
| buy | Pieces a folder buys with credits from its balance |
| spend | Pieces added to a balance, by anyone |

**Credits come in by folder.**

| Way | How | What the host keeps |
|---|---|---|
| A gift | The app makes a salt, 32 random bytes, and sends the sponsor the gift's reference: SHA-256 of the folder id's 32 bytes and the salt's, in base58. The sponsor signs a ticket with Ed25519 over `forest credit ticket\n<origin>\n<reference>\n<credits>`. The app redeems it with the folder and the salt; the host finds the same reference, checks the ticket, and adds its credits | The reference, as used, and nothing beside it; the sponsor's bill |
| A pack | The app asks for a pack for a folder, with a page of its own to come back to, on an origin in `APP_ORIGINS`. The host makes a Stripe Checkout page for it, marked with the folder and the credits. The app keeps the payment's id before it opens the page, and redeems it when it comes back or at its next start; once Stripe says it is paid, the host adds the pack | The payment's id, as used |

Gifts, packs and buys take whichever folder the app names: the host cannot tell a Profiles folder
from any other. The Forest app always names its Profiles folder, the private folder the seed opens:
it is in no market, so nothing it pays ties to a market profile, and it comes back from the seed,
credits and all. Of a Stripe page the host reads its id, its URL, whether it is paid and its mark;
the payer's details in Stripe's answer are dropped as it is read.

**Pieces move credits without naming whose they were.** A folder buys up to 100 at a time. The app
makes a Privacy Pass batched request, blinded so the host never sees what it signs; a key the
folder's profile entry here lists with `write` and no end signs
`forest credit buy\n<origin>\n<folder>\n<reference>\n<count>`, the reference being the request's
SHA-256 in base58. The host takes 0.05 credits a piece from the folder's balance and signs each
request blind. A buy is paid once: sent again after a lost answer, it gets the same answer, and
nothing more is taken. Anyone can spend pieces into any balance, a folder's or a conversation's,
held here or not, up to 100 at once, all or none; or pay a knock with one. The host keeps each piece
spent, by its nonce, which it first sees then.

**What each write costs.** A price is the write's size at its rate ([Its choices](#its-choices)),
rounded up to a millionth, with no minimum, taken in the transaction that stores it: both commit, or
neither.

| Write | Paid |
|---|---|
| An entry | From its folder's balance |
| A profile entry | From its folder's balance, only for its bytes above the largest profile entry its folder has paid for here. That mark is kept with the balance and outlives a delete, so updating, leaving and coming back cost nothing more |
| A delete | Nothing over a live entry; over nothing, or over a delete, as an entry |
| A file | Once, at its upload: from the first that can pay of the folders whose current entries name it, newest first, then of the conversations whose items do. Refused, its bytes are deleted |
| An item, a start or a message | From its conversation's balance |
| A knock | One piece, in the request's `forest-payment` header as `piece <piece> …`, one for each knock, in order. A knock refused, or already here, spends nothing. Eight a request at most, so the header stays under 4 KB; more are `batch`, and the standard's client sends them again in halves |

- **Free:** reads, flags, lists and removes, and a profile entry no larger than the one held.
- **Short of the price,** a write is `refused`; its message gives the price, never the balance.
- **A folder's balance** is read by a key its profile entry here lists with `write` and no end,
  signing `forest balance\n<origin>\n<folder>\n<time>` dated within ten minutes of the host's clock.
  **A conversation's** is read by its address alone, as anyone who knows the address can write there.

### Pushes

This host's own, not the standard's: an app that registers a Web Push subscription (RFC 8030) for a
folder is pinged when a knock for that folder is taken, or a flag on one of its knocks is raised, so
it need not keep asking. A ping says nothing: the app then lists the folder's knocks itself.

| Word | What it is |
|---|---|
| push service | What wakes an app in a browser or on a phone: Google's (Chrome, Android), Mozilla's (Firefox), Apple's (Safari) and Microsoft's (Edge on Windows) |
| subscription | Where a push service takes pings for one app on one device: its endpoint, a URL at the push service |
| ping | A push with nothing in it |

- **Registering:** `POST /push` with `{ folder, key, time, subscription, signature }`. The signature
  is a [full signature](https://github.com/foundationforest/standards/blob/main/keys/README.md#signatures)
  by a key the folder's profile entry here lists with `read-conversations` and no end, while that
  entry names this host, over `forest push\n<origin>\n<folder>\n<time>\n<endpoint>`, dated within
  ten minutes of the host's clock. The same with no `subscription`, and no endpoint in what is
  signed, removes the key's subscription.
- **One subscription a folder and key,** registering again replaces it; 5 a folder at most.
- **What it keeps:** the folder, the key and the endpoint, and no time. The endpoint is `https`, with
  no port, at most 2,048 characters, at a host in `PUSH_HOSTS`, so no app points this host at an
  address of its choosing. Of the subscription's keys it keeps none, and `registerPush` sends none: a
  ping has no payload to lock to them.
- **Pinging:** once the transaction that takes the knock or raises the flag commits, a `POST` with no
  body to each of the folder's endpoints, kept for a day if the device is away (`TTL`), at `high`
  urgency, under one `Topic`, so a push service holds only the latest. It is signed with the push key
  (VAPID, RFC 8292): a token for the push service's origin, from this host's origin, good for twelve
  hours. At most one a folder every 10 seconds; news within them gives one more ping at their end,
  so none is missed. Which folders were pinged in the last 10 seconds is kept in memory alone.
- **What goes:** a subscription its push service answers gone (404 or 410). Any other answer is
  ignored, and nothing is logged. In the transaction that takes the folder's next profile entry,
  every subscription of a key it no longer lists with `read-conversations` and no end, and all of
  them when it no longer names this host or is a delete. Nothing keeps when a ping was sent.
- **For apps:** a browser expects each push to show something, and Safari can cancel a subscription
  after silent ones, so an app shows a notification for each ping. `client/client.ts` has `pushKey`,
  the key to subscribe with, and `registerPush`.

## Its API

The standard's eleven requests, then `GET /`, the money's routes and the pushes'. The host API's
codes are the standard's, checked in the order it gives; the money's and the pushes' are this host's
own (`MONEY_CODES` in `src/money.ts`, `PUSH_CODES` in `src/pushes.ts`), answered as
`{ error, detail? }`.

| Request | Answer | Codes |
|---|---|---|
| `GET /` | One line: what this is, and where its code is | |
| `POST /v1/entries` | NDJSON, one `{i, id?, ok, error?, message?}` an entry | `batch`, `size`, `canonical`, `shape`, `version`, `path`, `time`, `key`, `body`, `profile`, `files`, `unlisted`, `future`, `signature`, `older`, `backward`, `elsewhere`, `refused` |
| `POST /v1/folder` | A folder's entries after the cursor, only the paths asked and every path under them | |
| `GET /v1/entries?after=` | Every entry held after the cursor | |
| `PUT /v1/files/<sha256>` | `{ok, error?, message?}`; 413, unread, for a size declared larger than it takes | `shape`, `unnamed`, `hash`, `refused` |
| `GET /v1/files/<sha256>` | The bytes with their type, or a redirect to them in the bucket; 404 for bytes not held | |
| `POST /v1/items` | NDJSON, one `{i, number?, ok, error?, message?}` an item | `batch`, `size`, `canonical`, `shape`, `version`, `files`, `refused` |
| `POST /v1/conversation` | A conversation's items after the number, each after the host's `{ number, time }` | |
| `POST /v1/knocks` | NDJSON, one `{i, ok, error?, message?}` a knock | `batch`, `size`, `canonical`, `shape`, `version`, `elsewhere`, `closed`, `count`, `refused` |
| `POST /v1/flags` | NDJSON, one `{i, ok, error?, message?}` a flag | `shape`, `closed`, `unknown` |
| `POST /v1/knocks/list?after=` | A folder's knocks after the cursor, each after the host's `{ time, flag? }`, or, flagged only since, `{ knock, flag }` | `canonical`, `shape`, `version`, `key`, `time`, `elsewhere`, `unlisted`, `signature` |
| `POST /v1/knocks/remove` | `{ok, error?, message?}` | `canonical`, `shape`, `version`, `key`, `time`, `elsewhere`, `unlisted`, `signature` |
| `GET /.well-known/private-token-issuer-directory` | Privacy Pass's directory: the piece key, and `forest-credit`, `{ unit, piece, packs: [{ credits, price }] }`, a price `{ amount, currency }`, or null until Stripe has given it | |
| `POST /credits/redeem` | `{ folder, salt, ticket }`, a gift, or `{ card }`, a pack once paid: `{ added }` | `bad_request`, `not_signed`, `used`, `not_paid`, `expired`, `unknown`, `not_for_sale`, `payment_unavailable` |
| `POST /credits/card` | `{ folder, credits, returnUrl }`: `{ payment, url }`, Stripe's page for that pack | `bad_request`, `bad_return_url`, `not_for_sale`, `payment_unavailable` |
| `POST /credits/buy` | `{ folder, key, request, signature }`, the request and the signature in base64url: the blind signatures, as `application/private-token-generic-batch-response` | `bad_request`, `not_a_buy`, `too_many`, `not_signed`, `not_paid` |
| `POST /credits/spend` | `{ folder, pieces }` or `{ conversation, pieces }`: `{ added }` | `bad_request`, `too_many`, `piece`, `spent` |
| `POST /credits/balance` | `{ folder, key, time, signature }` or `{ conversation }`: `{ balance }` | `bad_request`, `not_signed` |
| `GET /push` | `{ key }`: the push key's public key, an uncompressed P-256 point in base64url, which an app subscribes with | |
| `POST /push` | `{ folder, key, time, subscription, signature }`, the subscription `{ endpoint }`, or the same with no `subscription`: `{ ok: true }` | `bad_request`, `not_signed`, `push_service`, `too_many` |

- A page's `forest-cursor` is the last number on it, or the one asked with on an empty page.
- 413 for a body larger than the route takes; 400 for a write whose length-prefixed blocks do not
  add up, flags that are not a JSON list, an `after` that is not a whole number, a read with a field
  it does not know or no folder or address, or a list or remove it refuses (with its code); 404 and
  405 for a path or a method that is not here.
- A refusal the standard has no code for is `invalid`.
- Past a cap ([Its choices](#its-choices)), a request is answered 503 with `Retry-After` in whole
  seconds, before its body is read: nothing is taken, paid or stored, and the standard's client, like
  `client/client.ts`, sends it once more after that wait. A read is never counted.
- Amounts are in millionths of a credit. A money code's status: 400 for `bad_request`, `not_a_buy`,
  `too_many`, `piece` and `bad_return_url`; 402 `not_paid`; 403 `not_signed`; 404 `unknown`, a card
  payment this host did not make; 409 `spent` and `used`; 410 `expired`, a page that expired unpaid;
  502 `payment_unavailable`, Stripe failing; 503 `not_for_sale`, a host with no packs, with no
  `Retry-After`, so no client waits on it. A push code's:
  400 for `bad_request`, `push_service`, an endpoint at no push service it pings, and `too_many`; 403
  `not_signed`.
- Every answer carries `access-control-allow-origin: *` and exposes `forest-cursor` and
  `retry-after`, so an app in a browser reads them; a preflight allows `content-type` and
  `forest-payment`.

## How we run it

Nothing runs this copy: this section is what the foundation sets when it takes the host's place.

### Its choices

All in `src/choices.ts`.

| Choice | In `choices.ts` | Here |
|---|---|---|
| The largest entry | `maxEntry` | 1,000,000 bytes |
| The largest item | `maxItem` | 1,000,000 bytes |
| The largest knock | `maxKnock` | 16,000 bytes |
| The largest file | `maxFile` | 50,000,000 bytes |
| File types | `types` | `image/png`, `image/jpeg`, `video/mp4`, `application/octet-stream` (every locked file's) |
| Entries, items or knocks a request | `maxBatch` | 100 |
| A request of entries, items or knocks | `maxRequest` | 4,194,304 bytes |
| A request of flags | `maxFlags` | 65,536 bytes |
| A read, a list or a remove | `maxAsk` | 16,384 bytes |
| Entries, items or knocks a page, at most | `pageCount` | 1,000, but always one while there is one |
| Bytes a page, at most | `pageBytes` | 4,194,304, but always one while there is one |
| A link to a file in a bucket | `linkSeconds` | 300 seconds |
| 1,000 bytes of an entry or an item | `dataPerKB` | 0.0036 credits |
| 1,000 bytes of a file | `filePerKB` | 0.00037 credits |
| A piece | `piece` | 0.05 credits |
| Pieces a buy | `maxBuy` | 100, 5 credits |
| Pieces a spend | `maxSpend` | 100 |
| Knocks a request, each with its piece | `maxPaidKnocks` | 8 |
| Push subscriptions a folder | `maxPushes` | 5, one a key |
| Between two pings of one folder, at least | `pushSeconds` | 10 seconds |
| Requests in flight that check a key's signature: entries, lists and removes of knocks, buys, balance reads, push registrations | `maxChecking` | 8 |
| Bytes of writes' bodies held in memory at once: uploads, and requests of entries, items, knocks or flags, each at the size it is read to | `maxHeld` | 1,000,000,000, but one write alone always |
| What a busy answer asks a client to wait, its `Retry-After` | `busySeconds` | 1 second |
| How long it keeps a conversation, its files and a folder's knocks | | As long as it runs |
| How long it keeps a push subscription | | Until its push service says it is gone, its key ends, or its folder leaves this host |
| What it logs | | Only what failed: a request (500), by its path; Stripe (502), with its status and codes; or deleting a file's bytes. Each with the error's message, every folder id, address, knock id, key id and hash taken out. And, when it starts, one line saying where it listens |

The caps are sized for one Railway service of 8 vCPU and 8 GB. Node checks signatures on one core,
one after another: a full request of entries takes about 0.8 seconds, so a read waits at most about
6 seconds behind eight. 1,000,000,000 bytes are twenty of the largest file, about twice that at most
while each is joined, with room left for Node and the pages it serves.

### Prices

A credit is a US cent. What a write costs, at the sizes the standard's library makes them:

| A write | About | Credits |
|---|---|---|
| A profile entry with one access key, the first time | 61 kB | 0.22 |
| A listing | 5 kB | 0.018 |
| A conversation's start | 5.2 kB | 0.019 |
| A short message | 420 bytes | 0.0015 |
| A knock | | 0.05, a piece |
| A 200 kB photo | | 0.074 |

So one piece in a conversation's balance pays its start and about 20 short messages. A knock, about
2 kB, pays about seven times what its bytes would cost as data: a piece is the least it can carry.

- **Gifts:** `SPONSORS` holds the verifier's sponsor key, whose tickets give 10 credits with a
  person's first face signature and 100 with each new ID or strong one, by verifier-next's settings.
- **Packs:** none until `STRIPE_SECRET_KEY` and `STRIPE_PACKS` are set; the directory shows each
  pack's price as Stripe gives it, asked at the start and each minute until it answers.
- **A chargeback** takes the payment back from us; the credits it added stay where they went, and we
  chase nothing.

### Settings

| Variable | Default | What |
|---|---|---|
| `PUBLIC_ORIGIN` | required | Its own origin, what profile entries name it by: `https://<host>` |
| `DATA_DIR` | `./data` | The database, and the files when they are on disk, in `files/` |
| `PORT` | `8080` | |
| `FILES` | `disk` | Or `s3`: the files in any S3-compatible bucket |
| `FILES_ENDPOINT`, `FILES_BUCKET` | required with `s3` | The service's origin, and the bucket |
| `FILES_ACCESS_KEY_ID`, `FILES_SECRET_ACCESS_KEY` | required with `s3` | The bucket's key. A secret |
| `FILES_REGION` | `us-east-1` | |
| `FILES_STYLE` | `path` | Or `virtual`: `bucket.endpoint/key` |
| `SPONSORS` | none | The sponsors whose tickets it takes: Ed25519 public keys in base58, by commas |
| `STRIPE_SECRET_KEY` | none: no packs | A Stripe secret key, or a restricted one with Prices: Read and Checkout Sessions: Write. A secret |
| `STRIPE_PACKS` | required with Stripe | The packs it sells, each its credits and its Stripe Price: `500:price_…`, by commas |
| `APP_ORIGINS` | required with Stripe | The apps' origins Stripe's page may send a person back to, `https://<host>`, by commas |
| `PUSH_HOSTS` | `fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,.notify.windows.com` | The push services' hosts it pings, by commas; a leading dot is any name under it |

A page in a browser reads a file through a bucket's link only if the bucket's own CORS setting
allows it.

### The image and the commands

One replica, never more, since everything it keeps is in one SQLite file written by one process;
and a volume for `DATA_DIR`, or a deploy loses every folder. `deploy/Dockerfile`, built from the
repo root: Node 24.23.0 (which `@cloudflare/blindrsa-ts`, under `privacypass-ts`, asks for) and git,
`standard.sh` with `STANDARD_NEXT`, `npm ci --omit=dev`, then `node src/main.ts`.

```
./standard.sh                     # from the repo root: the standard at STANDARD and at STANDARD_NEXT
cd host-next && npm ci            # the standard's packages, linked by name from ../standard-next/
npm run check && npm test
PUBLIC_ORIGIN=http://127.0.0.1:8080 npm start
taskset -c 0 npm run bench        # on one core
SEED=… SPONSOR_KEY=… npm run check-host -- https://<host>
```

`npm run check-host` runs the standard's host check against any running copy, paid as an app pays
(`scripts/check-host.ts`). `SEED`, 64 hex characters, is the check's seed: its two folders and a bank
folder, `check/bank`, derive from it, and the bank folder buys the pieces that pay the run.
`SPONSOR_KEY`, a sponsor's Ed25519 secret in 64 hex characters whose public key that copy's
`SPONSORS` lists, tops the bank folder up with a gift first; without it, the bank folder must hold
enough. The repo's "Check a host" workflow runs it from its button in the Actions tab, given the
copy's origin; `SEED` and `SPONSOR_KEY` are repository secrets.

It uses `@foundationforest/hosts` and `@foundationforest/keys` through `file:` links into
`standard-next/`, and only what they export. Moving `STANDARD_NEXT` can change their dependencies;
then `npm install` here writes the lockfile again. Run with `npm start`, it keeps everything in
`data/`, which `.gitignore` covers.

`npm run bench`, on one core of a 4-core Intel Xeon at 2.30 GHz, Node 24.23, over loopback,
charging, with everything signed before the clock starts:

| What | A second |
|---|---|
| Entries checked and stored, 100 a request | about 120 |
| Entries served, the feed in pages of 1,000 | about 17,000 |
| Items taken, 100 a request | about 11,000 |

`test/` covers, on loopback against a real SQLite file and real HTTP: the standard's host check
through `scripts/check-host.ts`, twice with one seed, files on disk and in a stand-in S3; what it
keeps across a restart and what it drops; its folders against the standard's test host; a copy taken
mid-write; each file step; the hooks; the money, with a stand-in Stripe and Cloudflare's Privacy
Pass code; push pings, with a stand-in push service; the caps under load, each holding while reads
are answered, and the standard's client and this one sending again; and this README's choices and
codes.

## Promises

- **The standard's host check passes against it, charging, every check ok.** `test/` runs it twice
  with one seed, with files on disk and in a bucket, the check's folders funded and its items and
  knocks paid; anyone runs the standard's `checkHost` the same way against any copy, with a seed
  whose folders hold credits there and a payment.
- **It keeps only what counts, and deletes the rest from its database and its disk or bucket:** what
  an entry replaces, what a delete at `profile`, a later `start` or an earlier `end` leaves out, and
  every file nothing here names any more. What it drops is overwritten in the database file, and a
  test reads the raw file for it.
- **No sign-up, no login, and no network address logged or kept; and nothing it keeps ties a knock
  to the folder whose credits bought its piece, or a gift to the folder it credited.** It logs only
  what failed (a request, Stripe, or deleting a file's bytes), with every id taken out, and one line
  saying where it listens when it starts. A spent piece is kept by its nonce alone, and a gift by its
  reference alone.
- **A person can always update and leave, for free, and taking their own things down is free too:**
  a profile entry for a folder held here, no larger than the one held, a delete at `profile` among
  them, is never refused by this host's choice and never charged; a delete over a live entry costs
  nothing.
- **It opens nothing locked, and a piece says nothing about who paid for it.** It holds no key that
  opens anything, and reads only a profile entry's body and, of everything else, what is outside: an
  entry's fields, an item's address and files, a knock's folder, id and count. It signs a piece
  blind, under the one key its directory publishes, and first sees its nonce when it is spent.

## Limits

- **What the host can tell:** which folder buys pieces, and where pieces are spent. Amounts and
  timing can tie a buy to its spends, so our app keeps a small stock, bought at random times, never
  right before a spend.
- **A gift's redeem shows the host its reference beside the folder, and the verifier keeps a hash of
  that reference beside the check it was given for (the person's number there for a face gift, the
  session for an ID check's) for that check's hour:** whoever runs both and watches redeems could tie
  the folder to that check. A gift's size shows its check too: 10 credits a face signature, 100 an
  ID or strong one.
- **A card payment names its folder at Stripe:** the page's mark holds the folder id, beside what
  Stripe keeps of the payer.
- **Pieces spend only here, and whoever holds one can spend it:** pieces on a lost device are lost,
  and twenty are a cent.
- **One piece key, as far as an app can tell:** a host could give one person a key of their own, and
  blinding hides only among those given the same key; an app can compare the directory's key with
  others'.
- **The piece key is RSA-2048,** not post-quantum like the standard's keys: a large quantum computer
  could make pieces, though never tie a spend to its buy.
- **Batched buys follow a draft:** `draft-ietf-privacypass-batched-tokens` is not an RFC; its
  encoding is `privacypass-ts` 0.9.0's.
- **No refunds:** credits leave a balance only to pay a write or a buy.
- **Anyone who knows a conversation's address can spend its balance** on items there, including
  someone the others left out when they continued in a new conversation.
- **A refused upload shows** that none of the folders and conversations naming it could pay its price
  then.
- **Copies of the database taken at two times show which balances changed between them.**
- **A database restored from an older copy forgets every credit move since:** balances go back, and
  pieces, buys, gifts and card payments used since can be used again.
- **A push service sees when this host pings a subscription, and that it is this host:** its key,
  and its origin in each token.
- **One subscription registered for several folders tells this host they belong together,** so an
  app decides which folders to register.
- **One subscription a key:** devices that share an access key are pinged on the last one
  registered, so an app gives each device its own.
- **A subscription takes pings from one host:** Web Push ties it to one push key, and a browser gives
  a service worker one subscription, so an app pinged by several hosts needs a service worker for
  each.
- **Anyone who knows a knock id can raise its flag,** so they can have its folder pinged once every
  10 seconds, at no cost.
- **Reads, flags, lists and removes are free:** anyone can keep it busy, and, sending slowly, hold
  the caps full, so that writes and requests that check a signature are answered busy until those
  slow requests end, five minutes at most (Node's request timeout).
- **One process:** a request that checks signatures holds every other request while it checks them,
  about 8 ms an entry on one core; with at most 8 in flight, a read waits about 6 seconds at most.
- **A profile entry over 1,000,000 bytes is refused:** about 110 live keys past the first, or 240
  ended ones. A folder that reaches it starts again: a delete at `profile`, then a first profile
  entry.
- **An upload is held in memory whole** while it is checked and written, as is each write's request:
  1,000,000,000 bytes at once at most, though one write alone is always taken.
- **A database restored from an older copy, with files in a bucket, can name bytes the bucket no
  longer holds:** a read of them answers 404, and an upload of them `already here`.
- **The platform in front of it may log** each request's network address and path; this host does
  not.

## FAQ

**I moved my folder to other hosts. Does this one still keep it?**
Yes, until a delete at `profile` reaches it: an entry counts by who signed it, whatever hosts its
folder's profile entry names, and this host keeps what counts. To leave here while the folder lives
on elsewhere, send the delete to this host alone.

**Why one database file, when `host/` keeps one a folder?**
Taking an entry and dropping what it replaces, across the folder, its files and its knocks, is one
transaction, and a hook that charges does it in the same commit. A copy of one file taken at any
moment opens whole; copies of many files taken one after another need not agree.

**Why balances, and not a piece for every write?**
A write costs a fraction of a cent, often less than a thousandth of one; a piece is a twentieth. A
balance takes each write's exact price in the transaction that stores it, and pieces move credits
into a balance without naming whose they were.

**Why is a file paid at its upload, not with the entry that names it?**
An entry names bytes that may never come. Paid at its upload, a file costs only once it is kept,
and once, however many folders and conversations name it.

**Why does a knock pay with a piece, not from a balance?**
A knock is left for another person's folder by a member of a conversation. Paid from the member's
folder, it would show the host which folder knocked which; a piece names nobody.

**Why Privacy Pass type 2?**
A piece is then a published format (RFC 9578), blind RSA (RFC 9474), checked with the host's public
key alone, with a client Cloudflare maintains, `privacypass-ts`: an app checks each piece it holds
against the key the directory publishes.

**Why are credits never refunded?**
A refund pays someone back, so the host would need to know whom; a balance names a folder, never a
person.

**Why no Stripe webhook?**
The app keeps each card payment's id from before its page opens, and redeems it when it comes back
or at its next start, so the host asks Stripe then: there is no route for Stripe to call, and no
secret to check its calls with.

**Why no limit for each sender?**
It would need each request's network address, which this host never keeps.

**Why 1,000,000 bytes, not 1 MiB?**
The standard's reader skips anything over 1 MiB (1,048,576 bytes) unless told otherwise, and an
item on a page carries the host's own block before it: at 1,000,000 bytes, everything this host
serves fits every reader that keeps the default.
