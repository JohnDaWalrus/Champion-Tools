#!/usr/bin/env bash
# Rebuilds engine/showdown/dist (not committed: 13 MB) from the pinned Pokémon Showdown master commit,
# then run `npm run build:engine` to regenerate src/engine/showdown.bundle.js (committed).
set -euo pipefail
COMMIT=f81cfd08cd6a764e56d90f7a1f137d2a29580c7d   # master, 2026-12-15, includes Champions Reg M-D
cd "$(dirname "$0")/.."
rm -rf /tmp/ps-src && git clone --filter=blob:none https://github.com/smogon/pokemon-showdown.git /tmp/ps-src
(cd /tmp/ps-src && git checkout "$COMMIT" && npm ci --ignore-scripts && node build)
rm -rf engine/showdown/dist && mkdir -p engine/showdown/dist
cp -r /tmp/ps-src/dist/{sim,data,lib,config} engine/showdown/dist/
find engine/showdown/dist -name '*.map' -delete
cp /tmp/ps-src/LICENSE engine/showdown/LICENSE
echo "Pokemon Showdown master $COMMIT (fetched $(date -u +%F))" > engine/showdown/VERSION.txt
echo "Now run: npm run build:engine"
