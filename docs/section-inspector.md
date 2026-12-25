# Geographic graph and section inspector

## Try it

Generate any custom course. Tap the route or scrub the elevation chart. The mint dot, highlighted section, elevation, next turn, surface and edge distances follow the same position on the driving line. At overlapping passes use **Switch visit**. The chart uses cumulative driving metres, so a long sloping section occupies its actual share of the stage.

- Focus the profile with Tab. Arrow keys move by one mean sample spacing. Page Up and Page Down move 40 m. Home and End jump to the endpoints. The chevrons move by section.
- Select **Driver view** to open a reduced-detail camera 1.45 m above the road. Drag across the image to scrub. Play advances along the stage and Pause stops. **Reduce motion** advances in 5 m steps once per second. It defaults on when requested by the device or when camera motion is disabled.
- Expand **Sources & coverage** to compare planned and driven length, sampling pitch, mapped versus inferred surface and width coverage, and the source of a value. **Next uncertain section** jumps between sections with a default width or an inferred surface. A default width is a gameplay choice. A mapped width is a carriageway attribute with no independent survey guarantee.
- Select **Reverse** to approach the same physical point from the other direction. Save and reopen through **Course Builder → Saved → Inspect**. Saving an inspected copy leaves the previous course and its times intact.
- For a named landmark, choose **Try M70 ascent**, generate, then select **Locate Les Chamois**. The station refers to the projected POI. The building distance refers to the nearest wall. The displayed section envelope may include gaps between approaches. Other regions can lack building, forest and sight evidence. The map and chart work without optional tiles or WebGL. Racing still requires WebGL 2.

## Graph contract

[Proposed ADR 0022](adr/ADR/0022.md) describes the lifecycle. One private Relate store holds one stage revision. The builder saves plain arrays and identifiers with a [versioned offline manifest](../src/graph/README.md#offline-revisions). A read-only preview closes its database after compiling the data. Reopening a course rebuilds the stage using local facts. Legacy saves without facts keep their original driving model. The inspector can derive a new draft from them, with unknown provenance where the old save did not retain it.

```mermaid
flowchart LR
  Stage -->|CONTAINS| RoadSection
  RoadSection -->|NEXT_SECTION| FollowingVisit
  RoadSection -->|DERIVED_FROM| SourceSpan
  RoadSection -->|HAS_PROFILE| ElevationProfile
  RoadSection -->|HAS_SURFACE| RoadMaterial
  RoadSection -->|PASSES_NEAR| Building
  Building -->|CONTAINS| Place
  Building -->|HAS_PART| BuildingPart
  RoadSection -->|CROSSES| Bridge
  Bridge -->|CROSSES| Water
  RoadSection -->|SURROUNDED_BY| Forest
  Forest -->|HAS_CANOPY_HEIGHT| Measurement
  Measurement -->|SUPPORTED_BY| Observation
  RoadSection -->|SUPPORTED_BY| Observation
  Observation -->|FROM_SOURCE| SourceRelease
  Building -->|VISIBLE_FROM| RoadSection
```

The [fact builder](../src/graph/facts.js) keeps normalized directed intervals, physical keys and evidence records. Expand **Sources & coverage** to see the visit number and percentage along the original input way. Earlier saves without calibration keep their approximate mappings. The width and material sampled by the inspector come directly from the same Road object used by the race. Section grades in the graph describe endpoint rise over driven distance. The displayed grade is instantaneous road pitch expressed as a percentage. Surface and section starts are inclusive. The last interval includes the finish.

The displayed source grid spacing describes the available terrain samples. Original survey resolution stays unknown unless supplied separately. For Turini, the stored elevation grid has 1 m spacing with a 10 m background outside fine tile coverage. Resampling a grid does not establish finer survey accuracy. The mean spacing along the driven line is calculated separately for each route.

### Directed source references

[Proposed ADR 0025](adr/ADR/0025.md) adds optional `facts.linear` version 1 to the existing geographic save. New drafts retain the original route, selected polygon, settings, terrain, imagery and [source ledger](regional-packs.md). The direction flag says whether to read route vertices backwards for the canonical [anchor table](../src/geo/references.js).

| Field | Meaning |
| --- | --- |
| frame | CRS84 longitude, latitude, altitude in metres, east and north metres per degree. World Z is south. |
| visits | In original traversal order. Each includes the planner link ID, source key, first and last draped route indices, directed fractions along the input polyline, horizontal start and end in metres and normalized driven range. Resolve the source release via the roads ledger. Link IDs without an OSM way are local to that network. |
| anchors | For each route vertex, horizontal metres and final driven metres in the forward direction. Interpolate only inside the selected visit. Source fractions use the input way's horizontal length before clipping. An extracted regional line may itself cover only part of a global way. |
| sections | The course revision, direction and sequence identify an occurrence. The visit index resolves the physical source. The graph materializes driven metres and directed source endpoints on DERIVED_FROM. Each end belongs to the next section except at the finish. |
| observations | Reusable evidence has an ID, provider release reference, method and confidence. Per-visit records can add subject, field, raw and effective values, unit, canonical validity range, upstream fractions, conflict and dependency IDs. Absence falls back to a named default. A negative value is distinct from missing evidence. A conflicting estimate can support review but cannot supply an effective width. |
| stations | Signed horizontal offset in metres, positive left of travel. Reverse negates the offset and bank, swaps side attributes, and mirrors the station. Two candidates over 10 m apart and within 1 m of the best residual flag an ambiguous location. Proximity alone never authorizes a visibility cue. |

The [synthetic reference tests](../src/geo/references.test.js) exercise an Overture-style linear reference and a local correction. They demonstrate the schema. Live Overture routing and editing are separate features. The hairpin tolerance is 1 mm of interpolation on the fitted line. It says nothing about survey accuracy. Pending [spatially-relate #47](https://github.com/johnymontana/spatially-relate/issues/47), Rally handles source-to-driven calibration and exact interpolated section endpoints locally. The worker uses spatially-relate for distances, projections, overlays and containment.

Use the [parameterized queries](../src/graph/geography.js) on an open stage. Distances are in metres. For example, the integration fixture can answer which building is just beyond its bridge.

```js
const [bridge] = graph.geographic.crossings(40, 60)
const visits = graph.geographic.landmarks(bridge.end, bridge.end + 25)
const metres = graph.geographic.forestMetres(20, 70)
const evidence = graph.geographic.provenance(60, 'surface')
const confirmed = graph.geographic.visible(0, graph.length)
```

The fixture has one lodge with two places, a bridge over a creek at 43–55 m, and forest intervals 10–80 m and 60–90 m. Their union spans 80 m, including all 50 m of the requested window. These are test records. No bridge or independently verified view was added to the real M70 data. Building meshes and exclusion masks use a unique building key. The point chain, split gates, best runs, pace notes and 120 Hz physics do not traverse geographic relationships.

## Package integration and workarounds

| Capability in spatially-relate 0.4.0 | Rally use and limits |
| --- | --- |
| geo-import and geometry dwithin | The worker joins complete section lines to footprints. It checks single-batch totals and rejects partial data. [#43](https://github.com/johnymontana/spatially-relate/issues/43) tracks window reporting. The web build defers the binary and the portable file embeds it pending [#44](https://github.com/johnymontana/spatially-relate/issues/44). |
| within and project | Verify the reviewed Overture point against IGN geometry. Project its point onto the line for locating the building. Retain each nearby section until [#45](https://github.com/johnymontana/spatially-relate/issues/45) provides precise wall approach intervals. |
| Picking repeated visits | Raw projections can include several neighboring edges of the same pass. [#46](https://github.com/johnymontana/spatially-relate/issues/46) requests distinct visits. For immediate feedback after the worker closes, [Rally's picker](../src/inspection.js) keeps local distance minima, merges shared endpoints and prefers the current visit. |
| overlay, assessCrossing and interiorMetres | Clip optional regional polygons and classify water crossings using independent structure and elevation evidence. [Rally maps horizontal event positions](../src/geo/encounters.js) to driven metres using each edge and cumulative 3D samples pending [#47](https://github.com/johnymontana/spatially-relate/issues/47). Drop this adapter only after the varying-grade fixture passes on a package-supplied axis. Union overlapping intervals per route. The M70 pack currently derives forest estimates from its height grid. |
| Raster visibility | Transfer a local 129 × 129 elevation grid at 2 m spacing to the worker. Trace both directions toward a representative point 6 m above the ground at the hotel with nearby footprints as uncertain obstacles. A partial model yields advisory estimates only. No estimate becomes a confirmed VISIBLE_FROM edge. Missing raster data leaves visibility unknown. |

## Verification

Run the [project checks](../AGENTS.md#project-checks). [Relate fixture tests](../src/graph/geography.test.js) cover source queries, rejection of invalid and ambiguous data, union lengths, direction and offline reconstruction. [Distance tests](../src/inspection.test.js) cover repeated coordinates, varying grade and exact material boundaries. [M70 checks](../src/geo/m70.test.js) exercise real joins and raster estimates. Both distributions run [Chromium checks](../scripts/inspector.mjs) with external services blocked, including touch, keyboard, disabled WebGL, saving, reinspection and cleanup.

## Surface evidence

[Proposed ADR 0027](adr/ADR/0027.md) separates what the map says from how the car handles. Open **Sources & coverage** to see measured distances by confidence, the current input way and the reason for its material. The [surface table](../src/materials.js) assigns the playable presets. Asphalt includes supported paved classes such as concrete. A track without a usable surface tag uses track grade when available. Other roads default to asphalt. An unsupported value stays unknown. The pinned Turini pack predates raw tag retention, so it supplies normalized classes and inference flags only.

The planner keeps the original objective and uses evidence-weighted lengths to break ties for a requested material. The preview reports the actual driven material shares. It adds an uncertainty notice when the road includes estimated or unknown spans. The inspector uses spatially-relate's `interiorMetres` for each evidence class on the measured line. Unrounded totals sum to the race length.

For an already matched directed observation, pass a `surfaceClaims` entry before calibration. Include a unique ID, visit, provider, release, quality, preset, original value and method. Use either normalized driven start and end or a local fractional range on this visit, in travel order. For spatially-relate `RoadIntervals`, first match the source and direction, discard non-applicable and unresolved rules, clip to this visit and map only a recognized rule. The [test fixture](../src/materials.test.js) models that input. It supplies no live Overture routing data. Local precedence and conflict handling remain in Rally pending [spatially-relate #48](https://github.com/johnymontana/spatially-relate/issues/48). Exact boundaries are retained even below mesh spacing. Neighboring equal presets share a physics interval while their evidence stays separate.

## Road edges, shoulders and bank

[Proposed ADR 0028](adr/ADR/0028.md) keeps three quantities separate. **Left edge** and **Right edge** measure horizontal distance from the driving line to each pavement edge. **Shoulder** gives additional room beside the pavement. **Bank** reports the rise toward the right as a percentage. The inspector and cockpit sample the same tapered profile.

- The summit pilot uses the reviewed 5.5 m carriageway. Its symmetric offsets are 2.75 m. An ordinary road without width evidence keeps 3.6 m per side for asphalt or 3.25 m for the loose presets. The standard visual shoulder is 0.8 m.
- Live OSM inputs accept single widths in metres or feet. Prefer `width:carriageway`, then `width` where shoulder or parking tags do not make the total ambiguous. Read `shoulder:width` separately. Do not infer width from lanes, ranges, imagery or a bare-earth model.
- A pre-matched control in `roadProfiles` must identify its visit and physical source key, provider, release and method. Use measured full width and positive side offsets in metres. Bank is a signed rise/run ratio. Only unambiguous confirmed controls can supply it. The shipped M70 data contains no survey of bank. Matched control tests use synthetic observations.
- When an edge leaves less than 1.2 m, choose a different area or **Regenerate with a 2.4 m minimum**. This explicitly assists narrow sections. The inspector retains the original width, and comparisons use a distinct gameplay key. Saving a draft creates a new course.

The [20 M70 stations](m70-controls.csv) test the transfer of the mapped field. There are zero independent width surveys in that file. Report absolute width error as unavailable until independent measurements are present. [Benchmark instructions](turini-benchmark.md) describe that gate. The [cross-section tests](../src/geo/width.test.js) compare geometry and contact at both sides of a taper, reverse twice and replay a fixed input on both graphics settings.
