#!/usr/bin/env bash
# Fetches foundationforest/standards at the commit in STANDARD into standard/ (not committed), then
# installs and builds it at its root: the standard is one npm workspace, and `npm run build` there
# builds each of its packages to its dist/. The circuits' setup files, the proving keys among them,
# are committed there and pinned by SHA-256, so they come with it and nothing else downloads them.
# A service depends on a standard package by the name in that package's package.json, through a
# file: link into standard/. Moving the pin is a one-line change to STANDARD.
#
# Where SHAPES is beside it, it also fetches foundationforest/shapes at the commit in SHAPES into
# shapes/ (not committed) and builds its package, format/, which the index links as
# file:../shapes/format. Only the index uses the shapes, so only its image copies SHAPES. Needs git
# and the network.
set -euo pipefail
cd "$(dirname "$0")"

# The repo at a commit into a directory: fetched once, moved when the commit changes.
pinned() {
  local dir="$1" repo="$2" commit="$3"
  if [ ! -d "$dir/.git" ]; then
    git init -q "$dir"
    git -C "$dir" remote add origin "$repo"
  fi
  if [ "$(git -C "$dir" rev-parse -q --verify HEAD || true)" != "$commit" ]; then
    git -C "$dir" fetch -q --depth 1 origin "$commit"
    git -C "$dir" checkout -q --detach "$commit"
  fi
  echo "$dir at $commit"
}

pinned standard "${STANDARD_REPO:-https://github.com/foundationforest/standards}" "$(tr -d '[:space:]' < STANDARD)"
(cd standard && npm ci --no-audit --no-fund && npm run build)

if [ -f SHAPES ]; then
  pinned shapes "${SHAPES_REPO:-https://github.com/foundationforest/shapes}" "$(tr -d '[:space:]' < SHAPES)"
  (cd shapes/format && npm ci --no-audit --no-fund && npm run build)
fi
