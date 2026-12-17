# nbmap

An interactive reference map of New Brunswick: roads, water, parks, Crown land, parcels, buildings, contours and more, with measuring, drawing and export tools.

**Live:** [map.nbapps.ca](https://map.nbapps.ca) · **Source:** [github.com/jtgis/nbmap](https://github.com/jtgis/nbmap) · Part of [nbapps.ca](https://nbapps.ca)

> **Disclaimer:** This is an unofficial community project. It is not a survey or legal record; check official GeoNB and Service New Brunswick sources before relying on a boundary or parcel.

---

## Features

- **Base layers**: hillshade from LiDAR, land cover, hydrography, roads with highway shields, railway, place names and optional Esri imagery.
- **Land and boundaries**: Crown land, wildlife refuges, national, provincial and city parks, counties and parishes.
- **Property and terrain**: parcels, civic addresses, buildings and contours from GeoNB. Click a parcel for its assessment, tax levy, last sale, PID and lot area, and whether it is in a mapped flood area.
- **Community**: schools, hospitals, after-hours clinics, pharmacies and nursing homes, each with a popup.
- **Hazards and environment**: flood hazard areas, historical floods, coastal erosion, regulated wetlands, protected wellfields, contaminated site files, water quality stations and weather radar.
- **Boundaries**: local governments and rural districts, provincial electoral districts (with MLA) and First Nations lands.
- **Travel**: 511 road closures and work, winter road conditions, traffic cameras and ferries.
- **Hiking trails** from Waymarked Trails.
- **Search**: civic addresses, streets, places, PIDs, PANs and coordinates. Picking an address or lot opens its property popup.
- **Coordinates and elevation**: click anywhere for latitude and longitude, NB Stereographic (EPSG:2953) coordinates and ground elevation.
- **Measure**: distance (metres to chains) and area (m² to acres).
- **Go to**: jump to a latitude and longitude.
- **Add data**: load your own GeoJSON, KML or GPX file.
- **Draw**: points, lines and polygons, exported as GeoJSON.
- **Export**: the current view as a PNG, or as a GeoTIFF for GIS apps and Avenza.
- **GPS**: follow your location.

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
| Parcels | `geonb.snb.ca` GeoNB_SNB_Parcels | MapServer (styled); queried on click for PID, lot area, county |
| Property assessment | `geonb.snb.ca` GeoNB_SNB_Pan | queried on click for the property popup |
| Buildings | `geonb.snb.ca` GeoNB_SNB_Buildings | MapServer (styled) |
| Place Names | `geonb.snb.ca` GeoNB_NRCan_PlaceNames | Hosted copy: `base.pmtiles` |
| Hiking Trails | `tile.waymarkedtrails.org` hiking | XYZ tiles |
| Civic Addresses | `geonb.snb.ca` GeoNB_DPS_Civic_Address | MapServer (styled, house numbers z17+); queried on click |
| Schools | `geonb.snb.ca` GeoNB_EECD_PublicSchools | Query once, markers |
| Hospitals, Clinics and Pharmacies | `geonb.snb.ca` GeoNB_Health_Facilities | Query once, markers |
| Flood Hazard Areas, Historical Floods | `geonb.snb.ca` GeoNB_ENV_Flood | MapServer (styled); queried on click, and for every property popup |
| Coastal Erosion | `geonb.snb.ca` GeoNB_DEM_Coastal_Erosion | MapServer (styled); queried on click |
| Regulated Wetlands | `geonb.snb.ca` GeoNB_ENV_Wetlands | MapServer (styled); queried on click |
| Protected Wellfields | `geonb.snb.ca` GeoNB_ENV_ProtectedWellfields | MapServer; queried on click |
| Contaminated Site Files | `geonb.snb.ca` GeoNB_ELG_Contaminated_Sites | MapServer; queried on click |
| Water Quality Stations | `geonb.snb.ca` GeoNB_ELG_WaterQuality_Lakes_Rivers | MapServer; queried on click |
| Local Governments | `geonb.snb.ca` GeoNB_ELG_Local_Governance | MapServer (styled); queried on click |
| Provincial Electoral Districts | `geonb.snb.ca` GeoNB_ENB_Provincial_Elections | MapServer (styled); queried on click |
| First Nations Lands | `geonb.snb.ca` GeoNB_NRCan_FirstNations | MapServer (styled); queried on click |
| 511 road events, winter roads, cameras, ferries | New Brunswick 511 API, copied hourly by [nbfiremap](https://github.com/jtgis/nbfiremap) into `511/*.json` | JSON, markers and lines |
| Weather Radar | `geo.weather.gc.ca` MSC GeoMet RADAR_1KM_RSNO / RRAI | WMS tiles, refreshed every 6 minutes |
| Elevation (tool) | `geonb.snb.ca` image/Elevation/DEM_Raw_MNE_Brut | ImageServer identify |

"Styled" means the colours are set in `js/layers.js` or `js/overlays.js` and sent with each request
(`dynamicLayers`); the server draws the image. "Hosted copy" means the data is
copied monthly into a vector-tile file on this site and drawn in the browser.

All data stays the property of its providers and is used under their terms.

## How it works

A static page on GitHub Pages with no server and no build step. Most layers are
vector tiles stored in this repository (`data/*.pmtiles`); the browser reads them in
small pieces with HTTP range requests and draws them itself. The rest are requested
live from GeoNB, NRCan and Esri services. A GitHub Action rebuilds the tiles on the
3rd of each month.

- **[Leaflet 1.9.4](https://leafletjs.com/)**: the map.
- **[Esri Leaflet 3.0.12](https://esri.github.io/esri-leaflet/)**: the live ArcGIS layers.
- **[protomaps-leaflet 5.1.0](https://github.com/protomaps/protomaps-leaflet)**: draws the hosted vector tiles.
- **[proj4 2.9.0](https://proj4js.org/)**: converts coordinates to NB Stereographic (EPSG:2953).
- **[html2canvas 1.4.1](https://html2canvas.hertzen.com/)**: PNG export, loaded only when you export.
- **Vanilla JavaScript** loaded from unpkg with pinned versions.

## Project structure

| Path | What it holds |
| --- | --- |
| `index.html` | Page markup: map container, tool panels, credits. Loads everything else. |
| `css/style.css` | All styling. |
| `favicon.svg` | Tab icon (matches the nbapps.ca logo). |
| `js/layers.js` | Map setup, the base data layers, the styling helpers for server-rendered layers. |
| `js/overlays.js` | GeoNB community, hazard and boundary overlays (schools, health care, civic addresses, floods, wetlands, boundaries...), what their click popups show, and the shared marker helpers. Only Schools and Civic Addresses are on at start. |
| `js/live.js` | 511 road events, winter road conditions, traffic cameras and ferries (read from nbfiremap's hourly copies, since the 511 API needs a key), and ECCC weather radar. |
| `js/control.js` | The layer control: groups, legend swatches, which layers are on at start. |
| `js/labels.js` | Label typography (fonts, colours, conventions), shared by the road and hosted layers. |
| `js/search.js` | The search box: queries GeoNB civic addresses, place names, parcels (PID) and assessment (PAN) as you type; also takes coordinates. |
| `js/info.js` | Click popups: with Parcels on, clicking a parcel shows its Service New Brunswick assessment (address, assessed value, tax levy, last sale, PAN), PID, lot area, county and flood hazard class; every server-drawn overlay that is on adds what it has at that point. |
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

## Running locally

Serve the folder with any web server (the `.pmtiles` files need HTTP range requests, so opening the file directly does not work):

```bash
python3 -m http.server 8000    # then open http://localhost:8000
```

To rebuild the vector tiles locally:

```bash
sudo apt-get install tippecanoe
scripts/build-tiles.sh          # or: scripts/build-tiles.sh roads|base|hydro
```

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

## Acknowledgements

- **Government of New Brunswick** (GeoNB, Service New Brunswick, Natural Resources and Energy Development), for the provincial data.
- **Natural Resources Canada**, for land cover and park boundaries.
- **Fredericton, Moncton and Saint John**, for their open park data.
- **Waymarked Trails and OpenStreetMap contributors**, for the hiking trails.
- **Leaflet, Esri Leaflet, Protomaps and tippecanoe**, for the open-source tools.
- **Adobe**, for Source Sans 3 and Source Serif 4 (SIL Open Font License).

## License

No licence file has been added for the code yet. The label fonts are under the SIL Open Font License (`fonts/LICENSE.md`). The data belongs to its providers and is subject to their terms.
