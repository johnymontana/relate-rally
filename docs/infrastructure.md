# Camp d’Argent and roadside infrastructure

Select **Course Builder → Try Camp d’Argent → Build**. On the standard 1.38 km ascent, inspect 282 m. The Overture pylon is about 40 m to the left. Select Driver view, then Pylon model for an elevated view. Back to road restores the driver camera. An object can be hidden by terrain or trees. A model view does not verify driver visibility.

Tap a map marker to move to an associated section. When two approaches are plausible, another tap cycles through them. Pale markers represent placed objects. Amber ones identify records held for review. Around 1,325 m the inspector flags a pylon with uncertain alignment. Reverse the course to inspect the same physical objects with mirrored offsets.

[Proposed ADR 0044](adr/ADR/0044.md) separates physical placement, section matches and generated equipment. The game preserves the original stage boundary for recovery even in a visual gap at an entrance. No sign in this layer is a real legal instruction.

## Reviewed data

The [download](../public/geo/infrastructure.json) is an ODbL database from Overture Maps Foundation Base infrastructure 2026-12-16.0. All 25 selected features list OpenStreetMap as their sole source. The extract retains the GERS ID and versioned OSM record. The [credits](../public/geo/credits.html) link to the extract in both distributions. Keep © OpenStreetMap contributors, the database download and [license](https://opendatacommons.org/licenses/odbl/1-0/) together.

The regional selection has ten pylons, six stations, four platter lines, four retaining walls and one guardrail. The playable Camp d’Argent example projects eight pylons and five stations within 120 m. Eleven have unique, clear placements. Two remain on the map for review. Counts vary with route, selection and the spatial unit being counted.

- The source vertex of each lift support must occur on exactly one reviewed line for automatic orientation. The two close, parallel lifts have distinct nodes. The pylon at 7.4070746, 43.9904995 belongs to two source lines. No unique alignment is established. No unverified cable is rendered.
- A second station overlaps the conservative footprint of the first. An overlap holds the later record in stable ID order. Keep both records. The rendered station does not establish which equipment is actually shared.
- Cross sections and terrain drop determine generated guardrails and chevrons. On stages with mapped infrastructure, reserve the road, gates, structure and entrance areas, then test swept strips no longer than 1.5 m. At both detail levels the visible rail face sits 1.08 m outside the center limit of the car. A mapped retaining wall or guardrail that would intrude stays in review. Dimensions, support colors and sign directions are game estimates.

The local [IGN vegetation mask](../src/geo/camp-cover.json) limits synthetic fir placement around the lifts to closed conifer forest. Empty cells are not a survey of individual trees. This separate IGN product uses [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). The rest of the route keeps its usual tree rules.

## Reproduction

1. Use the [Overture release](https://docs.overturemaps.org/getting-data/) Base infrastructure GeoParquet. Select the IDs in the download, check source and license and preserve the coordinates in CRS84. Recheck exact point membership, competing lines, changes in geometry, identity and road clearance when updating the extract. The build checks record counts, unique IDs, OSM references and bounds.
2. Request IGN BD TOPO type BDTOPO_V3:zone_de_vegetation from the [Géoplateforme WFS](https://data.geopf.fr/wfs/ows), version 2.0.0, CRS:84, GeoJSON and box 7.397,43.986,7.4085,43.991. Run `node scripts/camp-cover.mjs /path/to/vegetation.geojson`. The 26 December 2026 response has six features, five intersecting the rectangle. The script tests the centers of a 150 × 90 grid, including holes. Inspect the resulting digest and coverage.
3. Regenerate the [regional manifest](regional-packs.md) and review the new release ID before enabling the two [Moulinet spans](crossings.md) on it. The roads and terrain must pass their endpoint control test. Earlier saved revisions keep their prior assets.
4. Run `node --test src/geo/infrastructure.test.js` and both browser suites. Check one object across adjacent samples, two approaches to one pylon, contact offsets, physical direction, a clear entrance and failure to verify a lift connection.

## Projection and limits

A local worker uses spatially-relate 0.4.0 project on the final line in east/north meters, transferring each edge fraction to measured 3D distance. The game uses east/south for placement. On the Camp route a distance-only separation rule gave 17 apparent occurrences for 13 objects. Filtering to local residual minima before grouping retained 13. Within 2 m of the smallest residual, distinct candidates at least 15 m apart along the road stay available. This heuristic may miss a tightly folded return. [Upstream #46](https://github.com/johnymontana/spatially-relate/issues/46) tracks a shared visit operation.

Each Infrastructure node has a separate NEAR_INFRASTRUCTURE edge for each retained candidate, carrying the vertex, signed offset, distance and ambiguity. The stored facts survive reversal and offline reload. No cable, legal sign, race connection or verified pace hint follows from proximity. A missing optional layer leaves generated scenery available.
