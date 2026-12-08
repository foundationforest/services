# verifier-next

The verifier on the new standard: it checks that you are one real person, by your face or a
government ID, and signs you a verifier's signature for your number at it, so your profiles show a
verification proof without saying who you are or which of them go together. The Forest Foundation
builds it here, beside the verifier it runs ([verifier/](../verifier/README.md)), whose place it
takes at the switch; nothing runs this copy. Anyone can sign for people; the main way is a verifier
like this one, and each reader decides which verifiers count. It keeps your number, the signatures it
signed you and, from an ID check, scrambled copies of your name, birth date and ID numbers, so no
other number gets an ID signature for you; of a payment, a hash for 30 days. Didit, its check
provider, sees your face and ID and decides who is the same person; Stripe keeps how you paid. For
people 18 and older: the face check is free, once; the ID check holds a price, taken only for a new
signature. No key of yours, no account.

## How it works

| Word | What it is |
|---|---|
| number at a verifier | Derived on your device from your seed (the secret on your device) and the verifier's name ([keys](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)); "N" below |
| verifier key | A published key a verifier signs with; here the face key, the ID key and the strong key |
| facts list | What a check saw, each fact a name, a value and a salt; its facts are `factsNumber` of the list |
| verifier's signature | A verifier key's signature over the verifier's name, N and the facts, the facts list beside it ([the standard's](https://github.com/foundationforest/standards/blob/main/verifiers/README.md#the-verifiers-signature)); "a signature" below |
| verification proof | A proof a profile shows, made on your device, that its seed holds a signature from a verifier key, showing neither |
| session | One Didit check, on one of three Didit workflows |
| `vendor_data` | N's keyed hash, on every session of N: HMAC-SHA256 of its 32 bytes under the `vendor-data` key, in hex; Didit groups them as one Didit user |
| payment | What `POST /id/payment` answers: a Stripe Checkout Session's id, with N locked in it |
| hold | The ID check's price held at Stripe: taken only for a new signature, else cancelled |
| try | N's one free face check, or one of a payment's three ID sessions |
| scrambled copy | A keyed, one-way, slow scramble of a name and birth date, or of a document number |

A signature stays with the person: a profile's folder carries only the verification proof, and
nothing here puts either on a chain.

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
    V->>D: the decision, the selfie, a face search
    Note over V: its rules, then the scrambled copies, one check at a time
    V->>S: take the price for a new signature, else cancel the hold
    V-->>A: the signatures, and a ticket
    A->>H: the ticket, for credits
    Note over V,D: an hour later, the sweep deletes the session at Didit
```

The face check takes the same path without Stripe. The app drives every step.

### The three checks

All three are sessions in one Didit application, so each is compared with every other person's
checks there; each workflow runs one recipe ([Didit](#didit)).

| | Face check | ID check, photo way | ID check, strong way |
|---|---|---|---|
| Price | Free, once a number | A hold; a payment opens three sessions in its first day, of either way | The same |
| Opened by | `POST /face/session` with N | `POST /id/session`, `"way": "photo"` | `POST /id/session`, `"way": "strong"` |
| Didit checks | A live person, an age estimate, the face under other users | Also a document of the country picked, and the face against its photo | Also a government step: the country's register, or an identity app the person signs in with, confirms the document's person |
| Signs | A face signature | An ID signature, and a face one if N holds none | A strong signature, and an ID and a face one for each N holds none of |
| Gift | `FACE_CREDITS`, once a number | `ID_CREDITS` with a new signature | The same |

- **One free face check:** its try is a face session of N that an app asked a signature of and that
  was refused, any `403` but `not_approved`, `expired`, `unknown_session` and `wrong_workflow`,
  counted once; then `409 face_tries_used`. Within any check, Didit gives three takes.
- **18 and older:** the face check refuses a face Didit estimates under 21, `too_young`; the ID check
  a birth date under 18.
- **One Didit user a number:** Didit leaves a user's own checks out of its face search, so a person's
  earlier checks never refuse their next.

### The ways

The photo way takes a document of any country Didit reads; the strong way, one of a country in
`ways.json`, by ISO 3166-1 alpha-3 code, with its government step by Didit's name:

| Government step | Countries |
|---|---|
| `register`: Didit asks the government's own list of people | Argentina `arg_renaper`, Brazil `bra_unico_idcloud`, Nigeria `nga_national_id`, Panama `pan_cedula_sib`, South Africa `zaf_africa_national_id` with `"tries": 1` |
| `wallets`: an identity app, the government's or a bank's | Belgium `smart_id`, Czechia `bankid_cz`, Denmark `mitid`, Estonia `smart_id` and `mobile_id`, Finland `ftn`, Germany `personalausweis`, Latvia `smart_id`, Lithuania `smart_id` and `mobile_id`, the Netherlands `idin`, Norway `bankid_no`, Sweden `bankid_se` |

- **Read at start;** refused unless each country is three capitals with a `register` or `wallets`,
  not both, names lower case, and any `tries`, its strong sessions a payment, from 1 to 5. `GET /`
  serves it as `strong.ways`, sorted by country.
- **`npm run strong-graph`** prints the strong recipe's graph from it, set at Didit by hand: the
  document's photo step only in these countries, then each one's government step, no photo
  fallback, any failure a decline, a register asked twice at most in a session, or `tries` times.
- **The government step passed** when each is approved, is one `ways.json` names for the country
  (`id_lookup` for a register, `wallet` with the app's name), and returned the document's birth date,
  as the same text, and name: in capitals, no accents or apostrophes, in words of letters and
  digits, every word of the shorter name in the longer, as a register may hold more names than a
  document. A one-word name matches only a one-word name: a given name alone would pass anyone
  named Ada.

**Opening an ID session:** `POST /id/session` takes the payment, `way`, `country` (three capitals)
and, when the app asks, `documentType`: `P` passport, `ID` national identity document, `DL` driving
licence, `RP` residence permit. Didit gets them as `expected_details`, so its page skips its own
screens and it warns of a document of another country. `bad_way`, `bad_country`,
`bad_document_type` and `no_strong_way` answer before Stripe or Didit is asked; a payment with no
try left, `409 payment_used`, and one whose country's `tries` are used, `409 strong_tries_used`.
When Didit answers an unfinished session of the same user again, the same payment, way, country and
type get it back, the try given back; others get it deleted at Didit and a new one.

### Before it signs

In the code's order; the first that fails answers. The face check takes steps 1 to 5, 9 and 10. A
code with no status is a `403`.

| # | It must hold | Else |
|---|---|---|
| 1 | The session gave no signature to another number, nor gave N one over an hour ago; an ID session's payment opened it and is not used up | `409 session_used`; `402 not_paid`, `409 payment_used` |
| 2 | No refusal is kept for it | Its code, without asking Didit; one kept for another number, `409 session_used` |
| 3 | Didit knows it, on this check's workflow, and, if approved, it ran each step its check needs: liveness, and for an ID check the document and the face match | `unknown_session`, `wrong_workflow` |
| 4 | Its `vendor_data` is N's | `409 session_used` |
| 5 | Didit's status is Approved; on the strong way, the government step passed | Declined or In Review: Didit's refusal, below. Expired or Abandoned: `expired`, so the app opens a new one. Else `not_approved`: it asks again once the person is done. On the strong way, `government_mismatch` |
| 6 | The document's `issuing_state` is the country picked | `wrong_country` |
| 7 | On the strong way, each government step is one `ways.json` names for it | `government_mismatch` |
| 8 | Didit read a name, a plausible birth date and a document number | `id_unclear` |
| 9 | [The face model](#the-face-model) finds a face in the selfie | `face_unclear` |
| 10 | [The same face](#the-same-face) | `different_face` |
| 11 | One check at a time, [the scrambled copies](#counting-each-person-once) match no other number | `known_person`, `known_document`, `known_name` |
| 12 | A new signature takes its hold | `409 payment_used`: it was cancelled |

**Didit's refusal** is the first code in this order that a risk of its status warnings
(`decision_trace.status_warnings`) says:

| Code | When | Didit's risks |
|---|---|---|
| `known_face` | Another person's face | `DUPLICATED_FACE`, `POSSIBLE_DUPLICATED_FACE`, `DUPLICATED_FACE_NAME_MISMATCH`, `DUPLICATED_FACE_DOCUMENT_MISMATCH`, `FRONT_CAMERA_DUPLICATED_FACE`, `POSSIBLE_FRONT_CAMERA_DUPLICATED_FACE`, `FRONT_CAMERA_DUPLICATED_FACE_NAME_MISMATCH`, `FRONT_CAMERA_DUPLICATED_FACE_DOCUMENT_MISMATCH` |
| `too_young` | Under the face recipe's age; on an ID check, a birth date read under 18 (unread, `id_unclear`) | `AGE_BELOW_MINIMUM`, `MINIMUM_AGE_NOT_MET` |
| `wrong_country` | Not the country picked | `COUNTRY_MISMATCH_WITH_PROVIDED` |
| `face_mismatch` | The selfie is not the ID's photo | `LOW_FACE_MATCH_SIMILARITY`, `FACE_MATCH_MAX_ATTEMPTS_EXCEEDED`, `LOW_FRONT_CAMERA_FACE_MATCH_SIMILARITY` |
| `id_unclear` | Unreadable | `COULD_NOT_RECOGNIZE_DOCUMENT`, `COULD_NOT_DETECT_DOCUMENT_TYPE`, `IMAGE_TOO_BLURRY`, `IMAGE_TOO_DARK`, `IMAGE_TOO_BRIGHT`, `NAME_NOT_DETECTED`, `DATE_OF_BIRTH_NOT_DETECTED`, `DOCUMENT_NUMBER_NOT_DETECTED`, `EXPIRATION_DATE_NOT_DETECTED`, `INVALID_DATE`, `MRZ_NOT_DETECTED`, `QR_NOT_DETECTED`, `BARCODE_NOT_DETECTED`, `PORTRAIT_IMAGE_NOT_DETECTED`, `DOCUMENT_HAS_NO_PORTRAIT`, `CRITICAL_FIELD_OCCLUSION_DETECTED`, `FACE_MATCH_NOT_COMPUTED`, `NO_REFERENCE_IMAGE` |
| | Expired, not accepted | `DOCUMENT_EXPIRED`, `DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION` |
| | Altered | `SCREEN_CAPTURE_DETECTED`, `PRINTED_COPY_DETECTED`, `PORTRAIT_MANIPULATION_DETECTED`, `SPECIMEN_DOCUMENT_DETECTED`, `PUBLIC_DOCUMENT_IMAGE_DETECTED`, `MRZ_VALIDATION_FAILED`, `MRZ_AND_DATA_EXTRACTED_FROM_OCR_NOT_SAME`, `DATA_INCONSISTENT`, `DOCUMENT_SIDES_MISMATCH`, `QR_VALIDATION_FAILED`, `BARCODE_VALIDATION_FAILED`, `BARCODE_SIGNATURE_INVALID`, `DOCUMENT_NUMBER_FORMAT_MISMATCH`, `PERSONAL_NUMBER_FORMAT_MISMATCH` |
| `face_unclear` | Not a live face | `LIVENESS_FACE_ATTACK`, `LOW_LIVENESS_SCORE`, `VIRTUAL_CAMERA_DETECTED`, `INJECTION_ATTACK_DETECTED`, `FRAME_INJECTION_SUSPECTED`, `SCREEN_CAPTURE_DURING_CAPTURE`, `EXTERNAL_CAPTURE_DEVICE_DETECTED`, `LIVENESS_VIDEO_ANOMALY` |
| | Not seen well | `NO_FACE_DETECTED`, `AGE_NOT_DETECTED`, `NO_FACE_IN_SELFIE`, `MULTIPLE_FACES_DETECTED`, `LOW_FACE_QUALITY`, `LOW_FACE_LUMINANCE`, `HIGH_FACE_LUMINANCE` |
| `government_mismatch` | On the strong way, no other risk, and the government step failed | |
| `other` | Anything else: a blocklist, a decline by hand, no risk | Any other, `POSSIBLE_DUPLICATED_USER` among them |

- **A refusal is kept,** but the four unfinished ones (`not_approved`, `expired`, `unknown_session`,
  `wrong_workflow`): asked again, the same code, unless its payment is used up (step 1). The next
  sweep deletes the session at Didit, face and all; it asks Didit about every session that gave no
  signature, so a refused one goes whether the app asked or not.
- **It ends a payment,** its hold cancelled: `known_person`, `known_document`, `known_face` or
  `too_young` on any session, as no other try can pass; any other `403` but `not_approved`,
  `unknown_session` and `wrong_workflow` on its third.

### The same face

A number that holds a face signature gets another, of any check, only for a selfie of that face, so
a number someone learned, or a seed two people share, gets none for a second face. The
verifier sends the selfie to Didit's face search (`POST /v3/face-search/`, `save_api_request` false,
so Didit keeps nothing of it), which answers up to five faces most like it. It passes when one, at a
similarity of 90 or more, Didit's strong match, is N's: the template Didit kept of N's face, or a
session that gave N a signature, never one that gave none, which anyone knowing N can open. Skipped
when Didit holds no face of N's, deleted or past its five years ([FAQ](#faq)), and for a session asked
again within its hour. The only photo the verifier sends Didit.

### Counting each person once

Didit keeps no ID check past its hour, so for each ID and strong signature the verifier keeps, beside
N's keyed hash, scrambled copies:

| Kind | Of |
|---|---|
| `name`, one | The first given name and first family name, from the document's machine-readable zone when it has one, else as Didit read them; and Didit's `date_of_birth`, never the zone's two-digit year |
| `number`, each | The `document_number`, and any `personal_number`, each with the `issuing_state`; kept under each key that signed |
| `personal`, with a `personal_number` (a national number) | The `issuing_state` and `document_type`, with N's keyed hash: the mark that N showed a national number on such an ID |

A name is cleaned to capitals, no accents or apostrophes, anything not a letter a space, then its
first word; the rest trimmed. No country's rule is in it, so the same person's ID from another
country matches by name; one number from two countries is two documents. Each copy is scrypt
(N = 2^16, r = 8, p = 1: 64 MB, a fifth of a second) of the kind and its details joined by 0 bytes,
salted with the `fingerprint` key: one-way, the same details always the same value. Without the
secret no guess can be tested; with it, one at a time: every birth date in a century for one name
takes one machine about two hours.

At step 11, against another number's copies, the first that applies:

| What matches | That number's face | Then |
|---|---|---|
| The name copy | Held at Didit, and this session's face matches (`matches[]`) name it | `known_person` |
| A number copy | Any | `known_document` |
| The name copy | Deleted by its person | `known_name`, unless both IDs are of one country and type and show national numbers, which then differ: two people |
| The name copy | Held, not named | Passes: namesakes, both kept |

- **A number that holds an ID or strong signature** is never refused by the name copy, and its own
  document is no match.
- **One at a time:** step 11 shares one queue with taking the hold; scrypt runs before, on its own
  thread.
- **Five years** after Didit first kept N's face, N's copies and its deleted-face mark go
  ([The clocks](#the-clocks)), and nothing matches.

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
| ID | Those, each text field Didit read under Didit's name in the order of the names, then `confirmed_by`: `photo` |
| strong | The same, `confirmed_by` the government step's name, such as `mitid` |

The signatures beside the one a check gives come from its session, with its salts, and no rule or
gift of their own; an ID one beside a strong one is the strong one's list.

- **The fields:** `document_type`, `document_subtype`, `document_number`, `personal_number`,
  `first_name`, `last_name`, `full_name`, `date_of_birth`, `date_of_issue`, `expiration_date`,
  `issuing_state`, `nationality`, `place_of_birth`, `address`, `gender`, `marital_status`, `region`,
  and each `extra_fields.<its key>`; one not read is absent. Never an image, a status, what Didit
  works out (`age`, `issuing_state_name`, `formatted_address`, `parsed_address`), `mrz`, `barcodes`,
  or what the government step returned. Every value is text.
- **The facts** are the root of a Poseidon tree, a leaf a fact. **Each salt** is the first 31 bytes,
  big-endian, of HMAC-SHA256 of the session's id, a 0 byte and the fact's name, under the `fact-salt`
  key: the same session, within its hour, signs the same.
- **A new signature:** N holds none for its document under that key, by its number copies; only it
  takes the hold and carries a gift. A document already signed under that key is signed again,
  another signature kept beside the first, with no hold and no gift.

With the standard's facts proof the person shows up to eight facts to one reader; a reader told
`embedding` compares it with the live face using the same model. Nothing here makes either.

**Asked back:** `POST /signature` answers N's first face signature or `null`, every ID and strong
one, each without its list, `faceTriesLeft` and `deletion`. A list comes only with the answer that
signed it, or within its hour. Handing a signature back is safe: a verification proof needs the
seed. At each start the verifier forgets a kept signature its keys did not sign.

### Its keys

One secret, 32 random bytes made at the first start that finds none, kept in
`verifier-secret.json`, `{"secret":"<64 hex>"}`, beside its database, readable by its user alone;
never in a variable, printed or logged. Each key is derived from it by [the standard's
recipe](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)
(HKDF-SHA512, an empty salt, the text as info), 32 bytes:

| Text | The key |
|---|---|
| `face-key`, `id-key`, `strong-key` | The verifier keys (`verifierKey`), one a check, so a reader weighs them apart |
| `sponsor` | The sponsor key, Ed25519, for the gifts' tickets |
| `vendor-data`, `fact-salt`, `payment`, `fingerprint` | N's hash, the salts, N locked in a payment, the copies' salt |

A text never changes, as it would derive another key; the running verifier's, `face-facts`,
`id-facts`, `face`, `id` and `id-fields`, are never used. No key holds money.

`GET /` serves, in canonical JSON:

| Field | What |
|---|---|
| `name` | Its name, the running verifier's, which never changes: every N is derived from it |
| `face` | The face key, its `facts` names, `consent` and `deletion` |
| `id` | The ID key, its `facts`; `forSale` and `testPayments`, true with a Stripe key and a test one; `price`, `{"amount", "currency"}` as Stripe's Price says it, `500` and `usd`, or `null` till Stripe says it; `tries`, 3; `cancelRight` |
| `strong` | The strong key, its `facts`, `ways` |
| `recipe`, `consent`, `agree` | How its facts are made; the ID check's consent screen; the line the person ticks |
| `gift` | With gifts: `{"face", "host", "id", "sponsor", "strong"}` |

It asks Stripe the price at start and every sweep, so the face check never waits for Stripe.

### The payment

1. `POST /id/payment` answers the payment and, with no `returnUrl`, the payment page's client secret;
   with one on an origin in `APP_ORIGINS`, Stripe's own page, which sends the person back there.
   Before Stripe has said its price, `502 payment_unavailable`.
2. The payment is the Checkout Session's id, a dot, and N locked by AES-256-GCM under the `payment`
   key, the id bound in: it opens sessions for N alone, and Stripe never sees N. The app keeps it,
   as Stripe sends the person back to `returnUrl` as it is, paid or not: so neither the file nor
   Stripe holds N beside a payment.
3. Paying only holds the price (`capture_method=manual`).
4. Each `POST /id/session` asks Stripe whether the session is the verifier's (`metadata.check: id`),
   holds the money, and since when: if not, or held a day ago or more, `402 not_paid`. Each session
   takes a try; one Didit does not open gives it back.
5. `POST /id/signature`: a new signature takes the hold and uses the payment up; a session asked
   again within its hour uses nothing.

The hold is cancelled, and the payment used up, by a refusal that ends it, a signature that is not
new, `POST /id/cancel` while it gave no signature (after one, `409 payment_used`; unpaid,
`402 not_paid`), or the hourly search: every hour Stripe is asked for the verifier's holds two days old or
more (`status:'requires_capture' AND metadata['check']:'id' AND created<…`), each one's status is
checked, as a search can lag, and it is cancelled. So a hold lasts two days, an hour more at most. A
cancel Stripe does not answer is logged and left to that search. No webhook. Without
`STRIPE_SECRET_KEY`, `/id/payment`, `/id/session`, `/id/signature`, `/id/cancel` and the page
answer `503 not_for_sale`.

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
([host-next](../host-next/README.md#money)). The app makes a salt, and from it and the folder a
reference (`giftReference`, `host-next/client/`), and sends `"gift": "<the reference>"`. Once a
number for a face signature, once a session for a new ID or strong one, the verifier keeps the
reference's hash for the session's hour and answers `"gift": {"ticket": …}`, signed by its sponsor
key (`src/ticket.ts`): that host, reference and credits. Else `{"error": …}`: `bad_gift`, not a
reference; `given`, another reference, a signature not new, or past the hour. The same reference in
the hour gets the same ticket; a gift never holds back a signature. The app redeems the ticket with
the folder and the salt, the main way into its Profiles folder; the verifier never sees the folder,
and the host counts what its sponsor key's tickets gave.

### The clocks

A sweep runs every minute; what Didit or Stripe does not answer is tried at the next.

| When | What happens |
|---|---|
| A session refused | Deleted at Didit at once, face and all; its code kept till a day after it opened, then forgotten: a face session asked again answers `unknown_session`, an ID session its payment's `not_paid` or `payment_used` |
| A day after a session opened, unfinished | Deleted at Didit, face and all |
| An hour after a session's first signing | Asked again, the same signatures till then, `409 session_used` after. Deleted at Didit, keeping one face template if Didit holds none of N's (`retain_face_embeddings`, 1825 days): numbers, no image, for its face search alone |
| A day after a payment's money was held | It opens no session |
| Two days after a hold | The hourly search cancels it |
| 28 days after a face deletion is asked | [Deleting a face](#deleting-a-face) |
| 30 days after a payment's first session | Its hash is forgotten |
| 90 days after a face deletion ran | Its days are forgotten |
| Five years after Didit first kept N's face, that UTC day | N's Didit user deleted, and N's copies and what is kept of its face |

A session deleted (`DELETE /v3/session/{id}/delete/`) takes the selfie, the video, the document's
images and what Didit read, the government step's answer and the decision. When one that gave no
signature goes, and N holds no signature and no other open session, N's Didit user goes first
(`POST /v3/users/delete/`) with the name, birth date and country Didit read; open sessions are known
from Didit's answers.

### Deleting a face

`POST /delete`, for N that holds a signature (else `409 nothing_to_delete`), answers
`{"deletion":{"state":"requested","runsOn":"<YYYY-MM-DD>"}}`, 28 days on, the same if asked again;
`POST /delete/undo` undoes it, `{"deletion":{"state":"undone"}}`, or `409 nothing_to_undo`. On its
day the sweep erases each of N's sessions at Didit (`GET /v3/sessions/` by `vendor_data`, a
`privacy_erasure`, which takes the face templates), then N's Didit user. Kept: the signatures and,
till the five years, the copies and the deleted-face mark. `POST /signature` then answers
`{"state":"done","doneOn":"<YYYY-MM-DD>"}` for 90 days. N's next signature keeps a new template.

### What it keeps and logs

One SQLite file of its own, thirteen tables (a file the running verifier wrote is refused, [FAQ](#faq)):

| Table | What, and why |
|---|---|
| `sessions` | SHA-256 of each session id that gave a signature, N, its check, whether new: one number, its hour, its gift |
| `signatures` | N's first face signature and every ID and strong one: the key, the facts, the signature, to hand back |
| `to_delete` | Each session id that gave a signature, its check, first signing, whether Didit keeps its face: till its hour is over and Didit deleted it |
| `opened` | Each session id opened that gave none, its check, when; for an ID session its try, its payment's SHA-256 while not used up, the country and type: till its day |
| `refused` | Each refused session id, its code, whether Didit deleted it, SHA-256 of its `vendor_data` with its id: goes with its `opened` |
| `face_tries` | N's face tries used |
| `gifts`, `id_gifts` | N given its face gift, each session given an ID gift, with the reference's hash and time for the hour; then only N stays |
| `payments` | SHA-256 of each payment that opened a session, its sessions, whether used up, its first session's time: 30 days |
| `country_tries` | A payment's strong sessions of a country with `tries` |
| `fingerprints` | Each copy's value and kind, N's keyed hash, and for a `number` copy the key that signed |
| `faces` | N's keyed hash whose template Didit holds, its five years' end, whether its person deleted it |
| `deletions` | N's keyed hash that asked to delete its face, when it runs, when it ran: 90 days |

Nothing else ([Promises](#promises)); deleted bytes are overwritten by `secure_delete`. Whoever
holds the secret and what Didit keeps can go from N to a person.

**Logged:** its port, that it made its secret, an error's kind, what Didit said it did with a face it
was to keep and did not, and why Stripe or Didit failed (a `502`, a cancel, the hourly search, the price, a
sweep's steps): the error's kind, its HTTP status and codes (Stripe's `type`, `code`, `param`;
Didit's `code`), each code only when shaped as one (lower case, digits, `_`, `.`, brackets, 64 at
most, not a Stripe key or Checkout Session), else left out, or for the face, `no code`. Never words.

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
`opencv-sface-2021dec`; about a third of a second on one core, writing and logging nothing. `npm run fetch` gets the models from
OpenCV's Hugging Face pages, else this repo's release `face-models`, four tries each, 2, 4 and 8
seconds apart, checked by SHA-256. `FACE_MODEL=stand-in`, with a Didit on this machine only, gives
every photo one embedding, model `stand-in`.

### The code

| File | What it does |
|---|---|
| `src/main.ts`, `src/service.ts` | `npm start`; the settings, the keys, `GET /`, the consent texts |
| `src/server.ts` | The routes, the rules, the payment's steps, the sweep |
| `src/store.ts` | The file's thirteen tables |
| `src/didit.ts`, `src/stripe.ts` | Didit's and Stripe's APIs, and what is read from them |
| `src/page.ts` | The payment page |
| `src/fingerprint.ts`, `src/facts.ts`, `src/face.ts` | The copies; the facts lists and salts; the face model |
| `src/ways.ts`, `ways.json` | The strong way's countries, and its graph |
| `src/secret.ts`, `src/number.ts` | The secret and its keys; N as text and bytes |
| `src/gift.ts`, `src/ticket.ts` | The gifts and the sponsor's ticket |
| `src/codes.ts` | Every error code, and `PAYMENT_DONE`, for an app to import |
| `scripts/` | `fetch.ts`, `sandbox.ts`, `strong-graph.ts`: the npm scripts of their names |
| `deploy/Dockerfile` | The image |

## Its API

| Route | Body | Answer |
|---|---|---|
| `GET /` | | `200`, [its keys and texts](#its-keys) |
| `POST /face/session` | `{"number"}`, may add `"returnUrl"`, on an origin in `APP_ORIGINS` | `201 {"sessionId", "url"}` |
| `POST /face/signature` | `{"sessionId", "number"}`, may add `"gift"` | `200 {"signature"}` |
| `POST /id/payment` | `{"number"}`, may add `"returnUrl"` | `201 {"payment", "clientSecret"}`, or with `returnUrl`, `{"payment", "url"}` |
| `GET /id/pay` | `#<clientSecret>` after it | `200`, the payment page |
| `POST /id/session` | `{"payment", "way", "country"}`, may add `"documentType"`, `"returnUrl"` | `201 {"sessionId", "url"}` |
| `POST /id/signature` | `{"sessionId", "number", "payment"}`, may add `"gift"` | `200 {"face", "id", "strong"}`, `null` for none |
| `POST /id/cancel` | `{"payment"}` | `200 {"cancelled": true}` |
| `POST /signature` | `{"number"}` | `200 {"face", "id", "strong", "faceTriesLeft", "deletion"}` |
| `POST /delete`, `POST /delete/undo` | `{"number"}` | `200 {"deletion"}` |

A signature asked with a gift adds `"gift"`. N is decimal text, as the standard's `verifierNumber`
gives it: no sign, no leading zero, below BN254's scalar order. A payment is `cs_test_…` or
`cs_live_…`, a dot, and 80 base64url characters. Any other field is refused; so is a body over
4 KB. CORS is open. Every code is in `src/codes.ts`. Errors are `{"error": "<code>"}`:

- **`400`:** `not_json`, `not_an_object`, `expected_exactly_number`,
  `expected_exactly_number_and_returnUrl`, `expected_exactly_payment`,
  `expected_exactly_payment_and_way_and_country`,
  `expected_exactly_payment_and_way_and_country_and_documentType`,
  `expected_exactly_payment_and_way_and_country_and_returnUrl`,
  `expected_exactly_payment_and_way_and_country_and_documentType_and_returnUrl`,
  `expected_exactly_sessionId_and_number`, `expected_exactly_sessionId_and_number_and_payment`,
  `bad_session_id`, `bad_number`, `bad_return_url`, `bad_payment`, `bad_way`, `bad_country`,
  `bad_document_type`, `no_strong_way`.
- **`402`:** `not_paid`.
- **`403`** ([Before it signs](#before-it-signs)): `known_person`, `known_document`, `known_name`,
  `different_face`, `known_face`, `too_young`, `wrong_country`, `face_mismatch`, `id_unclear`,
  `face_unclear`, `government_mismatch`, `other`, `unknown_session`, `wrong_workflow`, `expired`,
  `not_approved`.
- **`409`:** `session_used`, `payment_used`, `strong_tries_used`, `face_tries_used`,
  `nothing_to_delete`, `nothing_to_undo`.
- **Others:** `404 not_found`, `405 post_only`, `405 get_only`, `413 too_large`,
  `502 face_check_unavailable` (Didit), `502 payment_unavailable` (Stripe), `503 not_for_sale`,
  `500 internal`.

## How we run it

Nothing runs this copy: this is what the foundation sets at the switch, when it takes the running
verifier's place at https://verifier.forest.foundation, with its name and Didit application. The
switch deletes what the running verifier kept and every Didit user of it, face templates too; this
one starts with a new secret and file.

### Settings

| Variable | Default | What | At the switch |
|---|---|---|---|
| `VERIFIER_NAME` | `verifier.forest.foundation` | Its name, never changed | the default |
| `DIDIT_API_KEY` | required | The Didit application's key. A secret | "forest id"'s |
| `DIDIT_FACE_WORKFLOW_ID`, `DIDIT_ID_WORKFLOW_ID`, `DIDIT_STRONG_WORKFLOW_ID` | required | The three workflows; a session on another is refused | "forest id"'s three recipes |
| `DIDIT_BASE_URL` | `https://verification.didit.me` | For a stand-in Didit | the default |
| `FACE_MODEL` | `sface` | Or `stand-in`, with `DIDIT_BASE_URL` on loopback | `sface` |
| `APP_ORIGINS` | none: no `returnUrl`, no frame | Where Didit and Stripe send a person back, and who frames the page, comma-separated | https://app.forest.foundation |
| `STRIPE_SECRET_KEY` | none: not for sale | `sk_…` or a restricted `rk_…`. A secret | the running verifier's |
| `STRIPE_PUBLISHABLE_KEY` | required with it | `pk_…`, of the same mode | the running verifier's |
| `STRIPE_ID_PRICE` | required with it | The ID check's Price, `price_…` | "Forest ID check", $5, `price_1UXRbDILoxkbMfX4cfwRfCOI` |
| `HOST_URL` | none: no gift | The gifts' host, `https://<host>` | https://host.forest.foundation |
| `FACE_CREDITS`, `ID_CREDITS` | `10`, `100` | A gift's credits; 0 for none | the defaults, a cent of writes each |
| `DATABASE_PATH` | `./data/verifier.sqlite` | The file; `verifier-secret.json` beside it | the running verifier's volume, its own directory |
| `PORT` | `8080` | | |

It refuses to start without a required variable, so never without Didit, as a stand-in would sign
for anyone. It also refuses a `verifier-secret.json` with no secret, the running verifier's
database, `FACE_MODEL=stand-in` off this machine, a host or app not an origin, a bad `ways.json`, a
Stripe key or Price that is not one, or a key without its Price or a publishable key of its mode,
quoting no secret. Another app uses the checks as the Forest app does: to add its origin,
write to support@forest.foundation or open a pull request on `APP_ORIGINS`'s line above.

### Didit

- **Prices,** on Didit's list: $0.10 a face check, $0.30 an ID check, $0.048 a face search; a
  government step at its catalog price: registers of Argentina $0.19, Brazil $0.38, Nigeria $0.34,
  Panama $1.20, South Africa $2.63; MitID $0.25, BankID Sweden $0.20, BankID Norway $0.35, iDIN
  $0.95, FTN $0.25, Personalausweis $0.49, Smart-ID and Mobile-ID $0.21, Bank iD Czechia $0.20. A
  prepaid balance, no auto-refill, caps it; a face check costs the foundation, so it is free once.
- **"forest id",** one application, three recipes, three takes each:
  - face: liveness with face search and an age estimate; a duplicated face, or one under 21,
    declined;
  - ID: document, liveness, face match; a match under 40 or a document under 18 declined; a
    duplicated face takes no action, so twins pass; a possible duplicated user takes none, as
    Didit's name check sees only ID checks it still holds and compares no faces; nothing goes to
    review;
  - strong: the ID recipe, with what `npm run strong-graph` prints.
- **Retention:** the Growth plan keeps a check five years at most, images and template too
  (`biometric_retention.deletes_at`); the verifier deletes each session it opens.
- **The sandbox** (it mocks every provider, never bills) holds the recipes: face
  `8b1307a1-6076-41a9-93ba-e050dff5273b`, ID `447164ec-8cb0-45fe-8c25-53b45bb2b37e`, strong
  `a186044d-d79e-429f-9cfa-5e1410fa068a`.

### Stripe

- **The price:** $5, either way, in US dollars, held for the key's business and taken only for a new
  signature; Stripe takes its fee from it.
- **Three tries in a day:** an ID check fails mostly to glare, blur or a moved face, which another
  try fixes. Didit's share is $0.30 a session, $0.348 with a face search, $1.04 for three: about a
  fifth of the price after Stripe's fee. More would help fake documents. South Africa's $2.63
  register, once.
- **By the Pay button.** Stripe's page says "You are charged only if the check passes.", its
  `custom_text[submit][message]`.
- **Methods:** what the key's settings allow among those that can hold money. On the page: Stripe's
  `card`, Apple Pay, Google Pay and Link, with app.forest.foundation and verifier.forest.foundation
  registered by hand as payment method domains.
- **The hold** lasts about 7 days at Stripe; the verifier cancels it in two.
- **API version:** `Stripe-Version: 2026-10-28.endive` on every request.
- **Stripe sees** how the person pays, their email, name, country, sometimes postal code, network
  address and the page they return to, or the framing app. The verifier sends the Price, its mark,
  the button's text and the embedded mode: never N, a session, a way, a country or the ID. It reads
  the Price's amount and currency, and a payment's state, time and mark.
- **A test key,** `sk_test_…` or `rk_test_…`, takes only Stripe's published test numbers and charges
  nobody; its payments are `not_paid` to a live key. **A live key** is restricted to Prices: Read,
  Checkout Sessions: Write and PaymentIntents: Write, for the foundation's business.
- **Paid and still waiting?** Write to support@forest.foundation.

### The consent screens

`GET /` serves each, and an app shows what it gets, before its step.

**The face check's consent screen.** `face.consent`:

> Forest, run by the Open Forest Foundation, checks your face with Didit, its provider, to make sure
> each person is counted once. The check is free, once, and within it you can take your selfie up to
> three times. Didit also uses your selfie to estimate your age: Forest is for people 18 and older,
> and a face it estimates to be under 21 is refused, so you take the ID check, which reads your
> birth date. Didit keeps your selfie and a short video while it checks. If you already hold a face
> signature, Didit compares your selfie with the face it keeps of yours, and keeps nothing of that
> search. An hour after your signature is signed, Forest deletes the check at Didit, which still
> keeps a template of your face (numbers, no photo), and after an ID check your name, birth date and
> your ID's country with it, until you delete your face or five years pass, so it can tell if you
> come back; it keeps no second template when it already holds one of yours. A check that does not
> pass is deleted at Didit once Forest has its answer, a day after it began at the latest, and one
> left unfinished a day after it began. Forest keeps nothing about who you are: only the signature
> it signed you, a one-way hash of what the check saw, so it can hand it back if you lose it. It
> gives you a face signature, with the face model's name and the 128 numbers it makes from your
> selfie beside it, for you to keep; a profile that shows it says only that you were checked.

**The ID check's consent screen.** `consent`, for either way:

> The check's price is held through Stripe for the Open Forest Foundation and covers up to three
> tries in a day, on either way: it is taken only if the check gives you a new signature, and is
> otherwise released within two days. Stripe keeps your payment details and email; Forest keeps of
> the payment only a one-way hash and how it was used, for 30 days, never beside your signature.
> Forest, run by the Open Forest Foundation, checks your face and a government ID with Didit, its
> provider, to make sure each person is counted once; on the strong way, Didit also asks your
> government's register, or the identity app you sign in with, to confirm your name and birth date.
> Didit checks the birth date on your ID: Forest is for people 18 and older. Didit keeps photos of
> your ID, what it reads on it, your selfie and a short video while it checks. If you already hold a
> face signature, Didit compares your selfie with the face it keeps of yours, and keeps nothing of
> that search. An hour after your signature is signed, Forest deletes the check at Didit, which
> still keeps a template of your face (numbers, no photo), with your name, birth date and your ID's
> country, until you delete your face or five years pass; it keeps no second template when it
> already holds one of yours. A check that does not pass is deleted at Didit once Forest has its
> answer, a day after it began at the latest, and one left unfinished a day after it began. To count
> each person and each ID once, Forest's verifier keeps beside your signature a scrambled copy of
> your first name, first last name and birth date, and one of each of your ID's numbers with its
> country, and for a national number its ID's type. They can't be read back: they can only tell
> whether a given name and birth date, or a given ID number, match, and whether your ID of a given
> country and type showed a national number. Until five years after Didit first kept your face, an
> ID check on another passkey that shows your ID's number is refused, and one that shows your name
> and birth date is checked against your face: the same face is refused, a different face passes. If
> you have deleted your face, such a match is refused, unless both IDs are of one country and type
> and show different national numbers. Five years after Didit first kept your face, the copies are
> deleted. So if you lose this passkey, no new one can get an ID signature for you until then,
> whether or not you delete your face. Your own check is refused the same way if it matches someone
> already counted. Beside them, Forest keeps only the signatures it signed you, a one-way hash of
> what each check saw, so it can hand them back if you lose them. It gives you an ID signature, or
> on the strong way a strong signature, with every text field read from your ID beside it (your
> name, date of birth, document number and the rest) and how it was confirmed, for you to keep, and
> an ID signature and a face signature from the same check if you have none yet; a profile that
> shows any says only that you were checked.

**The line the person ticks.** `agree`, one tick before any check:

> I am 18 or older and I agree

**The right to cancel.** `id.cancelRight`, which the person agrees to before the ID check, so it
starts at once; until it gives a signature, the app cancels it with `POST /id/cancel`:

> I ask for the ID check to start now, and I understand that I lose my right to cancel it once it is
> done.

**Deleting a face.** `face.deletion`, which the app shows before `POST /delete`:

> Deleting your face waits 28 days, and you can undo it until then. Then Didit erases your checks,
> the template of your face and what it keeps with it (after an ID check, your name, birth date and
> your ID's country). Your signatures stay, and the scrambled copies stay until five years after
> Didit first kept your face, then are deleted. Until then a new passkey still can't get an ID
> signature for you, the same as if you had kept it.

**Data law:** the Open Forest Foundation is the responsible party for every check, so two things sit
outside this code: a processing agreement with Didit, and Didit's retention setting. Paperwork and a
setting; nothing here does them. The consent screens above are this code's, and an app shows them.

### The image and the commands

One replica, never more: the file and an ID check's last steps are one process's. A volume holds
`DATABASE_PATH` and the secret; without it a deploy loses who was signed, the copies and the secret.
Any platform with Node 22.18 and a disk will do; at the switch, the running verifier's Railway
service. `deploy/Dockerfile`, built from the repo root: Node 22.22.2 and git, `standard.sh` with
`STANDARD_NEXT`, `npm ci`, `npm run fetch -- models`, `npm start`.

```
./standard.sh                     # from the repo root: the standard at STANDARD and STANDARD_NEXT
(cd host-next && npm ci)          # for the gifts' tests
cd verifier-next && npm ci        # links the standard's packages from ../standard-next/
npm run fetch                     # the face models and the test portraits
npm run check && npm test
npm run strong-graph              # the strong recipe's graph
npm start                         # with the settings above
```

Moving `STANDARD_NEXT` can change those packages' dependencies: `npm install` then writes the
lockfile again. By hand, the secret and file go in `data/`, which `.gitignore` covers.

**The secret's locked copy** is made once, by hand, by the foundation, with
[age](https://age-encryption.org) and Railway's command line: the secret goes through a pipe into
`age`, locked with a passphrase the foundation's password manager made and keeps beside the locked
file, and never shows on a screen, in a log or a chat. On a new volume the verifier makes a new
secret at its first start; the copy goes over it and the service restarts, losing any signature
signed between:

```
# the locked copy
railway ssh -- sh -c 'cat "$(dirname "$DATABASE_PATH")/verifier-secret.json"' | age -p -a > verifier-secret.age
# brought back
age -d verifier-secret.age | railway ssh -- sh -c 'umask 077 && cat > "$(dirname "$DATABASE_PATH")/verifier-secret.json"'
```

**Against Didit's sandbox,** after `npm run fetch -- models`:
`DIDIT_SANDBOX_API_KEY=<its key> npm run sandbox` approves every session, and
`npm run sandbox -- decline_x` runs another of Didit's scenarios. It refuses the key in `DIDIT_API_KEY`, keeps its secret
and file in `data/sandbox/`, and with the Stripe settings and `APP_ORIGINS` takes test payments,
refusing a live key.

`test/` covers, against stand-ins for Didit and Stripe, a real SQLite file and real HTTP, every route,
rule, code, clock and table above, the keys against pinned values, proofs from the signatures, the
face models on three portraits, and this README's quotes and codes against the code.

## Promises

- **It keeps which check session gave which number, the signatures it signed and how many free face
  tries each number used, and for each ID and strong signature one scrambled value of its first
  name, first last name and birth date and one of each number on its document with its country, and
  for a national number one of its country and the document's type, made by scrypt under a key from
  its secret, slow on purpose, and deleted five years after Didit first kept the face, and nothing
  else of a check; of a payment, only a hash, how many sessions it opened and whether it is used up,
  for 30 days, beside the sessions it opened only while it is open, a day at most, and never beside
  a number.** No face, no embedding, no name, no birth date, no document, and no session id in clear
  once a session is deleted in Didit, but a refused one's id and code, kept till a day after it
  opened so the app still gets its code. Beside a number's keyed hash it keeps only its scrambled
  copies, whether Didit holds its face, till when, whether its person deleted it, and its face
  deletion's days. Deleted bytes are overwritten. A test reads the raw file for names, birth dates,
  document numbers, embeddings, references, payment ids and session ids.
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
  signed, keeping only a template of the face; a refused or unfinished one within a day. The
  template, and the name, birth date and country Didit keeps with it, go 28 days after a face delete
  is asked, or after five years.**

## Limits

- A changed name on a new document matches no copy: a second ID signature, no face compared.
- So does a second ID whose first names are written otherwise (no machine-readable zone, `Ø` for `OE`, another name first), with other numbers.
- A document number Didit reads otherwise (a space, a letter for a digit) is another copy.
- A document with no document number Didit can read is refused, `id_unclear`.
- Someone who has Didit erase their data, not by `POST /delete`, can get an ID signature on another seed with another document.
- A deleted face lets its person get a new face signature, on any seed.
- A lost seed means no new ID signature till five years after Didit first kept the face, deleted or not.
- A namesake of someone who deleted their face is refused the ID check, `known_name`, unless national numbers tell them apart, till those five years end; the face check stays open.
- A twin or look-alike is refused the face check, `known_face`, not the ID check, unless they share the name and birth date and Didit names the twin's face.
- One person can hold a face signature on one seed and an ID and face signature on another: the ID check takes no action on a known face.
- Two people can hold signatures on one seed once its face is deleted or past five years.
- Two face checks finished at the same moment do not see each other.
- Didit lists five face matches at most, so a face like more than five others' can miss the one that counts.
- A much-changed face, or a selfie in bad light on every try, is refused, `different_face`.
- Didit's age estimate can be years off: someone 18 to 20 who looks under 21 pays for the ID check.
- Nobody reviews a refusal.
- It trusts Didit's decisions and face comparisons, by workflow settings it cannot see.
- The strong way is as strong as Didit's government step, and its name rule is simple.
- Didit's sandbox mocks every government step.
- After five years a returning face is new to Didit, and its copies are gone.
- Till a face is deleted or past five years, Didit's list of users shows each ID check's name, birth date and country.
- A deletion Didit does not answer leaves the session there, images and all, till a later sweep.
- For a day at most, `to_delete`, `opened` and `refused` name sessions a reader of the file can ask Didit about.
- A refusal no app asks about ends no payment: its hold waits for the hourly search.
- After its hour, a lost answer loses the list beside a signature for good.
- A signature describes the document on the day of the check; a renewed one takes a new, paid ID check.
- A new seed, as a new passkey gives, is a new number, with its own free face check.
- A face session no app asks a signature of is no try.
- The payment page offers only payment methods that need no other page.
- The answer that signs an ID or strong signature says who the person is: keep it as a key is kept.
- A lost gift is lost: another reference, or the same after the hour, gets `given`.
- For a gift's hour, whoever runs our host and this verifier could tie a gifted folder to a check.
- A lost volume loses the copies, kept signatures and which faces Didit holds: a person whose copies were lost can get an ID signature on another seed.
- A lost volume and locked copy mean new keys, no signed handover, and new hashes, so Didit refuses each person it knows till the checks move to a new application.
- SFace's training data (CASIA-WebFace, VGGFace2, MS-Celeb-1M) has research-only terms; no widely used face model's data is cleaner.
- The face test, three NASA portraits, two of one person, shows the model tells them apart, not how often it errs.
- Railway's request logs hold each request's client address and path.
- What Stripe keeps and Railway's logs both hold a network address and a time, which can tie a payment to its request.

## FAQ

**Can you tell which profile is mine?**
No. We hold your number, made from your seed and our name; your profiles' keys are made from your
seed and their labels. Only your seed, which never leaves your device, connects them, and a
verification proof shows that we signed for its seed, never which number.

**Why are the salts derived, not drawn at random, as the standard says a verifier draws them?**
`signPerson` takes the list as the verifier makes it, so a derived salt signs and checks the same.
Derived, a session signed again within its hour gives the same signatures, after an app lost the
first answer. Without the secret they are as good as random; its holder already holds every facts
number.

**Why does a deleted face skip that comparison?**
There is nothing to compare with. Refusing would lock the person out of their own number for deleting
their face, and stop nobody else: the face check on any other number finds nothing of theirs either.

**Why must the two IDs be of one country and one type for a national number to tell two people
apart?** A national number is one country's. And an identity document and a passport of one country
do not always put the same number where Didit reads it: across types, a person who deleted their
face could come back with their other document as a stranger.

**Why its own file, and why refuse the running verifier's?**
That file holds numbers the new standard no longer gives, and signatures from keys this verifier
never uses: moved, they would match and hand back nothing usable.

**Could someone rebuild this verifier from public data?**
Its name, keys, `ways.json` and code are public. Which session and person went with which number is
not, so a new verifier's people come through their own checks.
