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
   map layer (js/vector.js), so features never cover them and labels of
   different layers don't overlap.

   Provides: SANS, SERIF, MAP_FONTS, label(), loadMapFonts()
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

/**
 * Load the map fonts, then lay out every label layer again, so labels drawn
 * with fallback fonts are redrawn with the right ones. Does nothing if the
 * fonts are already loaded (e.g. from the browser cache).
 */
function loadMapFonts() {
  if (!document.fonts) return;
  if (MAP_FONTS.every(f => document.fonts.check(f))) return;
  Promise.all(MAP_FONTS.map(f => document.fonts.load(f))).then(refreshVectors, () => {});
}
