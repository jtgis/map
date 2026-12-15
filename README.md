# nbmap

An interactive map of New Brunswick, served at <https://map.nbapps.ca> (GitHub Pages).

It is a static site with no build step: open `index.html` through any web server
(for example `python3 -m http.server`) to run it locally.

## Files

| Path | What it holds |
| --- | --- |
| `index.html` | Page markup: map container, tool panels, credits. Loads everything else. |
| `css/style.css` | All styling. |
| `js/layers.js` | Map setup, every data layer and its styling, layer control and legend. |
| `js/roads.js` | Roads: vector-tile layer drawn in the browser from `data/roads.pmtiles`, with its styles, shields and street labels. |
| `js/tools.js` | Toolbar and tools: coordinates and elevation, measure distance and area, go to, add data, draw, GPS. |
| `js/export.js` | PNG and GeoTIFF export of the current view. |
| `data/roads.pmtiles` | NB Road Network as vector tiles (zoom 4 to 14, about 9 MB). Built by `scripts/build-roads.sh`; read in small pieces with HTTP range requests, never whole. |
| `scripts/fetch_roads.py`, `scripts/build-roads.sh` | Download the roads from GeoNB and build `data/roads.pmtiles` with tippecanoe. |
| `.github/workflows/update-roads.yml` | Rebuilds the roads on the 3rd of each month (or on demand from the Actions tab) and commits the file if it changed. |
| `data/nb-outline.geojson` | Simplified provincial outline (union of GeoNB counties, about 200 m tolerance) used to clip the national Land Cover layer to New Brunswick. |

Libraries (loaded from unpkg, versions pinned): Leaflet 1.9.4, Esri Leaflet 3.0.12,
proj4 2.9.0, protomaps-leaflet 5.1.0 (draws the roads), and html2canvas 1.4.1, which is fetched only when you export.

## Data sources

| Layer | Service | Type |
| --- | --- | --- |
| Esri Imagery | `server.arcgisonline.com` World_Imagery | XYZ tiles (off by default) |
| Hillshade | `gis-erd-der.gnb.ca` LidarProducts/Hillshade_45 | ImageServer |
| Land Cover | `geoappext.nrcan.gc.ca` FGP/LandCover_EN | MapServer |
| Hydrography | `geonb.snb.ca` GeoNB_DNR_NBHN | MapServer (styled) |
| Crown Land | `geonb.snb.ca` GeoNB_DNR_Crown_Land | MapServer (styled) |
| Wildlife Refuges | `gis-erd-der.gnb.ca` OpenData/WildlifeRefuge | MapServer (styled) |
| National Parks | `proxyinternet.nrcan-rncan.gc.ca` CLSS Administrative Boundaries/1 | Feature layer |
| Provincial Parks | `geonb.snb.ca` GeoNB_DNR_ProvincialParks | MapServer (styled) |
| City Parks | Fredericton, Moncton and Saint John ArcGIS Online feature services | Feature layers |
| Counties, Parishes | `geonb.snb.ca` GeoNB_SNB_Counties | MapServer (styled) |
| Contours | `geonb.snb.ca` GeoNB_SNB_Contours | MapServer (styled) |
| Railway | `geonb.snb.ca` GeoNB_SNB_NRWN | MapServer (styled) |
| Road Casing, Roads | `geonb.snb.ca` GeoNB_Basemap_NBRN, copied monthly into `data/roads.pmtiles` | Vector tiles (PMTiles) |
| Parcels | `geonb.snb.ca` GeoNB_SNB_Parcels | MapServer (styled) |
| Buildings | `geonb.snb.ca` GeoNB_SNB_Buildings | MapServer (styled) |
| Place Names | `geonb.snb.ca` GeoNB_NRCan_PlaceNames | MapServer (labels) |
| Hiking Trails | `tile.waymarkedtrails.org` hiking | XYZ tiles |
| Elevation (tool) | `geonb.snb.ca` image/Elevation/DEM_Raw_MNE_Brut | ImageServer identify |

"Styled" means the colours and labels are set in `js/layers.js` and sent with
each request (`dynamicLayers`); the server draws the image.

## Notes for editing layers

* **Draw order** comes from the `PANES` table in `js/layers.js`: a higher number draws on top.
  Within one `dynamicLayers` list, the first entry draws on top.
* **Scale ranges:** GeoNB ignores `minScale`/`maxScale` sent in `dynamicLayers`, so
  each sublayer keeps the range set on the server. Use the layer's `minZoom` option,
  or swap `dynamicLayers` on zoom. Label classes'
  `minScale`/`maxScale` do work.
* **URL length:** GeoNB rejects GET query strings over about 7.7 KB. `exportMode()`
  requests the image directly (`f=image`) when the style fits, and otherwise falls
  back to `f=json`, which esri-leaflet POSTs.
* **Credits:** if you add a layer, also add it to the credits panel in `index.html`
  and the table above.
* **Roads** are not fetched from GeoNB while the map runs. To change which roads
  show at which zoom, edit the `--feature-filter` in `scripts/build-roads.sh` (tile
  zoom = map zoom − 1) and rebuild; to change colours, widths or labels, edit
  `js/roads.js` (no rebuild needed). Rebuild locally with
  `sudo apt-get install tippecanoe && scripts/build-roads.sh`.
