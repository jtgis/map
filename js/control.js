/* ==========================================================================
   nbmap — layer control with legend and groups
   --------------------------------------------------------------------------
   Loaded after every file that creates layers (layers.js, overlays.js,
   live.js). Layers on at start were added to the map where they were made;
   everything else is off until switched on here.

   Each entry: [label, layer, legend]. The legend swatch is part of the label
   HTML, so it survives the control re-rendering (no observers needed).
   legend: { swatch: fill, border } | { line: colour, style: 'dashed'|'thin' }
         | { text: true } | { poi: colour, glyph }
   ========================================================================== */
const LAYER_GROUPS = [
  ['Base map', [
    ['Esri Imagery',     imagery,       { swatch: '#667', border: '#444' }],
    ['Hillshade',        hillshade,     { swatch: '#c8c0b8', border: '#999' }],
    ['Land Cover',       landCover,     { swatch: '#8db360', border: '#6a9a40' }],
    ['Contours',         contours,      { line: '#a57d4b' }],
    ['Place Names',      placeNames,    { text: true }]
  ]],
  ['Water and nature', [
    ['Hydrography',      hydro,         { swatch: '#78a5cd', border: '#5a8ab8' }],
    ['Regulated Wetlands', wetlands,    { swatch: '#7cc0a0', border: '#28825f' }],
    ['Crown Land',       crownLand,     { swatch: '#8cbe6e', border: '#6a9a4e' }],
    ['Wildlife Refuges', wildlife,      { swatch: '#4c7300', border: '#385a00' }],
    ['National Parks',   nationalParks, { swatch: '#385a00', border: '#284600' }],
    ['Provincial Parks', parks,         { swatch: '#4c7300', border: '#385a00' }],
    ['City Parks',       cityParks,     { swatch: '#90c75e', border: '#64a03c' }]
  ]],
  ['Roads and travel', [
    ['Roads',            roads,         { line: '#e64c00' }],
    ['Road Casing',      roadCasing,    { line: '#b2b2b2' }],
    ['Railway',          railway,       { line: '#323232' }],
    ['Hiking Trails',    hikingTrails,  { line: '#e63946', style: 'dashed' }],
    ['Road Closures and Work (511)', roadEvents, { poi: '#c62828', glyph: 'closed' }],
    ['Winter Road Conditions (511)', roadConditions, { line: '#ef6c00' }],
    ['Traffic Cameras (511)', trafficCameras, { poi: '#37474f', glyph: 'camera' }],
    ['Ferries (511)',    ferries,       { poi: '#00838f', glyph: 'ferry' }]
  ]],
  ['Community', [
    ['Schools',          schools,       { poi: SCHOOL_COLOR, glyph: 'school' }],
    ['Hospitals, Clinics and Pharmacies', healthCare, { poi: '#c62828', glyph: 'cross' }]
  ]],
  ['Property', [
    ['Parcels (click for property info)', parcels, { line: '#b2b2b2', style: 'thin' }],
    ['Civic Addresses',  civicAddresses, { text: true }],
    ['Buildings',        buildings,     { swatch: '#a06e46', border: '#825532' }]
  ]],
  ['Hazards and environment', [
    ['Flood Hazard Areas', floodHazard, { swatch: '#7fb2f2', border: '#005ce6' }],
    ['Historical Floods (1973, 2008, 2018)', historicalFloods, { swatch: '#8fb6dd', border: '#003ca0' }],
    ['Coastal Erosion',  coastalErosion, { swatch: '#e53935', border: '#a80000' }],
    ['Protected Wellfields', wellfields, { swatch: '#ffbebe', border: '#999' }],
    ['Contaminated Site Files', contaminatedSites, { swatch: '#fff', border: '#1e6fd9' }],
    ['Water Quality Stations', waterQuality, { swatch: '#ffff00', border: '#555' }],
    ['Weather Radar',    weatherRadar,  { swatch: '#7ed0f5', border: '#2a86c7' }]
  ]],
  ['Boundaries', [
    ['Counties',         counties,      { line: '#64412d' }],
    ['Parishes',         parishes,      { line: '#826450', style: 'dashed' }],
    ['Local Governments', localGovernments, { line: '#6e3296' }],
    ['Provincial Electoral Districts', electoralDistricts, { line: '#be3c1e' }],
    ['First Nations Lands', firstNations, { swatch: '#e3c4a3', border: '#aa5a1e' }]
  ]]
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
  } else if (legend.poi) {
    swatch = poiSymbol(legend.poi, legend.glyph, 16);
  }
  return swatch + name;
}

/**
 * Leaflet's layer control with a heading above the first layer of each
 * group. _addItem is the control's internal hook that adds one row, called
 * in order every time the list is rebuilt.
 */
const GroupedLayers = L.Control.Layers.extend({
  _addItem(obj) {
    const heading = obj.layer._groupHeading;
    if (heading) {
      L.DomUtil.create('div', 'layer-group-heading', this._overlaysList).textContent = heading;
    }
    return L.Control.Layers.prototype._addItem.call(this, obj);
  }
});

const overlays = {};
LAYER_GROUPS.forEach(([heading, entries]) => entries.forEach(([name, layer, legend], i) => {
  if (i === 0) layer._groupHeading = heading;
  overlays[legendLabel(name, legend)] = layer;
}));
new GroupedLayers(null, overlays, { collapsed: true, sortLayers: false }).addTo(map);

L.control.scale({ imperial: true, metric: true }).addTo(map);

// On at start (zoom permitting): schools and civic addresses. Every other new
// layer in overlays.js and live.js waits for the layer control.
schools.addTo(map);
civicAddresses.addTo(map);
