# host-next

The host on the new standard: it keeps your profiles' folders, the files their entries name, and
the conversations and knocks left at it, and serves them to anyone. The Forest Foundation builds it
here, beside the host it runs ([host/](../host/README.md)), whose place it takes at the switch; this
copy is not deployed. Anyone can run a host; the main way is this code, or their own that passes the
standard's host check ([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md#hosts)).
It keeps, as they came, each folder's entries that count, the files they and the conversations'
items name, every conversation's items and each folder's knocks, for as long as it runs, and
nothing else. Everything here is free. No key of yours, no account.

## How it works

| Word | What it is |
|---|---|
| folder | A profile's entries on a host, at its folder id: its main key's fingerprint |
| profile entry | The entry at `profile`, signed by the main key: the folder's hosts, its access keys with their rights, its knock key and its `start` |
| access key | A key the profile entry lists, with its rights: `write` signs the folder's other entries, `read-conversations` lists and removes its knocks |
| file | Bytes an entry or an item names by their SHA-256, type and size |
| conversation | Items at an address: a start, then messages. An item is locked; the host reads only its address and the files it names |
| knock | What a member of a conversation leaves for a folder, under a knock id, locked to its knock key, so the folder's app finds the conversation |
| flag | Raised on a knock by anyone who knows its id: the knock moves to the end of the folder's list |

**Every check is the standard's.** Each request is checked in the order the standard's host API
gives, by its hosts library (`@foundationforest/hosts`): an entry, a knock, and a list or remove
request by the library's own intake checks, the ones its test host
(`@foundationforest/hosts/test-host`) runs, so `src/host.ts` reads beside it one step for one. What
this host adds is what it keeps (`src/store.ts`, `src/files.ts`) and what it chooses
(`src/choices.ts`): its sizes, before those checks, and its hooks, after them.

**What counts, and what goes.** Taking an entry drops, in the same transaction, what no longer
counts, by the standard's Which entry counts:

- the entry it replaces at its path;
- on a delete at `profile`, every other entry of the folder and every knock left for it; the delete
  stays, and the knock ids removed there stay closed;
- on a profile entry, every entry dated before its `start`, every entry by a key it no longer lists
  with `write`, and every entry by an ended key dated after its end;
- then every file nothing here names any more: out of the database at once, off the disk or out of
  the bucket right after.

The standard's `viewFolder` says the same, but checks every signature again, about 9 ms an entry;
every entry here was checked as it came in, so the store applies the rules to what it holds, and a
test holds it to the standard's test host after random sequences of writes.

**Files.** A file is taken only while a current entry or an item here names its hash with that type
and size. The steps that need only the request's headers come first: 413 for a size declared larger
than it takes, then the type, then whether anything names it, so a body is read no further than a
size named. Bytes are written to the disk (synced, then renamed) or the bucket before the database
names them, and leave the database before they are deleted. Bytes several folders name are kept
once. A read from the disk is the bytes with their type; from a bucket, a redirect to a link to them
that works for a few minutes.

**Conversations and knocks.** Each conversation's items are numbered 1, 2, 3 in the order taken,
with the host's time; the same bytes again are `already here`, with their number. A folder's knocks
are a list in the host's order, which a flag moves; a remove drops a knock and closes its id here
for good.

**The hooks**, in `src/choices.ts`, one for each write that costs the host: each answers take, or
refuse with a reason, which the host answers as `refused` with it. Here each one takes (`FREE`).

| Hook | Asked with | Asked for |
|---|---|---|
| `entry` | The entry, its size, the size of the one it replaces, and whether its folder joins (holds no profile entry here, or a delete) | Every entry that passed every check, but a profile entry for a folder held here, no larger than the one held: that one is never asked, so a person can always update and leave |
| `file` | Its hash, type and size, the folders whose current entries name it, and the addresses of the conversations whose items do | Bytes that passed every check, once written; refused, they are deleted |
| `item` | The item and its size | Every item that passed every check |
| `knock` | The knock and its size | Every knock that passed every check |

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

- It writes with a rollback journal and syncs each commit, so a copy of the volume taken at any
  moment opens, as it was before any write it caught halfway.
- What it drops is overwritten in the file (`secure_delete`), and the journal, which holds old bytes
  only while a write runs, is deleted after each.
- A file in any other layout, the host's `host.sqlite` among them, is refused and left as it is.

## Its API

The standard's eleven requests, and `GET /`. Each code is the standard's, answered in the order its
host API gives.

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

- A page's `forest-cursor` is the last number on it, or the one asked with on an empty page.
- 413 for a body larger than the request takes; 400 for blocks that do not add up, a read with a
  field it does not know or no folder or address, or a list or remove it refuses (with its code);
  404 and 405 for a path or a method that is not here.
- A refusal whose error is not the standard's is `invalid`.
- Every answer carries `access-control-allow-origin: *` and exposes `forest-cursor`, so an app in a
  browser reads it; a preflight allows `content-type` and `forest-payment`.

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
| A page, at most | `pageCount` | 1,000 entries, items or knocks, but always one while there is one |
| A page, at most | `pageBytes` | 4,194,304 bytes, but always one while there is one |
| A link to a file in a bucket | `linkSeconds` | 300 seconds |
| What it charges | the hooks | Nothing: `FREE` takes every write |
| How long it keeps a conversation, its files and a folder's knocks | | As long as it runs |
| What it logs | | Only a request it failed on (500): its path and the error's message, with every folder id, address, knock id and key id taken out |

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

A bucket serves a page in a browser only with its own CORS setting allowing it.

### The image and the commands

One replica, never more, since everything it keeps is one SQLite file written by one process, and a
volume for `DATA_DIR`, or a deploy loses every folder. `deploy/Dockerfile`, built from the repo
root: Node 22.22.2 and git, `standard.sh` with `STANDARD_NEXT`, `npm ci --omit=dev`, then
`node src/main.ts`.

```
./standard.sh                     # from the repo root: the standard at STANDARD and at STANDARD_NEXT
cd host-next && npm ci            # the standard's packages, linked by name from ../standard-next/
npm run check && npm test
PUBLIC_ORIGIN=http://127.0.0.1:8080 npm start
taskset -c 0 npm run bench        # on one core
```

It uses `@foundationforest/hosts` and `/keys` through `file:` links into `standard-next/`, and only
what they export. Moving `STANDARD_NEXT` can change their dependencies, so `npm install` here writes
the lockfile again. By hand, what it keeps goes in `data/`, which `.gitignore` covers.

`npm run bench`, on one core of a 4-core Intel Xeon at 2.30 GHz, Node 22.23, over loopback with
everything signed before the clock starts:

| What | A second |
|---|---|
| Entries checked and stored, 100 a request | about 135 |
| Entries served, the feed in pages of 1,000 | about 20,000 |
| Items taken, 100 a request | about 13,000 |

`test/` covers, on loopback, against a real SQLite file and real HTTP: the standard's host check
twice with one seed, with files on disk and in a stand-in S3 that checks every signature; what it
keeps across a restart, byte for byte; what it drops, gone from the database file's bytes and from
the disk or bucket; its folders against the standard's test host after random sequences of writes;
a copy of the database taken mid-write; each file step, the redirect, and what a stop leaves; the
hooks, what each is asked and never asked; and this README's choices and codes, as the code has
them.

## Promises

- **The standard's host check passes against it, every check ok.** `test/` runs it twice with one
  seed, with files on disk and in a bucket; anyone runs it against any copy with the standard's
  `npm run check-host -- <origin>`.
- **It keeps only what counts, and deletes the rest from its database and its disk or bucket:** what
  an entry replaces, what a delete at `profile`, a later `start` or an earlier `end` leaves out, and
  every file nothing here names any more. What it drops is overwritten in the database file, and a
  test reads the raw file for it.
- **No sign-up, no login, and no network address logged or kept.** It logs only a request it failed
  on, by its path, with every id taken out.
- **A person can always update and leave:** a profile entry for a folder held here, no larger than
  the one held, a delete at `profile` among them, is never refused by this host's choice; no hook is
  asked.
- **It opens nothing locked.** It holds no key that opens anything, and reads only a profile entry's
  body and, of everything else, what is outside: an entry's fields, an item's address and files, a
  knock's folder, id and count.

## Limits

- **Free, so anyone can fill its disk or bucket:** it takes every entry, file, item and knock that
  passes the checks, and keeps conversations and knocks as long as it runs.
- **Reads, flags, lists and removes have no limit:** anyone can keep it busy.
- **One process:** a request of entries holds every other request while its signatures are checked,
  about 7 ms an entry on one core.
- **A profile entry over 1,000,000 bytes is refused:** about 110 live keys past the first, or 240
  ended ones. A folder that reaches it starts again: a delete at `profile`, then a first profile
  entry.
- **An upload is held in memory whole** while it is checked and written.
- **A database restored from an older copy, with files in a bucket, can name bytes the bucket no
  longer holds:** a read of them answers 404, and an upload of them `already here`.
- **The platform in front of it may log** each request's network address and path; this host does
  not.

## FAQ

**I moved my folder to other hosts. Does this one still keep it?**
Yes, until a delete at `profile` reaches it: an entry counts by who signed it, whatever hosts its
folder's profile entry names, and this host keeps what counts. To leave here while the folder lives
on elsewhere, send the delete to this host alone.

**Why one database file, when the host keeps one a folder?**
Taking an entry and dropping what it replaces, across the folder, its files and its knocks, is one
transaction, and a hook that charges does it in the same commit. A copy of one file taken at any
moment opens whole; copies of many files taken one after another need not agree.

**Why 1,000,000 bytes, not 1 MiB?**
A reader skips anything over 1 MiB (1,048,576 bytes) unless told otherwise, and an item on a page
carries the host's own block before it: at 1,000,000 bytes, everything this host serves fits every
reader that keeps the default.
