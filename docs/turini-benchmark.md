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

[Proposed ADR 0052](adr/ADR/0052.md) adds a private M70 workflow. Run the [camera harness](../scripts/m70-views.mjs) with Chromium. The default directory is a fresh ignored folder under `.m70-study/`. The commands below use an explicit new folder. Keep it off any public server, outside `dist` and outside shared data. Never commit the study, scoring key, survey returns or answers.

```sh
node scripts/m70-views.mjs .m70-study/trial
```

1. Give drivers only `study.html`. Each person sees all twelve pairs. Have them identify landmarks first, choose a preference for each pair, then print their own page to PDF. Keep the study code on the first page. The form sends nothing.
2. Before opening `key.json`, apply a fixed identification rubric to each side of each view. Use the same rubric in both directions. Count an unsure identification as unrecognized. Do not mark a missing answer as unsure.
3. Copy `responses-template.json` to `responses.json`. Repeat the object inside the array once per driver. Keep the study ID and view numbers. Set `driver` to a unique anonymous code, `familiar` to a Boolean, `preference` to `left`, `right` or `unsure`, and `leftRecognized` and `rightRecognized` to Booleans. Leave missing answers null. The scorer excludes unfamiliar drivers and reports the number of incomplete familiar panels separately. It rejects mixed studies, repeated codes and duplicate views. Use the key only after scoring.
4. Give independent surveyors only `widths.csv`. The first three columns are station along the forward route in metres and WGS84 longitude and latitude in degrees. Check against authorized independent carriageway measurements. Record method, uncertainty and edge definition separately. Enter only verified positive widths in metres with decimal points in the last column. Leave missing measurements blank. Preserve coordinates exactly. The benchmark reports partial results and requires all 20 distinct controls to pass.

```sh
node scripts/turini-benchmark.mjs --survey .m70-study/trial/widths.csv \
  --responses .m70-study/trial/responses.json --study-key .m70-study/trial/key.json
```

The survey and panel can run separately. The old `--responses` array of `driver`, `stage`, `familiar`, `pilotRecognized`, `controlRecognized` and `preference` (pilot, control or unsure) still reports aggregate statistics. Without keyed views it cannot pass M70. No driver responses or independent width surveys have been collected.

### Calibrated section comparison

[Proposed ADR 0025](adr/ADR/0025.md) preserves the frozen 61-section control. The current builder emits 64 sections for the pinned M70 polygon. Both have 152 footprint associations, with different section IDs and cuts. Compare every pair independently to within 2 cm. To regenerate the [current reference](../tests/fixtures/ign-calibrated.json) for review, run the following with Shapely 2 installed.

```sh
node scripts/turini-benchmark.mjs --calibrated-lines calibrated.json
python3 scripts/native-reference.py calibrated.json > candidate-calibrated.json
```

## Preview cost

Run the optional [preview benchmark](../scripts/preview-budget.mjs) after the geometry check and both builds. It writes one JSON report to standard output. Use the same machine without other rendering jobs. [Proposed ADR 0023](adr/ADR/0023.md) separates host-dependent measurements from CI.

```sh
node scripts/turini-benchmark.mjs
npm run build
npm run portable
node scripts/preview-budget.mjs > preview-budget.json
```

The runner uses separate browser contexts for the same seeded 1.69 km M70 uphill asphalt course with summit detail off and on. It checks the route summary each time and requires seven nearby buildings on enhanced runs. The website runs on loopback with a ten-minute HTTP cache. External web services are blocked. The portable case serves only the standalone HTML. The report counts response bodies including worker transfers, excluding headers and transport overhead. The portable input is the file size. Startup bytes include opening the editor. Menu time stops earlier when settings become available.

Each row has one first generation and five more in the same editor. Time runs from Generate to the first animation frame with a visible preview. With five repeats the nearest-rank p95 is the maximum. A miss is a repeat at or above 3,000 ms. Page heap and backing-store observations follow a garbage collection request outside the timing interval. They exclude other processes and workers and cannot establish peak usage or a memory plateau. The inspector sample includes a synchronous pixel readback on each of 20 scrubs after three warm-ups.

### Results for the short ascent

26 December 2026 · Linux x64 · Intel Xeon Platinum 8573C · Chromium 156.0.8078.79 · ANGLE Vulkan SwiftShader · touch 390 × 844 · Low graphics. The seed is 93712. See the [manifest](../tests/fixtures/turini.json) for the polygon and input hashes, and the source ledger above for releases. The original code is [5a062ec](https://github.com/johnymontana/relate-rally/commit/5a062ec5d28b5a00d4c2baa3ce376c632514cca6). The revised build uses [proposed ADR 0038](adr/ADR/0038.md). Run the same script against both builds to compare.

All times in milliseconds. Each of the eight rows had zero repeat misses. The first generation excludes opening the menu and editor.

| Build | Summit | Modules | Menu | First | Repeat p50 | Repeat p95 | Camera open | Scrub p95 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Off | Original | 498 | 2568 | 510 | 725 | 3836 | 143 |
| Web | Off | Reused | 458 | 2000 | 335 | 606 | 3738 | 147 |
| Web | On | Original | 389 | 2785 | 921 | 1247 | 3935 | 223 |
| Web | On | Reused | 324 | 2839 | 528 | 739 | 3957 | 215 |
| Portable | Off | Original | 2965 | 2161 | 530 | 890 | 3554 | 148 |
| Portable | Off | Reused | 2906 | 1767 | 348 | 621 | 3806 | 149 |
| Portable | On | Original | 3022 | 2586 | 908 | 1071 | 3964 | 240 |
| Portable | On | Reused | 2777 | 2367 | 590 | 744 | 4037 | 199 |

The page starts an asynchronous engine preload. Add startup and first generation to avoid counting that load in different phases. Observer totals below are bytes served by Vite through the first preview, then per repeat. Camera assets are separate.

| Build | Original through first | Reused through first | Original per repeat | Reused per repeat |
| --- | ---: | ---: | ---: | ---: |
| Web, standard | 43,317,344 | 25,989,478 | 17,328,168 | 0 |
| Web, summit | 72,326,954 | 37,670,920 | 45,743,694 | 0 |
| Portable, both | 39,358,541 | 39,359,068 | 0 | 0 |

The measured first summit increment dropped from 27.67 MiB to 11.14 MiB, below the proposed 20 MiB allowance on this fixture. Vercel compression, caching and real network latency may differ. The first enhanced web preview took 54 ms longer in this single sample. Repeat transfers dropped to zero in all 20 revised trials. The price is retaining compiled code for the page lifetime. Rounded post-collection page heap was 7–8 MiB on web and 10–11 MiB on portable, with approximately 22 and 96 MiB of backing storage respectively. These counters omit compiled-code and GPU costs.

**Hold wider defaults.** Every measured synchronized scrub p95 exceeds 33.3 ms on software WebGL. Measure actual race frame times, GPU resources, worker and WASM peaks and repeated stage changes on target hardware. A short pilot on a virtual Linux host cannot establish the phone budget. [Issue #33](https://github.com/johnymontana/relate-rally/issues/33) also needs a 3–4 km M70 drive, a town, a US forest, farmland and a sparse-data region.

### Switching courses

Use the optional [Chromium retention check](../scripts/preview-retention.mjs) after building. It exercises the inspector lifecycle from [proposed ADR 0010](adr/ADR/0010.md), [proposed ADR 0023](adr/ADR/0023.md) and [proposed ADR 0038](adr/ADR/0038.md). All external requests are blocked. Both runs use a new browser context and Low graphics.

```sh
node scripts/preview-retention.mjs > web-retention.json
node scripts/preview-retention.mjs --portable > portable-retention.json
```

Each pair opens the enhanced M70 driver view, scrubs to the summit approach, reverses it and returns to the editor. The second course uses hairpin and climb goals with standard detail. The runner checks that the selected lengths differ and each stays consistent. It leaves the application loaded for three warm-up pairs followed by four measured pairs. It waits for WebGL context loss and checks for surviving workers and inspector canvases before each memory sample. Locator waits avoid retaining old canvases in the test harness.

Compare the range of the four samples for each route separately after requesting garbage collection. For this short diagnostic, flag a spread over 2 MiB in either the JavaScript heap or the browser's backing storage counter. The report includes both categories, DOM node and listener counts, and cumulative context creation and loss. The final negative control holds a 12 MiB array, verifies that the same detector flags it, then releases it and checks recovery. A warning merits a longer trace and allocation profile. This diagnostic can miss slow leaks, resource peaks, retained compiled code and GPU driver allocations.

### Long ascent and image limits

[Proposed ADR 0051](adr/ADR/0051.md) introduces a second M70 control. Generate it on the current web and portable builds, with all other local rendering jobs stopped. Use the [same runner](../scripts/preview-budget.mjs) as the short course. The extra flag in the second command simulates a coarse 2 GiB device memory hint. It does not restrict Chromium's actual allocations.

```sh
node scripts/preview-budget.mjs --long > long.json
node scripts/preview-budget.mjs --long --constrained > limited.json
```

A [fixed local search result](../scripts/long-stage.mjs) supplies the rectangle 7.368–7.392° E, 43.976–43.985° N. No request for this name leaves the browser. The same pack, route search and seed 93712 build the course. Choose 3.5 km, asphalt, uphill and any difficulty. Expect 3.49 km after smoothing, 284 m ascent, 39 bends, seven nearby buildings with summit detail on and Les Chamois near the end. Scrub 20 synchronized positions starting at 2,874 m, every 10 m after three warmups. The short protocol keeps its original 874 m start.

| Browser memory hint | Optional terrain tint | Mipmapped texture payload limit |
| --- | --- | ---: |
| At most 1 GiB | No imagery rendered | 0 |
| Above 1 through 2 GiB | Base up to 768 px | 4 MiB |
| Higher or unavailable, Low and preview | Base first, then detail up to 1,536 px each | 24 MiB |
| Higher or unavailable, High | Base first, then detail up to 3,072 px each | 64 MiB |

The caps leave room within the proposed 96 MiB additional GPU target. They are provisional. The coarse browser hint is never saved or transmitted. For Turini's 2,400 × 2,600 photo the reduced base is 709 × 768, about 2.77 MiB including all mips. A normal Low base costs 11.08 MiB and a registered summit crop can add 10 MiB. The cap affects scene textures after image decoding. It cannot prevent allocation failures during load. The original source remains available for offline replay, and the inspector explains when the memory hint limits rendering.

#### Long control results

26 December 2026, Chromium 156.0.8078.79, Linux x64 Xeon Platinum 8573C, ANGLE Vulkan SwiftShader, 390 × 844 touch, Low graphics. The two commands ran sequentially, with no concurrent local browser tests. One first generation and five warm generations per row, 20 synchronized camera draws. All time columns use ms. A warm p95 here is the slowest of five repeats.

| Format | Summit | Memory hint | First | Warm p50 | Warm p95 | Camera open | Scrub p95 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Web | Off | Default | 2518 | 547 | 923 | 3712 | 164.0 |
| Web | On | Default | 3106 | 924 | 1058 | 4381 | 256.3 |
| Portable | Off | Default | 2299 | 532 | 712 | 3708 | 159.5 |
| Portable | On | Default | 2947 | 861 | 1071 | 4367 | 251.2 |
| Web | Off | 2 GiB | 2203 | 568 | 757 | 3436 | 156.7 |
| Web | On | 2 GiB | 3428 | 891 | 1077 | 4640 | 237.1 |
| Portable | Off | 2 GiB | 2105 | 577 | 782 | 3597 | 159.8 |
| Portable | On | 2 GiB | 2657 | 847 | 1104 | 4008 | 232.6 |

All 40 repeats stayed below 3 s and transferred zero additional bytes. Both first enhanced web generations exceeded 3 s. Through first preview the web server returned 26,022,541 B with standard detail and 37,709,055 B with summit detail, a difference of 11.15 MiB. Portable served 40,444,225 B once. Max warm page heap/backing storage after collection was 8.3/22.5 MiB web and 11.9/98.2 MiB portable. The hint limits later scene uploads, so these preview counters need not change.

Every synchronized scrub missed the target at p95. The paired runs cannot establish a real device speed improvement. Keep summit imagery opt-in. Physical phone and desktop measurements, including peak worker, WASM and driver allocations during the race, remain open under [#33](https://github.com/johnymontana/relate-rally/issues/33).
