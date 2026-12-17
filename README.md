# nbmap

An interactive map of New Brunswick, served at <https://map.nbapps.ca> (GitHub Pages).

It is a static site with no build step: open `index.html` through any web server
(for example `python3 -m http.server`) to run it locally.

## Files

| Path | What it holds |
| --- | --- |
| `index.html` | Page markup: map container, tool panels, credits. Loads everything else. |
| `css/style.css` | All styling. |
| `js/layers.js` | Map setup, every data layer, the styling of the server-rendered ones, layer control and legend. |
| `js/labels.js` | Label typography (fonts, colours, conventions), shared by the road and hosted layers. |
| `js/vector.js` | Draws all the vector-tile layers (roads and hosted layers) together: one canvas for features and one for labels per map tile, with a stand-in layer per map layer for the layer control. |
| `fonts/` | Self-hosted label fonts: Source Sans 3 and Source Serif 4 (SIL Open Font License, see `fonts/LICENSE.md`). |
| `js/roads.js` | Roads: vector-tile layer drawn in the browser from `data/roads.pmtiles`, with its styles, shields and street labels. |
| `js/hosted.js` | The other hosted vector-tile layers (hydrography, crown land, parks, counties, parishes, railway, place names), drawn from `data/base.pmtiles` and `data/hydro.pmtiles`, with their styles and labels. |
| `js/tools.js` | Toolbar and tools: coordinates and elevation, measure distance and area, go to, add data, draw, GPS. |
| `js/export.js` | PNG and GeoTIFF export of the current view. |
| `data/roads.pmtiles`, `data/base.pmtiles`, `data/hydro.pmtiles` | Vector tiles (about 9, 16 and 60 MB) copied from the source services. The browser reads them in small pieces with HTTP range requests, never whole. |
| `scripts/build-tiles.sh` | Builds the three `.pmtiles` files with tippecanoe: `scripts/build-tiles.sh [roads\|base\|hydro]`. |
| `scripts/fetch_roads.py`, `scripts/fetch_layers.py` | Download the source data (the list of services and fields is in `fetch_layers.py`). Standard-library Python only. |
| `.github/workflows/update-data.yml` | Rebuilds the tiles on the 3rd of each month (or on demand from the Actions tab) and commits the files that changed. |
| `data/nb-outline.geojson` | Simplified provincial outline (union of GeoNB counties, about 200 m tolerance) used to clip the national Land Cover layer to New Brunswick. |

Libraries (loaded from unpkg, versions pinned): Leaflet 1.9.4, Esri Leaflet 3.0.12,
proj4 2.9.0, protomaps-leaflet 5.1.0 (draws the hosted vector tiles), and html2canvas 1.4.1, which is fetched only when you export.

## Data sources

| Layer | Service | Type |
| --- | --- | --- |
| Esri Imagery | `server.arcgisonline.com` World_Imagery | XYZ tiles (off by default) |
| Hillshade | `gis-erd-der.gnb.ca` LidarProducts/Hillshade_45 | ImageServer |
| Land Cover | `geoappext.nrcan.gc.ca` FGP/LandCover_EN | MapServer |
| Hydrography | `geonb.snb.ca` GeoNB_DNR_NBHN | Hosted copy: `hydro.pmtiles` |
| Crown Land | `geonb.snb.ca` GeoNB_DNR_Crown_Land | Hosted copy: `base.pmtiles` |
| Wildlife Refuges | `gis-erd-der.gnb.ca` OpenData/WildlifeRefuge | Hosted copy: `base.pmtiles` |
| National Parks | `proxyinternet.nrcan-rncan.gc.ca` CLSS Administrative Boundaries/1 | Hosted copy: `base.pmtiles` |
| Provincial Parks | `geonb.snb.ca` GeoNB_DNR_ProvincialParks | Hosted copy: `base.pmtiles` |
| City Parks | Fredericton, Moncton and Saint John ArcGIS Online feature services | Hosted copy: `base.pmtiles` |
| Counties, Parishes | `geonb.snb.ca` GeoNB_SNB_Counties | Hosted copy: `base.pmtiles` |
| Contours | `geonb.snb.ca` GeoNB_SNB_Contours | MapServer (styled, off by default) |
| Railway | `geonb.snb.ca` GeoNB_SNB_NRWN | Hosted copy: `base.pmtiles` |
| Road Casing, Roads | `geonb.snb.ca` GeoNB_Basemap_NBRN | Hosted copy: `roads.pmtiles` |
| Parcels | `geonb.snb.ca` GeoNB_SNB_Parcels | MapServer (styled) |
| Buildings | `geonb.snb.ca` GeoNB_SNB_Buildings | MapServer (styled) |
| Place Names | `geonb.snb.ca` GeoNB_NRCan_PlaceNames | Hosted copy: `base.pmtiles` |
| Hiking Trails | `tile.waymarkedtrails.org` hiking | XYZ tiles |
| Elevation (tool) | `geonb.snb.ca` image/Elevation/DEM_Raw_MNE_Brut | ImageServer identify |

"Styled" means the colours are set in `js/layers.js` and sent with each request
(`dynamicLayers`); the server draws the image. "Hosted copy" means the data is
copied monthly into a vector-tile file on this site and drawn in the browser.

## Notes for editing layers

* **Draw order** comes from the `PANES` table in `js/layers.js`: a higher number draws on top.
  Within one `dynamicLayers` list, the first entry draws on top.
* **Scale ranges:** GeoNB ignores `minScale`/`maxScale` sent in `dynamicLayers`, so
  each sublayer keeps the range set on the server. Use the layer's `minZoom` option,
  Label classes' `minScale`/`maxScale` do work.
* **URL length:** GeoNB rejects GET query strings over about 7.7 KB. `exportMode()`
  requests the image directly (`f=image`) when the style fits, and otherwise falls
  back to `f=json`, which esri-leaflet POSTs.
* **Credits:** if you add a layer, also add it to the credits panel in `index.html`
  and the table above.
* **Hosted layers** (roads, and everything marked "Hosted copy") are not fetched
  from their services while the map runs. To change colours, widths, labels or
  the zooms they draw at, edit `js/roads.js` or `js/hosted.js` (no rebuild
  needed). To change which features or properties are copied, edit
  `scripts/fetch_layers.py` (or `fetch_roads.py`); which tile zooms hold each
  layer is the `--feature-filter` in `scripts/build-tiles.sh` (tile zoom = map
  zoom − 1). Rebuild locally with
  `sudo apt-get install tippecanoe && scripts/build-tiles.sh base` (or `roads`,
  `hydro`, or nothing for all three).
* **File size:** GitHub refuses files over 100 MB. `hydro.pmtiles` stops at tile
  zoom 13 to stay near 60 MB; check the size if you add data to it.
