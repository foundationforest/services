# The verifier, started by `npm start` as its README says. The build context is the repo root,
# because the verifier depends on the standard's packages through file: links into standard/;
# standard.sh fetches the standard at the commit in STANDARD into standard/, installs it and builds
# it, and needs git. `npm run fetch -- models` puts the face models in the image, each checked by
# SHA-256. It runs the real checks only: Didit and the face model, with the variables its README
# lists, and refuses to start without them.
# Node's official image from Google's Docker Hub mirror: Docker Hub's pull limit failed our builds.
# Node 24, as the host's: its tests start a host, whose @cloudflare/blindrsa-ts asks for it.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD standard.sh ./
RUN ./standard.sh
COPY verifier/ verifier/
RUN cd verifier && npm ci --no-audit --no-fund && npm run fetch -- models
WORKDIR /services/verifier
# Node itself, not npm, so the SIGTERM a deploy sends reaches it and the queue of last steps drains (main.ts).
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
