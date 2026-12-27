# Should the course builder route on Overture Transportation?

**Keep OpenStreetMap in all three areas.** The paired routes gave no connectivity gain. The alternative import costs more on Turini, and the conservative Sospel network covers about a kilometre less. These measurements apply to the tested adapter, access policy and releases. They do not rank providers globally. The game continues to use Overture Places independently.

## Paired results

On 26 December 2026, we compared Overture Maps Transportation 2026-12-16.0 with the existing Turini OSM extract (24 December) and a Sospel Overpass result (26 December, 03:50:31 UTC). Both providers used the same polygon, terrain and [planner](../src/graph/planner.js). The trial requested a 2 km uphill asphalt stage. Turini uses the local IGN DEM. Sospel uses the same flat grid for both sources to isolate town connectivity. Distances below are horizontal network metres rounded after summing the physical links once.

| Area | Input | Components | Largest component | Total | Tagged surface | Usable width | Selected | Prepare and plan, ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| M70 | OSM | 2 | 2,127 | 2,137 | 312 | 0 | 1,700 | 293 |
| M70 | Overture | 1 | 2,127 | 2,127 | 311 | 0 | 1,700 | 142 |
| Sparse ridge | OSM | 1 | 5,226 | 5,226 | 1,809 | 0 | 2,000 | 289 |
| Sparse ridge | Overture | 1 | 5,226 | 5,226 | 1,809 | 0 | 2,000 | 315 |
| Sospel | OSM | 6 | 15,118 | 15,550 | 10,427 | 890 | 2,000 | 228 |
| Sospel | Overture | 6 | 14,114 | 14,545 | 10,362 | 890 | 2,000 | 237 |

A zero in a coverage column means no qualifying measurement. The IGN summit observations are deliberately excluded. OSM's extra 10 m at M70 is disconnected. Overture's stricter car flags and our conservative rule exclusions affect retained length. The 1,005 m difference in Sospel cannot be assigned to map completeness alone.

The normal planner samples each graph independently. We also pinned identical geographic endpoint pairs within 10 cm, taking up to three widely separated pairs without reusing endpoints. Both providers returned 1,054 m and 659 m at M70, 5,168 m and 4,850 m on the ridge, and 1,556 m in town. Both rejected the other two disconnected town pairs. Locked endpoints may exceed the free search target.

The [labelled synthetic controls](../src/geo/transportation.test.js) produced **zero false joins in two negative cases** (bridge crossing and identical XY with distinct connectors). The shared connector allowed a turn. Two parallel physical roads remained distinct. Both orientations agreed on length, widths and partial surface coverage. These are regression controls. There has been no independent field verification of every junction.

## Cost and omissions

| Extract | OSM bytes / read ms | Transportation bytes / import ms | Diagnostic JSON bytes | References | Directed arcs | Closed pieces | Lost pieces |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Turini | 68,891 / 30 | 273,940 / 1,091 | 102,392 | 379 | 918 | 4 | 0 |
| Sospel | 173,520 / 4 | 157,483 / 341 | 121,274 | 469 | 1,136 | 4 | 0 |

A single Node 24 run on Linux reads local gzip or Overpass JSON and imports local GeoParquet with spatially-relate 0.4.0. The first Overture import includes initial WASM setup. File sizes exclude staging reads, engines and shared terrain. The diagnostic file is separate. Timing is illustrative and varies with warm modules and machine load.

Both imports reported zero missing connector references. Four closed pieces per extract reconcile with private or denied records. The importer reported 31 conditional rules in Turini and two in Sospel. Rally omits unsupported restricted spans, including vehicle-specific conditions it cannot evaluate, and reports 13 unsupported prohibited transitions in Sospel. Normal traffic direction is evidence. The closed course can run either way when a physical piece has an eligible car direction. This study cannot authorize real driving or turn-by-turn navigation.

## Reproduce locally

1. Prepare separate small [Transportation extracts](https://docs.overturemaps.org/guides/transportation/) from the release above. Select every road whose complete geometry intersects Turini [7.35, 43.944, 7.44, 44.014] or Sospel [7.442, 43.873, 7.456, 43.881] in longitude, latitude order. Keep the original line and every referenced connector including outside the window. Write `turinisegment.parquet`, `turiniconnector.parquet`, `sospelsegment.parquet` and `sospelconnector.parquet` to a separate folder. Keep id, geometry, bbox and version, plus subtype, class, connectors, width_rules, road_surface, level_rules, road_flags, access_restrictions and prohibited_transitions for segments. The study used 257 and 267 road records.
2. Use [overpassQuery](../src/geo/roads.js) with the exact Sospel bounds above and save the response as `sospel.json` in the folder. The measured result had 177 ways. Live results can change. For the two mountain windows the script reads the pinned Turini control. It clips the [M70 approach](../src/geo/m70.js) and ridge [7.351, 43.98, 7.373, 43.994] separately.
3. With Python and PyArrow available, run `python3 scripts/transport-input.py /path/to/folder` on those small extracts to build the independent reference lists and hashes. Run `node scripts/transport.mjs /path/to/folder` at the repository root. No application build or network request is involved. Inspect the JSON output for omitted spans, component sizes and pair distances. A zero pair distance indicates no route.
4. Run `node --test --test-isolation=none src/geo/transportation.test.js` without external data. The study includes no raw map extract in the deployment. Credit © OpenStreetMap contributors and Overture Maps Foundation, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

[Proposed ADR 0040](adr/ADR/0040.md) keeps evaluation separate. Before enabling any region, verify missing or restricted references and real crossings, show a measurable routing benefit, check transfer and memory on target devices, and clear distribution rights. Fall back by rebuilding entirely on OSM. The 0.5.0 [transportation audit](https://github.com/johnymontana/spatially-relate/issues/200) adds diagnostics for road imports. The comparison above used a separate Parquet pass.
