#!/usr/bin/env bash
# Build the vector tiles the map hosts itself, in data/:
#
#   roads.pmtiles   NB Road Network                         (js/roads.js)
#   base.pmtiles    crown land, parks, counties, parishes,
#                   railway, place names                    (js/hosted.js)
#   hydro.pmtiles   hydrography: water, wetlands, streams   (js/hosted.js)
#
#   scripts/build-tiles.sh [roads|base|hydro ...]    (default: all three)
#
# Needs python3 and tippecanoe >= 2.17. Run monthly by the "Update hosted
# data" GitHub Action, or by hand. Downloading takes most of the time:
# roads ~3 min, base ~3 min, hydro ~15 min.
#
# Zooms: the map draws tiles as 512 px, so map zoom Z shows tile zoom Z-1.
# Each layer's first tile zoom below is (first map zoom it shows at) - 1, the
# same zooms the server-rendered layers used. Tiles stop at tile zoom 14
# (hydro: 13) and are scaled up past that.
#
# Output is byte-identical when the source data hasn't changed, so the Action
# commits only real updates. For that: no -P (parallel read), and tippecanoe
# runs inside the work directory with relative names, because it records its
# command line (including file paths) in the file's metadata.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$PWD"
mkdir -p data

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# tippecanoe options shared by every file
common=(--quiet --force --no-tile-size-limit --no-feature-limit
        --attribution="© Government of New Brunswick (GeoNB)")

build_roads() {
  python3 scripts/fetch_roads.py "$work/roads.ndjson"
  # Which road classes go into which tile zoom:
  #   major roads and ferries   tile zoom 4+  (map zoom 5+)
  #   numbered local routes     tile zoom 9+  (map zoom 10+)
  #   everything else           tile zoom 12+ (map zoom 13+)
  # (A per-feature "tippecanoe": {"minzoom"} hint would be simpler, but the
  # Ubuntu tippecanoe 2.49 package keeps only one feature per tile with it.)
  local filter='{"roads":["any",
    ["in","class","Freeway","Expressway/highway","Arterial","Collector","Ferry"],
    ["all",[">=","$zoom",9],["==","class","NBDOT Local Numbered"]],
    [">=","$zoom",12]]}'
  (cd "$work" && tippecanoe "${common[@]}" -o roads.pmtiles --layer=roads \
     --minimum-zoom=4 --maximum-zoom=14 --simplification=4 --feature-filter="$filter" \
     --name="NB Road Network" roads.ndjson)
  mv "$work/roads.pmtiles" data/roads.pmtiles
}

build_base() {
  python3 scripts/fetch_layers.py base "$work/base.ndjson"
  # First tile zoom of each layer (see the zoom note at the top)
  local filter='{
    "places":       [">=","$zoom",4],
    "county":       [">=","$zoom",4],
    "county_label": [">=","$zoom",4],
    "crown":        [">=","$zoom",9],
    "wildlife":     [">=","$zoom",9],
    "natpark":      [">=","$zoom",9],
    "provpark":     [">=","$zoom",9],
    "parish":       [">=","$zoom",9],
    "parish_label": [">=","$zoom",9],
    "citypark":     [">=","$zoom",12],
    "rail":         [">=","$zoom",12],
    "station":      [">=","$zoom",12]}'
  # --drop-rate=1: keep every point (label) at every zoom; tippecanoe thins
  # points out at low zooms by default
  (cd "$work" && tippecanoe "${common[@]}" -o base.pmtiles --drop-rate=1 \
     --minimum-zoom=4 --maximum-zoom=14 --simplification=4 --feature-filter="$filter" \
     --name="NB base layers" base.ndjson)
  mv "$work/base.pmtiles" data/base.pmtiles
}

build_hydro() {
  python3 scripts/fetch_layers.py hydro "$work/hydro.ndjson"
  local filter='{
    "water":   [">=","$zoom",7],
    "stream":  [">=","$zoom",10],
    "wetland": [">=","$zoom",11],
    "coast":   [">=","$zoom",11],
    "water_label": [">=","$zoom",12]}'
  # Stops at tile zoom 13 (map zoom 14): with zoom 14 the file is over
  # GitHub's 100 MB limit, and zoom 13 still looks right scaled up.
  (cd "$work" && tippecanoe "${common[@]}" -o hydro.pmtiles --drop-rate=1 \
     --minimum-zoom=7 --maximum-zoom=13 --simplification=4 --feature-filter="$filter" \
     --name="NB Hydrographic Network" hydro.ndjson)
  mv "$work/hydro.pmtiles" data/hydro.pmtiles
}

targets=("$@")
[ ${#targets[@]} -eq 0 ] && targets=(roads base hydro)
for t in "${targets[@]}"; do
  case "$t" in
    roads|base|hydro) echo "== $t"; "build_$t" ;;
    *) echo "unknown target: $t (expected roads, base or hydro)" >&2; exit 2 ;;
  esac
done
ls -l data/*.pmtiles
