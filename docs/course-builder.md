# Course Builder roadmap

**Goal.** Choose a road you know, pin the approach to a pass, compare two distinct climbs, inspect a bend, then drive the same stage offline in either direction. The map, road model, scenery and pace notes should agree about what is there. [Rally #1](https://github.com/johnymontana/relate-rally/issues/1) tracks the full backlog. The order below is a proposal.

## Current baseline

[The M70 pilot](m70.md) uses an editable selection and the regular OpenStreetMap planner. It adds mapped road widths, an estimated forest opening, IGN buildings and a reviewed Overture Places landmark. Summit detail is opt-in. Outside the reviewed ways, the normal course builder still works.

The [footprint join](https://github.com/johnymontana/relate-rally/issues/5) now uses spatially-relate 0.5.0 after route selection. The worker measures complete footprints against ordered road sections. The frozen control has 61 sections and the calibrated ascent has 64. Both have seven nearby buildings and 152 associations, compared with 144 from the original corner check on the control. Les Chamois comes within about 12 m of the driving line. [Proposed ADR 0021](adr/ADR/0021.md) covers saving, fallback and cancellation.

One local comparison using the same sections and bounding box with Overture Buildings GeoParquet through `overture-to-graph` gave nine nearby buildings and 194 associations. Independent GEOS checks matched the pairs for each source. Different source counts do not establish which dataset is more accurate. The game still uses the eight reviewed IGN outlines as candidates. It does not download Overture at runtime.

The [geographic graph and interactive section inspector](section-inspector.md) now link the map, profile and driver view for custom courses. The first implementation covers directed visits, source evidence, offline graph reconstruction and independent inspection of a saved copy. [Proposed ADR 0022](adr/ADR/0022.md) records the design.

The [Turini comparison protocol](turini-benchmark.md) pins four preset routes and the generated approach. The [reviewed pack](regional-packs.md) now has source notices, version checks and an offline field ledger. [Proposed ADR 0023](adr/ADR/0023.md) and [proposed ADR 0024](adr/ADR/0024.md) describe these checks. Independent road-width and familiar-driver validation remain open.

## What you can do now

The linked decisions below are implemented proposals. Their review status is tracked in the [decision index](adr/README.md).

| Try this | What the game checks |
| --- | --- |
| [Compare routes](../src/graph/README.md#comparing-routes) and add [driving goals](../src/graph/README.md#route-goals) | The planner explains the score and physical overlap of up to three options. Try the M70 climb with all goals, choose the first route and inspect its evidence at 400 m. The summit pack has partial canopy coverage and no village layer. Scenic credit waits for comparable verified observations. See [0034](adr/ADR/0034.md) and [0035](adr/ADR/0035.md). |
| [Practise similar bends](../src/graph/README.md#practise-similar-bends) | Turn on Stage coach, complete two runs with the same setup, compare routes, then request a local suggestion. Matching approaches are marked in white. See [0048](adr/ADR/0048.md). |
| [Pin an exact route](../src/graph/README.md#route-pins) | Start, finish and via pins preserve directed fractions. Lock a road or exclude it, then try reversing the preview. Conflicting constraints stop generation. See [0036](adr/ADR/0036.md). |
| [Trim a GPX or GeoJSON drive](../src/geo/README.md#private-recordings) | Review uncertain matches and adjust the mapped pins. Raw recordings stay local. Outside the bundled area, confirm the displayed search rectangle before requesting roads. A saved route can identify the journey. See [0037](adr/ADR/0037.md). |
| [Inspect the road](section-inspector.md) and [reopen it offline](../src/graph/README.md#offline-revisions) | The same directed visits link road edges, material, buildings, canopy, approaches and source evidence. Side roads reserve room for junctions without extending the racing line. See [0025](adr/ADR/0025.md) through [0031](adr/ADR/0031.md). |
| [Correct a course](corrections.md) | Try gravel from 920 to 960 m on M70. Undo, reverse, save a copy and compare it with another draft. See [0049](adr/ADR/0049.md). |
| [Check regional coverage](regional-comparison.md) | Open Sources & coverage to see actual layers, linked places, response sizes and failed providers. The five-region comparison keeps OSM as the routing source. See [0050](adr/ADR/0050.md). |
| [Inspect a matched width](source-matching.md) | At 936 m, check the supporting IGN road record and sampled offset. The [Transportation comparison](transportation.md) keeps OSM as the network. See [0040](adr/ADR/0040.md) and [0041](adr/ADR/0041.md). |
| [Add roadside imagery](regional-packs.md#roadside-imagery) | Try the M70 ascent, select 64 KiB to see the cost warning, then choose 256 KiB and add detail. The extra layer is optional and travels with the save. See [0039](adr/ADR/0039.md). |
| [Check the summit image](terrain-color.md) | Inspect the maximum landmark offset in the source evidence. Compare the road and skyline near 1,024 m with and without detail. See [0045](adr/ADR/0045.md). |
| [Review a ground observation locally](street-review.md) | In a development checkout run `node scripts/street-review.mjs` to review and retract a synthetic facade tone on the M70. No observation enters a player save. See [0046](adr/ADR/0046.md). |
| [Fit Turini elevation](terrain-fit.md) | Compare remeasured distances and climbs, then inspect the selected profile. The fitted samples are saved with the course. See [0042](adr/ADR/0042.md). |
| [Try Moulinet crossings](crossings.md) | Scrub to 176 m for the tunnel and 1,598 m for the bridge. Compare their modeled grades with the ground and drive the return. |
| [Try Camp d’Argent](infrastructure.md) | Tap a mapped lift marker to inspect an approach. At 282 m open Driver view and choose Pylon model. Amber markers identify placements held for review. |
| Follow optional pace hints | Directional terrain and facade tests estimate what might be visible. An unverified view cannot trigger a landmark call. Steep grades can add context to existing bend notes. See [0032](adr/ADR/0032.md) and [0033](adr/ADR/0033.md). |

## Remaining work in proposed order

Keep summit detail opt-in while collecting [device measurements](turini-benchmark.md#preview-cost) and [M70 evidence](m70.md#reproduce). The short ascent exercises the feature, while the longer stage, independent controls and other regions still need validation.

| Work | Player outcome and check |
| --- | --- |
| [Performance #33](https://github.com/johnymontana/relate-rally/issues/33) and [M70 #34](https://github.com/johnymontana/relate-rally/issues/34) | Repeat the [3.49 km test](turini-benchmark.md#long-ascent-and-image-limits) on a midrange phone, verify resource release across course switches and compare replay checkpoints at both qualities. Collect 20 independent width checks and blinded feedback from at least ten familiar drivers. |
| [Landmark reconstruction #23](https://github.com/johnymontana/relate-rally/issues/23) | The [camera study](landmark-study.md) passed synthetic controls. Obtain permitted imagery, independent survey measurements and recognition evidence before replacing a model. |

## How the graph supports gameplay

Keep the temporary planner separate from the saved geographic layer. For each selected route, construct an ordered chain of RoadSection visits. Link each visit to its source spans, surface, profiles, cover and nearby features. Give every building one key, attach parts and places, and keep derived observations linked to dated source releases. Store approach-specific visibility separately from proximity.

At build time, aggregate known metres per visit for route comparisons. At preview time, traverse the chosen section to show evidence and map features. At race setup, compile road intervals, scenery instances and directional call windows. Keep provider requests and geographical joins outside the 120 Hz simulation. Preserve the independent driving Point chain described in [the graph guide](../src/graph/README.md).

## Spatially-relate 0.5.0

The [browser release](https://github.com/johnymontana/spatially-relate/tree/browser-v0.5.0/browser) keeps Relate WASM 1.7.0. The [module loader](../src/graph/modules.js) shares compiled code across disposable workers under [proposed ADR 0038](adr/ADR/0038.md). Ordinary route planning still needs only the database engine. Both distributions include the local geometry, spatial and raster modules for optional work.

| Builder step | What changed |
| --- | --- |
| [Private recording](../src/geo/README.md#private-recordings) | `readTrackParts` reads GPX and GeoJSON without a graph. Only matching needs a road database. Trimming stays on Rally’s distance scale. |
| [Pins and route comparison](../src/graph/README.md#route-pins) | `projectionVisits` separates nearby passes. `diverseRoutes` measures shared road and `analyzeProfile` groups sustained climbs. The existing Cypher search, scoring, bend calls and pairwise shortlist thresholds still apply. |
| [Landmark inspection](section-inspector.md#package-integration-and-workarounds) | `join`, `partition` and `proximity` handle complete footprints, wings and separate passes. `measureAxis` maps them to driving metres. `exclusionIndex` filters canopy samples against roofs. `resolveObservations` applies the surface priorities within each visit. |
| [Aerial detail](terrain-color.md) and [terrain](regional-comparison.md) | `planWindows` selects corridor tiles, `registration` checks reference points and `cropGrid` verifies the displayed crop. `terrariumReader` decodes numeric terrain tiles with validity masks. Visibility joins use exact observer indices and stations. |

The release also adds graph import diagnostics, OSM XML, source correspondence, network access and transit features. The builder consumes reviewed regional packs and the existing OSM road graph. Changes to preparation tools, source policy and public transit routing are outside this integration.

## Upstream follow-up

- [#250](https://github.com/johnymontana/spatially-relate/issues/250) reports conflicting track coordinates. Rally checks CRS and frame declarations before preview.
- [#251](https://github.com/johnymontana/spatially-relate/issues/251) reproduces a lost block at exact edge contact. The tile planner converts each axis separately.
- [#252](https://github.com/johnymontana/spatially-relate/issues/252) requests vertex checks during edit transfers. [Corrections](corrections.md) retain calibrated positions and interior drift checks.
- [#253](https://github.com/johnymontana/spatially-relate/issues/253) requests a single-route shortest-path option. The current itinerary search can exhaust its budget with 15 pairs of parallel links.
- [#254](https://github.com/johnymontana/spatially-relate/issues/254) requests coordinate arrays for proximity and partition so the worker can avoid WKT conversion.
- [#255](https://github.com/johnymontana/spatially-relate/issues/255) requests one pick per smooth bend. Pins and the inspector share a [local filter](../src/geo/picks.js) for consecutive interior projections.
