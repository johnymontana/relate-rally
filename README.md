[![Relate Rally title screen with the No. 07 Works car at Malmö Harbor and the Start Race button](docs/images/title.jpg)](https://relate-rally.vercel.app/)

# Relate Rally

**[▶ Play in your browser](https://relate-rally.vercel.app/)** · [Build a course](#course-builder) · [Drive offline](#install-on-a-phone-and-race-offline) · [spatially-relate](#how-spatially-relate-works-in-the-game) · [Graph models](#graph-data-models) · [Architecture](#architecture) · [Run locally](#run)

Sprint through **Malmö Harbor**, find grip on the ice at **Pikes Peak**, or draw a box around a mountain road and turn it into a rally stage. Race the clock in this single-player browser game. Beat your split at the next gate, then reverse a custom course and see how the same hairpin feels downhill.

**6 built-in stages** · **4 cars** · **114 km of bundled roads** · **Touch, keyboard and gamepad**

## Play

Choose **Quick Race → Start Race**. After the countdown, hit the gas to start the clock. On a keyboard, use **W** to accelerate, **A / D** to steer and **S** to brake. On a phone, turn to landscape and try the split pedals.

| Stage | First challenge |
| --- | --- |
| [Malmö Harbor](docs/malmo.md) · Sweden | Leave Malmö Centralstation, pass the Neo4j office at Story Hotel and cross Klaffbron on the way to Turning Torso. The sprint is just 2.29 km. |
| [Pikes Peak](docs/pikes-data.md) · Colorado | Climb 1,436 m over 19.75 km. Open the stage map and select **Equip #46** for studded tires. Brake on packed snow before the blue ice sections. |
| Col de Turini · French Alps | Listen for “into” as one bend feeds straight into the next. |
| Camp d’Argent · French Alps | Practice trail braking on the first tight right. |
| La Maïris · French Alps | Try a second run in hood view and compare your splits. |
| Route de Moulinet · French Alps | Brake early on the descents and aim for a clean exit. |

Use the cards or arrow keys to change stages. The map button beside **Start Race** shows the route, elevation change, personal best and credits. Green marks the start and red marks the finish.

![Chase camera behind the Works car on the opening straight of Malmö Harbor](docs/images/race.jpg)

<details>
<summary><strong>Choose a car in the Garage</strong></summary>

Rotate the car and zoom with a pinch or scroll. Pick Works **Shortest Path**, Alpine **Spanning Tree**, Tarmac **Euler Circuit** or Arctic **Snowflake Graph**. Look for the matching graph on the hood. The four cars share a chassis and wear fictional Relate and Neo4j liveries. Each has different suspension heights, tires, bodywork, mass and grip.

Any car can race Pikes Peak. The Arctic setup adds gentler acceleration in low gears and a 45/55 front/rear drive split. Ease onto the throttle as you straighten the car on ice.

</details>

## Course Builder

### Build your first climb

Try this with the bundled French Alps map. You can complete the whole run offline.

| 1 · Pick the roads | 2 · Inspect the climb |
| --- | --- |
| [![The M70 ascent selection box over the switchbacks near Col de Turini](docs/images/builder.jpg)](docs/images/builder.jpg) | [![The generated route winding up the M70 with an elevation profile and a Save and select button](docs/images/m70.jpg)](docs/images/m70.jpg) |

1. Open **Course Builder → Try M70 ascent**. Leave the box in place and keep **Summit detail** on.
2. Select **Generate course**. With the bundled data, Relate scores **272 candidates** across **21 road links**. The winning line climbs **143 m** through **21 turns** in **1.69 km**.
3. Scrub the elevation profile or tap a bend. Open **Driver view** to see the approach, then try **Reverse** to see the downhill approach.
4. Name your stage and choose **Save & select**, then **Start Race**. In **Saved**, use **Inspect** to revisit the route or save another version.

### Find your kind of road

Search for a place, drag a box, tap two opposite corners or draw a polygon and choose **Finish**. Select up to 15 km per side. The builder looks for a connected stage between 300 m and 8 km long.

| Preference | Choices |
| --- | --- |
| Target distance | 0.5 to 8 km in 0.5 km steps, or **Any** to favor longer routes |
| Elevation | Flat, rolling, uphill or downhill |
| Surface | Asphalt, gravel or dirt |
| Corner difficulty | Easy, moderate or hard |

Turn on **Compare routes** to see up to three distinct lines. Compare their elevation profiles, shared distance and missed preferences. Under [Route goals](src/graph/README.md#route-goals), try **Hairpins** and **Sustained climb** together. Tap a goal to highlight the stretches that earned its score.

A route can mix materials. Watch for the surface warning before the asphalt ends. Grip, road texture and dust change as you cross the boundary. The preview shows how much of the surface comes from estimates.

<details>
<summary><strong>Pin a route, import a drive or fine-tune the summit</strong></summary>

**Set route pins** to choose a start, finish and ordered stops. Tap the map or search for M70, confirm a span and adjust the position. Lock a whole span in either direction or exclude it. Choose **Apply route choices**. A [pinned route](src/graph/README.md#route-pins) keeps the finish even if that misses the target length.

**Import GPX or GeoJSON** to [trim a private drive](src/geo/README.md#private-recordings) on your device. Pick one continuous part, preview the trim and review the matched roads before generating. Turini works offline. Elsewhere, check the displayed area before requesting roads. A saved route may still reveal places you visit.

Turn on **Fit Turini elevation** before generating to sample the fine bare-earth grid at bends and grade changes. Fitting may affect times. [M70 measurements](docs/terrain-fit.md) and [proposed ADR 0042](docs/adr/ADR/0042.md) explain the limits.

Open **Roadside imagery** in the M70 preview to check the cost of a sharper summit view. Choose **Add aerial detail** to include it in the driver view and saved race. The web host can see which tiles you request. The portable game reads its embedded copy. [Coverage and limits](docs/regional-packs.md#roadside-imagery) follow [proposed ADR 0039](docs/adr/ADR/0039.md).

Open **Sources & coverage** to see what the map supports. For a comparison, choose **Edit course**, switch **Summit detail** off and regenerate. See the [M70 coverage notes](docs/m70.md), [section inspector](docs/section-inspector.md), [proposed ADR 0022](docs/adr/ADR/0022.md) and [Course Builder roadmap](docs/course-builder.md).

</details>

## How spatially-relate works in the game

**How close does the M70 come to Hôtel Les Chamois?** In the climb above, choose **Locate Les Chamois**. The inspector jumps to the closest approach, about **12 m** from the road centerline to the building footprint. A second tap cycles through additional passes when the road doubles back.

![M70 inspector with the hotel highlighted in gold and a marker at the closest approach](docs/images/landmark.jpg)

A long wall can run alongside the road while every corner of the building is far away. [spatially-relate](https://github.com/johnymontana/spatially-relate) compares each section of the driving line with the **entire footprint**. A [browser worker](src/geo/footprints.worker.js) finds buildings within 100 m and returns the horizontal distances. Visibility is a separate calculation. If the detailed join fails, the preview labels the corner-based estimate and omits measured distances.

| In the game | What [spatially-relate](https://www.npmjs.com/package/@johnymontana/spatially-relate) computes |
| --- | --- |
| [Set route pins](src/geo/picks.js) | Projects a tap onto nearby road segments so you can pick the correct pass through a switchback. |
| [Compare routes](src/graph/alternatives.js) | Measures shared portions of physical links. Two routes covering 75 m from opposite ends of a 100 m road share 50 m. |
| [Score route goals](src/graph/goals.js) | Groups sustained climbs and measures how much road passes through mapped areas such as villages. |
| [Prepare Malmö Harbor](scripts/malmo.mjs) | Runs the footprint join ahead of time. The bundled city includes the result so the race can start offline. |

See the [geometry code](src/geo/footprints.js) and [proposed ADR 0021](docs/adr/ADR/0021.md) for the join, fallback and saved distances.

## Graph data models

[Relate](https://relatedb.ai/) runs Cypher in the browser through WebAssembly. The planner uses one in-memory graph to find connected roads. The race uses another to follow a single driving line, call out bends and time each run.

### Road network

![Example road graph with two paths from A to D. A to B to D costs 7, while A to C to D costs 11.](docs/images/network.nifdi.svg)

Each road endpoint becomes a `Junction`. Each physical link becomes one `ROAD` relationship with geometry, length, surface, climb and a routing cost. Closed stages allow travel in either direction. In this example the path through **B** costs **7** and the path through **C** costs **11**, so Dijkstra picks B for this pair of endpoints.

The [planner](src/graph/planner.js) repeats that search for other pairs, evaluates both orientations and ranks complete routes against your preferences. Large areas use a sample of endpoint pairs while retaining all eligible links. The winner can be a partial match.

### Active stage

![A Run records a PASSED time at a TimingGate and is ON a Stage. The Stage links to the first Point and calls a Note at a later Point.](docs/images/stage.nifdi.svg)

The [stage graph](src/graph/stage.js) follows `NEXT` from the start to the finish. Visit the same coordinates twice and you get two distinct points in sequence. That keeps a pace call on the right pass through a hairpin. A run records its own elapsed times at the two gates so the next attempt can compare splits against a single personal best.

### Roadside evidence

![A RoadSection passes near a Building containing a Place. A supporting Observation traces back to its SourceRelease.](docs/images/geography.nifdi.svg)

For detailed stages, the [inspector](src/graph/geography.js) follows `PASSES_NEAR` to a building and `CONTAINS` to its named place. The distance lives on the relationship, so each section can have a different distance to the same hotel. Follow `SUPPORTED_BY` and `FROM_SOURCE` to check where a road measurement came from.

<details>
<summary><strong>Read the Cypher behind the landmark inspector</strong></summary>

This simplified query returns the closest measured approach for each place name in the active stage.

```cypher
MATCH (:RoadSection)-[near:PASSES_NEAR]->(:Building)-[:CONTAINS]->(place:Place)
WHERE near.distanceM IS NOT NULL
RETURN place.name AS landmark, min(near.distanceM) AS closestMeters
ORDER BY closestMeters
```

</details>

## Architecture

### From a map to a stage

![Course Builder uses bundled or live data to clip the road network, plan in a worker, rank routes and preview the selected stage.](docs/images/builder.nifdi.svg)

The [builder](src/geo/build.js) combines roads and terrain from the Turini pack or live providers. A [worker](src/graph/planner.worker.js) clips roads to the selection, splits them at junctions and runs the planner. It releases the temporary graph after the search. The preview builds the driving line for the selected route. Saved courses and personal bests stay in the browser’s IndexedDB.

### From a stage to a race

![Built-in or saved stages feed a local Relate graph. Road data and driver input feed the 120 Hz simulation, while Three.js draws the race and the display shows pace calls and splits.](docs/images/runtime.nifdi.svg)

The [race](src/race.js) opens a fresh stage graph from the built-in or saved route. The [driving model](src/drive.js) and [Three.js renderer](src/world.js) share the same road and surface boundaries. Pace calls are cached until the car crosses a call boundary. A saved stage can run without downloading the surrounding roads again.

Explore the [graph guide](src/graph/README.md) and the proposed decisions on [network import](docs/adr/ADR/0004.md), [route ranking](docs/adr/ADR/0005.md) and [stage traversal](docs/adr/ADR/0006.md). The five [Nifdi](https://nifdi.app/) diagrams are editable [SVG files](docs/images/).

## Driving

Start with **Settings → Controls** to try the controls before a timed run. The practice area shows steering direction and pedal percentages. You can reopen it from **Pause → Driving settings**. On a phone, start in landscape with the **Sport** profile and split pedals.

| Action | Touch | Keyboard | Standard gamepad |
| --- | --- | --- | --- |
| Steer | Slide from your landing point on the thumb pad | A / D or Left / Right | Left stick |
| Accelerate | Press higher on Gas for more power | W or Up | Right trigger |
| Brake | Vary height on Brake | S or Down | Left trigger |
| Select reverse or drive | R/D | V | B |
| Handbrake | Hold the brake disc, then release | Space | A |
| Shift down / up in manual | − / + | Q / E | Left / right bumper |
| Camera / reset | Camera / hold reset arrow | C / R | On-screen tools |
| Pause / resume | Pause / Resume | Esc or P | Start |

**Reverse** is deliberate. Stop, lift off the gas and select R. Use gas to back up. Brake to stop and select D to move forward again. On a slope, hold the brake while changing direction to prevent rollback.

The clock starts on throttle after the countdown. A pace call gives direction, distance and a grade from 1 (tight) to 6 (gentle). **Into** previews a linked bend. The surface label warns of approaching changes. The lower bar shows steering position and simultaneous brake and gas demand. **LOCK**, **SPIN** and **SLIDE** indicate tire behavior. **ABS**, **TC** and **ASSIST** mark intervention.

Hold reset for 0.45 s to recover at the current distance (+3 s). Classic barrier impacts add two seconds with a one-second cooldown. In Revised handling, rail strikes and marked course limit hits add two seconds once per qualifying contact. Timing gates at one third and two thirds compare cumulative times including penalties. The finish lists three unpenalized sector durations and a breakdown of charges.

<details>
<summary><strong>Phone setup, handling and driving defaults</strong></summary>

### Set up your phone

- **Steering** defaults to a relative thumb pad with a 4% dead zone and a gentle response near center. Lift to straighten. Wheel follows an arc around the rim. Arrows build lock while held and allow a slide between directions. Adjust sensitivity, dead zone and self-centering in Controls.
- **Tilt** frees both thumbs for pedals. Allow motion access from a secure browser, hold the phone at your normal driving angle and roll it like a steering wheel. Calibrate the tilt sensor in practice. Resuming or rotating the screen sets a fresh center. Blocked sensors fall back to thumb steering. If motion stops mid-stage, the game pauses. Recalibrate or use the thumb pad for this stage. A canceled touch or a layout change that moves held controls also pauses the race.
- **Pedals** default to split analog controls. Slide sideways to transfer pressure or use separate fingers to hold both. Rocker puts gas above a neutral band and brake below it. Buttons give full pressure without dragging. Tilt places independent pedals at opposite sides.
- **Layout** mirrors the pads and adjusts size, opacity, height and distance from the edges. Controls leave room for instruments and device safe areas. Settings persist in this browser when local storage is available.
- **Handling** offers Beginner with strong road guidance, countersteer help, ABS and traction control. Sport uses light guidance and ABS. Simulation uses sequential manual gears with all four aids off. Adjust any aid or the gearbox independently.
- **Game** adjusts units, camera, camera motion and sound. Vibration is opt-in where available and cues shifts, lock or ABS, rough surfaces and impacts. The graphics detail setting is available from the main menu.

### Driving defaults

**Precision touch**, **Revised handling**, **Early calls** and tire feedback start on. The game keeps each saved setting, including Off. To apply all four to an existing setup, open **Settings → Game → Use driving defaults** before a race. The button appears when any of the four is off. Your car, aids, gearbox, layout and other preferences stay as they are.

- **Controls → Precision touch** keeps small steering corrections symmetric near the edge. Slide across the gap to coast between split pedals. Moving a pedal finger onto the upper row releases pressure. Lift and tap the disc to use the handbrake. Independent fingers can still overlap gas and brake. Switch off for the classic response.
- **Controls → Shift with a flick** appears with the manual gearbox and thumb pad. Slide up or down while steering to issue one shift. Lift before shifting again. The buttons remain available. Practice with the live input, filtered steering, wheel angle and gear readouts.
- **Handling → Revised handling** is available before starting a race. Front and rear axles cross materials separately, shoulder drag builds progressively and reverse steering depends on grip. In unaided manual the car can roll on a slope after 0.4 s without pedals. Hold the brake to stay still. Each handling model keeps its own personal best, split times and coaching history. Open stage information to compare records. Changing controls during a timed run marks the setup as mixed.
- **Game → Early calls** anticipates braking for speed, slope, grip and linked bends. **Spoken calls** requires master sound and an installed local English speech voice. Visual calls remain available without speech. Feedback identifies FRONT, REAR or BOTH alongside intervention indicators. Front scrub sounds higher and rear scrub lower. Voice and tire levels are adjustable.

Shift with a flick and Spoken calls start off. See the proposed decisions on [handling and records](docs/adr/ADR/0055.md) and [driving defaults](docs/adr/ADR/0057.md), the [replay instructions](tests/fixtures/driving/README.md) and the [phone study](docs/phone-study.md).

</details>

<details>
<summary><strong>Practice rally techniques and review your run</strong></summary>

### Practice rally techniques

| Technique | What to try | What to watch |
| --- | --- | --- |
| Threshold braking | With ABS off, increase brake pressure in a straight line. Ease off at LOCK, then squeeze again. | Find the highest useful pressure on each surface. Gravel reaches its limit sooner. |
| Trail braking | Approach a tight turn under braking. Gradually reduce pressure as you add steering. | The front stays loaded during turn-in. Holding too much brake uses up steering grip. |
| Left-foot braking | Use tilt or a second finger on split pedals. Hold modest gas and briefly apply the brake. | The front can slow while the rear is still driving. Compare corner rotation and exit speed. |
| Throttle steering | Lift smoothly to tighten a line. Add power as you open the steering. | On loose ground, excessive power can spin the rear and rotate the car further. |
| Scandinavian flick | On a loose approach with room, steer briefly away, lift and reverse steering into the corner. | The change of direction builds yaw. Catch the slide early with opposite lock. |
| Handbrake hairpin | Slow first, turn in and briefly hold the disc. Release as the rear rotates. | Rear wheels can lock even with ABS. Straighten and feed in power to leave the turn. |
| Countersteer | Steer toward the sliding rear, then unwind as the slide subsides. | A late release can start a second slide in the opposite direction. |
| Manual shifting | Shift up near the red band or short-shift on loose exits. Shift down under braking. | Torque dips during shifts. The gearbox rejects a downshift that would over-rev the engine. |

Try the first tight right on Camp d’Argent, downhill braking on Route de Moulinet, linked turns on Col de Turini and a custom stage with both asphalt and gravel. Change one setting per attempt. For technique background see DirtFish on [throttle steering](https://dirtfish.com/learn/how-to/how-to-throttle-steer/), [surface changes](https://dirtfish.com/learn/how-to/how-to-drive-on-gravel-vs-asphalt/) and [handbrake turns](https://dirtfish.com/learn/how-to/how-to-do-a-handbrake-turn/).

### Stage coach

Enable **Settings → Game → Stage coach** before starting. After a finish, expand **Corner breakdown** for braking points, steering corrections and time spent sliding, overlapping pedals or locking wheels. A turn spanning two surfaces can appear twice. **Compare setups** shows recent runs, including steering, aids and time. Repeated impacts and clean earlier braking points can inform the next tip.

Coaching is off by default. [Relate analyzes the run](src/graph/README.md#optional-stage-coaching) at the finish. The last eight completed coached runs per stage and handling model stay in this browser. No raw sensor stream is stored. Restarting, abandoning or changing the driving setup during a timed attempt discards that attempt’s coaching. **Clear coaching history** preserves courses and personal records. Turn coaching off separately to stop future collection.

</details>

## Install on a phone and race offline

Open [Relate Rally](https://relate-rally.vercel.app/) while connected. The hosted game starts saving about 70 MB after the page loads. Tap **Install** in the game header to check progress.

- On Android, tap **Install Relate Rally** when offered, or choose **Install app** or **Add to Home screen** from Chrome’s menu.
- On iPhone or iPad, open Safari’s **Share** menu, choose **Add to Home Screen**, enable **Open as Web App** if shown, then tap **Add**.

Launch the home-screen icon once **while still online**. Tap **Offline** and wait for **Ready offline** before disconnecting. The installed app may use separate storage from your browser. You can also play offline in the original browser once it shows **Ready offline**.

Race all six built-in stages and generate courses using the bundled Turini roads. Live maps, place searches, new road downloads outside the pack and new M70 aerial imagery need internet. If the download is interrupted, reconnect, check free space and tap **Retry download**. A device may reclaim site storage. Clearing site data also removes saved courses and times. To apply a downloaded update, close all game windows and reopen.

## Run

Use a current WebGL 2 browser with hardware acceleration, WebAssembly, DecompressionStream and IndexedDB. The standalone build includes Malmö Harbor, Pikes Peak, four Turini stages and about 114 km of roads for custom routes. Open `Relate-Rally.html` in a browser that permits local pages to run JavaScript. If your browser restricts local files or storage, use a static server. For phones and tablets, serving the game at an HTTPS origin gives consistent access to browser storage and online maps.

For development use Node.js 22.12 or newer with npm.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 3000
```

Open the URL printed by Vite. On the same network a phone or tablet can use the host's LAN address and port. For a production build, run `npm run build` and serve the contents of `dist/` at the root of a static site. Serve .wasm files as application/wasm. The .dem files are binary data packs. Leave their internal gzip streams intact. No database service, login, API key or application server is required.

The production web build generates `/sw.js` from the final assets. Serve it over HTTPS or localhost at the site root with revalidation enabled. The development server skips registration. See [proposed ADR 0058](docs/adr/ADR/0058.md) for cache scope and updates.

Run `npm run portable` to generate a self-contained `dist/Relate-Rally.html`. Run this after the regular build, which empties dist. A standalone file embeds all race assets and uses more startup memory. It works independently of the web app manifest and service worker.

## Code and checks

- [Architecture decisions](docs/adr/README.md) explain why the game uses two Relate graphs, how course ranking works and which code each decision governs. Search the Markdown vault with the [agent guide](AGENTS.md) and run `node --test tests/adr.test.js` to check it. The Relate CLI is optional for game development.
- [Graph and persistence](src/graph/README.md) covers the road network, Cypher routing and scoring, stage traversal, pace calls, splits and best times.
- [Geodata](src/geo/README.md) covers source selection, road clipping, terrain sampling and the offline pack. [Map credits](public/geo/credits.html) contain attribution and the downloadable OpenStreetMap road extract.
- [Blender models](art/README.md) cover the four editable scenes, wrap artwork, procedural generator, GLB export and wheel bindings.
- [Third-party notices](public/licenses.txt) include the Poly Haven ground and sky assets, fonts and runtime libraries. Menu artwork, the distant Colorado sky and the tree cutouts were created for this project with ImageGen. The engine sound uses a Sound-generated engine recording with runtime pitch and gain changes.

```sh
npm test -- --test-isolation=none
npm run build
npm run portable
npm run smoke
npm run smoke -- --portable
```

The smoke checks use Playwright Chromium. Install its browser with `npx playwright install chromium` or set CHROMIUM_PATH to an installed Chromium executable. They disable external requests and exercise preference changes, partial matches, reversal, mixed surfaces, persistent selection, simultaneous touch steering and pedal pressure, finger cancellation, manual shifts, deliberate reverse and restart in portrait and landscape. The [PWA checks](scripts/pwa-smoke.mjs) retry a corrupted download, close the game, then reopen it offline to drive and generate a course. The portable check delivers only the HTML bytes from a temporary local origin. The unit tests include simulated drives of all six stages on all three profiles, identical touch replays across 30–144 fps, maneuver tests, sensor and vibration mocks, and the real Relate engine. A physical phone is needed to assess grip position, sensor drift, vibration strength and end-to-end input latency.

## Deploy to Vercel

<details>
<summary><strong>Release workflow, production settings and analytics</strong></summary>

[GitHub Actions](.github/workflows/ci.yml) runs the Node tests, including the Relate vault checks, and exercises the website and standalone HTML game in Chromium on every push and pull request. [View the runs](https://github.com/johnymontana/relate-rally/actions/workflows/ci.yml).

Only a passing push to the current tip of `main` can advance `vercel-production`. Leave that branch to the workflow. Its release job uses GitHub's temporary token. [vercel.json](vercel.json) enables automatic builds only for that branch. Vercel runs `npm ci` and `npm run build` and publishes `dist/` at [relate-rally.vercel.app](https://relate-rally.vercel.app/).

The hosted game counts page views with [Vercel Web Analytics](https://vercel.com/docs/analytics) under [proposed ADR 0061](docs/adr/ADR/0061.md). Enable **Analytics** for the project in the Vercel dashboard, otherwise the script request returns 404 and nothing is recorded. The [loader](src/analytics.js) runs only in a production build served over HTTPS. It stays off in development, local previews, the standalone HTML file and browsers that send Global Privacy Control or Do Not Track. Another HTTPS host without Vercel receives one failed request for `/_vercel/insights/script.js`.

In the Vercel project, track `vercel-production` under **Settings → Environments → Production** with automatic domain assignment enabled. Keep the GitHub deployment check **Relate Rally tests** required for production. To verify a release, compare the passing `main` run's commit with the production deployment, generate a Turini course and start a race. See [ADR 0015](docs/adr/ADR/0015.md).

</details>

## Data and simulation limits

<details>
<summary><strong>Map sources, privacy, driving model and hardware requirements</strong></summary>

- Malmö Harbor uses [OpenStreetMap](public/malmo/credits.html) streets and waterfront geometry. The 2.29 km route is a fictional closed event including a transit-only bridge. Race width, flat elevation, architecture and event signs are estimates. [Proposed ADR 0053](docs/adr/ADR/0053.md) describes the offline stage and Blender landmarks.
- [Pikes Peak](docs/pikes-data.md) follows the uphill highway through Glen Cove to the summit using [OpenStreetMap and USGS 3DEP](public/pikes/credits.html). The game measures 19.75 km and a net climb of 1,436 m. The advertised hill climb is 19.99 km. The mapped timing positions, roadside architecture and winter conditions are estimates or artistic choices. [Proposed ADR 0054](docs/adr/ADR/0054.md) keeps these snow and ice patches fixed across runs and separate from mapped road materials.
- Four stages use OpenStreetMap centerlines near Col de Turini. The pack includes IGN BD ORTHO imagery and IGN LiDAR HD elevation sampled on an approximately 1 m grid along the roads, with a 10 m background grid. Mesh detail varies with distance. The 3D road is smoothed and graded. Its length may differ slightly from the source polyline.
- The builder accepts areas up to 15 km per side and looks for a connected stage 300 m to 8 km long. The browser searches a bounded sample of endpoint pairs on large graphs, so an exact match is not guaranteed. Very dense selections may need a smaller box. The race renders the chosen corridor. Surface and elevation estimates depend on the available data. Where surface tags are missing, the builder estimates them from road class and track grade and reports the estimated share.
- For live builds the browser can use IGN in France, USGS 3DEP in the contiguous United States, global Mapzen terrain and 2020 Sentinel-2 imagery from EOX, which is licensed for non-commercial use only (CC BY-NC-SA 4.0). Reported grid spacing describes the sampled output. Native survey resolution varies. Network failures can produce a labeled practice route, simulated elevation or no imagery. The interface shows the sources used.
- The hosted game reports one page view per load to Vercel Web Analytics, without cookies. The report carries the page address without query or fragment, the referrer and coarse device and country details derived by Vercel. No course, search, selected area, time or driving data is included. The standalone file sends no analytics.
- Explicit searches can send a name to Nominatim. Street maps request OpenStreetMap tiles. A live build sends geographic extents to up to three public Overpass instances and the elevation and imagery providers. These public services have coverage and rate limits. Review their usage policies before a high-traffic deployment.
- The 120 Hz simulation shares the grip available to each axle between braking, drive and cornering. It estimates weight transfer, tire slip, wheelspin and lock. It approximates differential and suspension behavior and groups the two wheels on each axle. The car is constrained to the stage corridor. Trees, rocks, barriers and race gates are generated scenery. Stages outside Pikes Peak use dry conditions. All cars support chase and hood cameras.
- GPU performance varies, especially on older phones and software-rendered browsers. Low graphics removes dynamic shadows and reduces scenery. Auto can reduce rendering resolution when frames are slow.

</details>
