/* ==========================================================================
   nbmap — click information popups
   --------------------------------------------------------------------------
   With no tool open, clicking the map looks up what is at that point in
   every server-drawn layer that is on and shows it in one popup:
   * Property (Parcels layer on, z15+): assessment and parcel data, with the
     lot outlined. Two GeoNB services are queried:
       GeoNB_SNB_Pan      Service New Brunswick property assessment: PAN,
                          civic address, description, assessed value, tax
                          levy, last sale, taxing authority
       GeoNB_SNB_Parcels  the land parcel: PID, county, lot area
     A parcel can hold several assessment accounts (condos, units), so
     every PAN found at the point is listed. The provincial flood hazard
     map is always checked too, so a lot in a mapped flood area says so.
   * Each layer in INFO_LAYERS (js/overlays.js) that is on and at its
     zoom: civic addresses, floods, wetlands, boundaries...
   Markers (schools, health, 511) have their own popups and take their
   own clicks.

   Depends on: Leaflet, `map`, `parcels`, GEONB (layers.js), INFO_LAYERS,
               infoHtml, row, esc, blank, POPUP_OPTIONS (overlays.js),
               `activeTool` (tools.js).
   ========================================================================== */

const PROPERTY_SERVICES = {
  pan: GEONB + 'GeoNB_SNB_Pan/MapServer/0/query',
  parcel: GEONB + 'GeoNB_SNB_Parcels/MapServer/0/query',
  flood: GEONB + 'GeoNB_ENV_Flood/MapServer/2/query'
};
const MAX_ACCOUNTS = 6;         // listed in one popup; more are counted

let infoLookup = 0;             // id of the newest lookup, so late answers are dropped

/**
 * Features at a point, or within `tolerance` screen pixels of it (for
 * points and lines). With `geometry`, outlines come back in WGS84.
 */
function queryPoint(url, latlng, geometry, tolerance = 0, max = 50) {
  let geom = { geometry: `${latlng.lng},${latlng.lat}`, geometryType: 'esriGeometryPoint' };
  if (tolerance) {
    const p = map.latLngToLayerPoint(latlng);
    const sw = map.layerPointToLatLng(p.add([-tolerance, tolerance]));
    const ne = map.layerPointToLatLng(p.add([tolerance, -tolerance]));
    geom = { geometry: [sw.lng, sw.lat, ne.lng, ne.lat].join(','), geometryType: 'esriGeometryEnvelope' };
  }
  const params = new URLSearchParams(Object.assign(geom, {
    inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: '*',
    returnGeometry: geometry, outSR: 4326, resultRecordCount: max, f: 'json'
  }));
  return fetch(url + '?' + params)
    .then(r => r.json())
    .then(d => { if (d.error) throw new Error(d.error.message); return (d.features || []).slice(0, max); });
}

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

/** Popup HTML for the property at the point (flood: the flood hazard class there, if any). */
function propertyHtml(accounts, parcel, flood) {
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
  if (flood) {
    html += `<div class="prop-flood">In a mapped ${esc(floodLabel(flood.attributes.DESCR).replace(/ area$/, ''))} area</div>`;
  }
  return `<div class="prop-popup">${html}<div class="prop-note">Service New Brunswick assessment and parcel data via GeoNB. For information only; not a legal record.</div></div>`;
}

/** Esri polygon rings ([x, y] in WGS84) → Leaflet [lat, lng] rings. */
const ringsOf = f => (f.geometry && f.geometry.rings || []).map(r => r.map(([x, y]) => [y, x]));

/** Look up the property at the point: { html, shapes } or null when there is none. */
async function propertyInfo(latlng) {
  const [accounts, parcels, floods] = await Promise.all([
    queryPoint(PROPERTY_SERVICES.pan, latlng, true),
    queryPoint(PROPERTY_SERVICES.parcel, latlng, true),
    queryPoint(PROPERTY_SERVICES.flood, latlng, false).catch(() => [])   // extra; never blocks the rest
  ]);
  const parcel = parcels[0];
  if (!accounts.length && !parcel) return null;
  // outline the lot: the parcel, or the assessment polygons if there is no parcel
  return { html: propertyHtml(accounts, parcel, floods[0]), shapes: parcel ? [parcel] : accounts };
}

/** Is a layer on and drawn at the current zoom? */
const showing = layer => map.hasLayer(layer) && map.getZoom() >= (layer.options.minZoom || 0);

/** Look up everything at the point in the layers that are on, and show it in one popup. */
function showInfo(latlng) {
  const withProperty = showing(parcels);
  const layers = INFO_LAYERS.filter(l => showing(l.layer));
  if (!withProperty && !layers.length) return;

  const id = ++infoLookup;
  const outline = L.layerGroup().addTo(map);
  const popup = L.popup(POPUP_OPTIONS)
    .setLatLng(latlng)
    .setContent(`<div class="prop-popup prop-sub">Looking up ${withProperty ? 'property' : 'this spot'}…</div>`)
    .openOn(map);
  popup.on('remove', () => outline.remove());

  const lookups = layers.map(l => Promise.all(l.ids.map(layerId =>
    queryPoint(`${GEONB}${l.service}/MapServer/${layerId}/query`, latlng, false, l.tolerance, l.max)
      .then(features => features.map(f => ({ attributes: f.attributes, layerId })))
  )).then(found => found.flat().slice(0, l.max).map(r => l.html(r.attributes, r)).join('<hr class="prop-sep">')));
  if (withProperty) lookups.unshift(propertyInfo(latlng));

  Promise.allSettled(lookups).then(results => {
    if (id !== infoLookup || !map.hasLayer(popup)) return;
    const sections = [];
    let failed = 0;
    results.forEach((r, i) => {
      if (r.status === 'rejected') { failed++; return; }
      if (withProperty && i === 0) {
        if (!r.value) return;
        sections.push(r.value.html);
        r.value.shapes.forEach(f => L.polygon(ringsOf(f), {
          color: '#0b5cad', weight: 2.5, fillColor: '#0b5cad', fillOpacity: 0.12, interactive: false
        }).addTo(outline));
      } else if (r.value) {
        sections.push(r.value);
      }
    });
    if (sections.length) {
      popup.setContent(sections.join('<hr class="prop-sep">'));
    } else if (failed) {
      popup.setContent('<div class="prop-popup prop-sub">Couldn’t reach GeoNB. Try again in a moment.</div>');
    } else {
      popup.setContent(`<div class="prop-popup prop-sub">Nothing ${withProperty ? 'on record' : 'from the layers that are on'} here.</div>`);
      setTimeout(() => { if (id === infoLookup) map.closePopup(popup); }, 1500);
    }
  });
}

// Clicks go to the open tool first (measure, draw, coordinates...); lookups
// only happen with no tool open.
map.on('click', e => {
  if (!activeTool) showInfo(e.latlng);
});
