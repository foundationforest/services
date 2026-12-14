# The index, started as its README says. The build context is the repo root: the index depends on
# the standard's packages through file: links into standard/, and on the shapes' package through one
# into shapes/; standard.sh fetches the standard at the commit in STANDARD and the shapes at the
# commit in SHAPES, installs them and builds them, and needs git. It needs PUBLIC_URL and INDEX_SECRET,
# and refuses to start without either.
# Node's official image from Google's Docker Hub mirror, as the host's: Docker Hub's pull limit
# failed our builds.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD SHAPES standard.sh ./
RUN ./standard.sh
COPY index/ index/
RUN cd index && npm ci --omit=dev --no-audit --no-fund
WORKDIR /services/index
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
