# index

## In short

- **What:** The index the Forest Foundation runs, at index.forest.foundation. It reads the hosts, and answers the two questions a stranger has: who offers what I am looking for, and can I trust them?
- **It trusts nobody's word:** It checks every signature and every proof itself, whatever a host says, so a host can hide something from it but never make it count something false. Which hosts it reads and which verifiers it counts are two files in this repo, [lists/hosts.json](lists/hosts.json) and [lists/verifiers.json](lists/verifiers.json).
- **How it decides.** What a review, a report, a connection and a handshake are is shared by everyone, in [shapes](https://github.com/foundationforest/shapes). What each one counts for is this index's own choice:
  1. **Real people only.** A profile counts when it proves a checked person is behind it. A face check gives a confidence of 75 out of 100, a government ID 95, or 99 the strong way. Anyone else can be read but counts for nothing.
  2. **Trust is about the person.** It comes from people who know you: connections both sides confirm, each weighed by that person's voice: how sure the index is they are real, times how trusted they are. It is earned once, on your People profile, and a proof carries it to your other profiles.
  3. **Reports take trust away.** A report says someone dealt dishonestly. It counts only with a handshake, the signed note the other side gave you, so nobody can report a stranger. A report weighs three times as much as a connection from someone with the same voice, and reports follow the person across all their profiles. The proof of that is good for 30 days: a profile that stops renewing it shows as outdated.
  4. **Your connections count.** If people you connected with get reported, your own voice weighs less.
  5. **Ratings are about the work.** A review is a score and words, in one market. It counts only with a handshake too, once per writer, weighed by the writer's voice. Reviews never change trust.
- **Why it stays good:** It holds no key and nothing private of yours, so the only thing that keeps you is that its answers are good. Everything it reads is public, so anyone can run another index on the same data. This one is free, and no place in its results can be bought.
- **Holds:** No hidden input, beyond a link dropped by hand at the law's request, which its removed list records. No sign-up, no login, no request logged. Every folder it holds can be read, with the reason when it does not count. ([Promises](#promises))
- **Stops:** It sees only the hosts on its list, and a profile at any other host does not count here. It cannot tell that two seeds are one person. A person can review their own other role in the same market. A handshake cannot be taken back. Nobody checks whether a report is fair. ([Limits](#limits))
- **On the test network:** some of this runs differently until the real launch. [The list](https://github.com/foundationforest/.github/blob/main/profile/README.md#on-the-test-network) says what, and what replaces it.
- **Try it:** open [index.forest.foundation](https://index.forest.foundation) in a browser to search. Asked for JSON, `GET /` describes it and where its lists are.
- **The rules it follows:** [standards/indexes](https://github.com/foundationforest/standards/tree/main/indexes), which says what every index must publish.

## What it is

An index: it reads hosts, checks every entry and every verification proof itself, and says which
folders count, by profile id, which listings are listed, with a name for each of their places, and
which reviews, reports and connections count. Anyone can search, read the ratings and trust and take
both signed lists, as JSON, and a person with a browser can search and read each listing on its
[pages](#its-pages). The Forest Foundation runs this one ([How we run it](#how-we-run-it)). Anyone
can run an index. The main way is this code with their own lists and index key. It keeps
[one file](#what-it-keeps) and its signing secret separately. It keeps no request or search.

## How it works

| Word | What it is |
|---|---|
| folder | A profile's entries on a host, at its folder id: its main key's public key, in base58 |
| profile entry | The entry at `profile`, signed by the main key: the folder's hosts, its label and its access keys ([hosts](https://github.com/foundationforest/standards/blob/main/hosts/README.md)) |
| profile id | What a seed gives for a label, in base58: one for each seed and label, whatever folder shows it |
| verifier key | A key a verifier signs with, 64 hex characters |
| verification proof | The entry at `proof/verification/<verifier key>`: a proof, made on the person's device, that the folder's seed holds a signature from that verifier key, for the profile id the entry carries, made for this folder and the label its profile entry states ([verifiers](https://github.com/foundationforest/standards/blob/main/verifiers/README.md)) |
| listing | The entry at `listing/<id>`: an offer or a request, in a market profile, its body the answers to what its market asks |
| People | Each person's one profile in no market, label `people`, where they connect with people they know |
| review | The entry at `review/<id>`, in a market profile: how a deal with its subject went, with a score |
| report | The entry at `report/<id>`, in a market profile, saying another market profile is fake or a scam |
| connection | The entry at `connection/<id>`, in People: that its writer and its subject know each other |
| subject | Whom a review, a report or a connection is about: `{ profileId }`, or `{ folder }` for a profile with no verification |
| handshake | One signed line a person gives someone they deal with, saying it is dealing with them, signed by their main key: a review or a report carries the one its subject gave its writer |
| shapes | [foundationforest/shapes](https://github.com/foundationforest/shapes) at the commit in the repo's `SHAPES`: each market, its roles, what their listings hold, and the package that checks a listing, a review, a report or a connection (`checkEntry`) and matches two answers (`match`) |
| place | A circle, as the shapes write one: `{ lat, lon, radiusKm }`, its point in decimal text and its radius in whole km |
| caption | One line that names a place for people: a town's name and what it stands within, `Chamberí, Madrid` |
| feed | A host's `GET /v1/entries?after=<cursor>`: everything it holds, in the order it took it, a page at a time, each page with the cursor after it |
| pass | One count of what is left to count, one read of every host it lists from its cursor, at most `pages` pages of each, then one count of what that read changed |

Its lists are its opinions, each a file anyone can read and replace: `lists/hosts.json`, the
hosts it reads, each an https origin; `lists/verifiers.json`, the verifier keys it counts, each
with the name the verifier signs under, a confidence from 0 to 100, and, for a key that should no
longer count, an optional `until` (ms since 1970); and `lists/removed.json`, what it no longer shows
([Removals](#removals)). A list that is not exactly right stops the start, and says why: a verifier
key that is no point of its curve, a typo, among them.

Its clock decides which entries are ahead of it, dated more than ten minutes past it (the standard's
`MAX_FUTURE_MS`), held and counted when their time comes; which day a date filter calls today, the
day in UTC; and the times it writes: when a pass last read a host to its end, first seen, and when a
folder stopped counting with a profile id. It also dates its signings and decides which proofs are fresh.

### Reading

Each pass reads each host's feed from its cursor, through the [fetch guard](#the-fetch-guard), with
the standard's `readPage`. Of each page it keeps the entries at the paths `src/paths.ts` lists:
`profile`, `proof/verification/<verifier key>`, `proof/reports/<index key>`, `proof/trust/<index key>`,
each key in 64 lowercase hex, and `listing/<id>`,
`review/<id>`, `report/<id>` and `connection/<id>`, each id one path segment. It keeps nothing else a
host serves.

- **Reading only stores.** What `readPage` refuses, bytes that are no entry or past its size, is
  skipped, and an entry a host already served is not taken twice. Every other entry at those paths
  is kept as the host served it, by host and id, a locked one too, never opened, whatever it says,
  since nothing is checked yet. What goes is for the count, once every signature is checked
  ([What the count drops](#what-the-count-drops)).
- **A page is taken whole or not at all**, in one transaction with its cursor and the paths it
  changed. A page that fails (cut short, a cursor that does not move, a refusal, past a limit) takes
  nothing; `GET /` shows why till a page is taken, in its own words, never a host's, and the next
  pass asks from the same cursor.
- **At most `pages` pages of a host a pass**, so a large host keeps neither the others nor the count
  waiting. The next pass goes on from the cursor, at once while a host has more, else
  `READ_SECONDS` after one ends; two never overlap.
- **The end of a feed** counts again the paths of what that host served since its feed last ended:
  the host has then served all it holds.

A folder read for the first time says `uncounted` till its pass has counted it. Nothing waits on a
pass: it starts once the index answers, and a count answers requests between two folders.

### Which folders count

Each changed path is counted again from the entries held for it, with the standard's `viewFolder`,
which checks every signature and gives the entry that counts at each path, at this index's clock.
Its current profile entry comes from every listed host's copies, since only its main key signs one;
its other paths only from the hosts that profile entry names, which alone speak for the folder (all
hosts while it has none, or it deletes). Then each current verification proof under a key the list
names is checked with the standard's `checkVerificationProof`. A folder counts when each of these
holds, in this order; if one does not, `why` is the first that does not:

| `why` | What does not hold |
|---|---|
| `uncounted` | It has been counted since its entries were first read: only its answer says this, between a read and its count |
| `removed` | `lists/removed.json` does not name it alone: only its answer says this, since nothing of it is held ([Removals](#removals)) |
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

**Counted per path.** `viewFolder` decides each path from that path's entries and the profile entry
alone, so a count views only the profile entry's copies and the entries at the paths that changed: a
new listing in a folder of 1,000 views two entries. A folder is counted whole when a new profile
entry or a change to the hosts or the verifier keys touches it, or when its current profile entry is
not the one it was counted with, as after a clock that stepped back. A whole count views its other
paths again only when what they turn on changed between the profile entry counted before and the
current one: whether there is one and whether it deletes, its `start`, its keys, and the hosts it
names that this index reads. Else it views the paths that changed and those holding something that
does not count, and checks its proofs again, from the entries held, for its label and the list: a
forged or repeated profile entry, or the same keys written again, costs one profile check, not every
listing's. It views 50 paths at a time, with requests answered between, and writes its answer in one
transaction at the end; its listings, then its reviews, reports and connections, follow in
transactions of about 50 ms each ([Reviews, reports and connections](#reviews-reports-and-connections)).
Each path is marked to count again till it is put, so a stop loses none.

### What the count drops

The count is the only place anything held goes, in the same transaction as the folder's answer:
what its view says cannot count.

| Held | Kept while |
|---|---|
| A profile entry | It is current, every host's copy, so a host the folder left keeps its copy of the profile entry that left it, as the host does; or it is dated ahead of the clock and its main key signed it |
| Any other entry | It is current, from a host the profile entry names, or dated ahead of the clock; or it is older, till its own host serves a newer entry at its path, so each named host's newest stays; or it waits |
| An entry `lists/removed.json` names, or any entry of a folder it names alone | Never: it is never viewed, and goes at the count that finds it, from every host ([Removals](#removals)) |
| An entry that waits | Its key is not listed yet, its host is one the profile entry does not name, or the profile entry deletes; kept till its host's feed has been read to its end after it, and while the folder holds a profile entry ahead of the clock, since a later profile entry can bring it back, many pages on when a folder moved or started again. At the count a pass makes before it reads, nothing that waits goes: a stop may have left another host unread, and the count after the read decides |

So a bad signature goes, unless another copy of the same entry checks, as do an older profile entry,
an older entry its own host has served a newer one for, one dated before the folder's `start` or
after its key ended (an ended key stays ended), and a profile entry ahead of the clock that its main
key did not sign. A folder shows what it holds that does not count, one line an entry, with
`viewFolder`'s reason or `unnamed`, from a host its profile entry does not name: `future`, counted
again when its time comes; `older`; and `unlisted`, `unnamed` or `deleted`, waiting.

### Which listings are listed

A listing's folder's label names its market and role, `<market>/<role>`, and that role's `listings`
in the shapes says its side, `offers` or `requests`. A current listing is listed when each of these
holds, in this order; if one does not, `why` is the first that does not:

| `why` | What does not hold |
|---|---|
| `folder` | Its folder counts |
| `locked` | It is not locked |
| `fits` | The shapes' `checkEntry` says it fits as a listing of its folder's label; if not, `says` holds its words. A People folder, or a label the shapes do not hold, fails here, in its words |
| `time` | It has a place in newest-first order: each ms of its writer's time has 1,024, each one held taking the highest free one. One past them is not listed till it is worked out again and finds one free |

Each listing is worked out from its current entry when its path is counted, and the folder's others
again, from the entries held, with nothing viewed, when whether the folder counts or its label
changes. Those others are queued in the count's one write and worked out after it, about 50 ms at a
time with requests answered between, before any other folder is counted, and so are the listings of
a folder that went. Till a queued one is worked out it shows as not listed, `why` `folder`, with no
market, role or side: no listing shows as listed once its folder has stopped counting. The numbers
of listings listed (`GET /`, `GET /v1/markets`, a folder's own) follow as each is worked out, and a
listing's own change, an edit or a delete, shows when it is put, within its folder's count. When
`SHAPES` or `cellDegrees` changes, every listing is worked out again the same way,
from the one held last back to the first, a few hundred at a time with requests answered between; till then, some
were worked out with the commits it moves from, and the answers say so.

A listing's files are named, never fetched here: its answer says where each is fetched, from each
host its folder names that this index reads, `<host>/v1/files/<sha256>`, as hosts writes it.

### Search

`GET /v1/listings` finds listed listings that answer every filter asked. The default order is `newest`.

| Filter | Keeps | Its index |
|---|---|---|
| `market`, `side` | Listings of that market, on that side (`offers` or `requests`) | One list a market and side, and one a side |
| `folder` | Listings of that folder | One list a folder |
| `q` | Listings holding every word, at most 10 of at most 32 characters: text answers as written, choices in the shapes' words, never the contact, so no one finds every listing by a phone number. Case aside as SQLite folds it, Latin, Greek and Cyrillic among others. Accents aside on Latin letters, and a common accent written apart from its letter in any script, as the stress in `па́рк`, which finds `парк`; outside Latin, a letter written with its accent as one character keeps it, so `ё` is not `е` | Every three characters of a listing's words (SQLite's FTS5, `trigram`); a shorter word, none: it is looked for in each listing another filter finds |
| `where` | Listings with a place, in any market, that meets this one place: in JSON, `{ lat, lon, radiusKm }`, or a place's name, which becomes the place of the first town [Place names](#place-names) finds for it; anything that is no JSON object or list is read as a name | Each place under the grid cells, `cellDegrees` a side, of the box around its circle, at most 16, else under one list for wider ones |
| `when` | Listings with a date, in any market, that shares a moment with this one date, as the shapes write a date | Each date under the weeks it holds, two days each side, at most 8, else under one list for longer ones |
| `f.<field>` | With `market`: listings answering that field of the market, in JSON, that match it: one place or one date, else an answer or a list of 1 to 16 different ones, any of which may match | A choice, one list a value; a place or a date, as `where` and `when`; a number, a price or spots, none |

Each answer asked is checked alone with the shapes' `checkAnswer`, each of a list on its own, `where`
as a place and `when` as a date. Whether one matches is the shapes' `match`, the listing as the offer
when it offers. With one `market`, `order=top` walks the stored [Top rated](#ratings) order,
highest score first, ties newest first. Its cursor is `top:<score>:<place>`, with the full score for
order, 0 in a market with no scores. It starts at step 3 and checks every filter. Keep the same
filters and order between pages. For `newest`, the cursor is the place alone.

1. Of the filters asked that have an index, it walks the one with the fewest listings, each counted
   up to 10,000; with none, every listed listing.
2. Newest first, from the cursor: by its writer's time, and of two in one ms, the one in the higher
   place. Each one held takes the highest place free at its ms, so one held after another there was
   deleted can come before one held earlier ([Which listings are listed](#which-listings-are-listed)
   says what happens past 1,024).
3. Each listing it visits is checked against every other filter.
4. A profile id shows once a page, at its newest listing there, unless the search asks for one
   `folder`.
5. It stops at `searchPage` found, after `searchScan` visited, or after `searchMs`; the cursor is the
   last visited, `null` at the end, so a page can come back short, with a cursor to go on. The time
   is checked inside every step: counting the indexes (one not counted in time is not walked),
   reading them, and each filter on a listing. A listing the time cuts short is not visited, and the
   next page starts at it; the first of a page always is, so every page moves on. So `searchMs` is
   not a hard top: the first listing is visited whatever the time, and a query SQLite is running
   ends before the time is checked again.

A search that cannot be read is a 400 with `why`: a parameter it does not take, or one given twice
or not as it takes it (`q` at most 10 words of at most 32 characters, with no NUL; a place or a date
one; any other field's list 1 to 16 different answers, one given twice counted once); a market the
shapes do not hold; a field the market does not ask, one that is text, a photo or a link, which are
read, not matched, or a field without `market`; an answer that does not fit, in `checkAnswer`'s words;
JSON that does not parse; words for `where` that name no town.

### Place names

Its place file, `index/places.sqlite`, names places: a place's name becomes a place, and a place
gets a caption. It is built from GeoNames' files ([Its place names](#its-place-names) says when) and
opened read-only, and it is the only one asked, so the words typed and a place's point never leave
the index.

| In the file | From GeoNames |
|---|---|
| Each town | Each populated place and city section in `cities500`, GeoNames' file of places of more than 500 people and of seats of government down to its fourth level, however small, but those no longer there: abandoned, historical or destroyed |
| Its size | A band by how many live there, below, which gives its radius |
| Its context | Its district, state and country (`admin2Codes.txt`, `admin1CodesASCII.txt`, `countryInfo.txt`), each part once, and none that repeats its name |
| Its other names | Each of its other names, in any language or script, once |
| Its caption | Its name, then the first of what it stands within that is not its name: a section's city (the town with the most people within 30 km of it, in its country), its state, its country |

| People, from | Radius |
|---|---|
| 0 | 1 km |
| 10,000 | 2 km |
| 50,000 | 3 km |
| 200,000 | 5 km |
| 1,000,000 | 10 km |
| 5,000,000 | 20 km |

A name is found by its words, each compared folded: accents and every script's vowel signs aside,
case aside, a Greek word's last sigma as σ, split at anything that is not a letter or a digit. A
town matches when each word typed starts a word of one of its names, its own or another, or of its
name and context together. Fewer than 2 letters or digits, all the words together, or more than 100
characters find nothing. The first 8 come back, in this order:

1. a name holding every word, before a match that needs the context;
2. a town of 200,000 people or more;
3. the name that matched typed whole; a town whose own name holds every word is matched by its
   own, even when another of its names is what was typed whole;
4. its own name before another;
5. then by band, by how many live there, by name and by context.

The name shown is the one that matched; of a town's other names that match, the one closest to what
was typed, so "ciudad de mexico" shows Ciudad de México.

A place's caption is a town's: of the 8 towns nearest its point, rounded to two decimals, within 30
degrees of arc (about 3,336 km), nearest first, the first whose radius times 5 reaches the place's,
so a city names a wide place and a village a small one; else the nearest. A place with no town that
near, far out at sea or deep in Antarctica, has none.

Each runs on the index's own thread, bounded by how the file is laid out:

- **Finding:** the file numbers its towns biggest first, and its text search lists each start of 1
  to 4 letters as a word of its own, so a question reads the first 8 of a few lists, never every
  town a short start matches; a question of 3 or more different words reads only names and contexts
  of that many words or more. It also reads every name that is, whole, a run of the words typed,
  with every namesake of each, and keeps the first 8 of each: the question's 100 characters bound
  how many runs it holds.
- **A caption:** the towns' points are kept in a quadtree, searched nearest first, so it reads the
  squares near the point and the towns in the few smallest, however far the nearest town is.

| Request | What it asks the place file | Slowest measured |
|---|---|---|
| `GET /v1/places?q=` | One find | 8 ms |
| `GET /v1/listings` with `where` by name | One find, before the page | 8 ms |
| A page of `GET /v1/listings` | A caption for `where`, before the search, and one for each place of the up to `searchPage` listings it shows, each place once, within `searchMs`. At the pinned shapes a listing holds one place at most, so 21 at most | 22 ms, 1 a caption |
| `GET /v1/listings/<folder id>/<listing id>` | A caption for each of its places | 1 ms a place |
| `GET /` | Nothing: read at start | 0 |

Measured on the file in [Its place names](#its-place-names), on one core, each question the best of
3 runs: finding over every start of 1, 2 and 3 letters, the commonest of 4 and 5, pairs and triples
of one-letter words, 4,000 random mixes of common starts up to 100 characters, and questions
filled with the commonest whole names; a caption over
every point of a 1 degree grid, and 40,000 more points, at random and near towns; a page of 21
captions at the 21 slowest points of the grid, 20 times. The slowest captions are for points far
out at sea.

### Places listings are in

A place picker's suggestions: the names of the places listed listings are in, a list for each market
and one for every market, given at `GET /v1/places/listed` and suggested by each search page's place
field as a person types ([Its pages](#its-pages)). Each place of a listing is named once, when the
listing is first seen listed, by the name a person would type:

1. Of the 8 towns nearest it, as a caption finds them, and of what each one's caption says it
   stands within (a section's city, a town's state or country), the biggest name that, given as
   `where`, finds a town of that very name whose place meets the listing's: so a place in
   Burgwallen-Oost is named Amsterdam, and none is named by a state, whose name finds a town of
   another name;
2. else its caption, where `where` finds by it a place that meets the listing's: so a town that
   shares its name with a bigger one, Monterrey in Chiapas, is "Monterrey, Chiapas";
3. else nothing, as for a place far from every town.

So each name, searched for, finds the listing it came from, as it was named. A list is its
`placeNames` names with the most listings, in alphabetical order. The names are kept in memory, by
entry id, and brought up to date after each count, only when the file changed since: what is no
longer listed goes, and what is newly listed is named, in turns of about 50 ms with requests
answered between. Measured on 1,047 listings with the place file in [Its place names](#its-place-names),
naming them all took about 1 s; they gave 106 names, which a page holds in 1.7 KB.

After them the field suggests the world's cities, so a person finds their own by typing it, with
listings there or not: each town of the place file where at least `cityPeople` people live, given
at `GET /v1/places/cities`. Each is named by its own name where `where` finds that very town by it,
else by its caption where that does, so the Valencia in Spain is "Valencia, Spain", since
"Valencia" finds the bigger one in Venezuela; else it is left out. They come from the place file
alone, which never changes while it is open, so they are named once, after the listings at the
first count after a start, in the same turns, and given once every one is. A page's field holds the
places listings are in, then the cities not among them, each in alphabetical order, as a browser
suggests them in the order given. Measured on the same file: 1,210 towns of 500,000 people or more
gave 1,209 names, one left out, in about 0.6 s, which a page holds in 19.6 KB.

### Reviews, reports and connections

Each is an entry in its writer's folder, counted again when its path is, as a listing is. Everything
is counted by profile id. Its **writer** is its folder's profile id while the folder counts, so a
hundred folders that show one profile id are one writer. What it is **about** is a profile id: its
subject's, when the subject gives one; when the subject gives a folder, the first profile id that
folder has a [link](#links) with here. Till that folder has one, the entry waits on it, held and
shown, and counts toward nothing.

A review or a report counts when each of these holds, in this order; if one does not, `why` is the
first that does not:

| `why` | What does not hold | Review | Report |
|---|---|---|---|
| `folder` | Its folder counts | yes | yes |
| `people` | Its folder is a market profile, not People | yes | yes |
| `locked` | It is not locked | yes | yes |
| `fits` | The shapes' `checkEntry` says it fits as an entry of its folder's label, its handshake's shape included; if not, `says` holds its words | yes | yes |
| `score` | It gives a score | yes | |
| `subject` | It is about a profile id | yes | yes |
| `self` | That profile id is not its writer's, and its subject is not its own folder | yes | yes |
| `latest` | It is its writer's newest of its kind about that profile id, by its time, then its id, from any folder of the writer's, among those that pass the checks above: a newer one that fails them does not replace an older one | yes | yes |
| `handshake` | It carries a [handshake](#the-handshake) that holds; if not, `says` says which part does not | yes | yes |
| `market` | A review: the profile it is about is in its writer's market, by the label of the handshake's link. A report needs a market label in the shapes' list of all labels on that link | yes | yes |
| `listing` | Its listing, if it names one, is in its own folder or in the folder that gave the handshake. It need not still exist, so a listing deleted after the deal keeps its reviews | yes | |

Only a writer's newest of a kind about a profile id is judged past `latest`, so if it does not
count, their older one does not either. So one handshake stands behind one review and one report
about each profile id its giver's folder has a link with: it names one receiver, and only the newest
of each kind about a profile id counts. A folder that counted with two gives one of each about each.

A connection counts when each of these holds; the last is read when it is shown, so neither side's
change walks the other's:

| `why` | What does not hold |
|---|---|
| `folder` | Its folder counts |
| `locked` | It is not locked |
| `fits` | `checkEntry` says it fits: a connection fits only in People |
| `subject` | It is about a profile id |
| `self` | That profile id is not its writer's, and its subject is not its own folder |
| `latest` | It is its writer's newest connection about that profile id, among those that pass the checks above |
| `back` | That profile id's newest connection about its writer gets this far too |

So a connection counts only between two People profiles whose folders count, each holding one about
the other: either side deletes theirs, and both stop counting. A face check is enough, since any
verification proof that counts makes a folder count.

**What waits, and what is judged again.** An entry waits on one folder: the folder its subject
names, while it has no link, or the giver of the handshake a writer's newest carries, while the giver
has no link to the profile id it is about. When a folder gets a link, what waits on it is judged
again; nothing is found by walking. When a folder's own count changes whether it counts, its profile
id or its label, its own reviews, reports and connections are queued, in its count's transaction, to
be judged again from what is held, as its listings are worked out again, and so is every one when
`SHAPES` changes. Judging reads the shapes' check and the handshake, about 1.5 ms an entry that
carries one, so it runs in transactions of about 50 ms each, with requests answered between, those
at a count's paths right after it; what is not judged yet stays queued, so a stop loses nothing, and
till it is judged an entry shows what it said before. Reports about a profile id are kept as a
count; each is shown in its writer's folder.

### The handshake

Signed text, as the shapes write it: `{ v, folder, time, handshake }`, the giver's folder and whom it
is for, signed by the main key of the folder it names, so the folder id is the key that checks it. A
review or a report carries the one its subject gave its writer. It holds for an entry when each of
these holds:

- `checkEntry` passed it: its shape, a main key's signature in length, for someone other than its
  giver, and, where the subject is a folder, given by that folder.
- It is for the entry's writer: `{ folder }` the entry's own folder, or `{ profileId }` its writer's
  profile id.
- Its signature checks, by keys' `checkMain`, under the folder id its text names: checked once for
  each entry (about 6 ms), before its count's transaction, whether the entry fits or not, and kept.
- That folder has a [link](#links) here to the profile id the entry is about.

Nothing else: no key list, no key's end and no date, since a main key never changes or ends. If one
does not hold, `says` names the first: `it carries none`, `it is for someone else`, `its signature
does not check`, or `its folder has no link here to that profile id`. Only the last waits, till that
folder gets the link.

### Links

A link is a folder and a profile id it has counted with here, with that profile id's label, made the
first time the folder counts with it, in the order made. It is what ties a handshake to a profile id,
since a handshake names only its giver's folder. A link stays because what was said stays said:
without it, deleting a folder would stop every review and report about its person from counting,
since their handshakes reach a profile id only through that folder.

- **Kept while its folder counts with that profile id.** Once it does not, whatever stopped it (a
  delete, a proof gone, a host no longer read), the folder's count writes when; counting with it
  again clears that.
- **Then kept while a review or a report hangs on it**: one held here whose handshake that folder
  gave, about that profile id, counting or not, if the handshake's signature checks and it is the
  entry's own: for its folder, or for a profile id its folder has a link with. A forged handshake, or
  one copied from another's entry, keeps no link.
- **Then it goes**, `linkYears` after the folder last counted with it, once nothing hangs on it.
  A link that has ended keeps the time `linkYears` gave it then: a later change of that choice
  moves only the links that end after it.
- **Or it is dropped by hand.** Whoever runs the index can name a folder in `DROP_LINKS`. While that
  folder does not count, its links go after each count, whatever hangs on them, and what hung on
  them is judged again, as when a link's time comes. A folder that counts keeps its link.

It is found without a walk. A link that stops gets its time to go. At the end of a count that leaves
nothing touched, only the links whose time has come are read, by an index on that time: one that
something still hangs on, found by one lookup by folder and profile id, sleeps, its time cleared; the
others go. When the last review or report on a sleeping link goes, or stops naming it, its time is
set again. When a link goes, what hangs on it, what names its folder as subject, and its folder's
own are judged again.

### Removals

`lists/removed.json` is what this index no longer shows: `{ "removed": [<line>, …] }`, in the order
made, each line `{ date, reason, folder?, entry? }`, the day it was made (`YYYY-MM-DD`, in UTC) and
why, in a few words:

| The line names | What it does |
|---|---|
| A folder id and an entry id | That entry of that folder is never viewed, so a listing, a review, a report or a connection it holds is not shown and does not count |
| A folder id alone | Every entry of that folder goes, and it never counts, so it makes no new [link](#links) |
| Neither | Nothing here: it says that something no index holds, such as a host's file, was removed, or that a [link](#links) was dropped by hand |

Each folder, and each entry of a folder, is named once. It is read at the start, as the other lists
are, and what it names that is still held is counted again then, and goes at that count, from every
host; whatever a host serves of it later goes at the count that finds it. A folder's answer gives
its lines, `{ entry, date, reason }`, `entry` `null` for the whole folder, and one named alone says
`removed`. A removed folder's links follow the usual rule: kept while a review or a report about its
person hangs on one, so what was said about a scam stays said.

### First seen

For each verifier key and profile id, the time of the count that first found a proof of it that
holds: what a key's `until` needs, and what no host keeps. A proof made again, in a new entry, keeps
that time. It lasts while some folder shows a proof of that profile id under that key that holds. A
count that takes a proof away marks its time to check, in the same transaction; once a count leaves
nothing touched, each time marked that no folder shows any more goes, so a profile id that moves from
one folder to another in one pass keeps its time, and only what changed is read.

### Confidence, trust and voice

Confidence is how sure this index is that a profile is one real person. For each profile id, gather
the checks that count in all its counted folders. Take the highest confidence under each verifier
name. Multiply the chances they miss, in name order, and take what is left from 1. For example,
75 and 95 under one name give 95. Under two names they give 98.75, shown as 99.

Trust comes from connections and reports. Ratings come from reviews. Reviews never change trust.
A person's **voice** is confidence times trust times Judgment, each on a scale of 0 to 1. It weighs
a connection on People and, through a proof on a market profile, a review or report.

| On People | How a round works |
|---|---|
| Connections `c` | Add the voices of the people connected both ways. Only People with a fresh reports proof take part, on either end |
| Reports `r` | Take the total the device proved on People, divided by `reportUnit` |
| Trust | `(1 + c) / (2 + c + 3r)`. New while `c < 5` |
| Kept | The fraction of trust left after reports, `(2 + c) / (2 + c + 3r)` |
| Judgment | For the people connected both ways, add what each kept to 1 for the good, and three times what each lost to 0 for the bad. Divide the good by the sum of both. With no connections, 1 |

Each round starts with everyone's previous trust and Judgment, both 1 at the start of the first.
It works out everyone's voice, connections and kept, then everyone's next trust and Judgment.
`settle` in `src/trust.ts` visits people and their neighbours in profile id order. It stops when
no trust or Judgment would move by more than `tolerance`. Trust, voice and Judgment show from
0 to 100 to the nearest 5, halves up, each first rounded to six decimals, so a half that floating
point leaves a hair short still rounds up. Connections use the full voices.

### The two signed lists and the proofs

The index never needs to know which market profiles go with which People profile. A person's device
takes each list whole, checks it with `readList` and the public index key, and proves from it using
the person's seed. The [indexes standard](https://github.com/foundationforest/standards/blob/main/indexes/README.md)
gives the bytes and the checks.

1. **Reports list.** A writer's market profile shares its voice equally among the reports by it
   that count. Add the shares on each market profile id in report entry id order, then round the sum
   to whole hundredths, halves up. The one number on its line is that many hundredths, even 0.
   A report can still count by its link after its subject's folder goes. A profile id with no line
   contributes 0. The signing names `people` and every market label there has ever been, in the
   shapes' `labels.json` order.
2. **Reports proof.** The device adds the reports on all those labels without showing the split.
   It puts the proof at `proof/reports/<index key>` on People. This is how a report about a market
   profile reaches a person's trust.
3. **Trust list.** One line for each People profile id in the settled numbers. Its three whole
   numbers, in order, are trust and voice as shown, then New (1 for yes, 0 for no).
4. **Trust proof.** The device copies those three numbers from `people` to each market profile
   at `proof/trust/<index key>` without naming the People profile id. A writer's voice there is
   the copied voice divided by 100. Each market profile keeps its own confidence from its checks.

**The first count** can sign two empty lists. With no proof that passed its check, the profile
has no trust, voice or tag. It is Outdated only while it holds a checked proof past its last day
and has no fresh one that counts.
A device can already prove a total of 0 from an empty reports list. With confidence 75 and no
connections, that gives trust 50, Judgment 100 and voice 40, New. Copied to a market profile,
that voice gives a single report a weight of 0.4. Its subject's device can prove 40 hundredths
on People. With the same checks and no connections, the subject then shows trust 30 and voice 25.

**One signing for everyone.** Each list is signed by `listBytes` after the first count, when its
lines or labels change, and after `signDays` unchanged; a change of `proofDays` shows from the next
signing. A download gets the bytes already
signed. A proof carries its signing. Signing again leaves the previous proof good through its own
last day. If the list stayed the same the device can put the newer signing in the entry without
making the proof again.

**Reading back.** The index checks the current entry with `checkReportsProof` or `checkTrustProof`,
giving the folder, its label, the profile id from its verification and the entry's path and body.
It keeps the answer. A proof counts from its signing's time through that time plus its signed
`days` of 24 hours, including the last ms. Of the current proofs that count for one profile id
it uses the newest signing, breaking a tie by the greater entry id. Removing one can leave an
earlier one in use. Entry time alone never refreshes a proof. When the index key changes,
the index revisits the proof paths for the old and new keys. When the shapes add a market label,
it checks trust proofs waiting on that label again.

| `why` on an index proof | What happened |
|---|---|
| `key`, `folder`, `locked` | Another index key, a folder that does not count, or a locked entry |
| `label` | A reports proof outside People or a trust proof outside a known market role |
| `pending`, `proof`, `version` | Waiting for the check, it failed, or the version is unknown |
| `from`, `numbers` | A trust proof copied from somewhere other than People, or numbers outside the steps and ranges above |
| `future`, `outdated` | Before the signing's time or past its last day |

### Ratings

Inside one market, each review that counts gives its subject a score from 1 to 10. Both profiles
must count there. One writer profile id gives one score to a subject. Weight it by the writer's
voice in its fresh trust proof. A writer with no voice adds nothing, even to the count. Divide the
weighted sum by the weights to give the rating, shown to one decimal. The first successful
calculation started after a writer's proof expires drops that voice from reviews and reports
alike. The entries and their checks stay.

**Top rated** sorts by `searchOrder`. Add one more score, the market's weighted average with
weight `marketWeight`, before dividing. This affects only the order. An unrated profile sorts at
the average, and a market with no scores sorts newest first. The number is kept to nine decimals,
so two that are equal tie and sort newest first, as a profile rated at the average and an unrated
one.

### When the numbers change

After counting, a worker reads the file and works out the numbers when their inputs change.
It also runs when a proof comes due or a signing needs renewing, even on a quiet host. It sends
answers at most 500 at a time, with turns for requests. One transaction makes the new numbers,
ratings, Top rated order and signed lists current together. Until then, requests get the last
publication. A profile's own proof expires at once. The profile shows Outdated and its trust and
voice go to `null`. Its confidence and any rating stay.

Each calculation uses the proofs fresh at its start. If one expires while the worker runs, the
index still publishes the result and leaves work for the next count. A stop before publication
leaves the previous answers in place. If `settle` hits `maxRounds` still moving, `GET /` says
`settled: false`. Nothing new is published. Changed inputs can start another calculation.

**What settling costs.** Each round visits every person and goes through their connections
for voices and Judgment. In three runs on Node 24 on two CPUs, with ten neighbours apiece,
confidence 75 and reports of 0.4 on every twentieth person, the median for ten rounds was 83 ms
at 10,000 People profile ids and 849 ms at 100,000. Loopback requests to `GET /` finished during
every run. These times are for `settle` alone. At a million, an estimate for twenty rounds is
20 million visits to people and 400 million contributions from neighbours. The seven number arrays
alone take about 56 MB, before the people, connections, maps and results.

**What signing costs.** On Node 24 on an AMD EPYC 9V74, one run of `listBytes` on prepared
lines, with 24 labels for reports, took the following times. The worker signs one list at a time
and only the lists due.

| Lines per list | Trust | Reports |
|---|---|---|
| 10,000 | 8.4 s | 5.1 s |
| 100,000 | 74.3 s | 50.5 s |

### Its pages

A person with a browser gets two pages, which `src/pages.ts` draws from the answers the JSON routes
give to the same question, so a page shows nothing its JSON does not:

| Page | Drawn from | What it shows |
|---|---|---|
| `/listings?<filters>`, and `/` to a request whose `accept` names `text/html` | `GET /v1/listings`, `GET /v1/markets`, `GET /v1/places/listed`, `GET /v1/places/cities` | On top, one row: the Forest mark, a search bar for words (`q`) and the place (`where`), on a laptop a pill with its name, Anywhere till one is set, then Open the app; on a phone a round pin, filled while a place is set, and Open the app at the end of the page instead. The place's field suggests, as a person types, the [places listings are in](#places-listings-are-in), in the market chosen or in all, then the world's cities. With nothing asked, a tile for each market that lists something, with how many listings, then the 8 newest, 6 on a phone, and See all: the newest across markets (`order=newest`). With a filter, the market chosen as the page's heading, a menu that opens to Everything and each market that lists something, or Everything across markets; under a market, the line its shape gives for what it is (`summary`); offers or requests (the one chosen, chosen again, gives both), and in one market Top rated, unless Newest is asked (`order=newest`), as its JSON link says. Then a page of results, and More while the answer gives a cursor |
| `/listings/<folder id>/<listing id>` | `GET /v1/listings/<folder id>/<listing id>`, `GET /v1/profiles/<profile id>/reviews` | The way back to its market, with its market's square; the listing, with its first price on top, then Request for a request, its first place and its date; its person's confidence, rating and trust, reports when any count, and the reviews about them that count; one not listed says why; and Tell Forest, a mail to `support@forest.foundation` naming it by its folder id and id, as the app's does |

- **Words.** An answer reads as the shapes' `wording/read.mts` reads it, a place by its caption and
  a market by its name in words; a listing with no title shows the start of its description. A
  result shows its market's icon on its market's colour, never a photo, which is the original file
  at the person's host and heavy on a phone twenty at a time; its title with its first price; and,
  of what it has, Request for a request, its market where none is chosen, its person's rating and
  its first place's caption, a dot between two parts only where both sit on one line. A filter left
  empty is not given. Till this index has published its first numbers, a market lists Newest. A
  search it refuses says so in one line, alone: a place it does not know as such, any other with the
  API's `why` beneath it.
- **A page fills itself.** A page of the JSON can come back short, even empty, with a cursor
  ([Search](#search), step 5), as it does on listings not read from the disk for a while. A search
  page reads on from each cursor, as the JSON's next page would, till it holds `searchPage` (the
  front, the 8 it shows) or the end, at most 10 reads, and its More goes on from the last cursor
  read. Its JSON link is the first read.
- **A stranger's text stays text.** Every string from an entry is escaped, in text and in
  attributes. A contact is never a link, and a link answer is one only when it is http or https,
  with `rel="nofollow noopener noreferrer"`.
- **No script, no cookie, nothing from another site** but a listing's photos, on its own page,
  which the browser fetches from its folder's hosts as `files[].urls` names them. Each page is sent
  with a content security policy that allows no script, styles and the font only from the index,
  images from the index, its tab icons, and from any https origin, since a host may answer a file with a redirect to its storage elsewhere, and from a
  listed host that is not https, and forms only to itself; and with `referrer-policy: no-referrer`,
  so neither a host nor a linked site learns what was searched.
- **The look** is the Forest app's, `src/pages.css`, light or dark as the device says, with the
  banner on top of every page while `NOTICE` is set. Each market has one of eight colours, the
  app's, and a market it does not name gets one from its name, by the app's rule: deep, with cream
  text, for its tile and every square of its listings, offers and requests alike, since Request on a
  result's line says which; light, with green text, for a person's disc.
  Each market's icon is the one its shape names, and a person is drawn as the app draws them: one of seven animals, picked from their folder id, or
  a review's writer from their profile id, by the app's rule. Icons are Phosphor's, from
  `@phosphor-icons/core` (MIT), read at start and drawn inline; a name it lacks is drawn as `tag`. The
  font is Figtree, from `@fontsource-variable/figtree`, under the SIL Open Font License. The tab
  icon is the Forest mark, `src/icon.svg` and `src/icon-180.png`, the files forest.foundation serves.
  The footer is one quiet line: About, this README, and the place names' credit, as GeoNames'
  license asks: its source, its license, and that they were adapted; on a phone a search page puts
  Open the app above it. Each page names its JSON in its head (`<link rel="alternate"
  type="application/json">`), for a reader that asks, not on the page.

### What it keeps

One SQLite file of its own, `DATA_DIR/index/index.sqlite`, twenty-seven tables, each column here in
backticks. Nothing else in `DATA_DIR` is touched; `secure_delete` overwrites what it deletes. A copy
of the file taken with its journal at one moment, as a snapshot of the volume takes them, opens; the
file copied alone while it writes may not. Its layout grows: a later step adds its tables at the
end, and a file from before moves up on open, keeping what it holds, first seen included. A file
with tables and no layout of its own, or a newer index's, is refused and left as it is; the shapes
and its choices are loaded before the file is opened, so one that cannot be had leaves it as it was.

| Table | What | For how long |
|---|---|---|
| `hosts` | Each host it reads (`host`): how far into its feed (`cursor`), the paths that cursor was read for (`paths`), when a pass last reached its end (`read`) and at which cursor (`ended`), and why the last stopped short (`failed`) | While listed |
| `entries` | Each entry kept, as the host served it (`bytes`), from which `host`, with its `id`, `folder`, `path` and `time`, and that host's cursor after the page that served it (`cursor`) | Till its count drops it, or its host leaves the list |
| `seen` | [First seen](#first-seen), in the order each was made (`n`): its verifier `key`, the profile id (`profile_id`) and the time (`first`) | While some folder shows a proof of it that holds |
| `folders` | Each folder it holds an entry of (`folder`): whether it `counts`, and if not `why`; its `profile_id` when it counts; its current profile entry's id (`profile`), `time`, `label` and `hosts`; how many listings are `listed`, what it holds that does not count yet, with why (`ignored`); and when one ahead of the clock comes due (`due`) | While it holds an entry of the folder |
| `proofs` | Each current verification proof of a folder (`folder`, `path`): its entry's id (`entry`) and `time`, the `label` it was checked for, the check's answer (`checked`), its `name` and `profile_id`, its first seen (`seen`), and `why` it does not count | While current |
| `touched` | Each folder to count again whole (`folder`) | Till it is counted |
| `counted_with` | The verifier list the folders were last counted with (`verifiers`) | Till the list changes |
| `touched_at` | Each path of a folder to count again (`folder`, `path`) | Till it is counted |
| `listings` | Each current listing of a folder (`folder`, `id`): its entry's id (`entry`) and `time`, its place in newest-first order while listed (`n`), the `market`, `role` and `side` its folder's label names, whether it is `listed`, and if not `why`, with the shapes' words where it does not fit (`says`) | While its entry is current |
| `words` | The words of each listed listing, under its place in newest-first order: its text answers as written but its contact, and its choices in the shapes' words (`text`), held as SQLite's full-text index of every three characters, from which the words can be pieced together again, as the entry holds them whole | While listed |
| `filters` | Each filter value a listed listing answers to (`filter`), under its place in newest-first order (`n`): its market and side, its side, its folder, each choice, the grid cells around each place, the weeks of each date | While listed |
| `tally` | How many listings are `listed` in each `market` and `side` | While one is |
| `shaped_with` | The shapes' commit (`shapes`) and the grid (`cells`) the listings are worked out with; while a move is worked out, where the listings still to work out again end (`at`), and the commits they, or reviews, reports and connections still to judge again, were worked out with (`before`) | Till they move |
| `feedback` | Each current review, report and connection of a folder (`folder`, `path`): its `kind`, its entry's id (`entry`) and `time`; its folder's profile id while the folder counts (`writer`); the `subject` as given, and the folder it names (`named`); the profile id it is `about`; its `listing`, as its folder id and id; the folder that gave its handshake, when the handshake checks and is the entry's own (`giver`), and whether its signature checks (`signed`); the folder it waits on (`waits`); whether it passes every check before latest (`ranked`), and is its writer's newest (`newest`); whether it `counts`, a connection on its side, and if not `why`, with the shapes' or the handshake's words (`says`) | While its entry is current |
| `links` | [Links](#links), in the order made (`n`): the `folder`, the profile id (`profile_id`) and its `label`; when the folder stopped counting with it (`ended`), and when it goes if nothing hangs on it then (`due`) | While its folder counts with it, then till `linkYears` have passed since and nothing hangs on it, or till it is dropped by hand |
| `reported` | How many reports count about each profile id (`profile_id`, `reports`) | While one does |
| `rejudge` | Each review, report or connection to judge again (`folder`, `path`): what it waited on changed, or its link went | Till it is judged |
| `relist` | Each listing to work out again (`folder`, `id`): whether its folder counts or its label changed, or its folder went | Till it is worked out |
| `judged_with` | The shapes' commit the reviews, reports and connections are judged with (`shapes`); while a move is judged, where those still to judge again end (`at`) | Till they move |
| `seen_check` | Each first-seen time to check (`key`, `profile_id`): a count took a proof of it away | Till a count leaves nothing touched |
| `totals` | How many `folders`, how many `counted` and how many profile `ids` they give | Updated with each folder |
| `index_proofs` | Each current index proof by `folder` and `path`, its `entry` and `time`, the folder's `label` and `profile_id`, the check's `answer`, `why` it cannot count, its `signing` time and when it `expires` | While current |
| `numbers` | Each `generation` and `profile_id`, the proof entry `chosen` and when it `expires`, `confidence`, `trust`, `voice`, `tag`, whether it is `people`, its `connections`, `reports` and `judgment` | Till replaced |
| `ratings` | Each `generation` and market `profile_id`, the rating's `value`, rater `count` and Top rated `score` | Till replaced |
| `top` | For each `generation` and `market`, listed listings by `score` and place `n` | Till replaced or no longer listed |
| `signed_lists` | Each `kind`, its signing's `time` and `days`, how many `lines`, the `digest` used to tell a change and the signed `bytes` | Till signed again or its key changes |
| `worked_out` | The current `generation`, public `key`, whether work waits (`dirty`), the last calculation's `time`, when another is `due`, how many `rounds` and whether they `settled` | Updated on each calculation |

Its place file, `index/places.sqlite`, is the image's, opened read-only: no question leaves anything
in it, nor in its own file.

A listing's body is read from `entries` when shown, never copied. The words index keeps its own
tables, `words_config`, `words_data`, `words_docsize` and `words_idx`; a listing's rows go from them
at once (FTS5's `secure-delete`), and a three-character piece no listing has any more goes when
SQLite next merges that part of the index.

**Reviews, reports and connections** are kept as their host served them, like every entry, and go when
their writer deletes them, or their folder or its host goes. What a person cannot remove here:

- a review or a report about them, since it is in its writer's folder;
- the handshake it carries, public in it, which shows who dealt with whom, and when;
- the [link](#links) it hangs on: their folder, and the profile id and label it counted with, kept
  while it counts with them, then till `linkYears` have passed since and nothing hangs on it.

Nothing they do later undoes a handshake once given: no key's end, no new start, no delete of the
folder. A deleted folder's own reviews, reports and connections go with it, and its connections stop
counting on both sides.

A host that leaves the list takes its entries with it, and the folders and paths they were at are
counted again. A change to the paths it keeps reads every host again from its start, each entry held
as if served then, and drops what it held at a path it no longer keeps.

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

A refusal says why in its own words, naming no network address and no URL a redirect gave.

## Its API

JSON except for the two signed lists and the [pages](#its-pages) with the four files they load, to GET
and HEAD, to anyone (`access-control-allow-origin: *` on the JSON and the lists). An id goes in the
path, so a link can name it. A page, and any other path outside `/v1/` asked with an `accept` that
names `text/html`, answers a page, its errors too. Times are ms since 1970. Errors are `{ error }`: 400 `bad_request` (a search's and the place
picker's with `why`, the parameter and what it takes), 404 `unknown` (a route, or an id it holds
nothing of), 405 `method`, and 500 `failed`, logged with its route and never the id, the search or
the place's name asked.

The two lists and Top rated give 503 `not_ready` only before the first publication under this
index key. `GET /` shows `numbers` as `{ time, settled, rounds }` for
the last calculation and each signing as `{ time, days, lines }`, each `null` until there is one.

A listing's `by` is `{ confidence, trust, voice, tag, rating }`. Each unknown is `null`. The
`tag` is `"new"`, `"outdated"` (trust and voice both `null`) or `null`. A rating is
`{ value, count }`, the score to one decimal and how many writers weighed in, or `null` with
none. People show the sum of connected voices, the proved weight of reports and Judgment too.
An `<index proof>` is `{ kind, key, entry, time, signingTime, days, total, labels, from, numbers,
counts, used, why }`. A reports proof gives `total` in hundredths and `labels`, a trust proof
`from` and `numbers`. The other fields of the two are `null`. A proof can count and another
be the one used, as [the two signed lists](#the-two-signed-lists-and-the-proofs) explain.

A page of feedback newest first takes `after`, the `cursor` a page gave, `<time>.<entry id>`,
and gives `null` at the end; it shows each writer once, at their newest. A review, a report or a
connection, `<said>`, is `{ folder, path, kind, entry, time, writer, subject, about, listing, giver,
counts, why, says, body }`: `writer` its folder's profile id while the folder counts, `about` the
profile id it is about, `listing` `{ folder, id }`, `giver` the folder that gave its handshake, when
the handshake checks and is the entry's own ([Links](#links)), as
[Reviews, reports and connections](#reviews-reports-and-connections) works them out, and `body` as
held, `null` when locked, and without its `handshake` in the lists about a profile id or a listing,
where `giver` names its folder; a connection's `counts` and `why` take in `back`.

| Request | Answer |
|---|---|
| `GET /` | To a request whose `accept` names `text/html`, the search page, as `GET /listings`. Else `{ about, indexKey, numbers, signings: { reports, trust }, url, notice, hosts: [{ host, cursor, read, failed }], verifiers: [{ key, name, confidence, until? }], shapes, shapesMove, paths, remembers, readSeconds, removed, folders, counted, profileIds, listings, places: { credit, built, sources: [{ url, bytes, sha256, modified }], counts: { towns, countries, names, gone } } }`: `notice`, the words of the banner every page shows on top, `null` when there is none; its lists, and how many lines `lists/removed.json` holds; the shapes' commit the listings were worked out with, `null` while a move is worked out, and then `shapesMove`, `{ to, from }`, the commit it moves to and those some listings still come from; how far it read each host, how many folders it holds, how many count, how many profile ids they give, and how many listings are listed; `remembers`, the routes where what it remembers is published whole; and `places`, where its place names come from: the credit GeoNames' license asks for, when the file was built, each file it was built from with its bytes, SHA-256 and the time GeoNames gave it as its last change, how many towns, countries and other names it holds, and how many it left out as no longer there. `folders` is how many it has counted: one read and not counted yet answers `uncounted` at its own route |
| `GET /v1/reports` | `application/octet-stream`, the whole signed reports list |
| `GET /v1/trust` | `application/octet-stream`, the whole signed trust list |
| `GET /v1/folders/<folder id>` | `{ folder, counts, why, profileId, profile: { entry, time, label, hosts } \| null, proofs: [{ key, entry, time, name, profileId, seen, why }], indexProofs: [<index proof>], ignored: [{ entry, path, why }], listings: { listed, notListed: [{ id, entry, why, says }] }, removed: [{ entry, date, reason }] }`: a folder as [Which folders count](#which-folders-count) works it out, `why` `uncounted` and the rest empty between its read and its count, or `removed`, the rest empty, for one [removed](#removals) whole; its `removed` lines; `profileId` when it counts, and each proof's own; `ignored`, what it holds that does not count; how many of its listings are listed, and the first `folderListings` of the others, by id, with why |
| `GET /v1/folders/<folder id>/feedback?after=<path>` | `{ folder, feedback: [<said>], cursor }`: every review, report and connection the folder holds, each `body` whole, `feedbackPage` a page by path, after the path given; `cursor` the last path of a page, `null` at the end |
| `GET /v1/profiles/<profile id>` | `{ profileId, counts, folders: [{ folder, counts, why }], confidence, trust, voice, tag, rating, connections?, reports?, judgment? }`: every folder with a proof that counts and gives this profile id; it counts when one of them does |
| `GET /v1/profiles/<profile id>/reviews?after=<cursor>` | `{ profileId, reports, reviews: [<said>], cursor }`: how many reports about it count, and each writer's newest review about it, newest first, `feedbackPage` a page; none yet is an empty page |
| `GET /v1/profiles/<profile id>/connections?after=<cursor>` | `{ profileId, connections: [<said>], cursor }`: its newest connection about each profile id, newest first, `feedbackPage` a page |
| `GET /v1/seen?after=<n>` | `{ seen: [{ key, profileId, first }], cursor }`: [first seen](#first-seen), as `seen` keeps it, `seenPage` a page in its order, after the cursor given (0 when none); a page with none is the end |
| `GET /v1/links?after=<n>` | `{ links: [{ folder, profileId, label, ended }], cursor }`: each [link](#links) kept, `ended` `null` while its folder counts with it, `seenPage` a page in the order made, as `GET /v1/seen` pages |
| `GET /v1/removed?after=<n>` | `{ removed: [{ n, date, reason, folder, entry }], cursor }`: `lists/removed.json`'s lines, each with its place in it from 1 (`n`), `seenPage` a page after the cursor given (0 when none); a page with none is the end |
| `GET /v1/markets` | `{ shapes, shapesMove, markets: [{ name, summary, status, icon, roles: [{ role, listings }], offers, requests }] }`: each market the shapes hold, as their directory gives it, with how many of its listings are listed on each side |
| `GET /v1/listings?<filters>` | `{ order, where: { lat, lon, radiusKm, caption } \| null, listings: [<listing>], cursor }`: a page of a [search](#search), its filters `market`, `side`, `q`, `where`, `when`, `f.<field>` and `folder`, with `order` (`newest` by default, or `top` with `market`) and `after` (the cursor a page gave); `where`, the place searched, as given or as found by its name, with its caption |
| `GET /v1/listings/<folder id>/<listing id>` | `<listing>`: `{ folder, id, entry, time, label, market, role, side, profileId, by, listed, why, says, body, captions: { <field>: caption \| [captions] }, files: [{ sha256, type, size, urls }] }`, listed or not; `market`, `role` and `side` null where the label names no role the shapes hold, `profileId` its folder's when it counts, `body` null and `files` empty when locked; `captions`, by place field, its place's caption, or a list for a field of several, null where no town is near, and none when locked, when the label names no role or when the body does not fit; and `urls` where each file is fetched, one a host its folder names that this index reads |
| `GET /v1/listings/<folder id>/<listing id>/reviews?after=<cursor>` | `{ folder, id, reviews: [<said>], cursor }`: the reviews that name this listing among each writer's newest about each profile id, so one replaced by a newer review elsewhere no longer shows here; newest first, `feedbackPage` a page, whether the listing is held or not |
| `GET /v1/places?q=<words>` | `{ places: [{ name, context, caption, country, lat, lon, radiusKm }] }`: up to 8 towns found for these words, best first, as [Place names](#place-names) finds them, for a place picker: the name that matched, its context, its caption, its country in two letters, and its place, `lat` and `lon` in decimal text as the shapes write them; none for fewer than 2 letters, more than 100 characters or no match. `q` given once, and nothing else |
| `GET /v1/places/listed?market=<market>` | `{ market, places: [<name>] }`: the [places listings are in](#places-listings-are-in), in one market, or in every market with no `market`, `placeNames` names at most, in alphabetical order, as the place picker suggests them; `market` once, and nothing else |
| `GET /v1/places/cities` | `{ people, cities: [<name>] }`: the cities the place picker suggests after the [places listings are in](#places-listings-are-in), each town where at least `people` (`cityPeople`) live, by the name that finds it, in alphabetical order; none till every one is named after a start; nothing asked |
| `GET /listings?<filters>` | The search page, `text/html`, from `GET /v1/listings` with the same filters, each left empty not given, and in one market `order=top` unless an order is asked, filled from the next cursors while short: a 400 says so in plain words, with its `why` beneath but for a place it does not know |
| `GET /listings/<folder id>/<listing id>?after=<cursor>` | A listing's page, `text/html`, from `GET /v1/listings/<folder id>/<listing id>`, with its person's reviews from `GET /v1/profiles/<profile id>/reviews?after=<cursor>`; 404 for one it does not hold |
| `GET /pages.css` | The pages' stylesheet |
| `GET /figtree.woff2` | The pages' font |
| `GET /icon.svg` | The pages' tab icon, the Forest mark, as forest.foundation serves it |
| `GET /icon-180.png` | The pages' home screen icon, as forest.foundation serves it |

## How we run it

It runs at `https://index.forest.foundation`, built from `main` each time it changes, its file at
`DATA_DIR/index/index.sqlite`. This section is what it is set to.

### Its choices

How much to read, show and keep is in `src/choices.ts`.

| Choice | In `choices.ts` | Here |
|---|---|---|
| Time for a fetch, its body included | `fetchSeconds` | 60 seconds |
| Bytes an answer may hold | `fetchBytes` | 16,777,216: a host's page past this ends that host's read for the pass |
| Redirects a fetch follows | `redirects` | 3 |
| Pages a pass reads from one host | `pages` | 10, 10,000 entries at the foundation's host's page size |
| Rows a page of `GET /v1/seen` | `seenPage` | 1,000 |
| Listings a page of search finds at most | `searchPage` | 20 |
| Listings a search visits at most a page | `searchScan` | 2,000 |
| Time a search takes at most a page | `searchMs` | 100 ms |
| Side of a grid cell of the place index | `cellDegrees` | 0.5 degrees of latitude and of longitude, about 55 km north to south; one that does not divide 360 stops the start |
| Names of places a list of the place picker's suggestions gives at most, those with the most listings | `placeNames` | 200 |
| People at least in each city the place picker suggests after them | `cityPeople` | 500,000: 1,209 names, 19.6 KB a page |
| Listings not listed a folder's answer shows | `folderListings` | 1,000 |
| Reviews, reports or connections a page of their routes | `feedbackPage` | 20 |
| Days a proof counts from a signing | `proofDays` | 30 |
| Days between signings of an unchanged list | `signDays` | 15 |
| Years a link is kept once its folder no longer counts with its profile id and nothing hangs on it | `linkYears` | 5, as calendar years in UTC |

The numbers are in `src/trust.ts`.

| Choice | In `trust.ts` | Here |
|---|---|---|
| Weight of a report against a connection of the same voice | `reportWeight` | 3 |
| New while connected voices add up to less than | `newUntil` | 5 |
| Steps of trust, voice and Judgment as shown | `roundTo` | 5 |
| Units to one report of weight 1 | `reportUnit` | 100 |
| Weight of the market average in Top rated | `marketWeight` | 1 |
| Largest move of a settled round | `tolerance` | 0.000000001 |
| Rounds before giving up | `maxRounds` | 10,000 |

### Its place names

`npm run places` builds `index/places.sqlite` from GeoNames' four files at
`https://download.geonames.org/export/dump/`, about 16.5 MB, checks it with the index's own code
(`scripts/checks.ts`), and keeps it only if every check passes. The image does the same in a stage of
its own, so a check that fails fails the image: about 30 seconds and 750 MB of memory, for a file of
about 190 MB. The names are as of that stage's build, which a builder that keeps its cache reuses
until one of the three files it copies changes; `GET /` dates it and each file it was built from.

| Choice | In `places.ts` | Here |
|---|---|---|
| Towns a question gives at most | `MAX` | 8 |
| Letters and digits a question holds at least, all its words together | `MIN_LETTERS` | 2 |
| Characters a question holds at most | `MAX_LENGTH` | 100 |
| Kilometres within which a section's city is | `NEAR_KM` | 30 |
| Kilometres within which a caption's town is | `FAR_KM` | 3,336, 30 degrees of arc |

### Its shapes

`SHAPES`, at the repo root, holds the commit of the shapes it reads; `standard.sh` fetches them into
`shapes/` and builds their package, and `GET /` shows the commit the running copy reads.

### Its lists

- **Hosts:** `https://host.forest.foundation`.
- **Verifier keys:** the foundation's verifier's three, each under the name
  `verifier.forest.foundation`, none with an `until`: its face key `26ef9ff0…2496`, at 75; its ID
  key `43af7181…ee01`, at 95; and its strong key `5e13f885…5d19`, at 99. And a fourth, of test
  people the foundation made up, under the name `Forest test people, not real`, no `until`:
  `a6a7b8ae…442d`, at 75. Each of their listings' titles, and each of their reviews, ends " (test)". At 75
  their reviews weigh as a face-checked person's would. Removing its line stops all of them counting
  at once.
- **Removals:** whoever removes something at the foundation's host adds the same removal to
  `lists/removed.json` by pull request: an entry as its folder id and entry id, a profile entry
  (which takes its folder) as its folder id alone, and a file or a conversation as a line with
  neither, since naming one would show it again. Once merged, this index starts again from `main`
  and drops what the line names.
- **Links dropped by hand:** only on a request the law backs, as our privacy notice says (a court
  order, unlawful content, a danger to the person, or a child), and only after the folder is
  deleted. We name the folder in `DROP_LINKS`, which is kept outside the repo, and add a line to
  `lists/removed.json` with the day and the reason and no id.

### Settings

Set `INDEX_SECRET` once outside the repo. Keep it across starts. Of the key, the file holds only its public part. A change of key drops those lists, and proofs at the old key stop
counting. Devices need proofs under the new key.

| Variable | Default | What |
|---|---|---|
| `INDEX_SECRET` | required | 32 random bytes in 64 lowercase hex characters for the Ed25519 index key |
| `PUBLIC_URL` | required | Where it is reached, an https origin and nothing more, shown at `GET /` |
| `DATA_DIR` | `./data` | Its file goes in `index/` inside it |
| `PORT` | `8080` | A port, from 1 to 65535 |
| `READ_SECONDS` | `30` | Seconds from the end of one pass to the start of the next |
| `DROP_LINKS` | none | Folder ids, spaces between: the links of each go while it does not count ([Links](#links)) |
| `NOTICE` | none | The banner, one line every page shows on top, and `GET /` gives as `notice`: its words live only here, never in the code |

### The image and the commands

One replica, never more, since everything it keeps is in one SQLite file written by one process,
and a volume for `DATA_DIR`. `deploy/Dockerfile`, built from the repo root: the place file in a
stage of its own, then Node 24.23.0 and git, `standard.sh`, `npm ci --omit=dev`, the place file, and
`node src/main.ts`. Its build reaches mirror.gcr.io, Debian's packages, github.com, the npm registry
and download.geonames.org.

```
./standard.sh                     # from the repo root: the standard at STANDARD, the shapes at SHAPES
cd host && npm ci                 # the tests start the real host
cd ../index && npm ci             # the standard's packages and the shapes', linked from ../standard/ and ../shapes/
npm run check && npm test         # the tests build their place file from a small sample
npm run places                    # index/places.sqlite, from GeoNames
PUBLIC_URL=https://index.example npm start  # with INDEX_SECRET set
```

`test/` runs it on loopback against the real host and against hosts that lie, with real proofs,
listings in markets picked from the shapes by what they ask, and reviews, reports and connections
with real handshakes, signed lists and proofs back from the device over several passes, with and
without lines in `lists/removed.json`, with place names built from a small GeoNames sample served on
loopback, its pages with text written to become markup, and holds this README's tables and three of its promises to the code.

## Promises

- **A host can hold something back, but never make this index count something false.** Each entry
  is read with the standard's `readEntry` and viewed with `viewFolder`, and each proof under a key
  its list names is checked with `checkVerificationProof`, here, whatever a host says.
- **It has no hidden input.** Its answers come from what the hosts have served, the files in
  `lists/`, the shapes at the commit `GET /` names, GeoNames' place names as of the files `GET /`
  names, what it remembers, published whole at the routes `GET /` lists, and the time. One thing
  more can change what it remembers: a link dropped by hand, which `lists/removed.json` records
  with its day and its reason, and no id.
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
- The first profile id a folder has a link with, and a first-seen time, turn on when this index read
  and counted, so a stop between two pages can change either, as any other timing can; both are
  published.
- An entry dated ahead of the clock or one that waits stays till then, and each host's newest at a
  path stays: a listed host that lies can grow the file. It can slow it too, as can a writer who
  pays a host for that many entries. Each count of a folder reads and writes its whole list of what
  it ignores: with 100,000 entries that do not count, about 0.5 s a count, in pauses of about 20 ms.
  And the entries at one path are checked in one go: 40 profile entries dated ahead hold requests
  for about 0.25 s.
- With more than one listed host: an entry that stopped counting goes once its own host's feed has
  been read to its end, so when the profile entry that lists its key is on another host, one that
  failed or had more pages than a pass reads, it is gone here till its writer posts it again. The
  same for a key taken off a profile entry and put back later: what it wrote went at the first
  count, and an index started fresh would count it.
- A calculation holds the place and the profile id of every listing listed in memory at once.
- `when` compares a repeating date as the shapes do, in one week near the index's clock: two that
  only share a moment after a time zone changes its hour, later in the year, are not found till then.
- A host taken off the list takes the deletes it served with it, so another listed host that lies
  could show a deleted folder or listing again.
- It cannot tell that two profile ids are one person with two seeds, nor two roles of one seed: a
  person can review their own profile in another role of the same market, with a handshake they
  gave themselves.
- A handshake never runs out and cannot be taken back: once given, its receiver can review and
  report its giver at any later time.
- A review or a report shows its handshake at its folder's route, about 23,000 characters, so a
  page of 20 there is about 460 KB.
- The platform in front of it can log each request's network address and path, and with them the
  folder id or profile id asked about, and what a search asked.
- Checking runs in JavaScript on one core: about 6 ms a profile entry, 1.3 ms any other entry, 6 ms
  a handshake and 17 ms a verification proof, so a first read of a large host takes a while, and a new profile
  entry that changes its keys, `start` or hosts, which views its whole folder again, takes about 1.3
  s in a folder of 1,000 listings. A folder whose count changes whether it counts or its label works
  out its listings again, and one that changes either, or its profile id, judges again its own
  reviews, reports and connections, all from what is held.
- The [indexes standard](https://github.com/foundationforest/standards/blob/main/indexes/README.md) measured about 80 ms to check a reports proof for 24 labels and 17 ms to check a trust proof.
- When a folder gets or loses a link, what waits on it is queued in one write, about 4 ms for
  10,000. A folder's own reviews, reports and connections are judged after its count, about 50 ms at
  a time, so 10,000 with handshakes take 15 to 20 s to show what changed. Its listings follow the
  same way: when a folder of 2,000 starts or stops counting they take about 0.4 s to be worked out,
  and show as not listed meanwhile. What stays in the count's one transaction grows with the folder,
  a few thousandths of a ms a line: marking the paths a whole count puts and queueing a folder's
  listings are one write each, about 4 ms and 3 ms for 10,000, and the entries a count drops go one
  by one, about 34 ms for 10,000.
- After its lists change, its answers follow the old lists till the next count ends, while `GET /`
  shows the new ones at once.
- If its clock steps back, an entry it counted while up to ten minutes ahead keeps counting till its
  path is counted again.
- Newest uses the writer's own time, so writing a listing again moves it up.
- A listing's place within one millisecond is the index's own choice.
- Until the next publication, Top rated gives a new profile's listings a score of 0.
- A folder that fails every count holds back everyone's numbers. The worker waits for all folders to finish counting.
- Nobody checks whether a report is fair: it counts on its writer's word, once its handshake holds, weighed by their voice.
- A reporter who stops refreshing stops weighing down the one they reported.
- A writer can spend their full voice on reports from each of their market profiles.
- A tiny share can round to zero on the reports list.
- Two proofs in turn can take nearly 60 days to carry a change to a market profile.
- Unusual numbers copied together can suggest which profiles belong to one person.
- A signing has at most 1,048,575 lines, each 36 bytes for reports or 44 for trust, before framing and signing.
- An expired voice can still weigh on others until a calculation started after expiry publishes. Repeated failures can leave it there indefinitely.
- The worker holds the graph in memory. At the measured times, signing both lists at 100,000 lines each delays the next count by about 125 s.
- A word under three characters has no index of its own, so two-character words, common in Chinese
  and Japanese, find little alone; choices are searched in the shapes' words, which are English.
- A number, a price or spots has no index: it narrows what another filter finds.
- A search visits at most `searchScan` listings, or `searchMs`, a page, so a page can come back
  short, or empty, with a cursor; a page's length depends on how busy the index is, the listings and
  their order do not.
- A page shows a profile id once, and its other listings in the stretch that page walked do not come
  back on later pages: the `folder` filter lists them.
- A price filter keeps listings priced in another currency, and does not tell hourly from total: the
  shapes' `match` compares neither.
- A date filter's today is this index's day in UTC, not the searcher's.
- A market's counts are listings, not people: one person can raise them.
- A removal names one entry: an older entry at its path that a listed host still serves can count in
  its place.
- A line taken out of `lists/removed.json` brings back only what hosts serve after: what went is not
  read again.
- A removal reaches only this index: another index, or a host that did not remove it, can still show
  it.
- Its place names are GeoNames' as of the image's build, and GeoNames keeps no old files, so no one
  can fetch the same ones again: two copies tell whether they hold the same names by the SHA-256s
  `GET /` gives.
- It names the towns and city sections in GeoNames' `cities500`: most villages of 500 people or
  fewer, a street, a postcode or a region find nothing by their name, and a country's or a state's
  finds its towns by context.
- `where` by name takes the first town found, in the order of [Place names](#place-names), not
  always the biggest: `St. Petersburg` finds the one in Florida, whose own name it is, before
  Russia's, of which it is another name. The answer says which, and the place picker shows the
  others.
- A caption names a town near the place, not the place: one in the countryside takes the nearest
  town's name, and one past 30 degrees of arc from every town has none.
- Its pages are in English, the shapes' words.
- The place picker's names live in memory: after a start, it suggests fewer till the first count
  has named every listing listed, about 1 ms each, and no city till it has named them all, about
  0.6 s; and each count that changed the file reads every listed listing's entry id again.
- A list of the place picker's suggestions gives the `placeNames` places with the most listings,
  then the cities of `cityPeople` people or more: a place with fewer listings, or a smaller town, is
  found by typing its name, with no suggestion.
- A context names states and countries as GeoNames does, countries in English, whatever the language
  of the name typed.
- A browser suggests a place's name only as it is written: in Chrome "bogota" suggests no Bogotá,
  though searching it finds it.

## FAQ

**What does it remember that no host serves?** First seen for a key's `until` at `/v1/seen`,
the links that tie a handshake to a profile id after its folder goes at `/v1/links`, and the last
two signed lists at `/v1/reports` and `/v1/trust`. All four are public and named in `remembers`
at `GET /`. The secret signs the answers and never enters the math.

**Why is first seen kept by verifier key and profile id, and only while a folder shows it?** A
proof's bytes change each time it is made again, so kept by its bytes the table would grow with every
proof made; `until` is about who was verified, which the profile id says. Kept while a folder shows
it, it never grows past the profile ids its folders show, and names no folder.

**Why does a filter leave out listings that do not answer it?** The shapes' `match` lets an answer
left out match anything, and leaves hiding those to each index. Across markets, "near Lisbon" would
then bring every listing that names no place; so each filter keeps only listings that answer it.

**Why is an older entry kept while its host serves nothing newer at its path?** That host may be
the honest one. A stolen key can write something newer to one host while another host holds the
owner's entry; once the owner ends the key, what the thief wrote goes, and the copy the other host
kept counts again. Dropping it at once would leave the path empty while a host still serves it.

**Why does a page show a profile id once?** One person can show one profile id in many folders, so
without it they could fill every page with one listing posted many times. Their others are one
`folder` search away.

**Why are reads GET, with the id in the path, when hosts read a folder by POST?** So a page or an AI
app can link to a folder or a profile id. What is asked about is public; what a GET can show is who
asked about whom, in the logs of the platform in front, which Limits says.
