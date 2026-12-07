# index

The index reads the hosts, counts verified profiles only, works out each person's trust from the
people they are connected to and the reports of those who dealt with them, and rates profiles in
each market: pages for people, JSON for programs, free. A profile counts when it carries a
verification (a proof, made on the person's device, that its seed holds a stamp) from a verifier
this index counts as checking one real person: one whose key `lists/verifiers.json` lists. Every
index ranks what is public, each by its own opinions. The Forest Foundation runs this copy, at
https://index.forest.foundation. Anyone can run another; the main way is this code with lists of its
own. It holds opinions and nothing of the person's: which hosts it reads, which verifier keys count
and how much, and every number it ranks by are files here, and everything it ranks is public on a
host. It holds no key but its own, and there is no account. Any AI that can read the web can read
and browse these pages by links, with nothing to install and no login. For AI agents:
[`skill.md`](skill.md) and [`llms.txt`](llms.txt).

## How it works

```
the hosts in lists/hosts.json ── entries ─────────┐
                                                  ├──▶ filter ──▶ rank ──▶ pages, JSON, its two lists
the markets, at MARKETS ── what a listing holds ──┘                            ▲
                               places.sqlite, from GeoNames ── names of places ┘
```

One process. Every `READ_SECONDS` it makes a pass (`src/pass.ts`): it reads what is new on each host,
then works everything out again from everything it holds, signs what changed, and between passes
serves. Each verb is one place in the code: **filter** (`src/filter.ts`), which profiles count;
**rank** (`src/rank.ts`), pure functions, one per number; **sign** (`src/signed.ts`), its two lists
and the proofs made on them; **format** (`src/pages/`), one file per page, building its JSON and
drawing its HTML from it, naming places from its own place file as it builds (Its place names).

### What it reads

**Every entry on each host in `lists/hosts.json`** (`src/read.ts`), page by page from a cursor it
keeps per host (`GET /v1/entries?after=`, the standard's `readPage`, which checks each entry's text
and signature and refuses the rest). Each entry that checks is kept once. Each folder is viewed with
the standard's `viewFolder`, which picks the entry that counts at each path, by the main key or an
access key the profile entry lists with `write`, so this index sees what any reader sees.

| Path | What | A delete |
|---|---|---|
| `profile` | The profile entry: label, hosts, public encryption key, access keys, proofs | |
| `listing/<id>` | A listing | Keeps its last body, and that body's time, for good, marked deleted, so a review naming it still finds it; one deleted before this index read it keeps the last version a host still serves |
| `review/<id>`, `report/<id>` | A review, a report | Removes it |
| `connection/<id>` | A connection | Removes it |
| `vouch/<id>` | A vouch, shown, counting for nothing | Removes it |

Each review, report, connection and vouch keeps its entry's id, which names that version. Any other
path is not read. A profile entry states its label in `label`; one written before that, with
`market` and `role` and no `label`, is read as `<market>/<role>` (`src/label.ts`, which goes at
launch: the repo's README, At launch).

A locked entry, which only the keys it was locked to open, is left alone; one dated more than ten
minutes ahead of the index's clock is held back until it is not, as every reader's view holds it
(the standard's `viewFolder`, `MAX_FUTURE_MS`). **The markets** come through the markets package,
`@foundationforest/markets`: `directory.json`, the shared lists in `build/lists.json` and each
market's file, with the package's four answers, `checkEntry`, `match`, `read` and `ask`, from the
checkout of [foundationforest/markets](https://github.com/foundationforest/markets) at the commit
in `../MARKETS`, never over the network. It reads nothing else.

### Its place names

A place on a host is a circle, three numbers and no name, and a page with no script can ask
nothing itself, so while it builds a page, never in a pass, the index names places from a file of
its own, `places.sqlite` (`src/places.ts`), opened read-only: every town and city section in
GeoNames' `cities500`, under CC BY 4.0, which the About page credits. It asks no other service, so
the words typed in Where and a circle's point never leave the index, and nothing is logged.

```
GeoNames: towns, their other names, states, countries ──▶ npm run places ──▶ places.sqlite ──▶ Where, names
                                                          (checks it first)  (read-only)
```

`npm run places` (`scripts/places.ts`) downloads GeoNames' four files
(https://download.geonames.org/export) into memory, writes the file, checks it with the index's own
code (`scripts/checks.ts`), and only then keeps it: a build whose checks fail writes no file.

| What | GeoNames' file | Gives |
|---|---|---|
| Towns and city sections | `dump/cities500.zip`: every populated place of 500 people or more, and each seat of an administrative area | name, other names, point, people, country |
| Where each is | `dump/admin1CodesASCII.txt`, `dump/admin2Codes.txt`, `dump/countryInfo.txt` | its state, its district, its country's name |

- **A town** is every place in `cities500` but those GeoNames marks as no longer there: abandoned
  (`PPLQ`), historical (`PPLH`) and destroyed (`PPLW`). It keeps every other name GeoNames gives it,
  in any language or script, its codes and spellings among them, once each, but those its own name
  already matches. Its size is its band, by its people:

| People | Band | `radiusKm` |
|---|---|---|
| under 10,000 | 0 | 1 |
| 10,000 to 49,999 | 1 | 2 |
| 50,000 to 199,999 | 2 | 3 |
| 200,000 to 999,999 | 3 | 5 |
| 1,000,000 to 4,999,999 | 4 | 10 |
| 5,000,000 and over | 5 | 20 |

- **Its context** is its district (GeoNames' second level: a county, a province, a municipality),
  its state and its country, with any part that repeats the name or the part before it left out:
  "Provincia de Madrid, Madrid, Spain". Words find a place by it; no page shows it.
- **Its caption,** the name that stands alone, the one line a page shows for a circle: a city
  section's name goes with its city, "Chamberí, Madrid"; a town's with its state, "Monterrey, Nuevo
  León". GeoNames gives a section no city, so its city is the place with the most people within 30
  km of it, in its country, that is not a section itself; with none, its state. A part that is the
  name itself gives way to the next: the state, then the country.
- **The checks** ask the file what a page would ask, one country each, across the world: "lagos"
  giving Lagos, Nigeria before Lagos, Portugal, "ঢাকা" giving Dhaka, a circle of 10 km at Nairobi's
  centre named Nairobi, and the counts of towns, countries and other names; `scripts/checks.ts`
  lists them all.

**Where** takes the first place found for its words: its point is `near`, its caption the name.
Each word matches the start of a word, whatever its accents, capitals or vowel signs, in any
script, and every word must match: in a place's own name, in one of its other names, or in its own
name and its context together. The order: a name, its own or another, holding every word comes
before a match that needs the context; then a place of 200,000 people or more, the whole name
typed, its own name before another, a bigger band, and the most people; then by name. A namesake is
likelier meant than a town that only starts with the words: "roma" is Rome before La Romana. Words
with fewer than 2 letters, or more than 100 characters, find nothing.

**When another name matched,** it is the name shown, so a person gets the place in their own words
and no one needs to know their language. A name the words differ from only by accents or capitals
comes first, shown as GeoNames spells it: "ciudad de mexico" shows Ciudad de México. Then one written
with capitals, where its script has them, since GeoNames' names all in lower case are machine
spellings; among names that differ only so, the spelling most of GeoNames' towns use, then the one
with accents, so "roma" shows Roma, not the Hungarian Róma; else the shortest. Its own name matching,
even as the start of a word, is shown instead: "rom" gives Rome.

**A circle's name** comes from the 8 places nearest its centre, the point rounded to two decimals:
the caption of the first whose `radiusKm` times 5 is at least the circle's, so a city names a wide
circle and a village or a section a small one; else the nearest's.

### Which profiles count

Each person has a market profile for each market and role they deal in, label `<market>/<role>`,
and People, their one profile in no market, label `people`, where they connect with the people they
know ([the markets' Profiles and labels](https://github.com/foundationforest/markets/blob/main/build/README.md#profiles-and-labels)).
A profile counts when its profile entry has one of these two labels and carries a verification
that:

1. has a verification's shape (the standard's `verificationCheck`, for this profile's address);
2. names a verifier key `lists/verifiers.json` lists,
3. with the verifier name the list gives it;
4. is for the profile's own label, the one its profile entry states in `label`: `<market>/<role>`,
   a market in the directory and one of its roles, or `people`;
5. checks (the proofs package's `checkVerification`), checked once and its answer kept;
6. was first seen here no later than the key's `until`, when the list gives one.

A profile whose market has left the directory never counts, so it and its listings drop out of
search; its page, and each of its listings' pages, still opens, with a line saying its market is
no longer in the markets directory.

A proof carries no date, and an entry's time is its writer's word, so when this index first saw a
verification is the only time it can trust for a key that leaked: proofs seen after the leak do not
count, those before still do. A profile's page lists each proof with what this index made of it, and
`checks` lists the keys it counts for, once each. A profile that does not count has a page, but no
rating and no trust, and its entries count for nothing.

### Listings and feedback

A listing is listed when its profile counts and it fits its market by the markets package's
`checkEntry`, the markets manual's own check, which the foundation's MCP server runs too before it
signs one: each field one its market names for the role, or `title` or `contact`, which every
listing may hold, held only where its `when` matches, each answer written as its piece writes one
(text, a choice among its values, a number or a range, one price, per hour only where its field
says so, a place's circle, a date as a day, a weekly repeat or a span, with hours and their zone if
wanted, a photo one of the files the body lists in `files`, the standard's own field, or a link), a
list of different answers where its field takes several, from every role or from the roles it
names. A market's `preview`
and its words under `ask` are for apps to ask first, and nothing enforces them. A listing not listed
is kept, and its own page and its profile's say `why`: it does not fit (naming the field, in
`checkEntry`'s words), its profile does not count, or it was deleted.

A listing's words for search (`src/read.ts`) are its text answers as written and its choice
answers as the markets read them, such as Spanish for `es`; never its places, dates, numbers,
prices, photos or links, whose text is coordinates, a time zone's name, codes and amounts.

Feedback is what people say about a profile; this index reads four kinds
([the markets' Reviews, reports, connections and vouches](https://github.com/foundationforest/markets/blob/main/build/README.md#reviews-reports-connections-and-vouches)):
a review says how a deal went and gives a score, only from a market profile; a report says "this
profile is fake or a scam"; a connection says "we know each other", only from a People profile; a
vouch says "I know this profile is real and honest", only from a People profile. Each names the
profile it is about as its `subject`. A review or a report may carry a handshake: two taps, one
each way between its writer and its subject, each a message signed by its sender's own main key
([the markets' Handshakes](https://github.com/foundationforest/markets/blob/main/build/README.md#handshakes)).

A review counts when, in order:

1. its writer counts here;
2. it fits its writer's profile by `checkEntry`, its market and role's: `subject` an address,
   `score` "1" to "10" with at most one decimal, `text`, `listing` a listing's full address
   `<profile>/listing/<id>` whose profile is an address, the fields the market adds to its reviews,
   a photo among them naming one of the body's `files`, and a handshake's shape;
3. it gives a score;
4. it is about another profile, not its writer;
5. it is about a profile of its own market, so each market is rated on its own;
6. its subject counts here;
7. it carries a handshake that holds: each tap's signature is its sender's main key's (the
   standard's `checkMessage`), and its writer is one side and its subject the other;
8. it was written while its writer's proof was fresh (How trust works, What was said stays said),
   or it waits until they show a fresh one;
9. it is its writer's latest about that profile and that listing, or of no listing, by its entry's
   time;
10. its writer's voice, the last its trust proofs showed, is above 0.

A report counts by the same rules but three: it comes from a market profile, never from People; it
is not about a profile this index holds as a People profile; and it needs nothing more from the
profile it is about, not that it counts here, nor that it is in the same market, since its
handshake shows the two dealt. One per writer and subject, the latest.

The handshake is this index's own rule: the markets say what a handshake is, never that one is
required. One handshake between two profiles serves every review and report between them, either
way.

A connection counts when its writer counts here, it fits People (`subject` alone), it is about
another People profile that counts here, it is its writer's latest about that profile, and that
profile holds a counted one about its writer: two people who each say they know the other. Either
removes theirs, and both stop counting. A vouch counts for nothing here, and says so: this index
counts connections in its place.

One that does not count says why, on both profiles' pages, and changes nothing. A deleted one stops
counting at the next pass.

### How trust works

In a small town, trust is what the people who know you say, and a report is what someone who dealt
with you says: you'd trust a plumber whose neighbours know them, less one a customer says cheated
them, and you'd listen less to a neighbour who knows a crook. This index works the same way, with
numbers. The one thing a town gets for free, knowing each neighbour is one real person, comes here
from verifications.

**Two things count,** each about a person:

- **a connection:** two People profiles, each holding one about the other, "we know each other";
- **a report:** "this profile is fake or a scam", from a market profile that dealt with it, as its
  handshake shows.

Reviews are apart: a review rates a deal between two profiles of one market, and never touches
trust (Ratings, below).

**Four numbers** about a person, each from 0 to 1, shown from 0 to 100 (`src/rank.ts`):

| Number | What it says | How |
|---|---|---|
| **Badge** | How sure this index is that the profile is one real person: the value of its badges | `1 − Π(1 − c)` over the keys its verifications count for, each key once, `c` its confidence in `lists/verifiers.json`: 75 with a face check, 99 with an ID check too. Each check is one more chance to catch someone who is not one person, so a second raises it, never past 1 |
| **Trust** | What the people who know them say | `good / (good + bad)`, `good = 1 + connections`, `bad = 1 + 3 × reports`: 50 with neither. A report weighs three connections of the same voice |
| **Judgment** | How well the people they are connected to kept their trust | `good / (good + bad)` over the people they are connected to whose numbers are known: `good = 1 + Σ kept`, `bad = 3 × Σ (1 − kept)`. 100 until someone they are connected to is reported |
| **Voice** | What their connections, reports and reviews weigh | `badge × trust × Judgment` |

- **connections** are the voices of the people they are connected to, added up.
- **reports** are what the reports on all their market profiles weigh, added up. A report weighs its
  writer's voice, shared among every report that writer wrote: one report from a voice of 0.4
  weighs 0.4, each of four weighs 0.1, and each of 1,000 weighs 0.0004.
- **kept** is a person's trust over what it would be with no reports, `(1 + c) / (2 + c)`, `c`
  their connections: 1 with no reports, whatever their connections.
- A person is **New** while their connections add up to less than 5.

Examples where every voice is 0.5:

| Who | Trust |
|---|---|
| No connection, no report | 1 / 2 = 50 |
| Two connections: connections 1 | 2 / 3, shown 65 |
| Ten connections: connections 5 | 6 / 7, shown 85, and no longer New |
| One report: reports 0.5 | 1 / (2 + 1.5), shown 30 |
| Four connections and one report: connections 2, reports 0.5 | 3 / 5.5, shown 55; kept 4 / 5.5 = 0.73, so someone connected to them alone has Judgment 1.73 / (1.73 + 3 × 0.27), 68 |

**Where a person's reports come from.** Nothing a profile holds or signs names the person's others,
so this index cannot add up the reports on all of them itself, and it adds none: the person proves
them. This index publishes the reports list, each address with counted reports with what they
weigh, and the person's device proves, from the seed, what the list holds on every profile of
theirs, walking every market label, and shows that total on their People profile: a reports proof
([the standard's reports proof](https://github.com/foundationforest/standards/blob/main/proofs/README.md#the-reports-proof)).
It counts there when it names this index, the signing it was made on is the reports list's newest
or one signed within 30 days, it walks exactly the labels that signing stood for, and it checks. No
report counts in People, written by a People profile or about one: a report says what a deal showed,
and no one deals as People.

A person's reports are their reports proof's total, in hundredths, over 100. A People profile with
no counted reports proof has no numbers: it is Outdated, its voice is 0, it is left out of other
people's Judgment, and its connections give no one anything.

**What a market profile shows.** This index publishes the trust list, each person with numbers and
their trust, voice and New, and the person's device copies theirs onto a market profile with a trust
proof, which names neither profile
([the standard's trust proof](https://github.com/foundationforest/standards/blob/main/proofs/README.md#the-trust-proof)).
It counts there when it names this index, copies from the label `people`, the signing it was made
on is the trust list's newest or one signed within 30 days, and it checks. The market profile shows
that trust, with New beside it while it says New, and its voice once New is gone. With no counted
trust proof, it is Outdated: no trust, voice 0. Outdated hides a profile's own numbers; it never
unsays what the profile wrote.

**What was said stays said.** A review or a report counts, at the last voice its writer showed,
until its writer deletes it. For each market profile, this index remembers the voice its trust
proofs copied from the newest signing any of them was made on: a proof on an older signing never
moves it, so no one brings back an older, higher voice. When a profile's trust proof ages out, what
it wrote still weighs that voice, while its own numbers show Outdated. And since a report needs
nothing from the profile it is about, one whose profile drops its verification, or its profile
entry, stays: the reports list keeps the address, and the person's reports proof, which walks every
market label, still carries it, onto their People profile and so into every market. Two things keep
this honest:

- **Nothing new counts while Outdated.** A review or a report counts only once this index has read
  that version while its writer showed a trust proof it counts: written while its writer's proof
  was fresh. One it reads otherwise waits until they show one, and says so. A new version at the
  same path waits the same way; the one it replaced no longer counts.
- **What it remembers is kept and published.** Each market profile's last voice, and which versions
  were written while their writer's proof was fresh, survive a rebuild, as when it first saw each
  verification does, and `/v1/remembered` serves them whole, so anyone can copy them and work every
  pass out again.

A person's own numbers and their connections still need fresh proofs.

**What a word weighs:** a connection, its writer's voice as the pass works it out, when both people
have numbers; a review or a report, the last voice its writer's market profile showed; 0 from
anyone else.

**Ratings.** A counted review weighs its writer's last voice, so a review from a writer whose voice
is 0 does not count, and says why. A rater's reviews of one profile, one per listing, are one score,
their mean, its weight split among them. A rating is the weighted average of its scores, 1 to 10, to
one decimal, shown as it is with how many raters; none with no counted review. Reviews of 10 from a
voice of 0.2 and of 6 from a voice of 0.6 make 7.0.

**Search's order.** Top rated, the default: ratings with `marketWeight` of the market's average
added, as one more rater of weight 1, then the newest listing. The average is the weighted average
of every score in the market. A profile no one rated sorts at it; in a market with no scores, by the
newest listing. Nearest, `sort=near`, with a place: nearest first; Cheapest, `sort=price`, with a
price filter: cheapest first; ties in Top rated's order. A place alone narrows the results and never
reorders them. Order only: a profile's page shows its ratings as they are.

**Settling.** Voices depend on each other, through connections and Judgment, so this index works
them out in rounds from trust 50 and Judgment 100, each round reading only the one before. A round
moves every value all the way until the biggest move stops shrinking; from then on, each time it
stops shrinking, half as far as before. It stops when nothing moves by more than `tolerance`, or
after `maxRounds`.

**Rounding.** Trust, voice and Judgment show, and the trust list holds them, from 0 to 100 to the
nearest 5, halves up, each first rounded to six decimals, so a half lands on its half: 0.575 is 57.5
and shows 60, though floating point makes it 57.4999…. The rounding is what keeps a trust a person
copies from pointing at them in the list.

**Why anyone who works a pass out again gets the same numbers.** A pass (`src/pass.ts`) reads the
hosts; decides which profiles count; checks each market profile's trust proof against the signings
so far; moves what it remembers; judges each review, report and connection; weighs each report;
signs the reports list when it changed; checks each People profile's reports proof; works out every
person's numbers in rounds; signs the trust list when it changed; rates each market; and signs what
each profile shows when it moved. Each step reads only the steps before it, so a pass is one
function of the entries as viewed at its clock, the signings kept, what it remembers, the clock,
`config/` and the markets at `MARKETS`. Every set is walked in order of address and every sum added
in that order, the rounds start from fixed values and read only the round before, and the code uses
only `+ − × ÷`, which every JavaScript engine works out to the same bits.

What this code works out, every person with a face check, everyone a newcomer but as each line says
(`test/readme.test.ts` works the table out again):

| Who | Connections | Reports | Trust | Shown | New | Judgment | Voice |
|---|---|---|---|---|---|---|---|
| A newcomer: no connection, no report | 0 | 0 | 50.0 | 50 | yes | 100 | 40 |
| Connected to one newcomer | 0.443 | 0 | 59.1 | 60 | yes | 100 | 45 |
| Connected to five newcomers | 2.294 | 0 | 76.7 | 75 | yes | 100 | 60 |
| Ten friends all connected to each other | 5.895 | 0 | 87.3 | 85 | no | 100 | 65 |
| Reported once by a newcomer, no connection | 0 | 0.4 | 31.3 | 30 | yes | 100 | 25 |
| Connected to five newcomers, reported once by a newcomer | 1.523 | 0.4 | 53.4 | 55 | yes | 100 | 40 |
| One of 100 people reported by one newcomer who reports them all | 0 | 0.004 | 49.7 | 50 | yes | 100 | 35 |
| Connected to three family members, then reported by two buyers | 0.644 | 0.8 | 32.6 | 35 | yes | 100 | 25 |
| One of those family members | 0.244 | 0 | 55.4 | 55 | yes | 50 | 20 |

A newcomer's report weighs 0.4: its voice, 0.75 × 0.5 × 1, is 37.5, shown 40. A connection goes both
ways, so each of the five newcomers connected to someone gets that person's voice back, and rises
with them. Connected to five newcomers and reported once, the five's Judgment falls with them, and
so do their voices, and what each gives.

### The signed statement

What each counted profile shows is signed with the index's key, as canonical JSON (the standard's
folders' `canonical`) of

    {"index":"<this index>","profile":"<a market profile>","badge":75,"ratings":{"value":"9.2" or null,"count":14},"trust":50 or null,"new":true,"voice":40,"time":<ms>}
    {"index":"<this index>","profile":"<a People profile>","badge":75,"trust":50 or null,"new":true,"voice":40,"judgment":100 or null,"connections":"1.25","reports":"0.40" or null,"time":<ms>}

signed over its UTF-8 bytes with EdDSA-Poseidon (the standard's keys' `signBytes`), and served on
the profile's page as `statement` and `signature` (64 bytes, base64url). Canonical JSON's numbers
are whole, so a rating's `value`, to one decimal, and `connections` and `reports`, to two, are text;
`badge`, `trust`, `voice` and `judgment` are whole, 0 to 100, and `trust`, `judgment` and `reports`
null when the profile is Outdated. Anyone checks it with the keys' `checkBytes`, against the index's
address. Its own fields say what it is, so the signature is never an entry's, a message's or a
root's. `time` is when those values were first what they are: while none moves, the statement and
signature stay.

### Its two lists

After each pass, the index has its two lists in the standard's shape
([the lists an index publishes](https://github.com/foundationforest/standards/blob/main/proofs/README.md#the-lists-an-index-publishes),
`src/signed.ts`), each served whole, so a person's app builds the list itself and proves from it on
the device, and this index never learns which profiles are one person's:

- **The reports list:** one leaf for each address with counted reports, whether or not its profile
  counts here, its one number what they weigh, in whole hundredths, halves up: a report from a voice
  of 40 is 40; each of 1,000 from that voice, 0.04, so a profile with only one of them lists 0.
- **The trust list:** one leaf for each person with numbers, its three numbers their trust and voice,
  0 to 100 to the nearest 5, and New, 1 or 0, in that order.
- **Each signing** is the proofs package's `buildList` root, signed over `signedBytes(root, time)`,
  the canonical text of `{ root, time }`, time in ms. A reports list's signing stands for the labels
  a proof on it must walk: every label in the markets' `labels.json` at `MARKETS`, every label there
  has ever been, but `people`, about which no report counts. A list is signed again when
  its leaves or its labels change, and at the first pass even with no leaf, so the first person can
  prove.
- **One root can be signed more than once,** when the labels change and no leaf does, or when a list
  comes back to what it was, so a proof names its signing by root and time, which the index's
  signature covers, and each signing keeps its own labels. When the markets add a label, proofs on
  the older signing keep counting until they age out.
- **Kept:** every signing of each list for 30 days after it, and each list's newest for good.

### The proofs on a profile entry

A profile's page lists each proof on its profile entry with what this index made of it, `counts` or
why not: a verification (Which profiles count), a reports proof on a People profile, with its
`total`, and a trust proof on a market profile, with the `numbers` it copied. Of several that count,
the one made on the newest signing is used. A proof against another index's lists, a reports proof on
a market profile, and a trust proof on a People profile count for nothing here. Each check's
answer is kept, so a proof is checked once.

### Its key, and where it keeps things

The index's key is its own secret (`src/seed.ts`): 32 random bytes the standard's `newSeed` makes at
its first start, in `DATA_DIR/index-seed.json`, readable by its own user only, never printed or
logged, made into a service key with no text (the standard's keys' `serviceKey`). Its address is the
index's name: the About page shows it, every page's JSON gives it as `index`, and it signs the
statements and the roots.

One SQLite file, `DATA_DIR/index.sqlite` (`node:sqlite`, with FTS5 for the text of listings;
`src/store.ts`), beside the secret. Everything in it comes back from the hosts but five tables: when
each verification was first seen, every signing of its lists, each list's newest leaves, and what it
remembers: each market profile's last voice, and each version of a review or a report written while
its writer's proof was fresh. Without the first, every proof would be first seen anew, after any
key's `until`; without the signings, the proofs people show would stop counting; without what it
remembers, what an Outdated profile said would stop counting. `npm run rebuild` drops every other
table, makes each again with this code's schema, reads the hosts again, works everything out, and
exits; the secret is never touched. The file's shape is a number this code holds; a file an older
copy wrote, of another shape, is rebuilt the same way when the index starts, and its first pass
reads the hosts again.

## Its API

Every page is HTML for people, drawn by one template (`src/pages/template.ts`) from the page's JSON
object, which is also served at the same path with `.json`: the two never disagree, and anything a
page shows is in its object, the names of places among it. Beside the object, a page is drawn only
with what stays fixed while the index runs: the markets at `MARKETS`, for each market's number,
icon, summary and fields and whether the directory still lists it, and `lists/apps.json`, for the
app it opens.

The pages look like the Forest app: its colors, light and dark by the device's setting, and Figtree
for every word, titles and prices at its heaviest, served from here, with Phosphor's icons drawn into
each page, so a page asks no other site but the hosts for their photos. One rule for the greens:
strong green does something (Search, Message, Show offers); soft green is what is picked (a side, a
filter that is on, a place once set); black is for words and the check badges; every other action is
outlined in black. The HTML runs no script: filters are links and one GET form, a fold is HTML's
own, and a phone's filters are a market page's same form, shown over the page at `#filters`. Each
page carries schema.org JSON-LD.

- **A market** shows as its icon on its color. The icon is the one its market file names, else the
  market's first letter, as it is for an icon this copy of Phosphor lacks. The color is the market's
  number cycled through this index's ten colors (`src/avatar.ts`), so markets numbered next to each
  other differ; a market gone from the directory has no number, and takes the pages' quiet ink. On
  the front page each market is a tile filled with its color, its name and its counts white over a
  fade of black behind them (`TILE` in `src/pages/template.ts`), so both pass WCAG's contrast on
  every color (`test/contrast.test.ts`).
- **A profile's picture** is the Forest app's animal for its address, on its market's color: solid
  when its role's listings are offers, light when they are requests. The forty animals and the rule
  are the app's, copied into `src/animals.ts`: 32-bit FNV-1a over the address's UTF-8 bytes, modulo
  the list's length, so a profile is the same animal in the app and here, for everyone, with no
  login. The drawings are Microsoft's Fluent Emoji, High Contrast, under the MIT license. A page's
  JSON gives the address; the animal is drawn from it, as a market's color from its number.
- **A badge** says a check this index counts for a profile, each a black square: a face, "Verified
  with a selfie", for a face check; an ID card, "Verified with ID", for an ID check. The badges'
  value, the badge, is in the fold What these mean.
- **A result** shows its title (its `title`, else the description's first line), its first price
  and, quiet, its profile's rating with how many raters scored it, "★ 9.2 (14)", and its distance
  once there is a place. A market shows its results in this index's opinion, which any index may
  choose otherwise: a grid of pictures when the first field its `preview` shows is a photo field,
  its listings being things to look at, else a list. In a grid, a result is its listing's first
  photo, square, or, with none, its market's icon on a tint of its color, then three lines: its
  title on one line, its price bold under it, then the quiet line. In a list, two lines: its title
  with its price at the right, then the quiet line. Search shows a grid, each photo marked with its
  market's icon.
- **A beta market** carries Beta beside its name on its page, and its page says what beta means:
  "Beta: it works, at your own risk, and may change." A live one carries none.
- **A field** shows its market's label for the listing's role above each answer as stored, in the
  words the markets package's `read` gives it in English, in full on a listing's page and as a line
  where a result's title is a field's: a choice as its value reads, such as Spanish for `es`; a
  number in its field's unit, "45 minutes", and a range so, "9 to 11 years", "18 years or more"; a
  date's days and hours, "Saturday, December 5 · 10:00 to 13:00" in full and "Sat, Dec 5 at 10:00"
  as a line, with no zone beside them: they are the hours where the listing's place is. A listing
  that does not fit its market shows each answer by its shape.
- **A place** reads as the Forest app says it, by its size and the name its place file gives its
  centre (Its place names): "Within 10 km of Camden, London", a circle of 0 km "Exact spot near Sol,
  Madrid"; with no name, "Within 10 km", "An exact spot"; on a listing's page with a link to its point
  at openstreetmap.org.
- **A price** is the answer of each field whose piece is a price, found by the market's file, and
  reads as the markets package's `read` says it: its amount in its currency, with no decimals on a
  whole amount, "€15", "$12.50", "MX$1,300"; "an hour" after it for one per hour, "€15 an hour";
  and "each" where it is for one spot, in a listing by a role that spots is for, "€25 each". A
  request's shows under its market's label for that role: "Budget €60". A listing's page shows each
  price; a result its first.
- **A profile's trust** shows on its own page: beside its rating on a market profile, in its place
  on a People profile, with New beside it while it is New, and Outdated in place of a number when
  it is Outdated; never a date, and never a count of reports beside it. Its other numbers, and
  what each means, are in its page's fold What these mean, open on a laptop: a market profile's
  rating, trust, voice once New is gone, and badge; a People profile's trust, voice, badge,
  Judgment, connections and reports.

GET and HEAD only, open to any origin (`access-control-allow-origin: *`), `cache-control: public,
max-age=30, stale-while-revalidate=300`. Every field, for programs: [`skill.md`](skill.md).

| Path | JSON |
|---|---|
| `/`, twin `/index.json` | `{ index, markets: [{ name, summary, description, status, roles, listed, words }], lists }`: its address, every market in the directory with its summary, its description if it has one, and its status (`live` or `beta`), its role words, how many listings each role has `listed` and each role's word for its listings (`offers` or `requests`), and its lists, each key with its confidence; drawn as one search box and a tile per market, filled with its color, its icon big at its top right, its name, and every role's count in its word, 0 included, "48 offers · 12 requests" |
| `/about`, twin `/about.json` | `{ index, lists, credit }`: its address and its lists, as `/` gives them, and the credit for the names of places, GeoNames'; drawn as what this index is, links to its JSON, `skill.md` and source, then what it reads, its address and the credit |
| `/markets/<name>` | `{ index, market, listings: { <role>: [<result>] }, role, query, total, results, place, currencies }`: the market's file verbatim, its `preview` and `status` among it, and every listing this index lists, by role, in Top rated's order; and the page's view of one side, `role`, the query's or else the market's first: search's filters below, but `market`, as `query` gives them, `total` how many of that side's listings they find, `results` a page of them in their order, `place` as search gives it, and `currencies`, those that side's listings price in, most used first. Drawn as its icon on its color, its name, Beta beside it when beta, its summary and what beta means, its description in a fold behind a quiet link, More about this market; its sides as tabs, each with how many listings it lists, each keeping the words and the place; Where and its filters, one GET form to this page, a fold for Where, for each choice and number field that side is asked (a choice as chips, Any first, or as a picker past 12 values; a number as a range in its unit; spots as one number), for the price, "Up to" an amount, per hour or total where that side's price may be per hour, picked as the market opens it, in a currency, that side's most used first, and for the rating, Any, 8 or 9 or more; how many and the order; its results; Show more |
| `/search` | `{ index, total, results: [<result>], query, markets, place, found }`, with any of `q` (each word a word's start in the listing, all of them), `market`, `role`; a place: `where`, words for it, the first place its place file finds (Its place names), or `near=lat,lon` with `near.name`, the name to show for it, which the place file gives when it is left out; `km`, how far the searcher would go (10 unless given: a listing whose place's circle touches that one, the distance between the two points at most `km` plus its `radiusKm`); `minRating`, `minReviews` (raters), with `market` a filter per choice and number field of that market's listings, each matched by the markets package's `match`, all of them together (a choice as `<field>=<value>`, a listing whose field holds that value, among its answers for one with several; a number as `<field>.min` and `<field>.max`, in its unit, a listing whose number or range overlaps them, a missing end limiting nothing; spots as `spots=<n>`, room for that many by the listing's own spots: an offer's at least that, a request's at most that, a full one, "0", left out; a listing that leaves the field out left out); a price filter, on once it gives an amount or with `sort=price`: `price.currency` with `price.per`, `price.min` and `price.max` (a listing with a price in that currency, per hour with `price.per=hour` or for the whole deal when it is left out, whose amount is in bounds: prices compare only within one currency and one per); `sort`, `rating` (Top rated, the default), `near` (Nearest, with a place) or `price` (Cheapest, with a price filter); `limit` (20, at most 100) and `offset`. `query` is each of these as given, `markets` every market's name, `place` the place results are near, `{ near, name, km }`, `name` null when none is named, or null with no place, and `found` how many results each market holds. A page's form sends back the name it showed: `where` with the same words as `near.name` is no new place, and an emptied box clears it. Drawn as Where, a fold with its box and how far, 2, 5, 10, 25 or 50 km, reading "Anywhere" or "Camden, London · 10 km"; a chip per market with results, to its page with the words and the place kept; how many and the order, only those that apply; the results; Show more, each link carrying the place as `near`, `near.name` and `km` and never `where` |
| `/profiles/<address>` | `{ index, address, kind, profile, checks, badge, ratings, trust, new, voice, people, statement, signature, listings, reviews, reports, connections, vouches, proofs, message }`: `kind` is `market` or `people`, by its label, or null; `people`, a counted People profile's own `{ judgment, connections, reports, connected: [{ profile, kept }] }`. A market profile's is drawn for a buyer: its animal, its market and role, its badges, its rating and how many reviews count, its trust, the first `message` link as Message and the rest as links, its listings as its market shows them, and the reviews it received, each with its score, its entry's month in UTC, its text, and its writer's animal and short name. A People profile's: its animal, People, its badges, its trust, Message, and the people it is connected to, each with their voice and how much they kept. Its numbers in the fold What these mean, the rest, its reports, connections and vouches among it, in a second fold. One that does not count has no rating, badge 0, trust null, voice 0, and no `statement` or `signature`. Each listing, review, report, connection and vouch gives its entry's `time` (ms since 1970) and says whether it counts and, when not, `why`, and gives the other profile's `market`, `role` and `checks`, its writer's on one received and its subject's on one given, as this index holds them (`null`, `null` and none for one with no profile entry here); each review, report, connection and vouch its `weight`, from 0 to 1: a review's its writer's last voice, split among its writer's reviews of that profile, a report's its writer's share of its last voice, a connection's its writer's voice, a vouch's 0; each proof what this index made of it; `message`, a link to message it from each app in `lists/apps.json` |
| `/profiles/<address>/listing/<id>` | `{ index, profile, market, role, listing, checks, badge, ratings, trust, new, voice, fields, pieces, units, labels, captions, reviews, message }`: one listing, at its address under `/profiles`; `listing` as its profile's page gives it, `fields` the fields its market asks its role's listings, in the order the markets package's `ask` gives them, `title` and `description` first, then the `preview`'s, and `contact` last, `pieces` each one's piece, `units` each number field's unit, `labels` how each choice value it holds reads, `captions` the name the place file gives each of its places' centres, by field, null where it gives none, `reviews` the reviews its profile received that count, `{ count, latest }`, the two newest as its profile's page gives them, and `message` each app's link to message the profile about this listing (its `about`). Drawn the same with photos or without, photos adding the top: on a phone full width, swiped, each with "1 / 3"; on a laptop one at a time, with round arrows to each photo's anchor. Then its market and role, its `title` as its heading, or with none its description's first line, each price, who posted it (their animal, short name, rating with how many reviews, badges, linking to their page), its fields but photo ones, each label above its value, each place with a link to its point at openstreetmap.org, its `contact` as written, the rest of its description (all of it under a `title`), its two latest reviews and a link to all, and a line linking its JSON. On a phone a bar at the foot holds its price and Message; on a laptop the right column stays in view. Its page's title is its first price and its `title`, or with none its first line; a listing not listed has its page too, saying why |
| `/v1/lists/reports` | `{ index, root, time, signature, labels, proofDays, readSeconds, leaves: [{ profile, reports }] }`: its newest signing, the root as 32 bytes in hex, `labels` every label a proof on it walks, each once, `proofDays` how many days old a signing a proof on it may name and still count when it is not the newest (`reportsProofDays`), `readSeconds` the seconds between passes (`READ_SECONDS`), and every leaf by address, its one number in hundredths; 404 before the first signing |
| `/v1/lists/trust` | `{ index, root, time, signature, proofDays, readSeconds, leaves: [{ profile, trust, voice, new }] }`: the same, its `proofDays` the trust list's (`trustProofDays`), each leaf's three numbers in the order the list holds them. No URL serves one leaf and its path: asking for one would tell the index, and whoever logs its requests, which profile is the caller's |
| `/v1/remembered` | `{ index, voices: [{ profile, voice, time }], fresh: [{ entry, address, time }] }`: what this index remembers, whole: each market profile's last voice its trust proofs showed, 0 to 100, and the time of the trust list's signing it was copied from; and each version of a review or a report written while its writer's proof was fresh, by its entry's id, with its address and when this index read it so |
| `/sitemap.xml`, `/robots.txt` | The home page, the About page, each market, each counted profile, each listing it lists |
| `/llms.txt`, `/skill.md` | Files here written for `https://index.forest.foundation`, served with `PUBLIC_URL` in its place |
| `/fonts/<file>` | The pages' font, the files of `@fontsource-variable/figtree` as the package gives them, cached for a day |

A `<result>` is `{ profile, market, role, listing: { address, body, url, photos }, ratings, badge, trust, new, voice, checks }`, and with `near`,
`km`: the distance between the two points, to one decimal.
A listing, on every page, gives `url`, its own page, and `photos`: each file its fields name (a photo
field, read by its shape) at the first host its profile entry names, `<host>/v1/files/<sha256>`
([the host's read](../host/README.md#its-api)), since the person's app writes every entry and file
to each host its profile entry names. The index keeps no bytes.

## How we run it

Each of these is this index's opinion, in a file anyone can read or a setting below. Another index
holds its own.

- **Hosts** (`lists/hosts.json`): https://host.forest.foundation, in full. It reads no other host,
  follows no hosts a profile entry names, and takes no list of hosts sent to it.
- **Verifier keys** (`lists/verifiers.json`): each by address, with the verifier name its
  verifications carry, its check's name, its confidence and an optional `until`. Today the
  foundation's verifier's two keys, under `verifier.forest.foundation`, neither with an `until`: its
  face key `3twF6XFW…`, face check at 0.75, and its ID key `6KsXLzB3…`, ID check at 0.95.
- **Markets:** every market in the directory at `MARKETS`, each role its file lists.
- **Numbers** (`config/scoring.json`): `reportWeight` 3, a report against a connection of the same
  voice, in trust and in Judgment; `reportsProofDays` 30 and `trustProofDays` 30, how old a signing
  a reports proof and a trust proof may name when it is not its list's newest, each its own so each
  can move alone; `roundTo` 5, what trust, voice and Judgment show to; `newUntil` 5, the connections
  a person is New under; `reportUnit` 100, the reports list's hundredths; `marketWeight` 1, search's
  market average; `tolerance` 1e-9 and `maxRounds` 1000, when the rounds stop.
- **Proofs:** only its own lists' signings: a reports proof on a People profile, and a trust proof
  copied from `people` onto a market profile.
- **Apps** (`lists/apps.json`): each by name, with its `message` link to message a profile, `{address}`
  the profile's address, and its `about` link to message it about one listing, `{listing}` the
  listing's full address, `<profile address>/listing/<id>`, the shape a review's `listing` has. A
  profile's page links `message`, a listing's `about`. Today the Forest app,
  `https://app.forest.foundation/message?to={address}` and
  `https://app.forest.foundation/message?to={address}&listing={listing}`; `listing` is for the app,
  and one that does not read it ignores it. Without the file, the pages link to no app.
- **Place names** (`places.sqlite`): built by `npm run places` in the image's first stage, which
  downloads about 16 MB from GeoNames and writes a file of about 100 MB, about 237,000 towns and
  city sections in about 246 countries with about 970,000 other names. A build reuses that stage
  from the builder's cache until the files it copies change (`deploy/Dockerfile`), so the names are
  as of that stage's build, and a GeoNames outage stops no other deploy.
- **Its numbers for places:** 8 places a question, to pick a circle's name from; 30 km for a
  section's city, a city and its suburbs; 200,000 people is big, a town that outranks a namesake;
  2 letters at least and 100 characters at most; points to two decimals; a GeoNames file that
  answers 429 or 5xx asked again up to 5 times, after the wait it asks for or 10, 20, 40 and 80
  seconds.
- **How often:** a pass 30 seconds after the last ends. A host that takes more than 60 seconds to
  serve a page fails that read; the next pass tries again.
- **What it keeps:** every entry its hosts served that checks, each proof check's answer and each
  tap's, each list's signings for 30 days and its newest for good, when each proof was first seen,
  and what it remembers, for good.
- **Logs:** its address at start, that it made its secret, a host failing, how many entries a host
  served that did not check, a pass that failed, and a failed request's path and error.
- **Public:** its pages, JSON, signed statements, its two lists and what it remembers. **Secret:** its
  key.
- **Where:** one replica of `deploy/Dockerfile`, built from the repo root, `DATA_DIR` on a volume.

### Settings

| Variable | Default | What |
|---|---|---|
| `DATA_DIR` | required | Its secret and the one file, on a volume |
| `PUBLIC_URL` | `https://index.forest.foundation` | Where the pages are published: an origin |
| `READ_SECONDS` | `30` | Seconds between the end of one pass and the start of the next |
| `PORT` | `8080` | |

A setting, a list or the config file that does not read, an `index-seed.json` that does not hold a
secret, or no `places.sqlite` in this directory, stops the start, naming what is wrong.

```
./standard.sh                                              # from the repo root: the standard and the markets, at their pins
(cd host && npm ci)                                        # this repo's host, which the tests run
cd index && npm ci                                         # the standard's packages, linked by name from ../standard/
npm run check && npm test
npm run places                                             # downloads about 16 MB from GeoNames, writes places.sqlite
DATA_DIR=./data PUBLIC_URL=http://127.0.0.1:8080 npm start
```

`test/` covers, on loopback, with this repo's host, a place file built from its own small world in
GeoNames' formats, real verifications, reports proofs and trust proofs from the circuits' committed
proving files, and markets of its own (`test/markets/`): the filter, every number with the exact
values this README gives and the scenario table, which feedback counts, connections and handshakes
among it, the two lists, their signings and windows and the proofs on them, what was said staying
said, played through with real proofs (a writer who never returns, a reported profile dropping its
verification, a report written while Outdated) and what the index remembers through a rebuild, the
markets' check and words, search's filters, room by spots among them, and its three orders, the
place file's build and what stops it, finding in every script and naming a point, Where, every page
drawn from its twin with its JSON-LD, the greens and the font, each page's parts, the price and
place words, the animals pinned to the app's, the tiles' contrast, the apps' links, and the index
end to end over HTTP, rebuilds and an older file included.

## Promises

- **It holds no key of anyone's but its own, and keeps no network address.** It has no sign-up:
  everything it serves is open to anyone, with no login. It logs no request but a failed one's path
  and error.
- **What it reads and how it weighs are files:** the hosts and the keys in `lists/`, its numbers in
  `config/`, its markets the directory at `MARKETS`. A change to one is a change anyone sees.
- **What it shows is signed.** What every counted profile shows is signed with the key whose address
  is on the About page and in every page's JSON, and so is every root of its two lists.
- **Every page is drawn from its JSON twin,** so a person and a machine read the same facts.
- **Nothing here links two profiles of one person, but what its lists can show.** Nothing it serves
  ties a profile to a person, and no request asks it for one profile's place in a list; but in a
  small list a trust a person copies, or a reports total, can point at the one leaf it came from
  ([the standard's proofs](https://github.com/foundationforest/standards/blob/main/proofs/README.md#limits)).

## Limits

- **It trusts the verifiers it lists** to sign stamps only for the people they say.
- **A report on a market profile reaches a person's numbers only when they show a new reports
  proof:** up to 30 days later for their own numbers, since a proof on a signing up to 30 days old
  still counts, and up to 60 on a market profile's page, whose trust proof can be 30 days older
  still. The report, and any review, show on the reported profile's page at once.
- **Judgment sees only people who keep their proofs fresh:** a reported person who stops making
  reports proofs leaves the Judgment of those connected to them as it was. Their market profiles go
  Outdated, and anyone connected to them can remove the connection.
- **A connection with no fresh proof on one side gives nothing** until they come back: their voice
  is 0 while their People profile is Outdated.
- **A market profile needs its person's People profile,** a reports proof on it and a trust proof:
  without them it is Outdated, and what it writes waits.
- **Someone reported who abandons a profile keeps their last voice** on what they already wrote from
  it: stopping their proofs hides their own numbers, never what they said.
- **Only someone who shook hands can report:** a report counts only with a handshake, so whoever
  takes money before tapping cannot be reported.
- **A tap's date is its sender's own word.**
- **A handshake is carried in each review and report:** one written again without it, as an AI that
  holds no main key writes it, stops counting.
- **A report written in a market that later leaves the directory stops counting,** since its
  writer's profile does.
- **Few profiles protect less:** in a small list, the trust a person copies, or their reports total,
  can point at their one leaf.
- **A reported person is easier to link:** a reports total, and each slice's total in a reports
  proof, can narrow which market profile was theirs.
- **One report weighs its writer's whole voice:** a newcomer's single false report, after a deal,
  takes a person with no connections from 50 to 30; only their connections lift them back.
- **Two of one person's market profiles can rate or report each other,** with a handshake between
  them: nothing here links them (FAQ).
- **Trust doesn't see checks:** ten face checks connected to each other reach 85; their badges, and
  so their voices, tell them apart.
- **A rating is shown as it is:** one 10 from a newcomer shows 10, with a count of 1.
- **Only its own lists:** a proof against another index's lists counts for nothing here.
- **Only the hosts it lists:** a profile whose folder lives elsewhere is not here.
- **Losing the volume loses the key,** the address every statement and signing was made with, every
  signing, when each proof was first seen, and what it remembers.
- **Everything after reading is computed again each pass,** in one process, each proof checked once;
  one sitemap file; a profile's page lists every entry about it; search reads every match before it
  pages.
- **Where takes the first place found:** a name many towns share finds the one the order puts
  first.
- **A place's name says only what is near its circle's centre:** the nearest town or city section
  big enough for the circle, of 500 people or more, however far; never that the circle lies in it.
- **Only the names GeoNames gives:** a town missing a name people use is not found by it, and
  states and countries are as GeoNames writes them, often in English: "München, Bavaria".
- **Another name is matched alone,** never with the context: "münchen germany" finds no Munich.
- **Words match from their start:** no spelling mistakes, no middle of a word.
- **A town's size is its band,** from its people, not its area.
- **The place names are as of the place stage's build:** GeoNames changes every day and keeps no
  old files, so two builds can differ.
- **Browsing by links goes market by market,** and filters live in the query, which some AI
  readers drop.
- **Pages in English only.**
- **Values as stored:** a number in its own unit and money in its own currency, never converted,
  so a price filter names one currency.
- **A market's fields filter by a choice or a number only,** one value or one range each: no
  filter on a date.
- **A hosting provider's own request logs** may hold each request's address and path.

## FAQ

**Why does search filter by a market's fields only once a market is chosen?**
A field means what its market's file says: two markets may give one name another piece or other
values. Within one market each name has one meaning, so a filter on it finds all it should.

**Why does a price filter need an amount?**
A market's filter form sends the currency and the per it shows every time, since a page with no
script cannot leave them out. If a currency alone filtered, a form sent for a rating would hide
every listing priced in another currency. So `price.currency` and `price.per` say what an amount is
in, and filter once there is one, `price.min` or `price.max`, or with `sort=price`.

**Why does a filter leave out a listing that says nothing in that field, when the markets match a
missing answer?**
Someone who filters by Spanish wants listings that say Spanish; one that says nothing may not have
it. The markets' `match` compares two answers of one field and leaves how fields combine, and what
a missing one means, to each index: this one counts only what a listing says.

**Why does a profile no one rated sort at its market's average, and not last?**
Search adds the market's average to every profile's ratings, as one more rater; with no other rater,
the average is all there is. A profile rated below the average sorts below one no one has rated yet:
its ratings say it is worse than the market's usual. Its page still says it has no rating.

**Why a connection both ways, and not a vouch?**
A vouch is one person's word about anyone, a stranger included; a connection is two people who
each say they know the other, as neighbours do, and either can end it. Trust here is what the
people who know you say, so it counts the tie, not the one-sided word.

**Why must a review or a report carry a handshake?**
So it comes from someone who dealt with the profile it is about. Two taps, each signed by one
side's main key, are what a deal leaves that no one else can make; without them, anyone could rate
or report anyone. The markets say what a handshake is; requiring one is this index's choice.

**What if a circle of friends are all connected to each other?**
They lift each other, as people who know each other should, and no one in it is reported, so no
one's Judgment falls: ten face checks reach 85 each and leave New. Each needs a verification of
their own, one real person each, and each connection weighs a voice, so a circle of newcomers
starts slowly: one connection between two newcomers moves each from 50 to 60. A circle connected to
someone who is then reported loses Judgment together, and so voice.

**What if a newcomer is connected to family, then scams?**
Connected to three family members, each a newcomer, they reach 70. Two buyers who dealt with them
report their market profile; once the newcomer shows a new reports proof, as they must within 30
days or go Outdated, their trust falls to 35, and each family member's Judgment to 50, their voice
with it, until they remove the connection. If the newcomer stops proving instead, their market
profile goes Outdated, the reports stay on its page and in the reports list, and the family's
Judgment does not move (Limits).

**What if someone reports me falsely?**
Only someone who dealt with you can, since a report counts only with a handshake, a tap from each of
you. One report from a newcomer weighs 0.4, three times a connection of the same voice, and takes
someone with no connections from 50 to 30. It shows on your page beside the reviews you have, and
the people you are connected to lift you back: connected to five newcomers, you are at 55 after it.
A report weighs its writer's voice, so a reporter others have reported, or connected to people who
were, weighs less.

**What if someone reports everybody they deal with?**
Their reports share their voice: a newcomer's 100 reports weigh 0.004 each, and take someone with no
connections from 50.0 to 49.7, still shown 50; 1,000 weigh 0.0004 each, which the reports list holds
as 0. Reporting more weighs less, not more.

**What if I stop refreshing my proofs?**
A reports proof counts for 30 days after the signing it was made on, unless that is still the
newest. After that your People profile is Outdated: no trust, voice 0, so your connections give no
one anything and you are left out of others' Judgment. A trust proof counts the same way on the
trust list, so your market profiles go Outdated too, their own numbers hidden. What they already
wrote still counts, at the last voice they showed; what they write while Outdated waits. A new proof
brings everything back at the next pass.

**Why do rounds move half as far once the biggest move stops shrinking?**
So the rounds always end. Each voice here only rises when another rises, so whole moves settle on
their own and the halving changes nothing, within `tolerance`; it is there so a pass ends whatever
the connections are.

**Can one of my other profiles rate, report or connect with me?**
A connection comes only from a People profile, and a seed has one, so no. A review counts between
two profiles of one market, and a report between two market profiles with a handshake, so two of
your market profiles could, tapping each other from one seed; nothing here can link two profiles of
one seed, so this index cannot catch it. A rater's reviews of one profile, across all its listings,
count as one score, so many listings don't multiply it, and a report on your own profile counts
against you.

**Why its own place file, and not a service to ask?**
Two programs that need the same thing each hold their own copy, rather than one calling the other:
nothing waits on a service being up, and the words typed in Where never leave the index.
