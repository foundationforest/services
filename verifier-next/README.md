# verifier-next

The verifier on the new standard: it checks that you are one real person, by your face or your ID,
and signs you a verifier's signature for your number at it (a number your device makes from your
seed, the secret on your device that all your keys come from, and the verifier's name). Your
profiles then prove they're verified without saying who you are, or which of your other profiles
they go with. The Forest Foundation builds it here, beside the verifier it runs
([verifier/](../verifier/README.md)), whose place it takes at the switch; this copy is not deployed.
Anyone can sign for people; the main way is a verifier like this one, and each reader decides which
verifiers count. It keeps your number, which check gave it, the signatures and how many free face
tries it used, and, from the ID check, a scrambled copy of your first name, first last name and
birth date, one of each number on your ID, and one of a national number's country and the ID's type,
so no other number of yours gets an ID signature until five years after Didit first kept your face;
of the ID check's payment, a hash for 30 days, never beside your signature. Your face, and from the
ID check your ID's photos and what is read on it, go to Didit, its check provider, which decides who
is the same person; an hour after your signature Didit keeps only a template of your face, with your
name, birth date and ID's country after an ID check, until you delete your face or five years pass.
How you paid stays with Stripe. Every check is for people 18 and older. The face check is free,
once; the ID check holds $5, taken only if it gives you a new signature, on the photo way, or on the
strong way, where your government confirms you too. No key of yours, no account.

## How it works

| Word | What it is |
|---|---|
| verifier key | The key a verifier signs with, published; this verifier has three, one for each check: the face key, the ID key and the strong key |
| number at a verifier | A number your device makes from your seed and the verifier's name, the same every time ([keys](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)); "your number" below |
| facts list | The list of what a check saw of you, each fact a name, a value and a salt; its facts are one number made from it, by the standard's recipe: any change to the list changes it |
| verifier's signature | One signature by a verifier key over the verifier's name, your number and its facts, with the facts list beside it ([the standard's](https://github.com/foundationforest/standards/blob/main/verifiers/README.md#the-verifiers-signature)); "a signature" below |
| verification proof | What a profile shows: a proof, made on your device, that its seed holds a signature from this verifier key, without the signature, the seed or who you are |

Signing the number and the facts together says the check was for whoever holds the seed behind that
number. A signature stays with the person: a profile's folder carries only the verification proof,
and nothing here puts either on a chain.

### The three checks

All are Didit sessions, on three workflows in one Didit application, with one key, so each check is
compared with every other person's checks there, of any check. Each workflow runs one recipe: the
face recipe, the ID recipe and the strong recipe. The app drives them; Didit decides who is the same
person, and the verifier signs only what Didit approved ([Didit decides](#didit-decides)).

| Step | Face check, free | ID check, photo way | ID check, strong way |
|---|---|---|---|
| Pay | | `POST /id/payment` with the number, and the person pays on the verifier's payment page inside the app, or on Stripe's own page ([The ID check's payment](#the-id-checks-payment)) | The same payment: one opens sessions of either way |
| Open | `POST /face/session` with the number, while it has a free try left, opens a session on the face workflow, for that number, and answers the page the person uses | `POST /id/session` with the payment, `"way": "photo"` and the country picked, on the ID workflow | `POST /id/session` with the payment, `"way": "strong"` and a country [ways.json](#the-ways) lists, on the strong workflow |
| The person | Didit checks for a live person, and looks for their face under another person's checks | Didit also reads a government document of that country, matches the live face to its photo, and looks for the document's person under another person's checks | All of that, and Didit's government step: the country's register, or a wallet the person signs in with, confirms the document's person |
| Ask | The app sends the session and its number to `POST /face/signature` | `POST /id/signature`, with the payment | The same |
| Approved | The selfie is the number's own face, when it holds a face signature ([The same face](#the-same-face)); then the verifier fetches the selfie, computes its embedding ([The face model](#the-face-model)), keeps the session next to the number, and answers a signature from the face key | Every document, liveness and face-match step passed too, the document is of the country picked, the same face, and no other number holds the person or the document ([The scrambled copies](#the-scrambled-copies)); then an ID signature, and a face signature from the same selfie when the number holds none | The same, and the government step passed and gave the document's name and birth date; then a strong signature, and an ID signature and a face signature from the same session when the number holds none from those keys |

- **Declined** or **In Review** answers Didit's refusal, as one code ([Didit
  decides](#didit-decides)), and **Expired** or **Abandoned** (the person did not finish in time)
  `403 expired`: the session will never pass, so the app opens a new one.
- **Anything else unfinished** answers `403 not_approved`, and the app asks again once the person is
  done. A refused or failed request uses nothing up, but for the ID check's refusals that end its
  payment, and the face check's that are a try.
- **One free face check a number:** its try is a face session opened for N that Didit finished,
  approved, declined or in review, that an app asked a signature of, and that gave N no signature,
  counted once. A session never finished, expired, abandoned or still going, is no try. After it,
  `POST /face/session` for N answers `409 face_tries_used`, and the person takes the ID check. `POST
  /signature` says whether it is left, so an app knows before it opens one. Within a check, Didit lets
  the person take it up to three times.
- **18 and older:** the face check refuses a face Didit estimates under 21, `too_young`, so the
  person takes the ID check, which refuses a document whose birth date shows under 18.
- **An ID check is a face check and a document, and the strong way is the photo way and the
  government:** each session gives N, beside its own signature, one from each key below it that N
  holds none of, with the same salts, under no rule of its own and with no gift of its own.
- **`vendor_data`** on every session for number N, of any check, is N's hash and nothing else:
  HMAC-SHA256 of the number's 32 bytes, under a key derived from the verifier's secret ([Its
  keys](#its-keys)), in hex. Without the verifier's secret, no number gives its hash.
- **One Didit user a number:** Didit leaves a user's own checks out of its search for a person seen
  before, so a person's earlier checks never refuse their next one, and every other user's count.
- **A session gives a signature, or its refusal, only to the number it was opened for:** asked for
  another, or under any other `vendor_data`, as each session carried before, `409 session_used`,
  which ends no payment.

### The ways

The ID check has two ways, and the person picks one, and their document's country, before Didit's
page opens:

| | Photo way | Strong way |
|---|---|---|
| Countries | Every country Didit reads documents of; no list here | Each country in `ways.json`, with its government step |
| Didit's steps | The document's photo, liveness, face match | The document's photo, then the government step, liveness, face match |
| Signs | An ID signature, `confirmed_by` `photo` | A strong signature, `confirmed_by` the government step's name |
| Tries | Up to three sessions a payment, of either way | The same three; a country `ways.json` gives `tries` takes at most that many of them |

`ways.json` is the one list of the strong way: each country by its ISO 3166-1 alpha-3 code, with its
register (`"register"`) or its wallets (`"wallets"`), each by the name Didit gives it:

| Kind | Countries and their government step |
|---|---|
| Register: Didit asks the government's own list of people | Argentina `arg_renaper`, Brazil `bra_unico_idcloud`, Nigeria `nga_national_id`, Panama `pan_cedula_sib`, South Africa `zaf_africa_national_id`, one try a payment |
| Wallet: the person signs in with their government's or their bank's identity app | Belgium `smart_id`, Czechia `bankid_cz`, Denmark `mitid`, Estonia `smart_id` and `mobile_id`, Finland `ftn`, Germany `personalausweis`, Latvia `smart_id`, Lithuania `smart_id` and `mobile_id`, the Netherlands `idin`, Norway `bankid_no`, Sweden `bankid_se` |

- **Read at start,** and refused if it is anything else: a country not three capitals, a step
  not lower case, a register and wallets together, or a `tries` not a whole number above 0.
- **`GET /` publishes it** under `strong.ways`, as a list in the order of the countries, each
  `{"country", "register"}` or `{"country", "wallets"}`, with its `tries` when it has them.
- **`npm run strong-graph`** prints the strong recipe's Didit graph from it: the document's photo
  step allowed only in these countries, then the government step in the same countries, each its
  own register or wallets, with no photo fallback and any failure a decline (`src/ways.ts`). A
  register is asked twice at most within a session, South Africa's once. The strong workflow at
  Didit is set from it by hand; the verifier never changes a workflow.
- **The government step passed** means Didit approved the session and its ID report shows the
  government step, as Didit names it in `verification_method`: `id_lookup` for a register,
  `wallet` with the wallet's name for a wallet, the ones `ways.json` lists for the country picked;
  and the name and birth date it returned are the document's. Otherwise, `government_mismatch`, no
  strong signature, and the try is used; the person can use another on the photo way.
- **The same name:** each name cleaned as [the scrambled copy](#the-scrambled-copies) cleans it,
  every word of the shorter in the longer, as a register may hold more of a person's names than
  their document shows; a name of one word matches only a name of one word, as a given name alone is
  not the person. The birth date is the same day.

### Opening an ID session

`POST /id/session` takes the payment, `way` (`photo` or `strong`), `country` (ISO 3166-1 alpha-3,
three capitals) and, when the app asks the person, `documentType`: `P` a passport, `ID` an ID card,
`DL` a driving licence, `RP` a residence permit.

- **Didit is told them:** the session opens with `expected_details`, `id_country` the country picked,
  and `expected_document_types` the type when one was sent, so Didit's page skips its own country
  and document screens, and Didit warns when the document is of another country.
- **Refused before Stripe or Didit is asked:** another way, `bad_way`; a country not three
  capitals, `bad_country`; another type, `bad_document_type`; the strong way for a country
  `ways.json` does not list, `no_strong_way`.
- **South Africa's strong way,** a second time on one payment: `409 strong_tries_used`; its other
  tries open on the photo way, or another country's strong way.
- **Didit answers an unfinished session of the same user again:** asked again for the same payment
  and the same way, country and type, it is the same session, and its try is given back; for
  another payment or other ones, the verifier deletes the old one in Didit and opens a new one, so
  the person's page always takes what they picked.

### Didit decides

Didit decides each check, as its workflows are set ([Didit](#didit)), and compares faces; the
verifier keeps no rule of its own on a face but [the same face](#the-same-face). It signs only for a
session whose status is Approved. Declined and In Review are a refusal, answered as one code, from
the risks of the warnings Didit says set that status (`decision_trace.status_warnings`): the first
code in this order that one of them says. A person or a document seen before on another number's ID
is the verifier's to count, by its scrambled copies and Didit's face matches ([The scrambled
copies](#the-scrambled-copies)).

| Code | When | Didit's risks |
|---|---|---|
| `known_person` | Another number holds a scrambled copy that matches this ID's name and birth date, and is the same person ([The scrambled copies](#the-scrambled-copies)) | None: only the verifier says it, never Didit |
| `known_document` | Another number holds a copy of a number on this document, with its country | None: only the verifier |
| `known_name` | Another number whose person deleted their face holds a scrambled copy that matches this ID's name and birth date, and no national number tells them apart ([The scrambled copies](#the-scrambled-copies)) | None: only the verifier |
| `different_face` | The number holds a face signature, and the selfie is not that face at 90 or more ([The same face](#the-same-face)) | None: only the verifier |
| `known_face` | Another person's face | `DUPLICATED_FACE`, `POSSIBLE_DUPLICATED_FACE`, `DUPLICATED_FACE_NAME_MISMATCH`, `DUPLICATED_FACE_DOCUMENT_MISMATCH`, `FRONT_CAMERA_DUPLICATED_FACE`, `POSSIBLE_FRONT_CAMERA_DUPLICATED_FACE`, `FRONT_CAMERA_DUPLICATED_FACE_NAME_MISMATCH`, `FRONT_CAMERA_DUPLICATED_FACE_DOCUMENT_MISMATCH` |
| `too_young` | A face Didit estimates under the face check's minimum; on the ID check, a birth date Didit read that shows under 18, while one it could not read is `id_unclear` | `AGE_BELOW_MINIMUM`, `MINIMUM_AGE_NOT_MET` |
| `wrong_country` | The document is of another country than the one picked; the verifier also compares the document's `issuing_state` itself, on any session Didit approved | `COUNTRY_MISMATCH_WITH_PROVIDED` |
| `face_mismatch` | The selfie does not match the ID's photo | `LOW_FACE_MATCH_SIMILARITY`, `FACE_MATCH_MAX_ATTEMPTS_EXCEEDED`, `LOW_FRONT_CAMERA_FACE_MATCH_SIMILARITY` |
| `id_unclear` | The ID can't be read | `COULD_NOT_RECOGNIZE_DOCUMENT`, `COULD_NOT_DETECT_DOCUMENT_TYPE`, `IMAGE_TOO_BLURRY`, `IMAGE_TOO_DARK`, `IMAGE_TOO_BRIGHT`, `NAME_NOT_DETECTED`, `DATE_OF_BIRTH_NOT_DETECTED`, `DOCUMENT_NUMBER_NOT_DETECTED`, `EXPIRATION_DATE_NOT_DETECTED`, `INVALID_DATE`, `MRZ_NOT_DETECTED`, `QR_NOT_DETECTED`, `BARCODE_NOT_DETECTED`, `PORTRAIT_IMAGE_NOT_DETECTED`, `DOCUMENT_HAS_NO_PORTRAIT`, `CRITICAL_FIELD_OCCLUSION_DETECTED`, `FACE_MATCH_NOT_COMPUTED`, `NO_REFERENCE_IMAGE` |
| | It is expired, or not accepted | `DOCUMENT_EXPIRED`, `DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION` |
| | It looks altered | `SCREEN_CAPTURE_DETECTED`, `PRINTED_COPY_DETECTED`, `PORTRAIT_MANIPULATION_DETECTED`, `SPECIMEN_DOCUMENT_DETECTED`, `PUBLIC_DOCUMENT_IMAGE_DETECTED`, `MRZ_VALIDATION_FAILED`, `MRZ_AND_DATA_EXTRACTED_FROM_OCR_NOT_SAME`, `DATA_INCONSISTENT`, `DOCUMENT_SIDES_MISMATCH`, `QR_VALIDATION_FAILED`, `BARCODE_VALIDATION_FAILED`, `BARCODE_SIGNATURE_INVALID`, `DOCUMENT_NUMBER_FORMAT_MISMATCH`, `PERSONAL_NUMBER_FORMAT_MISMATCH` |
| `face_unclear` | Not a live face | `LIVENESS_FACE_ATTACK`, `LOW_LIVENESS_SCORE`, `VIRTUAL_CAMERA_DETECTED`, `INJECTION_ATTACK_DETECTED`, `FRAME_INJECTION_SUSPECTED`, `SCREEN_CAPTURE_DURING_CAPTURE`, `EXTERNAL_CAPTURE_DEVICE_DETECTED`, `LIVENESS_VIDEO_ANOMALY` |
| | The face can't be seen well | `NO_FACE_DETECTED`, `AGE_NOT_DETECTED`, `NO_FACE_IN_SELFIE`, `MULTIPLE_FACES_DETECTED`, `LOW_FACE_QUALITY`, `LOW_FACE_LUMINANCE`, `HIGH_FACE_LUMINANCE`; and an approved selfie in which [the face model](#the-face-model) finds no face |
| `government_mismatch` | On the strong way, no government step passed, one `ways.json` does not name for the country, or a name or birth date that is not the document's ([The ways](#the-ways)) | None: only the verifier |
| `other` | Anything else: a blocklist, an age limit, a decline by hand, no risk at all | Any other |

- **A refusal is kept, and the session deleted at once:** the file keeps its code (`refused`), so
  the app gets it each time it asks, for that number alone, with no question to Didit; and the next
  sweep, within a minute, deletes the session in Didit, face and all, and, when its number holds no
  signature, its Didit user. The sweep asks Didit about every session opened that gave no
  signature, so a refused one goes whether the app asked or not ([The sweep](#the-sweep)).
- **Approved without a step its check needs** (liveness; for the ID check also the document and the
  face match): no workflow that makes that check ran it, `403 wrong_workflow`, which uses no try.
- **An ID check approved without a birth date, any name or a document number read:** `403
  id_unclear`, as the copies need them.
- **Didit's own name check is off,** and its risk, `POSSIBLE_DUPLICATED_USER`, is no reason in the
  table: it compares a document only with ID checks Didit still holds, and the verifier deletes each
  an hour after its signature ([The sweep](#the-sweep)), so it would catch almost nothing, and it
  refuses without comparing faces. The ID and strong workflows take no action on it ([Didit](#didit));
  were Didit to send it, the refusal is `other`, and nothing matches on it.
- **A face is Didit's to compare:** the verifier signs what Didit approves for the number the person
  brings, but for the refusal of a person or a document already counted, or of a face not the
  number's.

### The same face

A number that holds a face signature gets another signature, of any check, only for a selfie of that
face, and of no other number's.

- **The verifier sends the selfie to Didit's face search** (`POST /v3/face-search/`, the image alone,
  with `save_api_request` false, so Didit keeps nothing of the search), which answers the faces its
  application holds that are like it, five at most.
- **It passes** when one of them, at a similarity of 90 or more, Didit's strong match, is this
  number's own: the template Didit kept of its face, or a session that gave it a signature. A
  session of the number that gave no signature is not its face: anyone who knows the number can open
  one. Otherwise, `different_face`.
- **A refusal is a try:** on the ID check it uses one of the payment's three, and ends the payment
  only as its last, so a person in bad light tries again; on the face check it is the free try.
- **Only while Didit holds the number's face:** once its person deleted it, or its five years are
  over, there is no face to compare, and the check passes as for a number with none ([FAQ](#faq)).
- **A session asked again within its hour** is not searched again: it was the number's face then.
- **The face search** is the only time the verifier sends Didit a photo; Didit already holds it.

### The scrambled copies

Didit keeps no ID check ([The sweep](#the-sweep)), so the verifier counts each person and each
document once itself, and Didit compares their faces. Every ID and strong signature keeps, beside its
number's keyed hash, scrambled copies of three kinds, and nothing else of the ID:

| Kind | Its details |
|---|---|
| `name`, one a signature | The first given name and the first family name, from the document's machine-readable zone when it has one, as passports and most ID cards do, else what Didit read on its face; the birth date, Didit's `date_of_birth`, never the zone's, which writes the year in two digits |
| `number`, one for each number Didit read on the document | Its `document_number`, and its `personal_number` when Didit read one, each beside the document's `issuing_state` |
| `personal`, when Didit read a `personal_number`, the ID's national number | The document's `issuing_state` and `document_type`, beside the number's keyed hash, so two people's never look alike: that this number's person showed a national number on such an ID |

- **Cleaned:** a name in capitals, no accents, an apostrophe dropped and anything else that is not a
  letter a space, single spaces; then each name is its first word. A number, a country and a type
  trimmed, as Didit read them.
- **One value each,** made by scrypt, a scramble made slow on purpose (N = 2^16, r = 8, p = 1: 64 MB
  and about a fifth of a second each), with a key derived from the verifier's secret as its salt
  ([Its keys](#its-keys)), of the kind's label and its details, joined by 0 bytes: keyed, one-way, and
  the same details always the same value, so a check finds a match by its own value alone. The
  label is inside the scramble, so a copy of one kind never matches another.
- **What it can tell:** only whether a given name and birth date, or a given document number and
  country, match, or whether a number's person showed a national number on an ID of a given country
  and type. Without the secret no guess can be tested at all; with it, one guess at a time:
  every birth date in a hundred years for one known name is about two hours of one machine's time,
  the whole table thousands of years.
- **The name the same for every ID:** no rule of any country is in it, and nothing else of the ID is
  taken, the country included, so the same person's ID from a second country matches too. A number is
  one country's, so the same number from another country is another document.

**The rule.** On every ID check Didit approves, before signing:

| What matches | That number's face | Then |
|---|---|---|
| A copy of a number on the document, held by another number | Any | Refused, `known_document` |
| The name copy, held by another number | Held at Didit | Didit compares faces: its match list (`matches[]`) names that number's `vendor_data`: refused, `known_person`; it does not: it passes, a stranger who shares a name and a birth date, and both are kept |
| | Deleted by its person ([Deleting a face](#deleting-a-face)) | Both IDs of one country and one type show national numbers, and they differ (the same one is the first row's): it passes, two people, and both are kept; otherwise refused, `known_name` |
| | Its five years over | Its copies are gone, so nothing matches |

- **Five years:** the copies of a number, and the mark that its person deleted their face, are
  deleted five years after Didit first kept that face, on the day the verifier deletes the Didit
  user ([The sweep](#the-sweep)). Nothing about a person is kept for good. A lost passkey stays
  locked out until then, whether or not the face was deleted.
- **A number that holds an ID or strong signature** is never refused by the name copy: another ID of
  the same person is always fine, as its face matched its document. Its own document again is no
  match either.
- **One at a time:** the copies are looked up in the same queue as an ID check's last steps, so two
  checks of one person or one document at once never both pass; each is made before it, on its own
  thread.
- **Its face** is the file's `faces` ([What it keeps](#what-it-keeps)): Didit keeps one template a
  number, so the verifier knows whose face is there to compare, and whose its person deleted.
- **A refused check shows its reason in the app;** nobody reviews it by hand.

### The ID check's payment

The ID check's price is held on a Stripe Checkout page the verifier makes, and taken only when it
gives a new signature: $5, the same for every ID check of either way ([Stripe](#stripe)). One
payment gives one ID check's signatures, and up to three sessions in its first day, of either way,
to get them.

1. The app sends `POST /id/payment` with the number, and gets the payment and where the person pays:
   with no `returnUrl`, the client secret of the [payment page](#the-payment-page); with a
   `returnUrl` on an origin in `APP_ORIGINS`, Stripe's own page, which sends them back there. Until
   Stripe has said what its Price is, it makes none, `502 payment_unavailable`.
2. **The payment carries the number:** it is its Checkout Session's id (`cs_…`), a dot, and the
   number locked with AES-256-GCM under the payment key ([Its keys](#its-keys)), the id bound in. It
   opens sessions for that number alone and moves to no other; Stripe never sees the number, and
   nothing else holds the two side by side. The app keeps it: Stripe sends the person back to
   `returnUrl` as it is, paid or not, with no id in its address, and the payment page tells the app
   only that the person is done.
3. The person pays, which only holds the price until the verifier takes it
   (`payment_intent_data[capture_method]=manual`).
4. The app sends `POST /id/session` with the payment, a way and a country ([Opening an ID
   session](#opening-an-id-session)). Each time, the verifier asks Stripe whether that Checkout
   Session is one it made (its mark, `metadata.check`), whether it holds the money, and since when;
   if not, or if it was held a day ago or more, `402 not_paid`. Each session opened takes one of the
   payment's three tries, and one Didit does not open gives its try back; after three, `409
   payment_used`.
5. The app sends the payment again with `POST /id/signature`, with a session that payment opened and
   the number; with another payment's, `402 not_paid`. A new signature takes the hold and uses the
   payment up: no more sessions and no more signatures from it (`409 payment_used`). A session sent
   again within its hour uses no payment.

**A new signature:** one whose document this number holds no signature for under the same key, by
the copies of its numbers. A document already signed for the number under that key gives its
signatures again, but takes no hold and carries no gift: its hold is cancelled, and the payment used
up. The same document on the other way is new: a strong signature for a document the number holds an
ID signature for takes the hold.

The hold is cancelled, and the payment used up:

- when its check is refused as a person, a document or a face already counted, `known_person`,
  `known_document` or `known_face`, or as a birth date read under 18, `too_young`, since no other try
  can pass;
- when its check gives no new signature, as above;
- when the person cancels the check, `POST /id/cancel` with the payment, while it gave no signature:
  at once, and the payment opens no more sessions; one that gave a signature answers `409
  payment_used`, and one that holds nothing, not yet paid, `402 not_paid`;
- when its newest session, its last try, is refused as a session that will never pass: any `403` but
  `not_approved`, `unknown_session` and `wrong_workflow`, a face not the number's, `different_face`,
  and a name no national number tells apart, `known_name`, among them. An older session refused
  later ends nothing, since the newest may still pass;
- by the hourly search: every hour, the sweep asks Stripe for the holds it made two days ago or more
  that still hold the money (`status:'requires_capture' AND metadata['check']:'id' AND created<…`),
  checks each one's own status, since a search can lag a minute behind, and cancels it.

One clock: a payment opens sessions only in its first day, so each session gets its full day before
its hold can go, and no price stays held more than two days. A cancel Stripe does not answer is
logged, and the hourly search finds it. No webhook, and nothing of a payment kept but its hash, its
tries, its tries on a country `ways.json` limits, whether it is used up and when it opened its first
session, for 30 days, after which it opens nothing as Stripe says when it was made: the app sends the
payment each time, and Stripe keeps every hold, by its mark. A payment sits beside the sessions it
opened only while it is not used up and they are not yet deleted (what Stripe and Railway keep could
tie more, as [Limits](#limits) says). Without `STRIPE_SECRET_KEY`, all three routes and the
payment page answer `503 not_for_sale`.

### The payment page

Any app can send the person to Stripe's own page; the main way is the verifier's payment page,
framed inside the app, so the person never leaves it. It is Stripe's embedded Checkout for a payment
`POST /id/payment` made with no `returnUrl`: the same Price, hold, text by the Pay button and number
locked in the payment, on a Checkout Session made with `ui_mode=embedded_page` and
`redirect_on_completion=never`, so Stripe sends the person nowhere.

| | |
|---|---|
| Its address | `/id/pay#<clientSecret>` on the verifier, the `clientSecret` `POST /id/payment` answered after the `#`, which a browser never sends: it is in no request and no log |
| Who may frame it | The apps in `APP_ORIGINS` alone: `Content-Security-Policy: frame-ancestors <each origin>`, or `'none'` with none |
| Apple Pay and Google Pay | `Permissions-Policy: payment=(self "https://js.stripe.com" "https://checkout.stripe.com")`, and the app's frame carries `allow="payment"` |
| Stripe's script | `https://js.stripe.com/endive/stripe.js`, the release of the API version the verifier sends, on this page and no other: it mounts the Checkout with the client secret and the key's publishable key |
| Once the person has paid | One message to the app around it, `"payment_done"` (`PAYMENT_DONE` in `src/codes.ts`), posted to each origin in `APP_ORIGINS`, so the browser hands it to the one framing the page and to no other; never to `"*"` |

- **The message carries what Stripe's own page tells the app by sending the person back:** that they
  are done, nothing more. The app then sends `POST /id/session` with the payment it holds, and the
  verifier asks Stripe whether the money is held, as it does after Stripe's page: a message gives
  nothing by itself.
- **Only payment methods that need no other page:** with nowhere to send the person, Stripe leaves
  out those that take them to their bank's page, or any other.
- **Opened outside a frame,** the page takes the same payment, and posts its message to no one.

### The verifier's signature

The verifier signs the number and the facts with the standard's `signPerson`, and answers the
signature in the standard's JSON, with the facts list its facts were made from beside it, under
`factList` ([the standard's facts list](https://github.com/foundationforest/standards/blob/main/verifiers/README.md#the-facts-list)):

```
{"key":"<its verifier key>","name":"<its name>","number":"<decimal>","facts":"<decimal>",
 "signature":"<64 bytes in base64url>",
 "factList":[{"name":"model","value":"opencv-sface-2021dec","salt":"<decimal>"},
             {"name":"embedding","value":"<base64url>","salt":"<decimal>"}, …]}
```

| Key | Its facts, by name, in the list's order: a new recipe is a new key |
|---|---|
| face key | `model`, `embedding` |
| ID key | `model`, `embedding`, then each text field Didit read on the document, under Didit's own name, in the order of the names, then `confirmed_by`, `photo` |
| strong key | The same, `confirmed_by` the government step's name as Didit gives it, from `ways.json`: `mitid`, `arg_renaper` |

- **A fact** is a name, a value and a salt; the facts are the standard's `factsNumber` of the list,
  the root of a Poseidon tree with one leaf for each fact. Every value is text.
- **`model`:** the face model's name. A face's numbers mean nothing without the program that made
  them; with the name, anyone can run the same model. **`embedding`:** the 512 bytes the model gives
  for the selfie, as base64url text.
- **The document's fields:** every text field Didit read, as it read it, under Didit's names:
  `document_type`, `document_subtype`, `document_number`, `personal_number`, `first_name`,
  `last_name`, `full_name`, `date_of_birth`, `date_of_issue`, `expiration_date`, `issuing_state`,
  `nationality`, `place_of_birth`, `address`, `gender`, `marital_status`, `region`, and each of
  `extra_fields`, a document's own (a profession, a driving licence's classes), as
  `extra_fields.<its key>`. A field Didit did not read is absent. Never an image or a video, the
  step's status, what Didit works out itself (`age`, `issuing_state_name`, `formatted_address`,
  `parsed_address`), the same text again in machine form (`mrz`, `barcodes`), or what the government
  step returned.
- **`confirmed_by`:** how the identity was confirmed, last: `photo` on the photo way, the government
  step's name on the strong way. So two lists from one document differ in their facts, and a reader
  told the fact knows which way the person took.
- **Each salt** is derived from the verifier's secret: the first 31 bytes, read big-endian, of
  HMAC-SHA256 of the session's id, a 0 byte and the fact's name ([Its keys](#its-keys)). So the same
  session, signed again within its hour, gives the same list and the same signature.
- **The signatures beside one** are each their own key's: the face signature `model` and `embedding`
  from the same selfie, with its session's salts, the same as the first two facts beside it; the ID
  signature beside a strong one, the same list as the strong one's, `confirmed_by` and all.

The list beside a signature is the person's: with the standard's facts proof, they show any of its
facts, up to eight in one proof, to one reader, and nothing else of the signature. Nothing here makes
such a proof. Facts are exact; a face comparison is fuzzy. Two photos of one face never give the same
numbers, so a reader would not work the facts out from a new photo: the person shows the `embedding`
fact, and the reader compares it with their live face using the same model. So a face that changes
with light and age leaves its signature good. Nothing here runs such a check.

**Asked back:** `POST /signature` with a number answers what is kept for it: `face`, the first
signature the face key signed for that number, or `null`; `id` and `strong`, every signature the ID
key and the strong key signed for it, in no set order; each without its list; `faceTriesLeft`, its
free face tries left; and `deletion`, what became of its ask to delete its face, or `null` ([Deleting
a face](#deleting-a-face)). A later face check Didit approves answers its own new signature, but the
first stays the one handed back; either gives the same verification proof. Each new document gives a
new signature, and none replaces another. At each start the verifier forgets any kept signature its
key did not sign, so that number's next check keeps a new one. Handing a signature back is safe: a
verification proof needs the seed behind the number. The list beside a signature comes only in the
answer that signed it, and again from that session within its hour.

### Its keys

`GET /` gives, in canonical JSON (one exact way of writing it): its name; its three verifier keys,
each with the names of its facts, `facts`, in their list's order (`extra_fields.<its key>` for each of
a document's own); the face key with `consent`, the text an app shows before the face check, and
`deletion`, the text an app shows before the person deletes their face; the ID key with `forSale`,
`testPayments`, `price`, `tries`, how many sessions one payment opens, and `cancelRight`, the line
the person agrees to that starts the ID check at once; the strong key with `ways`, [the
ways](#the-ways); `recipe`, the standard's facts list; `consent`, the text an app shows before the ID
check; `agree`, the one line an app has the person tick before any check ([The consent
screens](#didit)); and with gifts,
`"gift":{"face":<n>,"host":"<origin>","id":<n>,"sponsor":"<address>","strong":<n>}`.

- **The name** never changes: everyone's number here is derived from it
  ([keys](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)). It is
  the running verifier's.
- **`forSale` and `testPayments`,** each `true` or `false`, say whether the ID check is for sale,
  which it is with `STRIPE_SECRET_KEY`, and whether its payments run on a test key, `sk_test_…` or
  `rk_test_…`, which charges nobody ([Stripe](#stripe)), so an app shows both before anyone taps.
  Without a key both are `false`; they change only when the verifier starts with another key.
- **`price`,** `{"amount": <n>, "currency": "<code>"}` as Stripe's Price says it (its `unit_amount`,
  in the currency's smallest unit, so `500` is $5, and its `currency`, lower case): what an ID check
  of either way costs, which an app shows beside the ID check's consent screen, so no app writes a
  price. `null` without a key, and until Stripe has said it: the verifier starts without it and asks
  Stripe at once and at every sweep, so the face check never waits for Stripe.
- **Three keys, one per check,** so a reader can trust or weigh them apart.
- **One secret,** 32 random bytes made on its own machine at the first start that finds none, kept
  in `verifier-secret.json`, `{"secret":"<64 hex>"}`, beside its database, on the same volume,
  readable by its own user only. A copy locked with a passphrase is kept off the volume ([The image
  and the commands](#the-image-and-the-commands)); no variable holds it, and nothing prints or logs
  it.
- **Derived from its secret** with [the standard's
  recipe](https://github.com/foundationforest/standards/blob/main/keys/README.md#the-recipe)
  (HKDF-SHA512, an empty salt, the text as info), 32 bytes each: under `face-key`, the face key;
  `id-key`, the ID key; `strong-key`, the strong key, each a verifier key (the standard's
  `verifierKey`); `sponsor`, the sponsor key, an Ed25519 key that signs the gifts' tickets;
  `vendor-data`, the key of a number's hash in `vendor_data`; `fact-salt`, the key of the facts'
  salts; `payment`, the key a payment's number is locked under; `fingerprint`, the key of the
  scrambled copies. The texts never change, since a new text would derive a new key; `face-facts`,
  `id-facts`, `face`, `id` and `id-fields`, the texts of the running verifier's keys, are never
  used. None of the keys holds money.

### The sweep

Every minute (`DELETE /v3/session/{id}/delete/` to delete one):

| What | What the sweep does |
|---|---|
| A check that gave a signature, of any check | An hour after it was first signed, deletes it in Didit, keeping one template of its face only when Didit holds none of its number's |
| Refused, Declined or In Review | Deletes it in Didit at once, face and all: the sweep asks Didit what every session opened that gave no signature came to, so it goes whether the app asked or not |
| Any other, unfinished or never asked about | Deletes it in Didit a day after it opened, face and all |
| A face its person asked to delete | 28 days after the ask, erases every session Didit holds of its number and deletes its Didit user ([Deleting a face](#deleting-a-face)) |
| A face's five years | On the UTC day five years after Didit first kept it, deletes its Didit user, so the name, birth date and country Didit keeps with it never outlive the face, and with it its number's scrambled copies and the mark that its person deleted the face; for a face already deleted, only what the file keeps of it |

- **Within the hour** since its first signing, the same session and number give the same
  signatures, as Didit still has its decision and selfie. After it: `session_used`, with no question
  to Didit; a retry gives no more time.
- **A refused session's code** stays in the file till a day after the session opened, so the app
  still gets it; then the file forgets the session, and asking for it answers `unknown_session`.
- **Releasing a session that gave no signature,** refused or at its day, when its number holds no
  signature and has no other session open, deletes its Didit user first (`POST /v3/users/delete/`):
  the full name, birth date and country Didit read, and any face template kept for it, but not its
  sessions, which the sweep deletes itself. So Didit keeps a name and a birth date only for a person
  with a signature, and only as long as their face. Which sessions are open the sweep learns from
  Didit's answers: one it did not get releases nothing that sweep.
- **What goes:** the selfie, the liveness video, the document's images, the rest of what Didit read
  on it (document number, nationality, dates), what the government step returned, and its decision.
  A deletion, or a question, Didit does not answer is tried at the next sweep.
- **A kept face template** (`retain_face_embeddings`, whatever the application's setting) is
  numbers, no image, no name, used only for its application's face search, so a face that comes back
  is known, and a number's own face is found again. Didit ends every kept template; the verifier asks
  for 1825 days, five years, as long as the foundation's Didit plan keeps anything. So Didit keeps one
  template a number, from its first check that gave a signature, and another only once that one is
  deleted or its years are over.

### Deleting a face

The person asks with `POST /delete` and their number, for a number that holds a signature; else `409
nothing_to_delete`. It answers `{"deletion":{"state":"requested","runsOn":"<YYYY-MM-DD>"}}`, 28 days
on, the UTC date; asked again while it waits, the same date. Till then `POST /delete/undo` undoes it,
`{"deletion":{"state":"undone"}}`, or `409 nothing_to_undo` when none waits.

1. **On its day,** the sweep asks Didit for every session of its number (`GET /v3/sessions/`, by its
   `vendor_data`) and erases each, a privacy erasure (`deletion_instruction: "privacy_erasure"`),
   which takes every face template of its user with it; a check taken while it waited is one of
   them.
2. **Once Didit lists none,** it deletes the Didit user (`POST /v3/users/delete/`): the full name,
   birth date and countries Didit keeps on it go too. A step Didit does not answer is tried at the
   next sweep.
3. **Kept:** the signatures, and, until five years after Didit first kept the face, the scrambled
   copies and that its person deleted the face, so a match of the name copy then refuses, unless a
   national number tells two people apart, and a match of a number copy as always ([The scrambled
   copies](#the-scrambled-copies)); then they are deleted. `POST /signature` answers
   `{"state":"done","doneOn":"<YYYY-MM-DD>"}` for 90 days, then the file forgets the deletion's
   days.

Its next check that gives a signature keeps a new template, as Didit holds none of that number's,
and its face is held again; until then [the same face](#the-same-face) has nothing to compare.

### What it keeps

One SQLite file (a database in a single file), its own: a file the running verifier wrote is
refused at start, not moved ([FAQ](#faq)). Thirteen tables:

| Table | What | Why |
|---|---|---|
| `sessions` | The SHA-256 of each session id that gave a signature, with the number, which check (`face`, `id` or `strong`) and whether it gave a new signature | A session gives its signatures to one number, and again only within its hour; its gift only for a new one |
| `signatures` | The first face signature and every ID and strong signature signed for each number: the number, the key, the facts, the signature | A lost signature comes back |
| `to_delete` | The id of each session that gave a signature, until its hour is over and Didit has deleted it: its check, when it was first signed, and whether Didit keeps its face | The hour, and the sweep |
| `opened` | The id of each session opened that gave no signature, till its day: its check, when it opened; for an ID session which of its payment's tries it is, the SHA-256 of that payment while it is not used up, and the country and document type it was opened for; for a face session whether it counted as a free try | The day, the sweep, a payment's signatures from its own sessions only, its last try, the country picked, and a face try counted once. It goes with its day, or moves to `to_delete` |
| `refused` | The id of each opened session refused, its code, whether Didit has deleted it, and the SHA-256 of its `vendor_data` with its id, which tells its number from any other and ties no two sessions together | The app gets the code when it asks, for that number alone, and the sweep deletes the session in Didit at once. It goes with its session in `opened` |
| `face_tries` | Each number one of whose face sessions Didit finished without giving it a signature, and how many | One free face check a number |
| `gifts`, `id_gifts` | Each number given its face signature's gift, and each session given its new ID or strong signature's, with a hash of the gift's reference and when its session was first signed, for that session's hour; then a face gift keeps only its number, and an ID check's row goes | One face gift a person, one gift a new ID or strong signature; the same reference gets the same ticket within the hour |
| `payments` | The SHA-256 of each payment that opened an ID session, how many sessions it opened, whether it is used up, and when it opened its first, for 30 days | One payment, three sessions at most and one ID check's signatures |
| `country_tries` | For each payment's SHA-256, its sessions on the strong way of a country `ways.json` limits, and how many; it goes with its payment | South Africa's strong way once a payment |
| `fingerprints` | Each ID and strong signature's scrambled copies: each value, its kind, `name`, `number` or `personal`, and the key that signed, beside its number's keyed hash; the same value kept once. It goes with the number's face in `faces` | No other number gets an ID signature for the same person or document, and a document signed again under the same key is not new ([The scrambled copies](#the-scrambled-copies)) |
| `faces` | Each number's keyed hash whose face template Didit holds, and the day its five years end, when the sweep deletes its Didit user, its copies and what `faces` keeps of it; and whether its person deleted the face, which keeps the same day | One template a number; whose face the copies and the face search can compare, and whose was deleted; nothing kept for good |
| `deletions` | Each number's keyed hash whose person asked to delete their face, when it runs and, once it has, when it ran, for 90 days | Its day, its undo, and `POST /signature` saying so |

Nothing else: no face, no embedding, no name, no birth date, no document or its number, no address,
none of the list beside a signature, no `vendor_data` but a number's keyed hash in the last three,
and of a payment nothing of who paid or with what, no amount, and nothing beside a number. Facts are
a one-way hash of the list: without the exact embedding, which no new photo gives again, and the
salts, which take the verifier's secret, no guess can be tested against them; the scrambled copies
take the secret too. A session id is in clear only in `to_delete`, `opened` and `refused`, with a time
in the first two, for a day at most. Deleted bytes are overwritten (`secure_delete`). The number links
the first tables, and its keyed hash, which takes the secret to make, the last three, so whoever also
holds what Didit keeps of those sessions can tell which face went with which name. Didit can tell
which checks are one person's, since they are one Didit user, and whoever holds both the verifier's
secret and what Didit keeps can go from a number to a person.

### The face model

`src/face.ts` turns a photo into its embedding: 128 numbers, as 512 bytes, close together for two
photos of one person and far apart for two people. Didit gives none, and an open model with published
weights is one any other verifier can run.

| Piece | What it does | Licence |
|---|---|---|
| YuNet (`face_detection_yunet_2023mar.onnx`), OpenCV's model zoo | Finds the face and five points: the eyes, the nose tip, the mouth's corners | MIT |
| SFace (`face_recognition_sface_2021dec.onnx`), OpenCV's model zoo | Gives the 128 numbers, the face turned and scaled so those points sit where SFace expects, at 112 by 112 | Apache 2.0; its training data, in [Limits](#limits) |
| `onnxruntime-web` | Runs both, in WASM | MIT |
| `jpeg-js`, `pngjs` | Read the photo | BSD-3-Clause, MIT |

- OpenCV's own steps (`FaceDetectorYN`, `FaceRecognizerSF`), written out unchanged, so no native
  library. Named `opencv-sface-2021dec` in a signature. About a third of a second a photo on one
  core; nothing written or logged.
- `npm run fetch` puts the models in `models/` from OpenCV's Hugging Face pages, else from this
  repo's release `face-models` (the same files and licences): each source tried four times, 2, 4 and
  8 seconds apart, each file checked by SHA-256 (`scripts/fetch.ts`). Neither is in the repo.
- `FACE_MODEL=stand-in`, only with a Didit on this machine (`test/fake-didit.ts`, run by the tests),
  gives every photo one fixed embedding, under the model `stand-in`.

### The gifts

With `HOST_URL`, a signature asked with a gift comes with credits at that host (what its writes are
priced in, [host-next](../host-next/README.md#money)): `FACE_CREDITS` with a face signature, once per
number; `ID_CREDITS` with each new ID signature and with each new strong signature, with no limit. A
signature made beside another carries no gift, and a check that gives no new signature carries none.
The verifier sees the gift's reference, never the folder the credits go to, and pays nothing: the
host lists its sponsor key and counts what its tickets gave.

1. The app reads the gift in `GET /`, makes a salt, and makes the gift's reference from it and the
   folder the credits are for (`giftReference`, in `host-next/client/`); it keeps the salt.
2. It sends `"gift": "<the reference>"` with `POST /face/signature` or `POST /id/signature`.
3. Once per number for a face signature, once per session for a new ID or strong one, the verifier
   keeps a hash of the reference, for the hour of the session it came with, and signs a ticket with
   its sponsor key (`ticketMessage`, `src/ticket.ts`): that host, that reference, that many credits.
4. The answer adds `"gift": {"ticket": …}`, or `{"error": …}`: `bad_gift` for anything but a
   reference, `given` for another reference than this one's, for a check that gave no new signature,
   or once that hour is over. The same reference again within the hour gets the same ticket. The gift
   never holds back the signature.
5. The app redeems the ticket at the host with the folder and the salt, and the host adds the credits
   to that folder: the main way, its Profiles folder.

## Its API

| Route | Body | Answer |
|---|---|---|
| `GET /` | | `200`, [its keys](#its-keys) |
| `POST /face/session` | `{"number": "<decimal>"}`, and may add `"returnUrl": "<url>"`, a page on an origin in `APP_ORIGINS` where Didit sends the person after | `201 {"sessionId", "url"}`, while it has a free try left |
| `POST /face/signature` | `{"sessionId": "<uuid>", "number": "<decimal>"}`, the number it was opened for, and may add `"gift"` | `200 {"signature"}`, with `"gift"` if asked |
| `POST /id/payment` | `{"number": "<decimal>"}`, and may add `"returnUrl": "<url>"`, a page on an origin in `APP_ORIGINS` where Stripe sends the person after, paid or not | `201 {"payment", "clientSecret"}`, for the payment page; with `returnUrl`, `201 {"payment", "url"}`, Stripe's page |
| `GET /id/pay` | none: `#<clientSecret>` after its address | `200`, [the payment page](#the-payment-page) |
| `POST /id/session` | `{"payment": "<as POST /id/payment answered it>", "way": "photo" or "strong", "country": "<ISO 3166-1 alpha-3>"}`, and may add `"documentType": "P", "ID", "DL" or "RP"` and `"returnUrl"`, as for a face session | `201 {"sessionId", "url"}` |
| `POST /id/signature` | `{"sessionId", "number", "payment"}`, and may add `"gift"` | `200 {"face", "id", "strong"}`: the strong signature on the strong way, the ID signature on the photo way, and each signature beside it, the others `null`; with `"gift"` if asked |
| `POST /id/cancel` | `{"payment": "<as POST /id/payment answered it>"}` | `200 {"cancelled": true}`: its hold cancelled, now or before, while it gave no signature ([The ID check's payment](#the-id-checks-payment)) |
| `POST /signature` | `{"number": "<decimal>"}` | `200 {"face", "id", "strong", "faceTriesLeft", "deletion"}`: a signature or `null`, two lists of signatures, a number, and `{"state": "requested", "runsOn"}`, `{"state": "done", "doneOn"}` or `null` |
| `POST /delete` | `{"number": "<decimal>"}` | `200 {"deletion": {"state": "requested", "runsOn": "<YYYY-MM-DD>"}}`: its face deleted on that day ([Deleting a face](#deleting-a-face)) |
| `POST /delete/undo` | `{"number": "<decimal>"}` | `200 {"deletion": {"state": "undone"}}`, while it waits |

A number is decimal text, as the standard's `verifierNumber` gives it: no sign, no leading zero,
below BN254's scalar order. A payment is what `POST /id/payment` answers: its Checkout Session's id,
`cs_test_…` or `cs_live_…`, a dot, and 80 characters of base64url, its number locked. A body with
any other field is refused. CORS is open to any origin. Every code below is in `src/codes.ts`, which
an app can import. Errors are `{"error": "<code>"}`:

- **`400`:** `not_json`, `not_an_object`, `expected_exactly_number`,
  `expected_exactly_number_and_returnUrl`, `expected_exactly_payment`,
  `expected_exactly_payment_and_way_and_country`,
  `expected_exactly_payment_and_way_and_country_and_documentType`,
  `expected_exactly_payment_and_way_and_country_and_returnUrl`,
  `expected_exactly_payment_and_way_and_country_and_documentType_and_returnUrl`,
  `expected_exactly_sessionId_and_number`, `expected_exactly_sessionId_and_number_and_payment`,
  `bad_session_id`, `bad_number`, `bad_return_url`, `bad_payment` (not a payment this verifier
  made), `bad_way`, `bad_country`, `bad_document_type`, `no_strong_way` (a country with no strong
  way).
- **`402`:** `not_paid` (no money held, held a day ago or more, no payment Stripe has, or not the
  payment that opened the session).
- **`403`, the check does not count:** the verifier's own refusals and Didit's, the first that
  applies ([Didit decides](#didit-decides)): `known_person`, `known_document`, `known_name`,
  `different_face`, `known_face`, `too_young`, `wrong_country`, `face_mismatch`, `id_unclear`,
  `face_unclear`, `government_mismatch`, `other`; and `unknown_session`, `wrong_workflow` (another
  workflow's session, or an approved one without a step its check needs), `expired`, `not_approved`.
- **`409`:** `session_used` (opened for or given to another number, or its hour is over),
  `payment_used` (it gave its signatures, opened its three sessions, or its hold was cancelled),
  `strong_tries_used` (its country's strong tries on this payment are used), `face_tries_used` (the
  number's free face check is used), `nothing_to_delete` (the number holds no signature),
  `nothing_to_undo` (no face deletion waits).
- **Others:** `404 not_found` (no route); `405 post_only`, `405 get_only`; `413 too_large` (over
  4 KB); `502 face_check_unavailable`, `502 payment_unavailable` (Stripe, or its price not yet said);
  `503 not_for_sale` (no Stripe); `500 internal`.

## How we run it

Nothing runs this copy: this section is what the foundation sets at the switch, when it takes the
running verifier's place at https://verifier.forest.foundation, with that one's name and Didit
application. The switch deletes what the running verifier kept, and every user Didit holds for it,
their face templates with them; this one starts with a new secret and a file of its own.

### Settings

| Variable | Default | What | At the switch |
|---|---|---|---|
| `VERIFIER_NAME` | `verifier.forest.foundation` | Its name, which never changes | the default |
| `DIDIT_API_KEY` | required | From the one Didit application all three checks run in. A secret | the foundation's, for "forest id" |
| `DIDIT_FACE_WORKFLOW_ID` | required | The face check's workflow, the face recipe; a session on another is refused | the face recipe's, in "forest id" |
| `DIDIT_ID_WORKFLOW_ID` | required | The photo way's workflow, the ID recipe; the same | the ID recipe's, in "forest id" |
| `DIDIT_STRONG_WORKFLOW_ID` | required | The strong way's workflow, the strong recipe; the same | the strong recipe's, in "forest id", set from `npm run strong-graph` |
| `DIDIT_BASE_URL` | `https://verification.didit.me` | For a stand-in Didit | the default |
| `FACE_MODEL` | `sface` | Or `stand-in`, with `DIDIT_BASE_URL` on loopback | `sface` |
| `APP_ORIGINS` | none: no `returnUrl`, and no app frames the payment page | Where Didit and Stripe may send a person back, and the apps that may frame the payment page, by origin, comma-separated | the Forest app, https://app.forest.foundation |
| `STRIPE_SECRET_KEY` | none: the ID check is not for sale | Stripe's secret key, `sk_…`, or a restricted one, `rk_…`. A secret | the running verifier's |
| `STRIPE_PUBLISHABLE_KEY` | required with the key | Its publishable key, `pk_…`, of the same mode, test or live, for the payment page. Public | the running verifier's |
| `STRIPE_ID_PRICE` | required with the key | The Stripe Price of an ID check, of either way, `price_…` | "Forest ID check", $5, `price_1UXRbDILoxkbMfX4cfwRfCOI` |
| `HOST_URL` | none: no gift | The host whose credits the gifts give, `https://<host>` | https://host.forest.foundation |
| `FACE_CREDITS`, `ID_CREDITS` | `10`, `100` | How many with a face signature, and a new ID or strong signature; 0 for none | the defaults, a cent of writes each |
| `DATABASE_PATH` | `./data/verifier.sqlite` | The one file; its secret's file, `verifier-secret.json`, is beside it | on the running verifier's volume, in a directory of its own, where it makes its secret at its first start |
| `PORT` | `8080` | | |

**Another app** uses the checks as the Forest app does. The ID check needs a page on an origin in
`APP_ORIGINS` to send the person back to, and so does a face check that sends them back: to add one,
ask at support@forest.foundation, or open a pull request adding it to `APP_ORIGINS`'s line, above.

It refuses to start without a required variable, so never without Didit: every signature it signs
counts with every reader that trusts its keys, and a stand-in that passed everyone would sign for
anyone. It also refuses a `verifier-secret.json` that does not hold a secret (quoting none of it), a
database the running verifier wrote, `FACE_MODEL=stand-in` with a Didit off this machine, a host or
app that is not an origin, a `ways.json` it cannot read as ways ([The ways](#the-ways)), and a
Stripe key or Price that is not one (quoting no key), or a key without its Price and a publishable key
of its own mode. It never waits for Stripe to start: it asks for the price once it runs ([Its
keys](#its-keys)).

### Didit

- **The foundation pays per check:** $0.10 a face check and $0.30 an ID check, on Didit's list; a
  face search, for a number that holds a face signature, $0.048; and, on the strong way, its
  government step, at its price in Didit's catalog of ID methods, which the public list does not
  name: the registers of Argentina $0.19, Brazil $0.38, Nigeria $0.34, Panama $1.20 and South Africa
  $2.63; the wallets MitID $0.25, BankID Sweden $0.20, BankID Norway $0.35, iDIN $0.95, FTN $0.25,
  Personalausweis $0.49, Smart-ID and Mobile-ID $0.21, and Bank iD Czechia $0.20. The cost is capped
  at Didit by a prepaid balance with no auto-refill. The ID check's price is in [Stripe](#stripe).
- **One free face check a number:** each costs the foundation at Didit, so a person whose face check
  fails takes the ID check, which they pay for.
- **One application,** "forest id", with all three workflows.
- **The face recipe:** liveness with face search and an age estimate; a duplicated face is declined,
  and so is a face estimated under 21.
- **The ID recipe:** a document, liveness and a face match; a possible duplicated user takes no
  action, as Didit's name check compares a document only with ID checks Didit still holds, ours are
  gone an hour after their signature, and it refuses without comparing faces ([Didit
  decides](#didit-decides)); a duplicated face takes no action, so twins and look-alikes pass; a
  face match under 40 is declined; a document showing under 18 is declined; no setting sends a check
  to review.
- **The strong recipe:** the ID recipe's steps and settings, with the document step's countries and
  the government step that `npm run strong-graph` prints from `ways.json` ([The ways](#the-ways)).
  A strong session's decision holds two ID steps, the document's photo and the government's.
- **Up to three takes in a check,** on any workflow.
- **Retention:** Didit's Growth plan, which keeps a check up to five years, its face images and face
  template too, as `biometric_retention.deletes_at` on the check says. The verifier deletes every
  session it opens ([The sweep](#the-sweep)).
- **Didit's sandbox** (an application that mocks every provider and never bills) holds the three
  recipes as workflows: face `8b1307a1-6076-41a9-93ba-e050dff5273b`, ID
  `447164ec-8cb0-45fe-8c25-53b45bb2b37e` and strong `a186044d-d79e-429f-9cfa-5e1410fa068a`
  (`scripts/sandbox.ts`).

**The consent screens.** `GET /` serves each, and an app shows what it gets, before its check.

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

**The ID check's consent screen.** `consent`, for either way, where apps read it before the face
check had its own:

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

### Stripe

- **The price:** $5 for every ID check, of either way, the Price in `STRIPE_ID_PRICE`, in US
  dollars, held at Stripe for the business the key belongs to and taken only for a new signature.
  Stripe takes its fee from what it takes.
- **Three tries a payment, in its first day, of either way:** a real person's ID check fails mostly
  to glare, blur or a moved face, which a second or third try fixes. Three keep Didit's share of the
  photo way, up to $0.30 a session, under a fifth of the price after Stripe's fee; more would mostly
  help someone trying fake documents on Didit. South Africa's register, $2.63 at Didit, is asked on
  one of them at most, as `ways.json` says.
- **By the Pay button.** Stripe's page says "You are charged only if the check passes.", its
  `custom_text[submit][message]`.
- **How a person pays:** as the key's payment settings at Stripe allow, among the methods that can
  hold money; the verifier names no method. On the payment page, only those that need no other page:
  ours are cards, Apple Pay, Google Pay and Link.
- **Apple Pay and Google Pay on the payment page** need both the app's domain and the verifier's
  registered with Stripe as payment method domains, under the key's business: ours,
  app.forest.foundation and verifier.forest.foundation, are, by hand.
- **The hold:** a card's usually lasts 7 days at Stripe; the verifier cancels each within two.
- **Its API version:** every request sends `Stripe-Version: 2026-10-28.endive`, the version its code
  and its stand-in follow, so a new default version at Stripe changes nothing here.
- **What Stripe sees:** what the person pays with, their email, the name, country and, for some
  countries, postal code it asks for, their device's network address, and the app's page they come
  back to, or, on the payment page, that page and the app framing it. The verifier tells it only the
  Price, its mark, `check: id`, on the session and its PaymentIntent, the text by its Pay button
  and, for the payment page, that the session is embedded and sends the person nowhere: never a
  number, a Didit session, a way, a country or anything from the ID. It reads back only the Price's
  amount and currency, and whether the payment holds the money or took it, since when, and the mark.
- **A test-mode key** takes only Stripe's test cards, which anyone can look up, so it charges
  nobody, and a payment made under it is unknown to a live key: `not_paid` there.
- **Paid and still waiting?** Write to support@forest.foundation.
- **A live key** is a restricted one with only Prices: Read, Checkout Sessions: Write and
  PaymentIntents: Write, all the verifier uses, for a business at Stripe that is the foundation's,
  with a live Price in `STRIPE_ID_PRICE`, and its live publishable key in `STRIPE_PUBLISHABLE_KEY`.

### Public, secret, kept

- **Public:** this code, these settings, `ways.json`, its name and its three verifier keys.
- **Secret:** the secret its keys are derived from, the passphrase of its locked copy,
  `DIDIT_API_KEY` and `STRIPE_SECRET_KEY`.
- **Kept, not published:** [What it keeps](#what-it-keeps), the numbers given a gift among it.
- **Logged:** its port, that it made its secret, an error's kind, what Didit did with a face it was
  asked to keep and did not, and why Stripe or Didit failed: at each 502, at a cancel Stripe did not
  answer, at a search for old holds Stripe did not answer, at an ask for the price Stripe did not
  answer, beside how many of their cancels it refused, and at a sweep beside how many deletions of a
  session or a user, questions about a session, and face deletions Didit did not answer, the error's
  kind and, when one answered, its HTTP status and codes (Stripe's error `type`, `code` and `param`;
  Didit's `code`), each only if it is lower case, digits, `_`, `.` and brackets, at most 64
  characters, and not shaped like a Stripe key or a Checkout Session's id or client secret. Never
  what either said in words, a key, a session, a payment or its client secret.

### The image and the commands

One replica, never more, since the sessions and payments are one SQLite file, and an ID check's last
steps, its hold taken among them, one at a time in its one process; a volume for `DATABASE_PATH` and
its secret, or a deploy loses who was signed for which number, the scrambled copies, and the secret.
Any platform with Node 22.18 and a persistent disk will do; at the switch, the running verifier's
Railway service. `deploy/Dockerfile`, built from the repo root: Node 22.22.2 and git, `standard.sh`
with `STANDARD_NEXT`, `npm ci`, `npm run fetch -- models`, then `npm start`.

```
./standard.sh                     # from the repo root: the standard at STANDARD and at STANDARD_NEXT
(cd host-next && npm ci)          # host-next, whose client and money the gifts' tests use
cd verifier-next && npm ci        # the standard's packages, linked by name from ../standard-next/
npm run fetch                     # the face models and the three test portraits, checked by SHA-256
npm run check && npm test
npm run strong-graph              # the strong recipe's Didit graph, from ways.json
npm start                         # with the settings above
```

**The secret's locked copy,** made once, by hand, by the foundation, on a computer with
[age](https://age-encryption.org) and Railway's command line: the secret goes from the volume
through a pipe into `age`, which locks it with a passphrase it asks for without showing it, one the
foundation's password manager made and keeps; the locked file is kept beside it there. The secret
never shows on a screen, in a log or in a chat. `DATABASE_PATH` is the service's own setting, read
on its machine:

```
railway ssh -- sh -c 'cat "$(dirname "$DATABASE_PATH")/verifier-secret.json"' | age -p -a > verifier-secret.age
```

On a new volume, to bring it back: the verifier has made a new secret there at its first start, so
the copy is written over it, and the service restarted; a signature signed between the two is lost.

```
age -d verifier-secret.age | railway ssh -- sh -c 'umask 077 && cat > "$(dirname "$DATABASE_PATH")/verifier-secret.json"'
```

It uses `@foundationforest/keys`, `/verifiers` and `/hosts` through `file:` links into
`standard-next/`; moving `STANDARD_NEXT` can change their dependencies, so `npm install` here writes
the lockfile again. By hand, its secret and file go in `data/`, which `.gitignore` covers. Against
Didit's sandbox, after `npm run fetch -- models`:

```
DIDIT_SANDBOX_API_KEY=<the sandbox application's key> npm run sandbox              # every session approved
DIDIT_SANDBOX_API_KEY=<the sandbox application's key> npm run sandbox -- decline_x  # or another of Didit's scenarios
```

It runs the three recipes on the sandbox application's three workflows, with its key for all,
refuses a key that is `DIDIT_API_KEY`, and keeps its own secret and file in `data/sandbox/`. With
`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_ID_PRICE` and `APP_ORIGINS` set, the ID check
is paid in Stripe's test mode, with a test card; it refuses a live key.

`test/` covers, against a stand-in Didit that models all three recipes and a stand-in Stripe, a real
SQLite file and real HTTP: every check and way, the presets sent to Didit, each refusal of the
verifier's and Didit's as its code and their order, the same face, the copies of names and numbers
and the marks of national numbers, the hold, its tries, its cancels and its clock, a hold taken only
for a new signature, the gifts, when none is given and their hour, the payment page, the sweep,
deleting a face, signatures asked back, the keys against pinned values, the facts lists and their
vectors, verification proofs and a facts proof made from the signatures and checked against the
published keys, `ways.json` and the strong recipe's graph printed from it, the face models on three
portraits, and this README's consent screens and lines, codes and Stripe's page text, as the code
has them.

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

- **A changed name can give a second ID signature on a new document:** a person whose name changed
  matches no name copy, so their face is never checked, and a document with new numbers matches no
  number copy.
- **Someone who has Didit erase their data,** not by `POST /delete`, can get an ID signature again on
  another seed with another document: the verifier still counts their face as there, and a face
  Didit no longer holds matches nobody.
- **A deleted face lets a person get a new face signature:** on another seed, the face check finds no
  face of theirs; on the same seed, there is no face to compare it with.
- **A lost seed means no new ID signature for five years after Didit first kept the face,** whether
  or not its person deleted it: a new seed's ID check matches the old one's copies, and is refused
  for the same document always, and for another if Didit names the face, or always once it is
  deleted. After that the copies are gone, and it counts as new.
- **A second ID with a differently written name and other numbers can get through:** a licence
  without a machine-readable zone beside a passport, a letter the zone spells its own way (`Ø` for
  `OE`), or another name first, gives another first name or first last name, so the name copy does
  not match and no face is compared.
- **A document number Didit reads otherwise** (a space, a letter for a digit) is another copy.
- **A document on which Didit reads no document number is refused,** `id_unclear`.
- **Didit lists only its closest face matches,** five at most, in a check and in a face search: a
  face like more than five others' can miss the one that counts, there or here.
- **The same face is Didit's similarity, at 90 or more:** a number's own face that changed a great
  deal, or a selfie in bad light on every try, is refused, `different_face`, and nobody reviews it.
- **A person who shares a first name, first last name and birth date with someone who deleted their
  face is refused** the ID check, `known_name`, unless both their IDs are of one country and one
  type and show national numbers, until that person's five years end, and nobody reviews it; the
  face check is still open to them, and gives them a face signature.
- **A twin or a look-alike is refused the face check,** `known_face`, and nobody reviews it; the ID
  check takes no action on a face seen before, so it is open to them, and gives them a face
  signature too; a twin who shares the name and a birth date is refused it, `known_person`, if Didit
  names their twin's face, as it can when the faces are alike.
- **A face is Didit's to compare,** by settings the verifier cannot see: a check Didit approves is
  signed for the number the person brings, unless a rule above refuses it.
- **A person can hold a face signature on one seed, and an ID signature and a face signature on
  another:** a face check reads no document, and the ID check takes no action on a face seen before,
  so it does not see the face check, and it gives a face signature to a number that holds none. Time
  solves it: an index trusts a profile more the more verifiers stand behind its seed.
- **Two people can hold signatures on one seed once its face is deleted or its five years are
  over:** Didit leaves a user's own checks out, and [the same face](#the-same-face) then has nothing
  to compare.
- **Two face checks finished at the same moment do not see each other:** Didit compares a face only
  with checks it already approved.
- **The strong way is only as strong as Didit's government step,** which the verifier sees only as
  Didit reports it, and its name rule is simple: every word of the shorter name in the longer.
- **Didit's sandbox mocks every government step,** so a strong session there shows nothing of a real
  register or wallet.
- **A lost volume loses the scrambled copies,** the signatures kept to hand back and which faces
  Didit holds: the secret comes back from its locked copy, and with it the keys and each number's
  hash, but a person whose copies were lost can get an ID signature on another seed.
- **A lost volume and a lost locked copy** mean a new secret and keys, with no signed handover, and
  a new hash for every number, so Didit refuses each person it knows as another user's, until the
  checks move to an application that has none. The name, and so the numbers, stay.
- **Didit keeps a face template up to five years:** then a returning face is new to Didit, and the
  scrambled copies are deleted with it, so its person's next ID check on another seed counts as new.
- **Didit's age estimate can be off by years:** a person 18 to 20 whose face looks under 21 uses
  their free face check, and takes the paid ID check.
- **Till a person's face is deleted or its five years end, Didit's list of users shows** the full
  name, birth date and country each of their ID checks read, deleted ones too.
- **A refusal the app never asks about ends no payment:** its hold waits for the hourly search, two
  days after it was held.
- **After the hour, a lost answer loses the list beside the signature for good:** the signature comes
  back from `POST /signature` without it, and a new document gives a new signature, with its own.
- **The payment page offers only payment methods that need no other page:** a bank's own page is on
  Stripe's page only.
- **A signature describes the document as it was on the day of the check:** a renewed document, with
  a new number, takes a new, paid ID check, and the old signature stays good.
- **Each seed is its own number,** so a new one, as a new passkey in an app gives, starts the free
  face check over.
- **A face session no app asks a signature of is no try,** however Didit finished it.
- **For a day at most, `to_delete`, `opened` and `refused` name the sessions:** whoever reads the
  file can ask Didit about those it still has.
- **A deletion Didit does not answer** leaves the session there, images and all, till a later sweep.
- **It trusts Didit's decisions,** and relies on the workflow settings above, which it cannot see.
- **The answer that signs an ID or strong signature says who the person is:** keep it as a key is
  kept.
- **A lost gift is lost:** another reference gets `given`, and so does the same one once its
  session's hour is over.
- **For a gift's hour, whoever runs both our host and this verifier could tie a gifted folder to a
  check,** by the hash of its reference; after it, the verifier holds nothing that can, and of a
  check's time it keeps only the day its number's face was first kept.
- **SFace's training data** (CASIA-WebFace, VGGFace2, MS-Celeb-1M) has research-only terms; no widely
  used face model's data is cleaner.
- **The face test is three NASA portraits,** two of one person: it shows the model tells them apart,
  not how often it errs.
- **Railway's own request logs** hold each request's client address and path.
- **What Stripe keeps and Railway's logs** both hold a person's network address and a time, so
  together they can tie a payment to the request that used it.

## FAQ

**Can you tell which profile is mine?**
No. We hold your number, made from your seed and our name; your profiles' keys are made from your
seed and their labels. Only your seed connects the two, and it never leaves your device. A
verification proof shows that we signed for the seed behind it, never which number.

**Can someone read my name or my ID's number from the scrambled copies?**
No. Each is one value, of your first name, first last name and birth date together, or of one of your
ID's numbers with its country, made by a scramble slow on purpose, under a key derived from the
verifier's secret. Without the secret nobody can test a guess against it. With it, the secret's
holder can only test a name and birth date, or a number, they already guess, a fifth of a second
each. That holder can already go from a number to a person with what Didit keeps.

**Why are the salts derived, not drawn at random, as the standard says a verifier draws them?**
The standard's `signPerson` takes the list as the verifier makes it, so a derived salt signs and
checks the same. Derived, a session signed again within its hour gives the same signatures, lists
and all, after an app lost the first answer. To anyone without the verifier's secret the salts are as
good as random; whoever holds it already holds every facts number the verifier signed.

**Why compare a later check's selfie with the number's own face?**
So a number someone else learned, or a seed shared between two people, gets no signature for a
second face. The face search answers it with no session and nothing kept, and only for a number
that holds a face signature, which every number that passed a check does.

**Why does a deleted face skip that comparison?**
There is nothing to compare with: Didit erased the face, and the verifier keeps none. Refusing
instead would lock the person out of their own number for having deleted their face; the face check
on any other number still finds nothing of theirs, so refusing here stops nobody else.

**Why must the two IDs be of one country and one type for a national number to tell two people
apart?** A national number is one country's, so two countries' tell nothing apart. And an ID card
and a passport of one country do not always put the same number where Didit reads the personal
number: across types, a person who deleted their face could come back with their other document and
pass as a stranger, which is what the copies are there to stop. A namesake whose ID is another type
stays refused.

**Why 90?**
Didit's face search calls 90 and above a strong match, 70 to 89 a possible one, and below 70 likely
two people. The comparison is there to catch a second person checking on someone's number, so only a
strong match passes. A selfie of the number's own face found below 90, in bad light, is refused as
`different_face`, which uses one try and ends no payment but on its last, so the person tries again.

**Why must a one-word name match a one-word name?**
A register may hold more of a person's names than their document, so every word of the shorter name
in the longer passes. A given name alone, against a full name, would pass almost anyone named Ada.

**Why does a document signed again give no new signature, and take nothing?**
It is the same document under the same key: an index counts a key once, and the person paid for a
new signature. Under the other key, the strong way after the photo way, it is new, and the
government step is what the person pays for.

**Why its own file, and why refuse the running verifier's?**
The running verifier's file holds its own numbers, which the new standard no longer gives, and
signatures from keys this verifier never uses: moved, they would match and hand back nothing anyone
can use. A file of its own, made new at the switch, holds only what this verifier signs.

**Why is the number locked inside the payment, not kept beside it?**
So a payment opens ID sessions for its own number alone, and an app back from Stripe opens the check
with the payment alone. Kept in the file, it would sit beside a payment, which the file never holds;
told to Stripe, whoever held the verifier's secret could tie a payer to a number. Locked, it stays
with the app, as the number already does.

**Could someone rebuild this verifier from public data?**
Its name, keys, `ways.json` and code are public. Which session and person went with which number is
not, so a new verifier starts its own, and its people come through their own checks.
