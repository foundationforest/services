# The index, started as its README says. The build context is the repo root: the index depends on
# the standard's packages through file: links into standard/, and on the shapes' package through one
# into shapes/; standard.sh fetches the standard at the commit in STANDARD and the shapes at the
# commit in SHAPES, installs them and builds them, and needs git. It needs PUBLIC_URL and INDEX_SECRET,
# and refuses to start without either.
# Node's official image from Google's Docker Hub mirror, as the host's: Docker Hub's pull limit
# failed our builds.

# Its place file, in a stage of its own: scripts/places.ts downloads GeoNames' four files (about
# 16.5 MB) from download.geonames.org, builds places.sqlite and checks it with the index's own code
# before it keeps it, so failed checks fail the image. The stage copies only the three files that
# build reads, so a builder that keeps its cache reuses it until one of them changes: the place
# names are as of that stage's build, which GET / dates.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim AS places
WORKDIR /places
COPY index/src/places.ts src/
COPY index/scripts/places.ts index/scripts/checks.ts scripts/
RUN node --disable-warning=ExperimentalWarning scripts/places.ts

FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD SHAPES standard.sh ./
RUN ./standard.sh
COPY index/ index/
RUN cd index && npm ci --omit=dev --no-audit --no-fund
COPY --from=places /places/places.sqlite index/
WORKDIR /services/index
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
