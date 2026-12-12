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
| pass | One count of every folder left to count, one read of every host it lists from its cursor, at most `pages` pages of each, then one count of every folder that read changed |

Its two lists are its opinions, each a file anyone can read and replace: `lists/hosts.json`, the
hosts it reads, each an https origin, and `lists/verifiers.json`, the verifier keys it counts, each
with the name the verifier signs under, a confidence from 0 to 100, and, for a key that should no
longer count, an optional `until` (ms since 1970). A list that is not exactly right stops the start,
and says why: a verifier key that is no point of its curve, a typo, among them.

### Reading

Each pass reads each host's feed from its cursor, through the [fetch guard](#the-fetch-guard), with
the standard's `readPage`. Of each page it keeps the entries at the paths `src/paths.ts` lists:
`profile`, and `proof/verification/<verifier key>`, the key in 64 lowercase hex. It keeps nothing
else a host serves.

- **Reading only stores.** Every entry at those paths is kept as the host served it, by host and
  id, a locked one too, never opened: nothing is replaced or dropped on the way in, whatever an
  entry says, since nothing is checked yet. What goes is for the count, once every signature is
  checked ([What the count drops](#what-the-count-drops)).
- **A page is taken whole or not at all**, in one transaction with its cursor and the folders it
  changed. A page that fails (cut short, a cursor that does not move, a refusal, past a limit) takes
  nothing; `GET /` shows why, and the next pass asks from the same cursor.
- **At most `pages` pages of a host a pass**, so a large host keeps neither the others nor the count
  waiting. The next pass goes on from the cursor, at once while a host has more, else
  `READ_SECONDS` after one ends; two never overlap.
- **The end of a feed** counts again the folders of what that host served since its feed last
  ended: the host has then served all it holds.

A folder read for the first time can be read here once its pass has counted it. Nothing waits on a
pass: it starts once the index answers, and a count answers requests between two folders.

### Which folders count

Each changed folder is counted again from the entries held for it, with the standard's
`viewFolder`, which checks every signature and gives the entry that counts at each path, at this
index's clock. Its current profile entry comes from every listed host's copies, since only its main
key signs one; its other paths only from the hosts that profile entry names, which alone speak for
the folder. Then each current verification proof is checked with the standard's
`checkVerificationProof`. A folder counts when each of these holds, in this order; if one does not,
`why` is the first that does not:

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
| `until` | Its key has no `until`, or its profile id was [first seen](#first-seen) under that key at or before it |

**Counted by profile id.** Several folders may show one profile id, and they count as one: the
profile id counts when any of its folders does.

A proof's check is made once for each entry and label (about 17 ms), and only under a key the list
names; what the list says is applied to it at each count, and a change to the list counts again
every folder whose proofs name a key it changed.

### What the count drops

The count is the only place anything held goes, in the same transaction as the folder's answer:
what its view says cannot count.

| Held | Kept while |
|---|---|
| A profile entry | It is current, every host's copy, so a host the folder left keeps its copy of the profile entry that left it, as the host does; or it is dated ahead of the clock |
| Any other entry | It is from a host the current profile entry names (any host, while there is none), and it is current, dated ahead of the clock, or waits for a profile entry that lists its key |
| An entry that waits | Its host's feed has not been read to its end since: then that profile entry is not there |

So a bad signature goes, as do an older entry at its path, one dated before the folder's `start` or
after its key ended (an ended key stays ended), and a copy from a host the folder does not name. A
folder shows what it holds that does not count yet, with `viewFolder`'s reason: `future`, counted
again when its time comes, or `unlisted`, waiting.

### First seen

For each verifier key and profile id, the time of the count that first found a proof of it that
holds: what a key's `until` needs, and what no host keeps. A proof made again, in a new entry, keeps
that time. It lasts while some folder shows a proof of that profile id under that key that holds;
once a count has counted every folder it had to, the times no folder shows go, so a profile id that
moves from one folder to another in one pass keeps its time.

### What it keeps

One SQLite file of its own, `DATA_DIR/index/index.sqlite`, seven tables, each column here in
backticks. Nothing else in `DATA_DIR` is touched; `secure_delete` overwrites what it deletes, and a
copy of the file taken at any moment opens. Its layout grows: a later step adds its tables at the
end, and a file from before moves up on open, keeping what it holds, first seen included. A file it
did not make, or a newer index's, is refused.

| Table | What | For how long |
|---|---|---|
| `hosts` | Each host it reads (`host`): how far into its feed (`cursor`), the paths that cursor was read for (`paths`), when a pass last reached its end (`read`) and at which cursor (`ended`), and why the last stopped short (`failed`) | While listed |
| `entries` | Each entry kept, as the host served it (`bytes`), from which `host`, with its `id`, `folder`, `path` and `time`, and that host's cursor after the page that served it (`cursor`) | Till its count drops it, or its host leaves the list |
| `seen` | [First seen](#first-seen), in the order each was made (`n`): its verifier `key`, the profile id (`profile_id`) and the time (`first`) | While some folder shows a proof of it that holds |
| `folders` | Each folder it holds an entry of (`folder`): whether it `counts`, and if not `why`; its `profile_id` when it counts; its current profile entry's id (`profile`), `time`, `label` and `hosts`; what it holds that does not count yet, with why (`ignored`); and when one ahead of the clock comes due (`due`) | While it holds an entry of the folder |
| `proofs` | Each current verification proof of a folder (`folder`, `path`): its entry's id (`entry`) and `time`, the `label` it was checked for, the check's answer (`checked`), its `name` and `profile_id`, its first seen (`seen`), and `why` it does not count | While current |
| `touched` | Each folder to count again (`folder`) | Till it is counted |
| `counted_with` | The verifier list the folders were last counted with (`verifiers`) | Till the list changes |

A host that leaves the list takes its entries with it. A change to the paths it keeps reads every
host again from its start, and drops what it held at a path it no longer keeps.

### The fetch guard

Every fetch it makes goes through one guard, `src/fetch.ts`:

- https only;
- only to a public network address: in IPv4, never a private, loopback, link-local, shared,
  reserved, documentation or multicast one, an IPv4 one written in IPv6 among them; in IPv6, only
  global unicast (`2000::/3`), less `2001::/23`, `2001:db8::/32`, `2002::/16` and `3fff::/20`. A
  name is checked on every network address it resolves to, by the lookup the connection itself
  makes, so it cannot resolve one way when checked and another when connected; a network address
  written in the URL is checked before anything is sent;
- each redirect is followed only where the same checks allow, at most `redirects` times;
- a time limit and a size limit for each answer, its body included.

## Its API

JSON, to GET and HEAD, to anyone (`access-control-allow-origin: *`). An id goes in the path, so a link can
name it. Times are ms since 1970. Errors are `{ error }`: 400 `bad_request`, 404 `unknown` (a route,
or an id it holds nothing of), 405 `method`, and 500 `failed`, logged with its route and never the
id asked.

| Request | Answer |
|---|---|
| `GET /` | `{ about, url, hosts: [{ host, cursor, read, failed }], verifiers: [{ key, name, confidence, until? }], paths, readSeconds, folders, counted, profileIds }`: its lists, how far it read each host, how many folders it holds, how many count, and how many profile ids they give |
| `GET /v1/folders/<folder id>` | `{ folder, counts, why, profileId, profile: { entry, time, label, hosts } \| null, proofs: [{ key, entry, time, name, profileId, seen, why }], ignored: [{ entry, path, why }] }`: a folder as [Which folders count](#which-folders-count) works it out; `profileId` when it counts, and each proof's own; `ignored`, what it holds that does not count yet |
| `GET /v1/profiles/<profile id>` | `{ profileId, counts, folders: [{ folder, counts, why }] }`: every folder with a proof that counts and gives this profile id; it counts when one of them does |
| `GET /v1/seen?after=<n>` | `{ seen: [{ key, profileId, first }], cursor }`: [first seen](#first-seen), as `seen` keeps it, `seenPage` a page in its order, after the cursor given (0 when none); a page with none is the end |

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
| Pages a pass reads from one host | `pages` | 10, 10,000 entries at the foundation's host's page size |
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
| `PUBLIC_URL` | required | Where it is reached, an https origin and nothing more, shown at `GET /` |
| `DATA_DIR` | `./data` | Its file goes in `index/` inside it |
| `PORT` | `8080` | A port, from 1 to 65535 |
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

`test/` runs it on loopback against the real host and against hosts that lie, with real proofs, over
several passes, and holds this README's tables and two of its promises to the code.

## Promises

- **A host can hold something back, but never make this index count something false.** Each entry
  is read with the standard's `readEntry` and viewed with `viewFolder`, and each proof is checked
  with `checkVerificationProof`, here, whatever a host says.
- **It has no hidden input.** Its answers come from what the hosts have served, the two files in
  `lists/`, and what it publishes at `GET /v1/seen`.
- **It keeps only what hosts serve publicly, and never a network address.**
- **Every folder it holds can be read here, and one that does not count says why.**
- **No sign-up, no login, no request logged.** It logs only a host it could not read, a folder it
  could not count, with its folder id, a failure of its own, and one line when it starts.

## Limits

- It reads only the hosts in `lists/hosts.json`, and holds back whatever they hold back.
- A folder that leaves a host and comes back between two reads can keep an old entry here till a
  newer one replaces it.
- First seen is only as old as its file, and lasts only while a folder shows it: a new file, or a
  proof deleted and put back, starts it anew, so under a key whose `until` has passed it stops
  counting.
- An entry dated ahead of the clock, or waiting for its host's feed to end, stays until then: a
  listed host that lies can grow the file.
- It cannot tell that two profile ids are one person with two seeds.
- The platform in front of it can log each request's path, and with it the folder id or profile id
  asked about.
- Checking runs in JavaScript on one core: about 6 ms a folder's view and 17 ms a proof, so a first
  read of a large host takes a while.

## FAQ

**Why does it remember first seen, and nothing else of its own?** Everything else it says comes
from what the hosts serve and its two lists, so anyone can work it out again. First seen is what a
key's `until` needs, and no host keeps it; so it is published whole.

**Why is first seen kept by verifier key and profile id, and only while a folder shows it?** A
proof's bytes change each time it is made again, so kept by its bytes the table would grow with every
proof made; `until` is about who was verified, which the profile id says. Kept while a folder shows
it, it never grows past the profile ids its folders show, and names no folder.

**Why are reads GET, with the id in the path, when hosts read a folder by POST?** So a page or an AI
app can link to a folder or a profile id. What is asked about is public; what a GET can show is who
asked about whom, in the logs of the platform in front, which Limits says.
