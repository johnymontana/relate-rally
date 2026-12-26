# Browser geodata

See [ADR 0002](../../docs/adr/ADR/0002.md) for selection boundaries and junction identity, [ADR 0003](../../docs/adr/ADR/0003.md) for elevation sampling and [ADR 0010](../../docs/adr/ADR/0010.md) for how the renderer uses terrain detail.

`defaultStage(id)` uses the packaged Turini data. `buildStage(ring, {signal, onProgress, preferences})` accepts a polygon as longitude and latitude pairs. A rectangle is a four-point polygon. Distances and heights use metres. Both return a route of longitude, latitude and elevation triples, a terrain object, and optional imagery with a canvas. Raster bounds always use west, south, east, north. Call `sampleHeight(terrain, lon, lat)` to sample the highest available resolution.

## Turini

The fixed OpenStreetMap centreline snapshot in `turini.json` contains the roads around Col de Turini that form the four races and their connecting roads. It was assembled from ways of classes primary, secondary and tertiary intersecting the bounding box 7.36° E, 43.95° N to 7.43° E, 44.01° N. The M 70, D 68, M 2566 and D 2566 way chains are stored in race order. The offsets in `presets.js` select starts and finishes within those chains. Updating road geometry requires checking these offsets.

For custom stages the offline builder uses the broader `public/geo/roads.json.gz` snapshot. This includes 172 Overpass ways for the 7.35° E, 43.944° N to 7.44° E, 44.014° N map, from tertiary roads to tracks, plus the separate preset data. It stores OSM way and node IDs, original coordinates, names, surface classes, inference flags, source timestamp and the query itself. The in-bounds network covers about 114 km. Most local surfaces are inferred from highway class and track grade because many ways lack an explicit surface tag.

`prepareNetwork` splits every returned drivable way at polygon boundaries and at junctions. Shared OSM node IDs distinguish real junctions from coincident coordinates at overpasses. Each unique physical segment is represented once. Longer stretches have additional endpoints no more than about 210 m apart. Each link retains the original intermediate points, including curves, and the sampled ascent and descent along that geometry. Closed loops have at least three links.

To update the offline snapshot, run `node src/geo/pack_roads.mjs` from the project root. An optional path to a saved Overpass JSON response avoids a new download. Then run `python src/geo/pack_turini.py /path/to/cache` to refresh elevation coverage for the roads using NumPy and Pillow. The terrain packer can also run on its own with the committed road snapshot.

`pack_turini.py` requests the French IGN LiDAR HD bare-earth terrain in CRS:84 as 36 float32 WMS grids. The 7,200 × 7,800 composite covers approximately 7.2 by 7.8 km. To limit transfer and memory use, 40 × 40 blocks intersecting a 48 m wide corridor centred on these roads retain approximately 1 m samples. The surrounding terrain uses 10 × 10 cell averages. Values are quantised to the nearest 5 cm. Quantisation describes storage precision, independent of the original survey accuracy. Profile smoothing, grade limits and the game's road mesh alter the elevations used for driving.

The pack stores a little-endian uint16 header (width, height, block size), a byte per block indicating presence, and the coarse and present fine grids as differenced uint16 values. The whole file is gzip compressed. The accompanying 2,400 × 2,600 orthophoto is a separate JPEG. See [map credits](../../public/geo/credits.html) for attribution and the public road data download.

The optional [M70 pilot](../../docs/m70.md) under [proposed ADR 0020](../../docs/adr/ADR/0020.md) adds a separate versioned evidence extract for the summit. Review its OSM way matches before refreshing the snapshot. It never substitutes a preset for the generated line.

Under [proposed ADR 0022](../../docs/adr/ADR/0022.md), the [worker](footprints.worker.js) checks reviewed place locations against the footprint polygons and calculates directional sight estimates on a small terrain grid. The [inspector guide](../../docs/section-inspector.md) explains how Rally converts planar distances, handles repeated visits and keeps estimates separate from confirmed relationships. A saved course retains those results locally.

## Other selections

For areas outside the pack the browser runs the same OpenStreetMap Overpass query used by the offline packer. It requests motor roads including minor roads, service roads and tracks, excluding pedestrian paths and common restricted-access tags. See `overpassQuery` in [roads.js](roads.js) for the exact filters. The browser adds a 180 m margin to catch crossings, then clips the returned segments to the selection polygon. Incomplete map coverage and unusually long segments with both endpoints outside the request can leave gaps.

With [optional route goals](../graph/README.md#route-goals), [proposed ADR 0035](../../docs/adr/ADR/0035.md) limits landscape scoring to at most 22 finalists. Local Turini uses the packaged IGN canopy estimates within summit coverage. There is no local village layer. Outside the pack, enabling wooded roads or village passes adds one cancellable Overpass request inside the same 350 m margin, with a six-second client timeout. Use simple closed ways tagged `landuse=forest`, `natural=wood` or a named `place=village|hamlet`. Multipolygon relations and inferred village boundaries are unsupported. Discard partial results and layers exceeding 500 objects or 20,000 accepted vertices. Retain supported way IDs and normalized sample intervals only on the selected stage. Missing boundaries do not establish an absence of trees or villages.

The browser samples the terrain for every branch before loading the full clipped network into [Relate](../graph/README.md). A stage is closed to other traffic in the simulation. The game can route in either direction and ignores traffic rules. It is unsuitable for navigation.

The browser requests IGN LiDAR HD and orthophotos in France or the USGS 3DEP mosaic over the contiguous United States. A live grid uses whole-metre spacing limited by a pixel budget. Source survey accuracy and coverage vary. Elsewhere, or if a high-resolution request fails, it attempts Mapzen Terrain Tiles. The global imagery layer uses the 2017 EOxCloudless Sentinel-2 mosaic. When services fail, generated roads and elevation have individual provenance flags. An explicit cancellation stops the build. A successful road query with insufficient connected roads returns an error.

For live builds the terrain and imagery providers receive the bounding box of the entire selection with a 350 m margin. The Turini pack requires no requests to external map services. The optional data preparation script runs separately during development, and a deployed game needs only static files.

Run `node src/geo/geo.test.js` to exercise the pack, clipping, route selection, offline behaviour and cancellation without network access.

[Proposed ADR 0024](../../docs/adr/ADR/0024.md) pins the reviewed inputs for each build. Follow the [regional release guide](../../docs/regional-packs.md) when refreshing files or changing reuse permissions.
