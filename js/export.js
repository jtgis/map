/* ==========================================================================
   nbmap — export the current view as PNG or GeoTIFF
   --------------------------------------------------------------------------
   Depends on: Leaflet, `map`, MAP_BACKGROUND, nbOutline, nbFill, landCover
   (layers.js), ACTIONS/$/downloadBlob
   (tools.js). html2canvas is loaded on first use only, so it costs nothing
   for visitors who never export.

   How the capture works
   ---------------------
   The Esri imagery tiles (always on, as the background around New
   Brunswick) can't be read back by html2canvas, so they are hidden during
   capture and fetched instead as ONE image from Esri's export endpoint
   (CORS-enabled) for exactly the current extent. The fill that covers the
   imagery inside NB and the NB-clipped Land Cover are drawn from the
   outline; everything else is captured with html2canvas and drawn on top.

   GeoTIFF georeferencing
   ----------------------
   The map is displayed in Web Mercator, so the screenshot's pixels are
   uniform in Mercator metres, not in degrees. The GeoTIFF is therefore
   tagged EPSG:3857 with Mercator coordinates. (Tagging it as EPSG:4326,
   as the old code did, misplaced features toward the top/bottom edges.)
   ========================================================================== */

const HTML2CANVAS_URL = 'https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js';
let html2canvasLoading = null;

/** Load html2canvas once, on demand. */
function loadHtml2canvas() {
  if (window.html2canvas) return Promise.resolve(window.html2canvas);
  if (!html2canvasLoading) {
    html2canvasLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HTML2CANVAS_URL;
      s.onload = () => resolve(window.html2canvas);
      s.onerror = () => { html2canvasLoading = null; reject(new Error('could not load html2canvas')); };
      document.head.appendChild(s);
    });
  }
  return html2canvasLoading;
}

/** Current view extent in Web Mercator metres: { xmin, ymin, xmax, ymax }. */
function mercatorExtent() {
  const b = map.getBounds();
  const sw = L.CRS.EPSG3857.project(b.getSouthWest());
  const ne = L.CRS.EPSG3857.project(b.getNorthEast());
  return { xmin: sw.x, ymin: sw.y, xmax: ne.x, ymax: ne.y };
}

/** Load an image that can be drawn on a canvas and read back (null on failure, e.g. no CORS). */
function loadImage(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);   // export the rest of the map without it
    img.src = url;
  });
}

/** Fetch Esri World Imagery for the extent as one image (null on failure). */
function fetchImagery(ext, w, h) {
  return loadImage('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export' +
    `?bbox=${ext.xmin},${ext.ymin},${ext.xmax},${ext.ymax}&bboxSR=3857&imageSR=3857` +
    `&size=${w},${h}&format=jpg&f=image`);
}

/** Trace the New Brunswick outline on a canvas, in map-container pixels. */
function traceOutline(ctx, rings) {
  ctx.beginPath();
  rings.forEach(poly => poly.forEach(ring => ring.forEach(([lat, lng], i) => {
    const p = map.latLngToContainerPoint([lat, lng]);
    ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y);
  })));
}

/** Capture the map as a canvas the size of the map element (CSS pixels). */
async function captureMap(ext) {
  const container = map.getContainer();
  const w = container.offsetWidth, h = container.offsetHeight;
  const imageryPane = map.getPane('imageryP');
  const html2canvas = await loadHtml2canvas();

  // The NB fill and the clipped Land Cover are SVGs html2canvas doesn't draw
  // reliably, so they are drawn here too, from the outline.
  const fillOn = map.hasLayer(nbFill), landCoverOn = map.hasLayer(landCover);
  const skipPanes = ['nbFillP', 'landcoverP'].map(n => map.getPane(n));

  // Hide the imagery tiles and make the map background transparent, otherwise
  // html2canvas paints the opaque background over the imagery drawn below.
  imageryPane.style.display = 'none';
  container.style.background = 'transparent';
  try {
    const [rings, imageryImg, landCoverImg, overlay] = await Promise.all([
      nbOutline.catch(() => null),
      fetchImagery(ext, w, h),
      landCoverOn ? loadImage(landCover.imageUrl([ext.xmin, ext.ymin, ext.xmax, ext.ymax], w, h)) : null,
      html2canvas(container, {
        useCORS: true, allowTaint: false, logging: false, scale: 1, backgroundColor: null,
        // leave toolbar, layer control, scale bar and credits out of the picture
        ignoreElements: el => (el.classList && el.classList.contains('leaflet-control-container')) ||
          skipPanes.includes(el)
      })
    ]);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    ctx.fillStyle = MAP_BACKGROUND;
    ctx.fillRect(0, 0, w, h);
    if (imageryImg) { ctx.globalAlpha = 0.8; ctx.drawImage(imageryImg, 0, 0, w, h); ctx.globalAlpha = 1; }
    if (rings && fillOn) {                         // plain map over the imagery inside NB
      traceOutline(ctx, rings);
      ctx.fillStyle = MAP_BACKGROUND;
      ctx.fill('evenodd');
    }
    if (rings && landCoverImg) {                   // Land Cover, clipped to NB
      ctx.save();
      traceOutline(ctx, rings);
      ctx.clip('evenodd');
      ctx.globalAlpha = landCover.options.opacity;
      ctx.drawImage(landCoverImg, 0, 0, w, h);
      ctx.restore();
    }
    ctx.drawImage(overlay, 0, 0, w, h);
    return out;
  } finally {
    imageryPane.style.display = '';
    container.style.background = '';
  }
}

/**
 * Encode a canvas as an uncompressed RGB GeoTIFF georeferenced in
 * EPSG:3857 (WGS 84 / Pseudo-Mercator).
 */
function buildGeoTIFF(canvas, ext) {
  const w = canvas.width, h = canvas.height;
  const rgba = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const rgbLen = w * h * 3;

  // File layout: header | IFD | extra tag data | pixel data
  const NUM_TAGS = 12;
  const IFD_OFFSET = 8;
  const ifdSize = 2 + NUM_TAGS * 12 + 4;
  const bpsOff = IFD_OFFSET + ifdSize;   // BitsPerSample: 3 SHORT  =  6 bytes
  const pscOff = bpsOff + 6;             // ModelPixelScale: 3 DOUBLE = 24 bytes
  const tieOff = pscOff + 24;            // ModelTiepoint: 6 DOUBLE  = 48 bytes
  const gkOff = tieOff + 48;             // GeoKeyDirectory: 16 SHORT = 32 bytes
  const imgOff = gkOff + 32;

  const buf = new ArrayBuffer(imgOff + rgbLen);
  const dv = new DataView(buf);
  let p = 0;
  const u16 = v => { dv.setUint16(p, v, true); p += 2; };
  const u32 = v => { dv.setUint32(p, v, true); p += 4; };
  const f64 = v => { dv.setFloat64(p, v, true); p += 8; };
  // IFD entry: tag, type (3 SHORT, 4 LONG, 12 DOUBLE), count, value-or-offset
  const tag = (id, type, count, val) => {
    u16(id); u16(type); u32(count);
    if (type === 3 && count === 1) { u16(val); u16(0); } else u32(val);
  };

  // Header: little-endian TIFF, first IFD at byte 8
  u16(0x4949); u16(42); u32(IFD_OFFSET);

  // IFD — tags must be in ascending order
  u16(NUM_TAGS);
  tag(256, 4, 1, w);              // ImageWidth
  tag(257, 4, 1, h);              // ImageLength
  tag(258, 3, 3, bpsOff);         // BitsPerSample → 8,8,8
  tag(259, 3, 1, 1);              // Compression: none
  tag(262, 3, 1, 2);              // Photometric: RGB
  tag(273, 4, 1, imgOff);         // StripOffsets
  tag(277, 3, 1, 3);              // SamplesPerPixel
  tag(278, 4, 1, h);              // RowsPerStrip: one strip
  tag(279, 4, 1, rgbLen);         // StripByteCounts
  tag(33550, 12, 3, pscOff);      // ModelPixelScale
  tag(33922, 12, 6, tieOff);      // ModelTiepoint
  tag(34735, 3, 16, gkOff);       // GeoKeyDirectory
  u32(0);                         // no next IFD

  p = bpsOff; u16(8); u16(8); u16(8);
  p = pscOff; f64((ext.xmax - ext.xmin) / w); f64((ext.ymax - ext.ymin) / h); f64(0);
  p = tieOff; f64(0); f64(0); f64(0); f64(ext.xmin); f64(ext.ymax); f64(0);   // pixel (0,0) = top-left corner
  p = gkOff;
  u16(1); u16(1); u16(0); u16(3);          // directory version 1.1.0, 3 keys
  u16(1024); u16(0); u16(1); u16(1);       // GTModelType = Projected
  u16(1025); u16(0); u16(1); u16(1);       // GTRasterType = PixelIsArea
  u16(3072); u16(0); u16(1); u16(3857);    // ProjectedCSType = EPSG:3857

  // Pixels: RGBA → RGB
  const rgb = new Uint8Array(buf, imgOff, rgbLen);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
  }
  return new Blob([buf], { type: 'image/tiff' });
}

/** Run an export: capture, convert with `toBlob`, download. */
async function runExport(filename, toBlob, doneMessage) {
  const status = $('export-status');
  status.textContent = 'Capturing map…';
  try {
    const ext = mercatorExtent();
    const canvas = await captureMap(ext);
    status.textContent = 'Encoding…';
    downloadBlob(await toBlob(canvas, ext), filename);
    status.textContent = doneMessage;
    setTimeout(() => { status.textContent = ''; }, 4000);
  } catch (err) {
    console.error('Export error:', err);
    status.textContent = '';
    alert('Export failed: ' + err.message);
  }
}

ACTIONS['export-geotiff'] = () => runExport('map-export.tif',
  (canvas, ext) => buildGeoTIFF(canvas, ext),
  'Done! Open in QGIS, ArcGIS, Avenza, etc.');

ACTIONS['export-png'] = () => runExport('map-export.png',
  canvas => new Promise(resolve => canvas.toBlob(resolve, 'image/png')),
  'Done!');
