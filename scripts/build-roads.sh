#!/usr/bin/env bash
# Build data/roads.pmtiles from GeoNB's NB Road Network.
#
#   scripts/build-roads.sh            (needs python3 and tippecanoe >= 2.17)
#
# Tile zooms 4–14. The map draws tiles as 512 px, so map zoom Z shows tile
# zoom Z-1: these tiles cover map zooms 5–15, and are scaled up beyond that.
# Takes ~3 minutes, mostly downloading. Run by the "Update roads" GitHub
# Action, or by hand.
set -euo pipefail
cd "$(dirname "$0")/.."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

python3 scripts/fetch_roads.py "$work/roads.ndjson"

# Which road classes go into which tile zoom (same tiers as the old
# server-rendered roads; tile zoom = map zoom - 1):
#   major roads and ferries   tile zoom 4+  (map zoom 5+)
#   numbered local routes     tile zoom 9+  (map zoom 10+)
#   everything else           tile zoom 12+ (map zoom 13+)
# (A per-feature "tippecanoe": {"minzoom"} hint would be simpler, but the
# Ubuntu tippecanoe 2.49 package keeps only one feature per tile with it.)
filter='{"roads":["any",
  ["in","class","Freeway","Expressway/highway","Arterial","Collector","Ferry"],
  ["all",[">=","$zoom",9],["==","class","NBDOT Local Numbered"]],
  [">=","$zoom",12]]}'

# Output is byte-identical when the source data hasn't changed, so the Action
# commits only real updates. For that: no -P (parallel read), and run inside
# $work with relative names, because tippecanoe records its command line
# (including file paths) in the file's metadata.
roads_dir="$PWD"
cd "$work"
tippecanoe --quiet --force \
  -o roads.pmtiles \
  --layer=roads \
  --minimum-zoom=4 --maximum-zoom=14 \
  --no-tile-size-limit --no-feature-limit \
  --simplification=4 \
  --feature-filter="$filter" \
  --name="NB Road Network" \
  --attribution="© Government of New Brunswick (GeoNB)" \
  roads.ndjson

mkdir -p "$roads_dir/data"
mv roads.pmtiles "$roads_dir/data/roads.pmtiles"
ls -l "$roads_dir/data/roads.pmtiles"
