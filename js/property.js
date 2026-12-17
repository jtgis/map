/* ==========================================================================
   nbmap — property information popups
   --------------------------------------------------------------------------
   With the Parcels layer on (zoom 15+, where parcel lines show) and no tool
   open, clicking the map looks up the property at that point and shows it in
   a popup, with its lot outlined. Two GeoNB services are queried at the
   click point (both allow cross-origin requests):
     GeoNB_SNB_Pan      Service New Brunswick property assessment: PAN, civic
                        address, description, assessed value, tax levy,
                        last sale, taxing authority
     GeoNB_SNB_Parcels  the land parcel: PID, county, lot area
   A parcel can hold several assessment accounts (condos, units), so every
   PAN found at the point is listed.

   Depends on: Leaflet, `map`, `parcels`, GEONB (layers.js), `activeTool`
               (tools.js).
   ========================================================================== */

const PROPERTY_SERVICES = {
  pan: GEONB + 'GeoNB_SNB_Pan/MapServer/0/query',
  parcel: GEONB + 'GeoNB_SNB_Parcels/MapServer/0/query'
};
const MAX_ACCOUNTS = 6;         // listed in one popup; more are counted

let propertyLookup = 0;         // id of the newest lookup, so late answers are dropped

/** Features at a point (with outlines in WGS84 when `geometry`), or an error. */
function queryPoint(url, latlng, geometry) {
  const params = new URLSearchParams({
    geometry: `${latlng.lng},${latlng.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326,
    spatialRel: 'esriSpatialRelIntersects', outFields: '*',
    returnGeometry: geometry, outSR: 4326, f: 'json'
  });
  return fetch(url + '?' + params)
    .then(r => r.json())
    .then(d => { if (d.error) throw new Error(d.error.message); return d.features || []; });
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const blank = v => v == null || String(v).trim() === '';
const money = (v, cents) => '$' + Number(v).toLocaleString('en-CA',
  { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

/** "3/26/2021" (the service's format) → "Mar 26, 2021". */
function saleDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s || '');
  if (!m) return s || '';
  return new Date(+m[3], m[1] - 1, +m[2]).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Lot area in m² → "905 m² · 0.22 acres" (hectares for big lots). */
function lotArea(m2) {
  if (!m2) return '';
  const ac = (m2 * 0.000247105).toFixed(2);
  return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha · ${ac} acres` : `${Math.round(m2).toLocaleString('en-CA')} m² · ${ac} acres`;
}

const row = (label, value) => blank(value) ? '' : `<tr><th>${label}</th><td>${value}</td></tr>`;

/** Popup HTML for one assessment account. */
function accountHtml(a) {
  const title = blank(a.Location) ? 'No civic address' : esc(a.Location);
  const sub = [a.Descript, a.TA_Desc].filter(v => !blank(v)).map(esc).join(' · ');
  return `<div class="prop-title">${title}</div>` +
    (sub ? `<div class="prop-sub">${sub}</div>` : '') +
    '<table class="prop-table">' +
    row(`Assessed value${blank(a.Assess_Yr) ? '' : ' (' + esc(a.Assess_Yr) + ')'}`, blank(a.Assess_Val) ? '' : money(a.Assess_Val)) +
    row('Tax levy', blank(a.Tax_Levy) ? '' : money(a.Tax_Levy, true)) +
    row('Previous levy', blank(a.Tax_Levy_Prev) ? '' : money(a.Tax_Levy_Prev, true)) +
    row('Last sale', a.Sale_Val ? `${money(a.Sale_Val)}${blank(a.Trans_Date) ? '' : ' · ' + esc(saleDate(a.Trans_Date))}` : '') +
    row('PAN', blank(a.Pan) ? '' : esc(a.Pan)) +
    '</table>';
}

/** Popup HTML for everything found at the point. */
function propertyHtml(accounts, parcel) {
  let html = '';
  accounts.slice(0, MAX_ACCOUNTS).forEach((f, i) => {
    html += (i ? '<hr class="prop-sep">' : '') + accountHtml(f.attributes);
  });
  if (accounts.length > MAX_ACCOUNTS) {
    html += `<div class="prop-sub">…and ${accounts.length - MAX_ACCOUNTS} more accounts on this parcel</div>`;
  }
  if (parcel) {
    const p = parcel.attributes;
    if (!accounts.length) html += '<div class="prop-title">Parcel</div><div class="prop-sub">No assessment record at this point</div>';
    html += '<table class="prop-table">' + row('PID', blank(p.PID) ? '' : esc(p.PID)) +
      row('Lot area', lotArea(p.Shape_Area)) + row('County', blank(p.COUNTY) ? '' : esc(p.COUNTY)) + '</table>';
  }
  return `<div class="prop-popup">${html}<div class="prop-note">Service New Brunswick assessment and parcel data via GeoNB. For information only; not a legal record.</div></div>`;
}

/** Esri polygon rings ([x, y] in WGS84) → Leaflet [lat, lng] rings. */
const ringsOf = f => (f.geometry && f.geometry.rings || []).map(r => r.map(([x, y]) => [y, x]));

function showPropertyInfo(latlng) {
  const id = ++propertyLookup;
  const outline = L.layerGroup().addTo(map);
  // autoPan padding keeps the popup clear of the wordmark (top) and the toolbars
  const popup = L.popup({ maxWidth: 320, className: 'prop-leaflet-popup',
    autoPanPaddingTopLeft: [80, 110], autoPanPaddingBottomRight: [80, 40] })
    .setLatLng(latlng)
    .setContent('<div class="prop-popup prop-sub">Looking up property…</div>')
    .openOn(map);
  popup.on('remove', () => outline.remove());

  Promise.all([
    queryPoint(PROPERTY_SERVICES.pan, latlng, true),
    queryPoint(PROPERTY_SERVICES.parcel, latlng, true)
  ]).then(([accounts, parcels]) => {
    if (id !== propertyLookup || !map.hasLayer(popup)) return;
    const parcel = parcels[0];
    if (!accounts.length && !parcel) {
      popup.setContent('<div class="prop-popup prop-sub">No property here.</div>');
      return;
    }
    popup.setContent(propertyHtml(accounts, parcel));
    // outline the lot: the parcel, or the assessment polygons if there is no parcel
    const shapes = parcel ? [parcel] : accounts;
    shapes.forEach(f => L.polygon(ringsOf(f), {
      color: '#0b5cad', weight: 2.5, fillColor: '#0b5cad', fillOpacity: 0.12, interactive: false
    }).addTo(outline));
  }).catch(() => {
    if (id === propertyLookup && map.hasLayer(popup)) {
      popup.setContent('<div class="prop-popup prop-sub">Couldn’t reach GeoNB for property information. Try again in a moment.</div>');
    }
  });
}

// Clicks go to the open tool first (measure, draw, coordinates...); property
// lookups only happen with no tool open and the parcel lines on screen.
map.on('click', e => {
  if (activeTool || !map.hasLayer(parcels) || map.getZoom() < parcels.options.minZoom) return;
  showPropertyInfo(e.latlng);
});
