# services

One running copy of each service Forest needs, so it works from the first day: one for each layer that needs a server. Anyone can run another, and each app picks which ones it uses. None of them holds your seed or any key of yours, so none can take your profiles.

Forest's own words are defined once, in [Words](https://github.com/foundationforest/standards/blob/main/WORDS.md). The map of all of Forest is on [the front page](https://github.com/foundationforest). For now Forest is a test network, and [a few things run differently](https://github.com/foundationforest/.github/blob/main/profile/README.md#on-the-test-network) until the real launch.

Found a hole, or something unclear? [Open an issue](https://github.com/foundationforest/services/issues/new/choose), or write to support@forest.foundation.

| Layer | Service | What it does for you | The rules it follows | Where | What it charges |
|---|---|---|---|---|---|
| Verification | [verifier](verifier/README.md) | Checks that you are one real person, and signs so your profiles can prove it without saying who you are. What it keeps to count each person once is listed in its README. | [standards/verifiers](https://github.com/foundationforest/standards/tree/main/verifiers) | verifier.forest.foundation | Face check free. A government ID check, which counts for more, is paid |
| Storage | [host](host/README.md) | Keeps your profiles' folders and files and serves them to anyone. It also carries your conversations, locked (encrypted): it cannot read them. | [standards/hosts](https://github.com/foundationforest/standards/tree/main/hosts) | host.forest.foundation | A tiny amount per write, paid in credits that do not show who paid |
| Ranking | [index](index/README.md) | Reads the hosts, checks everything itself, decides which profiles, listings and reviews count, and lets you search them. | [standards/indexes](https://github.com/foundationforest/standards/tree/main/indexes) | index.forest.foundation | Nothing |
| Notifications | [notify](notify/README.md) | Sends you at most one email a morning when a profile of yours has news, so a host never needs your email. Our app turns it on only when you ask. | None: an app chooses it | notify.forest.foundation | Nothing |

**The other layers are not services:**

- **Profiles** are made on your device, by the [app](https://github.com/foundationforest/app), from the rules in [standards/keys](https://github.com/foundationforest/standards/tree/main/keys).
- **Markets** are files, in [shapes](https://github.com/foundationforest/shapes).
- **Payments** are not live yet. They will be code on a public chain that both sides use, with no service in the middle: [standards/payments](https://github.com/foundationforest/standards/tree/main/payments).
- **The app and its connector** live in the [app](https://github.com/foundationforest/app) repo. The line between the two repos: a service here serves everyone and holds nobody's keys. The app and the connector act for one person, with that person's keys. We run both, at app.forest.foundation and mcp.forest.foundation.

## No service takes another's word

Each one checks for itself, so none has to be trusted by the others.

| Service | What it leans on | What it checks for itself |
|---|---|---|
| [host](host/README.md) | For payments only: Stripe, and the verifiers whose gifts it takes | The signature on every entry, and the payment for every paid write |
| [verifier](verifier/README.md) | Its check provider, Didit | That a check passed, and that each person is checked once |
| [index](index/README.md) | GeoNames for place names, and the hosts and verifiers named in two files in its folder, [lists/hosts.json](index/lists/hosts.json) and [lists/verifiers.json](index/lists/verifiers.json) | Every signature and every proof, whatever a host says |

Two links exist only between our own services. Neither is part of any standard:

- Our verifier hands out a gift of credits with a check, and our host accepts it. Another host picks its own sponsors.
- Our host, as we run it, pings [notify](notify/README.md), so it can send your morning email.

## What is the standard's, and what is ours

The standard says what every host, verifier or index must do, so that you can leave one for another. Everything else is each service's own choice. Our choices are in each service's README under **How we run it**, covering prices, limits, and what the service keeps about you and for how long. We want our services to work well and be honest about their limits, not to be the only ones. How you leave each is on the front page, under Leaving.

Every service's README opens with **In short**, then the same sections: What it is, How it works, Its API, How we run it, Promises, Limits, FAQ. If you read two, read How we run it and Promises.

## The pins

A pin is the one commit of another repo that the services here use: `STANDARD` holds [the standard's](https://github.com/foundationforest/standards), which every service uses, and `SHAPES` [the shapes'](https://github.com/foundationforest/shapes), which the index uses. A change upstream reaches the services only when its pin moves, in a pull request of its own.

## Run a copy

Each service's directory has its own `deploy/Dockerfile`, built from the repo root, and a README that lists its settings. On your own machine, with Node 24, `./standard.sh` fetches the standard and the shapes at their pins, then `npm ci && npm start` in any service's directory; the verifier first fetches its face models (`npm run fetch -- models`), and the index builds its place names (`npm run places`).

## FAQ

**Why one repo for these services?** They share one CI and one pin of the standard. Each directory still stands alone, with its own package, image and README.
