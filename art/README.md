# Relate Rally cars

Open any linked scene in Blender 4.3 or newer. Each one includes its livery, linked front and rear wheel meshes on each side and named body components. Select the numbered meshes under `Body` to isolate the safety cell, seats, aero, lights and other equipment. The GLB batches those components for the browser.

| Car | Livery | Equipment | Triangles | Game file |
| --- | --- | --- | ---: | --- |
| [Works 07](relate-07.blend) | Shortest Path | Gravel tread, 15-spoke white wheels, double-element wing | 83,319 | [GLB](../public/cars/relate-07.glb) |
| [Alpine 21](relate-alpine.blend) | Spanning Tree | Raised shell, four light pods, 10-spoke wheels, rain light | 85,355 | [GLB](../public/cars/relate-alpine.glb) |
| [Tarmac 33](relate-tarmac.blend) | Euler Circuit | Lowered shell, semi-slicks, split spokes, deep splitter, triple exhaust | 88,419 | [GLB](../public/cars/relate-tarmac.glb) |

Triangle counts include all four wheels. Each car uses 25 mesh primitives in the scene, including two per wheel. Tinted glazing reveals the roll cage, seats, harnesses, instruments and controls from the exterior cameras. The cockpit is static.

## Rebuild

The source of truth for repeatable builds is [build.py](build.py) and [livery.py](livery.py). The checked-in exports used Blender 4.3.2, Inkscape and URW Base 35 fonts. On Debian install `blender`, `inkscape` and `fonts-urw-base35`. On other platforms make Inkscape available on PATH and check the Nimbus Sans font paths in the generator.

Run from the repository root. Each command replaces one GLB under `public/cars/`. The `save` option also replaces the corresponding Blender scene, so preserve any manual changes first. Append `render` for front, rear and chase inspection views.

```sh
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- save
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- alpine save
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- tarmac save
node --test art/cars.test.js
```

## Artwork

The [Relate](marks/relate.svg) and [Neo4j](marks/neo4j.svg) paths come from the two states of the navigation logo on [relatedb.ai](https://relatedb.ai/). They appear in white on dark panels. These fictional liveries imply no official sponsorship. The [menu artwork](../public/art/turini.webp) is a separate illustration.

Edit the colors and graph motifs in `livery.py`. The hood and intake highlight a shortest path, a spanning tree or a closed Euler tour. The door lettering is counter-reflected on the opposite flank. Inkscape rasterizes the SVG at build time. Blender embeds one 2048 × 2048 sRGB PNG per vehicle. In the UV Editor, choose the packed image named `Relate Neo4j` followed by the car number and inspect the `Vinyl` UV layer. Keep text clear of the arches, the lamp pods and the rear wing. Match the names, order and swatches in [ui.js](../src/ui.js).

## Game bindings

Blender uses +Y forward and +Z up. The glTF exports use −Z forward and +Y up. All distances are in metres. The origin is at road level midway between the axles. The `Body` node preserves each model's ride height. `WheelFL`, `WheelFR`, `WheelRL` and `WheelRR` pivot at their respective hubs, each 0.338 m above the road. Use YXZ Euler order with negative X rotation for forward travel and positive Y rotation for left steering. Increase the emissive intensity of `Brake` during braking.

The shared bindings are recorded in [ADR 0011](../docs/adr/ADR/0011.md). [ADR 0016](../docs/adr/ADR/0016.md) covers glazing, livery packing, budgets and browser checks. Inspect the car in the garage, including both doors at full zoom, then check the rear graphics in a race.
