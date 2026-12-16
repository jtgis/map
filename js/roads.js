/* ==========================================================================
   nbmap — roads drawn in the browser from pre-built vector tiles
   --------------------------------------------------------------------------
   The NB Road Network is packed into one PMTiles file (data/roads.pmtiles,
   built by scripts/build-roads.sh and refreshed by the "Update roads"
   GitHub Action). The browser fetches only the byte ranges it needs from
   our own site, so roads draw from GitHub's CDN and cache, instead of
   waiting ~1 s for GeoNB to render each view.

   Rendering uses protomaps-leaflet (canvas, Leaflet GridLayer). Tiles hold
   one layer, "roads", with properties:
     class  GeoNB Func_Road_Class, e.g. "Freeway", "Local/street", or "Ferry"
     name   street name        ref  route number
   Each class only exists in tiles from the map zoom it first appears at
   (major roads 5, numbered routes 10, everything else 13), set when the
   tiles are built. The renderer draws tiles as 512 px, so map zoom Z uses
   tile zoom Z-1; tiles go to zoom 14 and are scaled up past map zoom 15.

   Styling reproduces the old server-rendered tiers. Widths in this file
   are in CSS pixels (the old ArcGIS widths were points: px = pt × 4/3).

   Depends on: Leaflet, protomaps-leaflet (global `protomapsL`), labels.js
               (label(), vectorLayer()).
   Provides:   createRoadLayers(options) → { roads, casing }
   ========================================================================== */

const ROADS_PMTILES = 'data/roads.pmtiles';

const ROAD_COLOR = {
  freeway: 'rgb(230,76,0)',
  arterial: 'rgb(255,170,0)',
  numbered: 'rgb(255,231,115)',
  white: '#fff',
  resource: 'rgb(115,76,0)',
  ramp: 'rgb(220,200,160)',
  dim: 'rgb(220,220,220)',
  grey: 'rgb(200,200,200)',
  casing: 'rgb(178,178,178)',
  ferry: 'rgb(100,140,180)'
};

const pt = p => p * 4 / 3;   // ArcGIS points → CSS pixels

/**
 * Line width (pt) for major roads by zoom tier, matching the old layers:
 *   z≤9 overview, z10–13 medium scale, z14+ large scale.
 */
const MAJOR_WIDTH = {
  'Freeway':            [3, 4.5, 6.5],
  'Expressway/highway': [2.4, 3.5, 5],
  'Arterial':           [1.4, 2.2, 3.5],
  'Collector':          [0.9, 1.4, 2.5]
};
const tier = z => (z <= 9 ? 0 : z <= 13 ? 1 : 2);

/** Local road classes: [colour, width pt, dashed?]. Anything unlisted: white 1.5. */
const LOCAL_STYLE = {
  'NBDOT Local Numbered': [ROAD_COLOR.numbered, 1.8],
  'NBDOT Local Named': [ROAD_COLOR.numbered, 1.5],
  'DOT Local Named (Gravel)': [ROAD_COLOR.white, 1.8],
  'Local/street': [ROAD_COLOR.white, 1.8],
  'Ramp': [ROAD_COLOR.ramp, 1.5],
  'Service Lane': [ROAD_COLOR.white, 1.2],
  'Alleyway/lane': [ROAD_COLOR.white, 1],
  'Weigh Station': [ROAD_COLOR.white, 1],
  'Unknown': [ROAD_COLOR.white, 1],
  'NBDNR Resource Road F1': [ROAD_COLOR.resource, 1, true],
  'NBDNR Resource Road F2': [ROAD_COLOR.resource, 1, true],
  'NBDNR Resource Road F3': [ROAD_COLOR.resource, 0.8, true],
  'NBDNR Resource Road F4': [ROAD_COLOR.resource, 0.7, true],
  'NBDNR Resource Road F5': [ROAD_COLOR.resource, 0.7, true],
  'NBDNR Resource Road F6': [ROAD_COLOR.resource, 0.7, true],
  'Resource/recreation': [ROAD_COLOR.resource, 0.7, true],
  'Non-vehicular Addressed Segment': [ROAD_COLOR.dim, 0.7, true],
  'NBDOT Road Under Construction': [ROAD_COLOR.dim, 0.8, true]
};
const DEFAULT_LOCAL = [ROAD_COLOR.white, 1.5];
const localStyle = cls => LOCAL_STYLE[cls] || DEFAULT_LOCAL;

/** Classes that get the grey casing underneath at zoom 14+. */
const CASED = new Set(['Local/street', 'Local/unknown', 'Local/strata', 'DOT Local Named (Gravel)',
  'NBDOT Road Public Access', 'Service Lane', 'Alleyway/lane', 'Weigh Station', 'Unknown']);

const isMajor = cls => cls in MAJOR_WIDTH;
const isFreeway = cls => cls === 'Freeway' || cls === 'Expressway/highway';

/** Build the paint rules (drawn in order: first = bottom). */
function roadPaintRules(showCasing) {
  const P = protomapsL;
  const local = (z, f) => !isMajor(f.props.class) && f.props.class !== 'Ferry';
  return [
    // Grey casing under local streets (z14+; the old layer only had data
    // that detailed from zoom 14), toggled from the layer control
    { dataLayer: 'roads', minzoom: 14,
      filter: (z, f) => showCasing() && CASED.has(f.props.class),
      symbolizer: new P.LineSymbolizer({ color: ROAD_COLOR.casing, width: pt(3.5) }) },
    // Ferry routes (dashed)
    { dataLayer: 'roads', filter: (z, f) => f.props.class === 'Ferry',
      symbolizer: new P.LineSymbolizer({ color: ROAD_COLOR.ferry, width: pt(2), dash: [6, 4], dashColor: ROAD_COLOR.ferry, dashWidth: pt(2) }) },
    // Local roads, solid then dashed (z13+, except numbered routes from z10)
    { dataLayer: 'roads',
      filter: (z, f) => local(z, f) && !localStyle(f.props.class)[2] &&
        (z >= 13 || f.props.class === 'NBDOT Local Numbered'),
      symbolizer: new P.LineSymbolizer({
        color: (z, f) => localStyle(f.props.class)[0],
        // numbered routes are thinner (0.8 pt) at the medium-scale zooms
        width: (z, f) => pt(z < 13 ? 0.8 : localStyle(f.props.class)[1])
      }) },
    { dataLayer: 'roads', minzoom: 13,
      filter: (z, f) => local(z, f) && localStyle(f.props.class)[2],
      symbolizer: new P.LineSymbolizer({
        dash: [4, 3],
        dashColor: (z, f) => localStyle(f.props.class)[0],
        dashWidth: (z, f) => pt(localStyle(f.props.class)[1])
      }) },
    // Arterials and collectors, then freeways on top
    { dataLayer: 'roads', filter: (z, f) => isMajor(f.props.class) && !isFreeway(f.props.class),
      symbolizer: new P.LineSymbolizer({
        color: ROAD_COLOR.arterial, lineCap: 'round', lineJoin: 'round',
        width: (z, f) => pt(MAJOR_WIDTH[f.props.class][tier(z)])
      }) },
    { dataLayer: 'roads', filter: (z, f) => isFreeway(f.props.class),
      symbolizer: new P.LineSymbolizer({
        color: ROAD_COLOR.freeway, lineCap: 'round', lineJoin: 'round',
        width: (z, f) => pt(MAJOR_WIDTH[f.props.class][tier(z)])
      }) }
  ];
}

/**
 * Wraps a label symbolizer so that labels with the same key are kept at
 * least `distance` px apart. `key(feature)` defaults to the feature's name.
 * Used for route shields (roads are stored as many short segments, each of
 * which would otherwise get its own shield) and for the repeated label
 * points of large polygons (hosted.js).
 */
class Deduplicated {
  constructor(inner, distance, key) {
    this.inner = inner;
    this.distance = distance;
    this.key = key || (f => f.props.name);
  }
  place(layout, geom, feature) {
    const labels = this.inner.place(layout, geom, feature);
    if (labels) {
      const key = this.key(feature);
      labels.forEach(l => { l.deduplicationKey = key; l.deduplicationDistance = this.distance; });
    }
    return labels;
  }
}

/** Label rules: route numbers in shields, street names along the line. */
function roadLabelRules() {
  const P = protomapsL;
  const shieldFrom = cls => (isMajor(cls) ? 9 : cls === 'NBDOT Local Numbered' ? 12 : 99);
  return [
    { dataLayer: 'roads',
      filter: (z, f) => f.props.ref && z >= shieldFrom(f.props.class),
      symbolizer: new Deduplicated(new P.ShieldSymbolizer({
        labelProps: ['ref'], fontFamily: 'Arial, sans-serif', fontWeight: 700, fontSize: 10,
        fill: '#fff', background: (z, f) => (isFreeway(f.props.class) ? '#2e7d32' : '#1f4e9c'), padding: 2
      }), 300, f => 'shield:' + f.props.ref),
      // sort receives feature properties: major-road shields win placement
      sort: (a, b) => (isMajor(b.class) - isMajor(a.class)) },
    { dataLayer: 'roads', minzoom: 15,
      filter: (z, f) => f.props.name && f.props.class !== 'Ferry',
      // upright sans along the street, dark grey: readable on the white road
      // and its casing without a halo
      symbolizer: new P.LineLabelSymbolizer(Object.assign(
        label({ font: SANS, size: 11, color: '#3a3a3a' }),
        { position: P.LineLabelPlacement.Center })) }
  ];
}

/**
 * Create the roads layer and a "Road Casing" toggle for the layer control.
 * The casing is drawn by the roads layer itself (no second download); the
 * toggle is an empty layer group whose add/remove redraws the roads.
 */
function createRoadLayers(options) {
  let casingOn = true;
  const source = {
    url: ROADS_PMTILES,
    maxDataZoom: 14            // tiles are built to tile zoom 14 (map zoom 15); deeper zooms scale them up
  };
  // shields and street names are drawn by the shared label layer (labels.js),
  // from the same tiles as the roads
  const roads = vectorLayer(Object.assign({}, source, {
    attribution: '© Government of New Brunswick',
    paintRules: roadPaintRules(() => casingOn),
    labelRules: roadLabelRules()
  }, options), protomapsL.sourcesToViews(source), 'roads');

  const casing = L.layerGroup();
  casing.on('add', () => { casingOn = true; roads.redraw(); });
  casing.on('remove', () => { casingOn = false; roads.redraw(); });
  return { roads, casing };
}
