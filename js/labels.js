/* ==========================================================================
   nbmap — label typography and highway shields (shared by roads.js, hosted.js)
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
   white halo ("mask") around them.

   Highway shields follow New Brunswick's route markers: the outline of the
   province, green for arterial routes (1–99), blue for collector routes
   (100–199) and black for local routes (200+), with the route number in
   white. Route 2, New Brunswick's section of the Trans-Canada Highway,
   carries the national green shield with a white maple leaf.

   Provides: SANS, SERIF, MAP_FONTS, label(), RouteShield, loadMapFonts()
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
 * Load the map fonts, then call `redraw` so labels drawn with fallback fonts
 * are laid out again with the right ones. Does nothing extra if the fonts
 * are already loaded (e.g. from the browser cache).
 */
function loadMapFonts(redraw) {
  if (!document.fonts) return;
  if (MAP_FONTS.every(f => document.fonts.check(f))) return;
  Promise.all(MAP_FONTS.map(f => document.fonts.load(f))).then(redraw, () => {});
}

/* ── Highway shields ─────────────────────────────────────────────────────── */

/** Stylised outline of New Brunswick (x, y in 0–1, y down), as on NB route markers. */
const NB_OUTLINE = [[0, 0.27], [0.13, 0.05], [0.5, 0], [0.63, 0.17], [0.82, 0.1], [0.79, 0.3],
  [0.74, 0.42], [0.8, 0.55], [0.95, 0.66], [0.85, 0.76], [0.81, 0.81], [0.5, 0.99], [0.32, 0.96],
  [0.24, 0.79], [0.24, 0.33]];

/** Maple leaf from the Flag of Canada (SVG path; leaf spans x ±2015, y -2160…2030). */
const MAPLE_LEAF = new Path2D('m-90 2030 45-863a95 95 0 0 0-111-98l-859 151 116-320a65 65 0 0 0-20-73l-941-762 212-99a65 65 0 0 0 34-79l-186-572 542 115a65 65 0 0 0 73-38l105-247 423 454a65 65 0 0 0 111-57l-204-1052 327 189a65 65 0 0 0 91-27l332-652 332 652a65 65 0 0 0 91 27l327-189-204 1052a65 65 0 0 0 111 57l423-454 105 247a65 65 0 0 0 73 38l542-115-186 572a65 65 0 0 0 34 79l212 99-941 762a65 65 0 0 0-20 73l116 320-859-151a95 95 0 0 0-111 98l45 863z');

const SHIELD_COLOR = {
  tch: '#00674e',          // Trans-Canada green
  arterial: '#00674e',     // routes 1–99
  collector: '#1d4f91',    // routes 100–199
  local: '#1a1a1a'         // routes 200+
};
const TRANS_CANADA = new Set(['2']);

function shieldKind(ref) {
  if (TRANS_CANADA.has(ref)) return 'tch';
  const n = parseInt(ref, 10);
  return n < 100 ? 'arterial' : n < 200 ? 'collector' : 'local';
}

/** Shield size in px for a route number: [width, height]. */
function shieldSize(kind, ref) {
  if (kind === 'tch') return [18, 20];
  return ref.length > 2 ? [27, 22] : [23, 20];
}

/** Draw a shield centred on (0, 0). */
function drawShield(ctx, kind, ref) {
  const [w, h] = shieldSize(kind, ref);
  ctx.save();
  ctx.translate(-w / 2, -h / 2);
  ctx.lineJoin = 'round';
  if (kind === 'tch') {
    // green rounded panel, white border, white maple leaf, green number on the leaf
    const r = 3.5;
    ctx.beginPath();
    ctx.roundRect(0.75, 0.75, w - 1.5, h - 1.5, r);
    ctx.fillStyle = SHIELD_COLOR.tch;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.save();
    const s = (w - 4) / 4030;
    ctx.translate(w / 2, h / 2 + 0.5);
    ctx.scale(s, s);
    ctx.fillStyle = '#fff';
    ctx.fill(MAPLE_LEAF);
    ctx.restore();
    ctx.fillStyle = SHIELD_COLOR.tch;
    ctx.font = `700 8px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ref, w / 2, h / 2 + 1.5);
  } else {
    // province outline in the series colour with a white edge, white number
    ctx.beginPath();
    NB_OUTLINE.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x * w, y * h));
    ctx.closePath();
    ctx.fillStyle = SHIELD_COLOR[kind];
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${ref.length > 2 ? 8.5 : 9.5}px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ref, w * 0.52, h * 0.6);
  }
  ctx.restore();
}

/** Point halfway along a line (canvas points), where a shield sits. */
function lineMidpoint(line) {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += line[i].dist(line[i - 1]);
  let half = total / 2;
  for (let i = 1; i < line.length; i++) {
    const d = line[i].dist(line[i - 1]);
    if (half <= d && d > 0) {
      const t = half / d;
      return { x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t };
    }
    half -= d;
  }
  return line[0];
}

/**
 * protomaps label symbolizer drawing a route shield for the feature's `ref`
 * at the middle of the road segment. Same interface as protomaps' own
 * ShieldSymbolizer (place() returns the label's anchor, bounding box and
 * draw callback).
 */
class RouteShield {
  place(layout, geom, feature) {
    const ref = feature.props.ref && String(feature.props.ref);
    if (!ref || !geom[0] || !geom[0].length) return undefined;
    const kind = shieldKind(ref);
    const [w, h] = shieldSize(kind, ref);
    const mid = lineMidpoint(geom[0]);
    const anchor = geom[0][0].constructor ? new geom[0][0].constructor(mid.x, mid.y) : mid;
    const bbox = { minX: mid.x - w / 2, minY: mid.y - h / 2, maxX: mid.x + w / 2, maxY: mid.y + h / 2 };
    return [{ anchor, bboxes: [bbox], draw: ctx => drawShield(ctx, kind, ref) }];
  }
}
