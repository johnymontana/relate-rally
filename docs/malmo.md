# Malmö Harbour

The default Quick Race follows Skeppsbron beside Malmö Centralstation, Neptunigatan past Malmö Live, Nordenskiöldsgatan past Orkanen and STUDIO, Tyfongatan, Klaffbron, Stora Varvsgatan, Einar Hansens esplanad and Lilla Varvsgatan. Turning Torso stands to the right near the finish. Open Stage information for the harbour map. Gold footprints have custom models.

## What the data supports

The [route](../src/geo/malmo.json) retains ordered OpenStreetMap centreline vertices and signed way IDs. A negative ID means reverse traversal. Both roundabouts follow the mapped arcs. The road measures 2,289.6 m along the source line and 2,279.5 m after the game's normal resampling and smoothing. For the 850 resampled points, the distance to the closest mapped centreline segment is 0.18 m at the 95th percentile and 0.99 m at maximum. This measures agreement with OSM, whose accuracy on the ground may vary. A bridge on Skeppsbron restricts ordinary motor traffic. This is a closed event in the game.

The [city extract](../public/malmo/city.json.gz) includes the route, 674 building footprints, roads represented by the spaces between pavements, cycle paths, water boundaries, park polygons, crossings and vegetation. Coordinates use the origin in longitude and latitude and metres east and south. The first 375 m around the line supply the general street scene. Map coverage ends beyond that corridor. No field survey was performed. The model uses level ground, a 7.2 m racing surface, estimated side-road widths, inferred heights where missing and artistic materials. Furniture, plantings, barriers, the oversized Neo4j signs and the menu illustration are creative additions. The office is in STUDIO, the same building as Story Hotel.

[Proposed ADR 0053](adr/ADR/0053.md) keeps the course independent of the Turini pack. The preparation script runs [the existing spatially-relate geometry join](adr/ADR/0021.md) over 24 consecutive sections of the smoothed driving line. It finds 110 buildings within 100 m. The nearest wall of STUDIO is approximately 11.2 m away. These are horizontal distances. Landmark visibility also depends on the approach and camera.

## Refresh from source

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The map API extract retrieved 26 December 2026 had SHA-256 `626960b27674482785dbb50adffff0505a89d97964e0e93540ba4d1d846bf600`. The live response can change. The game ships the derived geometry and a download in [Malmö credits](../public/malmo/credits.html). The web and standalone builds run without an OSM request.

Run from the repository root with Python 3.12, Shapely 2.2 and the locked npm dependencies. These are offline preparation steps after downloading the map. The Python step still reads OSM XML to build scene geometry. The 0.5.0 [XML importer](https://github.com/johnymontana/spatially-relate/issues/244) targets graph imports. The Node step uses the local geometry module for building distances.

```sh
curl --fail 'https://api.openstreetmap.org/api/0.6/map?bbox=12.972,55.601,13.008,55.623' -o malmo.osm
python scripts/malmo.py malmo.osm > city-source.json
node scripts/malmo.mjs city-source.json
node --test tests/malmo.test.js src/drive.test.js
```

Review changes to OSM IDs, connections, access, the north-side arc of the final roundabout, quay geometry and model anchors before accepting a new snapshot. Keep the XML and intermediate JSON outside version control. The tests check paved coverage at each driving sample and independently repeat the landmark join across a single whole route.

## Rebuild the artwork

The nine GLBs use metres, east along X and south along Z. [Scene anchors](../src/malmo.js) place them without additional rotation. The [Blender sources](../art/malmo) list footprint IDs, photo references and requirements. Textures are embedded. No reference photos ship with the models. Use Blender 4.3, Pillow, NumPy, Inkscape, DejaVu Sans Bold and URW Base 35. Run the station generator with Python and the other scripts inside Blender.

```sh
python art/malmo/station.py
for asset in skyline story orkanen lighthouse
do
  blender -b --factory-startup --python-exit-code 1 --python "art/malmo/$asset.py"
done
```

In chase view, check the station and Börshus at the start, Posthuset and the inner lighthouse approaching the first left, Malmö Live on Neptunigatan, the Neo4j signs near 735–785 m, the mint-green trusses around 890–925 m and Turning Torso on the final straight. Inspect the bridge opening in hood view and the stage diagram on a narrow screen. Run both distributions' [browser checks](../README.md#code-and-checks).
