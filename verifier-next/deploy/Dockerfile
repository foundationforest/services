# The verifier on the new standard (verifier-next/), started by `npm start` as its README says. The
# build context is the repo root, because the verifier depends on the standard's packages through
# file: links into standard-next/; standard.sh fetches the standard at the commit in STANDARD_NEXT
# into standard-next/, installs it and builds it (and the one at STANDARD into standard/, which it
# always fetches), and needs git. `npm run fetch -- models` puts the face models in the image, each
# checked by SHA-256. It runs the real checks only: Didit and the face model, with the variables its
# README lists, and refuses to start without them.
# Node's official image from Google's Docker Hub mirror: Docker Hub's pull limit failed our builds.
# Node 24, as host-next's: its tests start a host-next, whose @cloudflare/blindrsa-ts asks for it.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD STANDARD_NEXT standard.sh ./
RUN ./standard.sh
COPY verifier-next/ verifier-next/
RUN cd verifier-next && npm ci --no-audit --no-fund && npm run fetch -- models
WORKDIR /services/verifier-next
CMD ["npm", "start"]
