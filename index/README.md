# index

An index: it reads hosts, checks every entry and every verification proof itself, and says which
profiles' folders count, by profile id, to anyone who asks. The Forest Foundation runs this one
([How we run it](#how-we-run-it)). Anyone can run an index; the main way is this code, with lists of
their own. It keeps what [What it keeps](#what-it-keeps) lists, and nothing else: no key and no
request.

## How it works

| Word | What it is |
|---|---|
| folder | A profile's entries on a host, at its folder id: its main key's public key, in base58 |
| profile entry | The entry at `profile`, signed by the main key: the folder's hosts, its label and its access keys ([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md)) |
| profile id | What a seed gives for a label, in base58: one for each seed and label, whatever folder shows it |
| verifier key | A key a verifier signs with, 64 hex characters |
| verification proof | The entry at `proof/verification/<verifier key>`: a proof, made on the person's device, that the folder's seed holds a signature from that verifier key, for the profile id the entry carries, made for this folder and the label its profile entry states ([verifiers](https://github.com/foundationforest/standards/blob/main/verifiers/README.md)) |
| feed | A host's `GET /v1/entries?after=<cursor>`: everything it holds, in the order it took it, a page at a time, each page with the cursor after it |
| pass | One read of every host it lists, from each one's cursor to the end of its feed, then one count of every folder that read changed |

Its two lists are its opinions, each a file anyone can read and replace: `lists/hosts.json`, the
hosts it reads, and `lists/verifiers.json`, the verifier keys it counts, each with the name the
verifier signs under, a confidence from 0 to 100, and, for a key that should no longer count, an
optional `until` (ms since 1970). A list that is not exactly right stops the start, and says why.

### Reading

Each pass reads each host's feed from its cursor, through the [fetch guard](#the-fetch-guard), with
the standard's `readPage`. Of each page it keeps the entries at the paths `src/paths.ts` lists:
`profile`, and every path under `proof/verification/`. It keeps nothing else a host serves.

- **Per host and path, the newest.** An entry replaces what that host served before at its path. A
  locked entry is never kept, but replaces the same way, so nothing stays at its path.
- **A folder that leaves a host leaves here too.** A profile entry that is a delete, or that no
  longer names the host, drops every other entry of the folder that host served.
- **Nothing else is dropped on the way in.** The feed never says what a host dropped, and an entry
  can come before the profile entry that lists its key, since a replaced profile entry comes later
  in the feed. Which entry counts is worked out when the folder is counted.
- **A page is taken whole or not at all**, in one transaction with its cursor and the folders it
  changed. A page that fails (cut short, a cursor that does not move, a refusal, past a limit) takes
  nothing; `GET /` shows why, and the next pass asks from the same cursor.

A pass runs as soon as it starts, and the next one `READ_SECONDS` after one ends; two never overlap. A
folder read for the first time can be read here once its pass has counted it.

### Which folders count

Each changed folder is counted again from the entries held for it: the standard's `viewFolder`,
which checks every signature and gives the entry that counts at each path, at this index's clock;
then each current verification proof, with the standard's `checkVerificationProof`. A folder counts
when each of these holds, in this order; if one does not, `why` is the first that does not:

| `why` | What does not hold |
|---|---|
| `profile` | It has a current profile entry, signed by its main key |
| `deleted` | That profile entry is not a delete |
| `elsewhere` | Its profile entry names a host this index reads |
| `unverified` | A verification proof of it counts |
| `profiles` | Every proof of it that counts gives the same profile id |

A verification proof counts when each of these holds; if one does not, its `why` is the first that
does not:

| `why` | What does not hold |
|---|---|
| `key` | Its verifier key is in `lists/verifiers.json` |
| `version` | `checkVerificationProof` knows its version |
| `proof` | It holds, for this folder and the label its profile entry states: one made for another folder never does |
| `name` | It carries the name the list gives its key |
| `until` | Its key has no `until`, or it was first seen at or before it |

**Counted by profile id.** Several folders may show one profile id, and they count as one: the
profile id counts when any of its folders does. Every entry held that does not count is shown with
`viewFolder`'s reason (`future`, `signature`, `deleted`, `unlisted`, `started` or `older`). An entry
dated too far ahead of the clock is counted again when its time comes.

**When it first saw each proof.** Once a proof holds under a key it lists, when its entry was first
read from a host is kept, by its verifier key and the SHA-256 of the proof's 256 bytes, for good and
with no folder id: a proof saved again in a new entry keeps that time, and a proof no check held is
never kept.

A proof's check is made once for each entry and label (about 17 ms); what the list says is applied
to it at each count, and a change to the list counts again every folder whose proofs name a key it
changed.

### What it keeps

One SQLite file of its own, `DATA_DIR/index/index.sqlite`, seven tables, each column here in
backticks. A file it did not make is refused, and nothing else in `DATA_DIR` is touched;
`secure_delete` overwrites what it deletes. A copy of the file taken at any moment opens.

| Table | What | For how long |
|---|---|---|
| `hosts` | Each host it reads (`host`): how far into its feed (`cursor`), the paths that cursor was read for (`paths`), when a pass last reached its end (`read`), and why the last stopped short (`failed`) | While listed |
| `entries` | Each entry kept, as the host served it (`bytes`), from which `host`, with its `id`, `folder`, `path` and `time`, and when it was first read from that host (`read`) | Till that host serves a newer one at its path, the folder leaves that host, or the host leaves the list |
| `seen` | Each verification proof that held under a listed key, in the order it first did (`n`): its verifier `key`, the SHA-256 of its 256 bytes (`proof`), and when its entry was first read (`first`) | For good |
| `folders` | Each folder it holds an entry of (`folder`): whether it `counts`, and if not `why`; its `profile_id` when it counts; its current profile entry's id (`profile`), `time`, `label` and `hosts`; the entries that do not count, with why (`ignored`); and when one ahead of the clock comes due (`due`) | While it holds an entry of the folder |
| `proofs` | Each current verification proof of a folder (`folder`, `path`): its entry's id (`entry`) and `time`, the `label` it was checked for, the check's answer (`checked`), its `name` and `profile_id`, when it was first seen (`seen`), and `why` it does not count | While current |
| `touched` | Each folder a read changed (`folder`) | Till it is counted again |
| `counted_with` | The verifier list the folders were last counted with (`verifiers`) | Till the list changes |

A host that leaves the list takes its entries with it. A change to the paths it keeps reads every
host again from its start, and drops what it held at a path it no longer keeps; `seen` stays.

### The fetch guard

Every fetch it makes goes through one guard, `src/fetch.ts`:

- https only;
- only to a public network address: never a private, loopback, link-local, shared, reserved,
  documentation or multicast one, IPv4 or IPv6, an IPv4 one written in IPv6 among them. A name is
  checked on every network address it resolves to, by the lookup the connection itself makes, so it
  cannot resolve one way when checked and another when connected; a network address written in the
  URL is checked before anything is sent;
- each redirect is followed only where the same checks allow, at most `redirects` times;
- a time limit and a size limit for each answer, its body included.

## Its API

JSON, GET only, to anyone (`access-control-allow-origin: *`). An id goes in the path, so a link can
name it. Times are ms since 1970. Errors are `{ error }`: 400 `bad_request`, 404 `unknown` (a route,
or an id it holds nothing of), 405 `method`, and 500 `failed`, logged with its route and never the
id asked.

| Request | Answer |
|---|---|
| `GET /` | `{ about, url, hosts: [{ host, cursor, read, failed }], verifiers: [{ key, name, confidence, until? }], paths, readSeconds, folders, counted, profileIds }`: its lists, how far it read each host, how many folders it holds, how many count, and how many profile ids they give |
| `GET /v1/folders/<folder id>` | `{ folder, counts, why, profileId, profile: { entry, time, label, hosts } \| null, proofs: [{ key, entry, time, name, profileId, seen, why }], ignored: [{ entry, path, why }] }`: a folder as [Which folders count](#which-folders-count) works it out; `profileId` when it counts, and each proof's own |
| `GET /v1/profiles/<profile id>` | `{ profileId, counts, folders: [{ folder, counts, why }] }`: every folder with a proof that counts and gives this profile id; it counts when one of them does |
| `GET /v1/seen?after=<n>` | `{ seen: [{ key, proof, first }], cursor }`: when it first saw each verification proof that held, as `seen` keeps it, `seenPage` a page in its order, after the cursor given (0 when none); a page with none is the end |

## How we run it

It runs at `https://index.forest.foundation`, built from `main` each time it changes, its file at
`DATA_DIR/index/index.sqlite`. This section is what it is set to.

### Its choices

All in `src/choices.ts`.

| Choice | In `choices.ts` | Here |
|---|---|---|
| Time for a fetch, its body included | `fetchSeconds` | 60 seconds |
| Bytes an answer may hold | `fetchBytes` | 16,777,216: a host's page past this ends that host's read for the pass |
| Redirects a fetch follows | `redirects` | 3 |
| Rows a page of `GET /v1/seen` | `seenPage` | 1,000 |

### Its lists

- **Hosts:** `https://host.forest.foundation`.
- **Verifier keys:** the foundation's verifier's three, each under the name
  `verifier.forest.foundation`, none with an `until`: its face key `26ef9ff0…2496`, at 75; its ID
  key `43af7181…ee01`, at 95; and its strong key `5e13f885…5d19`, at 99.

### Settings

It has no secret.

| Variable | Default | What |
|---|---|---|
| `PUBLIC_URL` | required | Where it is reached, `https://…`, shown at `GET /` |
| `DATA_DIR` | `./data` | Its file goes in `index/` inside it |
| `PORT` | `8080` | |
| `READ_SECONDS` | `30` | Seconds from the end of one pass to the start of the next |

### The image and the commands

One replica, never more, since everything it keeps is in one SQLite file written by one process,
and a volume for `DATA_DIR`. `deploy/Dockerfile`, built from the repo root: Node 24.23.0 and git,
`standard.sh`, `npm ci --omit=dev`, then `node src/main.ts`.

```
./standard.sh                     # from the repo root: the standard at STANDARD
cd host && npm ci                 # the tests start the real host
cd ../index && npm ci             # the standard's packages, linked by name from ../standard/
npm run check && npm test
PUBLIC_URL=https://index.example npm start
```

`test/` runs it on loopback against the real host and against hosts that lie, with real proofs, and
this README's tables against the code.

## Promises

- **A host can hold something back, but never make this index count something false.** Each entry
  is read with the standard's `readEntry` and viewed with `viewFolder`, and each proof is checked
  with `checkVerificationProof`, here, whatever a host says.
- **Anyone can work its answers out again.** They need what the hosts serve, the two files in
  `lists/`, and when it first saw each proof. It publishes that whole, at `GET /v1/seen`.
- **It keeps only what hosts serve publicly, never a locked entry and never a network address.**
- **Every folder it holds can be read here, and one that does not count says why.**
- **No sign-up, no login, no request logged.** It logs only a host it could not read, a failure of
  its own, and one line when it starts.

## Limits

- It reads only the hosts in `lists/hosts.json`, and holds back whatever they hold back.
- A folder that leaves a host and comes back between two reads can keep an old entry here till a
  newer one replaces it.
- First seen is only as old as its file: a new file sees every proof anew, so one under a key whose
  `until` has passed stops counting.
- It cannot tell that two profile ids are one person with two seeds.
- The platform in front of it can log each request's path, and with it the folder id or profile id
  asked about.
- Checking runs in JavaScript on one core: about 6 ms a folder's view and 17 ms a proof, so a first
  read of a large host takes a while.

## FAQ

**Why does it remember when it first saw each proof, and nothing else of its own?** Everything else
it says comes from what the hosts serve and its two lists, so anyone can work it out again. When a
proof was first seen is what a key's `until` needs, and no host keeps it; so it is published whole.

**Why is first seen kept by the proof, for good, with no folder id?** So nothing here names what a
folder deleted, and a proof deleted and saved again after its key's `until` does not count again.

**Why are reads GET, with the id in the path, when hosts read a folder by POST?** So a page or an AI
app can link to a folder or a profile id. What is asked about is public; what a GET can show is who
asked about whom, in the logs of the platform in front, which Limits says.
