# The host on the new standard (host-next/), started as its README says. The build context is the
# repo root: the host depends on the standard's packages through file: links into standard-next/;
# standard.sh fetches the standard at the commit in STANDARD_NEXT into standard-next/, installs it
# and builds it (and the one at STANDARD into standard/, which it always fetches), and needs git. It
# needs PUBLIC_ORIGIN, and refuses to start without it.
# Node's official image from Google's Docker Hub mirror: Docker Hub's pull limit failed our builds.
# Node 24, which @cloudflare/blindrsa-ts, under privacypass-ts, asks for.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD STANDARD_NEXT standard.sh ./
RUN ./standard.sh
COPY host-next/ host-next/
RUN cd host-next && npm ci --omit=dev --no-audit --no-fund
WORKDIR /services/host-next
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
