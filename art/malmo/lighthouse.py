"""blender -b --factory-startup --python-exit-code 1 --python art/malmo/lighthouse.py

Malmö inre fyr, 20.2 m octagonal iron tower at OSM node 1648892441.
Reference https://sv.wikipedia.org/wiki/Malmö_inre_fyr and
https://commons.wikimedia.org/wiki/File:MalmöInreEsbjHillberg.jpg
Profile, materials and metalwork estimated from historical views.
"""
from math import cos, sin, pi
from pathlib import Path
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)

cream = "f4f0de"
red = "c01b20"
grit = "87735b"
stone = "ccaf80"
ochre = "e4b965"
dark = "2a2727"
glass = "4b5e71"
verts, faces, colors = [], [], []


def ring(count=8):
    return [complex(cos(i*pi/count), sin(i*pi/count)) for i in range(1, 2*count, 2)]


def panel(points, paint):
    start = len(verts)
    verts.extend((xy.real, xy.imag, h) for xy, h in points)
    faces.append(range(start, start + len(points)))
    colors.append(paint)


def band(z, h, r, top, paint, count=8, origin=0):
    path = ring(count)
    for a, b in zip(path, path[1:] + path[:1]):
        panel([(origin + a*r, z), (origin + b*r, z), (origin + b*top, h), (origin + a*top, h)], paint)


# Granite foot, ochre brick pedestal, weathered cast-iron collar and taper.
profile = [
    (-.6, 2.35, grit), (.36, 2.35, grit), (.42, 2.38, stone), (.53, 2.25, stone),
    (.71, 2.16, ochre), (3.43, 1.99, ochre), (3.48, 2.02, stone),
    (3.54, 1.99, stone), (4.17, 1.96, ochre), (4.22, 2, grit),
    (4.32, 2, stone), (4.36, 1.92, stone), (4.7, 1.92, ochre),
    (4.83, 2.09, grit), (4.95, 2.09, stone), (5.04, 1.76, stone),
    (5.49, 1.59, grit), (5.54, 1.64, stone), (5.65, 1.55, stone),
    (7.86, 1.46, cream), (8.94, 1.414, red),
    (12.2, 1.271, cream), (13.28, 1.222, red), (15.48, 1.13, cream),
    (15.53, 1.17, grit), (15.61, 1.17, cream), (15.65, 1.13, cream),
    (16.56, 1.13, cream), (16.72, 1.72, grit), (16.84, 1.72, cream),
    (16.84, 1.02, cream), (17.85, 1.02, cream), (17.92, 1.08, cream),
    (18, .98, dark), (19.12, .98, glass), (19.16, 1.17, dark),
    (19.24, 1.15, red), (19.28, .94, red),
]
for (z, a, _), (h, b, paint) in zip(profile, profile[1:]):
    band(z, h, a, b, paint)

# Door and paired slit windows on alternate panels.
def pane(out, r, x, width, z, h, paint):
    a = out*(r + (x - width/2)*1j)
    b = out*(r + (x + width/2)*1j)
    panel([(a, z), (b, z), (b, h), (a, h)], paint)


pane(-1j, 2, 0, 1.02, .58, 2.85, stone)
pane(-1j, 2.02, 0, .82, .58, 2.72, dark)
for d in [1, -1, 1j, -1j]:
    for z, height in [(5.89, .87), (10.41, .81), (14.69, .62)]:
        r = (1.55 - (z - 5.65)*.043) * cos(pi/8) + .022
        for x in [-.185, .185]:
            pane(d, r, x, .212, z, z + height, dark)
            for i in range(1, 5):
                y = z + height*i/5
                pane(d, r + .01, x, .212, y, y + .022, cream)

# Gallery brackets, lantern mullions, gallery and quay railings.
for d in ring():
    for z, r, h, top in [(15.8, 1.1, 16.36, 1.38), (16.36, 1.38, 16.65, 1.7)]:
        for offset in (-.05j, .05j):
            panel([(d*(r + offset), z), (d*(top + offset), h),
                   (d*(top + offset), h + .11), (d*(r + offset), z + .11)], cream)
    band(17.96, 19.18, .04, .04, dark, 5, d*.98)
for r, z, h, count in [(1.63, 16.83, 17.79, 24), (6.04, .02, 1.04, 32)]:
    path = ring(count)
    for a, b in zip(path, path[1:] + path[:1]):
        if r > 2 and a.real < -.85 and a.imag < 0:
            continue
        band(z, h, .028, .028, cream, 5, r*a)
        for y in ((h, z + .43) if r > 2 else (h,)):
            panel([(a*r, y), (b*r, y), (b*r, y + .045), (a*r, y + .045)], cream)

# Curved dome and finial. The decommissioned lantern stays dark.
for z, radius in [(19.26, .94), (20.51, .18)]:
    count = 5 if radius > .3 else 3
    for i in range(count):
        a, b = i*pi/(2*count), (i + 1)*pi/(2*count)
        band(z + radius*sin(a), z + radius*sin(b), radius*cos(a), radius*cos(b), red, 16)
band(20.04, 20.51, .13, .06, red)
band(20.51, 21.16, .048, .01, dark)

mesh = bpy.data.meshes.new("Malmö inre fyr")
mesh.from_pydata(verts, [], faces)
mesh.update()
# One draw call, with paint colours stored on the face corners.
attr = mesh.color_attributes.new(name="Paint", type="BYTE_COLOR", domain="CORNER")
for poly, paint in zip(mesh.polygons, colors):
    rgb = [channel / 255 for channel in bytes.fromhex(paint)]
    for loop in poly.loop_indices:
        attr.data[loop].color_srgb = (*rgb, 1)
mat = bpy.data.materials.new("Painted iron")
mat.use_nodes = True
tree = mat.node_tree
color = tree.nodes.new("ShaderNodeVertexColor")
color.layer_name = "Paint"
tree.links.new(color.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
mesh.materials.append(mat)
bpy.context.collection.objects.link(bpy.data.objects.new(mesh.name, mesh))
target = Path(__file__).resolve().parents[2] / "public/malmo/lighthouse.glb"
target.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", export_yup=True)
