#!/usr/bin/env python3
"""
Download the map's hosted layers from their ArcGIS services as one
line-delimited GeoJSON file, ready for tippecanoe. Each feature names its
tile layer in a "tippecanoe": {"layer": ...} member. Standard library
only, so it runs unchanged in GitHub Actions.

    python3 scripts/fetch_layers.py base  base.ndjson    # parks, boundaries, railway, place names
    python3 scripts/fetch_layers.py hydro hydro.ndjson   # hydrography

What goes in each file, and which properties each feature keeps, is listed
in DATASETS below. The styling lives in js/hosted.js; which tile zooms each
layer appears at is set in scripts/build-tiles.sh.

Every layer is downloaded by first asking the service for all object IDs,
then fetching the features in batches by ID. The script fails (and nothing
is published) unless every ID came back, so a flaky server can never produce
a half-empty map.
"""
import json
import math
import sys
import time
import urllib.parse
import urllib.request

GEONB = "https://geonb.snb.ca/arcgis/rest/services/"
ERD = "https://gis-erd-der.gnb.ca/server/rest/services/"
NRCAN = "https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/"

# Place-name codes (CONCISE) the map labels, by service sublayer.
PLACE_CODES = {
    0: {"CITY", "TOWN", "MUN1", "VILG", "UNP"},                  # populated places
    1: {"PARK", "MUN1"},                                         # administrative areas
    2: {"HYDR", "MAR", "MIL", "ROAD"},                           # constructed features
    3: {"MTN", "CLF", "CAPE", "BCH", "SHL", "VALL", "PLN", "VEGL", "CAVE"},  # terrain
}


def place_source(sub):
    codes = PLACE_CODES[sub]
    return {
        "layer": "places", "url": GEONB + f"GeoNB_NRCan_PlaceNames/MapServer/{sub}",
        "where": "CONCISE IN (%s)" % ",".join(f"'{c}'" for c in sorted(codes)),
        "props": {"name": "GEONAME", "code": "CONCISE"}, "set": {"group": sub},
    }


def water_name(a):
    """Water-body label, as the service's own label classes write it."""
    if a.get("WATERDEFINITION") in (4, 6, 7, 9, 100, 415, 416, 417):
        name = clean(a.get("NAME1"))
        if name and clean(a.get("NAME2")):
            name += " / " + clean(a["NAME2"])
        return name or clean(a.get("LOCALNAME"))
    return None


def stream_name(a):
    """Water-course label: official name, except on flow type 2 (as the service labels it)."""
    return clean(a.get("OFFICIALNAME")) if a.get("NETWORKFLOWTYPE") != 2 else None


# One entry per service layer. "layer" is the tile layer it goes into (several
# entries can share one); "props" maps output property → service field, or
# → (fields, function(attributes)) to compute it; "set" adds fixed
# properties; "label_points" (km, or 0 for one point) also writes points for
# the polygon's name label to layer <layer>_label, on a grid, or with
# "label_scan" on scan lines (see label_points()); "merge_lines" joins the
# connected segments of each named line (see merge_named_lines()).
DATASETS = {
    "base": [
        {"layer": "crown", "url": GEONB + "GeoNB_DNR_Crown_Land/MapServer/3"},
        {"layer": "wildlife", "url": ERD + "OpenData/WildlifeRefuge/MapServer/0"},
        {"layer": "natpark", "url": NRCAN + "CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/1",
         "where": "jurisdiction = 'NB'"},
        {"layer": "provpark", "url": GEONB + "GeoNB_DNR_ProvincialParks/MapServer/0"},
        {"layer": "citypark", "url": "https://services2.arcgis.com/iLWAxhpxafhOza2U/arcgis/rest/services/Park_Open_Space/FeatureServer/0"},   # Fredericton
        {"layer": "citypark", "url": "https://services1.arcgis.com/E26PuSoie2Y7bbyI/arcgis/rest/services/Parks/FeatureServer/0"},            # Moncton
        {"layer": "citypark", "url": "https://services.arcgis.com/DLk7hgTJeJILuEBg/ArcGIS/rest/services/Parks3/FeatureServer/0"},            # Saint John
        {"layer": "county", "url": GEONB + "GeoNB_SNB_Counties/MapServer/0",
         "props": {"name": "ENG_NAME"}, "label_points": 25},
        {"layer": "parish", "url": GEONB + "GeoNB_SNB_Counties/MapServer/1",
         "props": {"name": "ENG_NAME"}, "label_points": 5},
        {"layer": "rail", "url": GEONB + "GeoNB_SNB_NRWN/MapServer/5"},
        {"layer": "station", "url": GEONB + "GeoNB_SNB_NRWN/MapServer/0", "props": {"name": "STNENNAME"}},
    ] + [place_source(sub) for sub in range(4)],
    "hydro": [
        # Names are labelled from map zoom 13, like the service's default labels
        {"layer": "water", "url": GEONB + "GeoNB_DNR_NBHN/MapServer/13",       # water bodies
         "props": {"name": (["WATERDEFINITION", "NAME1", "NAME2", "LOCALNAME"], water_name)},
         "label_points": 2, "label_scan": True},
        {"layer": "coast", "url": GEONB + "GeoNB_DNR_NBHN/MapServer/16"},      # coastal features
        {"layer": "wetland", "url": GEONB + "GeoNB_DNR_NBHN/MapServer/11"},    # wetlands
        {"layer": "stream", "url": GEONB + "GeoNB_DNR_NBHN/MapServer/10",      # water courses
         "props": {"name": (["OFFICIALNAME", "NETWORKFLOWTYPE"], stream_name)},
         "merge_lines": True},
    ],
}


def request(url, params, timeout=180):
    """POST an ArcGIS REST request (POST avoids URL length limits), with retries."""
    data = urllib.parse.urlencode(dict(params, f=params.get("f", "json"))).encode()
    attempts = 8                            # waits add up to ~5 minutes
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "nbmap-data-build"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                result = json.load(r)
            if "error" in result:
                raise RuntimeError(result["error"])
            return result
        except Exception as err:            # network hiccup or server error: retry
            if attempt == attempts - 1:
                raise
            print(f"  retry {attempt + 1} for {url}: {err}", file=sys.stderr)
            time.sleep(min(60, 10 * (attempt + 1)))


def fetch(source):
    """Yield every feature of one service layer as GeoJSON (WGS84)."""
    url, where = source["url"], source.get("where", "1=1")
    info = request(url, {})
    batch = min(int(info.get("maxRecordCount") or 1000), 500)
    ids = sorted(request(url + "/query", {"where": where, "returnIdsOnly": "true"})["objectIds"] or [])
    wanted = set()
    for field in source.get("props", {}).values():
        wanted.update(field[0] if isinstance(field, tuple) else [field])
    fields = ",".join(sorted(wanted)) or info.get("objectIdField") or "*"
    got = 0
    for i in range(0, len(ids), batch):
        chunk = ids[i:i + batch]
        result = request(url + "/query", {
            "objectIds": ",".join(map(str, chunk)), "outFields": fields,
            "outSR": 4326, "geometryPrecision": 6, "f": "geojson",
        })
        features = result["features"]
        if len(features) != len(chunk):
            raise RuntimeError(f"{url}: asked for {len(chunk)} features, got {len(features)}")
        got += len(features)
        yield from features
        if (i // batch) % 40 == 39:
            print(f"  {source['layer']}: {got}/{len(ids)}", file=sys.stderr)
    print(f"  {source['layer']}: {got} features from {url}", file=sys.stderr)


# ── Label points ────────────────────────────────────────────────────────────
def ring_area(ring):
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:])) / 2


def polygon_parts(geometry):
    return geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]


def crossings(rings, y):
    """Sorted x positions where the horizontal line at y crosses the rings."""
    xs = []
    for ring in rings:
        for (ax, ay), (bx, by) in zip(ring, ring[1:]):
            if (ay > y) != (by > y):
                xs.append(ax + (y - ay) * (bx - ax) / (by - ay))
    return sorted(xs)


def inside(parts, x, y):
    return any(sum(1 for c in crossings(rings, y) if c < x) % 2 == 1 for rings in parts)


def label_point(parts):
    """A point well inside the largest polygon part.

    Scans 25 horizontal lines across the part and returns the middle of the
    longest stretch that lies inside it (holes included), preferring lines
    near the middle. Always inside the polygon, unlike the centroid.
    """
    rings = max(parts, key=lambda p: abs(ring_area(p[0])))
    ys = [y for x, y in rings[0]]
    y0, y1 = min(ys), max(ys)
    best, best_score = None, -1
    for k in range(1, 26):
        y = y0 + (y1 - y0) * k / 26
        xs = crossings(rings, y)
        for a, b in zip(xs[0::2], xs[1::2]):
            centrality = 1 - abs(k - 13) / 13          # 1 in the middle, ~0 at the edges
            score = (b - a) * (0.5 + 0.5 * centrality)
            if score > best_score:
                best, best_score = (round((a + b) / 2, 6), round(y, 6)), score
    return best


def label_points(geometry, spacing_km, scan=False):
    """Points for a polygon's name label: its main label point first, then
    (unless spacing_km is 0) more points about `spacing_km` apart inside it.

    The old server-drawn layers labelled whatever part of a polygon was in
    view; with only one point per polygon, a large parish or a long river
    would have no label when zoomed in away from its middle. The map hides
    repeats of the same name closer than a few hundred pixels, so the extra
    points never look crowded.

    Extra points are on a grid (good for compact shapes such as parishes), or
    with scan=True at the middle of every stretch where horizontal and
    vertical lines `spacing_km` apart cross the polygon (good for long, thin
    shapes such as rivers, which a grid would mostly miss).
    """
    parts = polygon_parts(geometry)
    main = label_point(parts)
    points = [main]
    if not spacing_km:
        return [{"type": "Point", "coordinates": list(main)}]
    xs = [x for p in parts for x, y in p[0]]
    ys = [y for p in parts for x, y in p[0]]
    dy = spacing_km / 111.2                                  # degrees of latitude
    dx = dy / max(0.2, math.cos(math.radians(main[1])))      # degrees of longitude

    def steps(lo, hi, d):
        v = math.floor(lo / d) * d + d / 2                   # fixed grid: stable between builds
        while v < hi:
            yield v
            v += d

    if scan:
        for y in steps(min(ys), max(ys), dy):
            for rings in parts:
                c = crossings(rings, y)
                points += [((a + b) / 2, y) for a, b in zip(c[0::2], c[1::2])]
        for x in steps(min(xs), max(xs), dx):
            for rings in parts:
                swapped = [[(py, px) for px, py in ring] for ring in rings]
                c = crossings(swapped, x)
                points += [(x, (a + b) / 2) for a, b in zip(c[0::2], c[1::2])]
    else:
        for y in steps(min(ys), max(ys), dy):
            for x in steps(min(xs), max(xs), dx):
                if inside(parts, x, y):
                    points.append((x, y))
    out = [points[0]] + [p for p in points[1:]
                         if abs(p[0] - main[0]) > dx / 2 or abs(p[1] - main[1]) > dy / 2]
    return [{"type": "Point", "coordinates": [round(x, 6), round(y, 6)]} for x, y in out]


def merge_named_lines(features):
    """Join connected segments of the same named line into longer lines.

    Networks like the NB hydrographic network split every stream at each
    junction, and the browser can only fit a name along a single feature, so
    short segments would never get a label. Segments are joined end to end
    where exactly two segments with the same name meet. Unnamed features
    pass through unchanged. Input order is kept, so output is stable.
    """
    out, by_name = [], {}
    for props, geometry in features:
        lines = ([geometry["coordinates"]] if geometry["type"] == "LineString"
                 else geometry["coordinates"] if geometry["type"] == "MultiLineString" else None)
        if not props.get("name") or lines is None:
            out.append((props, geometry))
            continue
        by_name.setdefault(props["name"], (props, []))[1].extend(lines)
    for name, (props, lines) in by_name.items():
        ends = {}
        for i, line in enumerate(lines):
            for end in (tuple(line[0]), tuple(line[-1])):
                ends.setdefault(end, []).append(i)
        used = set()

        def extend(chain, at_end):
            # Follow segments onward from one end of the chain while the
            # junction there joins exactly two segments of this name.
            while True:
                point = tuple(chain[-1] if at_end else chain[0])
                others = [j for j in ends[point] if j not in used]
                if len(ends[point]) != 2 or len(others) != 1:
                    return chain
                j = others[0]
                used.add(j)
                seg = lines[j] if tuple(lines[j][0]) == point else lines[j][::-1]
                if not at_end:
                    seg = seg[::-1]
                chain = chain + seg[1:] if at_end else seg[:-1] + chain

        for i, line in enumerate(lines):
            if i in used:
                continue
            used.add(i)
            chain = extend(extend(list(line), True), False)
            out.append((props, {"type": "LineString", "coordinates": chain}))
    return out


def clean(value):
    """Drop empty values (some services store missing text as 'None')."""
    if value is None:
        return None
    value = str(value).strip()
    return None if value in ("", "None", "Null") else value


def main(dataset, out_path):
    # One input file (not one per layer) keeps tippecanoe's output
    # byte-identical between runs: it reads several files in parallel.
    counts = {}
    with open(out_path, "w", encoding="utf-8") as out:
        def write(layer, props, geometry):
            out.write(json.dumps({"type": "Feature", "tippecanoe": {"layer": layer},
                                  "properties": props, "geometry": geometry},
                                 ensure_ascii=False, separators=(",", ":")) + "\n")
            counts[layer] = counts.get(layer, 0) + 1

        def emit(source, props, geometry):
            write(source["layer"], props, geometry)
            if source.get("label_points") is not None and props.get("name"):
                for point in label_points(geometry, source["label_points"], source.get("label_scan")):
                    write(source["layer"] + "_label", {"name": props["name"]}, point)

        for source in DATASETS[dataset]:
            named = []          # named lines held back for merge_lines
            for f in fetch(source):
                if not f.get("geometry"):
                    continue
                a = f.get("properties") or {}
                props = dict(source.get("set", {}))
                for name, field in source.get("props", {}).items():
                    value = field[1](a) if isinstance(field, tuple) else clean(a.get(field))
                    if value:
                        props[name] = value
                if source.get("merge_lines") and props.get("name"):
                    named.append((props, f["geometry"]))
                else:
                    emit(source, props, f["geometry"])
            if named:
                merged = merge_named_lines(named)
                print(f"  {source['layer']}: {len(named)} named segments joined into {len(merged)} lines",
                      file=sys.stderr)
                for props, geometry in merged:
                    emit(source, props, geometry)
    print("wrote " + ", ".join(f"{k} {v}" for k, v in counts.items()) + f" to {out_path}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in DATASETS:
        sys.exit(f"usage: {sys.argv[0]} {{{'|'.join(DATASETS)}}} OUT.ndjson")
    main(sys.argv[1], sys.argv[2])
