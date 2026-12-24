# Relate rally cars

[ADR 0011](../docs/adr/ADR/0011.md) explains the shared wheel pivots, model coordinates and brake material that the garage and race depend on.

Open `relate-07.blend` in Blender 4.3 or newer for the base car. The procedural source in `build.py` generates the base hatchback and two equipment variants on the same 2.55 m wheelbase. Each model uses five rigid assemblies and 22 material draws. The tinted windows are opaque. These are exterior models for chase, overhead and garage cameras.

| Model | Equipment | Triangles | glTF file |
| --- | --- | ---: | --- |
| 07 | Gravel tires, white multi-spoke wheels, double-element wing | 59,399 | `relate-07.glb` |
| Alpine 21 | Raised body, four auxiliary lights, gold wheels, rain light | 62,574 | `relate-alpine.glb` |
| Tarmac 33 | Lowered body, semi-slicks, deep splitter, triple exhaust | 61,698 | `relate-tarmac.glb` |

## Rebuild

Run the commands from the project root. Each command updates one model in `public/cars/`. The `save` option also saves its Blender scene in `art/`, replacing the previous file of the same name. Pass `render` after the other options to produce three studio inspection views.

```sh
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- save
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- alpine
blender -b --factory-startup --python-exit-code 1 --python art/build.py -- tarmac
node art/cars.test.js
```

The original exports used Blender 4.3.2 and the URW Base 35 fonts Nimbus Sans Bold Italic and Nimbus Sans Narrow Bold Oblique. Debian provides both in `fonts-urw-base35`. Update the font paths in the script on other systems. Letters are converted to geometry during generation.

## Game bindings

Blender uses +Y forward and +Z up. The glTF exports use −Z forward and +Y up. All distances are in metres. The origin is at road level midway between the axles. The `Body` node preserves each model's ride height. `WheelFL`, `WheelFR`, `WheelRL` and `WheelRR` pivot at their respective hubs, each 0.338 m above the road. Use YXZ Euler order with negative X rotation for forward travel and positive Y rotation for left steering. Increase the emissive intensity of `Brake` during braking.

`Paint`, `Accent` and `Graphite` control the body colors. `Trim` is independent of the stripe color. The rim and tire shaders use vertex colors. The game only needs the GLB files.
