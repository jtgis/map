/* ==========================================================================
   nbmap — search: addresses, streets, places, PIDs, PANs and coordinates
   --------------------------------------------------------------------------
   One box at the top left. As you type, it asks GeoNB (CORS-enabled) and
   lists what matches:
     "350 carleton st fredericton"  civic addresses  (GeoNB_DPS_Civic_Address)
     "carleton st fredericton"      streets          (same service)
     "grand lake", "shediac"        place names      (GeoNB_NRCan_PlaceNames)
     "75121723"                     a PID or PAN     (Parcels, PAN services)
     "45.96, -66.64"                coordinates
   Words can be in any order; street types (St, Rd, Ave...) are optional,
   and a town name narrows the search. Picking an address, PID or PAN zooms
   to it and opens its property popup (js/info.js); picking a street, place
   or coordinates zooms there and marks it.

   Depends on: Leaflet, `map`, GEONB, parcels (layers.js), esc, blank
               (overlays.js), showInfo (info.js, called after load).
   ========================================================================== */

const SEARCH = {
  address: GEONB + 'GeoNB_DPS_Civic_Address/MapServer/0/query',
  places: [0, 1, 2, 3].map(id => GEONB + `GeoNB_NRCan_PlaceNames/MapServer/${id}/query`),
  parcel: GEONB + 'GeoNB_SNB_Parcels/MapServer/0/query',
  pan: GEONB + 'GeoNB_SNB_Pan/MapServer/0/query'
};
const SEARCH_LIMIT = 8;          // results shown
/** Words left out of the text match: street types and the province. */
const SKIP_WORDS = new Set(['ST', 'STREET', 'RD', 'ROAD', 'AVE', 'AV', 'AVENUE', 'DR', 'DRIVE', 'CRES',
  'CRESCENT', 'CT', 'CRT', 'COURT', 'LN', 'LANE', 'BLVD', 'BOULEVARD', 'HWY', 'HIGHWAY', 'PL', 'PLACE',
  'TERR', 'CIR', 'RUE', 'CH', 'CHEMIN', 'NB', 'N.B.', 'NEW', 'BRUNSWICK']);

/** Text → upper-case words for SQL, quotes doubled. */
const searchWords = text => text.toUpperCase().replace(/[^\p{L}\p{N}'\- ]/gu, ' ').split(/\s+/)
  .filter(Boolean).map(w => w.replace(/'/g, "''"));

/** GeoNB query (POST: long WHERE clauses stay out of the URL). */
async function searchQuery(url, params) {
  const body = new URLSearchParams(Object.assign({ outFields: '*', returnGeometry: true, outSR: 4326, f: 'json' }, params));
  const d = await (await fetch(url, { method: 'POST', body })).json();
  if (d.error) throw new Error(d.error.message);
  return d.features || [];
}

/** Title-case GeoNB's upper-case names: "SAINT-MARCEL" → "Saint-Marcel". */
const titleCase = s => String(s || '').toLowerCase().replace(/(^|[\s\-'’.])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

/* ── The searches ────────────────────────────────────────────────────────
   Each returns results: { title, sub, kind, latlng, zoom, rings?, info? }.
   `info` means: open the property popup there. */

/** "45.96, -66.64" (or "45.96 66.64": NB is west, so the longitude is negative). */
function searchCoordinates(text) {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return [];
  let [a, b] = [parseFloat(m[1]), parseFloat(m[2])];
  if (Math.abs(a) > 60 && Math.abs(b) < 60) [a, b] = [b, a];       // "lng, lat"
  if (a < 40 || a > 52 || Math.abs(b) < 60 || Math.abs(b) > 72) return [];
  b = -Math.abs(b);
  return [{ title: `${a.toFixed(5)}, ${b.toFixed(5)}`, sub: 'Coordinates', kind: 'coords', latlng: L.latLng(a, b), zoom: 15 }];
}

/** An 8-digit PID or PAN. */
async function searchIds(text) {
  const id = text.trim();
  if (!/^\d{8}$/.test(id)) return [];
  const [pids, pans] = await Promise.all([
    searchQuery(SEARCH.parcel, { where: `PID = '${id}'`, outFields: 'PID,COUNTY' }).catch(() => []),
    searchQuery(SEARCH.pan, { where: `Pan = '${id}'`, outFields: 'Pan,Location' }).catch(() => [])
  ]);
  const asResult = (f, title, sub) => {
    const rings = f.geometry.rings.map(r => r.map(([x, y]) => [y, x]));
    return { title, sub, kind: 'lot', rings, latlng: L.polygon(rings).getBounds().getCenter(), info: true };
  };
  return [
    ...pids.map(f => asResult(f, `PID ${f.attributes.PID}`, `Parcel · ${titleCase(f.attributes.COUNTY)} County`)),
    ...pans.map(f => asResult(f, `PAN ${f.attributes.Pan}`, blank(f.attributes.Location) ? 'Assessment account' : f.attributes.Location))
  ];
}

/** Each word must appear in the address or its community. */
const wordsClause = (words, fields) => words.map(w =>
  '(' + fields.map(f => `UPPER(${f}) LIKE '%${w}%'`).join(' OR ') + ')').join(' AND ');

/** "350 carleton st fredericton" → civic addresses; "carleton st" → streets. */
async function searchAddresses(text) {
  const all = searchWords(text);
  const num = /^\d+$/.test(all[0] || '') ? parseInt(all[0], 10) : null;
  const words = all.slice(num != null ? 1 : 0).filter(w => !SKIP_WORDS.has(w) && w.length > 1);
  if (!words.length) return [];
  const where = (num != null ? `CIVIC_NUM = ${num} AND ` : '') + wordsClause(words, ['ADDR_DESC', 'COMMUNITY']);
  const features = await searchQuery(SEARCH.address, {
    where, outFields: 'CIVIC_NUM,NUM_SUFFIX,STREET,ST_TYPE_E,COMMUNITY,COUNTY',
    resultRecordCount: num != null ? SEARCH_LIMIT : 400
  });
  const street = a => titleCase([a.STREET, a.ST_TYPE_E].filter(v => !blank(v)).join(' '));
  const place = a => [a.COMMUNITY, !blank(a.COUNTY) && !/county/i.test(a.COMMUNITY || '') ? a.COUNTY + ' County' : '']
    .filter(v => !blank(v)).map(titleCase).join(' · ');
  const at = f => L.latLng(f.geometry.y, f.geometry.x);
  if (num != null) {
    return features.map(f => ({ title: `${f.attributes.CIVIC_NUM}${f.attributes.NUM_SUFFIX || ''} ${street(f.attributes)}`,
      sub: place(f.attributes), kind: 'address', latlng: at(f), zoom: 18, info: true }));
  }
  // no house number: one result per street and community, for streets whose
  // own name matches (not every street in a town that matched)
  const seen = new Map();
  const unquoted = words.map(w => w.replace(/''/g, "'"));
  features.filter(f => unquoted.some(w => String(f.attributes.STREET || '').toUpperCase().includes(w))).forEach(f => {
    const key = street(f.attributes) + '|' + f.attributes.COMMUNITY;
    if (!seen.has(key)) seen.set(key, { title: street(f.attributes), sub: 'Street · ' + place(f.attributes),
      kind: 'street', latlng: at(f), zoom: 16 });
  });
  return [...seen.values()];
}

/** Communities, lakes, rivers, hills... from the Canadian Geographical Names Database. */
async function searchPlaces(text) {
  const words = searchWords(text).filter(w => !SKIP_WORDS.has(w) || w === 'NEW');
  if (!words.length || /^\d/.test(words[0])) return [];
  const where = words.map(w => `UPPER(GEONAME) LIKE '%${w}%'`).join(' AND ');
  const lists = await Promise.all(SEARCH.places.map(url =>
    searchQuery(url, { where, outFields: 'GEONAME,GENERIC,CATEGORY,LOCATION', resultRecordCount: 20 }).catch(() => [])));
  // "St. Stephen", "Saint-Léonard": compare names without the saint prefix
  const norm = n => String(n).toUpperCase().replace(/\b(SAINTE?|STE?)\b\.?[\s-]*/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const typed = norm(words.join(' ').replace(/''/g, "'"));
  return lists.flat().map(f => {
    const a = f.attributes;
    const populated = a.CATEGORY === 'Populated Place';
    const name = norm(a.GEONAME);
    return { title: a.GEONAME, sub: [a.GENERIC, blank(a.LOCATION) ? '' : a.LOCATION + ' County'].filter(v => !blank(v)).join(' · '),
      kind: 'place', latlng: L.latLng(f.geometry.y, f.geometry.x), zoom: populated ? 13 : 12,
      // exact names first, then names that start with what was typed; towns before other features
      rank: (name === typed ? 0 : name.startsWith(typed) ? 2 : 4) + (populated ? 0 : 1) };
  }).sort((x, y) => x.rank - y.rank);
}

/** Every search that fits the text, merged: places first unless a house number was typed. */
async function runSearch(text) {
  const coords = searchCoordinates(text);
  if (coords.length) return coords;
  const ids = await searchIds(text);
  if (ids.length) return ids;
  const [addresses, places] = await Promise.all([
    searchAddresses(text).catch(() => []), searchPlaces(text).catch(() => [])
  ]);
  const hasNumber = /^\s*\d/.test(text);
  const merged = hasNumber ? [...addresses, ...places.slice(0, 2)]
    : [...places.slice(0, 4), ...addresses.slice(0, 4), ...places.slice(4)];
  return merged.slice(0, SEARCH_LIMIT);
}

/* ── The box ──────────────────────────────────────────────────────────── */
const searchBox = document.getElementById('search');
const searchInput = document.getElementById('search-input');
const searchList = document.getElementById('search-results');
let searchResults = [], searchActive = -1, searchSeq = 0, searchTimer = null;
const searchMark = L.layerGroup().addTo(map);

// keep map gestures (drag, scroll zoom, clicks) off the box
L.DomEvent.disableClickPropagation(searchBox);
L.DomEvent.disableScrollPropagation(searchBox);

function renderResults(message) {
  searchList.innerHTML = message
    ? `<li class="search-msg">${message}</li>`
    : searchResults.map((r, i) => `<li role="option" data-i="${i}" class="${i === searchActive ? 'active' : ''}">` +
        `<span class="search-kind search-${r.kind}"></span><span><b>${esc(r.title)}</b>` +
        (r.sub ? `<small>${esc(r.sub)}</small>` : '') + '</span></li>').join('');
  searchBox.classList.toggle('has-results', !!(message || searchResults.length));
}

async function updateSearch() {
  const text = searchInput.value.trim();
  const seq = ++searchSeq;
  if (text.length < 3) { searchResults = []; renderResults(); return; }
  renderResults('Searching…');
  try {
    const results = await runSearch(text);
    if (seq !== searchSeq) return;          // a newer search has started
    searchResults = results; searchActive = results.length ? 0 : -1;
    renderResults(results.length ? '' : 'No matches. Try a street name and town, a place, or a PID.');
  } catch (err) {
    if (seq === searchSeq) renderResults('Search is unavailable right now. Try again in a moment.');
  }
}

function chooseResult(r) {
  if (!r) return;
  searchMark.clearLayers();
  searchInput.value = r.title;
  searchResults = []; renderResults();
  searchInput.blur();
  // no animation, so the view is final when the property popup is opened
  if (r.rings) {
    L.polygon(r.rings, { color: '#0b5cad', weight: 2.5, fillOpacity: 0.08, interactive: false }).addTo(searchMark);
    map.fitBounds(L.polygon(r.rings).getBounds(), { maxZoom: 18, padding: [60, 60], animate: false });
    if (map.getZoom() < 15) map.setZoom(15, { animate: false });
  } else {
    map.setView(r.latlng, r.zoom, { animate: false });
  }
  if (r.info) {
    if (!map.hasLayer(parcels)) parcels.addTo(map);     // the property popup needs parcels on
    showInfo(r.latlng);
  } else {
    L.marker(r.latlng, { icon: poiIcon('#0b5cad', 'pin', 26), interactive: false }).addTo(searchMark);
  }
}

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(updateSearch, 300);
});
searchInput.addEventListener('focus', () => {
  if (searchInput.value.trim().length >= 3 && !searchResults.length) updateSearch();
});
searchInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!searchResults.length) return;
    e.preventDefault();
    searchActive = (searchActive + (e.key === 'ArrowDown' ? 1 : -1) + searchResults.length) % searchResults.length;
    renderResults();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (searchResults.length) chooseResult(searchResults[Math.max(searchActive, 0)]);
    else { clearTimeout(searchTimer); updateSearch(); }
  } else if (e.key === 'Escape') {
    searchResults = []; renderResults(); searchInput.blur();
  }
});
// pick with the mouse (mousedown: before the input loses focus)
searchList.addEventListener('mousedown', e => {
  const li = e.target.closest('li[data-i]');
  if (li) { e.preventDefault(); chooseResult(searchResults[+li.dataset.i]); }
});
// the clear (×) button of a type="search" input
searchInput.addEventListener('search', () => {
  if (!searchInput.value) { searchMark.clearLayers(); searchResults = []; renderResults(); }
});
document.addEventListener('mousedown', e => {
  if (!searchBox.contains(e.target)) { searchResults = []; renderResults(); }
});
