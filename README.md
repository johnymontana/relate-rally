# Relate Rally

[Play Relate Rally](https://relate-rally.vercel.app/)

A single-player browser rally game. Race a time trial in the French Alps or make a stage from a map selection. Three.js renders the race, Blender supplies the cars, and Relate runs Cypher locally in WebAssembly. All course generation, simulation and storage run on the player's device.

## Run

Use a current WebGL 2 browser with hardware acceleration, WebAssembly, DecompressionStream and IndexedDB. The standalone build includes four Turini stages and about 114 km of roads for custom routes. Open `Relate-Rally.html` in a browser that permits local pages to run JavaScript. If your browser restricts local files or storage, use a static server. For phones and tablets, serving the game at an HTTPS origin gives consistent access to browser storage and online maps.

For development use Node.js 22.12 or newer with npm.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 3000
```

Open the URL printed by Vite. On the same network a phone or tablet can use the host's LAN address and port. For a production build, run `npm run build` and serve the contents of `dist/` at the root of a static site. Serve .wasm files as application/wasm. The .dem file is a binary data pack. Leave its internal gzip stream intact. No database service, login, API key or application server is required.

Run `npm run portable` to generate a self-contained `dist/Relate-Rally.html`. Run this after the regular build, which empties dist. A standalone file embeds all race assets and uses more startup memory. The web build loads assets on demand.

## Deploy to Vercel

[GitHub Actions](.github/workflows/ci.yml) runs the Node tests, including the Relate vault checks, and exercises the website and standalone HTML game in Chromium on every push and pull request. [View the runs](https://github.com/johnymontana/relate-rally/actions/workflows/ci.yml).

Only a passing push to the current tip of `main` can advance `vercel-production`. Leave that branch to the workflow. Its release job uses GitHub's temporary token. [vercel.json](vercel.json) enables automatic builds only for that branch. Vercel runs `npm ci` and `npm run build` and publishes `dist/` at [relate-rally.vercel.app](https://relate-rally.vercel.app/).

In the Vercel project, track `vercel-production` under **Settings → Environments → Production** with automatic domain assignment enabled. Keep the GitHub deployment check **Relate Rally tests** required for production. To verify a release, compare the passing `main` run's commit with the production deployment, generate a Turini course and start a race. See [ADR 0015](docs/adr/ADR/0015.md).

## Play

**Quick Race** starts on Col de Turini. Pick another stage using the cards or arrow keys. Open the map button beside Start Race to see the route, elevation change, personal best and source credits. Green marks the start and red marks the finish.

**Course Builder** accepts a submitted place name, a drawn box or a polygon. Drag a box or tap opposite corners. For a polygon, tap vertices and choose Finish. Set any combination of the four preferences and choose **Generate course**.

| Preference | Options |
| --- | --- |
| Target distance | 0.5 to 8 km in 0.5 km steps, or Any to favour longer routes |
| Elevation | Flat, rolling, uphill or downhill |
| Surface | Asphalt, gravel or dirt |
| Corner difficulty | Easy, moderate or hard |

Relate loads all eligible mapped roads in the selected area. Cypher searches for connected routes, compares both directions and ranks candidates by how closely they meet your preferences. The preview shows the result, highlights partial matches and reports how many road links and candidate routes Relate considered. A course may cross several surfaces. The race changes tyre grip, road texture and dust as you cross each boundary.

Check the elevation profile and data sources, reverse the direction if desired, then name the course and select **Save & select**. Custom courses and best times are local to the current browser and origin. Clearing site storage removes them. Courses can be removed under Saved.

**Garage** lets you rotate the car and zoom with a pinch or scroll. Choose Works **Shortest Path**, Alpine **Spanning Tree** or Tarmac **Euler Circuit**. The fictional Relate and Neo4j liveries highlight each graph on the hood. The choice carries into the next race. The three variants share one chassis with different suspension heights, tires, bodywork, mass and surface grip. The fixed main-menu illustration is separate from the rendered race.

| Action | Keyboard | Touch |
| --- | --- | --- |
| Accelerate | W or Up | Gas |
| Steer | A and D or Left and Right | Hold the arrows |
| Brake, then reverse | S or Down | Hold Brake |
| Handbrake | Space | Brake disc |
| Cycle chase, far and hood views | C | Camera |
| Return to the road | R | Reset |
| Pause, resume, restart or leave | Esc or P | Pause |

The clock starts on throttle after the countdown. Pace notes show distance and a bend grade from 1 (tight) to 6 (gentle). Brake before entering tight turns. Barrier impacts carry a two-second penalty with a one-second cooldown. Resetting the car adds three seconds. The timing gates at one third and two thirds show cumulative time or a comparison with the best run. Steering assist, units, engine audio, camera and graphics can be changed in Settings.

## Data and simulation limits

- Four stages use OpenStreetMap centerlines near Col de Turini. The pack includes IGN BD ORTHO imagery and IGN LiDAR HD elevation sampled on an approximately 1 m grid along the roads, with a 10 m background grid. Mesh detail varies with distance. The 3D road is smoothed and graded. Its length may differ slightly from the source polyline.
- The builder accepts areas up to 15 km per side and looks for a connected stage 300 m to 8 km long. The browser searches a bounded sample of endpoint pairs on large graphs, so an exact match is not guaranteed. Very dense selections may need a smaller box. The race renders the chosen corridor. Surface and elevation estimates depend on the available data. Where surface tags are missing, the builder estimates them from road class and track grade and reports the estimated share.
- For live builds the browser can use IGN in France, USGS 3DEP in the contiguous United States, global Mapzen terrain and Sentinel-2 imagery from EOX. Reported grid spacing describes the sampled output. Native survey resolution varies. Network failures can produce a labeled practice route, simulated elevation or no imagery. The interface shows the sources used.
- Explicit searches can send a name to Nominatim. Street maps request OpenStreetMap tiles. A live build sends geographic extents to Overpass and the elevation and imagery providers. These public services have coverage and rate limits. Review their usage policies before a high-traffic deployment.
- The driving model uses 120 Hz steps, engine power and automatic gearing, acceleration-dependent axle loads, tire slip and surface grip, gradients, a handbrake and road-edge contact. It is a simplified simulation. The car is constrained to the stage corridor. Trees, rocks, barriers and race gates are generated scenery. The game uses dry conditions and exterior models with a hood view.
- GPU performance varies, especially on older phones and software-rendered browsers. Low graphics removes dynamic shadows and reduces scenery. Auto can reduce rendering resolution when frames are slow.

## Code and checks

- [Architecture decisions](docs/adr/README.md) explains why the game uses two Relate graphs, how course ranking works and which code each decision governs. Search the Markdown vault with the [agent guide](AGENTS.md) and run `node --test tests/adr.test.js` to check it. The Relate CLI is optional for game development.
- [Graph and persistence](src/graph/README.md) covers the road network, Cypher routing and scoring, stage traversal, pace calls, splits and best times.
- [Geodata](src/geo/README.md) covers source selection, road clipping, terrain sampling and the offline pack. [Map credits](public/geo/credits.html) contains attribution and the downloadable OpenStreetMap road extract.
- [Blender models](art/README.md) documents the three editable scenes, wrap artwork, procedural generator, GLB export and wheel bindings.
- [Third-party notices](public/licenses.txt) includes the Poly Haven ground and sky assets, fonts and runtime libraries. Menu artwork and the tree cutout were created for this project with ImageGen. The engine sound uses a Sound-generated engine recording with runtime pitch and gain changes.

```sh
npm test -- --test-isolation=none
npm run build
npm run portable
npm run smoke
npm run smoke -- --portable
```

The smoke checks use Playwright Chromium. Install its browser with `npx playwright install chromium` or set CHROMIUM_PATH to an installed Chromium executable. They disable external requests and exercise preference changes, partial matches, reversal, mixed surfaces, persistent selection, touch driving and restart. The portable check delivers only the HTML bytes from a temporary local origin. The unit tests include simulated drives of all four stages and the real Relate engine.
