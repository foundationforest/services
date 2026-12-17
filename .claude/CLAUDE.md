This repo is `services`: the foundation's copy of each service Forest's standard needs
(github.com/foundationforest/standards, used here at the commit in `STANDARD`). Read `README.md` and
the README of the directory you work in before any task.

## Words

Use these words: seed (the secret on your device), the seed's number, derive, main key, signing key,
encryption key, public encryption key, access key, note, profile, profile entry, entry, listing,
review, vouch, report, feedback, address, label, scope, verifier, verified, stamp, stamp number,
verifier's signature, number at a verifier, verification proof, verifier key, facts list,
facts, verification, People, market profile, confidence, trust, Judgment, voice, New, Outdated,
reports list, trust list, signing, reports proof, trust proof, check, folder, file, host, host API,
service key, MCP server, end-to-end test, connection, private, envelope, encrypted (an envelope),
locked, message, inbox, pay address, pay key, escrow, schedule, window, stop, payer, recipient,
sponsor, receipt, deal, credit, credits, piece, ticket, evidence, index, app, market, role, ramp.
Plain words, no em-dashes.

- entry: anything in a folder, the standard's word.
- listing, review, vouch, report: the markets' kinds. A listing is an offer or a request, at
  `listing/<id>`; the profile's role says which, by its `listings` value. "listing" means only that:
  a host's list of entries is a list.
- feedback: what people say about a profile, its reviews, vouches and reports. A word, never a kind.
- A person has People, their one profile in no market, label `people`, where they vouch for and
  report people, and a market profile for each market and role they deal in. A vouch comes only from
  People; a review only from a market profile; a report from either.
- Four numbers about a person: confidence (from a person's checks; their icons stay badges),
  trust, Judgment (always so written) and voice. A person is New while their vouches are few, and a
  profile is Outdated only while it holds a proof that passed its check and ran past its last
  day, with no fresh proof that counts. Never uniqueness, pickiness or reputation.
- An index publishes two lists, the reports list and the trust list; a signing is one root it signed
  with a time. A person's device proves its reports proof and its trust proof from them. Never the
  tree, a leaf's score, or a reputation proof.
- post: only the everyday verb, to post a listing, a review, a vouch or a report.
- A verifier is anyone who signs stamps; a person it signed a stamp to is verified, never "verified
  once". A stamp is what
  a verifier signs to a person's seed: their stamp number and its facts. A verification is what a
  profile shows: the proof that its seed holds a stamp from that verifier.
- The verifier has two keys: its face key, which signs the face check's stamps, and its ID key,
  which signs the ID check's.
- The verifier (`verifier/`) uses the standard's words: a verifier signs a verifier's signature (never a stamp) for a person's number at a verifier
  ("their number"), with its verifier key, the facts made from a facts list; a profile shows a
  verification proof. It has three verifier keys: the face key, the ID key and the strong key, which
  signs an ID check on the strong way.
- An access key is a key a profile hands out, to an AI app, a service or another person: its profile
  entry lists each one with what it can do (`read`, `read-inbox`, `write`, `message`). Hosts and
  readers check `write` and `message`; `read` and `read-inbox` work by envelopes, locked to the keys
  listed with them. The seed and the main keys stay on the person's devices. A note is
  an access key's private note, as the standard names it: the entry at `key/<id>`, locked to the
  main key alone, saying who holds the key, since when, and whatever the app keeps; never anything
  else.
- A profile entry is the entry at `profile`, never a card: it holds its label, the folder's hosts,
  its public encryption key and its access keys. A pay address is one of a profile's `pay` addresses,
  `{ solana, evm }`, each from its pay key.
- Check, never verify: a reader checks a proof or a signature. Main key, never profile key;
  address, never wallet, for a key ("a wallet app" is fine). An app keeps its credits in its
  Profiles folder's balance at a host.
- Never: record, signer, permission, inbox key, blob, pull, tag, stamp proof, issuer, attributes,
  sealed, write key, read key, account (but in "no account"), card, registry, row, tier, standing,
  policy, seed scalar, keyed path, a signature's prefix, plug (it is the host API), mix (derive),
  signing half, opening half and open key (signing key, encryption key, public encryption key), the
  mcp (the MCP server), the loop (the end-to-end test), and connector for our service (an AI app's
  own word for what it adds stays: its button, "Add custom connector", or "a connector added
  before"). A string baked into a recipe, a circuit or a key's text keeps its bytes even when its
  words grow old (the standard's three texts, `forest/profile/`, `forest/verifier/` and
  `forest/pay/`, the circuits' signal names and files, the verifier's `face`, `id`, `fingerprint`
  and `sponsor` texts): rename the code around it, never the string, and say why in a comment beside
  it. Other projects' own words stay too (Privacy Pass's `issuer_name`, snarkjs's verifier).
- encrypted is for an envelope: what is locked to a key's public encryption key. Locked, never
  sealed.
- A sponsor pays for someone else's credits with a ticket, or fronts an escrow's rent.
- Whoever makes a token is "the dollar's maker", never its issuer.
- A folder is a profile's entries on a host, signed by its main key or an access key its profile
  entry lists. A folder of code is a directory.
- The host (`host/`) uses the standard's words too:
  a folder is at its folder id, and its profile entry lists its access keys with their rights
  (`read`, `write`, `read-conversations`, `write-conversations`) and its knock key; a conversation is
  at its address, its items a start and messages; a knock is left for a folder under its knock id,
  and a flag raised on it. It has no inbox.
- The index (`index/`) uses the standards' words and the shapes' (folder id, profile id, access key,
  verification proof, entry; market, handshake, connection), not the older ones listed here.
- The seed is only a person's: the secret on their device. A service's own is its secret.
- The foundation runs every service here, never Soil; the app is the Forest app. In prose it is the
  Forest Foundation; its registered name, the Open Forest Foundation, is only in legal text: the
  verifier's consent screen and its data-law line.
- Each README that names the MCP server introduces it once, as the MCP server.
- No timing refs: no other repo's open issue or pull request, no date on a price, nothing true only
  for a while.
- Every use case is "anyone can; the main way is X", never "X is one option" and never "X is the
  rule".
- devnet, devnet USDC and mainnet are named only where something is configured for them: in a
  README's How we run it, and as a setting of the service configured for them. Every intro says what
  its service does, chain-free. A name is a name: a file's path, here or in the standard.
- Never "replace every app".

## How to work in this repo

- Work in plan mode. One task per session.
- A rule is only for what a person cannot see or cannot leave. A service that misbehaves where
  people can see it loses them: they switch, and the standard keeps switching possible. So our
  services are good by default, say plainly what they keep, what they choose and what they cannot do
  yet, and make leaving easy. They do not have to prove they could never turn bad, and a choice of
  ours is never written as a rule for others.
- A task is not only a list to carry out: question its requirements, and look for gaps, mistakes
  and simpler ways to the same result. When a finding changes a decision the task states, stop
  before building on it and report what you found; one that stays inside a decision, make, and list
  in your report.
- One branch per piece. When a change spans pieces, each piece's branch goes into one integration
  branch, which goes into `main` once every piece is in. Open a pull request; never push to `main`.
- A pull request's title says what changed, in plain words, readable on its own: no session codes
  or item numbers. Each pull request lands as one commit under its title.
- The promises in each README change only when Carlos says so in a chat.
- One README per level: the repo's, and one in each directory; each starts with what it is and how
  it works.
- Each level explains at its own altitude, and a fact lives once, at the lowest level that explains
  it. Who decides what is only in the repo README, which ends Who decides what, FAQ.
- A question lives at the lowest level whose README explains the thing it is about.
- What the test network does differently from the real launch is said once, in the front page's
  list, On the test network (`foundationforest/.github`, `profile/README.md`), with what replaces it;
  the list comes off at the real launch. Limits holds only what stays true at the real launch, and an
  In short a row touches ends with one line pointing to the list. A README may still describe
  test-only code and settings: they leave with their code.
- A FAQ is only for what a newcomer would ask that the explanation cannot carry; when a question
  shows the explanation is missing something, the explanation changes.
- Each piece's README (each service's), technical and precise, every term defined once
  in plain words, in this order:
  - what it is: one paragraph, in the repo README's words for it: who runs it, that anyone can run
    another, and what it keeps;
  - How it works: the substance, in tables and short lists wherever they carry the same as prose;
  - Its API: one table;
  - How we run it: our own choices, prices, settings, the image and the commands, in one place, and
    one line on what `test/` covers, never test by test;
  - Promises: at most five, the ones a stranger can check;
  - Limits: only what is real today, one line each;
  - FAQ.

  The README is the directory's only doc.
- Use existing pieces unchanged, and write only what does not exist. A change one of the standard's
  pieces needs is made in the standard first; then `STANDARD` moves, in a pull request of its own
  that fixes every service the move touches.
- Keep the docs true in the same pull request: a change that makes a README wrong fixes it. A README
  says only what the code does today; never state anything as shipped.
- When the plan is silent, choose the option that adds no rule and no text a person reads. Write
  its reason down: as a question in the FAQ of the directory it belongs to (the top README's for the
  whole repo) if it shapes these services, otherwise in a comment beside the code. Ask only when the
  choice spends money.
- No private key, no phrase and no keyed URL ever goes in the repo.
- Run what `.github/workflows/checks.yml` runs before you push (Node 24). A test that skips fails
  CI: the summary must say `# skipped 0`.
