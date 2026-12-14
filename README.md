# services

The Open Forest Foundation runs one copy of each service Forest needs, so Forest works from day one. Each is open source ([Apache-2.0](LICENSE)), so anyone can run another. None of them holds your seed or a main key, so none can take your profiles or your money.

## What we run

| Service | What it does for you | Address |
|---|---|---|
| [verifier](verifier/README.md) | Checks with Didit that you are one real person, by your face or your ID, and signs a verifier's signature for your number at it. Your profiles then prove they're verified without saying who you are. | [verifier.forest.foundation](https://verifier.forest.foundation) |
| [host](host/README.md) | Keeps your profiles' folders (listings, reviews, photos), their files and the conversations at it, and serves them to anyone. Each write is paid from its folder's credits, prepaid at that host; your first credits are a gift from the verifier. | [host.forest.foundation](https://host.forest.foundation) |
| [index](index/README.md) | Reads the hosts, checks every profile's verification proofs itself, and says which profiles count, by profile id, which listings are listed, with a search over them, and which reviews, reports and connections count. It shows confidence, ratings and trust, and signs its reports and trust lists for anyone to read. | [index.forest.foundation](https://index.forest.foundation) |

None of the services touches a chain.

## The pins

A pin is the one commit of another repo that the services here use: `STANDARD` holds [the standard's](https://github.com/foundationforest/standards), which every service uses, and `SHAPES` [the shapes'](https://github.com/foundationforest/shapes), which the index uses. A change upstream reaches the services only when its pin moves, in a pull request of its own.

## Run a copy

Each service's directory has its own `deploy/Dockerfile`, built from the repo root, and a README that lists its settings. On your own machine, with Node 24, `./standard.sh` fetches the standard and the shapes at their pins, then `npm ci && npm start` in any service's directory; the verifier first fetches its face models (`npm run fetch -- models`).

## Who decides what

- **Each service, as it runs:** its prices and choices, in its README's How we run it.
- **An app, with the person:** which services to use.
- **The person:** their seed and profiles, and which keys go to whom.

## FAQ

**Why one repo for these services?** They share one CI and one pin of the standard. Each directory still stands alone, with its own package, image and README.
