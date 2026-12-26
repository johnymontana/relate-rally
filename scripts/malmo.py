"""Compile a bounded OpenStreetMap XML map. Run from repo root, see docs/malmo.md."""
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from shapely import LineString, Point, Polygon, union_all, line_merge, MultiLineString

# Ordered OSM ways. Negative means traverse from last node to first.
CHAIN = [
    -28290416, -28290415, -139667341, -166514567, -136758082, -1281927625,
    136758091, 159843159, 140312300, 89295956, 89295967, 119663110,
    249172731, 1547773109, 1547773110, -10475706, -1547773111, -10608574,
    -119661508, 473654932, 119661506, 694481748, 694481749, 694481751,
    95251956, 804130196, 227459239, 229110764, 155329234, 119969230, 24557246,
]
MODELS = {330653386:'station', 52243653:'posthuset', 52201121:'borshus', 52200890:'orkanen', 334279388:'story',
          332179782:'live', 30926877:'torso'}

def tags(element):
    return {t.get('k'): t.get('v') for t in element.findall('tag')}

def number(t, key):
    try:
        return float(t[key].removesuffix(' m'))
    except (KeyError, ValueError):
        return None

osm = ET.parse(sys.argv[1])
nodes = {n.get('id'): (float(n.get('lon')), float(n.get('lat'))) for n in osm.findall('node')}
ways = {int(w.get('id')): ([n.get('ref') for n in w.findall('nd')], tags(w))
        for w in osm.findall('way')}
chain, streets = [], []
for i in CHAIN:
    refs, t = ways[abs(i)]
    assert i > 0 or t.get('oneway') != 'yes'
    if i < 0:
        refs = refs[::-1]
    if i == 119969230:  # Turn left around the north side of the traffic island.
        start = refs.index(chain[-1])
        refs = refs[start:-1] + refs[:refs.index(ways[24557246][0][0])+1]
    assert not chain or refs[0] == chain[-1], (i, refs[0])
    if t.get('name') and (not streets or streets[-1][1] != t['name']):
        streets.append((max(0, len(chain)-1), t['name']))
    chain.extend(refs[1:] if chain else refs)
route = [nodes[n] for n in chain]
Path('src/geo/malmo.json').write_text(json.dumps(dict(route=route, streets=streets, ways=CHAIN))+'\n')

lon, lat = route[0]
sx = math.cos(math.radians(lat)) * 111320
def xy(n):
    x, y = nodes[n]
    return (round((x-lon)*sx, 2), round((lat-y)*111132, 2))

line = LineString(list(map(xy,chain)))
area = line.buffer(375)
def rings(poly):
    return [[[round(x,2), round(y,2)] for x,y in r.coords[:-1]]
            for r in (poly.exterior, *poly.interiors)]

def polygons(shape):
    if shape.is_empty:
        return []
    if shape.geom_type == 'Polygon':
        return [rings(shape)] if shape.area > .5 else []
    return [p for part in getattr(shape, 'geoms', []) for p in polygons(part)]

def combine(group):
    return union_all(group).intersection(area).simplify(.09)

water, parks, roads, bikes, bridges, coast = [], [], [], [], [], []
buildings, trees, crossings, signals, ships, racks = [], [], [], [], [], []
def building(key, poly, t):
    if poly.geom_type != 'Polygon' or poly.area < 18 or not poly.intersects(area):
        return
    outer, *holes = rings(poly)
    buildings.append(dict(id=str(key), ring=outer, holes=holes, kind=t['building'],
                          levels=number(t,'building:levels'), height=number(t,'height'),
                          name=t.get('name'), model=MODELS.get(key)))

def planted(t):
    return (t.get('landuse') in ('grass','meadow','flowerbed','forest')
            or t.get('leisure') in ('park','garden')
            or t.get('natural') in ('grassland','shrubbery','shrub'))
# Join relation members by shared endpoints, preserving islands in the canals.
for r in osm.findall('relation'):
    t = tags(r)
    if t.get('type') != 'multipolygon' or not ('building' in t or 'water' in t or planted(t)):
        continue
    if r.get('id') == '1992392': # pond included in torso.glb
        continue
    def loops(role):
        parts = [list(map(xy, ways[int(m.get('ref'))][0])) for m in r.findall('member')
                 if m.get('role') == role and int(m.get('ref')) in ways]
        merged = line_merge(MultiLineString(parts))
        lines = [merged] if merged.geom_type == 'LineString' else merged.geoms
        return union_all([Polygon(a).buffer(0) for a in lines if a.is_closed])
    shape = loops('outer').difference(loops('inner'))
    if 'water' in t:
        water.append(shape)
    elif 'building' in t:
        building('r'+r.get('id'), shape, t)
    else:
        parks.append(shape)

for i, (refs,t) in ways.items():
    path = LineString(list(map(xy,refs)))
    if t.get('natural') == 'coastline':
        coast.append(path)
    if not path.intersects(area) or int(t.get('layer','0').split(';')[0]) < 0:
        continue
    if path.is_closed and len(refs)>3:
        poly = Polygon(path).buffer(0)
        if t.get('natural') == 'water':
            water.append(poly)
        if planted(t):
            parks.append(poly)
        if t.get('amenity') == 'bicycle_parking' and 6 < poly.centroid.distance(line) < 32:
            rect = poly.minimum_rotated_rectangle.exterior.coords
            a,b,c = rect[:3]
            if math.dist(a,b) < math.dist(b,c):
                a,b = c,b
            racks.append([*poly.centroid.coords[0], math.dist(a,b), math.atan2(b[1]-a[1],b[0]-a[0])])
        kind = t.get('building')
        if kind in ('boat','houseboat','ship'):
            rect = poly.minimum_rotated_rectangle.exterior.coords
            a,b,c = rect[:3]
            if math.dist(a,b) < math.dist(b,c):
                a,b,c = c,b,a
            ships.append([*poly.centroid.coords[0], math.dist(a,b), math.dist(b,c), math.atan2(b[1]-a[1],b[0]-a[0])])
        elif (kind and kind not in ('no','roof','bridge','skybridge') and i!=1435064303
              and poly.area > 18 and poly.geom_type == 'Polygon'):
            building(i,poly,t)
    if t.get('natural') == 'tree_row' and path.distance(line) < 125:
        for j in range(math.ceil(path.length / 7)):
            point = path.interpolate(j * 7)
            if point.distance(line) > 5.2:
                trees.append([round(v, 2) for v in point.coords[0]])
    highway = t.get('highway')
    if highway == 'cycleway':
        bikes.append(path.buffer(1.38, quad_segs=2))
    if highway not in ('primary','secondary','tertiary','residential','unclassified','living_street',
                       'tertiary_link','secondary_link','service','busway') or t.get('tunnel')=='yes':
        continue
    explicit = number(t,'width')
    width = explicit/2 if explicit else (2.3 if highway=='service' else 3.5)
    if t.get('bridge'):
        bridges.append(path.buffer(9,cap_style='square'))
    roads.append(path.buffer(width,quad_segs=3))

# Open coastline wrapping the head of the harbour at Klaffbron.
for piece in line_merge(MultiLineString(coast)).geoms:
    if piece.distance(line) < 10:
        water.append(Polygon([*piece.coords, (piece.coords[-1][0],-1600),
                              (piece.coords[0][0],-1600)]).buffer(0))

for n in osm.findall('node'):
    t = tags(n)
    ref = n.get('id')
    p = xy(ref)
    if t.get('natural')=='tree' and 4.8 < line.distance(Point(p)) < 160:
        trees.append(p)
    if t.get('building')=='lighthouse':
        lighthouse = p
    if ref in chain and t.get('highway') in ('crossing','traffic_signals'):
        (signals if t['highway']=='traffic_signals' else crossings).append(p)

paving = combine(roads+[line.buffer(4.25)])
wet = combine(water)
land = area.difference(wet).union(combine(bridges))
walk = land.difference(paving).simplify(.09)
data = dict(origin=route[0], racks=racks, buildings=buildings, trees=trees, signals=signals,
            crossings=crossings, ships=ships, lighthouse=lighthouse,
            ground=polygons(land), walks=polygons(walk),
            grass=polygons(combine(parks).intersection(walk).difference(combine(bikes))),
            cycles=polygons(combine(bikes).intersection(walk)))
json.dump(data, sys.stdout)
