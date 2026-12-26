# Pikes Peak Highway data

The Colorado preset follows Pikes Peak Highway from the start above the pits to the summit road terminus. It climbs from 2,863 m to 4,299 m across 19.75 km of driving line. The [organiser's map](https://ppihc.org/maps/) lists 12.42 miles (19.99 km) and 14,115 feet (4,302 m) at the summit. The game measures a smoothed line between estimated timing positions and samples the road elevation. It leaves the measured distance and height intact. The winter race, snow depth and ice locations are fictional.

## Sources and alignment

The [road extract](../public/pikes/road.json.gz) includes 791 ordered OpenStreetMap nodes and 12 way IDs, versions and start indices. It is © OpenStreetMap contributors, available under [ODbL 1.0](https://www.openstreetmap.org/copyright). Follow the uphill carriageway through Glen Cove. Start at node 452805626 based on the [pits and turn one spectator map](https://ppihc.org/wp-content/uploads/1-2024-Spectator-Area-Maps-Pits-Turn-1-Viewing.png) and finish at node 452805018. Shared node IDs establish continuity as in proposed [ADR 0002](adr/ADR/0002.md).

The [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) provides public domain bare-earth lidar. The one-metre tiles for UTM zone 13N, NAD83 are x49y430 and x49y431 from CO_ArapahoRooseveltPikeNF_D23. CO_CONMGaps_D24 fills missing coverage in x49y431. The [generator](../scripts/pikes.py) pins all three source files by SHA-256.

The generator fits a cubic spline to the mapped road in UTM metres. At metre intervals it searches across the road in 25 cm steps for a six-metre strip with low cross slope. It penalises movement away from the mapped path and smooths the offsets and vertical profile. This reduces spurious slopes where the map line runs into a bank. It preserves both endpoints. The [compiled route](../src/geo/pikes.json) stores longitude, latitude and metres above sea level every 3.6 m. Rebuilding rejects grades above 22% under proposed [ADR 0003](adr/ADR/0003.md).

The [terrain pack](../public/pikes/terrain.dem) uses the Turini layout with 40 × 40 blocks. The ground grid has roughly one-metre spacing in blocks centred within 55 m of the road and ten-metre spacing farther away. Pikes Peak stores ten units per metre to include the summit within unsigned 16-bit values. Turini keeps twenty units per metre, including old saves. The rendered detail varies with distance under proposed [ADR 0010](adr/ADR/0010.md).

The [Glen Cove and summit models](../src/pikes-buildings.js) follow OpenStreetMap ways 243875445, 449246543 and 1449907781. Their façades, heights, trees and the distant panorama are artistic. Under proposed [ADR 0054](adr/ADR/0054.md), the race uses 17 fixed stretches of ice on packed snow. The surface instructions use the smoothed driving distance. All four cars use the same boundaries at either graphics setting.

## Rebuild and check

Run from the project root with Python 3.11 or newer. The first run downloads about 520 MB into the chosen cache. Subsequent runs can rebuild offline from that cache and the committed road extract. Playing the stage requires only the bundled files.

```sh
python3 -m pip install numpy scipy pyproj rasterio
python3 scripts/pikes.py /path/to/cache
node --test src/geo/pikes.test.js src/geo/geo.test.js
```

To update the road extract, save the [OpenStreetMap XML](https://api.openstreetmap.org/api/0.6/map?bbox=-105.09,38.82,-104.98,38.93) and pass its path after the cache directory. Recheck way splits, start and end, the uphill branch, roadside objects and winter surface transitions after any update.

The [checks](../src/geo/pikes.test.js) project the final line in the driving frame of proposed [ADR 0008](adr/ADR/0008.md). All mapped nodes occur in order within 7.5 m of a driving sample. Each of the 7,326 samples is within 20 cm vertically of the packaged terrain. This measures agreement between the fitted line and the game grid. It does not establish survey accuracy.
