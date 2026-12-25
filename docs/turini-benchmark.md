# Turini comparison protocol

[Proposed ADR 0023](adr/ADR/0023.md) fixes the comparison before collecting recognition results. [The baseline](../tests/fixtures/turini.json) contains the bounds, M70 ring, seed, settings, input hashes, planned road IDs, surface boundaries, local coordinate origins and camera targets. The four original roads use the pinned preset ranges and the same DEM as the game. The custom approach runs the regular planner. Each pose lists the next pace-note direction, grade and apex so a changed bend is identifiable.

## Run

From the repository root with dependencies installed, run these commands. Use the Chromium setup from [the project checks](../AGENTS.md#project-checks).

```sh
node scripts/turini-benchmark.mjs
npm run build
npm run smoke -- --benchmark
npm run portable
npm run smoke -- --benchmark --portable
```

The first command uses no remote services. It checks every driving sample rounded to millimetres, surface endpoints and the eye and look positions. It reports maximum camera drift per route, horizontal metres with inferred surface, local load time and available validation results. The browser commands time enhanced generation after loading the control, then measure the first camera frame and 20 scrub draws after three warm-ups. Readback of one pixel waits for WebGL. The timings include inspector updates. Neither the application nor the benchmark sends measurements anywhere. Compare runs on the same device and renderer. Software WebGL timings are unsuitable as a phone performance gate.

| Stage | Camera stations in driven metres | Reference |
| --- | --- | --- |
| Col de Turini | 725, 1810, 2928 | Two right bends and a left bend |
| Camp d’Argent | 129, 2264, 2434 | Right, left and right hairpins |
| La Maïris | 914, 1225, 1864 | Left, right and left bends |
| Route de Moulinet | 1009, 2228, 5083 | Left, right and left hairpins |
| Generated M70 | 325, 925, 975 | Early bend, estimated opening and hotel approach |

Each forward pose uses the inspector camera at 1.45 m, looking 12 m ahead at 1.18 m. Keep the same physical point and seed between variants. For reverse comparison mirror the station and point the camera along the reversed road. The [M70 paired view tool](../scripts/m70-views.mjs) separately produces six summit stations in each direction. The first 400 m of the custom baseline is the no-POI control. The [crossing fixture](../src/geo/geo.test.js) checks two coincident coordinates with distinct OSM nodes. It is synthetic. The [browser fixture](../scripts/legacy.mjs) writes a legacy single-surface save and a 125.250 s personal best in a disposable browser context. Both builds reopen, inspect, reverse the draft and drive the original.

## Source and uncertainty ledger

| Data | Release or access date | Use, uncertainty and redistribution |
| --- | --- | --- |
| Preset and builder roads | Preset date unknown, builder snapshot 2026-12-24T16:31:19Z | © OpenStreetMap contributors, ODbL 1.0. Geometry regression only. Original survey accuracy unknown. Keep the [source download and notices](../public/geo/credits.html). |
| Terrain and aerials | IGN, accessed December 2026, capture dates unknown | Licence Ouverte 2.0. Height grid 1 m near roads, 10 m background. Smoothed line and 3 m orthophoto are model inputs. |
| Independent centreline | IGN BD TOPO, accessed 2026-12-24 | Licence Ouverte 2.0. Ten independent alignment checks against the OSM line with 2.5 m comparison tolerance. Do not fit to these points. |
| Width profiles | IGN BD TOPO and separate BD ORTHO tile, accessed 2026-12-24 | Licence Ouverte 2.0. [Twenty transfers](m70-controls.csv) include contrast flags. Four aerial proxies and all missing observations are excluded from surveyed accuracy. |
| Hotel and trees | IGN BD TOPO and LiDAR HD MNH, accessed 2026-12-24 | Licence Ouverte 2.0. Estimated crowns and facade details. Forecourt digitized from BD ORTHO. |
| Place | Overture Places, Meta, 2026-12-16.0 | CDLA Permissive 2.0 with [licence text](../public/geo/credits.html). Location and category are mapped. Current business status and visibility are unknown. |

The [GEOS fixture](../tests/fixtures/ign-geos.json) contains independently computed horizontal distance pairs. The comparison tolerance is 0.02 m for numerical agreement in this local frame. This does not imply centimetre accuracy on the ground. Recompute with Python and Shapely 2 using the [native script](../scripts/native-reference.py). The browser package and native program share only input geometries. Review any change before replacing either fixture.

```sh
node scripts/turini-benchmark.mjs --candidate candidate.json --lines lines.json
python3 scripts/native-reference.py lines.json > candidate-geos.json
```

## Blinded evaluation

Randomize the order and left/right assignment of view pairs. Give only the anonymous study page to participants familiar with that road. Ask for free text identification for each side before preference, with an unsure option. Score against a fixed answer key before revealing the variant. Keep the participant key and answers outside the repository. Report each direction separately as well as the per-stage summary. Include unsure votes in the denominator. Average within each driver, then weight drivers equally. The proposed stage gate requires at least ten familiar drivers, at least 70% preference and improved landmark identification. The independent width target is a median absolute error below 0.5 m. Missing observations cannot pass either gate.

Use `node scripts/turini-benchmark.mjs --responses local.json` with an array of scored rows. Fields are an anonymous `driver` code, `stage` from the manifest, Boolean `familiar`, `pilotRecognized` and `controlRecognized`, and `preference` of `pilot`, `control` or `unsure`. Report only aggregates. No driver responses or independent width surveys have been collected.

### Calibrated section comparison

[Proposed ADR 0025](adr/ADR/0025.md) preserves the frozen 61-section control. The current builder emits 64 sections for the pinned M70 polygon. Both have 152 footprint associations, with different section IDs and cuts. Compare every pair independently to within 2 cm. To regenerate the [current reference](../tests/fixtures/ign-calibrated.json) for review, run the following with Shapely 2 installed.

```sh
node scripts/turini-benchmark.mjs --calibrated-lines calibrated.json
python3 scripts/native-reference.py calibrated.json > candidate-calibrated.json
```
