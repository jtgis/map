/* ==========================================================================
   nbmap — community, hazard and boundary overlays from GeoNB
   --------------------------------------------------------------------------
   Layers most residents look up: schools, health care, civic addresses,
   flood hazard, coastal erosion, wetlands, wellfields, contaminated sites,
   water quality, local governments, electoral districts, First Nations
   lands. All come live from GeoNB services (CORS-enabled), so they are
   always current. Only Schools and Civic Addresses are on at start.

   Two ways of drawing:
   * Server-drawn images (ArcGIS dynamic layers, like parcels): polygons and
     dense point layers. Clicking them is handled in js/info.js through
     INFO_LAYERS below.
   * Markers drawn in the browser (schools, health care): a few hundred
     points each, fetched once when the layer is first switched on, each
     with its own popup.

   Also defines the shared marker helpers (poiIcon, ZoomGroup, popup HTML
   helpers) used by js/live.js, js/info.js and js/search.js.

   Depends on: Leaflet, esri-leaflet, `map`, GEONB and the style helpers
   (layers.js).
   ========================================================================== */

/* ── Shared helpers ─────────────────────────────────────────────────────── */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const blank = v => v == null || String(v).trim() === '' || v === 'NULL' || v === 'NA';
/**
 * A table row, or nothing when the value is blank. `value` is HTML: escape
 * text first. Long text (over 40 characters, not counting tags) takes the full
 * width, with the label above.
 */
const row = (label, value) => blank(value) ? '' :
  String(value).replace(/<[^>]*>/g, '').length > 40
    ? `<tr><td colspan="2" class="prop-wide"><span>${label}</span>${value}</td></tr>`
    : `<tr><th>${label}</th><td>${value}</td></tr>`;
/** A link that opens in a new tab ('' when there is no URL). */
const link = (url, text) => blank(url) ? '' :
  `<a href="${esc(/^https?:\/\//.test(url) ? url : 'https://' + url)}" target="_blank" rel="noopener">${esc(text || 'Website')}</a>`;
/** Date from epoch milliseconds → "Mar 26, 2021". */
const dateText = ms => blank(ms) ? '' :
  new Date(ms).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });

/**
 * Popup HTML: a title, an optional subtitle, table rows, extra HTML (e.g.
 * pictures) and a source note. Title, sub and note are HTML: escape text first.
 */
function infoHtml(title, sub, rows, note, extra) {
  return `<div class="prop-popup"><div class="prop-title">${title}</div>` +
    (sub ? `<div class="prop-sub">${sub}</div>` : '') +
    (rows ? `<table class="prop-table">${rows}</table>` : '') + (extra || '') +
    (note ? `<div class="prop-note">${note}</div>` : '') + '</div>';
}
const POPUP_OPTIONS = { maxWidth: 320, className: 'prop-leaflet-popup',
  autoPanPaddingTopLeft: [80, 110], autoPanPaddingBottomRight: [80, 40] };

/** White map-symbol glyphs (24×24 SVG paths) for the round markers. */
const GLYPHS = {
  school: 'M12 3 1 9l11 6 9-4.9V17h2V9L12 3zm-7 9.2v4L12 20l7-3.8v-4L12 16l-7-3.8z',
  cross: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  pharmacy: 'M21 5h-2.64l1.14-3.14L17.15 1l-1.46 4H3v2l2 6-2 6v2h18v-2l-2-6 2-6V5zm-5 9h-3v3h-2v-3H8v-2h3V9h2v3h3v2z',
  heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
  camera: 'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z',
  ferry: 'M4 21c1.4 0 2.8-.5 4-1.3 2.4 1.7 5.6 1.7 8 0 1.2.8 2.6 1.3 4 1.3v2c-1.4 0-2.7-.3-4-1-2.5 1.3-5.5 1.3-8 0-1.3.7-2.6 1-4 1v-2zm-.1-2L2 12.3c-.1-.3 0-.5.1-.8s.3-.4.6-.5l1.3-.4V6c0-1.1.9-2 2-2h3V1h6v3h3c1.1 0 2 .9 2 2v4.6l1.3.4c.3.1.5.3.6.5s.1.5.1.8L20.1 19c-1.6 0-3-.9-4-2-1 1.1-2.4 2-4 2s-3-.9-4-2c-1 1.1-2.4 2-4 2h-.2zM6 6v4l6-2 6 2V6H6z',
  warning: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
  pin: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  closed: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm5 11H7v-2h10v2z'
};

/** HTML for a round marker symbol (also used for legend swatches). */
function poiSymbol(color, glyph, size = 22) {
  return `<span class="poi" style="background:${color};width:${size}px;height:${size}px">` +
    `<svg viewBox="0 0 24 24" width="${Math.round(size * 0.62)}" height="${Math.round(size * 0.62)}"><path d="${GLYPHS[glyph]}"/></svg></span>`;
}
/** A Leaflet icon for poiSymbol(). */
function poiIcon(color, glyph, size = 22) {
  return L.divIcon({ html: poiSymbol(color, glyph, size), className: 'poi-icon',
    iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] });
}

/**
 * A layer group filled on first use and shown by zoom level.
 * `load()` returns (a promise of) items { layer, minZoom }: each item shows
 * once the map is at its minZoom (default: the group's minZoom option).
 * With `refreshMinutes`, the data is loaded again when the layer is switched
 * on after that long (live feeds).
 */
const ZoomGroup = L.LayerGroup.extend({
  options: { minZoom: 0, refreshMinutes: 0 },
  initialize(load, options) {
    L.LayerGroup.prototype.initialize.call(this, [], options);
    this._load = load;
    this._items = [];
    this._loadedAt = 0;
  },
  onAdd(map) {
    L.LayerGroup.prototype.onAdd.call(this, map);
    map.on('zoomend', this._sync, this);
    const stale = this.options.refreshMinutes && Date.now() - this._loadedAt > this.options.refreshMinutes * 60000;
    if (!this._loading || (stale && this._loadedAt)) {
      this._loading = Promise.resolve(this._load()).then(items => {
        this._items.forEach(i => this.removeLayer(i.layer));
        this._items = items;
        this._loadedAt = Date.now();
        this._sync();
      }).catch(err => {
        console.error('Layer failed to load:', err);
        this._loading = null;      // try again next time it is switched on
      });
    }
    this._sync();
  },
  onRemove(map) {
    map.off('zoomend', this._sync, this);
    L.LayerGroup.prototype.onRemove.call(this, map);
  },
  _sync() {
    if (!this._map) return;
    const z = this._map.getZoom();
    this._items.forEach(({ layer, minZoom }) => {
      const show = z >= (minZoom != null ? minZoom : this.options.minZoom);
      if (show && !this.hasLayer(layer)) this.addLayer(layer);
      else if (!show && this.hasLayer(layer)) this.removeLayer(layer);
    });
  }
});

/** Every feature of a GeoNB sublayer, as { attributes, lat, lng } (points). */
async function fetchPoints(service, layerId) {
  const params = new URLSearchParams({ where: '1=1', outFields: '*', returnGeometry: true, outSR: 4326, f: 'json' });
  const d = await (await fetch(`${GEONB}${service}/MapServer/${layerId}/query?${params}`)).json();
  if (d.error) throw new Error(d.error.message);
  return (d.features || []).filter(f => f.geometry && isFinite(f.geometry.x))
    .map(f => ({ attributes: f.attributes, lat: f.geometry.y, lng: f.geometry.x }));
}

/** A marker with a popup, as a ZoomGroup item. */
function poiItem(p, icon, title, popupHtml, minZoom) {
  const layer = L.marker([p.lat, p.lng], { icon, title, riseOnHover: true })
    .bindPopup(popupHtml, POPUP_OPTIONS);
  return { layer, minZoom };
}

/* ==========================================================================
   COMMUNITY
   ========================================================================== */

/* ── Schools (Department of Education; on at start, z14+) ───────────────── */
const SCHOOL_COLOR = '#1d4ed8';
const SCHOOL_NOTE = 'Department of Education and Early Childhood Development via GeoNB.';
const schools = new ZoomGroup(async () => {
  const sectors = await Promise.all([0, 1].map(id => fetchPoints('GeoNB_EECD_PublicSchools', id)));
  const icon = poiIcon(SCHOOL_COLOR, 'school');
  return sectors.flat().map(p => {
    const a = p.attributes;
    const address = [a.strAD1, a.StrCM, a.strPC].filter(v => !blank(v)).map(esc).join(', ');
    return poiItem(p, icon, a.strNM, () => infoHtml(esc(a.strNM),
      [a.strSEC, a.strDST].filter(v => !blank(v)).map(esc).join(' · '),
      row('Grades', esc(a.strGR || '')) + row('Language', esc(a.strILEn || '')) +
      row('Address', address) + row('Built', a.intBuilt ? esc(a.intBuilt) : '') +
      row('Website', link(a.strURL, String(a.strURL || '').replace(/^https?:\/\//, '').replace(/\/$/, ''))),
      SCHOOL_NOTE));
  });
}, { minZoom: 14 });

/* ── Health care (Department of Health) ─────────────────────────────────────
   Hospitals show from z7, after-hours clinics from z13, the rest from z14.
   Each sublayer has its own
   field names, so each has a small function returning popup HTML. */
const HEALTH_NOTE = 'Department of Health via GeoNB. Call ahead to confirm hours and services.';
const HEALTH = [
  { ids: [0, 1], kind: 'Hospital', color: '#c62828', glyph: 'cross', minZoom: 7,
    html: a => infoHtml(esc(a.Name_E || a.Hospital_N), esc(a.Hospital_O || '').replace(/ \/ .*/, ''),
      row('Address', esc(a.Mailing_Ad || '')) + row('Phone', esc(a.Telephone_ || '')) +
      row('Beds', a.Number_of_ ? esc(a.Number_of_) : '') + row('Website', link(a.Website___)), HEALTH_NOTE),
    name: a => a.Name_E || a.Hospital_N },
  { ids: [2], kind: 'After-hours clinic', color: '#ef6c00', glyph: 'cross', minZoom: 13,
    html: a => infoHtml(esc(a.USER_Clini), 'After-hours clinic',
      row('Address', esc([a.USER_Addre, a.USER_Commu].filter(v => !blank(v)).join(', '))), HEALTH_NOTE),
    name: a => a.USER_Clini },
  { ids: [5], kind: 'Pharmacy', color: '#2e7d32', glyph: 'pharmacy', minZoom: 14,
    html: a => infoHtml(esc(a.Pharmacy_Name), 'Pharmacy',
      row('Address', esc([a.Street, a.City, a.Postal_Code].filter(v => !blank(v)).join(', '))) +
      row('Phone', esc(a.Phone_Number || '')) + row('Hours', esc(a.Pharmacy_Hours || '')), HEALTH_NOTE),
    name: a => a.Pharmacy_Name },
  { ids: [4], kind: 'Nursing home', color: '#6a1b9a', glyph: 'heart', minZoom: 14,
    html: a => infoHtml(esc(a.Name___Nom), 'Licensed nursing home',
      row('Address', esc([a.Addresse_A, a.Municipali, a.Postal_Cod].filter(v => !blank(v)).join(', ').replace(/\.,/g, ','))) +
      row('Phone', esc(a.Telephone_ || '')) + row('Beds', a.Number_of_ ? esc(a.Number_of_) : '') +
      row('Language', esc(a.Language__ || '')), HEALTH_NOTE),
    name: a => a.Name___Nom }
];
const healthCare = new ZoomGroup(async () => {
  const groups = await Promise.all(HEALTH.map(async h => {
    const icon = poiIcon(h.color, h.glyph);
    const points = (await Promise.all(h.ids.map(id => fetchPoints('GeoNB_Health_Facilities', id)))).flat();
    return points.map(p => poiItem(p, icon, h.name(p.attributes), () => h.html(p.attributes), h.minZoom));
  }));
  return groups.flat();
});

/* ==========================================================================
   PROPERTY: civic addresses (on at start, z17+)
   House numbers drawn by GeoNB. The service itself only draws them below
   1:4,100 (z17+ here).
   ========================================================================== */
const civicAddresses = styledMapLayer(GEONB + 'GeoNB_DPS_Civic_Address/MapServer', [
  dl(0, simple(sms([90, 90, 90, 255], 2.5)), { labels: textLabels('CIVIC_NUM',
    { size: 7.5, placement: 'esriServerPointLabelPlacementAboveCenter' }) })
], { pane: 'addressP', minZoom: 17 });

/* ==========================================================================
   HAZARDS AND ENVIRONMENT (off at start)
   ========================================================================== */

/* ── Flood hazard areas (1-in-20 and 1-in-100 year, ice-jam zones) ──────── */
const FLOOD_CLASSES = [
  ['1:20 year flood line', [0, 92, 230], '1-in-20-year flood area'],
  ['1:100 year flood line', [70, 150, 245], '1-in-100-year flood area'],
  ['flood envelope', [140, 195, 245], 'Flood envelope'],
  ['1976 ice-jam flood zone', [230, 140, 0], '1976 ice-jam flood zone'],
  ['1987 ice-jam flood zone', [210, 180, 0], '1987 ice-jam flood zone']
];
const floodHazard = styledMapLayer(GEONB + 'GeoNB_ENV_Flood/MapServer', [
  dl(2, uniqueValues('DESCR', FLOOD_CLASSES.map(([v, c]) =>
    [v, sfs([...c, 65], sls([...c, 190], 0.6))])))
], { pane: 'themesP', minZoom: 10 });

/* ── Historical floods: mapped extents of 1973, 2008 and 2018 ───────────── */
const historicalFloods = styledMapLayer(GEONB + 'GeoNB_ENV_Flood/MapServer', [
  dl(7, simple(sfs([0, 60, 160, 50], sls([0, 60, 160, 170], 0.6)))),     // 2018, lower Saint John
  dl(5, simple(sfs([30, 120, 200, 45], sls([30, 120, 200, 160], 0.6)))), // 2008, lower Saint John
  dl(4, simple(sfs([30, 120, 200, 45], sls([30, 120, 200, 160], 0.6)))), // 2008, upper Saint John
  dl(3, simple(sfs([110, 180, 230, 45], sls([110, 180, 230, 160], 0.6)))) // 1973, Fredericton–Gagetown
], { pane: 'themesP', minZoom: 9 });

/* ── Coastal erosion (Natural Resources): erosion/accretion rate points ────
   The service's own dots are 15 px, a solid band at this map's zooms, so
   they are redrawn small, in the service's colours. "Within a circle"
   (modified shore: wharves, walls) gets a dark ring. */
const EROSION_COLORS = [
  ['Dark Red', [168, 0, 0]], ['Light Red', [255, 70, 70]], ['Yellow', [245, 205, 0]],
  ['Light Green', [100, 200, 40]], ['Dark Green', [38, 115, 0]]
];
const coastalErosion = styledMapLayer(GEONB + 'GeoNB_DEM_Coastal_Erosion/MapServer', [
  dl(0, uniqueValues('Symb_color', EROSION_COLORS.flatMap(([name, c]) => [
    [`${name} Dot`, sms([...c, 255], 4.5)],
    [`${name} Dot Within a Circle`, sms([...c, 255], 5, sls([40, 40, 40, 255], 1))],
    [`${name} Dot Within A Circle`, sms([...c, 255], 5, sls([40, 40, 40, 255], 1))]
  ])))
], { pane: 'pointsP', minZoom: 11 });

/* ── Regulated wetlands, provincially significant wetlands, 30 m buffer ── */
const wetlands = styledMapLayer(GEONB + 'GeoNB_ENV_Wetlands/MapServer', [
  dl(1, simple(sfs([20, 120, 90, 90], sls([20, 100, 70, 220], 0.8)))),   // PSW, on top
  dl(2, simple(sfs([60, 160, 120, 60], sls([40, 130, 95, 200], 0.5)))),
  dl(0, simple(sls([40, 130, 95, 200], 0.5, 'esriSLSDash')))           // 30 m buffer
], { pane: 'themesP', minZoom: 12 });

/* ── Protected wellfields (zones A, B, C), service styling ─────────────── */
const wellfields = serviceMapLayer(GEONB + 'GeoNB_ENV_ProtectedWellfields/MapServer', [0],
  { pane: 'themesP', opacity: 0.6, minZoom: 10 });

/* ── Contaminated sites (Environment), service styling ─────────────────── */
const contaminatedSites = serviceMapLayer(GEONB + 'GeoNB_ELG_Contaminated_Sites/MapServer', [0],
  { pane: 'pointsP', minZoom: 11 });

/* ── Lake and river water quality monitoring stations ──────────────────── */
const waterQuality = serviceMapLayer(GEONB + 'GeoNB_ELG_WaterQuality_Lakes_Rivers/MapServer', [0],
  { pane: 'pointsP', minZoom: 9 });

/* ==========================================================================
   BOUNDARIES (off at start)
   ========================================================================== */

/* ── Local governments and rural districts (2023 reform) ────────────────────
   The service has three generalisations of each (small, medium, large
   scale) and draws the one for the current scale. */
const LG_LINE = [110, 50, 150];
const localGovernments = styledMapLayer(GEONB + 'GeoNB_ELG_Local_Governance/MapServer', [
  ...[6, 7, 8].map(id => dl(id, simple(sfs([...LG_LINE, 18], sls([...LG_LINE, 230], 1.4))),
    { labels: textLabels('OFFICIAL_E', { color: [...LG_LINE, 255], size: 8.5, bold: true }) })),
  ...[3, 4, 5].map(id => dl(id, simple(sfs([0, 0, 0, 0], sls([...LG_LINE, 170], 1, 'esriSLSDash'))),
    { labels: textLabels('OFFICIAL_E', { color: [...LG_LINE, 255], size: 8, italic: true }) }))
], { pane: 'themesP', minZoom: 8 });

/* ── Provincial electoral districts, with MLA ──────────────────────────── */
const ED_LINE = [190, 60, 30];
const electoralDistricts = styledMapLayer(GEONB + 'GeoNB_ENB_Provincial_Elections/MapServer', [
  dl(0, simple(sfs([0, 0, 0, 0], sls([...ED_LINE, 220], 1.4))),
    { labels: textLabels('PED_Name_E', { color: [...ED_LINE, 255], size: 8.5, bold: true }) })
], { pane: 'themesP', minZoom: 7 });

/* ── First Nations lands (reserves) ────────────────────────────────────── */
const firstNations = styledMapLayer(GEONB + 'GeoNB_NRCan_FirstNations/MapServer', [
  dl(0, simple(sfs([200, 120, 50, 60], sls([170, 90, 30, 220], 1))))
], { pane: 'themesP', minZoom: 8 });

/* ==========================================================================
   CLICK INFORMATION for the server-drawn layers (used by js/info.js)
   Each entry: the layer (must be on, at its minZoom), the service and
   sublayers to identify at the click, a pick-up radius in pixels for
   points and lines, and a function returning popup HTML for one result
   (attributes, { layerId }).
   ========================================================================== */
const FLOOD_EXTENTS = {
  7: ['2018 flood extent', 'Lower Saint John River'], 5: ['2008 flood extent', 'Lower Saint John River'],
  4: ['2008 flood extent', 'Upper Saint John River'], 3: ['1973 flood extent', 'Fredericton to Gagetown']
};
const floodLabel = v => (FLOOD_CLASSES.find(c => c[0] === v) || [, , v])[2];
const INFO_LAYERS = [
  { layer: civicAddresses, service: 'GeoNB_DPS_Civic_Address', ids: [0], tolerance: 6, max: 3,
    html: a => infoHtml(esc([a.CIVIC_NUM, a.NUM_SUFFIX].filter(v => !blank(v)).join('') + ' ' +
        [a.STREET, a.ST_TYPE_E].filter(v => !blank(v)).map(s => String(s).replace(/\w\S*/g, w => w[0] + w.slice(1).toLowerCase())).join(' ')),
      esc([a.COMMUNITY, a.COUNTY && a.COUNTY + ' County'].filter(v => !blank(v)).join(' · ')),
      row('Building', esc(a.STRUCT_E || '')) + row('PID', esc(a.PID || ''))) },
  { layer: floodHazard, service: 'GeoNB_ENV_Flood', ids: [2], tolerance: 0, max: 1,
    html: a => infoHtml(esc(floodLabel(a.DESCR)), 'Flood hazard area mapping',
      '', 'Department of Environment and Local Government via GeoNB.') },
  { layer: historicalFloods, service: 'GeoNB_ENV_Flood', ids: [3, 4, 5, 7], tolerance: 0, max: 3,
    html: (a, r) => infoHtml(...FLOOD_EXTENTS[r.layerId], '', 'Department of Environment and Local Government via GeoNB.') },
  { layer: coastalErosion, service: 'GeoNB_DEM_Coastal_Erosion', ids: [0], tolerance: 6, max: 1,
    html: a => infoHtml('Coastal erosion', esc([a.P2_hab_E, a.P2_struc_E].filter(v => !blank(v)).join(' · ')),
      row('Change', a.D_rate_E == null ? '' : `${Number(a.D_rate_E).toFixed(2)} m/yr` +
        (Number(a.D_rate_E) < 0 ? ' (erosion)' : ' (accretion)')) +
      row('Measured', esc(a.D_period || '')) + row('Report', link(a.Po_1_E, 'Read the report')),
      'Department of Natural Resources and Energy Development via GeoNB. Rates are averages over the period.') },
  { layer: wetlands, service: 'GeoNB_ENV_Wetlands', ids: [1, 2], tolerance: 0, max: 1,
    html: (a, r) => infoHtml(r.layerId === 1 ? 'Provincially significant wetland' : 'Regulated wetland',
      esc(a.WETLAND_CLASS || ''), row('Area', a.Hectares ? `${Number(a.Hectares).toFixed(1)} ha` : ''),
      'Work in or within 30 m of a wetland needs a Watercourse and Wetland Alteration permit.') },
  { layer: wellfields, service: 'GeoNB_ENV_ProtectedWellfields', ids: [0], tolerance: 0, max: 1,
    html: a => infoHtml(`Wellfield protection zone ${esc(a.ZONE || '')}`, esc(a.COMMEN || ''),
      row('Status', a.DESIGNATED === 'Y' ? 'Designated' : 'Preliminary'),
      'Land use limits apply in protected wellfields. Department of Environment and Local Government via GeoNB.') },
  { layer: contaminatedSites, service: 'GeoNB_ELG_Contaminated_Sites', ids: [0], tolerance: 6, max: 3,
    html: a => infoHtml('Contaminated site file', esc([a.Status_E, a.PidType_E].filter(v => !blank(v)).join(' · ')),
      row('File', esc(a.FileNumber || '')) + row('Opened', dateText(a.FileOpenDate)) +
      row('Closed', dateText(a.FileClosedDate)),
      'Department of Environment and Local Government via GeoNB. A file means a site was reported, not necessarily that it is contaminated now.') },
  { layer: waterQuality, service: 'GeoNB_ELG_WaterQuality_Lakes_Rivers', ids: [0], tolerance: 6, max: 2,
    html: a => infoHtml(esc(a.Station_Name || 'Water quality station'), esc(a.Monitoring_Program || ''),
      row('Run by', esc(a.Organization || '')) + row('Watershed', esc(a.Watershed_Lv2 || a.Watershed_Lv1 || '')) +
      row('Last sample', dateText(a.Most_Recent__Plus_recent))) },
  // the detailed (large scale) outlines: rural district first, then local government
  { layer: localGovernments, service: 'GeoNB_ELG_Local_Governance', ids: [8, 5], tolerance: 0, max: 1,
    html: a => infoHtml(esc(a.OFFICIAL_E || a.Name), esc(a.Type_Name || '')) },
  { layer: electoralDistricts, service: 'GeoNB_ENB_Provincial_Elections', ids: [0], tolerance: 0, max: 1,
    html: a => infoHtml(esc(a.PED_Name_E), `Provincial electoral district ${esc(a.DIST_ID)}`,
      row('MLA', esc(a.MLA_Names || ''))) },
  { layer: firstNations, service: 'GeoNB_NRCan_FirstNations', ids: [0], tolerance: 0, max: 1,
    html: a => infoHtml(esc(String(a.NAME1 || '').replace(/\w\S*/g, w => w[0] + w.slice(1).toLowerCase()).replace(/\bNo\b/, 'No.')),
      esc(a.ALTYPE || ''), row('Details', link(a.WEBREF, 'Canada Lands Survey System'))) }
];
