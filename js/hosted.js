/* ==========================================================================
   nbmap — layers drawn in the browser from vector tiles hosted on this site
   --------------------------------------------------------------------------
   Like the roads (js/roads.js), these layers are copied from their ArcGIS
   services into PMTiles files once a month (scripts/build-tiles.sh, run by
   the "Update hosted data" GitHub Action) and drawn here with
   protomaps-leaflet. The browser reads only the tiles in view, with HTTP
   range requests to our own site, instead of waiting for a server to render
   every pan and zoom.

     data/base.pmtiles    tile layers: crown, wildlife, natpark, provpark,
                          citypark, county, county_label, parish,
                          parish_label, rail, station, places
     data/hydro.pmtiles   tile layers: water, water_label, coast, wetland,
                          stream

   Each map layer is its own Leaflet layer (so it keeps its pane, opacity and
   layer-control toggle), but all the base layers share one tile cache: a
   tile is downloaded and decoded once however many layers draw from it.

   The styles reproduce the old server-rendered layers. ArcGIS sizes were in
   points; here they are CSS pixels (px = pt × 4/3, see pt()). Tiles are drawn
   as 512 px, so map zoom Z uses tile zoom Z-1, and minzoom values below are
   MAP zooms. Each layer's minZoom option (its first visible zoom) stops it
   drawing empty tiles at zooms where it shows nothing. A layer's data only exists in tiles from the zoom set in
   scripts/build-tiles.sh.

   Depends on: Leaflet, protomaps-leaflet (global `protomapsL`), label()
               and fonts from labels.js, pt() and Deduplicated from roads.js.
   Provides:   createHostedLayers(paneFor) → { crownLand, wildlife, ... , hydro }
   ========================================================================== */

/**
 * Tiles several layers can share. protomaps-leaflet gives each layer its own
 * `views` (tile cache + decoded tiles), so nine layers on one file would
 * download and decode every tile nine times. Instead each file gets one set
 * of views, handed to every layer that draws from it (hostedLayer below), so
 * a tile is fetched and decoded once. `views` is an internal field of
 * protomaps-leaflet 5.1.0 — re-check this if the version in index.html changes.
 */
function sharedTiles(url, maxDataZoom) {
  return { url, maxDataZoom, views: protomapsL.sourcesToViews({ url, maxDataZoom }) };
}

/** One hosted map layer, drawing from shared tiles. */
function hostedLayer(tiles, paintRules, labelRules, options) {
  const layer = protomapsL.leafletLayer(Object.assign({
    url: tiles.url,
    maxDataZoom: tiles.maxDataZoom,   // deeper zooms scale the last tiles up
    paintRules,
    labelRules: labelRules || []
  }, options));
  layer.views = tiles.views;
  return layer;
}

const rgba = (r, g, b, a = 255) => `rgba(${r},${g},${b},${+(a / 255).toFixed(3)})`;

/** Polygon fill plus optional outline (two paint rules). */
function fillRules(dataLayer, fill, outline, minzoom) {
  const P = protomapsL;
  const rules = [{ dataLayer, minzoom, symbolizer: new P.PolygonSymbolizer({ fill }) }];
  if (outline) rules.push({ dataLayer, minzoom, symbolizer: new P.LineSymbolizer(outline) });
  return rules;
}

/*
 * Place-name label styles, following the usual cartographic conventions
 * (fonts and label() are in labels.js; no halos — each colour is dark
 * enough to read on the map by itself):
 *   settlements      upright sans, size and weight by rank, near-black
 *   parks            italic sans, green
 *   water features   italic serif, blue
 *   landforms        italic serif, brown
 *   man-made sites   small upright sans, grey
 * Entries: [tile sublayer group, codes, first map zoom, label options].
 * Groups are the service's sublayers: 0 populated places, 1 administrative
 * areas, 2 constructed features, 3 terrain features. Listed in placement
 * priority order.
 */
const WATER_TEXT = '#174f86', TERRAIN_TEXT = '#7a4e22', PARK_TEXT = '#3d6b1f';
const PLACE_STYLES = [
  [0, ['CITY'], 0, { size: 15, weight: 600, color: '#1a1a1a' }],
  [0, ['TOWN', 'MUN1', 'VILG'], 9, { size: 12.5, weight: 600, color: '#2b2b2b' }],
  [1, ['PARK'], 11, { size: 11, italic: true, color: PARK_TEXT }],
  [1, ['MUN1'], 11, { size: 11, weight: 600, color: '#2b2b2b' }],
  [3, ['MTN', 'CLF'], 11, { font: SERIF, size: 11, italic: true, color: TERRAIN_TEXT }],
  [3, ['CAPE'], 11, { font: SERIF, size: 11, italic: true, color: TERRAIN_TEXT }],
  [3, ['BCH', 'SHL'], 11, { font: SERIF, size: 11, italic: true, color: WATER_TEXT }],
  [2, ['HYDR'], 11, { font: SERIF, size: 11.5, italic: true, color: WATER_TEXT }],
  [0, ['UNP'], 13, { size: 11, color: '#444' }],
  [2, ['MAR', 'MIL', 'ROAD'], 12, { size: 10.5, color: '#555' }],
  [3, ['VALL', 'PLN', 'VEGL', 'CAVE'], 12, { font: SERIF, size: 10.5, italic: true, color: TERRAIN_TEXT }]
];

function placeLabelRules() {
  const P = protomapsL;
  return PLACE_STYLES.map(([group, codes, minzoom, style]) => ({
    dataLayer: 'places', minzoom,
    filter: (z, f) => f.props.group === group && codes.includes(f.props.code),
    // "above right" of the (invisible) point, like the old labels
    symbolizer: new P.OffsetTextSymbolizer(Object.assign(label(style),
      { offsetX: 2, offsetY: -2, placements: [P.TextPlacements.Ne] }))
  }));
}

/** Diagonal hatching for wetlands, like ArcGIS esriSFSForwardDiagonal (lines running top-left to bottom-right). */
function hatchPattern(color) {
  return protomapsL.createPattern(10, 10, (canvas, ctx) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // three copies of the line so the pattern tiles without gaps
    for (const o of [-10, 0, 10]) { ctx.moveTo(o, 0); ctx.lineTo(o + 10, 10); }
    ctx.stroke();
  });
}

/**
 * Create every hosted layer. `pane(name)` gives the Leaflet pane options for
 * a PANES entry, so draw order stays defined in one place (layers.js).
 */
function createHostedLayers(pane) {
  const P = protomapsL;
  // tile zooms as built by scripts/build-tiles.sh
  const base = sharedTiles('data/base.pmtiles', 14);
  const hydroTiles = sharedTiles('data/hydro.pmtiles', 13);
  const attribution = '© Government of New Brunswick';
  const park = rgba(76, 115, 0), parkEdge = rgba(56, 90, 0, 200);

  const layers = {
    hydro: hostedLayer(hydroTiles, [
      // bottom → top (the old request listed them top first)
      ...fillRules('coast', rgba(120, 165, 205), null, 12),
      { dataLayer: 'stream', minzoom: 11, symbolizer: new P.LineSymbolizer({ color: rgba(120, 165, 205), width: pt(1.2) }) },
      ...fillRules('water', rgba(120, 165, 205), null, 8),
      { dataLayer: 'wetland', minzoom: 12,
        symbolizer: new P.PolygonSymbolizer({ pattern: hatchPattern(rgba(110, 155, 195)) }) },
      { dataLayer: 'wetland', minzoom: 12,
        symbolizer: new P.LineSymbolizer({ color: rgba(110, 155, 195), width: 1 }) }
    ], [
      // Blue italic serif, the convention for water, from zoom 13. The layer
      // is drawn at 70% opacity, so the blue is darker than WATER_TEXT.
      // Lakes and rivers have label points every ~2 km (scripts/fetch_layers.py)
      // and a stream's segments are joined per name; repeats of one name
      // (lake or stream) closer than 300-400 px are hidden.
      { dataLayer: 'water_label', minzoom: 13,
        symbolizer: new Deduplicated(new P.CenteredTextSymbolizer(
          label({ font: SERIF, size: 12, weight: 600, italic: true, color: '#05264d' })), 400) },
      { dataLayer: 'stream', minzoom: 13, filter: (z, f) => f.props.name,
        symbolizer: new Deduplicated(new P.LineLabelSymbolizer(Object.assign(
          label({ font: SERIF, size: 11, weight: 600, italic: true, color: '#07305e' }),
          { position: P.LineLabelPlacement.Above })), 300) }
    ], Object.assign({ opacity: 0.7, minZoom: 8, attribution }, pane('hydroP'))),

    crownLand: hostedLayer(base, fillRules('crown', rgba(140, 190, 110), null, 10), null,
      Object.assign({ opacity: 0.3, minZoom: 10, attribution }, pane('crownlandP'))),

    wildlife: hostedLayer(base, fillRules('wildlife', park, { color: parkEdge, width: pt(1.2) }, 10), null,
      Object.assign({ opacity: 0.6, minZoom: 10, attribution }, pane('wildlifeP'))),

    // Leaflet-style colours/opacities from the old feature layer (widths in px)
    nationalParks: hostedLayer(base, [
      { dataLayer: 'natpark', minzoom: 10, symbolizer: new P.PolygonSymbolizer({ fill: '#385a00', opacity: 0.6 }) },
      { dataLayer: 'natpark', minzoom: 10, symbolizer: new P.LineSymbolizer({ color: '#284600', width: 1.4, opacity: 0.78 }) }
    ], null, Object.assign({ minZoom: 10, attribution: '© Natural Resources Canada' }, pane('natparksP'))),

    provincialParks: hostedLayer(base, fillRules('provpark', park, { color: parkEdge, width: pt(1.4) }, 10), null,
      Object.assign({ opacity: 0.6, minZoom: 10, attribution }, pane('parksP'))),

    cityParks: hostedLayer(base, [
      { dataLayer: 'citypark', minzoom: 13, symbolizer: new P.PolygonSymbolizer({ fill: '#90c75e', opacity: 0.55 }) },
      { dataLayer: 'citypark', minzoom: 13, symbolizer: new P.LineSymbolizer({ color: '#64a03c', width: 0.6, opacity: 0.78 }) }
    ], null, Object.assign({ minZoom: 13, attribution: '© Cities of Fredericton, Moncton and Saint John' }, pane('localparksP'))),

    counties: hostedLayer(base,
      [{ dataLayer: 'county', minzoom: 8, symbolizer: new P.LineSymbolizer({ color: rgba(100, 65, 45, 190), width: pt(1.2) }) }],
      // label points: one per county plus a 25 km grid (scripts/fetch_layers.py)
      [{ dataLayer: 'county_label', minzoom: 8, maxzoom: 11,
         symbolizer: new Deduplicated(new P.CenteredTextSymbolizer(
           // spaced serif capitals, the convention for administrative areas
           label({ font: SERIF, size: 13, weight: 600, caps: true, spacing: 2, color: '#6b4f3a' })), 500) }],
      Object.assign({ minZoom: 8, attribution }, pane('countiesP'))),

    parishes: hostedLayer(base,
      [{ dataLayer: 'parish', minzoom: 10,
         symbolizer: new P.LineSymbolizer({ color: rgba(130, 100, 80, 120), width: pt(0.6), dash: [4, 3],
           dashColor: rgba(130, 100, 80, 120), dashWidth: pt(0.6) }) }],
      // label points: one per parish plus a 5 km grid
      [{ dataLayer: 'parish_label', minzoom: 12,
         symbolizer: new Deduplicated(new P.CenteredTextSymbolizer(
           label({ font: SERIF, size: 10.5, caps: true, spacing: 1.5, color: '#8a6e5a' })), 400) }],
      Object.assign({ minZoom: 10, attribution }, pane('countiesP'))),

    railway: hostedLayer(base, [
      { dataLayer: 'rail', minzoom: 13, symbolizer: new P.LineSymbolizer({ color: rgba(50, 50, 50, 200), width: pt(1.2) }) },
      { dataLayer: 'station', minzoom: 13,
        symbolizer: new P.CircleSymbolizer({ radius: pt(2.5), fill: rgba(50, 50, 50), stroke: rgba(30, 30, 30), width: pt(0.6) }) }
    ], [
      { dataLayer: 'station', minzoom: 15,
        symbolizer: new P.OffsetTextSymbolizer(Object.assign(
          label({ size: 10, color: '#333' }),
          { offsetX: 4, offsetY: -4, placements: [P.TextPlacements.Ne] })) }
    ], Object.assign({ minZoom: 13, attribution }, pane('railwayP'))),

    placeNames: hostedLayer(base, [], placeLabelRules(),
      Object.assign({ attribution: '© Natural Resources Canada' }, pane('placenamesP')))
  };
  return layers;
}
