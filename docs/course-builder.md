# Course Builder roadmap

**Goal.** Choose a road you know, pin the approach to a pass, compare two distinct climbs, inspect a bend, then drive the same stage offline in either direction. The map, road model, scenery and pace notes should agree about what is there. [Rally #1](https://github.com/johnymontana/relate-rally/issues/1) tracks the full backlog. The order below is a proposal.

## Current baseline

[The M70 pilot](m70.md) uses an editable selection and the regular OpenStreetMap planner. It adds mapped road widths, an estimated forest opening, IGN buildings and a reviewed Overture Places landmark. Summit detail is opt-in. Outside the reviewed ways, the normal course builder still works.

The first [spatially-relate integration](https://github.com/johnymontana/relate-rally/issues/5) uses npm 0.4.0 after route selection. The worker measures complete footprints against ordered road sections. The default ascent has 61 sections, seven nearby buildings and 152 associations. The old corner check produces 144. Les Chamois comes within about 12 m of the driving line. [Proposed ADR 0021](adr/ADR/0021.md) covers saving, fallback and cancellation.

One local comparison using the same sections and bounding box with Overture Buildings GeoParquet through `overture-to-graph` gave nine nearby buildings and 194 associations. Independent GEOS checks matched the pairs for each source. Different source counts do not establish which dataset is more accurate. The game still uses the eight reviewed IGN outlines as candidates. It does not download Overture at runtime.

The [geographic graph and interactive section inspector](section-inspector.md) now link the map, profile and driver view for custom courses. The first implementation covers directed visits, source evidence, offline graph reconstruction and independent inspection of a saved copy. [Proposed ADR 0022](adr/ADR/0022.md) records the design.

The [Turini comparison protocol](turini-benchmark.md) pins four preset routes and the generated approach. The [reviewed pack](regional-packs.md) now has source notices, version checks and an offline field ledger. [Proposed ADR 0023](adr/ADR/0023.md) and [proposed ADR 0024](adr/ADR/0024.md) describe these checks. Independent road-width and familiar-driver validation remain open.

## Next release — extend the driving line and regional coverage

1. **Expand the evidence.** Apply the same source review, reproducible packing and comparison protocol to each new region. Add a second climb, a hairpin with repeat visits and a sparse-data control. Track [benchmark #2](https://github.com/johnymontana/relate-rally/issues/2), [rights #3](https://github.com/johnymontana/relate-rally/issues/3) and [packs #6](https://github.com/johnymontana/relate-rally/issues/6).
2. **Version each visit.** Preserve directed source fractions through clipping, grade fitting and resampling. Identify a section by revision and occurrence, link it to shared physical features and store the evidence behind each property. Save revisions atomically. Keep leaderboards separate for handling changes and retain best times across cosmetic updates. See [#4](https://github.com/johnymontana/relate-rally/issues/4), [#11](https://github.com/johnymontana/relate-rally/issues/11), [#12](https://github.com/johnymontana/relate-rally/issues/12) and [#13](https://github.com/johnymontana/relate-rally/issues/13).
3. **Extend the inspector.** Add verified approach windows, more mapped structures and selectable comparisons between regional releases. Keep the M70 hotel and forest opening as regression cases for [inspector #30](https://github.com/johnymontana/relate-rally/issues/30).
4. **Gate expansion on device costs.** Record cold and warm generation time, bytes, peak memory, frame time and cancellation latency on a representative phone. Compare baseline and enhanced runs with the same route and seed. The spatial WASM alone is 11.09 MB raw. The portable file with the inspector and raster module is 38.9 MB. Set budgets from the benchmark before enabling more layers by default. See [#33](https://github.com/johnymontana/relate-rally/issues/33).

**Release check.** Regenerate a pinned pack, inspect each section in both directions and reload offline. The same inputs must give identical ordered keys, measurements within tolerance, unchanged timing gates and no duplicate physical features. Missing optional data must leave a playable course. Run the [recognition study](m70.md#reproduce) before claiming improved recognition.

## Then give players more control

- Add [start, finish and via pins #26](https://github.com/johnymontana/relate-rally/issues/26), followed by [distinct alternatives #28](https://github.com/johnymontana/relate-rally/issues/28). Adapt the selected road network to the package router, preserving one-way metadata and Rally's closed-stage policy. Show snap distances, the failed leg for an infeasible route, shared distance and per-preference scores. Keep the existing preference search available.
- Add [local GPX and GeoJSON review #27](https://github.com/johnymontana/relate-rally/issues/27). Flag gaps and ambiguous parallel roads before saving. Keep raw tracks private. Rank routes by [hairpins, climbs, forest and settlements #29](https://github.com/johnymontana/relate-rally/issues/29) with unknown coverage shown separately.
- Support [persistent corrections #31](https://github.com/johnymontana/relate-rally/issues/31) and eventually [opt-in practice recommendations #32](https://github.com/johnymontana/relate-rally/issues/32). Show a source diff before changing a saved course.

**Release check.** The planner must honor every locked road and exclusion or explain the conflict. Reversing and reloading preserve the same physical route. No personal track or coaching history is uploaded.

## Expand geography and realism

| Work | Player outcome and check |
| --- | --- |
| [Bounded imports #7](https://github.com/johnymontana/relate-rally/issues/7), [network evaluation #8](https://github.com/johnymontana/relate-rally/issues/8), [source matching #9](https://github.com/johnymontana/relate-rally/issues/9) | Buffer the shortlisted line, prune Overture files with STAC, preflight byte and feature budgets, cache by release and allow cancellation. Compare OSM and Overture connectivity independently. Resolve building identities with reviewed matches and preserve disagreements. |
| [Ground #10](https://github.com/johnymontana/relate-rally/issues/10), [road width #14](https://github.com/johnymontana/relate-rally/issues/14), [surface #15](https://github.com/johnymontana/relate-rally/issues/15) | Sample bare-earth DEM and roadside cross sections. Apply confirmed road controls and surface intervals. Verify the same shoulder, grip and mesh boundaries at all graphics levels. |
| [Occupancy #16](https://github.com/johnymontana/relate-rally/issues/16) through [imagery #21](https://github.com/johnymontana/relate-rally/issues/21) | Resolve bridges and tunnels before placing barriers, buildings, vegetation and water. Combine Overture Base, buildings and parts with IGN orthoimagery and LiDAR or regional equivalents. Check for false junctions and obstructed decks. |
| [Street evidence #22](https://github.com/johnymontana/relate-rally/issues/22) through [pace notes #25](https://github.com/johnymontana/relate-rally/issues/25) | Review permitted street-level observations for sign and facade details. Keep multiview reconstruction experimental. Test terrain and building occlusion in both directions. Only confirmed, useful sight lines can trigger landmark calls. |
| [Regional rollout #35](https://github.com/johnymontana/relate-rally/issues/35) | Validate a second region and one sparse area with explicit source and fallback labels. Require local attribution, playable offline saves and acceptable device costs before broadening defaults. |

## How the graph supports gameplay

Keep the temporary planner separate from the saved geographic layer. For each selected route, construct an ordered chain of RoadSection visits. Link each visit to its source spans, surface, profiles, cover and nearby features. Give every building one key, attach parts and places, and keep derived observations linked to dated source releases. Store approach-specific visibility separately from proximity.

At build time, aggregate known metres per visit for route comparisons. At preview time, traverse the chosen section to show evidence and map features. At race setup, compile road intervals, scenery instances and directional call windows. Keep provider requests and geographical joins outside the 120 Hz simulation. Preserve the independent driving Point chain described in [the graph guide](../src/graph/README.md).

## Upstream follow-up

- [spatially-relate #43](https://github.com/johnymontana/spatially-relate/issues/43) covers totals and diagnostics across processing windows. Validate small single-batch inputs until whole-operation completeness is available.
- [#44](https://github.com/johnymontana/spatially-relate/issues/44) requests a lightweight local build for portable use.
- [#45](https://github.com/johnymontana/spatially-relate/issues/45) requests distinct proximity intervals and nearest wall positions for repeated approaches.
- [#46](https://github.com/johnymontana/spatially-relate/issues/46) and [#47](https://github.com/johnymontana/spatially-relate/issues/47) track distinct route visits and calibrated driving distances. The [inspector guide](section-inspector.md#package-integration-and-workarounds) records both local adapters.
