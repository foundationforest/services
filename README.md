# services

One running copy of each service Forest needs, so it works from the first day. Anyone can run another, and each app picks which ones it uses. None of them holds your seed or any key of yours, so none can take your profiles.

The map of all of Forest is on [the front page](https://github.com/foundationforest). For now Forest is a test network.

Found a hole, or something unclear? [Open an issue](https://github.com/foundationforest/services/issues/new/choose), or write to support@forest.foundation.

| Service | What it does for you | The rules it follows | Where | What it charges |
|---|---|---|---|---|
| [host](host/README.md) | Keeps your profiles' folders and files and serves them to anyone. It also carries your conversations, locked (encrypted): it cannot read them. | [standards/hosts](https://github.com/foundationforest/standards/tree/main/hosts) | host.forest.foundation | A tiny amount per write, paid in credits that do not show who paid |
| [verifier](verifier/README.md) | Checks that you are one real person, and signs so your profiles can prove it without saying who you are. What it keeps to count each person once is listed in its README. | [standards/verifiers](https://github.com/foundationforest/standards/tree/main/verifiers) | verifier.forest.foundation | Face check free. A government ID check, which counts for more, is paid and not open yet |
| [index](index/README.md) | Reads the hosts, checks everything itself, decides which profiles, listings and reviews count, and lets you search them. | [standards/indexes](https://github.com/foundationforest/standards/tree/main/indexes) | index.forest.foundation | Nothing |

This repo also holds [notify](notify/README.md), a small helper the app uses to send you at most one email a morning when a profile has news. The connector that lets an AI app act for you is in the [app](https://github.com/foundationforest/app) repo. We run it too, at mcp.forest.foundation.

## No service takes another's word

Each one checks for itself, so none has to be trusted by the others.

| Service | What it leans on | What it checks for itself |
|---|---|---|
| [host](host/README.md) | Nobody | The signature on every write, and its payment |
| [verifier](verifier/README.md) | Its check provider, Didit | That a check passed, and that each person is checked once |
| [index](index/README.md) | The hosts and verifiers named in two files in its folder, [lists/hosts.json](index/lists/hosts.json) and [lists/verifiers.json](index/lists/verifiers.json) | Every signature and every proof, whatever a host says |

Two links exist only between our own services. Neither is part of any standard:

- Our verifier hands out a gift of credits with a check, and our host accepts it. Another host picks its own sponsors.
- Our host pings `notify`, so it can send your morning email.

## What is the standard's, and what is ours

The standard says what every host, verifier or index must do, so that you can leave one for another. Everything else is each service's own choice. Our choices are in each service's README under **How we run it**, covering prices, limits, and what the service keeps about you and for how long. We want our services to work well and be honest about their limits, not to be the only ones. How you leave each is on the front page, under Leaving.

Every service's README opens with **In short**, then the same sections: What it is, How it works, Its API, How we run it, Promises, Limits, FAQ. If you read two, read How we run it and Promises.

## The pins

A pin is the one commit of another repo that the services here use: `STANDARD` holds [the standard's](https://github.com/foundationforest/standards), which every service uses, and `SHAPES` [the shapes'](https://github.com/foundationforest/shapes), which the index uses. A change upstream reaches the services only when its pin moves, in a pull request of its own.

## Run a copy

Each service's directory has its own `deploy/Dockerfile`, built from the repo root, and a README that lists its settings. On your own machine, with Node 24, `./standard.sh` fetches the standard and the shapes at their pins, then `npm ci && npm start` in any service's directory; the verifier first fetches its face models (`npm run fetch -- models`).

## FAQ

**Why one repo for these services?** They share one CI and one pin of the standard. Each directory still stands alone, with its own package, image and README.
