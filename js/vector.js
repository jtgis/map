/* ==========================================================================
   nbmap — all vector-tile layers, drawn as two canvases per map tile
   --------------------------------------------------------------------------
   Roads, hydrography, parks, boundaries, railway and place names are drawn
   in the browser with protomaps-leaflet from the PMTiles files in data/.
   Every protomaps layer gives each map tile its own <canvas>, so eleven
   separate layers meant ~500 canvases on a large screen (hundreds of MB of
   canvas memory at high DPI): panning and zooming kept the browser busy and
   could crash the tab, especially on Safari and phones.

   So the map layers here are not drawn separately. vectorLayer() returns a
   lightweight stand-in (an empty L.layerGroup) for the layer control and
   legend, and collects that layer's style rules. createVectorLayers() then
   builds just two protomaps layers that draw every rule:
     featureLayer  all features, bottom → top in the order given, in VECTOR_PANE
     labelLayer    all labels, in LABEL_PANE above every map layer, laid out
                   together so labels of different layers never overlap
   A layer's rules only draw while its stand-in is on the map, and tiles are
   only read for files that a visible layer uses. Each file's tiles are
   downloaded and decoded once (shared `views`) for both protomaps layers.

   Relies on protomaps-leaflet 5.1.0 internals (layer.views, symbolizer
   .opacity, rule.visible, rerenderTiles) — re-check them if the version
   pinned in index.html changes.

   Depends on: Leaflet, protomaps-leaflet (global `protomapsL`).
   Provides:   vectorLayer(), createVectorLayers(), refreshVectors(),
               redrawVectors()
   ========================================================================== */

const VECTOR_PANE = 'vectorP';    // created in layers.js (see PANES)
const LABEL_PANE = 'labelsP';
const vectorGroups = [];          // one per map layer: { owner, source, views, on, paint, labels }
let featureLayer = null, labelLayer = null;

/**
 * Wraps a label symbolizer so its de-duplication keys are unique to one
 * map layer: protomaps hides a label whose key (usually the name) matches a
 * nearby label's, which would make a stream hide a same-named village.
 */
class LayerKeyed {
  constructor(inner, prefix) { this.inner = inner; this.prefix = prefix; }
  place(layout, geom, feature) {
    const labels = this.inner.place(layout, geom, feature);
    if (labels) labels.forEach(l => { if (l.deduplicationKey) l.deduplicationKey = this.prefix + l.deduplicationKey; });
    return labels;
  }
}

/**
 * Declare one map layer.
 * @param {object} options  { paintRules, labelRules, opacity (applied to each
 *                          paint rule), attribution }
 * @param {Map}    views    tile views from protomapsL.sourcesToViews(), shared
 *                          by every layer on the same file
 * @param {string} source   name of the tile file, e.g. 'roads'
 * @returns an empty L.layerGroup to add, remove and list in the layer control
 */
function vectorLayer(options, views, source) {
  const owner = L.layerGroup([], { attribution: options.attribution });
  const g = { owner, source, views, on: false };
  const opacity = options.opacity == null ? 1 : options.opacity;
  g.paint = (options.paintRules || []).map(r => {
    // a layer's opacity becomes each symbolizer's (they set globalAlpha themselves)
    if (opacity !== 1 && r.symbolizer.opacity) {
      const own = r.symbolizer.opacity;
      r.symbolizer.opacity = { get: (z, f) => own.get(z, f) * opacity };
    }
    const filter = r.filter;
    return Object.assign({}, r, { dataSource: source, filter: (z, f) => g.on && (!filter || filter(z, f)) });
  });
  const prefix = vectorGroups.length + ':';
  g.labels = (options.labelRules || []).map(r =>
    Object.assign({}, r, { dataSource: source, symbolizer: new LayerKeyed(r.symbolizer, prefix) }));
  vectorGroups.push(g);
  owner.on('add remove', refreshVectors);
  return owner;
}

/** Order groups by a list of their stand-in layers (unlisted ones last). */
function groupsIn(order) {
  const rank = g => { const i = order.indexOf(g.owner); return i < 0 ? order.length : i; };
  return vectorGroups.slice().sort((a, b) => rank(a) - rank(b));
}

/** Set which rules draw and which tile files are read, from the layers on `map`. */
function applyVisibility(map) {
  const featureViews = new Map(), labelViews = new Map();
  vectorGroups.forEach(g => {
    g.on = map.hasLayer(g.owner);
    g.labels.forEach(r => { r.visible = g.on; });
    if (!g.on) return;                  // only read tiles for layers that are on
    if (g.paint.length) featureViews.set(g.source, g.views.get(''));
    if (g.labels.length) labelViews.set(g.source, g.views.get(''));
  });
  featureLayer.views = featureViews;
  labelLayer.views = labelViews;
}

/** A layer was switched on or off (or fonts loaded): redraw features and labels. */
function refreshVectors() {
  if (!featureLayer || !featureLayer._map) return;
  applyVisibility(featureLayer._map);
  featureLayer.rerenderTiles();
  labelLayer.clearLayout();
  labelLayer.rerenderTiles();
}

/** Redraw features only (a style changed, e.g. road casing switched). */
function redrawVectors() {
  if (featureLayer && featureLayer._map) featureLayer.rerenderTiles();
}

/**
 * Build the two protomaps layers and add them to the map. Call once, after
 * every vectorLayer() exists.
 * @param {L.Map} map
 * @param {Array} paintOrder     stand-in layers, drawn bottom → top
 * @param {Array} labelPriority  stand-in layers, most important labels first;
 *                               a label is only drawn where it doesn't
 *                               collide with one placed before it
 */
function createVectorLayers(map, paintOrder, labelPriority) {
  const common = { sources: {}, attribution: '', keepBuffer: 1 };
  featureLayer = protomapsL.leafletLayer(Object.assign({}, common, {
    pane: VECTOR_PANE, paintRules: groupsIn(paintOrder).flatMap(g => g.paint), labelRules: []
  }));
  labelLayer = protomapsL.leafletLayer(Object.assign({}, common, {
    pane: LABEL_PANE, paintRules: [], labelRules: groupsIn(labelPriority).flatMap(g => g.labels)
  }));
  applyVisibility(map);
  featureLayer.addTo(map);
  labelLayer.addTo(map);
}
