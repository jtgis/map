/* ==========================================================================
   nbmap — map setup and data layers
   --------------------------------------------------------------------------
   Creates the Leaflet map and every data layer, then the layer control with
   inline legend swatches.

   How the layers work
   -------------------
   Three kinds of layer:
   * Hosted vector tiles (roads, hydrography, parks, boundaries, railway,
     place names): copied monthly into data/*.pmtiles on this site and drawn
     in the browser. Styled in js/roads.js and js/hosted.js.
   * ArcGIS MapServer "dynamic" layers (contours, parcels, buildings): on
     every pan/zoom the server renders one transparent image for the whole
     view. Their look is set here, not on the server, through `dynamicLayers`
     (a renderer + optional filter per sublayer), built with the helpers below
     (sfs, sls, simple, dl).
   * Image/tile services used as they are (imagery, hillshade, land cover,
     hiking trails).

   Draw order is controlled with Leaflet panes (see PANES): a higher z-index
   draws on top; every vector-layer label draws in the top pane, labelsP.
   Within ONE dynamicLayers request, the FIRST entry draws on top.

   Scale ranges: each sublayer keeps the scale range set on the server; GeoNB
   IGNORES minScale/maxScale sent in dynamicLayers, so per-zoom visibility is
   done in the browser (the layer's minZoom option). Label classes'
   minScale/maxScale DO work.
   Zoom ↔ scale (Web Mercator, 96 dpi): scale ≈ 591,657,528 / 2^zoom
     z9 ≈ 1,155,581   z10 ≈ 577,791   z11 ≈ 288,895   z12 ≈ 144,448
     z13 ≈ 72,224     z14 ≈ 36,112    z15 ≈ 18,056    z16 ≈ 9,028
   GeoNB services are in NB Stereographic, where the true scale at NB's
   latitude is about 0.7 × the figure above.

   Performance notes
   -----------------
   * exportMode() requests images directly (f=image, one round trip) and only
     falls back to f=json (two round trips, but POSTed) when a layer's style
     JSON is too long for a GET URL: GeoNB rejects query strings over ~7.7 KB.
     f=image also avoids GeoNB's temporary "arcgisoutput" image files, which
     intermittently answer 400.
   * Roads, hydrography, parks, boundaries, railway and place names are
     vector tiles from this site, drawn in the browser (roads.js, hosted.js).
   * Esri imagery is always the background around New Brunswick. A small
     static outline (data/nb-outline.geojson, ~120 KB) covers it inside NB
     (unless Esri Imagery is on) and clips Land Cover.
   ========================================================================== */

/* ── Map ─────────────────────────────────────────────────────────────────── */
/** Plain map colour inside New Brunswick (same as #map's background in style.css). */
const MAP_BACKGROUND = '#f0f0f0';

const map = L.map('map', {
  center: [46.5, -66.5],          // centre of New Brunswick
  zoom: 8,
  minZoom: 2,
  maxZoom: 19,
  attributionControl: false        // credits live in the "i" panel instead
});

/** Rough bounding box of New Brunswick, used to limit tile requests. */
const NB_BOUNDS = L.latLngBounds([44.5, -69.2], [48.1, -63.7]);

/* ── Panes: draw order (higher z-index = drawn on top) ───────────────────── */
const PANES = {
  imageryP: 198,
  nbFillP: 199,       // covers the imagery inside NB (unless Esri Imagery is on)
  hillshadeP: 200, landcoverP: 201,
  contoursP: 203,
  vectorP: 245,       // every vector layer's features (js/vector.js): parks,
                      // crown land, water, boundaries, railway, roads
  parcelsP: 250, trailsP: 252, buildingsP: 255,
  labelsP: 300        // every vector-layer label (js/vector.js), above all map layers
};
Object.entries(PANES).forEach(([name, z]) => {
  map.createPane(name).style.zIndex = z;
});
map.getPane('hillshadeP').style.mixBlendMode = 'multiply';  // shade, don't cover
map.getPane('imageryP').style.opacity = '0.8';

/* ==========================================================================
   ArcGIS REST JSON helpers
   Colours are [r, g, b, alpha 0-255]. Widths are in points.
   ========================================================================== */

/** Simple fill symbol (polygons). */
function sfs(color, outline, style) {
  const s = { type: 'esriSFS', style: style || 'esriSFSSolid', color };
  if (outline) s.outline = outline;
  return s;
}
/** Simple line symbol. */
function sls(color, width, style) {
  return { type: 'esriSLS', style: style || 'esriSLSSolid', color, width };
}
/** Simple renderer: one symbol for every feature. */
function simple(symbol) {
  return { type: 'simple', symbol };
}
/**
 * One entry of a `dynamicLayers` array.
 * @param {number} sourceId  sublayer id in the map service
 * @param {object} renderer  drawingInfo renderer (simple())
 * @param {object} [opts]
 * @param {number} [opts.id]         unique id inside this request; defaults to sourceId.
 *                                   Needed when the same sublayer is drawn twice.
 * @param {string} [opts.def]        definitionExpression (SQL filter)
 */
function dl(sourceId, renderer, opts = {}) {
  const d = {
    id: opts.id != null ? opts.id : sourceId,
    source: { type: 'mapLayer', mapLayerId: sourceId },
    drawingInfo: { renderer }
  };
  if (opts.def) d.definitionExpression = opts.def;
  return d;
}

/**
 * Pick how esri-leaflet should request a dynamic layer's image.
 * 'image' = the export URL is the image (1 request); used when the URL stays
 * well under GeoNB's ~8 KB GET limit. 'json' = ask for JSON first (POSTed by
 * esri-leaflet when long), then download the image it points to.
 */
function exportMode(dynamicLayers) {
  return encodeURIComponent(JSON.stringify(dynamicLayers)).length < 7000 ? 'image' : 'json';
}

/**
 * Shorthand for an ArcGIS dynamic map layer with server-side styling.
 * dynamicLayers is passed pre-serialised: in f=image mode esri-leaflet would
 * otherwise put "[object Object]" in the URL (in f=json mode a string is
 * passed through unchanged).
 */
function styledMapLayer(url, dynamicLayers, options) {
  const layer = L.esri.dynamicMapLayer(Object.assign({
    url, dynamicLayers: JSON.stringify(dynamicLayers), f: exportMode(dynamicLayers), format: 'png32'
  }, options));
  // In f=json mode GeoNB answers with an http:// image link, which is mixed
  // content on the https site. Load it over https instead. (_renderImage is
  // esri-leaflet's internal hook that displays the exported image.)
  const renderImage = layer._renderImage;
  layer._renderImage = function (src, ...rest) {
    return renderImage.call(this, typeof src === 'string' ? src.replace(/^http:\/\//, 'https://') : src, ...rest);
  };
  return layer;
}

/* ── Service URLs ────────────────────────────────────────────────────────── */
const GEONB = 'https://geonb.snb.ca/arcgis/rest/services/';
const ERD = 'https://gis-erd-der.gnb.ca/server/rest/services/';

/* ==========================================================================
   LAYERS  (bottom → top)
   ========================================================================== */

/* ── New Brunswick outline ──────────────────────────────────────────────────
   A simplified provincial outline (data/nb-outline.geojson, ~120 KB) marks
   where the map's own layers end: it covers the imagery inside NB and clips
   Land Cover. Rings are [lat, lng] for Leaflet. */
const nbOutline = fetch('data/nb-outline.geojson')
  .then(r => r.json())
  .then(f => f.geometry.coordinates.map(poly => poly.map(ring => ring.map(([x, y]) => [y, x]))));
nbOutline.catch(err => console.error('NB outline failed to load:', err));

/* ── Esri World Imagery ─────────────────────────────────────────────────────
   Always on, as the background around New Brunswick. Inside NB a plain fill
   in the map's background colour covers it, unless "Esri Imagery" is on in
   the layer control: that toggle (`imagery`) just removes the fill, so the
   imagery shows in NB at the bottom of the layer stack as before.
   Plain XYZ tiles: avoids the deprecated L.esri.basemapLayer, its console
   warning and its extra attribution metadata request. */
const imageryTiles = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  { pane: 'imageryP', maxZoom: 19, maxNativeZoom: 19 }
);
const nbFill = L.layerGroup().addTo(map);
nbOutline.then(rings => {
  nbFill.addLayer(L.polygon(rings, {
    pane: 'nbFillP', renderer: L.svg({ pane: 'nbFillP', padding: 1 }),   // padding: stays covered while dragging
    fillColor: MAP_BACKGROUND, fillOpacity: 1, stroke: false, interactive: false
  }));
}).finally(() => imageryTiles.addTo(map));   // only once NB is covered, so it doesn't flash
const imagery = L.layerGroup();               // the layer-control toggle (off by default)
imagery.on('add', () => map.removeLayer(nbFill));
imagery.on('remove', () => map.addLayer(nbFill));

/**
 * A server-rendered image of the current view, clipped to New Brunswick.
 * Drawn as an SVG <image> inside Leaflet's SVG renderer, with the NB outline
 * as its clip path, so it pans and zooms with the map and needs no mask
 * (a mask would also hide the imagery around the province).
 * @param {function} urlFor  (bbox in EPSG:3857 [xmin, ymin, xmax, ymax],
 *                           width, height) → image URL
 * @param {object} options   { pane, opacity }
 */
const ClippedImageLayer = L.Layer.extend({
  initialize(urlFor, options) {
    this._urlFor = urlFor;
    L.setOptions(this, options);
    this._images = [];
  },
  onAdd(map) {
    nbOutline.then(rings => {
      if (this._map !== map) return;          // removed before the outline loaded
      if (!this._renderer) this._renderer = L.svg({ pane: this.options.pane, padding: 0.5 });
      // the outline as an invisible path, used by a <clipPath> in the same SVG
      this._clip = L.polygon(rings, { renderer: this._renderer, stroke: false, fill: false, interactive: false });
      map.addLayer(this._clip);
      const svg = this._renderer._container, ns = 'http://www.w3.org/2000/svg';
      this._clipId = 'clip-' + L.stamp(this);
      this._clip._path.id = this._clipId + '-path';
      if (!svg.querySelector('#' + this._clipId)) {
        const defs = document.createElementNS(ns, 'defs'), clip = document.createElementNS(ns, 'clipPath');
        const use = document.createElementNS(ns, 'use');
        clip.id = this._clipId;
        use.setAttribute('href', '#' + this._clipId + '-path');
        clip.appendChild(use); defs.appendChild(clip); svg.insertBefore(defs, svg.firstChild);
      }
      this._renderer.on('update', this._position, this);   // after Leaflet re-projects on zoom
      this._request();
    });
  },
  onRemove(map) {
    if (this._clip) map.removeLayer(this._clip);
    if (this._renderer) this._renderer.off('update', this._position, this);
    this._images.forEach(img => img.el.remove());
    this._images = [];
  },
  getEvents() { return { moveend: this._request }; },

  /** URL of the image for a bbox (EPSG:3857) and size in pixels; also used by export.js. */
  imageUrl(bbox, w, h) { return this._urlFor(bbox, w, h); },

  /** Ask for an image of the current view; it replaces the old one once loaded. */
  _request() {
    if (!this._clip) return;
    const map = this._map, size = map.getSize(), bounds = map.getBounds();
    const sw = map.options.crs.project(bounds.getSouthWest()), ne = map.options.crs.project(bounds.getNorthEast());
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    const img = { el, bounds };
    el.setAttribute('preserveAspectRatio', 'none');
    el.setAttribute('opacity', this.options.opacity == null ? 1 : this.options.opacity);
    el.setAttribute('clip-path', `url(#${this._clipId})`);
    el.addEventListener('load', () => {
      if (!this._images.includes(img)) return;
      this._images = this._images.filter(i => i === img || (i.el.remove(), false));
    });
    el.setAttribute('href', this.imageUrl([sw.x, sw.y, ne.x, ne.y], size.x, size.y));
    this._images.push(img);
    this._place(img);
    this._renderer._rootGroup.appendChild(el);
  },
  _place(img) {
    const nw = this._map.latLngToLayerPoint(img.bounds.getNorthWest());
    const se = this._map.latLngToLayerPoint(img.bounds.getSouthEast());
    img.el.setAttribute('x', nw.x); img.el.setAttribute('y', nw.y);
    img.el.setAttribute('width', se.x - nw.x); img.el.setAttribute('height', se.y - nw.y);
  },
  _position() { this._images.forEach(img => this._place(img)); }
});

/* ── LiDAR hillshade (GNB ERD ImageServer) ──────────────────────────────── */
const hillshade = L.esri.imageMapLayer({
  url: ERD + 'LidarProducts/Hillshade_45/ImageServer',
  opacity: 0.2, pane: 'hillshadeP', format: 'jpgpng'
}).addTo(map);

/* ── Land cover (NRCan, 2010) clipped to New Brunswick ──────────────────────
   NRCan's layer covers all of Canada; it is drawn clipped to the NB outline
   (ClippedImageLayer above). */
const LAND_COVER = 'https://geoappext.nrcan.gc.ca/arcgis/rest/services/FGP/LandCover_EN/MapServer';
const landCover = new ClippedImageLayer((bbox, w, h) => LAND_COVER + '/export?' + new URLSearchParams({
  bbox: bbox.join(','), bboxSR: 3857, imageSR: 3857, size: w + ',' + h, dpi: 96,
  format: 'png32', transparent: true, layers: 'show:0', f: 'image'
}), { pane: 'landcoverP', opacity: 0.15 });
landCover.addTo(map);

/* ── Layers hosted as vector tiles on this site ─────────────────────────────
   Hydrography, crown land, parks, counties, parishes, railway and place
   names are copied monthly from their services into data/base.pmtiles and
   data/hydro.pmtiles and drawn in the browser — see js/hosted.js. */
const {
  hydro, crownLand, wildlife, nationalParks, provincialParks: parks, cityParks,
  counties, parishes, railway, placeNames
} = createHostedLayers();
[hydro, crownLand, wildlife, nationalParks, parks, cityParks, counties, parishes, railway, placeNames]
  .forEach(layer => layer.addTo(map));

/* ── Contours (z14+, off by default: turn on in the layer control) ──────────
   Drawn under the vector layers (all vector features share one pane).
   Sublayer 0 = 50 m contours (heavier), 1 = 10 m contours (finer).
   Server scale ranges: 0 → 1:150,000–1:50,000, 1 → below 1:50,000, so at
   the zooms where this layer is on (z14+) the server only draws the 10 m set. */
const contours = styledMapLayer(GEONB + 'GeoNB_SNB_Contours/MapServer', [
  dl(0, simple(sls([140, 95, 45, 255], 1.2))),
  dl(1, simple(sls([165, 125, 75, 255], 0.6)))
], { pane: 'contoursP', opacity: 0.75, format: 'png8', minZoom: 14 });

/* ── Roads (NB Road Network) ────────────────────────────────────────────────
   Drawn in the browser from pre-built vector tiles hosted on this site
   (data/roads.pmtiles) — see js/roads.js. "Road Casing" is drawn by the
   same layer; its layer-control entry just switches it on and off. */
const { roads, casing: roadCasing } = createRoadLayers();
roads.addTo(map);
roadCasing.addTo(map);

/* ── Drawing the vector layers ──────────────────────────────────────────────
   The hosted layers and roads above are drawn together by two layers
   (js/vector.js): one for every feature, bottom → top in this order, and one
   for every label, above all map layers, placed in this priority order.
   Labels are drawn on canvas, which can't wait for web fonts: once the
   label fonts (fonts/) have loaded, they are laid out again. */
createVectorLayers(map,
  [crownLand, wildlife, nationalParks, parks, cityParks, hydro, counties, parishes, railway, roads],
  [placeNames, roads, counties, hydro, parishes, railway]);
loadMapFonts();

/* ── Parcels (z15+) ─────────────────────────────────────────────────────────
   Click a parcel for its property assessment information (js/property.js). */
const parcels = styledMapLayer(GEONB + 'GeoNB_SNB_Parcels/MapServer', [
  dl(0, simple(sfs([0, 0, 0, 0], sls([178, 178, 178, 255], 0.5))))
], { pane: 'parcelsP', minZoom: 15 }).addTo(map);

/* ── Hiking trails (Waymarked Trails raster tiles, z14+) ────────────────── */
const hikingTrails = L.tileLayer('https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', {
  pane: 'trailsP', opacity: 0.7, minZoom: 14, maxZoom: 18, bounds: NB_BOUNDS
}).addTo(map);

/* ── Buildings (z16+) ───────────────────────────────────────────────────── */
const buildings = styledMapLayer(GEONB + 'GeoNB_SNB_Buildings/MapServer', [
  dl(0, simple(sfs([160, 110, 70, 100], sls([130, 85, 50, 160], 0.4))))
], { pane: 'buildingsP', minZoom: 16, format: 'png24' }).addTo(map);

/* ==========================================================================
   LAYER CONTROL + LEGEND
   Each entry: [label, layer, legend]. The legend swatch is part of the label
   HTML, so it survives the control re-rendering (no observers needed).
   legend: { swatch: fill, border } | { line: colour, style: 'dashed'|'thin' } | { text: true }
   ========================================================================== */
const OVERLAYS = [
  ['Esri Imagery',     imagery,       { swatch: '#667', border: '#444' }],
  ['Hillshade',        hillshade,     { swatch: '#c8c0b8', border: '#999' }],
  ['Land Cover',       landCover,     { swatch: '#8db360', border: '#6a9a40' }],
  ['Hydrography',      hydro,         { swatch: '#78a5cd', border: '#5a8ab8' }],
  ['Crown Land',       crownLand,     { swatch: '#8cbe6e', border: '#6a9a4e' }],
  ['Wildlife Refuges', wildlife,      { swatch: '#4c7300', border: '#385a00' }],
  ['National Parks',   nationalParks, { swatch: '#385a00', border: '#284600' }],
  ['Provincial Parks', parks,         { swatch: '#4c7300', border: '#385a00' }],
  ['City Parks',       cityParks,     { swatch: '#90c75e', border: '#64a03c' }],
  ['Counties',         counties,      { line: '#64412d' }],
  ['Parishes',         parishes,      { line: '#826450', style: 'dashed' }],
  ['Contours',         contours,      { line: '#a57d4b' }],
  ['Railway',          railway,       { line: '#323232' }],
  ['Road Casing',      roadCasing,    { line: '#b2b2b2' }],
  ['Roads',            roads,         { line: '#e64c00' }],
  ['Parcels (click for property info)', parcels, { line: '#b2b2b2', style: 'thin' }],
  ['Buildings',        buildings,     { swatch: '#a06e46', border: '#825532' }],
  ['Hiking Trails',    hikingTrails,  { line: '#e63946', style: 'dashed' }],
  ['Place Names',      placeNames,    { text: true }]
];

/** Build "<swatch> Name" HTML for the layer control. */
function legendLabel(name, legend) {
  let swatch = '';
  if (legend.swatch) {
    swatch = `<span class="legend-swatch" style="background:${legend.swatch};border-color:${legend.border}"></span>`;
  } else if (legend.line) {
    const bg = legend.style === 'dashed'
      ? `repeating-linear-gradient(90deg,${legend.line} 0 4px,transparent 4px 7px)`
      : legend.line;
    swatch = `<span class="legend-line${legend.style === 'thin' ? ' thin' : ''}" style="background:${bg}"></span>`;
  } else if (legend.text) {
    swatch = '<span class="legend-text">Aa</span>';
  }
  return swatch + name;
}

L.control.layers(
  null,
  Object.fromEntries(OVERLAYS.map(([name, layer, legend]) => [legendLabel(name, legend), layer])),
  { collapsed: true }
).addTo(map);

L.control.scale({ imperial: true, metric: true }).addTo(map);
