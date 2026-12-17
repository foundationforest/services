# host

## In short

- **What:** The host the Forest Foundation runs, at host.forest.foundation. It keeps people's folders and files and serves them to anyone, and it carries their conversations without being able to read them.
- **Ours to choose:** its price (a tiny amount per write, paid in credits; reading is free), its size limits, which folders it takes, and what it keeps. All of it is under [How we run it](#how-we-run-it).
- **Why it stays good:** It earns a little on most writes, so it wants your folder. You do not have to trust it: every entry carries your own signature. If it fails you, your profile can name another host, as well or instead.
- **Holds:** No sign-up, no login, and no network address kept. It opens nothing locked, and the credits you move to another folder or a conversation go as pieces it signs without seeing, so a piece does not say who paid for it. You can always leave: the update that says so is free here, unless it grows well past what you already paid for. It passes the standard's host check. ([Promises](#promises))
- **Stops:** Amounts and timing can still hint at who paid for what. We can remove something by hand when the law calls for it, or when a person asks to erase a conversation they are in. Nothing limits how often anyone calls it. Credits stay here if you leave. ([Limits](#limits))
- **On the test network:** some of this runs differently until the real launch. [The list](https://github.com/foundationforest/.github/blob/main/profile/README.md#on-the-test-network) says what, and what replaces it.
- **Try it:** `GET https://host.forest.foundation/` says what it is. To run your own, see [Run a copy](../README.md#run-a-copy), in the repo's README.
- **The rules it follows:** [standards/hosts](https://github.com/foundationforest/standards/tree/main/hosts), with [conversations](https://github.com/foundationforest/standards/tree/main/hosts/conversations) inside it.

## What it is

A host: it keeps people's folders, the files their entries name, and the conversations and knocks
left at it, and serves them to anyone who asks. The Forest Foundation runs this one
([How we run it](#how-we-run-it)). Anyone can run a host; the main way is this code, or their
own that passes the standard's
[host check](https://github.com/foundationforest/standards/blob/main/hosts/conversations/README.md#the-host-check),
the 16 checks this host runs. It keeps what [the database](#the-database) lists, for as long as it
runs, and nothing else: no key of yours, no account. A write is paid in credits by its size, a knock
by one piece whatever its size, and a flag, a delete over a live entry and every read are free
([Money](#money)); how to leave, and what stays, is under
[Holding and leaving](#holding-and-leaving).

## How it works

| Word | What it is |
|---|---|
| folder | A profile's entries on a host, at its folder id: its main key's public key, in base58 |
| profile entry | The entry at `profile`, signed by the main key: the folder's hosts, its access keys with their rights, its knock key and its `start` ([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md)) |
| access key | A key the profile entry lists with its rights: `write` signs the folder's other entries, `read-conversations` lists and removes its knocks |
| file | Bytes an entry or an item names by their SHA-256, type and size |
| conversation | Items at an address, a start then messages, each locked: the host reads only the address and the files named ([conversations](https://github.com/foundationforest/standards/blob/main/hosts/conversations/README.md)) |
| knock | What a member of a conversation leaves for a folder, under a knock id, locked to its knock key, so the folder's app finds the conversation. A folder's knocks are a list, in the order taken; removed, a knock's id is closed |
| flag | Raised on a knock by anyone who knows its id: the knock moves to the end of the list |

**The checks are the standard's, and this host's own choices come on top**
([Its choices](#its-choices)). Each request is checked by the standard's own libraries, in the
order its host API gives: an entry by `checkEntryIn` (`@foundationforest/hosts`); a knock, a flag
and a list or remove request by `checkKnockIn`, `checkFlag` and `checkKnocksRequest`
(`@foundationforest/conversations`). This host adds what it keeps (`src/store.ts`, `src/files.ts`)
and what it chooses (`src/choices.ts`): its sizes before those checks, and after them its hooks,
which charge ([Money](#money)) inside the write's transaction, so a write and its charge commit
together or not at all.

**Files** are taken as the standard's Taking a file in says
([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md#hosts)), so a body
is never read past a size something names. Their bytes are written (synced, then renamed) before the
database names them, and leave it before they are deleted; bytes several name are kept once.

### Holding and leaving

This host holds a folder while the profile entry it keeps for it names this host. To leave, send a
profile entry that no longer names it, or a delete at `profile`. Taking an entry drops, in the same
transaction, what no longer counts by the standard's
[Which entry counts](https://github.com/foundationforest/standards/blob/main/hosts/README.md#which-entry-counts);
on leaving, that is every other entry of the folder, its knocks and its push subscriptions. Then
every file nothing here names any more leaves the database at once, and the disk or the bucket right
after. What stays:

- the folder's profile entry, so a reader sees it left;
- its closed knock ids, so a conversation it left stays left: every id of a knock it held, and of
  the ids it never held the latest [Its choices](#its-choices) keeps;
- its balance and its mark ([Money](#money));
- the conversations kept here, with their files: they are no folder's, and nothing in the API
  deletes one ([Removals](#removals)).

### Removals

Whoever runs the host can remove what it holds, by hand, with a command run on the server beside
the running host: no route asks for it and nothing new listens, so no one reaches it over the
network. The standard blocks nothing; this is this host's own choice, for content the law asks it to
take down once it knows of it, and for a person who asks for a conversation they are in to be
erased. Each runs in one transaction on `DATA_DIR/host.sqlite`, and the running host serves the
result from its next request on:

```
npm run remove -- entry <id>               # an entry, by its id; a profile entry takes its folder, as a delete at profile does
npm run remove -- file <sha256>            # a file's bytes, by their hash: no longer served, deleted at the next sweep
npm run remove -- conversation <address>   # a conversation's items, and what only they named
npm run remove -- stop <folder id>         # stop a folder writing here
npm run remove -- unstop <folder id>       # let it write again
```

- **Nothing removed comes back:** the same entry is refused, `refused`; the same bytes, `refused`,
  whatever names them; an item at a deleted conversation's address, `refused`. Each is kept for good
  in `removed`, by its id, hash or address alone.
- **A stopped folder** gets `stopped` for every entry it writes, so its owner sees why, but leaving
  stays free and is never refused: a delete at `profile`, or a profile entry that no longer names
  this host, no larger than the one held and `leavingRoom` ([Its choices](#its-choices)). A delete
  over a live entry is taken too, and so is an update of its profile entry no larger than the one
  held, which the standard's MUST NOT keeps from any refusal. Items and knocks name no writer's
  folder outside, so stopping a folder stops neither.
- **What stays:** a deleted conversation's balance, as no balance is refunded; a folder's balance
  and mark when its profile entry is removed.

For a folder it does not hold, it takes only the profile entries [Its choices](#its-choices) allows,
and answers any other entry, knock, list or remove `elsewhere`.

### The database

One SQLite file, `DATA_DIR/host.sqlite`:

| Table | What |
|---|---|
| `entries` | Each folder's entries that count, with the paths each one's path is under, so a folder read with paths looks only at what it gives |
| `names`, `unnamed` | Each file a held entry or item names, with its type and size; those unnamed by the write under way |
| `files`, `pending`, `doomed` | The bytes held, with their type; bytes being written, and bytes nothing names, until deleted |
| `items` | Every conversation's items, each with its number there and when it came |
| `knocks`, `closed`, `counters` | The knocks left for each folder, with when each came and when its flag last rose; the knock ids each folder removed; the last numbers given to each |
| `folder_balances`, `conversation_balances` | Each balance, in millionths of a credit; a folder's with its mark |
| `spent`, `buys`, `used` | Each piece spent, by its nonce; each buy, gift and payment used, by its reference or id. Keyed by these alone, with no sequence and no time, so none shows when or in what order anything came |
| `bill` | How many credits each sponsor's tickets gave |
| `pushes` | For an app that asks to be woken ([Pushes](#pushes)), each subscription's folder, access key id and endpoint, with no time |
| `removed`, `stopped` | What whoever runs it removed by hand ([Removals](#removals)): each entry by its id, file by its hash and conversation by its address, and each folder stopped writing here. Made at any open that lacks them, so a file of layout 5 opens as it is |

- It keeps the order things came in, numbering each kind in one count across every folder and
  conversation: entries and items as they are taken; a knock too, and again at each flag, keeping
  the number it was taken with; and the id of a knock it never held as it is removed, never one it
  held. Entries' and knocks' numbers are the cursors a page gives; the items' one count, and the
  closed ids', are in the file alone.
- It writes with a rollback journal and syncs each commit, so a copy of the volume taken at any
  moment opens as it was before the write it caught.
- What it drops is overwritten in the file (`secure_delete`), and the journal, which holds old bytes
  only while a write runs, is deleted after each.
- A file in any other layout, `host/`'s or an older one of this host's, is refused and left as it
  is: to start empty, move it away with its files and the piece key, whose spent pieces it lists.

The piece key is `DATA_DIR/credits/key.der`, RSA-2048; the push key, `DATA_DIR/push/key.der`, P-256:
each made at the first start, readable by the host's user alone.

### Money

| Word | What it is |
|---|---|
| credit | What a write is priced in, a US cent. A balance is kept in millionths of a credit; [Its API](#its-api) says how each route writes an amount |
| balance | Credits kept for a folder, by its folder id, or for a conversation, by its address. It pays their writes, and a folder's buys; credits leave it no other way |
| mark | The size of the largest profile entry a folder has paid for here, kept with its balance |
| sponsor | Anyone whose key is in `SPONSORS`, who gives people credits; the main way is a verifier, with a person's first face signature and each new ID or strong one ([Prices](#prices)) |
| piece | A twentieth of a credit that names nobody: a Privacy Pass token of type 2 (RFC 9578), an RSA signature this host made blind. It spends here only, once |

**Credits come in by folder.**

| Way | How | What the host keeps |
|---|---|---|
| A gift, from a sponsor's ticket | The app makes a salt, 32 random bytes, and sends the sponsor the gift's reference: SHA-256 of the folder id's 32 bytes and the salt's, in base58. The sponsor signs `forest credit ticket\n<origin>\n<reference>\n<credits>` with Ed25519, and gives the ticket, `<sponsor>.<credits>.<signature>`: its public key in base58, the credits whole, the signature in base64url. The app redeems it with the folder and the salt; the host finds the same reference, checks the ticket, and adds its credits | The reference, as used; the sponsor's bill |
| A pack, bought in a payment on a Stripe Checkout page | The app asks for a pack for a folder, with a page of its own to come back to, on an origin in `APP_ORIGINS`. The host makes a Stripe Checkout page whose metadata names the folder and the credits. The app keeps the payment's id before it opens the page, and redeems it when it comes back or at its next start; once Stripe says it is paid, the host adds the pack. So there is no webhook: no route for Stripe to call, and no secret to check its calls with | The payment's id, as used |

It credits whichever folder id the app names, held here or not, as it cannot tell a Profiles folder
from any other; only a folder it holds reads its balance, buys with it or pays writes from it, and a
folder that joins, the first time or coming back, pays its joining profile entry from it. The Forest
app names its Profiles folder, which is in no market, so nothing it pays ties to a market profile.
Of a Stripe page the host reads its id, its URL, its `status`, whether it is paid and its metadata,
and drops the payer's details as it reads Stripe's answer.

**Pieces move credits without naming whose they were.** A folder this host holds buys them in a
Privacy Pass batched request, blinded so the host never sees what it signs. A key the folder's
profile entry lists with `write` and no end signs
`forest credit buy\n<origin>\n<folder>\n<reference>\n<count>`, the reference being the request's
SHA-256 in base58. The host signs each slot that asks for its key, and takes a piece's price for
each one it signed; short of that, nothing it signed leaves it. A buy sent again gets the same
answer and is paid once. Anyone can spend pieces into any balance, held here or not, all or none, or
pay a knock with one. [Its choices](#its-choices) caps a buy, a spend and a request of paid knocks.

**What each write costs** is its size at its rate ([Its choices](#its-choices)), rounded up to a
millionth, with no minimum: a balance takes a write's exact price, often under a thousandth of a
cent, which no piece could. A write refused because no balance it can be paid from holds its price
says so in words, and gives the price beside them in the refusal's `payment` field, which the
standard leaves to each host: credits as decimal text, as the directory gives them (`"0.0036"`),
never the balance.

| Write | Paid |
|---|---|
| An entry | From its folder's balance |
| A profile entry | From its folder's balance, above its mark ([Its choices](#its-choices)) |
| A delete | Nothing over a live entry; over nothing, or over a delete, as an entry |
| A file | Once, at its upload, so bytes an entry names but never sends cost nothing: from the first that can pay of the folders whose current entries name it, newest first, then of the conversations whose items do. Refused, its bytes are deleted |
| An item | From its conversation's balance |
| A knock | One piece, so the host never sees which folder knocked which: in the request's `forest-payment` header as `piece <piece> …`, one for each knock, in order, each in base64url. A knock refused, or already here, spends nothing |

- **Free:** reads, flags, lists and removes, and what [Promises](#promises) keeps free.
- **Short of the price,** a write is `refused`, and its message gives the price, never the balance.
- **A folder's balance** is read by a key its profile entry here lists with `write` and no end,
  signing `forest balance\n<origin>\n<folder>\n<time>`, dated within ten minutes of the host's clock.
  **A conversation's** is read by its address alone, as anyone who knows the address can write there.

### Pushes

This host's own, not the standard's. A push service is what wakes an app in a browser or on a phone:
Google's, Mozilla's, Apple's or Microsoft's. An app can register a Web Push subscription (RFC 8030)
for a folder, an endpoint at its push service, and is pinged when a knock for that folder is taken
or a flag on one of its knocks rises, so it need not keep asking. A ping is a push with nothing in
it; the app then lists the folder's knocks itself.

- **Registering:** `POST /push`, signed by a key the folder's profile entry here lists with
  `read-conversations` and no end, over
  `forest push\n<origin>\n<folder>\n<time>\n<endpoint>`, dated within ten minutes of the host's
  clock. The same with no `subscription`, and no endpoint signed, removes it.
- **The endpoint** is `https`, with no port, at most 2,048 characters, at a host in `PUSH_HOSTS`, so
  no app points this host at an address of its choosing. Of the subscription's keys it keeps none: a
  ping has no payload to lock to them.
- **Pinging:** once the write's transaction commits, a `POST` with no body to each of the folder's
  endpoints, kept a day if the device is away, at `high` urgency, under one `Topic`, with a token
  signed by the push key that names this host's origin (VAPID, RFC 8292). At most one a folder every
  10 seconds; news within them gives one more at their end. Which folders were pinged lately is kept
  in memory alone.
- **What goes:** a subscription its push service answers gone (404 or 410); any other answer is
  ignored and not logged. With the folder's next profile entry, every subscription of a key it no
  longer lists with `read-conversations` and no end.
- **For apps:** a browser expects each push to show something, and Safari can cancel a subscription
  after silent ones, so an app shows a notification for each ping. `client/client.ts` has `pushKey`
  and `registerPush`.

## Its API

The standard's eleven requests, then `GET /`, the money's routes and the pushes'. The host API's
codes are the standard's; the money's and the pushes' are this host's own (`MONEY_CODES` in
`src/money.ts`, `PUSH_CODES` in `src/pushes.ts`), answered as `{ error, detail? }`.

| Request | Answer | Codes |
|---|---|---|
| `GET /` | One line: what this is, and where its code is | |
| `POST /v1/entries` | NDJSON, one `{i, id?, ok, error?, message?}` an entry | `batch`, `size`, `canonical`, `shape`, `version`, `path`, `time`, `key`, `body`, `profile`, `files`, `unlisted`, `future`, `signature`, `older`, `backward`, `elsewhere`, `refused`, `stopped` |
| `POST /v1/folder` | A folder's entries after the cursor, only the paths asked and every path under them | |
| `GET /v1/entries?after=` | Every entry held after the cursor | |
| `PUT /v1/files/<sha256>` | `{ok, error?, message?}`; 413, unread, for a size declared larger than it takes | `shape`, `unnamed`, `hash`, `refused` |
| `GET /v1/files/<sha256>` | The bytes with their type, or a redirect to them in the bucket; 404 for bytes not held | |
| `POST /v1/items` | NDJSON, one `{i, number?, ok, error?, message?}` an item | `batch`, `size`, `canonical`, `shape`, `version`, `files`, `refused` |
| `POST /v1/conversation` | A conversation's items after the number, each after the host's `{ number, time }` | |
| `POST /v1/knocks` | NDJSON, one `{i, ok, error?, message?}` a knock | `batch`, `size`, `canonical`, `shape`, `version`, `elsewhere`, `closed`, `count`, `refused` |
| `POST /v1/flags` | NDJSON, one `{i, ok, error?, message?}` a flag | `shape`, `closed`, `unknown` |
| `POST /v1/knocks/list` | A folder's knocks after the cursor the signed request names, each after the host's `{ time, flag? }`, or, flagged only since, `{ knock, flag }` | `canonical`, `shape`, `version`, `key`, `time`, `elsewhere`, `unlisted`, `signature` |
| `POST /v1/knocks/remove` | `{ok, error?, message?}` | `canonical`, `shape`, `version`, `key`, `time`, `elsewhere`, `unlisted`, `signature` |
| `GET /.well-known/private-token-issuer-directory` | Privacy Pass's directory: the piece key, and `forest-credit`, `{ unit, piece, rates: { entry, item, file }, packs: [{ credits, price }] }`: `piece` in credits as decimal text (`"0.05"`), each rate in credits per 1,000 bytes as decimal text ([Prices](#prices)), a pack's `credits` whole, its `price` `{ amount, currency }` as Stripe gives it, or null until it has | |
| `POST /credits/redeem` | `{ folder, salt, ticket }`, a gift, or `{ payment }`, a pack once paid: `{ added }`, in millionths of a credit | `bad_request`, `not_signed`, `used`, `not_paid`, `expired`, `unknown`, `not_for_sale`, `payment_unavailable` |
| `POST /credits/payment` | `{ folder, credits, returnUrl }`, `credits` a pack's, whole: `{ payment, url }`, Stripe's page for that pack | `bad_request`, `bad_return_url`, `not_for_sale`, `payment_unavailable` |
| `POST /credits/buy` | `{ folder, key, request, signature }`, the request and the signature in base64url: the blind signatures, as `application/private-token-generic-batch-response` | `bad_request`, `not_a_buy`, `too_many`, `not_signed`, `not_paid` |
| `POST /credits/spend` | `{ folder, pieces }` or `{ conversation, pieces }`, each piece in base64url: `{ added }`, in millionths | `bad_request`, `too_many`, `piece`, `spent` |
| `POST /credits/balance` | `{ folder, key, time, signature }`, the signature in base64url, or `{ conversation }`: `{ balance }`, in millionths | `bad_request`, `not_signed` |
| `GET /push` | `{ key }`: the push key's public key, an uncompressed P-256 point in base64url, which an app subscribes with | |
| `POST /push` | `{ folder, key, time, subscription, signature }`, the subscription `{ endpoint }` and the signature in base64url, or the same with no `subscription`: `{ ok: true }` | `bad_request`, `not_signed`, `push_service`, `too_many` |

- A page's `forest-cursor` is the last number on it, or the one asked with on an empty page.
- 413 for a body larger than the route takes; 400 for a write whose blocks do not add up, flags that
  are not a JSON list, an `after` that is not a whole number, a read with a field it does not know or
  no folder or address, or a list or remove it refuses (with its code); 404 and 405 for a path or a
  method that is not here. A client that hangs up gets no answer, and nothing is logged.
- Past a cap ([Its choices](#its-choices)), a write or a request that checks a signature is answered
  503 with `Retry-After`, before its body is read: nothing is taken, paid or stored, and the
  standard's client sends it once more after that wait.
- A money code's status: 400 for `bad_request`, `not_a_buy`, `too_many`, `piece` and
  `bad_return_url`; 402 `not_paid`; 403 `not_signed`, which a folder this host does not hold also
  gets; 404 `unknown`, a payment this host did not make; 409 `spent` and `used`; 410 `expired`, a
  page that expired unpaid; 502 `payment_unavailable`, Stripe failing; 503 `not_for_sale`, a host
  with no packs, with no `Retry-After`. A push code's: 400 for `bad_request`, `push_service`, an
  endpoint at no push service it pings, and `too_many`; 403 `not_signed`.
- Every answer carries `access-control-allow-origin: *` and exposes `forest-cursor` and
  `retry-after`; a preflight allows `content-type` and `forest-payment`.

## How we run it

It runs at `https://host.forest.foundation`, built from `main` each time it changes, on database
layout 5, with `DATA_DIR` at `/data/v5`. This section is what it is set to.

### Its choices

All in `src/choices.ts`.

| Choice | In `choices.ts` | Here |
|---|---|---|
| The largest entry | `maxEntry` | 1,000,000 bytes: a profile entry with about 270 live keys past the first, or 4,200 ended ones |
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
| Knocks a request, each with its piece | `maxPaidKnocks` | 8, so the header stays under 4 KB; more are `batch` |
| Bytes a profile entry that leaves may add, free, above its folder's mark | `leavingRoom` | 2,160: a full list of hosts, the standard's eight, each at most 270 bytes in the entry's text (`https://`, a 253-character name, `:65535`, its quotes and a comma). Up to the one held and these, leaving is never refused, even past `maxEntry`, and never charged |
| Closed ids of knocks it never held, kept a folder | `maxClosed` | 1,000, the latest: a knock under an older one is taken again. Every id of a knock it held stays closed |
| Push subscriptions a folder | `maxPushes` | 5, one a key |
| Between two pings of one folder, at least | `pushSeconds` | 10 seconds |
| Requests in flight that check a signature: entries, lists and removes of knocks, buys, balance reads, push registrations | `maxChecking` | 8 |
| Bytes of writes' bodies held in memory at once: uploads, and requests of entries, items, knocks or flags, each at the size it is read to | `maxHeld` | 1,000,000,000, but one write alone always |
| What a busy answer asks a client to wait, its `Retry-After` | `busySeconds` | 1 second |
| Profile entries kept read in memory, counted as they came | `profilesKept` | 100,000,000 bytes, the least lately read going first: about 450 MB of memory, as one read takes 4 to 5 times its bytes. A knock, or a list or remove request of knocks, reads its folder's: the largest in about 30 ms, then about 0.05 ms while it is the one held. A flag never reads it |
| What it logs of a failure | | A line each: the status a failed request answered, 500, or 502 when Stripe failed, and its route, a file's without its hash; or `500 sweep`, a file's bytes that would not delete. Then the error's kind, and the status and codes Stripe or the bucket answered: never a message ([Promises](#promises)) |

The caps are sized for one Railway service of 8 vCPU and 8 GB. Node checks signatures on one core,
one request at a time: a full request of entries takes about 0.3 seconds, and of profile entries,
each signed by its main key, about 1 second. 1,000,000,000 bytes are twenty of the largest file,
about twice that while each is joined, with room left for Node.

Beside the numbers, what this host chooses for itself:

- **A folder's first profile entry is taken only when it names this host,** and of a folder it does
  not hold, only a delete at `profile` or a profile entry that names this host: any other would be
  kept and served for nothing (`refused`).
- **A profile entry pays only for its bytes above its folder's mark,** so coming back or starting
  again costs nothing more; one that leaves has `leavingRoom` more, and the mark rises only by bytes
  paid.
- **A balance is never refunded:** it names a folder, never a person, so there is no one to pay
  back.

### Prices

At the sizes the standard measures
([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md#what-it-costs),
[conversations](https://github.com/foundationforest/standards/blob/main/hosts/conversations/README.md#what-it-costs)):

| A write | Size | Credits |
|---|---|---|
| The first profile entry an app writes: one access key with every right, and its knock key | about 22,500 bytes | 0.081 |
| A listing with a short body | 264 bytes | 0.00095 |
| A conversation's start, two members | 496 bytes | 0.0018 |
| A short message | 389 bytes | 0.0014 |
| A knock | 1,465 bytes | 0.05, a piece |
| A 200 kB photo | | 0.074 |

So one piece in a conversation's balance pays its start and about 34 short messages. A knock pays
about nine times what its bytes would cost as data: a piece is the least it can carry.

The directory gives the rates, so an app works out what a write costs before it writes it: an
entry's or an item's bytes at `rates.entry` or `rates.item`, a file's at `rates.file`, each per
1,000 bytes and rounded up to a millionth of a credit, and a knock is one piece. That is the exact
price of a folder's first profile entry, a new entry, an item, a file and a knock. For a later
profile entry, or one that leaves, it is an upper limit: those pay only for their bytes above the
largest profile entry their folder has paid for here, and one that leaves only for its bytes above
that and the room a full list of hosts takes (`leavingRoom`). A delete over a live entry is free.

- **Gifts** come from the verifier at `https://verifier.forest.foundation`: 10 credits with the first
  face signature, 100 with each new ID or strong one ([its gifts](../verifier/README.md#the-gifts)).
  `SPONSORS` lists its sponsor key, `HZkohgiHhxsZ4r1AxZMha5H2qctstya7vFjRjApeEPCV`.
- **Packs:** two: 500 credits for $5 and 2,500 for $20. `STRIPE_PACKS` lists them
  ([Settings](#settings)), and `STRIPE_SECRET_KEY` is read from the verifier's own setting, so both
  sell through one Stripe account. The directory shows each one's price as Stripe gives it, asked at
  the start and each minute until it answers.
- **A chargeback** takes the payment back from us; the credits it added stay where they went, and we
  chase nothing.

### Settings

| Variable | Default | What |
|---|---|---|
| `PUBLIC_ORIGIN` | required | Its own origin, what profile entries name it by: `https://<host>` |
| `DATA_DIR` | `./data` | The database, the keys, and the files when they are on disk, in `files/` |
| `PORT` | `8080` | |
| `FILES` | `disk` | Or `s3`: the files in any S3-compatible bucket |
| `FILES_ENDPOINT`, `FILES_BUCKET` | required with `s3` | The service's origin, and the bucket |
| `FILES_ACCESS_KEY_ID`, `FILES_SECRET_ACCESS_KEY` | required with `s3` | The bucket's key. A secret |
| `FILES_REGION` | `us-east-1` | |
| `FILES_STYLE` | `path` | Or `virtual`: `bucket.endpoint/key` |
| `SPONSORS` | none | The sponsors whose tickets it takes: Ed25519 public keys in base58, by commas |
| `STRIPE_SECRET_KEY` | none: no packs, and the two below unused | A Stripe secret key, or a restricted one with Prices: Read and Checkout Sessions: Write. A secret |
| `STRIPE_PACKS` | required with `STRIPE_SECRET_KEY`, or it does not start | The packs it sells, each its credits and its Stripe Price: `500:price_…`, by commas |
| `APP_ORIGINS` | required with `STRIPE_SECRET_KEY`, or it does not start | The apps' origins Stripe's page may send a person back to, `https://<host>`, by commas |
| `PUSH_HOSTS` | `fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,.notify.windows.com` | The push services' hosts it pings, by commas; a leading dot is any name under it |

A page in a browser reads a file through a bucket's link only if the bucket's own CORS setting
allows it.

### The image and the commands

One replica, never more, since everything it keeps is in one SQLite file written by one process,
and a volume for `DATA_DIR`, or a deploy loses every folder. `deploy/Dockerfile`, built from the
repo root: Node 24.23.0 (which `@cloudflare/blindrsa-ts`, under `privacypass-ts`, asks for) and git,
`standard.sh`, `npm ci --omit=dev`, then `node src/main.ts`.

```
./standard.sh                     # from the repo root: the standard at STANDARD
cd host && npm ci                 # the standard's packages, linked by name from ../standard/
npm run check && npm test
PUBLIC_ORIGIN=http://127.0.0.1:8080 npm start
taskset -c 0 npm run bench        # on one core
SEED=… SPONSOR_KEY=… npm run check-host -- https://<host>
```

`npm run check-host` runs the standard's host check against any running copy, paid from a bank
folder, `check/bank`, that `SEED` (64 hex characters) derives with the check's folders;
`SPONSOR_KEY`, the 64-hex Ed25519 secret of a sponsor the copy lists, tops it up first. The repo's
"Check a host" workflow runs it, with both as repository secrets.

`npm run bench`, on one core of a 4-core Intel Xeon at 2.80 GHz, Node 24.22, over loopback,
charging, with everything signed before the clock starts:

| What | A second |
|---|---|
| Entries checked and stored, 100 a request | about 350 |
| Entries served, the feed in pages of 1,000 | about 100,000 |
| Items taken, 100 a request | about 8,000 |

`test/` runs all of this on loopback, with stand-ins for Stripe, S3 and a push service, the store
beside the standard's test host, and this README's tables against the code.

## Promises

- **The standard's host check passes against it, charging, every check ok.** `test/` runs it twice
  with one seed, with files on disk and in a bucket, the check's folders funded and its items and
  knocks paid; anyone runs the standard's `checkHost` the same way against any copy, with a seed
  whose folders hold credits there and a payment.
- **Of a folder it keeps only what counts, and deletes the rest from its database and its disk or
  bucket:** what an entry replaces, what a delete at `profile`, a later `start` or an earlier `end`
  leaves out, and every file nothing here names any more. What it drops is overwritten in the
  database file, and a test reads the raw file for it.
- **No sign-up, no login, and no network address logged or kept; and nothing it keeps ties a knock
  to the folder whose credits bought its piece, or a gift to the folder it credited.** It logs only
  what failed (a request, Stripe, or deleting a file's bytes), with every id taken out, and one line
  saying where it listens when it starts. A spent piece is kept by its nonce alone, and a gift by its
  reference alone.
- **A person can always leave for free, and an update that does not grow and taking an entry down
  are free too:**
  a profile entry for a folder held here, no larger than the one held, a delete at `profile` among
  them, is never refused by this host's choice and never charged; a delete over a live entry costs
  nothing.
- **It opens nothing locked, and a piece says nothing about who paid for it.** It holds no key that
  opens anything, and reads only a profile entry's body and, of everything else, what is outside: an
  entry's fields, an item's address and files, a knock's folder, id and count. It signs a piece
  blind, under the one key its directory publishes, and first sees its nonce when it is spent.

## Limits

- **A removal reaches only this host:** a reader or an index that copied an entry or a file keeps
  its copy, and a folder whose profile entry names other hosts keeps what it wrote there.
- **A removed profile entry keeps only its own id from coming back:** it takes the folder's other
  entries, knocks and push subscriptions too, but if the folder joins again, those entries can come
  back.
- **Nothing limits how often anyone may call it:** a flood can make it busy for everyone, as its caps
  answer 503 past them, and make Stripe answer for nothing (`POST /credits/payment`, and
  `POST /credits/redeem` with a payment). A shield for that sits in front of the service, not in it.
- **A stranger can empty the profile entries kept in memory** (`profilesKept`) for free, by asking
  about many folders: that only makes the host as slow as it is with none kept.
- **What the host can tell:** which folder buys pieces, and where pieces are spent. Amounts and
  timing can tie a buy to its spends, so our app keeps a small stock, bought at random times, never
  right before a spend.
- **A gift's redeem shows the host its reference beside the folder, and the verifier keeps a hash of
  that reference beside the check it was given for (the person's number at the verifier for a face
  gift; for an ID check's, its session, one check at the verifier's provider) for that check's
  hour** ([what it keeps](../verifier/README.md#what-it-keeps)): whoever runs both and watches
  redeems could tie the folder to that check. A gift's size shows which check too
  ([Prices](#prices)).
- **A payment names its folder at Stripe:** the page's metadata holds the folder id and the credits,
  and Stripe keeps the app's page it sends the person back to, beside what it keeps of the payer.
- **A deleted file's bytes are unlinked, not overwritten:** a disk holds them until it reuses their
  space, and a bucket with versioning on keeps them.
- **A new database layout refuses an older file:** nothing converts one, so the host does not start,
  and leaves the file as it is ([The database](#the-database)). Starting empty by hand loses its
  balances and unspent pieces: a host that holds real credits needs a conversion first.
- **Pieces spend only here, and whoever holds one can spend it:** pieces on a lost device are lost.
- **One piece key, as far as an app can tell:** a host could give one person a key of their own,
  and blinding hides only among those given the same key.
- **The piece key is RSA-2048,** not post-quantum like the standard's keys: a large quantum computer
  could make pieces, though never tie a spend to its buy.
- **Batched buys follow a draft:** `draft-ietf-privacypass-batched-tokens` is not an RFC; its
  encoding is `privacypass-ts` 0.9.0's.
- **Anyone who knows a conversation's address can spend its balance** on items there, including
  someone the others left out when they continued in a new conversation.
- **A refused upload shows** that none of the folders and conversations naming it could pay its price
  then.
- **Copies of the database taken at two times show which balances changed between them.**
- **A database restored from an older copy forgets every credit move since,** so pieces, buys, gifts
  and payments used since can be used again; with files in a bucket, it can name bytes the bucket no
  longer holds, read as 404 and uploaded as `already here`.
- **A push service sees when this host pings a subscription, and that it is this host:** its key,
  and its origin in each token.
- **One subscription registered for several folders tells this host they belong together,** so an
  app decides which folders to register.
- **Devices that share an access key are pinged on the last one registered,** so an app gives each
  device its own.
- **A subscription takes pings from one host,** whose push key it is tied to, so an app pinged by
  several hosts needs a service worker for each.
- **Anyone who knows a knock id can raise its flag,** and have its folder pinged once every 10
  seconds, at no cost.
- **Anyone can hold the caps full by sending slowly:** a write or a request that checks a signature
  keeps its place until it ends, five minutes at most (Node's request timeout), paying nothing, and
  meanwhile others are answered busy. Reads are never held.
- **One process:** a request that checks signatures holds every other while it checks them, so a
  read can wait about 8 seconds behind eight full requests of profile entries.
- **A folder whose profile entry reaches 1,000,000 bytes** starts again: a delete at `profile`, then
  a first profile entry.
- **An upload is held in memory whole** while it is checked and written, as is each write's request.
- **Nothing hides a network address from this host,** which sees each one though it keeps none, nor
  from the platform in front of it, which may log it with the path; a relay (Oblivious HTTP, RFC
  9458) would.

## FAQ

**Why leave with a profile entry, not a delete at `profile`?**
Anyone can copy a delete to every host the folder is at, and it deletes the folder there too. A
profile entry that names your other hosts tells this one to let go, and them to keep it.

**Why one database file, when `host/` keeps one a folder?**
Taking an entry and dropping what it replaces, across the folder, its files and its knocks, is one
transaction, with its charge. A copy of one file taken at any moment opens whole; copies of many
files taken one after another need not agree.

**Why Privacy Pass type 2?**
A piece is then a published format (RFC 9578), blind RSA (RFC 9474), checked with the host's public
key alone, with a client Cloudflare maintains, `privacypass-ts`.

**Why no limit for each sender?**
It would need each request's network address, which this host never keeps.

**Why 1,000,000 bytes, not 1 MiB?**
The standard's reader skips anything over 1 MiB (1,048,576 bytes) unless told otherwise, and an
item on a page carries the host's own block before it: at 1,000,000 bytes, everything this host
serves fits every reader that keeps the default.
