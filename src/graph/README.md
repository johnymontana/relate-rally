# Road and stage graphs

The course builder and race use `RelateDb` from `@relate/relate-wasm`. Vite serves the engine binary with the game. All Cypher runs on the player's device.

The architecture records explain [the network graph](../../docs/adr/ADR/0004.md), [route ranking](../../docs/adr/ADR/0005.md), [the separate stage graph](../../docs/adr/ADR/0006.md), [saved courses and records](../../docs/adr/ADR/0007.md) and [surface transitions](../../docs/adr/ADR/0009.md).

## Planning a course

`buildStage(ring, {preferences})` takes a polygon and an optional target in metres, elevation profile, surface and corner difficulty. For example, a player can request a two-kilometre climb on asphalt with hard corners.

```js
const stage = await buildStage(ring, {
  preferences: { distance: 2000, elevation: 'uphill', surface: 'asphalt', difficulty: 'hard' },
})
```

1. [Geographic preprocessing](../geo/README.md) clips and splits every eligible road returned for the selection. It samples the elevation grid along each link. The [planner](planner.js) creates one indexed `Junction` per endpoint and a `ROAD` relationship for every physical link, including disconnected roads. A junction stores location and elevation. Each relationship stores geometry, source way ID where available, name, surface and inference flag, length, ascent, descent, heading changes and its routing cost. Relate checks the node and relationship counts against the input.
2. Cypher calculates a positive cost from road length, surface, grade and curvature. JavaScript groups connected components and supplies possible endpoint pairs. Small networks use all viable pairs. Larger ones use a deterministic sample of geographic and elevation extremes, dead ends, preferred surfaces and other junctions. The endpoint budget limits CPU time. It does not truncate the road graph.
3. Relate computes weighted paths with `CALL apoc.algo.dijkstra(a,b,'ROAD','cost')`. For each path, the browser traces both orientations, cuts the last link at the target or 8 km, and eliminates duplicate prefixes. It samples the full profile, measures the distance on each surface and grades the bends using the game's pace notes, including turns across junctions.
4. Cypher ranks the resulting candidates using `UNWIND $courses` and `ORDER BY loss, confidence DESC, id LIMIT 1`. The planner reads the winner's geometry and surface sections back from the graph. The preview reports the number of links imported and distinct candidates scored.

### Scoring

The lowest total penalty wins. [Proposed ADR 0027](../../docs/adr/ADR/0027.md) breaks equal scores by evidence-weighted coverage of the requested surface before the stable candidate ID. Each preference accepts `any`, represented by 0 for distance. A sparse or flat area can yield a partial match. The preview identifies the actual profile and surface mix. Results describe the best sampled course, with no guarantee of finding the global optimum.

| Preference | Comparison |
| --- | --- |
| Distance | Relative shortfall against the requested length. With no target, favour longer stages. The planner requires at least 300 m. |
| Elevation | Net grade of at least +2% or at most −2% means uphill or downhill. Otherwise, combined ascent and descent below 2.5% of length means flat. Other stages are rolling. |
| Surface | Fraction of target distance covered by the requested surface, or fraction of actual distance when no target is set. Short sections cannot win solely by being 100% of a preferred surface. |
| Corner difficulty | Sum grade weights of 4, 2.8, 1.6, 1, 0.45 and 0.15 for pace calls 1 through 6, divided by kilometres. Below 3 is easy, 3 to below 8 is moderate, and 8 or above is hard. |

The preview measures the smoothed 3D racing line, which can differ slightly in distance, climb and turn count from the source used to score candidates. A browser worker owns the temporary area database. Cancelling terminates the worker. On completion the planner frees the graph, and returns one course or a short list for comparison. Saving the route keeps it playable without contacting the map services again.

### Comparing routes

Turn **Compare routes** on before generating. Select A, B or C to bring its line to the front and see which preferences it misses. The profile uses horizontal metres with each route scaled to its own elevation range. A lower sum of the four contributions is a closer fit. Only the confirmed choice gets a driving line and full section evidence. In **Sources & coverage** the original search cost remains available after reversing or saving.

Under [proposed ADR 0034](../../docs/adr/ADR/0034.md), A preserves the normal winner when goals are off. Two extra Dijkstra passes at most multiply the exploration cost of already used links by 12 between its bounding junctions. Both directions go through the same clipping, minimum distance, cap, duplicate-prefix check and scoring as the other paths. The 12× factor never enters the scores. A comparison is bounded by the same endpoint sample and can miss other routes.

The planner passes each clipped link's key, level, full length and directed fractions to spatially-relate 0.5.0 [`diverseRoutes`](alternatives.js). A pair of 75 m prefixes from opposite ends of a 100 m link shares 50 m. Read the overlap matrix one pair at a time against the current choices. This counts repeated intersections once, bounds memory and preserves the Cypher and goal ranking. Rally applies its shorter-route rule to each pair, including mandatory spans.

Reject a candidate below 60% of A's length. Against every earlier choice, require at least 120 m distinct on the shorter route and at most 75% shared. A single chain offers one route. The current closed-stage road policy applies throughout. [Route pins](#route-pins) constrain each candidate before scoring.

### Practise similar bends

Turn on **Stage coach** in Settings → Game. Finish a stage at least twice using the same setup. In Course Builder, turn on **Compare routes**, generate and press **Practise similar bends**. This extra action applies to one comparison. Up to three matching approaches appear in white on the selected route. Select another card freely, or press **Return to normal selection** to restore A. Clearing coaching history also clears the suggestion and leaves courses and personal bests intact.

Under [proposed ADR 0048](../../docs/adr/ADR/0048.md), the comparison looks at the last eight completed summaries per stage. It uses up to twelve recent saved revision keys plus the four Turini presets when their terrain is already loaded. Rebuild notes from the directed driving line. Match the call, distance within 5 cm, turn direction, grade and surface interval. Keep runs with the same controls, car and assists. Separate input devices. Ignore mixed devices, missing fields, simulated terrain and approaches that switch materials. Gameplay changes and reversed copies have independent histories under [proposed ADR 0026](../../docs/adr/ADR/0026.md).

For an incident to count on one run it takes one impact, at least three wheel-lock samples or at least four off-road samples near the same call. Require the same incident on two separate finishes. Show limited evidence below four. Match direction, grade, playable surface and the last roughly 35 m of approach, classifying slopes above 3% as uphill and below −3% as downhill. The material is what the player drives, including game estimates. This does not verify the real road.

For each pattern subtract 0.20 plus 0.05 per supporting run and 0.05 per additional matching corner from the planning cost, capped at 0.50. Take one best match only when competitive with A. The original scores, route order, pins and exclusions stay intact. Clearing history, closing settings or leaving the chooser discards the private result. No planner, network request, export, save or record receives the pattern or recommendation.

### Route pins

Under [proposed ADR 0036](../../docs/adr/ADR/0036.md), the optional editor uses the same clipped sources and link splits as automatic planning. The first and last pins are required endpoints. Intermediate pins and required road spans are ordered. Exclusions alone still allow automatic endpoints. Keep at most 24 manual choices, including exclusions. [Imported drives](../geo/README.md#private-recordings) allow up to 128 to retain their intermediate spans. Changing area clears the draft.

For a reproducible M70 example, choose **Try M70 ascent**, **Set route pins**, then search for M70. Add a pin at 25% of the first span, lock the third span from 0% to 100%, and add a pin at 75% of the fifth. Use the position slider or arrow keys to adjust. The road near the hotel is a suggestion only. Tapping the map lists nearby candidates within 65 m with snap distance, way and level. Confirm a span before adding it. Cancel discards edits. Apply preserves the draft for generation.

Use spatially-relate `project` and [`projectionVisits`](../geo/picks.js) in a local metric frame. A map tap removes redundant endpoint snaps and lists separate passes of a tight bend by their percentage along the span. Keep the selected physical fraction when reversing the itinerary. The worker uses `substring` to cut all pins at once per source link, resamples the resulting grades, and removes excluded spans before routing. Ordered connectors use the same weighted Relate Dijkstra query as automatic routes. The package's `directedItinerary` enumerates simple paths and can [exhaust its state budget on repeated forks](https://github.com/johnymontana/spatially-relate/issues/253). Locked traversals bypass path choice. A missing span, conflicting lock or disconnected leg fails explicitly.

All pinned paths must measure 300 m to 8 km before smoothing. Distance becomes a soft target. Retry a path outside those limits using physical distance. Extra searches keep the same stops. A single permitted link can be visited multiple times. Shared distance includes the physical union of locked spans, reported separately. Regenerating a remote saved recipe needs the original road references to resolve again. Racing its saved line does not.

### Route goals

Open **Route goals** before generating. Selecting one automatically opens comparison. Choose a route and tap a goal below its score to highlight the contributing stretches in white. The lower cost wins. [Proposed ADR 0035](../../docs/adr/ADR/0035.md) keeps the original components and subtracts up to 0.8 per enabled goal. With all goals off, the ordinary planner and order are unchanged.

| Goal | Bonus and evidence |
| --- | --- |
| Hairpins | 0.8 × min(1, count / 3). Count grade-one calls over the whole drive, with at least 105° signed turn magnitude across the roughly 24 m approach and exit. Merge consecutive same-side apexes using the pace note rules. |
| Sustained climb | 0.8 × longest run / route length. Require 2% over a centered 30 m window, allow at most 20 m between qualifying spans and require 60 m total. Simulated elevation has no coverage. |
| Wooded roads | 0.8 × supported wooded metres / total horizontal metres. Probe 12 m to each side in 10 m bins. Count a bin once if either side has forest. Treat an unconfirmed opposite side as unknown when no trees are supported. |
| Village passes | 0.8 for at least one continuous 60 m traversal of a named mapped village or hamlet. Overlapping boundaries merge. A cluster of shops alone cannot qualify. |
| Verified outlooks | Deferred to the final inspector. Only confirmed, visible, forward LOOKS_TOWARD intervals count. A missing view is unknown. No candidate gets a scenic bonus until comparable evidence exists. |

Evaluate bends and climb for the eligible pool. [Rally](goals.js) integrates the centred grade at each station into an elevation profile for spatially-relate `analyzeProfile` to group qualifying runs and bridge brief gaps. Hairpins use the race's [pace notes](course.js) so that a bend across multiple links counts once. For landscape, refine the top 16 by this cost plus the ordinary and shape-based shortlists (at most 22 total). Use spatially-relate `interiorMetres` for union lengths. Unknown coverage never adds a bonus. Greater coverage can help a candidate, so compare both the supported and total distances. Reversal recomputes the final driving metrics and visible windows while preserving the original search explanation.

**Trace a suggestion.** Choose Try M70 ascent, leave distance unset and enable all five goals. The bundled planner scores 272 candidates. Route A has four hairpins and a sustained climb over its full planning profile. Its base cost is approximately 0.614. Subtract 0.8 twice, then subtract 0.8 × 60 / 1093.1 for estimated forest. The result is about −1.030. Only 220 m have canopy coverage. Village and scenic bonuses are zero. Select A and scrub to 400 m in Sources & coverage. The inspector associates the original estimated bonus with the nearest driving section by normalized distance, alongside its calibrated way visit, source fraction and elevation source. The stage's exact profile can differ after smoothing.

## Preview and race

The editor and race each open a separate in-memory stage graph.

```text
(Stage)-[:START]->(Point)-[:NEXT]->(Point) ... (Point)<-[:FINISH]-(Stage)
(Stage)-[:SURFACE_UNTIL {fraction}]->(Surface)
(Stage)-[:CALLS {start}]->(Note)-[:AT]->(Point)
(Stage)-[:SPLIT]->(TimingGate)<-[:PASSED {elapsed}]-(Run)-[:ON]->(Stage)
```

Each stage has one Stage node. The selected road is projected to local metres, smoothed and sampled by `project` in [drive.js](../drive.js) before it enters Relate. Each sample becomes a Point, including those passing through the same coordinates twice. A directed shortest-path query between the designated endpoints traverses the sequence. Its coordinates feed the editor's elevation profile and the race's shared road for rendering and physics.

The game stores surface sections in road order using their end fractions along the course. A Cypher query orders them by fraction. Rendering and physics look up the same sections by distance on the smoothed stage, including when reversing. Older courses with only a surface name get one section covering the entire route.

The preview queries the graph for climb, descent and turn count. The race uses two timing gates at thirds of the route. Pace calls come from changes in heading, graded from 1 for a tight turn to 6 for a gentle bend. A Cypher query returns the upcoming call and the span of road on which it applies. While the car stays in this interval, only the distance to the call needs updating. For a compound bend, `noteAt(distance, true)` keeps a second interval for the following call. Alternating between the two lookups reuses both intervals. Crossing a boundary in either direction runs the query again.

`finish(seconds, splits, { settings, mixed })` writes a Run and its elapsed times at the timing gates. The fastest run supplies both the personal best and its adjusted cumulative splits. [Proposed ADR 0055](../../docs/adr/ADR/0055.md) scopes the comparison to the active handling rules. Revised handling adds `@handling-2` to the existing key. Store a separate time for each fixed car, aid and gearbox setup. Mixed runs qualify for the overall best only. A replacement best is checked again in a single IndexedDB transaction in case another tab has finished the same course.

IndexedDB holds the custom course payload, including preferences, match statistics, surface sections, terrain, compressed imagery and the geographic route, plus a small stage catalog and personal records. Reopening a stage rebuilds the graph and seeds its previous best run. Closing the active graph frees its WebAssembly handle. Clearing this site's data removes saved stages and times. If storage is blocked, the race can retain a personal best in memory for the session.

Run `node --test --test-isolation=none src/graph/*.test.js` to exercise the graph against the installed WebAssembly engine.

## Offline revisions

[Proposed ADR 0026](../../docs/adr/ADR/0026.md) adds a version 2 manifest to new saves. The preview estimates uncompressed map bytes before sharing. Open **Saved**, inspect a stage, review its direction and evidence and save a named copy to keep both versions. Independently named copies receive independent IDs. Existing saves remain playable and keep their records without migration.

- [Capture](revision.js) freezes the final samples in their original order and keeps a separate fingerprint of the draped route. Reversing a draft reads those samples backwards. Rendering quality never enters the comparison key.
- The comparison key combines the course ID with the handling revision, direction, captured line, surface intervals, changes in road dimensions, grip, collision inputs and geometry assists. Repainting the same course keeps the eligible record. A material or geometry change selects another group. Restoring its previous gameplay inputs restores access to the earlier record.
- [Storage](storage.js) keeps WebP, elevation grids and tile lookups in a shared asset store. Assets are keyed by role, type and digest. Secure contexts use SHA-256. Plain HTTP uses a named local checksum for accidental corruption. These integrity checks do not certify authorship. The catalog stores references and record keys, avoiding terrain or artwork reads during listing.
- The transaction commits every reference together. A quota failure leaves the draft available to retry and the previous revision unchanged. Free browser space or remove an unused saved course before retrying. A missing or unreadable optional texture removes its active image credit and leaves the road playable. A mismatched manifest or damaged required grid fails the load. Closing another tab can unblock the initial upgrade.
- [Offline browser tests](../../scripts/offline.mjs) block network access, reuse shared assets, inject failures after payload writes and confirm recovery. [Driving tests](revision.test.js) run in both directions through the finish with cached facts. Separate [PWA checks](../../scripts/pwa-smoke.mjs) verify a fresh offline navigation once the hosted game reports **Ready offline**. Its application cache stays separate from saved player data under [proposed ADR 0058](../../docs/adr/ADR/0058.md).

## Optional stage coaching

[ADR 0019](../../docs/adr/ADR/0019.md) proposes local analysis of completed runs. With **Stage coach** on, [the sampler](telemetry.js) counts penalty hits and detects brake onset at 120 Hz. It samples driving inputs and tyre behaviour at 10 Hz. Braking that begins on the preceding straight keeps its original distance. Ambiguous linked events are marked as a sequence. A turn starts up to 80 metres before its pace-note apex and ends up to 30 metres after it. Adjacent turns split at the midpoint when close together. Remaining stretches count as straights. Each surface change starts a separate set of counters, even within the same turn.

After recording the time, the game opens an analysis transaction in the same stage graph. A single Cypher batch adds the following paths. Each DrivingSample holds totals for one section and surface.

```text
(Driver)-[:COMPLETED]->(Run)-[:USED]->(ControlProfile)
(Run)-[:TRAVERSED]->(Corner)-[:FOR_CALL]->(Note)-[:AT]->(Point)
(Corner)-[:HAS_TELEMETRY]->(DrivingSample)-[:ON_SURFACE]->(Surface)
```

Cypher ranks sections by impacts, resets, time off the road, wheel lock, wheelspin and steering corrections. A correction counts when the steering input crosses from over 25% in one direction to over 25% in the other. A reversal opposing yaw during a rear slide counts separately as a catch. The report can suggest a braking point from a clean pass through the same turn or identify a repeated impact within 30 metres. The game rolls back the transaction after reading the results. Timing data stays in the stage graph.

The separate `relate-rally-coaching` IndexedDB database stores up to eight completed runs per stage and handling ruleset in `history`, keyed by the active comparison key for new courses or the stage ID for legacy courses and presets. Each entry contains the total time, control setup and section summaries. The results panel compares the current run with the previous fastest and lists recent setups in reverse chronological order. Raw inputs and sensor readings are discarded. With storage unavailable, the current run can still produce a report. **Clear coaching history** removes all stored coaching entries for this browser and origin. It preserves saved stages and personal bests.

## M70 pilot

[Proposed ADR 0020](../../docs/adr/ADR/0020.md) adds an optional subgraph on stage creation. The [planner](planner.js) returns the ordered winning way IDs and their end distances. The [compiler](../geo/m70.js) converts them to local section fractions. The preview and race both run [these queries](geography.js) against saved evidence. No section edges participate in the driving point traversal.

```cypher
MATCH (r:RoadSection)-[link:PASSES_NEAR]->(b:Building)-[:CONTAINS]->(p:Place)
RETURN b.key AS id, p.name AS name, min(r.start) AS start, max(r.end) AS end,
       min(link.distanceM) AS distanceM
ORDER BY start
```

[Proposed ADR 0021](../../docs/adr/ADR/0021.md) adds a [spatial worker](../geo/footprints.js) between planning and preview. It measures horizontal distances to nearby footprints. The stage graph stores each distance on the corresponding relationship. A missing distance on an older or approximate course remains unknown.

The inspector highlights the footprint and reports the first and last nearby sections. These bounds can include gaps in proximity. The renderer resolves the same key once. A section's width is the full mapped width in metres or null for the course default. The existing surface and timing relations are unchanged.

## Geographic evidence on custom courses

[Proposed ADR 0022](../../docs/adr/ADR/0022.md) extends the section graph to new custom courses. [The inspector guide](../../docs/section-inspector.md) explains scoped queries, interval conventions, the relationship between estimated and confirmed evidence, and the current spatially-relate workarounds. The inspector and race reuse the same driving samples. Reloading requires only saved facts and the bundled game assets.
