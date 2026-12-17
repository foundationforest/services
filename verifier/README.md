# verifier

## In short

- **What:** The verifier the Forest Foundation runs, at verifier.forest.foundation. It checks that you are one real person, by a selfie (free) or by a government ID (paid), and signs for it. Your device then proves on each profile that a checked person is behind it. The verifier never learns which profiles are yours.
- **Ours to choose:** how it checks (a selfie through Didit, its check provider), that each person is checked only once, what it charges, and what it keeps. To count each person once, something has to be remembered: Didit keeps a template of your face, and any name an ID check left with it goes after about a day, and the verifier keeps a number only your seed makes, which face goes with it, and what it signed. After an ID check it also keeps scrambled copies of your name, birth date and document numbers. Every column is listed under [What it keeps](#what-it-keeps), and a test ties that list to the database.
- **Why it stays good:** A check is only worth what indexes make of it. Every proof names the verifier that signed it, and each index sets how much that verifier counts. If this one fails you, another verifier can check you, and your profiles stay the same.
- **Holds:** It keeps only what its table lists. It logs no request. Nothing it keeps ties you to a profile. It signs only for a check that passed. ([Promises](#promises))
- **Stops:** It trusts Didit's decisions. A twin or a look-alike can be refused, and nobody reviews a refusal. Someone who deletes their face can be checked again on a new seed. An ID check's scrambled copies stay five years, so passing it twice takes one of the gaps its Limits list. Someone who loses their seed cannot delete their face, so a new seed of theirs is refused the face check. It is for people 18 and older: an ID check refuses anyone younger, and the face check refuses a face that looks under 16. ([Limits](#limits))
- **Leaving:** you can delete your face, for good. See [Leaving](#leaving).
- **On the test network:** some of this runs differently until the real launch. [The list](https://github.com/foundationforest/.github/blob/main/profile/README.md#on-the-test-network) says what, and what replaces it.
- **Try it:** the face check in the app. `GET https://verifier.forest.foundation/` shows its keys and the exact texts you agree to.
- **The rules it follows:** [standards/verifiers](https://github.com/foundationforest/standards/tree/main/verifiers).

## What it is

A verifier: it checks that you are one real person, by your face or a
government ID, and signs a verifier's signature for your number at it, so your profiles can show a
verification proof without saying who you are or which of them go together. Anyone can sign for
people; the main way is a verifier like this one, and each reader decides which verifiers count. The
Forest Foundation runs this one; it took the old verifier's place at what this README calls
the switch. It is for people 18 and older: each person says so, the ID check refuses a birth date
under 18, and the face check refuses a face Didit estimates under 16. It keeps your number, the signatures it signed
you and, after an ID check, scrambled copies of your name, birth date and ID numbers; Didit, its
check provider, keeps a template of your face ([What it keeps](#what-it-keeps)). No key of yours, no
account.

## How it works

| Word | What it is |
|---|---|
| number at a verifier, "N" | Derived on your device from your seed (the secret on your device) and the verifier's name ([keys](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)) |
| verifier key | A published key a verifier signs with ([Its keys](#its-keys)) |
| facts list | What a check saw, each fact a name, a value and a salt; the facts are its `factsNumber` |
| verifier's signature | A verifier key's signature over the verifier's name, N and the facts ([the standard's](https://github.com/foundationforest/standards/blob/main/verifiers/README.md#the-verifiers-signature)); "a signature" below. It stays with the person |
| verification proof | What a profile's folder carries: a proof, made on your device, that its seed holds a signature from a verifier key, showing neither |
| session | One Didit check, on one of three Didit workflows |
| N's hash | `vendor_data`, on each of N's sessions, so Didit groups them as one Didit user: HMAC-SHA256 of N's 32 bytes under the `vendor-data` key, in hex |
| payment | What `POST /id/payment` answers, which opens N's ID sessions ([The payment](#the-payment)) |
| hold | The ID check's price, held at Stripe till it is taken or cancelled |
| scrambled copy | A keyed, one-way, slow scramble of a name and birth date, or of a document number |

### What it keeps

One SQLite file of its own, fourteen tables, each column here in backticks; hashed is SHA-256, and
`secure_delete` overwrites what it deletes.

| Table | What | For how long |
|---|---|---|
| `sessions` | Each session that gave a signature: its id, hashed (`hash`), N (`number`), which check it was (`kind`) and whether its signature was new (`gift`) | As long as it runs |
| `signatures` | N's (`number`) first face signature and every ID and strong one, each as its `key`, its `facts` and its 64 bytes (`signature`) | As long as it runs |
| `face_tries` | How many face checks N (`number`) used (`tries`) | As long as it runs |
| `gifts` | Each N (`number`) given its face gift, with the gift's reference, hashed (`reference`), and when its session was first signed (`at`) | N as long as it runs; the rest an hour |
| `id_gifts` | Each ID check's gift: its session's id, hashed (`session`), its reference, hashed (`reference`), and when (`at`) | An hour |
| `to_delete` | Each session that gave a signature: its id in clear (`session_id`), which check (`kind`), when first signed (`signed_at`), and whether Didit is to keep its face (`keep_face`) | Till Didit deletes it, an hour after its first signing |
| `opened` | Each session it opened that gave no signature: its id in clear (`session_id`), which check (`kind`), when (`opened_at`), its `try`: for an ID session which of its payment's, with the payment hashed (`payment`) till it is used up, and the `country` and `document_type` asked; for a face session whether it counted | Till it gives a signature, else a day; an ID session not refused, till its payment is used up or was held 23 hours ago, if that comes first |
| `refused` | Each session refused: its id in clear (`session_id`), the `code` the app is told, its `vendor_data` and id hashed together (`owner`), and whether Didit deleted it (`gone`) | A day after it opened |
| `payments` | Each payment that opened a session, hashed (`hash`): how many sessions it opened (`tries`), whether it is used up (`used`), and when Stripe says its money was held (`at`) | 30 days after it was held |
| `country_tries` | For a payment, hashed (`payment`), and a country [`ways.json`](#the-ways) limits (`country`), its strong sessions of that country (`tries`) | With its payment |
| `copies` | After an ID check, each scrambled copy (`value`) and its `kind`, `name`, `number` or `personal` ([below](#counting-each-person-once)); for a `number` copy, which of this verifier's keys signed for its document, ID or strong (`key`); beside N's hash (`owner`) | Five years after Didit first kept N's face |
| `faces` | N's hash (`owner`), once Didit keeps its face: the day its five years end (`until`); whether it ended before, deleted by its person or not kept by Didit (`deleted`); the id Didit gave the template (`template`), so the sweep purges it by its id and a match on it is known as N's; and the day Didit said it purges it (`expires`). N's face is held till the earlier of the two days | Till its five years end; `template` and `expires` till then, unless the face ends before |
| `strays` | The id of each template Didit kept under no user beside N's one, unasked, when it deleted N's Didit user (`template`) | Till the sweep purges it |
| `deletions` | N's hash (`owner`), once its person deletes its face: the day it was asked (`runs_at`) and the day it ran (`done_at`) | 90 days after it ran |

| Elsewhere | What | For how long |
|---|---|---|
| Didit | A template of your face (numbers, no photo), on N's Didit user while it lasts, then under no user: only the file says whose it is | Till you [delete your face](#leaving), the five years end, or the day Didit said it purges it, the first of these |
| Didit | N's Didit user: when its newest session opened, and after an ID check your name, birth date and ID's country | 25 to about 26 hours after its newest session opened, at the [hourly pass](#the-sweep); longer while Didit does not answer |
| Didit | A session's selfie, short video, ID photos, what it read and the government step's answer | An hour after its first signing; one that gives no signature, a day at most |
| Stripe | How you paid, your email, name and country, sometimes a postal code, your network address | As Stripe's own terms say |

### Leaving

- **Deleting your face:** your app asks `POST /delete` with N, whose face Didit must hold, and it
  runs with the request: N's Didit user deleted, with every session of it and any template on it,
  then N's template, kept with no user, purged by its id. It answers
  `{"deletion": {"state": "done", "doneOn": "<YYYY-MM-DD>"}}`, and `POST /signature` the same
  `deletion` for 90 days, so the app can show a deletion its person did not make. Nothing undoes it,
  and anyone who knows N can ask it ([Who knows your number](#who-knows-your-number)). When Didit
  does not answer, the deletion is still asked, `{"state": "requested", "runsOn": "<YYYY-MM-DD>"}`,
  and the next [sweep](#the-sweep) Didit answers runs it.
- **What stays:** your number, with its tries, dates and gifts, as
  [What it keeps](#what-it-keeps) lists; your signatures; and the copies till five years after Didit
  first kept your face, so till then a new seed of yours gets no ID signature here. N's next check
  keeps a template again, till that same day.
- **Another verifier** gives you another number from the same seed. Your profile ids come from your
  seed and their labels, so none changes: a profile shows the new verification proof beside this
  one's, or instead of it.

### Who knows your number

N is no secret: your app sends it with each request, and the verifier keeps it. Someone else who
learns it, from a leaky app, can:

- read what `POST /signature` answers ([asked back](#the-signatures));
- delete N's face, at once;
- use N's free face check, while Didit keeps no face of N's;
- put their own face on N with a check of their own, a paid ID check once N's free face check is
  used, at once, deleting N's face first if Didit holds one. What it signs is no use to them without
  the seed, but the person's own checks are then refused, `different_face`, till that face is
  deleted.

They cannot make any proof, which takes the proof secret behind N; learn a profile, a name or a
document; or get a facts list, which comes only with the answer that signed it, to whoever holds its
session.

Whoever runs the verifier can do more: its secret makes N's hash, which names N's Didit user, and its
Didit key reads the name, birth date and ID's country kept there while that user lasts, and, while
Didit holds a session, its photos and what it read; its file says whose face each template Didit
keeps is. They still cannot make a proof or learn a profile: your profiles' keys
are made from your seed and their labels, and only your seed connects them.

### The path of an ID check

```mermaid
sequenceDiagram
    participant A as App
    participant V as Verifier
    participant S as Stripe
    participant D as Didit
    participant H as Our host
    A->>V: POST /id/payment, with N
    V->>S: a Checkout Session that holds the price
    V-->>A: the payment, N locked in it
    A->>S: the person pays, on the payment page
    A->>V: POST /id/session, the payment, a way and a country
    V->>S: is the price held, and since when?
    V->>D: a session on that way's workflow, under N's hash
    V-->>A: the session and its page
    A->>D: the person takes the check
    A->>V: POST /id/signature, the session, N, the payment and a gift
    V->>D: the decision, with its faces like the selfie, and the selfie
    Note over V: its rules, then the scrambled copies, one check at a time
    V->>S: for a new signature, is the hold still there?
    Note over V: the signature kept
    V->>S: take that hold for a new signature, else cancel it
    V-->>A: the signatures, and a ticket
    A->>H: the ticket, for credits
    Note over V,D: an hour later, the sweep deletes the session at Didit
```

The face check takes the same path without Stripe. The app drives every step.

### The three checks

All three are sessions in one Didit application, so each is compared with every other person's
checks there; each has its own Didit workflow ([Didit](#didit)).

| | Face check | ID check, photo way | ID check, strong way |
|---|---|---|---|
| Opened by | `POST /face/session` with N | `POST /id/session`, `"way": "photo"` | `POST /id/session`, `"way": "strong"` |
| Didit checks | A live person, and the face under other users | Also a document of the country picked, and the face against its photo | Also a government step: the country's register, or an identity app the person signs in with, confirms the document's person. None has answered this code for real yet ([Limits](#limits)) |
| Signs | A face signature | An ID signature, and a face one if N holds none | A strong signature, and an ID and a face one for each N holds none of |
| Gift | `FACE_CREDITS`, once a number | `ID_CREDITS` with a new signature | The same |

- **One free face check,** with up to three selfies, the face workflow's three takes
  ([Didit](#didit)): its try is a face session of N that Didit finished and an app asked a
  signature of, signed or refused (any `403` but the four unfinished ones, [below](#before-it-signs)),
  counted once; then `409 face_tries_used`. A pass is the try too, as each face check costs the
  foundation Didit's price; a lost signature comes back from `POST /signature`.
- **No face check while Didit keeps N's face,** `409 face_kept`: Didit keeps it under no user once
  N's Didit user goes, and the face workflow, which declines a face it has seen, would decline N's
  own. An ID check signs N a face signature beside its own when N holds none.
- **Free face checks close** when Didit can open no more, as each is paid from the foundation's
  balance there ([Didit](#didit)): once Didit refuses a new face session for want of credits
  (`POST /v3/session/` answering `400` with a `detail` about credits, or a `402`, or the code
  `insufficient_credits`), for 5 minutes (`FACE_CLOSED_FOR_MS`), kept in memory, Didit not asked
  again; then the next `POST /face/session` asks it again. Or by hand, `FACE_CLOSED`, whatever the
  balance. Closed, `POST /face/session` answers `409 face_closed`, after `face_tries_used` and
  `face_kept`, and `GET /` says `face.open` false. Nothing else closes: a face session already open
  is still signed, a signature handed back, a face deleted, and an ID check opened as ever
  ([The payment](#the-payment) says what Didit with no credits does to one).
- **One Didit user a number:** Didit's workflows leave a user's own checks out of their face search,
  so a person's checks while their Didit user lasts never refuse each other.

### The ways

The photo way takes a document of any country Didit reads; the strong way, one of a country
`ways.json` lists, by ISO 3166-1 alpha-3 code, with its government step by Didit's name:

| Government step | Countries |
|---|---|
| `register`: Didit asks the government's own list of people | Argentina, Brazil, Nigeria, Panama, South Africa (`"tries": 1`) |
| `wallets`: an identity app, the government's or a bank's | Belgium, Czechia, Denmark, Estonia, Finland, Germany, Latvia, Lithuania, the Netherlands, Norway, Sweden |

- **Read at start,** and refused unless each country is three capitals with a `register` or
  `wallets`, not both, names lower case, and any `tries` from 1 to 5. A country's `tries` sets two
  things: how many strong sessions of that country one payment opens, three without it, and how many
  times Didit asks its register in one session, twice without it. `GET /` serves the list as
  `strong.ways`; `npm run strong-graph` prints from it the strong workflow's graph, set at Didit by
  hand: the photo step only in these countries, then each one's government step, any failure a
  decline.
- **The government step passed** when each is approved, is one `ways.json` names for the country,
  and returned the document's birth date, as the same text, and name: in capitals, no accents or
  apostrophes, every word of the shorter name in the longer, as a register may hold more names than
  a document. A one-word name matches only a one-word name: a given name alone would pass anyone
  named Ada.

**Opening an ID session:** `POST /id/session` takes the payment, `way`, `country` (three capitals)
and, when the app asks, `documentType`: `P` passport, `ID` national identity document, `DL` driving
licence, `RP` residence permit. Didit gets them as `expected_details`, so its page skips its own
screens. A payment with no try left answers `409 payment_used`; one whose country's `tries` are
used, `409 strong_tries_used`. When Didit answers the same user's unfinished session again, the same
payment, way, country and type get it back, the try given back; others get a new one, the old one
deleted at Didit.

### Before it signs

In the code's order; the first that fails answers. The face check takes steps 1 to 5, 9 and 10. A
code with no status is a `403`.

| # | It must hold | Else |
|---|---|---|
| 1 | An ID session that gave no signature and holds no refusal: its payment was held under 23 hours ago (checked first, and again in the queue). The session gave no signature to another number, nor gave N one over an hour ago; an ID session's payment opened it and is not used up | `409 check_ended`; `409 session_used`; `402 not_paid`, `409 payment_used` |
| 2 | No refusal is kept for it | Its code, without asking Didit; one kept for another number, `409 session_used` |
| 3 | This verifier opened it as this check, or it gave a signature, so a made-up session id never reaches Didit; and Didit knows it, on this check's workflow, and, if approved, it ran each step its check needs: liveness, and for an ID check the document and the face match | `unknown_session`, `wrong_workflow` |
| 4 | Its `vendor_data` is N's | `409 session_used` |
| 5 | Didit's status is Approved; on the strong way, the government step passed. For the face check, the face Didit estimates is 16 or older (`FACE_AGE`, the liveness step's `age_estimation`), or Didit gives no estimate; the estimate is kept nowhere, file or log | Declined or In Review: Didit's refusal, below. Expired or Abandoned: `expired`, so the app opens a new one. Else `not_approved`: it asks again once the person is done. On the strong way, `government_mismatch`. A younger face, `face_young`, a try like any refusal, so the app can offer the ID check |
| 6 | The document's country is the one picked | `wrong_country` |
| 7 | On the strong way, each government step is one `ways.json` names for it | `government_mismatch` |
| 8 | Didit read a name, a plausible birth date and a document number | `id_unclear` |
| 9 | [The face model](#the-face-model) finds a face in the selfie | `face_unclear` |
| 10 | [The same face](#the-same-face); then, for an ID check, the birth date says 18 or older on the UTC day (`ADULT_AGE`) | `different_face`; `under_18`, which ends the payment, its hold cancelled at once, whichever try it was, with no scrambled copy made. When the number holds a face and the selfie is that face, the face is deleted as a deletion due now, which the next sweep runs, and the file forgets the number's face signature, so `POST /signature` never hands it back; its free face tries count as used, so it opens no new face check; a face session asked again after this is not signed again (`session_used`); the refusal keeps no owner that ties it to the number, and a request beside it, asked across midnight, is refused at its keep; its gifts stay |
| 11 | One check at a time, [the scrambled copies](#counting-each-person-once) match no other number | `known_person`, `known_document`, `known_name` |
| 12 | A new signature: its hold is still there, holding the money or taken in full before. Then the signature is kept, and only then the hold taken | `409 payment_used`: it was cancelled, and nothing is kept |

**Didit's refusal** is the first of these that a warning on Didit's decision says; `src/didit.ts`
sorts Didit's warnings into them:

| Code | Didit saw |
|---|---|
| `known_face` | Another person's face |
| `wrong_country` | A document not of the country picked |
| `face_mismatch` | A selfie that is not the ID's photo |
| `id_unclear` | A document unreadable, expired, not accepted or altered |
| `face_unclear` | No live face, or one not seen well |
| `government_mismatch` | On the strong way, nothing above, and a government step that failed |
| `other` | Anything else: a blocklist, a decline by hand, no warning |

- **A refusal is kept,** but the four unfinished ones (`not_approved`, `expired`, `unknown_session`,
  `wrong_workflow`): asked again, the same code, unless its payment is used up (step 1).
- **It ends a payment,** its hold cancelled: `known_person`, `known_document` or `known_face` on any
  session, as no other try can pass; any other `403` but `not_approved`, `unknown_session` and
  `wrong_workflow` on its third.

### The same face

A number whose face Didit holds gets a signature, of any check, only for a selfie of that face, so a
number someone learned, or a seed two people share, gets none for a second face. Each session's
decision lists the faces Didit found like its selfie, past Didit's own threshold
(`liveness_checks[].matches`): five at most a liveness step, faces of Approved sessions and templates
Didit kept, never of the session's own Didit user. Once N's Didit user is gone, Didit keeps N's
template under no user, so the list names it, by the id `faces` keeps, when the selfie is like it.
Only when it does not, as in the day N's Didit user lasts, when Didit keeps N's face on that user and
leaves it out of the list, the verifier sends the selfie to Didit's face search
(`POST /v3/face-search/`, `save_api_request` false, so Didit keeps nothing of it), once a check and
not again within its hour. It answers up to five faces most like the selfie, of every Didit user. A
face is N's when it is:

- **a template Didit kept:** N's, by the id `faces` keeps, or one still on N's Didit user;
- **a session** N gave a signature to, under N's hash, never one that gave none, which anyone knowing
  N can open.

It passes when one, at a similarity of 90 or more (`SAME_FACE`), Didit's strong match, is N's.
Whatever signatures N holds, it is skipped only when Didit holds no face of N's, never kept, deleted,
not kept by Didit, or past its five years or the day Didit said ([FAQ](#faq)), and for a session
asked again within its hour. The face search's selfie is the only photo the verifier sends Didit.

### Counting each person once

An ID signature counts one person, so the verifier keeps, for each ID and strong signature, beside
N's hash, scrambled copies: Didit keeps no ID check past its hour, and its ID workflow takes no
action on a known face ([Didit](#didit)). The copies are what stops one person getting ID signatures
on two seeds.

| Kind | Of |
|---|---|
| `name`, one | The first given name and first family name, from the document's machine-readable zone when it has one, else as Didit read them; and the birth date Didit read, never the zone's two-digit year |
| `number`, each | The document number, and any national number, each with the document's country; under each of this verifier's keys, ID or strong, that signed for the document |
| `personal`, with a national number | The document's country and type: the mark that N showed a national number on such an ID |

A name is cleaned to capitals, no accents or apostrophes, anything not a letter a space, then its
first word, by no country's rule, so the same person's ID from another country matches by name; one
number from two countries is two documents. Each copy is scrypt (N = 2^16, r = 8, p = 1: 64 MB, a
fifth of a second) of the kind and its details joined by 0 bytes, salted with the `copies` key: the
same details always the same value. Without the secret no guess can be tested; with it, every birth
date in a century for one name takes one machine about two hours.

At step 11, against another number's copies, the first that applies:

| What matches | That number's face | Then |
|---|---|---|
| The name copy | Held at Didit, and the session's list of faces like the selfie names it | `known_person` |
| A number copy | Any | `known_document` |
| The name copy | No longer held: deleted by its person, not kept by Didit, or past the day Didit said | `known_name`, unless both IDs are of one country and type and show national numbers, which then differ: two people |
| The name copy | Held, not named so | Passes: namesakes, both kept |

- **Whose face the list names** is the list's own answer ([The same face](#the-same-face)): Didit
  names only faces past its own threshold, so a face named is the same face. A template is the
  number's whose `faces` row holds its id, or, one the file does not know, the number whose Didit
  user it is on; a session, the number it gave a signature to, read in step 11's queue, so a check
  whose list names another check of the same face sees that one's signature once it is given.
- **A number that holds an ID or strong signature** is never refused by the name copy, and its own
  document is no match.
- **One at a time:** step 11 shares one queue with taking the hold; scrypt runs before, on its own
  thread.

### The signatures

Signed with the standard's `signPerson`, answered in its JSON, the list beside it ([the facts
list](https://github.com/foundationforest/standards/blob/main/verifiers/README.md#the-facts-list)):

```
{"key":"<its verifier key>","name":"<its name>","number":"<decimal>","facts":"<decimal>",
 "signature":"<64 bytes in base64url>",
 "factList":[{"name":"model","value":"opencv-sface-2021dec","salt":"<decimal>"},
             {"name":"embedding","value":"<base64url>","salt":"<decimal>"}, …]}
```

| Key | Its facts, in order; a new recipe is a new key |
|---|---|
| face | `model`, the face model's name; `embedding`, the 512 bytes it gives for the selfie, base64url |
| ID | Those, each text field Didit read from the document, of a fixed list, under Didit's name, in the order of the names, then `confirmed_by`: `photo` |
| strong | The same, `confirmed_by` the government step's name, such as `mitid` |

The signatures beside the one a check gives come from its session, with its salts, and no rule or
gift of their own; an ID one beside a strong one is the strong one's list.

- **The fields** are the seventeen names of `DOCUMENT_FIELDS` (`src/didit.ts`) and each text in
  Didit's `extra_fields`, as `extra_fields.<its key>`; one not read is absent. Never an image, a
  status, what Didit works out from them, the machine-readable zone or a barcode as read, or what
  the government step returned.
- **The face's numbers** are in every signature's facts so that a person can later show they are
  the one verified: a facts proof shows up to eight facts to one reader, who compares `embedding`
  with their live face by the same model. Nothing reads it yet, and nothing here makes a facts
  proof. Its costs: the 39 MB model in the image, every selfie passing through the verifier's
  memory, and the model's training data's terms (Limits).
- **The facts** are the root of a Poseidon tree, a leaf a fact. **Each salt** is the first 31 bytes,
  big-endian, of HMAC-SHA256 of the session's id, a 0 byte and the fact's name, under the `fact-salt`
  key: the same session, within its hour, signs the same.
- **A new signature:** N holds none for its document under that key, by its number copies; only it
  takes the hold and carries a gift. A document already signed under that key is signed again,
  another signature kept beside the first, with no hold and no gift.

**Asked back:** `POST /signature` answers N's first face signature or `null`, every ID and strong
one, each without its list, `faceTriesLeft` and `deletion`. A list comes only with the answer that
signed it, or within its hour.

### Its keys

One secret, 32 random bytes made at the first start that finds none, kept in
`verifier-secret.json`, `{"secret":"<64 hex>"}`, beside its database, readable by its user alone;
never in a variable, printed or logged. Each key is derived from it [as the standard derives
keys](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)
(HKDF-SHA512, an empty salt, the text as info), 32 bytes, and a text never changes, as it would
derive another key:

| Text | The key |
|---|---|
| `face-key`, `id-key`, `strong-key` | The verifier keys (`verifierKey`), one a check, so a reader weighs them apart |
| `sponsor` | The sponsor key, Ed25519, for the gifts' tickets |
| `vendor-data`, `fact-salt`, `payment`, `copies` | N's hash, the salts, N locked in a payment, the copies' salt |

No key holds money. At each start the verifier forgets a kept signature its keys did not sign; a
face one forgotten gives N its free face try back, and Didit still holds N's face, so N can delete
it and its next checks are held to it: while Didit keeps it, N's face signature comes with its next
ID check. `GET /` serves, in canonical JSON:

| Field | What |
|---|---|
| `name` | Its name, the old verifier's, which never changes: every N is derived from it |
| `face` | The face key, its `facts` names, `consent`, `deletion` and `open`, false while free face checks are closed ([The three checks](#the-three-checks)) |
| `id` | The ID key, its `facts`; `forSale` and `testPayments`, true with a Stripe key and a test one; `price`, `{"amount", "currency"}` as Stripe's Price says it, or `null` till Stripe says it; `tries`, 3; `cancelRight` |
| `strong` | The strong key, its `facts`, `ways` |
| `recipe`, `consent`, `agree` | How its facts are made; the ID check's consent screen; the line the person ticks |
| `gift` | With gifts: `{"face", "host", "id", "sponsor", "strong"}` |

It asks Stripe the price at start and every sweep, so the face check never waits for Stripe.

### The payment

- **`POST /id/payment`** answers the payment and, with no `returnUrl`, the payment page's client
  secret; with one on an origin in `APP_ORIGINS`, Stripe's own page, which sends the person back
  there. Before Stripe has said its price, `502 payment_unavailable`.
- **The payment** is the Checkout Session's id, a dot, and N locked by AES-256-GCM under the
  `payment` key, the id bound in: it opens sessions for N alone, and Stripe never sees N. The app
  keeps it, as Stripe sends the person back to `returnUrl` as it is, paid or not: so neither the
  file nor Stripe holds N beside a payment.
- **Paying only holds the price** (`capture_method=manual`). Each `POST /id/session` asks Stripe
  whether the payment is the verifier's (`metadata.check: id`), holds the money, and since when: if
  not, or held 22 hours ago or more, `402 not_paid`. Each session takes a try; one Didit does not
  open gives it back. So with no credits at Didit, `POST /id/session` answers
  `502 face_check_unavailable`, its try given back and the hold kept, till the app cancels it
  (`POST /id/cancel`) or the search for old holds does. The answer says how many tries the payment
  has left (`triesLeft`).
- **An ID check ends 23 hours after its payment was held, at the latest** (`ID_CHECK_FOR_MS`),
  whenever its session opened: after that `POST /id/signature` answers `409 check_ended`, checked
  when it is asked, again in the queue, and again by the time Stripe gives after the look, and the
  sweep deletes the session at Didit. A session signed before still gives the same signatures
  within its hour, and a refused one keeps its code. So does an ID session whose payment is used
  up, which can give no signature: no ID session outlives its hold.
- **The price is taken only after the signature is kept, so it is never taken for nothing.** A new
  signature asks Stripe once whether the hold is still there: its PaymentIntent holds the money, or
  took it in full before. Then it is kept, which uses the payment up, and the hold is taken, asked
  once, by the PaymentIntent that look found. A session asked again within its hour uses nothing.
- **A hold found cancelled** before the keep is `409 payment_used`, nothing kept, the payment used
  up. One cancelled between the look and the taking leaves the signature kept and given, and that
  check free. A taking Stripe does not answer is logged, and the search for old holds cancels the
  hold unless Stripe took it after all.
- **The hold is cancelled,** and the payment used up, by a refusal that ends it, a signature that is
  not new, `POST /id/cancel`, or the search for old holds: every 15 minutes Stripe is asked for the
  verifier's holds made 23 hours 30 minutes ago or more (`HOLD_FOR_MS`,
  `status:'requires_capture' AND metadata['check']:'id' AND created<…`), each one's status is
  checked, as a search can lag, and it is cancelled. That is half an hour after its check ended, so
  a hold is never cancelled while its check can still pass, nor between the look and the taking,
  which waits 20 seconds at most for Stripe; the search does not hold the queue. So a hold is
  released within 24 hours of paying. A cancel Stripe does not answer is logged and left to that
  search. No webhook.

`POST /id/cancel` answers by what became of the money: `200 {"cancelled": true}` for a hold
cancelled, now or before, as after a signature that was not new; `409 payment_used` once the price
was taken; `402 not_paid` for nothing held. Without `STRIPE_SECRET_KEY`, `/id/payment`,
`/id/session`, `/id/signature`, `/id/cancel` and the page answer `503 not_for_sale`.

**The payment page.** Any app can send the person to Stripe's page; the main way is this page,
framed in the app: Stripe's embedded Checkout (`ui_mode=embedded_page`,
`redirect_on_completion=never`), with only payment methods that need no other page.

| | |
|---|---|
| Address | `/id/pay#<clientSecret>`: a browser never sends what follows `#` |
| Framed by | `APP_ORIGINS` alone: `Content-Security-Policy: frame-ancestors`, or `'none'` |
| Apple Pay, Google Pay | `Permissions-Policy: payment=(self "https://js.stripe.com" "https://checkout.stripe.com")`, and `allow="payment"` on the frame |
| Stripe's script | `https://js.stripe.com/endive/stripe.js`, on this page alone |
| Paid | One message, `"payment_done"` (`PAYMENT_DONE`), posted to each origin in `APP_ORIGINS`, never `"*"`, and outside a frame to no one: it says only that the person is done, as Stripe's page does by sending them back |

### The gifts

With `HOST_URL`, a signature asked with a gift brings credits at that host
([the host](../host/README.md#money)). The app makes a salt, and from it and the folder a
reference (`giftReference`, `host/client/`), and sends `"gift": "<the reference>"`. For a
signature that brings one ([The three checks](#the-three-checks)), the verifier keeps the
reference's hash for the session's hour and answers `"gift": {"ticket": …}`, signed by its sponsor
key (`src/ticket.ts`): that host, reference and credits. Else `"gift": {"error": …}`: `no_gift`, with
no `HOST_URL` or a gift of 0 credits; `bad_gift`, not a reference; `given`, another reference, a
signature not new, or past the hour. The same reference in the hour gets the same ticket; a gift
never holds back a signature. The app redeems the ticket with the folder and the salt, the main way
into its Profiles folder; the verifier never sees the folder, and the host counts what its sponsor
key's tickets gave.

### The sweep

Every minute; what Didit or Stripe does not answer is tried at the next.

| When | At Didit |
|---|---|
| A session refused | Deleted at once, face and all, once an app asks its signature or the sweep asks Didit what it came to: an hour after it opened, then six. One refused after the six-hour ask goes when its time ends. How many times each was asked is kept in memory, so after a restart each open session is asked once more |
| A day after a session opened, unfinished | Deleted, face and all |
| An ID session not refused, 23 hours after its payment was held, or once its payment is used up, unfinished | Deleted, face and all: it can give no signature |
| An hour after a session's first signing | Deleted, keeping one face template (`retain_face_embeddings`, `face_retention_days` the days left till that face's day, rounded up, one at least) if Didit held no face of N's when it was signed, a first or one ended before, and none ended within the hour: numbers, no image, for face searches alone. Its id (`biometric_template_uuid`) and the day Didit says it purges it (`biometric_template_expires_at`) go in `faces`. When Didit keeps none, or the session is gone already, N holds no face, as after a deletion |
| The hourly pass: at the first sweep, then at the first an hour after the last list Didit answered | Each Didit user whose newest session opened 25 hours ago or more (`GET /v3/users/`, `last_session_at`), read again just before it goes (`GET /v3/users/{vendor_data}/`), deleted, with every session of it (`POST /v3/users/delete/`). It waits while that read says a newer session, or while N has a session that gave a signature and is not yet deleted, as the file says then. While Didit holds N's face, the templates on the user are listed (`GET /v3/biometric-templates/`), every one but N's purged, and only then the user deleted, N's kept under no user for the days left, rounded up, and the day Didit says it purges it put in `faces`. A purge Didit does not answer leaves the user till the next hour; a template Didit keeps beside N's unasked goes in `strays`, purged at the next sweep. Else Didit's default purges the user's templates with it |
| A face delete not yet run: one `POST /delete` could not finish, or a minor's own face ([Before it signs](#before-it-signs)) | N's Didit user deleted, with every session of it and any template on it, then N's template purged by its id (`POST /v3/biometric-templates/delete/`), as `POST /delete` runs it |
| Five years after Didit first kept N's face | N's template purged by its id, unless its person deleted it before |

A session deleted (`DELETE /v3/session/{id}/delete/`) takes all Didit held of it
([What it keeps](#what-it-keeps)) and its decision. Its Didit user, with what its checks left there,
goes in the hourly pass: 25 hours is a session's longest life, a day to finish and an hour after its
first signing, so no check of that user's is open then. The Didit application is the verifier's
alone: the pass takes each user whose `vendor_data` is shaped as a number's hash, and Didit lists
them newest first.

### Its logs

**Logged:** its port, that it made its secret, an error's kind, what Didit said it did with a face it
was to keep and kept no template of (its `face_retention_outcome`, or `gone` for a session it no
longer had), a hold found cancelled when its kept signature took it, a face check whose report
carried no age estimate (one line, nothing of the person or the session), that free face checks
closed as Didit has no credits, and why Stripe or Didit failed
(a `502`, a cancel, a taking after the keep, the search for old holds, the price, a face
deletion, a sweep's steps, the hourly pass's list, and how many users it could not delete and how many templates
in `strays` it could not purge, never which): the error's kind, its HTTP status and codes (Stripe's `type`, `code`,
`param`; Didit's `code`), each code only when shaped as one (lower case, digits, `_`, `.`, brackets,
64 at most, not a Stripe key or Checkout Session), else left out, or for the face, `no code`. Never
words.

**Public:** this code, these settings, `ways.json`, its name and verifier keys. **Secret:** the
secret, its locked copy's passphrase, `DIDIT_API_KEY`, `STRIPE_SECRET_KEY`.

### The face model

`src/face.ts` turns a selfie into 128 numbers, 512 bytes, close for one person's photos and far for
two people's: an open model with published weights any verifier can run.

| Piece | Does | Licence |
|---|---|---|
| YuNet `face_detection_yunet_2023mar.onnx`, OpenCV's model zoo | The face and five points: eyes, nose tip, mouth corners | MIT |
| SFace `face_recognition_sface_2021dec.onnx`, the same | The numbers, the face aligned to those points at 112 by 112 | Apache 2.0 |
| `onnxruntime-web` | Runs both, in WASM | MIT |
| `jpeg-js`, `pngjs` | Read the photo | BSD-3-Clause, MIT |

OpenCV's `FaceDetectorYN` and `FaceRecognizerSF` steps, written out, no native library; named
`opencv-sface-2021dec`; about a third of a second on one core, writing and logging nothing.
`npm run fetch` gets the models from OpenCV's Hugging Face pages, else this repo's release
`face-models`, checked by SHA-256. `FACE_MODEL=stand-in`,
with a Didit on this machine only, gives every photo one embedding, model `stand-in`.

## Its API

| Route | Body | Answer |
|---|---|---|
| `GET /` | | `200`, [its keys and texts](#its-keys) |
| `POST /face/session` | `{"number"}`, may add `"returnUrl"`, on an origin in `APP_ORIGINS` | `201 {"sessionId", "url"}` |
| `POST /face/signature` | `{"sessionId", "number"}`, may add `"gift"` | `200 {"signature"}` |
| `POST /id/payment` | `{"number"}`, may add `"returnUrl"` | `201 {"payment", "clientSecret"}`, or with `returnUrl`, `{"payment", "url"}` |
| `GET /id/pay` | `#<clientSecret>` after it | `200`, the payment page |
| `POST /id/session` | `{"payment", "way", "country"}`, may add `"documentType"`, `"returnUrl"` | `201 {"sessionId", "url", "triesLeft"}`: `triesLeft`, how many more sessions the payment may open |
| `POST /id/signature` | `{"sessionId", "number", "payment"}`, may add `"gift"` | `200 {"face", "id", "strong"}`, `null` for none |
| `POST /id/cancel` | `{"payment"}` | `200 {"cancelled": true}` |
| `POST /signature` | `{"number"}` | `200 {"face", "id", "strong", "faceTriesLeft", "deletion"}` |
| `POST /delete` | `{"number"}` | `200 {"deletion"}` |

A signature asked with a gift adds `"gift"`. N is the decimal text of the number the standard's
`verifierNumber` gives: no sign, no leading zero, below BN254's scalar order. A payment is
`cs_test_…` or `cs_live_…`, a dot, and 80 base64url characters. A body over 4 KB is refused. CORS
is open. Every code is in `src/codes.ts`. Errors are `{"error": "<code>"}`:

- **`400`:** `bad_request`, a body that is not a JSON object of exactly the route's fields, each a
  string; `bad_session_id`, `bad_number`, `bad_return_url`, `bad_payment`, `bad_way`, `bad_country`,
  `bad_document_type`, `no_strong_way`.
- **`402`:** `not_paid`.
- **`403`** ([Before it signs](#before-it-signs)): `known_person`, `known_document`, `known_name`,
  `different_face`, `known_face`, `wrong_country`, `face_mismatch`, `id_unclear`, `face_unclear`,
  `government_mismatch`, `other`, `unknown_session`, `wrong_workflow`, `expired`, `not_approved`,
  `under_18`, `face_young`.
- **`409`:** `session_used`, `payment_used`, `check_ended`, `strong_tries_used`, `face_tries_used`,
  `face_kept`, `face_closed`, `nothing_to_delete`.
- **Others:** `404 not_found`, `405 post_only`, `405 get_only`, `413 too_large`,
  `502 face_check_unavailable` (Didit), `502 payment_unavailable` (Stripe), `503 not_for_sale`,
  `500 internal`.

## How we run it

What the foundation sets, at https://verifier.forest.foundation, with the old verifier's name and
Didit application. The switch deletes what the old verifier kept and every Didit user of it, face
templates too; this one started with a new secret and file.

### Settings

| Variable | Default | What | Here |
|---|---|---|---|
| `VERIFIER_NAME` | `verifier.forest.foundation` | Its name, never changed | the default |
| `DIDIT_API_KEY` | required | The Didit application's key. A secret | "forest id"'s |
| `DIDIT_FACE_WORKFLOW_ID`, `DIDIT_ID_WORKFLOW_ID`, `DIDIT_STRONG_WORKFLOW_ID` | required | The three workflows; a session on another is refused | "forest id"'s three |
| `DIDIT_BASE_URL` | `https://verification.didit.me` | For a stand-in Didit | the default |
| `FACE_MODEL` | `sface` | Or `stand-in`, with `DIDIT_BASE_URL` on loopback | `sface` |
| `FACE_CLOSED` | `false` | `true` closes free face checks, whatever Didit's balance | the default |
| `APP_ORIGINS` | none: no `returnUrl`, no frame | Where Didit and Stripe send a person back, and who frames the page, comma-separated | https://app.forest.foundation |
| `STRIPE_SECRET_KEY` | none: not for sale | `sk_…` or a restricted `rk_…`. A secret | the foundation's |
| `STRIPE_PUBLISHABLE_KEY` | required with it | `pk_…`, of the same mode | the foundation's |
| `STRIPE_ID_PRICE` | required with it | The ID check's Price, `price_…` | "Forest ID check", `price_1UXRbDILoxkbMfX4cfwRfCOI` |
| `HOST_URL` | none: no gift | The gifts' host, `https://<host>` | https://host.forest.foundation |
| `FACE_CREDITS`, `ID_CREDITS` | `10`, `100` | A gift's credits; 0 for none | the defaults, a cent of writes each |
| `DATABASE_PATH` | `./data/verifier.sqlite` | The file; `verifier-secret.json` beside it | `/data/v2/verifier.sqlite` |
| `PORT` | `8080` | | |

It refuses to start without a required variable, so never without Didit, as a stand-in would sign
for anyone, and with a `verifier-secret.json` with no secret, the old verifier's database,
`FACE_MODEL=stand-in` off this machine, a `FACE_CLOSED` but `true` or `false`, a host or app not an origin, a bad `ways.json`, or a Stripe
key, Price or publishable key that is not one or not of one mode, quoting no secret. Another app uses the checks as the Forest app does: to add its origin,
write to support@forest.foundation or open a pull request on `APP_ORIGINS`'s line above.

### Didit

- **Prices,** on Didit's list: $0.10 a face check, $0.30 an ID check, $0.048 a face search, which
  runs only when Didit holds N's face and the session's list does not name it
  ([The same face](#the-same-face)); a government step at its catalog price, from $0.19 to South Africa's register at $2.63, which is why
  `ways.json` gives it one try. A prepaid balance caps it, with no automatic top-up: when it can open
  no more face checks, free face checks close till it can ([The three checks](#the-three-checks)).
- **"forest id",** one application, three workflows, three takes each, none asking an age: the
  verifier sets its own floors ([Before it signs](#before-it-signs)), the face check's from the age
  Didit estimates on every liveness step, which its list prices with the liveness step itself:
  - face: liveness with face search; a duplicated face declined;
  - ID: document, liveness, face match; a match under 40 declined; a duplicated face takes no
    action, so twins pass; a possible duplicated user takes none, as Didit's name check sees only ID
    checks it still holds and compares no faces; nothing goes to review;
  - strong: the ID one's steps, with what `npm run strong-graph` prints.
- **Retention:** the Growth plan keeps a check five years at most, images and template too
  (`biometric_retention.deletes_at`).
- **The sandbox** (it mocks every provider, never bills) holds the three: face
  `8b1307a1-6076-41a9-93ba-e050dff5273b`, ID `447164ec-8cb0-45fe-8c25-53b45bb2b37e`, strong
  `a186044d-d79e-429f-9cfa-5e1410fa068a`.

### Stripe

- **The price:** $5, either way, in US dollars, held for the key's business; Stripe takes its fee
  from it.
- **Three tries in a day:** an ID check fails mostly to glare, blur or a moved face, which another
  try fixes. Didit's share of three is $0.90, $1.04 when each runs a face search: about a fifth of
  the price after Stripe's fee. More would help fake documents.
- **By the Pay button.** Stripe's page says "You are charged only if the check passes.", its
  `custom_text[submit][message]`.
- **Methods:** `card`, with Apple Pay and Google Pay, and Link, named in the code
  (`PAYMENT_METHODS`, sent as `allowed_payment_method_types`) whatever the key's settings switch on:
  each holds the money and is taken later, with no other page. app.forest.foundation and
  verifier.forest.foundation are registered by hand as payment method domains.
- **A hold** left alone lasts about 7 days at Stripe.
- **API version:** `Stripe-Version: 2026-10-28.endive` on every request.
- **Stripe sees,** beside what [What it keeps](#what-it-keeps) lists, the page the person returns
  to, or the framing app. The verifier sends the Price, `metadata.check`, `capture_method=manual`,
  the button's text and the embedded mode, nothing of the check: no session, way, country or ID. It
  reads the Price's amount and currency; a Checkout Session's id, page, state and `metadata.check`;
  and its PaymentIntent's id, state and time.
- **A test key,** `sk_test_…` or `rk_test_…`, takes only Stripe's published test numbers and charges
  nobody; its payments are `not_paid` to a live key. **A live key** is restricted to Prices: Read,
  Checkout Sessions: Write and PaymentIntents: Write, for the foundation's business.
- **Paid and still waiting?** Write to support@forest.foundation.

### The consent screens

`GET /` serves each, and an app shows what it gets, before its step. `face.consent` and `consent`
are one string each, a row a line: a row's label is its text up to its first full stop, and the last
row has none. Didit's page then asks its own consent, as its settings say: the verifier sends it no
`biometric_consent`, a consent already given, and no `user_state`, where the person lives.

**The face check's consent screen.** `face.consent`:

> What we take. A selfie and a short video.
>
> Why. To count each person once. Didit, our provider, checks that you are a live person, compares
> your face with the faces it keeps, and estimates your age: a face it estimates under 16 is
> refused.
>
> Who has it. Didit, for the Open Forest Foundation, which runs Forest. Our verifier makes 128
> numbers from your selfie and signs them: they stay only with you. It keeps your number and a
> record of your signature, with no end date, and no face.
>
> How long. Usually an hour after you pass, Didit deletes the photos and the video. It keeps a
> template of your face (numbers, no photo) for up to five years. You can take back this yes at any
> time: delete your face in the app.
>
> The privacy notice has the full detail.

**The ID check's consent screen.** `consent`, for either way:

> What we take. Photos of your government ID, a selfie and a short video.
>
> Why. To count each person and each ID once. Didit, our provider, reads your ID and matches your
> face to its photo. On the strong way, your government's register, or the identity app you sign in
> with, also confirms your name and birth date. Anyone whose ID says under 18 is refused, with
> nothing charged.
>
> Who has it. Didit, for the Open Forest Foundation, which runs Forest. Our verifier signs what was
> read from your ID into your signature. It keeps your number and a record of each signature, with
> no end date, and scrambled copies of your first name, first last name, birth date and ID numbers,
> which cannot be read back.
>
> How long. Didit usually deletes the photos and the video an hour after you pass, and what it read
> within about a day. It keeps a template of your face (numbers, no photo) for up to five years. You
> can take back this yes at any time: delete your face in the app. The scrambled copies stay until
> five years after Didit first kept your face.
>
> One ID, one seed. Until then no other seed can get an ID signature with the same ID, even if you
> delete your face. Keep your 24 words safe.
>
> The price. Held on your card through Stripe and taken only if the check gives you a new signature.
> One payment covers up to three tries in the 22 hours after you pay, and a hold that is not taken
> is usually released within 24 hours of paying.
>
> The privacy notice has the full detail.

**The line the person ticks.** `agree`, one tick before any check:

> I am 18 or older and I agree

**The right to cancel.** `id.cancelRight`, which the person agrees to before the ID check, so it
starts at once; until its price is taken, the app cancels it with `POST /id/cancel`:

> I ask for the ID check to start now, and I understand that I lose my right to cancel it once it is
> done.

**Deleting a face.** `face.deletion`, which the app shows before `POST /delete`:

> Deleting your face cannot be undone. Didit erases the template of your face and anything else it
> still holds of your checks, usually that day. Your signatures keep working. The scrambled copies
> from an ID check stay until five years after Didit first kept your face, so until then a new seed
> still cannot get an ID signature with the same ID, the same as if you had kept your face.

**Data law:** the Open Forest Foundation is the responsible party for every check, so two things sit
outside this code: a processing agreement with Didit, and Didit's retention setting. The consent
screens above are this code's, and an app shows them.

### The image and the commands

One replica, never more: the file and an ID check's last steps are one process's. A volume holds
`DATABASE_PATH` and the secret; without it a deploy loses who was signed, the copies and the secret.
Any platform with Node 24 and a disk will do; ours is the old verifier's Railway service.
`deploy/Dockerfile`, built from the repo root: Node 24.23.0 and git, `standard.sh`, `npm ci`,
`npm run fetch -- models`, `npm start`.

```
./standard.sh                     # from the repo root: the standard at STANDARD
(cd host && npm ci)               # for the gifts' tests
cd verifier && npm ci             # links the standard's packages from ../standard/
npm run fetch                     # the face models and the test portraits
npm run check && npm test
npm run strong-graph              # the strong workflow's graph
npm start                         # with the settings above
```

Moving `STANDARD` can change those packages' dependencies: `npm install` then writes the
lockfile again. By hand, the secret and file go in `data/`, which `.gitignore` covers.

**The secret's locked copy** is made once, by hand, with [age](https://age-encryption.org) and
Railway's command line: the secret goes through a pipe into `age`, locked with a passphrase the
foundation's password manager made and keeps beside the locked file, never on a screen, in a log or
a chat. On a new volume the verifier makes a new secret at its first start; the copy goes over it
and the service restarts, losing any signature signed between:

```
# the locked copy
railway ssh -- sh -c 'cat "$(dirname "$DATABASE_PATH")/verifier-secret.json"' | age -p -a > verifier-secret.age
# brought back
age -d verifier-secret.age | railway ssh -- sh -c 'umask 077 && cat > "$(dirname "$DATABASE_PATH")/verifier-secret.json"'
```

**Against Didit's sandbox,** after `npm run fetch -- models`:
`DIDIT_SANDBOX_API_KEY=<its key> npm run sandbox` approves every session, and
`npm run sandbox -- decline_x` runs another of Didit's scenarios. It refuses the key in
`DIDIT_API_KEY`, keeps its secret and file in `data/sandbox/`, and with the Stripe settings and
`APP_ORIGINS` takes test payments, refusing a live key.

`test/` covers every route, rule, code, clock and table above, against stand-ins for Didit and
Stripe, a real SQLite file and real HTTP; the keys against pinned values, proofs from the
signatures, the face models on three portraits, and this README's quotes, codes and What it keeps
against the code.

## Promises

- **In its own file it keeps what the table under What it keeps lists, and nothing else: no face,
  no embedding, no name, no birth date and no document.** Deleted bytes are overwritten, and a test
  reads the raw file for each.
- **It never logs a request, an address, a session, a number or a signature, and never writes down
  an address.** It logs an error's kind, never its message.
- **It takes no key of the person's, has no sign-ups, and nothing it keeps ties a person to a
  profile.** An app sends a session and a number, as a POST body, never in a URL, since hosting
  platforms log paths. No request names a profile: the verification proof is made on the person's
  device.
- **It signs only for a check Didit approved, on that check's workflow, and a key's recipe never
  changes.** It will not start without Didit; the face, ID and strong keys sign people's numbers,
  the sponsor key tickets, nothing else; a new recipe is a new key.
- **It deletes in Didit every session it opens: one that gave a signature an hour after it was first
  signed, a refused or unfinished one within a day. What Didit keeps after that, a template of the
  face and after an ID check the name, birth date and country with it, goes when a face delete is
  asked, or after five years.**

## Limits

- A changed name on a new document matches no copy: a second ID signature, no face compared.
- So do names written otherwise (no machine-readable zone, `Ø` for `OE`, another name first) and a number read otherwise (a space, a letter for a digit).
- Someone who has Didit erase their data, not by `POST /delete`, can get an ID signature on another seed with another document.
- A deleted face lets its person get a face signature on another seed, and the signatures the first seed holds keep working: one person can hold face signatures on more than one seed.
- Someone who loses their seed cannot delete their face, as only the seed makes their number. While Didit keeps that face, a new seed of theirs is refused the face check, `known_face`. It can get an ID signature only if the lost seed held none: the copies stay their five years.
- Whoever knows a number can delete its face: the verifier knows a person only by their number and holds no key of theirs, so `POST /delete` is not signed.
- A twin or look-alike is refused the face check, `known_face`, and the ID check too when they share the name and birth date and Didit's list names the twin's face.
- One person can hold a face signature on one seed and an ID and a face one on another ([Didit](#didit)).
- Two face checks finished at the same moment do not see each other.
- Two ID checks of one person at once, on two numbers, can both pass: Didit's list for the selfie it took first cannot name the other.
- A session's list names five faces at most a liveness step, and a face search five: a face like more than five others' can miss the one that counts.
- A much-changed face, or a selfie in bad light on every try, is refused, `different_face`, till the face is deleted.
- Nobody reviews a refusal.
- It is one process: an ID check's last step waits behind Stripe for others', and making a face's numbers holds every route for about a third of a second.
- It trusts Didit's decisions and face comparisons, by workflow settings it cannot see.
- The strong way is as strong as Didit's government step, and its name rule is simple.
- Didit's sandbox mocks every government step, so no register or identity app has answered this code for real.
- The face check's floor is Didit's estimate, off by a year or two at these ages: someone of 15 can pass it, and someone of 17 be sent to the ID check.
- Someone of 16 or 17 can pass the face check, and keeps the face signature it gave them: an ID check that shows them under 18 on that same face deletes the face and the file's copy of the signature, but the signature the person holds cannot be taken back.
- A number whose own face was deleted after an ID check refused `under_18` opens no new face check, as its free face tries count as used (`face_tries_used`), and gets no face signature back from `POST /signature`. It can still pay for another ID check, refused `under_18` with nothing charged until the birth date says 18; from that day an ID check gives it an ID signature and a new face signature.
- A check refused `under_18` with no face of the number's to delete is deleted at Didit at the next sweep, as any refused one, but its Didit user, with the name and birth date it read, goes at the hourly pass, about a day later. With the number's own face, the deletion takes the user at the next sweep.
- Two checks finished at once can sign two different faces for one number: the number's face is then the first one kept, and a later under-18 ID check on either face counts as that number's own.
- An under-18 ID check on a number whose face Didit no longer keeps can't tell whether the selfie is the number's own, so it deletes and forgets nothing: that number keeps its face signature and its free face try.
- What an under-18 ID check on the number's own face leaves can still be read in the file: for about a day the refusal, with no owner, lines up in time with the number's deletion due at once, and for good a number that holds an ID signature but no face signature (with no key change since) had its face forgotten this way.
- After a key change, a face session asked again within its hour gives no signature: its number gets its face signature from its free face try once Didit no longer keeps its face, or from a paid ID check.
- A key change forgets the face signatures the new key did not sign, and gives each such number its free face try back, counted or not.
- Deadlines slip when Didit or Stripe does not answer: a deletion, a refused session's removal or a hold's release waits for the next sweep that gets through, and a new session keeps its Didit user, with what it read, a day past that session.
- A refused session no app asks about stays at Didit, images and all, till the sweep asks Didit an hour, then six hours, after it opened, or its time ends.
- Nothing limits how often anyone may call it: a flood can make it busy for everyone, and make Didit and Stripe answer for nothing (opening checks and payment pages, and `POST /id/cancel` with a payment never paid). A shield for that sits in front of the service, not in it.
- A deletion Didit does not answer, or a question the sweep needs answered, leaves a session there, images and all, till a later sweep.
- A check opened or signed in the instant between the hourly pass's last read of a Didit user and its delete goes with that user: one opened is taken again, and one signed keeps no face.
- A number whose face Didit keeps opens no face check, `face_kept`, so one whose first check was an ID check gets no face gift while its face is kept.
- Between Didit's balance running out and the first face session it refuses, and again after each 5-minute wait, `GET /` says `face.open` true.
- While free face checks are closed, `POST /face/session` does not hand back an open face session's page that an app lost.
- While Didit has no credits, `POST /id/payment` still holds the price for an ID check that cannot open; nothing is charged, as the hold is released by the app's `POST /id/cancel` or the search for old holds.
- A taking Stripe does not answer, after the signature is kept, leaves the hold to the search for old holds, which cancels it: that check is free, unless Stripe took it after all.
- With tries on two ways under one payment, a refused last try releases the hold while an earlier try is still open: that try can then give no signature.
- A search for old holds Stripe does not answer leaves a hold to a later search, past its 24 hours if Stripe stays silent that long.
- A payment method that refuses the taking after the hold gives a free check, at most once for each document and way a person has.
- A deploy stops the verifier: it waits up to 25 seconds (`CLOSE_WAIT_MS`) for a check between keeping its signature and taking its hold, as long as Railway's draining time allows; one cut off is free.
- A signature describes the document on the day of the check; a renewed one takes a new, paid ID check.
- A new seed is a new number, with its own free face check.
- The answer that signs an ID or strong signature says who the person is: keep it as a key is kept.
- For a gift's hour, whoever runs our host and this verifier could tie a gifted folder to a check.
- A lost volume loses the copies, kept signatures and whose face each template is: Didit keeps those templates till the day it said, which nobody can then tie to a number or ask deleted; their people are refused the face check, `known_face`, and can get an ID signature on another seed.
- A lost volume and locked copy mean new keys, no signed handover, and new hashes, so Didit refuses each person it knows till the checks move to a new application.
- SFace's training data (CASIA-WebFace, VGGFace2, MS-Celeb-1M) has research-only terms; no widely used face model's data is cleaner.
- The face test, three NASA portraits, two of one person, shows the model tells them apart, not how often it errs.
- Railway's request logs hold each request's client address and path.
- What Stripe keeps and Railway's logs both hold a network address and a time, which can tie a payment to its request.

## FAQ

**Why does this verifier derive the salts, not draw them at random?**
`signPerson` takes the list as the verifier makes it, so a derived salt signs and checks the same.
Derived, a session signed again within its hour gives the same signatures, after an app lost the
first answer. Without the secret they are as good as random; its holder already holds every facts
number.

**Why does a face Didit no longer holds skip that comparison?**
There is nothing to compare with. Refusing would lock the person out of their own number for deleting
their face, or for Didit's purging it, and stop nobody else: the face check on any other number finds nothing of theirs either.

**Why does N's own face need 90, and another number's face only Didit's list?**
N's own face must be Didit's strong match, so a second person on someone's number does not pass; a
selfie in bad light costs one try. Another number's face counts when the session's list names it, as
Didit's own duplicate check counts it: the bar is Didit's, which it does not publish.

**Why must the two IDs be of one country and one type for a national number to tell two people
apart?** A national number is one country's. And an identity document and a passport of one country
do not always put the same number where Didit reads it: across types, a person who deleted their
face could come back with their other document as a stranger.

**Why its own file, and why refuse the old verifier's?**
That file holds numbers the new standard no longer gives, and signatures from keys this verifier
never uses: moved, they would match and hand back nothing usable.

**Could someone rebuild this verifier from public data?**
Its name, keys, `ways.json` and code are public. Which session and person went with which number is
not, so a new verifier's people come through their own checks.
