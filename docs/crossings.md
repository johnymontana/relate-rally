# Route de Moulinet

Choose **Course Builder → Try Moulinet crossings → Build**. The example uses the ordinary local planner. Open Driver view and move the profile to 176 m, then 1,598 m. Check the same spots on the return at the course length minus each distance. On the standard 1,858.46 m ascent the tunnel goes under the hill and the bridge crosses a stream. The inspector identifies each IGN record. Optional elevation fitting may move the distances.

[Proposed ADR 0043](adr/ADR/0043.md) applies to newly generated routes that include the complete supported spans. It leaves previous saves, the four fixed courses, planner topology and other providers alone.

## What the evidence supports

| OpenStreetMap way | IGN BD TOPO road | Relative position | Heights in way order from the pinned IGN LiDAR HD terrain |
| --- | --- | --- | --- |
| 973254480 | TRONROUT0000000074236566 | +1, bridge crossing a natural channel | 1,021.34 to 1,020.16 m |
| 758064450 | TRONROUT0000000074237194 | −1, tunnel | 932.75 to 929.11 m |

The heights sample the ends of the ways on the same local terrain grid. They estimate the driving line. Absolute vertical accuracy and clearance are unknown. IGN road heights around 1,020 m support the bridge interpretation. The tunnel road and water line use −1,000 as missing Z. Those values never enter the fit. The ground near the center of the bridge drops over 10 m below the deck. The terrain above the tunnel can rise over 20 m above the road.

The [road study](transportation.md) also found bridge and tunnel intervals in Overture Transportation 2026-12-16.0 segment c52b1e06-df2a-43ed-8fd1-51618fee0bdf, near fractions 0.7702–0.7728 and 0.9049–0.9102. This corroborates localization only. The game ships the existing attributed OSM road network and the reviewed IGN observations. No Overture transportation geometry or inferred junction enters the pack.

## Reproduce the source check

Use the [IGN road extract](m70.md#refreshing-the-extract) and the same [Géoplateforme WFS](https://data.geopf.fr/wfs/ows) query with type name BDTOPO_V3:troncon_hydrographique, CRS:84, GeoJSON and bounding box 7.35,43.944,7.44,44.014. The hydrographic response used on 2026-12-26 has SHA-256 `06c54b154b1b755a12f413ed1fdd049de948a9788b6d2ae1bb4f2cd97403dc60`. IGN BD TOPO and LiDAR HD are under [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). Road attribution belongs to [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

Run `node scripts/review-crossings.mjs /path/to/roads.geojson /path/to/hydro.geojson`. The local audit checks the source identifiers, the packaged way endpoints and four terrain heights. It calls the pinned spatially-relate `overlay` and `assessCrossing` methods with the natural channel as local level zero. It reports independent topology and order and injects a contradictory ford observation to test rejection.

TRON_EAU0000000073963746 intersects the IGN road 32.95 m along its 33.33 m length. This point lies beyond the shorter OSM deck. Keep the relationship at structure scale. Avoid snapping it to the last road vertex or rendering a made-up water surface. The 0.5.0 [crossing transfer helper](https://github.com/johnymontana/spatially-relate/issues/207) requires matched spans. This control still has no reviewed transfer onto the shorter deck.

## Runtime checks

- Insert the reviewed limits, retain every original horizontal sample and blend back toward the original line over at most 40 m on each approach with a 22% grade limit. The comparison keeps original search scores. Invalid controls produce a review warning.
- Link each affected RoadSection to one Bridge over Water or a Tunnel, keeping the occurrence bounds on the relationship. No independently verified approach sighting is available, so no bridge call is scheduled.
- The rendered opening, abutments and lining are approximate. Occupancy prevents trees and generated rails from crossing them. The car uses the existing collision limit on each side. The inner face adds a 1.14 m body and post allowance. No physical constraint depends on mesh visibility.
- Run `node --test src/geo/structures.test.js` to check direction, terrain triangles, repeated simulation, optional fitting and source coverage. Fords, culverts, the short subspan and the flyover are synthetic controls. Only the two reviewed structures above are enabled on this release.
