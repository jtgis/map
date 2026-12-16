/* ==========================================================================
   nbmap — label typography (shared by roads.js and hosted.js)
   --------------------------------------------------------------------------
   Typefaces (self-hosted in fonts/, SIL Open Font License):
     Source Sans 3   upright sans for settlements, roads, railway and other
                     man-made features; italic sans for parks
     Source Serif 4  italic serif for water and landforms, spaced serif
                     capitals for counties and parishes — the traditional
                     cartographic conventions

   Colour carries the meaning (blue = water, brown = terrain and boundaries,
   green = parks, near-black = places), and every text colour is dark enough
   to read directly on the light map and its tinted fills, so labels need no
   white halo ("mask") around them. All labels draw in one layer above every
   map layer (vectorLayer() below), so features never cover them and labels
   of different layers don't overlap.

   Provides: SANS, SERIF, MAP_FONTS, label(), vectorLayer(), createLabelLayer(),
             loadMapFonts()
   ========================================================================== */

const SANS = '"Source Sans 3", "Segoe UI", Arial, sans-serif';
const SERIF = '"Source Serif 4", Georgia, "Times New Roman", serif';

/** Font faces to load before labels are laid out (canvas text can't wait for them). */
const MAP_FONTS = [
  `400 12px ${SANS}`, `600 12px ${SANS}`, `700 12px ${SANS}`, `italic 400 12px ${SANS}`,
  `italic 400 12px ${SERIF}`, `italic 600 12px ${SERIF}`, `600 12px ${SERIF}`
];

/**
 * Text options for a protomaps text symbolizer.
 * @param {object} o  { font: SANS|SERIF, size (px), weight, italic, color,
 *                      caps (upper case), spacing (letter spacing, px) }
 */
function label(o) {
  return {
    labelProps: o.labelProps || ['name'],
    fontFamily: o.font || SANS,
    fontSize: o.size || 11,
    fontWeight: o.weight || 400,
    fontStyle: o.italic ? 'italic' : undefined,
    fill: o.color || '#333',
    textTransform: o.caps ? 'uppercase' : undefined,
    letterSpacing: o.spacing || 0,
    maxLineChars: o.maxLineChars || 40     // don't wrap names onto several lines
  };
}

/* ── One label layer, on top ────────────────────────────────────────────────
   protomaps-leaflet draws a layer's labels on the same canvas as its
   features, in the layer's own pane, and only keeps labels apart from
   other labels of the SAME layer. So every label is drawn instead by one
   shared label layer in LABEL_PANE, above all map layers: features never
   cover a label, and labels from different layers (a route shield and a
   town name, say) make room for each other.

   vectorLayer() creates each map layer with its features only and hands
   its label rules to the label layer, which reads the same tiles (shared
   `views`, no extra downloads). A layer's labels show only while the layer
   is on the map. createLabelLayer() builds the label layer once every map
   layer exists; its argument sets which layer's labels win placement. */

const LABEL_PANE = 'labelsP';     // created in layers.js (see PANES)
const labelGroups = [];           // { owner, source, views, rules } per layer
let labelLayer = null;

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
 * Create a map layer drawn with protomaps-leaflet. Its features draw in its
 * own pane; its labels (options.labelRules) go to the shared label layer.
 * @param {object} options  protomaps leafletLayer options (paintRules,
 *                          labelRules, pane, minZoom, opacity, ...)
 * @param {Map}    views    tile views, from protomapsL.sourcesToViews(),
 *                          shared with any other layer on the same file
 * @param {string} source   name of the tile file, e.g. 'roads'
 * @returns a Leaflet layer to add, remove and list in the layer control
 *          (an empty layer group when the layer has only labels)
 */
function vectorLayer(options, views, source) {
  const paintRules = options.paintRules || [], labelRules = options.labelRules || [];
  let layer;
  if (paintRules.length) {
    layer = protomapsL.leafletLayer(Object.assign({}, options, { labelRules: [] }));
    layer.views = views;              // internal field of protomaps-leaflet 5.1.0
  } else {
    layer = L.layerGroup([], { attribution: options.attribution });
  }
  if (labelRules.length) {
    const prefix = labelGroups.length + ':';
    labelGroups.push({
      owner: layer, source, views,
      rules: labelRules.map(r => Object.assign({}, r, {
        dataSource: source, symbolizer: new LayerKeyed(r.symbolizer, prefix)
      }))
    });
    layer.on('add remove', refreshLabels);
  }
  return layer;
}

/** Show the labels of the layers that are on the map, and lay them out again. */
function refreshLabels() {
  if (!labelLayer || !labelLayer._map) return;
  const map = labelLayer._map, views = new Map();
  labelGroups.forEach(g => {
    const on = map.hasLayer(g.owner);
    g.rules.forEach(r => { r.visible = on; });
    if (on) views.set(g.source, g.views.get(''));   // only read tiles for layers that are on
  });
  labelLayer.views = views;
  labelLayer.clearLayout();
  labelLayer.redraw();
}

/**
 * Create the label layer and add it to the map. Call once, after every
 * vectorLayer() exists.
 * @param {L.Map}   map
 * @param {Array}   priority  map layers, most important labels first; a
 *                            label is only drawn where it doesn't collide
 *                            with one placed before it
 */
function createLabelLayer(map, priority) {
  const rank = g => { const i = priority.indexOf(g.owner); return i < 0 ? priority.length : i; };
  const groups = labelGroups.slice().sort((a, b) => rank(a) - rank(b));
  labelLayer = protomapsL.leafletLayer({
    sources: {}, attribution: '', pane: LABEL_PANE,
    paintRules: [], labelRules: groups.flatMap(g => g.rules)
  });
  labelLayer.addTo(map);
  refreshLabels();
  return labelLayer;
}

/**
 * Load the map fonts, then lay out every label layer again, so labels drawn
 * with fallback fonts are redrawn with the right ones. Does nothing if the
 * fonts are already loaded (e.g. from the browser cache).
 */
function loadMapFonts() {
  if (!document.fonts) return;
  if (MAP_FONTS.every(f => document.fonts.check(f))) return;
  Promise.all(MAP_FONTS.map(f => document.fonts.load(f))).then(refreshLabels, () => {});
}
