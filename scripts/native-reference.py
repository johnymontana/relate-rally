"""Independently measure the reviewed M70 footprint fixture in native GEOS."""
import json
import math
import sys
from pathlib import Path
import shapely
from shapely import LineString, Polygon
from shapely.affinity import scale

def metric(geom):
    return scale(geom, xfact=111498*math.cos(math.radians(43.978)), yfact=111112, origin=(7.39,43.978))

lines = json.loads(Path(sys.argv[1]).read_text())
pack = json.loads(Path('src/geo/m70.json').read_text())
rings = {b['id']: metric(Polygon(b['ring'])) for b in pack['buildings']}
pairs = []
for row in lines:
    line = metric(LineString(row['coordinates']))
    for key, poly in sorted(rings.items()):
        distance = line.distance(poly)
        if distance <= 100:
            pairs.append([int(row['id']), key, round(distance, 4)])
print(json.dumps({'geos': shapely.geos_version_string, 'pairs': pairs}, ensure_ascii=False))
