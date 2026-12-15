/* ==========================================================================
   nbmap — toolbar and interactive tools
   --------------------------------------------------------------------------
   Depends on: Leaflet, proj4, and `map` from layers.js.

   Contents
     1. Small helpers
     2. GPS "my location" button
     3. Tool panel framework + toolbar
     4. Map click / double-click dispatch (one handler for all tools)
     5. Tool: coordinates & elevation
     6. Tool: measure distance
     7. Tool: measure area
     8. Tool: go to coordinates
     9. Tool: add data (GeoJSON / KML / GPX)
    10. Tool: draw & export GeoJSON
   The export tool lives in export.js.
   ========================================================================== */

/* ==========================================================================
   1. Small helpers
   ========================================================================== */

/** document.getElementById shorthand. */
const $ = id => document.getElementById(id);

/** Escape text for safe insertion into HTML (file names, feature attributes). */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Trigger a browser download of a Blob. */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Wire a group of unit buttons; calls onChange(unit) when one is picked. */
function unitPicker(groupId, onChange) {
  const group = $(groupId);
  group.addEventListener('click', e => {
    const btn = e.target.closest('.unit-btn');
    if (!btn) return;
    group.querySelectorAll('.unit-btn').forEach(b => b.classList.toggle('active', b === btn));
    onChange(btn.dataset.unit);
  });
}

/** Total length of a path in metres (great-circle, like turf.length). */
function pathLength(latlngs) {
  let d = 0;
  for (let i = 1; i < latlngs.length; i++) d += map.distance(latlngs[i - 1], latlngs[i]);
  return d;
}

/**
 * Geodesic area of a polygon in m² on a spherical Earth (same algorithm and
 * radius as turf.area: Chamberlain & Duquette, "Some Algorithms for Polygons
 * on a Sphere", JPL 2007).
 */
function polygonArea(latlngs) {
  const R = 6378137, rad = Math.PI / 180, n = latlngs.length;
  if (n < 3) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const p1 = latlngs[i], p2 = latlngs[(i + 1) % n], p3 = latlngs[(i + 2) % n];
    total += (p3.lng - p1.lng) * rad * Math.sin(p2.lat * rad);
  }
  return Math.abs(total * R * R / 2);
}

/** Style for the small vertex dots used by the measure / draw tools. */
const vertex = color => ({ radius: 4, fillColor: color, color: '#fff', weight: 2, fillOpacity: 1, interactive: false });

/*
 * Tool graphics are created with `interactive: false`: Leaflet does not fire a
 * map click when the pointer is over an interactive layer, so a leftover
 * measurement or sketch would otherwise swallow clicks meant for the map.
 */

/* NB Double Stereographic (EPSG:2953), the provincial grid used by GeoNB. */
proj4.defs('EPSG:2953', '+proj=sterea +lat_0=46.5 +lon_0=-66.5 +k=0.999912 +x_0=2500000 +y_0=7500000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');

/* ── Credits panel toggle ───────────────────────────────────────────────── */
$('attr-btn').addEventListener('click', () => $('attr-panel').classList.toggle('open'));

/* ==========================================================================
   2. GPS "my location" button (toggle: follows your position while on)
   ========================================================================== */
const gps = { active: false, marker: null, button: null };

function setGps(on) {
  gps.active = on;
  gps.button.classList.toggle('active', on);
  if (on) {
    map.locate({ setView: true, maxZoom: 16, watch: true });
  } else {
    map.stopLocate();
    if (gps.marker) { map.removeLayer(gps.marker); gps.marker = null; }
  }
}

const LocateControl = L.Control.extend({
  options: { position: 'topleft' },
  onAdd() {
    const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
    const a = L.DomUtil.create('a', 'tool-btn', container);
    a.href = '#';
    a.title = 'My Location';
    a.setAttribute('role', 'button');
    a.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#333" stroke-width="2.5"><circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/></svg>';
    gps.button = a;
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.on(a, 'click', e => { L.DomEvent.preventDefault(e); setGps(!gps.active); });
    return container;
  }
});
new LocateControl().addTo(map);

map.on('locationfound', e => {
  if (!gps.active) return;
  if (gps.marker) gps.marker.setLatLng(e.latlng);   // move instead of re-creating
  else gps.marker = L.circleMarker(e.latlng, { radius: 8, fillColor: '#4285f4', color: '#fff', weight: 2, fillOpacity: 0.9, pane: 'markerPane', interactive: false }).addTo(map);
});
map.on('locationerror', () => {
  if (!gps.active) return;
  alert('Unable to find your location.');
  setGps(false);
});

/* ==========================================================================
   3. Tool panel framework + toolbar
   Only one tool is active at a time; its panel is shown beside its button.
   Each tool may register { onClick, onDblClick, onClose } in TOOLS below.
   ========================================================================== */
const TOOLS = {};          // filled in by each tool section
let activeTool = null;

/** Tools that need double-click to finish shapes instead of zooming the map. */
const DBLCLICK_TOOLS = new Set(['measure', 'area', 'draw']);

function openPanel(name) {
  if (activeTool === name) { closePanel(name); return; }
  if (activeTool) closePanel(activeTool);
  const panel = $('panel-' + name);
  const btn = $('tb-' + name);
  const rect = btn.getBoundingClientRect();
  panel.style.top = rect.top + 'px';
  panel.style.left = (rect.right + 8) + 'px';
  panel.classList.add('open');
  btn.classList.add('active');
  activeTool = name;
  if (DBLCLICK_TOOLS.has(name)) map.doubleClickZoom.disable();
}

function closePanel(name) {
  $('panel-' + name).classList.remove('open');
  $('tb-' + name).classList.remove('active');
  if (activeTool === name) activeTool = null;
  if (TOOLS[name] && TOOLS[name].onClose) TOOLS[name].onClose();
  map.doubleClickZoom.enable();
  map.getContainer().style.cursor = '';
}

const TOOLBAR = [
  { id: 'coords', title: 'Coordinates & Elevation', icon: '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5" fill="#fff" stroke="none"/>' },
  { id: 'measure', title: 'Measure Distance', icon: '<path d="M3 21L21 3M8 21v-4M13 16v-4M18 11V7"/>' },
  { id: 'area', title: 'Measure Area', icon: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16" stroke-width="0.7" opacity="0.4"/>' },
  { id: 'goto', title: 'Go to Coordinates', icon: '<path d="M21 3L3 10l7 3 3 7z"/>' },
  { id: 'adddata', title: 'Add Data', icon: '<path d="M12 5v14M5 12h14"/>' },
  { id: 'draw', title: 'Draw & Export GeoJSON', icon: '<path d="M12 19l7-7 3 3-7 7H12v-3zM18 12l-1.5-1.5M2 2l5 5M7 2l-5 5"/>' },
  { id: 'export', title: 'Export Map', icon: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>' }
];

const ToolSidebar = L.Control.extend({
  options: { position: 'topleft' },
  onAdd() {
    const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
    L.DomEvent.disableClickPropagation(container);
    TOOLBAR.forEach(t => {
      const a = L.DomUtil.create('a', 'tool-btn', container);
      a.href = '#';
      a.id = 'tb-' + t.id;
      a.title = t.title;
      a.setAttribute('role', 'button');
      a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#333" stroke-width="2">' + t.icon + '</svg>';
      L.DomEvent.on(a, 'click', e => { L.DomEvent.preventDefault(e); openPanel(t.id); });
    });
    return container;
  }
});
new ToolSidebar().addTo(map);

// Panel close (×) buttons
document.querySelectorAll('[data-close]').forEach(btn =>
  btn.addEventListener('click', () => closePanel(btn.dataset.close)));

// Panel action buttons: data-action="name" → ACTIONS[name]()
const ACTIONS = {};
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (btn && ACTIONS[btn.dataset.action]) ACTIONS[btn.dataset.action]();
});

// Keep clicks / scrolls inside panels from reaching the map.
document.querySelectorAll('.tool-panel').forEach(p => {
  L.DomEvent.disableClickPropagation(p);
  L.DomEvent.disableScrollPropagation(p);
});

/* ==========================================================================
   4. Map click dispatch — one listener routes to the active tool.
   ========================================================================== */
map.on('click', e => {
  const tool = TOOLS[activeTool];
  if (tool && tool.onClick) tool.onClick(e);
});
map.on('dblclick', e => {
  const tool = TOOLS[activeTool];
  if (tool && tool.onDblClick) tool.onDblClick(e);
});

/* ==========================================================================
   5. Tool: coordinates & elevation
   Shows WGS84 + NB Stereographic coordinates and queries GeoNB's DEM.
   ========================================================================== */
const DEM_IDENTIFY = 'https://geonb.snb.ca/image/rest/services/Elevation/DEM_Raw_MNE_Brut/ImageServer/identify';
let coordMarker = null;
let elevationRequest = 0;     // ignore replies from superseded clicks

ACTIONS['clear-coords'] = () => {
  if (coordMarker) { map.removeLayer(coordMarker); coordMarker = null; }
  $('coord-result').textContent = 'Click the map…';
};

TOOLS.coords = {
  onClick(e) {
    const ll = e.latlng;
    const [east, north] = proj4('EPSG:4326', 'EPSG:2953', [ll.lng, ll.lat]);
    if (coordMarker) coordMarker.setLatLng(ll);
    else coordMarker = L.circleMarker(ll, { radius: 6, fillColor: '#e63946', color: '#fff', weight: 2, fillOpacity: 0.9, interactive: false }).addTo(map);

    $('coord-result').innerHTML =
      '<b>WGS84:</b> ' + ll.lat.toFixed(6) + ', ' + ll.lng.toFixed(6) +
      '<br><b>NB Stereo:</b> ' + east.toFixed(2) + ' E, ' + north.toFixed(2) + ' N' +
      '<br><b>Elevation:</b> <span id="coord-elev">querying…</span>';

    // The spatial reference must be inside the geometry JSON; a separate
    // inSR parameter is ignored by this service (it returned NoData before).
    const params = new URLSearchParams({
      geometry: JSON.stringify({ x: ll.lng, y: ll.lat, spatialReference: { wkid: 4326 } }),
      geometryType: 'esriGeometryPoint',
      returnGeometry: 'false', returnCatalogItems: 'false', f: 'json'
    });
    const request = ++elevationRequest;
    const show = text => { if (request === elevationRequest && $('coord-elev')) $('coord-elev').textContent = text; };
    fetch(DEM_IDENTIFY + '?' + params)
      .then(r => r.json())
      .then(d => {
        const m = parseFloat(d.value);
        show(isNaN(m) ? 'N/A (outside DEM)' : m.toFixed(1) + ' m (' + (m * 3.28084).toFixed(1) + ' ft)');
      })
      .catch(err => { console.error('Elevation query error:', err); show('error'); });
  }
};

/* ==========================================================================
   6 + 7. Measure distance / area
   Both work the same way: click to add vertices, double-click to finish
   (the next click starts a new shape), Clear removes everything.
   ========================================================================== */

/**
 * Create a measuring tool.
 * @param {object} cfg
 *   name, color, resultId, unitsId, minPoints,
 *   units: { key: [factor from base unit, label] }, defaultUnit,
 *   measure(latlngs) → value in base unit (m or m²),
 *   shape(latlngs) → Leaflet layer to show
 */
function makeMeasureTool(cfg) {
  let pts = [], markers = [], shape = null, finished = false, unit = cfg.defaultUnit;

  function update() {
    if (pts.length < cfg.minPoints) { $(cfg.resultId).textContent = '—'; return; }
    const [factor, label] = cfg.units[unit];
    $(cfg.resultId).textContent = (cfg.measure(pts) * factor).toFixed(2) + ' ' + label;
  }
  function clear() {
    pts = []; finished = false;
    markers.forEach(m => map.removeLayer(m)); markers = [];
    if (shape) { map.removeLayer(shape); shape = null; }
    update();
  }

  unitPicker(cfg.unitsId, u => { unit = u; update(); });
  ACTIONS['clear-' + cfg.name] = clear;
  TOOLS[cfg.name] = {
    onClick(e) {
      if (finished) clear();
      // The two clicks of a double-click land on the same spot: skip the repeat.
      if (pts.length && pts[pts.length - 1].equals(e.latlng)) return;
      pts.push(e.latlng);
      markers.push(L.circleMarker(e.latlng, vertex(cfg.color)).addTo(map));
      if (shape) map.removeLayer(shape);
      shape = pts.length >= cfg.minPoints ? cfg.shape(pts).addTo(map) : null;
      update();
    },
    onDblClick() { finished = true; }
  };
}

makeMeasureTool({
  name: 'measure', color: '#ff6b35', resultId: 'measure-result', unitsId: 'dist-units',
  minPoints: 2, defaultUnit: 'm',
  units: { m: [1, 'm'], km: [0.001, 'km'], ft: [3.28084, 'ft'], mi: [0.000621371, 'mi'], ch: [0.0497097, 'chains'] },
  measure: pathLength,
  shape: pts => L.polyline(pts, { color: '#ff6b35', weight: 2, dashArray: '6,4', interactive: false })
});

makeMeasureTool({
  name: 'area', color: '#8338ec', resultId: 'area-result', unitsId: 'area-units',
  minPoints: 3, defaultUnit: 'm2',
  units: { m2: [1, 'm²'], ha: [0.0001, 'ha'], km2: [1e-6, 'km²'], ft2: [10.7639, 'ft²'], ac: [0.000247105, 'acres'], mi2: [3.861e-7, 'mi²'] },
  measure: polygonArea,
  shape: pts => L.polygon(pts, { color: '#8338ec', weight: 2, fillOpacity: 0.15, interactive: false })
});

/* ==========================================================================
   8. Go to coordinates
   ========================================================================== */
let gotoMarker = null;
$('goto-form').addEventListener('submit', e => {
  e.preventDefault();
  const lat = parseFloat($('goto-lat').value);
  const lng = parseFloat($('goto-lng').value);
  const z = parseInt($('goto-zoom').value, 10) || 14;
  if (isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    alert('Enter a valid latitude (-90 to 90) and longitude (-180 to 180).');
    return;
  }
  map.setView([lat, lng], Math.min(Math.max(z, map.getMinZoom()), map.getMaxZoom()));
  if (gotoMarker) map.removeLayer(gotoMarker);
  gotoMarker = L.marker([lat, lng]).addTo(map).bindPopup(lat.toFixed(6) + ', ' + lng.toFixed(6)).openPopup();
});

/* ==========================================================================
   9. Add data: load a local GeoJSON / KML / GPX file onto the map
   ========================================================================== */
const addedLayers = [];   // [{ name, layer }]

$('add-file-input').addEventListener('change', e => {
  const input = e.target;
  const file = input.files[0];
  if (!file) return;
  file.text().then(text => {
    const ext = file.name.split('.').pop().toLowerCase();
    let geojson;
    try {
      if (ext === 'kml') geojson = kmlToGeoJSON(parseXml(text));
      else if (ext === 'gpx') geojson = gpxToGeoJSON(parseXml(text));
      else geojson = JSON.parse(text);
    } catch (err) {
      alert('Could not read ' + file.name + ': ' + err.message);
      return;
    }

    const layer = L.geoJSON(geojson, {
      style: { color: '#e63946', weight: 2, fillOpacity: 0.2 },
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 6, fillColor: '#e63946', color: '#fff', weight: 2, fillOpacity: 0.8 }),
      onEachFeature: (feature, lyr) => {
        const props = feature.properties || {};
        const keys = Object.keys(props);
        if (keys.length) lyr.bindPopup(keys.map(k => '<b>' + escapeHtml(k) + ':</b> ' + escapeHtml(props[k])).join('<br>'));
      }
    });
    if (!layer.getLayers().length) { alert('No features found in ' + file.name + '.'); return; }
    layer.addTo(map);
    map.fitBounds(layer.getBounds(), { maxZoom: 17 });
    addedLayers.push({ name: file.name, layer });
    renderAddedLayers();
  });
  input.value = '';   // allow loading the same file again
});

function renderAddedLayers() {
  const list = $('added-layers-list');
  list.replaceChildren(...addedLayers.map((entry, i) => {
    const row = document.createElement('div');
    row.className = 'added-layer';
    const name = document.createElement('span');
    name.textContent = entry.name;
    const remove = document.createElement('button');
    remove.className = 'btn btn-danger btn-small';
    remove.textContent = '×';
    remove.title = 'Remove layer';
    remove.addEventListener('click', () => {
      map.removeLayer(entry.layer);
      addedLayers.splice(i, 1);
      renderAddedLayers();
    });
    row.append(name, remove);
    return row;
  }));
}

/** Parse XML text, throwing on malformed input. */
function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('invalid XML');
  return doc;
}

/** Minimal KML → GeoJSON: Placemarks with Point, LineString or Polygon (outer ring). */
function kmlToGeoJSON(kml) {
  const coordsOf = str => str.trim().split(/\s+/).map(s => s.split(',').slice(0, 2).map(Number));
  const features = [];
  kml.querySelectorAll('Placemark').forEach(pm => {
    const nameEl = pm.querySelector('name');
    const point = pm.querySelector('Point coordinates');
    const line = pm.querySelector('LineString coordinates');
    const poly = pm.querySelector('Polygon outerBoundaryIs LinearRing coordinates');
    let geometry = null;
    if (point) geometry = { type: 'Point', coordinates: coordsOf(point.textContent)[0] };
    else if (line) geometry = { type: 'LineString', coordinates: coordsOf(line.textContent) };
    else if (poly) geometry = { type: 'Polygon', coordinates: [coordsOf(poly.textContent)] };
    if (geometry) features.push({ type: 'Feature', properties: { name: nameEl ? nameEl.textContent : '' }, geometry });
  });
  return { type: 'FeatureCollection', features };
}

/** Minimal GPX → GeoJSON: waypoints → points, tracks (per segment) and routes → lines. */
function gpxToGeoJSON(gpx) {
  const nameOf = el => { const n = el.querySelector(':scope > name'); return n ? n.textContent : ''; };
  const lonLat = pt => [parseFloat(pt.getAttribute('lon')), parseFloat(pt.getAttribute('lat'))];
  const line = (name, pts) => ({ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: pts.map(lonLat) } });
  const features = [];
  gpx.querySelectorAll('wpt').forEach(w =>
    features.push({ type: 'Feature', properties: { name: nameOf(w) }, geometry: { type: 'Point', coordinates: lonLat(w) } }));
  gpx.querySelectorAll('trk').forEach(trk =>
    trk.querySelectorAll('trkseg').forEach(seg => {
      const pts = [...seg.querySelectorAll('trkpt')];
      if (pts.length) features.push(line(nameOf(trk), pts));
    }));
  gpx.querySelectorAll('rte').forEach(rte => {
    const pts = [...rte.querySelectorAll('rtept')];
    if (pts.length) features.push(line(nameOf(rte), pts));
  });
  return { type: 'FeatureCollection', features };
}

/* ==========================================================================
   10. Draw points / lines / polygons and export them as GeoJSON
   ========================================================================== */
const DRAW_COLOR = '#2d6a4f';
const DRAW_LINE = { color: DRAW_COLOR, weight: 2, interactive: false };
const drawnFeatures = L.featureGroup().addTo(map);
const draft = { mode: null, pts: [], markers: [], shape: null };   // shape in progress

function clearDraft() {
  draft.pts = [];
  draft.markers.forEach(m => map.removeLayer(m));
  draft.markers = [];
  if (draft.shape) { map.removeLayer(draft.shape); draft.shape = null; }
  $('draw-finish-btn').hidden = true;
}

function setDrawMode(mode) {
  clearDraft();
  draft.mode = mode;
  document.querySelectorAll('[data-draw]').forEach(b => b.classList.toggle('active', b.dataset.draw === mode));
  map.getContainer().style.cursor = mode ? 'crosshair' : '';
}

function updateDrawCount() {
  const n = drawnFeatures.getLayers().length;
  $('draw-count').textContent = n + ' feature' + (n !== 1 ? 's' : '') + ' drawn';
}

/** Minimum vertices for the current mode to be a valid shape. */
const minDraftPoints = () => (draft.mode === 'polygon' ? 3 : 2);

function finishDraw() {
  if (draft.pts.length >= minDraftPoints()) {
    const shape = draft.mode === 'polygon'
      ? L.polygon(draft.pts, Object.assign({ fillOpacity: 0.2 }, DRAW_LINE))
      : L.polyline(draft.pts, DRAW_LINE);
    drawnFeatures.addLayer(shape);
    updateDrawCount();
  }
  clearDraft();
}

document.querySelectorAll('[data-draw]').forEach(btn =>
  btn.addEventListener('click', () => setDrawMode(btn.dataset.draw)));

ACTIONS['finish-draw'] = finishDraw;
ACTIONS['clear-draw'] = () => { drawnFeatures.clearLayers(); clearDraft(); updateDrawCount(); };
ACTIONS['export-draw'] = () => {
  const fc = drawnFeatures.toGeoJSON();
  if (!fc.features.length) { alert('No features drawn yet.'); return; }
  downloadBlob(new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' }), 'drawing.geojson');
};

TOOLS.draw = {
  onClick(e) {
    if (!draft.mode) return;
    if (draft.mode === 'marker') {
      drawnFeatures.addLayer(L.circleMarker(e.latlng, { radius: 6, fillColor: DRAW_COLOR, color: '#fff', weight: 2, fillOpacity: 0.8, interactive: false }));
      updateDrawCount();
      return;
    }
    if (draft.pts.length && draft.pts[draft.pts.length - 1].equals(e.latlng)) return;  // 2nd click of a dblclick
    draft.pts.push(e.latlng);
    draft.markers.push(L.circleMarker(e.latlng, { radius: 3, fillColor: DRAW_COLOR, color: '#fff', weight: 1, fillOpacity: 1, interactive: false }).addTo(map));
    if (draft.pts.length >= minDraftPoints()) {
      if (draft.shape) map.removeLayer(draft.shape);
      draft.shape = (draft.mode === 'polygon'
        ? L.polygon(draft.pts, Object.assign({ fillOpacity: 0.15 }, DRAW_LINE))
        : L.polyline(draft.pts, DRAW_LINE)).addTo(map);
      $('draw-finish-btn').hidden = false;
    }
  },
  onDblClick() { if (draft.mode && draft.mode !== 'marker') finishDraw(); },
  onClose() { setDrawMode(null); }
};
