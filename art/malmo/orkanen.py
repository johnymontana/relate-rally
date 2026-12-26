"""Rebuild with Blender 4.3, NumPy, Pillow and DejaVu Sans Bold.
blender -b --factory-startup --python-exit-code 1 --python art/malmo/orkanen.py

Orkanen, Malmö universitet. Local grid from © OpenStreetMap contributors,
ODbL way 52200890. Origin 12.995411 E, 55.6107909 N. Visual references
https://commons.wikimedia.org/wiki/Category:Orkanen,_Malmö
(Orkanen-2, Orkanen-3, Orkanen Malmö högskola 2021). Folds, windows,
awning, university sign and bicycles are artistic approximations.
"""

from math import cos, pi, sin, radians
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFont

bpy.ops.wm.read_factory_settings(use_empty=True)
rng = Random(52200890)
atlas = Image.new("RGB", (1024, 1024))
draw = ImageDraw.Draw(atlas)
# Patinated glazing, exposed patch fittings, and dark panel seams.
noise = np.random.default_rng(47)
salt = noise.normal(0, 7, (1, 1024)) + noise.normal(0, 5, (256, 1024))
salt += noise.normal(0, 6, (1, 16)).repeat(64, axis=1)
atlas.paste(Image.fromarray(np.uint8(salt[..., None] + [137, 175, 176])))
for x in range(0, 1024, 64):
    draw.line((x, 0, x, 255), "#5b7c80", 2)
    draw.line((x+2, 0, x+2, 255), "#c6dbd7", 2)
    for y in [16, 127, 240]:
        for cx in [x+5, x+58]:
            draw.ellipse((cx-2, y-3, cx+2, y+3), "#364145")
            draw.ellipse((cx-1, y-2, cx+1, y), "#d8dfed")

# Sky gradients over a receding ceiling and reflected rooflines.
for row in range(3):
    y = 256 + row*192
    for dy in range(192):
        draw.line((0, y+dy, 1024, y+dy), (67+dy//4, 91+dy//5, 117+dy//7))
    for x in range(0, 1024, 16):
        draw.line((x, y, x+32, y+47), "#73818c")
    for x in range(0, 1024, 128):
        draw.rectangle((x+19, y+16, x+76, y+17), "#b4c1cd")
        draw.rectangle((x+59, y+37, x+104, y+38), "#83929d")
        if row != 2:
            h = rng.randint(72, 142) + row*48
            draw.rectangle((x, y+h, x+127, y+194), "#2d3b44")
            for dy in range(h+8, 182, 22):
                for dx in range(8, 110, 23):
                    draw.rectangle((x+dx, y+dy, x+dx+12, y+dy+12), rng.choice(["#455a65","#55656a","#3d4751"]))
        if x % 384 == 0:
            draw.rectangle((x, y, x+18, y+191), "#343e4d")
            draw.rectangle((x+2, y, x+15, y+191), "#819099")
        draw.line((x, y, x, y+191), "#202a31", 3)
        draw.line((x+2, y, x+2, y+191), "#a9bcc9", 1)

draw.rectangle((0, 832, 1024, 1024), "#d8d8d2")
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 73)
draw.text((487, 927), "MALMÖ UNIVERSITET", "#13161c", font=font, anchor="mm")


def material(name, rgb, metal, rough, image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    shader = tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    if image:
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    return mat


with TemporaryDirectory() as folder:
    path = Path(folder) / "facade.jpg"
    atlas.save(path, quality=92)
    image = bpy.data.images.load(str(path))
    image.pack()
    patina = material("Patinated panels", (1, 1, 1), .37, .36, image)
    glass = material("Library glazing", (1, 1, 1), .45, .105, image)
shell = material("Underpass", (.48, .46, .44), .04, .68)
black = material("Anthracite", (.027, .032, .038), .42, .49)
blue = material("Flag blue", (.008, .13, .39), 0, .79)
yellow = material("Flag gold", (.99, .56, .014), 0, .79)
vertices, faces, materials, coords = [], [], [], []


def face(mat, corners, uv=None):
    start = len(vertices)
    vertices.extend((p.real, p.imag, z) for p, z in corners)
    faces.append(range(start, len(vertices)))
    materials.append(mat)
    coords.extend(uv or [(0, 0)] * len(corners))


def wall(mat, a, b, z, h, tile=(0, 0, 1, 1)):
    u, v, w, t = tile
    uv = [(x / 1024, 1 - y / 1024) for x, y in [(u,t), (w,t), (w,v), (u,v)]]
    face(mat, [(a, z), (b, z), (b, h), (a, h)], uv)


def slab(mat, path, z, h):
    face(mat, [(p, h) for p in path])
    face(mat, [(p, z) for p in reversed(path)])
    for a, b in zip(path, path[1:] + path[:1]):
        wall(mat, a, b, z, h)


def post(mat, p, z, h, r):
    slab(mat, [p + r*d for d in (-1-1j, 1-1j, 1+1j, -1+1j)], z, h)


def strip(a, b, z, h, level):
    row = min(2, level)
    v = 257 + row*192
    count = max(1, round(abs(b-a) / 5.5))
    for i in range(count):
        p, q = a + (b-a)*i/count, a + (b-a)*(i+1)/count
        u = rng.choice([1, 513])
        wall(glass, p, q, z, h, (u, v, u+510, v+189))
        wall(black, p, q, z-.06, z)
        wall(black, p, q, h, h+.06)


def curtain(a, b, level, inset, end=False):
    z, h = [4.55, 8.61, 12.67, 16.73, 22.12][level:level+2]
    u = round(abs(b-a)*50)
    middle = z + 1.13 + inset
    top = h - (.64 if level < 3 else 1.29)
    for lo, hi in [(z, middle-.06), (top+.06, h)]:
        wall(patina, a, b, lo, hi, (0, 2, u, 253))
    if end:
        for p, q in [(0, .14), (.86, 1)]:
            wall(patina, a + (b-a)*p, a + (b-a)*q, middle-.06, top+.06,
                 (u*p, 2, u*q, 253))
        a, b = a + (b-a)*.14, a + (b-a)*.86
    strip(a, b, middle, top, level)


# The street wall folds along the 145 m frontage, unlike the flat quay wall.
west = [complex(-28.77 + 1.35*(i%2), 72.47 - i*14.494) for i in range(11)]
east = [complex(28.77, -72.47 + i*14.494) for i in range(11)]
outline = west + east
slab(shell, outline, 4.38, 4.55)
slab(black, outline, 22.12, 22.36)
slab(black, [-15-59j, 20-59j, 20+59j, -15+59j], 22.36, 23.32)
for side in [west, east]:
    for i, (a, b) in enumerate(zip(side, side[1:])):
        for level in range(4):
            curtain(a, b, level, (i + level*2) % 3 * .23)
for a, b in [(west[-1], east[0]), (east[-1], west[0])]:
    for i in range(9):
        p, q = a+(b-a)*i/9, a+(b-a)*(i+1)/9
        for level in range(4):
            curtain(p, q, level, .14, end=True)

base = [-23.5-72.47j, 28.77-72.47j, 28.77+72.47j, -23.5+72.47j]
slab(shell, base, -.5, 4.38)
for a, b in zip(base, base[1:] + base[:1]):
    count = round(abs(b-a)/8)
    step = (b-a)/count
    for i in range(count):
        p = a + step*(i+.13) - .008j*step
        strip(p, p+step*.74, .12, 3.68, 0)
for i in range(13):
    post(shell, -26.47+1j*(i-6)*11.95, -.5, 4.39, .23)
slab(shell, [-31-9j, -25-9j, -25+9j, -31+9j], 4.17, 4.76)
wall(patina, -31.05+7j, -31.05-7j, 3.85, 5.16, (9, 866, 998, 978))

# Repeated bicycle stands and wheels beneath the awning.
for i in range(-24, 25):
    if abs(i) < 5:
        continue
    y = i*2.7
    for x in (-29.3, -28.55):
        post(black, complex(x, y), 0, .81, .026)
    slab(black, [complex(x, y+d) for x,d in [(-29.3,-.026),(-28.55,-.026),(-28.55,.026),(-29.3,.026)]], .78, .84)
    if i % 4 == 0:
        continue
    for x in (-29.44, -28.26):
        for j in range(16):
            a, b = j*pi/8, (j+1)*pi/8
            face(black, [(complex(x+r*cos(t), y+.14), .36+r*sin(t))
                         for t,r in [(a,.36), (b,.36), (b,.314), (a,.314)]])
    for x1, x2, h in [(-29.44,-28.75,.4), (-29,-28.55,.83),
                      (-29.12,-28.86,.89), (-28.65,-28.42,1.14)]:
        wall(black, complex(x1, y+.14), complex(x2, y+.14), h, h+.057)
    for x1,x2,z,h in [(-29.44,-28.99,.36,.86),(-28.26,-28.55,.36,1.18),
                      (-28.99,-28.75,.86,.42),(-28.75,-28.55,.42,.85)]:
        face(
            black, [(complex(x1,y+.14), z), (complex(x2,y+.14), h),
                    (complex(x2+.068,y+.14), h), (complex(x1+.068,y+.14), z)])

# Swedish flag at the entrance.
post(shell, -32-4j, 0, 11, .062)
for i in range(16):
    a = -32 - sin(i*.6)*.24 + 1j*(-4 + i*.25)
    b = -32 - sin((i+1)*.6)*.24 + 1j*(-4 + (i+1)*.25)
    for z, h in [(8.1, 9.1), (9.1, 9.6), (9.6, 10.6)]:
        wall(yellow if 5 <= i < 7 or z == 9.1 else blue, a, b, z, h)

mesh = bpy.data.meshes.new("Orkanen")
mesh.from_pydata(vertices, [], faces)
mesh.update()
for mat in [glass, patina, shell, black, blue, yellow]:
    mesh.materials.append(mat)
for poly, mat in zip(mesh.polygons, materials):
    poly.material_index = mesh.materials.find(mat.name)
uv = mesh.uv_layers.new()
for loop, coord in zip(uv.data, coords):
    loop.uv = coord
obj = bpy.data.objects.new("Orkanen", mesh)
obj.rotation_euler.z = radians(8.62)
bpy.context.collection.objects.link(obj)
target = Path(__file__).resolve().parents[2] / "public/malmo/orkanen.glb"
target.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", export_yup=True)
