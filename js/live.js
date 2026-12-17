/* ==========================================================================
   nbmap — live layers: 511 road information and weather radar
   --------------------------------------------------------------------------
   All off at start.

   511 New Brunswick (road events, winter road conditions, traffic cameras,
   ferries). The 511 API needs a key and allows 10 calls a minute, so it
   can't be called from visitors' browsers. The nbfiremap project
   (fire.nbapps.ca) already copies it every hour, with its own key, into
   public JSON files on GitHub; this map reads those copies. Each popup
   says when the data was copied.

   Weather radar: Environment and Climate Change Canada's MSC GeoMet WMS,
   updated every 6 minutes. Snowfall rate from November to April, rainfall
   rate the rest of the year.

   Depends on: Leaflet, `map` (layers.js), ZoomGroup, poiIcon, infoHtml,
   row, esc, blank, POPUP_OPTIONS (overlays.js).
   ========================================================================== */

/** nbfiremap's hourly copies of the 511 feeds (raw GitHub files, CORS-enabled). */
const NB511 = 'https://raw.githubusercontent.com/jtgis/nbfiremap/main/511/';
const NB511_NOTE = 'New Brunswick 511, copied hourly by fire.nbapps.ca. Check <a href="https://511.gnb.ca" target="_blank" rel="noopener">511.gnb.ca</a> before you travel.';

async function fetch511(name) {
  const r = await fetch(NB511 + name + '.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`511 ${name}: HTTP ${r.status}`);
  const d = await r.json();
  return Array.isArray(d) ? d : [];
}

/** 511 times are epoch seconds. */
const time511 = s => blank(s) ? '' : new Date(s * 1000).toLocaleString('en-CA',
  { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** When nbfiremap copied the data: " Copied Dec 17, 4:41 p.m." (appended to the note). */
const copied = item => blank(item.downloaded_at) ? '' :
  ` Copied ${esc(new Date(item.downloaded_at).toLocaleString('en-CA',
    { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })).replace(/\.$/, '')}.`;

/** Decode a Google encoded polyline (precision 5) into [lat, lng] pairs. */
function decodePolyline(str) {
  const points = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const axis of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta; else lng += delta;
    }
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

/** Lines drawn above the roads; clicks on them stay with their own popup. */
const liveLine = (coords, color, weight, extra) => L.polyline(coords, Object.assign({
  color, weight, opacity: 0.9, pane: 'liveLinesP', bubblingMouseEvents: false, lineCap: 'round'
}, extra));

/* ── Road events: closures, construction, restrictions ──────────────────── */
const EVENT_STYLES = {
  closure: { color: '#c62828', glyph: 'closed', label: 'Closure' },
  roadwork: { color: '#ef6c00', glyph: 'warning', label: 'Roadwork' },
  other: { color: '#b28704', glyph: 'warning', label: 'Road event' }
};
const eventKind = e => e.IsFullClosure || e.EventType === 'closures' ? 'closure'
  : e.EventType === 'roadwork' ? 'roadwork' : 'other';

const roadEvents = new ZoomGroup(async () => {
  const events = await fetch511('events');
  return events.filter(e => isFinite(e.Latitude) && isFinite(e.Longitude)).flatMap(e => {
    const style = EVENT_STYLES[eventKind(e)];
    const html = () => infoHtml(esc(e.RoadwayName || style.label),
      esc([e.EventSubType, e.IsFullClosure ? 'Full closure' : ''].filter(v => !blank(v)).join(' · ')),
      row('Details', esc(e.Description || '')) + row('Since', time511(e.StartDate)) +
      row('Until', time511(e.PlannedEndDate)) + row('Detour', esc(e.DetourInstructions || '')) +
      row('Updated', time511(e.LastUpdated)), NB511_NOTE + copied(e));
    const items = [{ layer: L.marker([e.Latitude, e.Longitude], { icon: poiIcon(style.color, style.glyph, 18), title: e.RoadwayName })
      .bindPopup(html, POPUP_OPTIONS) }];
    if (e.EncodedPolyline) {
      items.push({ layer: liveLine(decodePolyline(e.EncodedPolyline), style.color, 5,
        e.IsFullClosure ? {} : { dashArray: '8 6' }).bindPopup(html, POPUP_OPTIONS), minZoom: 9 });
    }
    return items;
  });
}, { refreshMinutes: 30 });

/* ── Winter road conditions (coloured road sections) ────────────────────── */
const ROAD_CONDITIONS = [          // first match wins
  [/closed/i, '#5f6368', 'Closed'],
  [/ice|icy/i, '#c62828', 'Ice'],
  [/partly covered/i, '#f9a825', 'Partly covered'],
  [/covered|snow|slush/i, '#ef6c00', 'Snow covered'],
  [/wet/i, '#1e88e5', 'Bare wet'],
  [/dry/i, '#2e7d32', 'Bare dry']
];
const conditionColor = c => (ROAD_CONDITIONS.find(([re]) => re.test(c || '')) || [, '#9e9e9e'])[1];

const roadConditions = new ZoomGroup(async () => {
  const rows = await fetch511('winterroads');
  return rows.filter(r => r.EncodedPolyline).map(r => {
    const cond = r['Primary Condition'] || 'Unknown';
    const secondary = Array.isArray(r['Secondary Conditions']) ? r['Secondary Conditions'].join(', ') : '';
    const html = () => infoHtml(esc(r.RoadwayName || 'Road'), esc(r.LocationDescription || ''),
      row('Condition', esc(cond)) + row('Also', esc(secondary)) + row('Visibility', esc(r.Visibility || '')) +
      row('Updated', time511(r.LastUpdated)), NB511_NOTE + copied(r));
    return { layer: liveLine(decodePolyline(r.EncodedPolyline), conditionColor(cond), 4).bindPopup(html, POPUP_OPTIONS) };
  });
}, { refreshMinutes: 30 });

/* ── Traffic cameras (the picture loads when the popup opens) ───────────── */
const trafficCameras = new ZoomGroup(async () => {
  const cams = await fetch511('webcams');
  const icon = poiIcon('#37474f', 'camera', 18);
  return cams.filter(c => isFinite(c.Latitude) && isFinite(c.Longitude)).map(c => {
    const views = (c.Views || []).filter(v => v.Url && v.Status !== 'Disabled');
    // a fresh picture each time the popup opens (?t= defeats the browser cache)
    const html = () => infoHtml(esc(c.Location || 'Traffic camera'), esc(c.Roadway || ''), '', NB511_NOTE,
      views.map(v => `<a href="${esc(v.Url)}" target="_blank" rel="noopener">` +
        `<img class="cam-img" alt="Camera view" src="${esc(v.Url)}?t=${Date.now()}"></a>`).join(''));
    return { layer: L.marker([c.Latitude, c.Longitude], { icon, title: c.Location })
      .bindPopup(html, Object.assign({}, POPUP_OPTIONS, { maxWidth: 360, minWidth: 300 })) };
  });
}, { minZoom: 7, refreshMinutes: 60 });

/* ── Ferries (river ferries and island ferries) ─────────────────────────── */
const ferries = new ZoomGroup(async () => {
  const list = await fetch511('ferries');
  return list.filter(f => isFinite(f.Latitude) && isFinite(f.Longitude)).map(f => {
    const ok = /in service/i.test(f.Status || '');
    const html = () => infoHtml(esc(f.Name) + ' ferry', esc(f.Area || ''),
      row('Status', esc(f.Status || '')) + row('Delays', f.Delays && f.Delays !== 'None' ? esc(f.Delays) : '') +
      row('Disruption', f.ServiceDisruption && f.ServiceDisruption !== 'None' ? esc(f.ServiceDisruption) : '') +
      row('Updated', time511(f.LastUpdated)), NB511_NOTE + copied(f));
    return { layer: L.marker([f.Latitude, f.Longitude], { icon: poiIcon(ok ? '#00838f' : '#78909c', 'ferry', 20), title: f.Name })
      .bindPopup(html, POPUP_OPTIONS) };
  });
}, { refreshMinutes: 30 });

/* ── Weather radar (ECCC GeoMet, 1 km composite) ────────────────────────────
   Refreshed every 6 minutes while it is on. */
const winterMonths = [10, 11, 0, 1, 2, 3];          // Nov–Apr (getMonth() is 0-based)
const RADAR_LAYER = winterMonths.includes(new Date().getMonth()) ? 'RADAR_1KM_RSNO' : 'RADAR_1KM_RRAI';
const weatherRadar = L.tileLayer.wms('https://geo.weather.gc.ca/geomet', {
  layers: RADAR_LAYER, format: 'image/png', transparent: true, version: '1.3.0',
  opacity: 0.65, pane: 'radarP', crossOrigin: 'anonymous'
});
let radarTimer = null;
weatherRadar.on('add', () => {
  radarTimer = setInterval(() => weatherRadar.setParams({ _t: Date.now() }), 6 * 60000);
});
weatherRadar.on('remove', () => clearInterval(radarTimer));
