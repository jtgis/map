/* ==========================================================================
   nbmap — map setup and data layers
   --------------------------------------------------------------------------
   Creates the Leaflet map and every data layer, then the layer control with
   inline legend swatches.

   How the layers work
   -------------------
   Most layers are ArcGIS MapServer "dynamic" layers: on every pan/zoom the
   server renders one transparent image for the whole view. Their look is set
   here, not on the server, through `dynamicLayers` (a renderer + optional
   labels / filter / scale range per sublayer). The helper functions below
   (sfs, sls, sms, ts, dl, ...) build that ArcGIS REST JSON.

   Draw order is controlled with Leaflet panes (see PANES): a higher z-index
   draws on top. Within ONE dynamicLayers request, the FIRST entry draws on top.

   Scale ranges: each sublayer keeps the scale range set on the server; GeoNB
   IGNORES minScale/maxScale sent in dynamicLayers, so per-zoom visibility is
   done in the browser (the layer's minZoom option, or swapping dynamicLayers
   on zoom as the roads layer does). Label classes' minScale/maxScale DO work.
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
   * The four road tiers are a single request (they used to be four).
   * Land Cover is clipped with a small static outline (data/nb-outline.geojson,
     ~120 KB) instead of downloading 13.5 MB of county polygons on every visit;
     the outline loads only when Land Cover is shown.
   ========================================================================== */

/* ── Map ─────────────────────────────────────────────────────────────────── */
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
  imageryP: 199,
  hillshadeP: 200, landcoverP: 201, lcMaskP: 202,
  crownlandP: 203, wildlifeP: 204, natparksP: 205,
  parksP: 206, localparksP: 207,
  hydroP: 210,
  countiesP: 230, contoursP: 235, railwayP: 238,
  casingP: 240, roadsP: 245,
  parcelsP: 250, trailsP: 252, buildingsP: 255,
  placenamesP: 260
};
Object.entries(PANES).forEach(([name, z]) => {
  map.createPane(name).style.zIndex = z;
});
map.getPane('hillshadeP').style.mixBlendMode = 'multiply';  // shade, don't cover
map.getPane('imageryP').style.opacity = '0.8';

/* ==========================================================================
   ArcGIS REST JSON helpers
   Colours are [r, g, b, alpha 0-255]. Widths / sizes are in points.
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
/** Simple marker symbol (points). */
function sms(color, size, style, outline) {
  const s = { type: 'esriSMS', style: style || 'esriSMSCircle', color, size };
  if (outline) s.outline = outline;
  return s;
}
/** Text symbol for labels. Font weight/style are left out when normal to keep URLs short. */
function ts(color, font, haloColor, haloSize) {
  const f = { family: font.family || 'Arial', size: font.size || 10 };
  if (font.weight) f.weight = font.weight;
  if (font.style) f.style = font.style;
  return { type: 'esriTS', color, haloColor, haloSize: haloSize || 0, font: f };
}
/** Simple renderer: one symbol for every feature. */
function simple(symbol) {
  return { type: 'simple', symbol };
}
/** Unique-value renderer on one field. `infos` is a list of [value, symbol]. */
function uniqueValue(field, defaultSymbol, infos) {
  return {
    type: 'uniqueValue', field1: field, defaultSymbol,
    uniqueValueInfos: infos.map(([value, symbol]) => ({ value, symbol }))
  };
}
/** A label class. `where` is an optional SQL filter, scales as described above. */
function label(expr, placement, symbol, minScale, maxScale, where) {
  const l = { labelExpression: expr, labelPlacement: placement, symbol, minScale, maxScale };
  if (where) l.where = where;
  return l;
}

/**
 * One entry of a `dynamicLayers` array.
 * @param {number} sourceId  sublayer id in the map service
 * @param {object} renderer  drawingInfo renderer (simple(), uniqueValue(), ...)
 * @param {object} [opts]
 * @param {number} [opts.id]         unique id inside this request; defaults to sourceId.
 *                                   Needed when the same sublayer is drawn twice.
 * @param {string} [opts.def]        definitionExpression (SQL filter)
 * @param {Array}  [opts.labels]     label classes (see label())
 */
function dl(sourceId, renderer, opts = {}) {
  const d = {
    id: opts.id != null ? opts.id : sourceId,
    source: { type: 'mapLayer', mapLayerId: sourceId },
    drawingInfo: { renderer }
  };
  if (opts.def) d.definitionExpression = opts.def;
  if (opts.labels) d.drawingInfo.labelingInfo = opts.labels;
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

/* ── Colour palette ──────────────────────────────────────────────────────── */
const C = {
  freeway:  [230, 76, 0, 255],
  arterial: [255, 170, 0, 255],
  numbered: [255, 231, 115, 255],
  white:    [255, 255, 255, 255],
  resource: [115, 76, 0, 255],
  grey:     [200, 200, 200, 255],
  ramp:     [220, 200, 160, 255],
  dim:      [220, 220, 220, 255],
  water:    [120, 165, 205, 255],
  park:     [76, 115, 0, 255],
  parkEdge: [56, 90, 0, 200],
  halo:     a => [255, 255, 255, a]
};

/* ==========================================================================
   LAYERS  (bottom → top)
   ========================================================================== */

/* ── Esri World Imagery (off by default) ────────────────────────────────────
   Plain XYZ tiles: avoids the deprecated L.esri.basemapLayer, its console
   warning and its extra attribution metadata request. */
const imagery = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  { pane: 'imageryP', maxZoom: 19, maxNativeZoom: 19 }
);

/* ── LiDAR hillshade (GNB ERD ImageServer) ──────────────────────────────── */
const hillshade = L.esri.imageMapLayer({
  url: ERD + 'LidarProducts/Hillshade_45/ImageServer',
  opacity: 0.2, pane: 'hillshadeP', format: 'jpgpng'
}).addTo(map);

/* ── Land cover (NRCan, 2010) clipped to New Brunswick ──────────────────────
   NRCan's layer covers all of Canada, so a "world minus NB" polygon in the
   same colour as the map background is drawn over it. The outline is a
   static file, fetched the first time Land Cover is turned on. Both pieces
   live in one layer group so the layer control toggles them together. */
const landCoverImage = L.esri.dynamicMapLayer({
  url: 'https://geoappext.nrcan.gc.ca/arcgis/rest/services/FGP/LandCover_EN/MapServer',
  layers: [0], opacity: 0.15, pane: 'landcoverP', format: 'png32', f: 'image'
});
const landCover = L.layerGroup([landCoverImage]);
let landCoverMaskRequested = false;
landCover.on('add', () => {
  if (landCoverMaskRequested) return;
  landCoverMaskRequested = true;
  fetch('data/nb-outline.geojson')
    .then(r => r.json())
    .then(feature => {
      // Outer ring = the whole world; each NB polygon becomes a hole in it.
      const world = [[-90, -180], [-90, 180], [90, 180], [90, -180]];
      const holes = feature.geometry.coordinates.map(poly => poly[0].map(([x, y]) => [y, x]));
      landCover.addLayer(L.polygon([world, ...holes], {
        pane: 'lcMaskP', fillColor: '#f0f0f0', fillOpacity: 1,
        stroke: false, interactive: false
      }));
    })
    .catch(err => console.error('Land cover mask failed to load:', err));
});
landCover.addTo(map);

/* ── Hydrography (NB Hydrographic Network) ──────────────────────────────── */
const hydro = styledMapLayer(GEONB + 'GeoNB_DNR_NBHN/MapServer', [
  dl(11, simple(sfs([110, 155, 195, 255], sls([110, 155, 195, 255], 0.4), 'esriSFSForwardDiagonal'))), // wetlands
  dl(13, simple(sfs(C.water))),        // water bodies
  dl(10, simple(sls(C.water, 1.2))),   // water courses
  dl(16, simple(sfs(C.water)))         // coastal features
], { pane: 'hydroP', opacity: 0.7 }).addTo(map);

/* ── Crown land ─────────────────────────────────────────────────────────── */
const crownLand = styledMapLayer(GEONB + 'GeoNB_DNR_Crown_Land/MapServer', [
  dl(3, simple(sfs([140, 190, 110, 255])))
], { pane: 'crownlandP', opacity: 0.3, minZoom: 10 }).addTo(map);

/* ── Wildlife refuges ───────────────────────────────────────────────────── */
const wildlife = styledMapLayer(ERD + 'OpenData/WildlifeRefuge/MapServer', [
  dl(0, simple(sfs(C.park, sls(C.parkEdge, 1.2))))
], { pane: 'wildlifeP', opacity: 0.6, minZoom: 10, format: 'png24' }).addTo(map);

/* ── National parks (NRCan Canada Lands; Fundy + Kouchibouguac) ─────────────
   Feature layer: geometry is downloaded and drawn in the browser.
   simplifyFactor/precision keep the download proportional to the zoom. */
const nationalParks = L.esri.featureLayer({
  url: 'https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/1',
  where: "jurisdiction = 'NB'", fields: ['OBJECTID'],
  pane: 'natparksP', minZoom: 10, simplifyFactor: 0.5, precision: 5,
  style: () => ({ fillColor: '#385a00', color: '#284600', weight: 1.4, fillOpacity: 0.6, opacity: 0.78 })
}).addTo(map);

/* ── Provincial parks ───────────────────────────────────────────────────── */
const parks = styledMapLayer(GEONB + 'GeoNB_DNR_ProvincialParks/MapServer', [
  dl(0, simple(sfs(C.park, sls(C.parkEdge, 1.4))))
], { pane: 'parksP', opacity: 0.6, minZoom: 10 }).addTo(map);

/* ── City parks (Fredericton, Moncton, Saint John open-data feature layers) ─ */
const cityParkStyle = () => ({ fillColor: '#90c75e', color: '#64a03c', weight: 0.6, fillOpacity: 0.55, opacity: 0.78 });
const cityPark = (url, oidField) => L.esri.featureLayer({
  url, fields: [oidField], pane: 'localparksP', minZoom: 13,
  simplifyFactor: 0.5, precision: 6, style: cityParkStyle
});
const cityParks = L.layerGroup([
  cityPark('https://services2.arcgis.com/iLWAxhpxafhOza2U/arcgis/rest/services/Park_Open_Space/FeatureServer/0', 'FID'),       // Fredericton
  cityPark('https://services1.arcgis.com/E26PuSoie2Y7bbyI/arcgis/rest/services/Parks/FeatureServer/0', 'OBJECTID'),            // Moncton
  cityPark('https://services.arcgis.com/DLk7hgTJeJILuEBg/ArcGIS/rest/services/Parks3/FeatureServer/0', 'OBJECTID')             // Saint John
]).addTo(map);

/* ── Counties and parishes (same service, separate toggles) ─────────────── */
const COUNTY_SERVICE = GEONB + 'GeoNB_SNB_Counties/MapServer';
const POLY_LABEL = 'esriServerPolygonPlacementAlwaysHorizontal';
const counties = styledMapLayer(COUNTY_SERVICE, [
  dl(0, simple(sfs([0, 0, 0, 0], sls([100, 65, 45, 190], 1.2))), {
    labels: [
      label('[ENG_NAME]', POLY_LABEL, ts([85, 55, 35, 255], { family: 'Cambria', size: 14, weight: 'Bold', style: 'Italic' }, C.halo(210), 1.2), 3000000, 200000),
      label('[ENG_NAME]', POLY_LABEL, ts([85, 55, 35, 255], { family: 'Cambria', size: 13, weight: 'Bold', style: 'Italic' }, C.halo(200), 1), 200000, 150000)
    ]
  })
], { pane: 'countiesP' }).addTo(map);

const parishes = styledMapLayer(COUNTY_SERVICE, [
  dl(1, simple(sfs([0, 0, 0, 0], sls([130, 100, 80, 120], 0.6, 'esriSLSDash'))), {
    labels: [
      label('[ENG_NAME]', POLY_LABEL, ts([80, 55, 40, 220], { family: 'Cambria', size: 10, weight: 'Bold', style: 'Italic' }, C.halo(180), 0.8), 150000, 0)
    ]
  })
], { pane: 'countiesP', minZoom: 10 }).addTo(map);

/* ── Contours (z14+) ────────────────────────────────────────────────────────
   Sublayer 0 = 50 m contours (heavier), 1 = 10 m contours (finer).
   Server scale ranges: 0 → 1:150,000–1:50,000, 1 → below 1:50,000, so at
   the zooms where this layer is on (z14+) the server only draws the 10 m set. */
const contours = styledMapLayer(GEONB + 'GeoNB_SNB_Contours/MapServer', [
  dl(0, simple(sls([140, 95, 45, 255], 1.2))),
  dl(1, simple(sls([165, 125, 75, 255], 0.6)))
], { pane: 'contoursP', opacity: 0.75, format: 'png8', minZoom: 14 }).addTo(map);

/* ── Railway (National Railway Network) ─────────────────────────────────── */
const railway = styledMapLayer(GEONB + 'GeoNB_SNB_NRWN/MapServer', [
  dl(0, simple(sms([50, 50, 50, 255], 5, 'esriSMSCircle', sls([30, 30, 30, 255], 0.6))), {   // stations
    labels: [label('[STNENNAME]', 'esriServerPointLabelPlacementAboveRight',
      ts([50, 50, 50, 255], { family: 'Arial', size: 7 }, C.halo(220), 1), 24000, 0)]
  }),
  dl(5, simple(sls([50, 50, 50, 200], 1.2)))                                                   // track
], { pane: 'railwayP', minZoom: 13 }).addTo(map);

/* ── Roads (NB Road Network) ────────────────────────────────────────────────
   Service sublayers and their native scale ranges:
     0 Ferry routes   (≤ 1:3,000,000)
     1 Large scale    (≤ 1:64,000      → zoom 14+)
     2 Medium scale   (1:1,000,000 – 1:64,001 → zoom 10–13)
     3 Small scale    (≥ 1:1,000,001   → zoom ≤ 9)
   Everything is drawn in ONE request (it used to be four separate layers),
   with only the tiers for the current zoom; the first entry draws on top. */
const NBRN = GEONB + 'GeoNB_Basemap_NBRN/MapServer';
const MAJOR = "('Freeway','Expressway/highway','Arterial','Collector')";

// Light "casing" under local streets so white roads stand out on pale backgrounds.
const roadCasing = styledMapLayer(NBRN, [
  dl(1, simple(sls([178, 178, 178, 255], 3.5)), {
    def: "Func_Road_Class IN ('Local/street','Local/unknown','Local/strata','DOT Local Named (Gravel)'," +
         "'NBDOT Road Public Access','Service Lane','Alleyway/lane','Weigh Station','Unknown')"
  })
], { pane: 'casingP', format: 'png24', minZoom: 13 }).addTo(map);

/** Styling of every non-major road class (used for both sublayer 1 and 2). */
function localRoadRenderer() {
  const dash = 'esriSLSDash';
  return uniqueValue('Func_Road_Class', sls(C.white, 1.5), [
    ['NBDOT Local Numbered', sls(C.numbered, 1.8)],
    ['NBDOT Local Named', sls(C.numbered, 1.5)],
    ['DOT Local Named (Gravel)', sls(C.white, 1.8)],
    ['Local/street', sls(C.white, 1.8)],
    ['Ramp', sls(C.ramp, 1.5)],
    ['Service Lane', sls(C.white, 1.2)],
    ['Alleyway/lane', sls(C.white, 1)],
    ['Weigh Station', sls(C.white, 1)],
    ['Unknown', sls(C.white, 1)],
    ['NBDNR Resource Road F1', sls(C.resource, 1, dash)],
    ['NBDNR Resource Road F2', sls(C.resource, 1, dash)],
    ['NBDNR Resource Road F3', sls(C.resource, 0.8, dash)],
    ['NBDNR Resource Road F4', sls(C.resource, 0.7, dash)],
    ['NBDNR Resource Road F5', sls(C.resource, 0.7, dash)],
    ['NBDNR Resource Road F6', sls(C.resource, 0.7, dash)],
    ['Resource/recreation', sls(C.resource, 0.7, dash)],
    ['Non-vehicular Addressed Segment', sls(C.dim, 0.7, dash)],
    ['NBDOT Road Under Construction', sls(C.dim, 0.8, dash)]
    // Local/unknown, Local/strata, NBDOT Road Public Access → default (white 1.5)
  ]);
}

// One entry per road tier. Each zoom range sends only the tiers that draw
// there, which keeps every request short enough for a single f=image GET
// (one round trip) and spares the server tiers it would skip anyway.
const ROAD_TIER = {
  // Sublayer 1 (z14+), drawn top to bottom: freeways, arterials/collectors, local
  freeways: dl(1, uniqueValue('Func_Road_Class', sls(C.freeway, 6.5), [
    ['Freeway', sls(C.freeway, 6.5)], ['Expressway/highway', sls(C.freeway, 5)]
  ]), { id: 101, def: "Func_Road_Class IN ('Freeway','Expressway/highway')" }),
  arterials: dl(1, uniqueValue('Func_Road_Class', sls(C.arterial, 2.5), [
    ['Arterial', sls(C.arterial, 3.5)], ['Collector', sls(C.arterial, 2.5)]
  ]), { id: 102, def: "Func_Road_Class IN ('Arterial','Collector')" }),
  local: dl(1, localRoadRenderer(), { id: 103, def: 'Func_Road_Class NOT IN ' + MAJOR }),
  // Sublayer 2 (z10–13): local roads (z13 only), drawn above the major roads
  mediumLocal: dl(2, localRoadRenderer(), { id: 104, def: 'Func_Road_Class NOT IN ' + MAJOR }),
  mediumMajor: dl(2, uniqueValue('Func_Road_Class', sls(C.grey, 0.6), [
    ['Freeway', sls(C.freeway, 4.5)], ['Expressway/highway', sls(C.freeway, 3.5)],
    ['Arterial', sls(C.arterial, 2.2)], ['Collector', sls(C.arterial, 1.4)],
    ['NBDOT Local Numbered', sls(C.numbered, 0.8)]
  ]), { id: 106, def: "Func_Road_Class IN ('Freeway','Expressway/highway','Arterial','Collector','NBDOT Local Numbered')" }),
  // Sublayer 3 (z≤9): major roads
  overview: dl(3, uniqueValue('Func_Road_Class', sls(C.grey, 0.5), [
    ['Freeway', sls(C.freeway, 3)], ['Expressway/highway', sls(C.freeway, 2.4)],
    ['Arterial', sls(C.arterial, 1.4)], ['Collector', sls(C.arterial, 0.9)]
  ]), { id: 105, def: 'Func_Road_Class IN ' + MAJOR }),
  // Sublayer 0: ferry routes (every zoom)
  ferry: dl(0, simple(sls([100, 140, 180, 255], 2, 'esriSLSDash')), { id: 107 })
};

/** The dynamicLayers for a zoom level (first entry draws on top). */
function roadLayersFor(zoom) {
  const t = ROAD_TIER;
  if (zoom >= 14) return [t.freeways, t.arterials, t.local, t.ferry];
  if (zoom === 13) return [t.mediumLocal, t.mediumMajor, t.ferry];
  if (zoom >= 10) return [t.mediumMajor, t.ferry];
  return [t.overview, t.ferry];
}

const roads = styledMapLayer(NBRN, roadLayersFor(map.getZoom()), { pane: 'roadsP', format: 'png24' }).addTo(map);

// 'zoomend' fires just before the 'moveend' that makes the layer fetch a new
// image, so updating the options here costs no extra request.
map.on('zoomend', () => {
  const layers = roadLayersFor(Math.round(map.getZoom()));
  roads.options.dynamicLayers = JSON.stringify(layers);
  roads.options.f = exportMode(layers);
});

/* ── Parcels (z15+) ─────────────────────────────────────────────────────── */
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

/* ── Place names (labels only; points are drawn invisible) ──────────────────
   CONCISE codes: CITY, TOWN, VILG (village), MUN1 (municipality), UNP
   (unincorporated place), PARK, HYDR (hydro feature), MTN, CAPE, ... */
const PT_LABEL = 'esriServerPointLabelPlacementAboveRight';
const NO_SYMBOL = simple(sms([0, 0, 0, 0], 0));
const calibri = (size, style) => ({ family: 'Calibri', size, weight: 'Bold', style });
const placeNames = styledMapLayer(GEONB + 'GeoNB_NRCan_PlaceNames/MapServer', [
  dl(0, NO_SYMBOL, { labels: [   // populated places
    label('[GEONAME]', PT_LABEL, ts([30, 30, 30, 255], calibri(11), C.halo(200), 1.2), 0, 0, "CONCISE = 'CITY'"),
    label('[GEONAME]', PT_LABEL, ts([50, 50, 50, 255], calibri(9), C.halo(190), 1), 1000000, 0, "CONCISE IN ('TOWN','MUN1','VILG')"),
    label('[GEONAME]', PT_LABEL, ts([80, 80, 80, 255], calibri(8), C.halo(180), 0.8), 100000, 0, "CONCISE = 'UNP'")
  ] }),
  dl(1, NO_SYMBOL, { labels: [   // administrative areas
    label('[GEONAME]', PT_LABEL, ts([56, 90, 0, 255], calibri(8, 'Italic'), C.halo(190), 0.8), 250000, 0, "CONCISE = 'PARK'"),
    label('[GEONAME]', PT_LABEL, ts([50, 50, 50, 255], calibri(8), C.halo(180), 0.8), 250000, 0, "CONCISE = 'MUN1'")
  ] }),
  dl(2, NO_SYMBOL, { labels: [   // constructed features
    label('[GEONAME]', PT_LABEL, ts([30, 80, 140, 255], calibri(7, 'Italic'), C.halo(190), 0.8), 250000, 0, "CONCISE = 'HYDR'"),
    label('[GEONAME]', PT_LABEL, ts([80, 80, 80, 255], calibri(7), C.halo(180), 0.8), 150000, 0, "CONCISE IN ('MAR','MIL','ROAD')")
  ] }),
  dl(3, NO_SYMBOL, { labels: [   // terrain features
    label('[GEONAME]', PT_LABEL, ts([100, 70, 40, 255], calibri(8, 'Italic'), C.halo(190), 0.8), 250000, 0, "CONCISE IN ('MTN','CLF')"),
    label('[GEONAME]', PT_LABEL, ts([20, 90, 170, 255], calibri(8, 'Italic'), C.halo(190), 0.8), 250000, 0, "CONCISE IN ('CAPE','BCH','SHL')"),
    label('[GEONAME]', PT_LABEL, ts([100, 70, 40, 220], calibri(7, 'Italic'), C.halo(180), 0.8), 150000, 0, "CONCISE IN ('VALL','PLN','VEGL','CAVE')")
  ] })
], { pane: 'placenamesP' }).addTo(map);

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
  ['Parcels',          parcels,       { line: '#b2b2b2', style: 'thin' }],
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
