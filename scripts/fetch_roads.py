#!/usr/bin/env python3
"""
Download the New Brunswick Road Network (NBRN) from GeoNB as line-delimited
GeoJSON, ready for tippecanoe. Uses only the Python standard library so it
runs unchanged in GitHub Actions.

    python3 scripts/fetch_roads.py roads.ndjson

Each feature keeps only what the map draws:
    class  Func_Road_Class, e.g. "Freeway", "Local/street" (styled in js/roads.js)
    name   formatted street name, when there is one
    ref    route number, when there is one
Which classes appear at which zoom is decided when building the tiles
(the -j filter in scripts/build-roads.sh).

Source: GeoNB_Basemap_NBRN MapServer, (c) Government of New Brunswick.
"""
import json
import sys
import time
import urllib.parse
import urllib.request

SERVICE = "https://geonb.snb.ca/arcgis/rest/services/GeoNB_Basemap_NBRN/MapServer"
ROADS_LAYER = 1   # "NBRN large scale": full-detail geometry, every road class
FERRY_LAYER = 0
PAGE = 2000       # the service's maxRecordCount

def clean(value):
    """GeoNB stores missing text as the string 'None'."""
    if value is None:
        return None
    value = str(value).strip()
    return None if value in ("", "None") else value


def query(layer, offset, fields):
    params = urllib.parse.urlencode({
        "where": "1=1",
        "outFields": fields,
        "orderByFields": "OBJECTID",
        "resultOffset": offset,
        "resultRecordCount": PAGE,
        "outSR": 4326,
        "geometryPrecision": 6,     # ~10 cm
        "f": "geojson",
    })
    url = f"{SERVICE}/{layer}/query?{params}"
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                data = json.load(r)
            if "error" in data:
                raise RuntimeError(data["error"])
            return data["features"]
        except Exception as err:            # network hiccup or server error: retry
            if attempt == 4:
                raise
            print(f"  retrying page at {offset}: {err}", file=sys.stderr)
            time.sleep(5 * (attempt + 1))


def fetch_all(layer, fields):
    offset = 0
    while True:
        features = query(layer, offset, fields)
        yield from features
        print(f"  layer {layer}: {offset + len(features)} features", file=sys.stderr)
        if len(features) < PAGE:
            return
        offset += PAGE


def main(out_path):
    count = 0
    with open(out_path, "w", encoding="utf-8") as out:
        for f in fetch_all(ROADS_LAYER, "OBJECTID,Func_Road_Class,Formatted_Street_Name,Route_Number_1"):
            if not f.get("geometry"):
                continue
            a = f["properties"]
            road_class = clean(a.get("Func_Road_Class")) or "Unknown"
            props = {"class": road_class}
            if clean(a.get("Formatted_Street_Name")):
                props["name"] = clean(a["Formatted_Street_Name"])
            if clean(a.get("Route_Number_1")):
                props["ref"] = clean(a["Route_Number_1"])
            out.write(json.dumps({
                "type": "Feature", "properties": props, "geometry": f["geometry"]
            }, ensure_ascii=False, separators=(",", ":")) + "\n")
            count += 1
        for f in fetch_all(FERRY_LAYER, "OBJECTID"):
            if not f.get("geometry"):
                continue
            out.write(json.dumps({
                "type": "Feature", "properties": {"class": "Ferry"}, "geometry": f["geometry"]
            }, separators=(",", ":")) + "\n")
            count += 1
    print(f"wrote {count} features to {out_path}", file=sys.stderr)
    if count < 50000:   # NBRN has ~67,000 segments; refuse to publish a partial download
        sys.exit(f"only {count} features downloaded; expected ~67,000")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "roads.ndjson")
