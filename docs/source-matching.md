# Road and footprint correspondence

Open **Try M70 ascent → Generate course → Sources & coverage**. At 936 m the inspector identifies IGN TRONROUT0000000074235239, the matched part of the OSM way and the largest sampled centreline offset in that supporting run. The offset measures geometry disagreement, not road width error. At 850 m there is no supporting ID. Both locations retain the [separately reviewed M70 width](m70.md#scope-of-the-evidence). Reversing still consults the original way fraction.

Under [proposed ADR 0041](adr/ADR/0041.md), the new links corroborate the existing pilot. A proposal alone cannot change physics, extend a width, add a building or select a height.

## Local review

1. Prepare the [IGN road and building inputs](m70.md#refreshing-the-extract) as `bdturini` and `bdbuild` in a separate working folder. Include `ovbuild.parquet` from [Overture Buildings](https://docs.overturemaps.org/guides/buildings/) 2026-12-16.0. Keep records whose bounding boxes intersect [7.35, 43.944, 7.44, 44.014], including id, geometry, bbox and height. The comparison extract also retained num_floors, roof_shape, facade_material and has_parts. Only the height is requested for matching. Re-encoding a file changes its digest and requires review.
2. Run `node scripts/correspondence.mjs /path/to/folder` from the repository root. The command reads the bundled OSM control and local sources. Inspect `roads-review.geojson` and `roofs-review.geojson` in a local GIS. Each source geometry has a stable key, candidate IDs and component scores, its original value if present, outcome, conflicts and any accepted transfer. Both source digests are stored under `releases`. The files can include licensed geometry. Keep them outside the game and follow the [source permissions](regional-packs.md).
3. To test a correction, copy a feature's accepted decision or construct an entry like the following. Copy the exact feature ID, span for roads, chosen candidate ID, value and both digests. Only set `resolveConflict` after reviewing the original measurement. Keep the original assertion. Save an array as a separate file and rerun with its path as the second argument.

```json
[{
  "field": "height",
  "id": "0f279750-7b15-42f8-9975-c73af3c64d87",
  "target": "BATIMENT0000000328055978",
  "value": 13.6,
  "sourceRelease": "87ea4c57ec875d5e9f41431ce349860185601d8110384e49352d094b0ff0e145",
  "targetRelease": "d37b4852819ac31a41de5d07f1aa235cefb4a38416aa5505d370599a9955c16c",
  "method": "Use the height of the reviewed IGN footprint rendered for Les Chamois",
  "resolveConflict": true
}]
```

The local review uses the pinned spatially-relate package. The measurements below were collected with 0.4.0. It pages through all match proposals, rejects duplicate or missing pages, reconciles approved assertions in an isolated graph and attaches the evidence to a GeoJSON export. A stale or duplicate decision, unsupported geometry or missing measurement stays unresolved. A correction replaces the review decision in that run only. No review writes to a saved course.

Only the default reviewed M70 run can emit usable `width-support.json`. Inspect the diff against `src/geo/width-support.json` before replacing that file and running `node scripts/region.mjs --write`. The build checks the OSM digest, survey date, approved ways, non-overlapping spans and width. Other source changes and custom reviews require a new pack review.

## Controls and limitations

We used the 24 December 2026 OSM and IGN extracts. The comparison includes the three reviewed M70 ways and eight separate OSM ways named by road number. The latter supplied held-out labels. We hid their road numbers during geometry matching, then compared the proposal against the IGN number. A missing target reference counts as a failed match.

| Control | Result |
| --- | --- |
| Held-out roads | 119 correct of 120 unique proposals, 99.2% road-number precision. Four more windows rejected. Unique proposals cover 2,887 of 2,984 m (96.7%). |
| Failed match | OSM way 757794138, window 0, M 2566 → IGN TRONROUT0000000074235240. That short candidate has neither road number nor width. No measurement transferred. |
| M70 | 188 of 206 windows support the reviewed 5.5 m width. The other 18 receive no new links. |
| All 516 Overture footprints | 92 unique, eight ambiguous, 138 rejected, 278 unmatched. |
| 428 footprints without positive height | 45 unique candidates have a positive IGN height. No bulk transfer. This is the full box, a different population from the earlier four-corridor audit. |
| Les Chamois | IoU 0.739. The Overture record says 7.71 m. IGN says 13.6 m. The review retains both assertions and uses the measurement belonging to the rendered footprint. |

The held-out check tests reference agreement on eight roads. Nearby windows are correlated. It cannot establish survey accuracy or building-match precision. The only approved roof control was already reviewed. Synthetic [regressions](../src/geo/correspondence.test.js) cover touching and split roofs, ambiguous parallel roads, folded progress, level separation, reversal, changed releases and conflicting corrections.

Each road window is at most 25 m. Compare 7 m neighbours in a local metric frame. Require compatible evidence, at least 95% source coverage, continuous forward or reverse progress and a target run within 20% of the source length. Nearby projections more than 10 m apart along the line and within 1.5 m of the best residual stop a match. Rank by source coverage (half), package score (quarter) and residual quality (quarter). Leave leads under 0.05 ambiguous. For roofs, require IoU of at least 0.65 and at least 70% coverage of each footprint. Flag competing wings with at least 20% overlap on each side. These conservative thresholds are trial settings. [Package request #202](https://github.com/johnymontana/spatially-relate/issues/202) describes the second projection pass.
