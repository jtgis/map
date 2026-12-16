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
   white halo ("mask") around them. All labels draw in one pane above every
   map layer (vectorLayer() below), so features never cover them.

   Provides: SANS, SERIF, MAP_FONTS, label(), vectorLayer(), loadMapFonts()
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

/* ── Labels on top ──────────────────────────────────────────────────────────
   protomaps-leaflet draws a layer's labels on the same canvas as its
   features, in the layer's own pane, so labels of a low layer (water,
   counties, railway) would be covered by the layers above it (roads,
   buildings). vectorLayer() therefore splits a layer in two: the features
   stay in their pane, and the labels are drawn by a companion layer in
   LABEL_PANE, above every map layer. Both share one tile cache (`views`),
   and the companion is added and removed with its layer, so the layer
   control and legend still deal with one layer. */

const LABEL_PANE = 'labelsP';     // created in layers.js (see PANES)
const LABEL_LAYERS = [];          // every layer drawing labels, for loadMapFonts()

/**
 * Create a protomaps layer whose labels draw in LABEL_PANE.
 * @param {object} options  protomaps leafletLayer options (paintRules,
 *                          labelRules, pane, minZoom, opacity, ...)
 * @param {object} [views]  shared tile views (see sharedTiles in hosted.js)
 * @returns the feature layer; add/remove it as usual
 */
function vectorLayer(options, views) {
  const make = o => {
    const l = protomapsL.leafletLayer(o);
    if (views) l.views = views;     // internal field of protomaps-leaflet 5.1.0
    return l;
  };
  const paintRules = options.paintRules || [], labelRules = options.labelRules || [];
  if (!labelRules.length) return make(options);
  // labels only (e.g. place names): one layer, straight into the label pane
  if (!paintRules.length) {
    const only = make(Object.assign({}, options, { pane: LABEL_PANE }));
    LABEL_LAYERS.push(only);
    return only;
  }
  const layer = make(Object.assign({}, options, { labelRules: [] }));
  // full opacity: a layer's opacity is for its features, not its text
  const labels = make(Object.assign({}, options, { paintRules: [], pane: LABEL_PANE, opacity: 1 }));
  layer.on('add', e => e.target._map.addLayer(labels));
  layer.on('remove', () => labels.remove());
  layer.labels = labels;
  LABEL_LAYERS.push(labels);
  return layer;
}

/**
 * Load the map fonts, then lay out every label layer again, so labels drawn
 * with fallback fonts are redrawn with the right ones. Does nothing if the
 * fonts are already loaded (e.g. from the browser cache).
 */
function loadMapFonts() {
  if (!document.fonts) return;
  if (MAP_FONTS.every(f => document.fonts.check(f))) return;
  Promise.all(MAP_FONTS.map(f => document.fonts.load(f))).then(() => {
    LABEL_LAYERS.forEach(layer => { layer.clearLayout(); layer.redraw(); });
  }, () => {});
}
