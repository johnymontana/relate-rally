"""Rebuild the local pilot extract from the three pinned IGN inputs in docs/m70.md."""
import json
import struct
import sys
from pathlib import Path

root = Path(sys.argv[1])
bounds = [7.3888, 43.9761, 7.3944, 43.9783]
roads = json.loads((root / 'bdturini').read_bytes())['features']
widths = {r['properties']['largeur_de_chaussee'] for r in roads
          if r['properties']['cpx_numero'] == 'M70'
          and r['properties']['nature'] == 'Route à 1 chaussée'}
assert widths == {5.5}, 'Recheck the source match before updating the M70 profile'

# Manual review against the summit orthophoto. Keep IGN footprints as the
# single source of mesh geometry. The small east extension has its own ID.
buildings = []
for item in json.loads((root / 'bdbuild').read_bytes())['features']:
    p = item['properties']
    coords = item['geometry']['coordinates']
    x, y = coords[0][0][0][:2]
    if not (bounds[0] <= x <= bounds[2] and bounds[1] <= y <= bounds[3]):
        continue
    assert len(coords) == len(coords[0]) == 1
    building = dict(id=p['cleabs'], height=p['hauteur'],
                    ring=[[round(x, 7), round(y, 7)] for x, y, *_ in coords[0][0][:-1]])
    if p['cleabs'] == 'BATIMENT0000000328055978':
        # Overture Places 2026-12-16.0, Meta. No contact or personal fields.
        building['place'] = dict(id='fd126244-8822-4d46-a871-2fe7c182c9e8',
                                 name='Hôtel-Restaurant Les Chamois Col de Turini',
                                 category='restaurant', point=[7.391271, 43.977912])
    buildings.append(building)
assert len(buildings) == 8 and sum('place' in b for b in buildings) == 1

# 8x8 source pixels per ~4 m cell. A median suppresses isolated tall pixels.
# Save height above ground in whole metres. Exclude buildings at runtime.
grid = struct.unpack('<' + str(896*488) + 'f', (root / 'summit').read_bytes())
rows = []
for y in range(0, 488, 8):
    row = ''
    for x in range(0, 896, 8):
        values = [grid[(y+j)*896+x+i] for j in range(8) for i in range(8)]
        assert all(-1 <= v <= 80 for v in values)
        row += '0123456789abcdefghijklmnopqrstuvwxyz'[max(0, min(35, round(sorted(values)[32])))]
    rows.append(row)

data = dict(version=1, sourceDate='2026-12-24', bounds=bounds, width=widths.pop(),
            ways=[559244611, 1040749070, 1040749069],
            buildings=sorted(buildings, key=lambda b: b['id']), heights=rows)
Path('src/geo/m70.json').write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
