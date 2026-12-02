# e2e

The end-to-end test runs two people through the verifier, the host, the index and the MCP server:
each with their app, on a device of their own holding their seed, and an AI that acts for them
through the MCP server. It is not a service. CI runs it on every pull request, and anyone can; the
main way is `npm run e2e`, with no chain and no secret.

## How it works

- **Each device** is the reference app, [`mcp/test/app.ts`](../mcp/test/app.ts), unchanged: it holds
  the seed and the stamp, keeps the Profiles folder (the empty label's folder, locked to a key only
  the seed gives, which keeps the person's stamps and nothing for a profile), finds the person's
  profiles from the seed by the markets' labels list, makes each profile with a verification,
  signs with its main key, writes straight to the host, funds each folder from its wallet, and makes
  the AI's connection, and shows a proof made later on a profile. What it has no method for,
  `e2e.ts` does with the standard's pieces: asking the stamp with its gift, collecting the gift's
  credits, making the reports proofs and the trust proofs, tapping the other side for a handshake,
  writing a review and a report again with it, and writing the connections between People
  profiles.
- **Each AI** is the MCP SDK's own client, through the MCP server's test helpers (`aiApp`, `logIn`,
  in [`mcp/test/setup.ts`](../mcp/test/setup.ts)). It logs in as an AI app does and calls the tools
  as a chat does. It holds no key and is told no address of its own person's.
- **The connect page** is a stand-in for the Forest app's, in `e2e.ts`: the person ticks the profile
  their AI acts in, and their app makes the connection.

### What one run does

A seller who offers and a buyer who asks, each from a seed of their own, in a market the directory
at `MARKETS` holds, read through the markets package. The run names no market: it picks the first
in the directory with a role whose listings are offers, one whose listings are requests, and a
description, so a market changing, or a new one, never stops it. Every step checks what it did,
and the run passes only if every step does.

1. **Keys:** each seed's market profile, in the role that offers or the one that requests, with its
   address, its People profile, label `people`, in no market, and its stamp number at the
   end-to-end test's verifier's name.
2. **Stamps:** each takes the face check, asking with the gift: one buy of the verifier's 10 credits
   with the host's credits client (`host/client/`). Each stamp is checked (signature, face key, stamp
   number, verifier name), the gift's ticket too, then asked back by its stamp number (`POST /stamp`)
   and found the same.
3. **Credits:** each app collects its buy at the host with the ticket, finishes its 10 credits, and
   spends them into its wallet, the Profiles folder's balance.
4. **Profiles:** each funds the market profile's folder from the wallet with 3 credits and the
   People profile's with 2, each a buy paid from its balance, and adds both. Read back, each
   profile entry holds its label, a public encryption key and a verification that checks, and no
   market, role or pay addresses. Making them writes nothing to the Profiles folder: the host
   holds the same entries there before and after, its profile entry and the stamp, and none under
   `label/`.
5. **Logins:** each AI's first act gets the challenge; the person ticks their market profile, and
   the app makes the connection folder (funded from the wallet with one credit), an access key with
   all four switches, its note and its access entry, and hands over the pointer. Read back: one
   access key listed; its note at `key/<id>`, locked to the main key alone, naming the key and this
   MCP server and holding the connection folder's key; and the connection found from the seed, its
   entry locked to its own key and the MCP server's.
6. **The MCP server:** the seller's AI reads `list_markets` and posts a listing, `listing/offer`
   with `post_listing`, a description, and a price of 2 USD when the market has one, signed by its
   access key and paid at its price, and answered with the link to it in the app; the buyer's AI finds it with `search` and messages the seller with `send_message`,
   the buyer's balance down by the message's price and its copy's, at `sent/<id>` in the buyer's
   folder, each by its bytes, and the seller's as it was; the seller's AI reads its conversations
   with `read_messages` (the buyer's message once the index shows its face check, its market, role
   and that check as the index shows them, its words under `strangersWrote`, and the link to the
   conversation in the app) and replies the same way;
   the buyer's AI reads the reply.
7. **The review:** the buyer's AI writes a review with `write_review`, scoring the seller 10 and
   naming the listing.
8. **The index** counts both market profiles under the face key, badge 75, and the listing listed,
   and signs its reports list and trust list with no leaf. Neither market profile shows a trust
   proof yet, so each is Outdated. The review carries no handshake, so it does not count, saying
   why. Each statement is signed and checked. No message appears in its JSON.
9. **Trust:** each device builds the reports list from what the index serves, checks its root and
   signature, and proves, from the seed, the reports on its profiles under every market label onto
   its People profile (the standard's reports proof, six slices of four labels): total 0. Once the
   trust list holds both People profiles, each device copies its trust, voice and New onto its
   market profile with a trust proof, naming neither profile. Each market profile then shows trust
   50 and New, voice 40.
   **The handshake:** each device taps the other's market profile, a message signed by its main key
   whose body is only `{ "handshake": true }`, left in the other's inbox and paid from its own
   folder, and reads the other's tap from its own inbox. The buyer's device writes the review again,
   at its path, with both taps, by its main key, and it counts: the seller rated 10 by one.
10. **Connected:** from the seed alone, the seller's app adds its People profile to its AI's
    connection; with no new login, `list_my_profiles` shows both, and the AI vouches for the buyer's
    People profile with `write_review` as `people`, signed by its access key. The vouch is written,
    and counts for nothing, saying why. Each device then writes a connection about the other's
    People profile, by its main key, and both trusts go from 50 to 60, the index's own numbers
    worked out again here.
11. **A report:** the seller's AI reports the buyer's market profile, with no handshake, which counts
    for nothing, saying why. The seller's device writes it again with the same two taps. The reports
    list holds it at the seller's market profile's voice, 40 hundredths, and the buyer's trust stays
    at 60 until the buyer's device shows a new reports proof, total 40; then it falls to 35, and the
    seller's Judgment, since the two are connected, from 100 to 60.
12. **Ended:** the app deletes its AI's connection entry and ends each key, which its profile entry
    lists with `until`, with its note and its access entry deleted; the MCP server answers the AI
    401; what the keys wrote is still on the host and the listing still counts at the index, and a
    new write by them is refused (`unlisted`).
13. **A new device,** for each person: from the seed alone, with the markets' labels list, it finds
    both profiles, People included, each by asking the host for the folder its label
    gives; the stamp, from the Profiles folder; and the buyer's AI's connection, the seller's having
    ended. Finding writes nothing: the host's feed takes nothing new.
14. **Addresses:** no answer either AI got holds one of its own person's addresses (profiles, the
    People profile's among them, Profiles folder, connection folder); each reads
    the other's, as it must.
15. **Balances:** what each folder's credits came to, the wallets' and People profiles' included,
    each read with that folder's key, as the host answers a balance to nobody else.

Then, passed or failed, the services stop, and the run exits 0 or 1.

### The end-to-end test's own copies, and the deployed check

As committed, `services.json` names every service `null`, so the end-to-end test starts its own copy
of each on loopback from this repo's directories (`services.ts`), each from its own start function
and code, unchanged, with only the settings it needs:

| Service | The end-to-end test's own copy |
|---|---|
| verifier | `verifier/`'s code, with the stand-in Didit its tests run and the stand-in face model; its own name, `verifier.e2e-loop.invalid`, and secret; its gifts, 10 credits with a face stamp, at the end-to-end test's host |
| host | `host/`'s code as `npm start` runs it, its `SPONSORS` the end-to-end test's verifier's sponsor key; its port is picked first, so the gift can name it |
| index | `index/`'s code with lists of its own: the host and the end-to-end test's verifier's keys at 0.75 and 0.95; its numbers from `index/config/` |
| MCP server | `mcp/`'s code, reading the end-to-end test's index and the markets, the end-to-end test's connect page as `APP_URL`, and a plain fetch for hosts, since `publicFetch` refuses loopback |

The index takes its lists only from its start function, and the MCP server reaches a loopback host
only through a setting its start function takes, so the end-to-end test starts all four in its own
process.

A `services.json` that names any service by its origin is the deployed check instead: each one named
is checked to answer, nothing more. The end-to-end test never runs against a deployed service: a
deployed verifier checks real faces, which a script has none of; a deployed host takes only its own
sponsors' tickets; and a deployed index trusts only that verifier. Against all four (each
`https://<name>.forest.foundation`), the check reads the verifier's name and keys, the host's credit
directory, the index's answer, and, through the MCP SDK's client with no login, the MCP server's
tools and markets.

## Its API

| Command or file | What |
|---|---|
| `npm run e2e` | The end-to-end test, on loopback |
| `npm run e2e -- <file>` | The run `<file>` names, in `services.json`'s form |
| `services.json` | `verifier`, `host`, `index`, `mcp`: each an origin, or `null` for the end-to-end test's own copy |

## How we run it

```sh
./standard.sh                                             # from the repo root: the standard and the markets, at their pins
(cd verifier && npm ci) && (cd host && npm ci) && (cd index && npm ci) && (cd mcp && npm ci)
cd e2e && npm ci
npm run check                                             # what CI's e2e job runs
npm run e2e                                               # the end-to-end test: what CI's loop job runs
npm run e2e -- deployed.json                              # the deployed check, of what deployed.json names
```

No setting: no phrase, no RPC, no key. `e2e.ts` is the run, the AIs, the connect page and the
deployed check; `services.ts` starts, stops and checks the services. CI runs the end-to-end test as
its own job, `loop`, whose log says what each step did, with the addresses, keys, index numbers and
balances it found; its services stop with the run, so their pages are gone.

## Promises

- **No key, phrase or keyed URL (a web address with a key inside) in this directory,** and none in a
  run: the end-to-end test takes no setting. What it prints holds only public things (addresses,
  counts, labels, the index's numbers, a buy's reference, a refusal's text, and its own page
  addresses on loopback) and the run's own folders' balances; never a seed, a key's secret, a
  credit or a login.
- **It does what a person's device and their AI would,** with stand-ins only for Didit, the face
  model and the Forest app's connect page, and with the standard's own pieces, the reference app,
  the MCP SDK's client and the credits client. Nothing in it reaches around a service.
- **A run passes only if every step passed.** A failed run prints the error and exits 1.

## Limits

- **The checks are stand-ins:** a run says nothing of Didit or the face model, nor of the ID check.
- **The connect page is a stand-in,** ticking every switch: a run says nothing of the Forest app's.
- **The deployed check is not the end-to-end test:** it says each deployed service answers, nothing
  more.
- **No payment, and one review:** no money moves, and only the buyer rates.
- **One host:** both people are on it, so each finds the other's folder there.
- **Each wait on the index is up to 2 minutes;** the end-to-end test's index reads every 5 seconds.

## FAQ

**Why does nothing the AIs write about the other person count, until a device writes it again?**
The index counts a review or a report only with a handshake, two taps each signed by a main key,
which no AI holds; it counts connections, not vouches, and the MCP server writes no connection. So
each device taps and connects with the standard's pieces, as a person's app would, and the run
checks that the index says why the AIs' own do not count.
