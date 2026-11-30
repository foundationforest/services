# The index (index/), started by `npm start` as its README says. The build context is the repo root.
#
# Its place file first, in a stage of its own: `npm run places` downloads GeoNames' four files, about
# 16 MB, builds places.sqlite, and checks it with the index's own code before it keeps it, so a build
# whose checks fail fails the image. The stage copies only what that build reads, the index's package
# files and scripts/places.ts with what it imports, so a build reuses the stage from the builder's
# cache until one of those changes, and a GeoNames outage blocks no ordinary deploy. The file's data
# is as of that stage's build. Its npm ci runs before the standard is fetched: it links the
# standard's packages, which the place build never imports, to where they are not yet.
#
# Then the index: it depends on the standard's packages through file: links into standard/, and reads
# the markets through the markets package in markets/build; standard.sh fetches both at the commits in
# STANDARD and MARKETS, installs and builds the standard and the markets package, and needs git. The
# lists, the config and the place file are in the image; its seed and its one file are on the volume
# at DATA_DIR. One replica: the file is SQLite.
# Node's official image from Google's Docker Hub mirror: Docker Hub's pull limit failed our builds.
FROM mirror.gcr.io/library/node:22.22.2-bookworm-slim AS places
WORKDIR /services/index
COPY index/package.json index/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY index/src/places.ts src/
COPY index/scripts/places.ts index/scripts/checks.ts scripts/
RUN npm run places

FROM mirror.gcr.io/library/node:22.22.2-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /services
COPY STANDARD MARKETS standard.sh ./
RUN ./standard.sh
COPY index/ index/
RUN cd index && npm ci --no-audit --no-fund
COPY --from=places /services/index/places.sqlite index/
WORKDIR /services/index
CMD ["npm", "start"]
