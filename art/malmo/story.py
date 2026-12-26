"""STUDIO, Tyfonen 1. Run from the root with Blender 4.3, Pillow, NumPy,
Inkscape and URW Base 35 installed:

blender -b --factory-startup --python-exit-code 1 --python art/malmo/story.py

Metres east and north of (12.99518925, 55.61184495). © OpenStreetMap contributors (ODbL), ways
334279386/7 give the two building parts. Compare the bend at the hotel,
window cadence, roof and colours with https://commons.wikimedia.org/wiki/
Category:Studio_Malmö (Studio building Malmö 2, Studio Tyfonen 1, STUDIO
Malmö 36673775536 and Torrdockan Malmö österut 2021). No photographs
embedded. Heights, interiors and details are estimates, Neo4j is race art.
"""

from math import ceil, pi, sin, cos
from pathlib import Path
from random import Random
from subprocess import run
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

root = Path(__file__).resolve().parents[2]
rng = Random(1435064303)
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, grey, roughness, metal=0, bitmap=None, light=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    tree = mat.node_tree
    bsdf = tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (grey, grey, grey, 1)
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = roughness
    if bitmap:
        image = tree.nodes.new("ShaderNodeTexImage")
        image.image = bpy.data.images.load(str(bitmap))
        image.image.pack()
        tree.links.new(image.outputs["Color"], bsdf.inputs["Base Color"])
        if light:
            tree.links.new(image.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = light
    return mat


def masonry():
    # Tile of staggered blue-black clinker bricks and recessed mortar joints.
    random = np.random.default_rng(73)
    sand = random.normal(0, 5, (512, 512))
    row, col = np.indices(sand.shape)
    col += (row // 8 % 2) * 16
    variation = random.normal(0, 8, (64, 16))[row // 8, col // 32 % 16]
    mortar = (row % 8 == 0) | (col % 32 == 0)
    value = sand + np.where(mortar, 18, variation)
    return Image.fromarray((value[..., None] + [49, 49, 52]).clip(0, 255).astype("uint8"))


def glazing():
    # Recessed shop fronts, meeting rooms and bedrooms share one texture.
    atlas = Image.new("RGB", (1024, 1024))
    for n in range(16):
        ground = n >= 12
        office = n < 8
        base = Image.new("RGB", (256, 256), "#293035" if ground else "#383632")
        draw = ImageDraw.Draw(base)
        draw.rectangle((0, 0, 256, 80), "#777168")
        for x in range(0, 256, 32):
            draw.line((x, 0, 100 + x // 4, 80), "#58544d", 2)
        if office:
            for y in (23, 53):
                for x in (60, 170):
                    draw.rectangle((x, y, x + 63, y + 4), "#f9efe3")
            draw.rectangle((0, 0, 255, (n % 4) * 23), "#aaa89f")
        if ground:
            for x in range(12, 256, 48):
                draw.rectangle((x, 83, x + 39, 166), "#976c49")
                draw.line((x, 127, x + 39, 127), "#38271c", 4)
                draw.line((x, 1, x, 75), "#141318", 2)
                draw.ellipse((x - 6, 69, x + 6, 81), "#ffce87")
            for x in range(30, 250, 100):
                draw.rectangle((x - 9, 161, x + 42, 167), "#211c18")
                draw.rectangle((x + 14, 167, x + 18, 215), "#151517")
                draw.rectangle((x, 149, x + 8, 161), "#598659")
        if not office and not ground:
            for x in range(0, rng.randint(24, 184), 4):
                draw.rectangle((x, 0, x + 3, 255), rng.choice(["#999289", "#bcb5a9", "#817e79"]))
            draw.rectangle((201, 0, 222, 256), "#48433f")
            draw.rectangle((222, 0, 256, 256), "#9a968f")
        # Diffuse interior is overlaid with sky bleed and distant silhouettes.
        # The polished glTF material adds the moving reflection at run time.
        sky = Image.new("RGB", base.size, rng.choice(["#7799bf", "#8baac0", "#91a8be"]))
        reflection = ImageDraw.Draw(sky)
        for x in range(0, 256, 48):
            height = rng.randint(104, 197) if ground else rng.randint(244, 388)
            if height < 256:
                reflection.rectangle((x, height, x + 48, 256), "#233848")
        pane = Image.blend(base, sky, 0.35 if ground else 0.47 + 0.11 * (n % 4))
        draw = ImageDraw.Draw(pane)
        draw.line((1, 256, 1, 0, 256, 0), "#222931", 8)
        draw.line((255, 0, 255, 255, 0, 255), "#89969d", 5)
        if n % 3 == 0:
            draw.line((88, 0, 88, 256), "#353a3f", 5)
            draw.line((91, 0, 91, 256), "#bdc5cc", 2)
        if ground:
            draw.line((0, 58, 256, 58), "#191a1d", 5)
        atlas.paste(pane, (n % 4 * 256, n // 4 * 256))
    return atlas


def signs(path):
    atlas = Image.new("RGB", (1024, 512), "#151b20")
    draw = ImageDraw.Draw(atlas)
    draw.rectangle((0, 0, 795, 303), "#042438")
    logo = path / "neo.png"
    run(["inkscape", str(root / "art/marks/neo4j.svg"), "-w", "688", "-o", str(logo)], check=True)
    mask = Image.open(logo).getchannel("A")
    point = (54, 39)
    atlas.paste("#1764a1", point, mask.filter(ImageFilter.GaussianBlur(8)))
    atlas.paste("#f6feff", point, mask)
    fonts = Path("/usr/share/fonts/opentype/urw-base35")
    font = ImageFont.truetype(str(fonts / "NimbusSansNarrow-Bold.otf"), 126)
    draw.text((220, 422), "STUDIO", "#faf6f0", font=font, anchor="mm")
    font = ImageFont.truetype(str(fonts / "NimbusSansNarrow-Bold.otf"), 46)
    draw.text((628, 413), "STORY HOTEL", "#faf6f0", font=font, anchor="mm")
    font = ImageFont.truetype(str(fonts / "NimbusSansNarrow-Regular.otf"), 99)
    for i, letter in enumerate("STORY"):
        color = ("#ffeddb", "#f9c83c", "#39f9fa", "#ec3738", "#fa7d59")[i]
        draw.text((908, 68 + 97 * i), letter, color, font=font, anchor="mm")
    return atlas


with TemporaryDirectory() as folder:
    folder = Path(folder)
    masonry().save(folder / "brick.jpg", quality=86)
    glazing().save(folder / "glass.jpg", quality=91)
    signs(folder).save(folder / "signs.png")
    brick = material("Black clinker", 1, 0.79, bitmap=folder / "brick.jpg")
    glass = material("Insulated glass", 1, 0.14, 0.34, folder / "glass.jpg", 0.17)
    luminous = material("Lobby and rooftop signs", 1, 0.44, 0, folder / "signs.png", 1.48)
metal = material("Anodised aluminium", 0.51, 0.37, 0.41)
slate = material("Charcoal", 0.016, 0.61)
recess = material("Lightwell", 0.003, 0.88)

# Work in plan using complex numbers. Boundaries run counter-clockwise.
verts, faces, materials, coords = [], [], [], []


def face(mat, points, uv=None):
    offset = len(verts)
    verts.extend((p.real, p.imag, z) for p, z in points)
    faces.append(range(offset, len(verts)))
    materials.append(mat)
    coords.extend(uv or [(0, 0)] * len(points))


def quad(mat, a, b, z, h, uv=(0, 0, 1, 1)):
    u, v, s, t = uv
    face(mat, [(a, z), (b, z), (b, h), (a, h)], [(u, v), (s, v), (s, t), (u, t)])


def extrusion(mat, path, z, h):
    face(mat, [(p, z) for p in reversed(path)])
    face(mat, [(p, h) for p in path])
    u = 0
    for a, b in zip(path, path[1:] + path[:1]):
        s = u + abs(b - a) / 4.48
        quad(mat, a, b, z, h, (u, z / 4.48, s, h / 4.48))
        u = s


def trim(mat, a, b, z, h, depth):
    out = (b - a) / abs(b - a) * -1j * depth
    extrusion(mat, [a + out, b + out, b, a], z, h)


def rounded(points, radius=2.25):
    result = []
    for a, b, c in zip(points[-1:] + points[:-1], points, points[1:] + points[:1]):
        for i in range(7):
            t = i / 6
            result.append(b + radius * ((a - b) / abs(a - b) * (1 - t)**2 + (c - b) / abs(c - b) * t**2))
    return result


def window(a, b, z, h, n):
    # A light sill, side reveals and dark gasket provide view-dependent depth.
    d = (b - a) / abs(b - a)
    lip = d * -0.16j
    sill = [(a, z), (b, z), (b, h), (a, h)]
    inset = [(a + d * .092, z + .09), (b - d * .092, z + .09),
             (b - d * .092, h - .09), (a + d * .092, h - .09)]
    for i in range(4):
        j = (i + 1) % 4
        p, q = sill[i], sill[j]
        r, s = inset[i], inset[j]
        face(metal, [p, q, (q[0] + lip, q[1]), (p[0] + lip, p[1])])
        face(metal, [(p[0] + lip, p[1]), (q[0] + lip, q[1]), (s[0] + lip, s[1]), (r[0] + lip, r[1])])
        face(metal, [(r[0] + lip, r[1]), (s[0] + lip, s[1]), s, r])
    u, v = (n % 4) / 4, 0.75 - (n // 4) / 4
    quad(glass, inset[0][0], inset[1][0], z + .09, h - .09, (u + .001, v + .001, u + .249, v + .249))


def bays(path, start, stop, exterior=lambda p: True):
    for a, b in zip(path, path[1:] + path[:1]):
        length = abs(b - a)
        if length < 2 or not exterior((a + b) / 2):
            continue
        d = (b - a) / length
        for level in range(start, stop):
            z = 4.56 + (level - 1) * 3.52
            count = max(1, round(length / 3.12))
            for i in range(count):
                width = length / count
                offset = a + d * (i + .5) * width - .022j * d
                variant = rng.randrange(8, 12) if level >= 8 else rng.randrange(8)
                half = width * .367
                if (i + level * 5) % 13 == 4:
                    for edge in (-.235, .235):
                        mid = offset + d * width * edge
                        window(mid - d * .42, mid + d * .42, z + .54, z + 2.97, variant)
                else:
                    window(offset - d * half, offset + d * half, z + .54, z + 2.97, variant)
    # Single narrow pane at the curved transitions.
    for i in range(0, len(path), 7):
        a, b = path[i + 2], path[i + 4]
        if not exterior(a):
            continue
        d = (b - a) / abs(b - a)
        for level in range(start, stop):
            z = 4.56 + (level - 1) * 3.52
            window(a - d * .15j, b - d * .15j, z + .54, z + 2.97, rng.randrange(12))


def curtain(a, b, z, h, first=12):
    count = ceil(abs(b - a) / 2.4)
    step = (b - a) / count
    for i in range(count):
        p = a + step * i - .055j * step / abs(step)
        window(p, p + step, z, h, first + i % 4)


def sign(a, b, z, h, area, depth=.25):
    # Packed UVs, measured from top-left.
    left, top, right, bottom = area
    out = (b - a) / abs(b - a) * -1j * (depth + .023)
    trim(slate, a, b, z - .09, h + .09, depth)
    quad(luminous, a + out, b + out, z, h, (left/1024, 1 - bottom/512, right/1024, 1 - top/512))


# North tower straddles two alignments in plan. The south office wing is
# lower and steps back over a glazed pedestrian arcade on Nordenskiöldsgatan.
sw, se, nw, ne = -27.34-31.70j, 27.34-24.45j, -20.57+31.70j, 19.89+31.41j
west, east, crease = -22.32+15.30j, 22.19+14.14j, 3+12.68j
podium = rounded([sw, se, east, crease, west], 1.6)
tower = rounded([west, crease, east, ne, 3.12+29.18j, nw])
lobby = [sw + 2.7+2.3j, se - 2+1.7j, ne - 2-1.2j, nw + 2-1.9j]
extrusion(slate, lobby, -.75, 4.57)
for a, b in zip(lobby, lobby[1:] + lobby[:1]):
    curtain(a, b, .08, 4.55)
for a, b in [(nw, sw), (sw, se), (se, ne), (ne, nw)]:
    d = (b - a) / abs(b - a)
    count = ceil(abs(b - a) / 5.8)
    for i in range(count):
        p = a + (b - a) * (i + .5) / count
        trim(metal, p - d * (.21 - .8j), p + d * (.21 + .8j), -.5, 4.6, .42)

extrusion(brick, podium, 4.56, 18.93)
bays(podium, 1, 5, lambda p: p.imag < 12)
extrusion(slate, podium, 18.93, 19.16)
extrusion(brick, tower, 4.56, 47.31)
bays(tower, 1, 5, lambda p: p.imag > 15)
bays(tower, 5, 13)
extrusion(slate, tower, 47.31, 47.53)
for a, b in zip(tower, tower[1:] + tower[:1]):
    trim(metal, a, b, 46.98, 47.12, .39)

# Mechanical crown with its round louvers, STUDIO lettering and sky bar.
crown = rounded([west, 7+12.93j, 7+29.7j, 3.12+29.18j, nw])
extrusion(brick, crown, 47.53, 52.12)
extrusion(slate, crown, 52.12, 52.4)
curtain(-6+13.46j, 6+12.27j, 47.62, 51.9, 4)
curtain(7.05+13.97j, 7.05+28.75j, 47.62, 51.9, 4)
curtain(6.5+29.64j, -6.2+30.25j, 47.62, 51.9, 4)
for a, b, count in [(nw, west, 7), (nw + 9 - .94j, nw, 4)]:
    d = (b - a) / abs(b - a)
    for i in range(count):
        center = a + d * (2.4 + (abs(b - a) - 4.8) * (i + .5) / count - .04j)
        for height in (48.94, 50.78):
            face(recess, [(center + d * .52 * cos(t*pi/8), height + .52 * sin(t*pi/8)) for t in range(16)])

# The lower cantilever on Tyfongatan. Bronze doors at street level
# lead into the glazed, recessed hotel lobby.
foyer = rounded([-24+5j, 1+5j, 1+33j, -23+35.54j], 1.5)
extrusion(brick, foyer, 4.5, 11.87)
bays(foyer, 1, 3, lambda p: p.real < -20 or p.imag > 30)
extrusion(slate, foyer, 11.87, 12.02)
curtain(-.5+33.17j, -21.4+35.38j, 12.02, 13.3, 4)
curtain(-23.07+34j, -23.91+7j, 12.02, 13.3, 4)
trim(slate, 0+32j, -22+34.28j, -.8, 4.56, .14)
curtain(0+32.2j, -22+34.48j, .06, 4.56)
curtain(-22+34.48j, -23+7j, .06, 4.56)

# The actual rooftop sign band continues down the west side of the annex.
plant = rounded([-24-29j, 20-23j, 18+5j, -21+7j], 1.4)
extrusion(slate, plant, 19.16, 22.07)
for a, b in zip(plant, plant[1:] + plant[:1]):
    count = ceil(abs(b - a) / 1.2)
    step = (b - a) / count
    for i in range(count):
        p = a + step * i
        trim(recess, p, p + .12 * step, 19.16, 22.07, .085)

studio = (8, 344, 432, 467)
hotel = (466, 365, 790, 446)
story = (825, 3, 992, 509)
neo4j = (5, 4, 790, 300)
sign(-7+30.35j, -15.7+31.28j, 48.7, 51.04, studio)
sign(-20.16+14.92j, -10.65+13.92j, 48.44, 50.92, studio)
sign(-26.07+20.5j, -23.4+20.5j, 4.34, 11.91, story, .48)
sign(0+33.18j, -2+33.39j, 4.95, 11.52, story, .54)
# Lower the sign below the skyline and cantilever the end over the
# sidewalk, keeping it visible around the university from a chase camera.
for z in (5.3, 8.8):
    trim(metal, -30-31.92j, -25-31.26j, z, z + .16, .22)
    trim(metal, -30-31.92j, -26-29.55j, z, z + .16, .18)
sign(-30.35-31.96j, -19.25-30.49j, 5.04, 9.2, neo4j, .52)
sign(-23.6+4.6j, -25.12-9.37j, 4.95, 10.24, neo4j, .55)
sign(-25.54-13.29j, -26.4-21.36j, 3.63, 5.66, hotel, 1.3)
trim(slate, -22.98-13.55j, -23.84-21.62j, 3.49, 3.73, 3.65)
trim(metal, -26.65-13.21j, -27.51-21.28j, 3.43, 3.56, .09)
entrance = -24.5-17.4j
doors = [entrance + 1.54 * complex(cos(i*pi/8), sin(i*pi/8)) for i in range(16)]
extrusion(slate, doors, -.2, .13)
extrusion(metal, doors, 3, 3.52)
for a, b in zip(doors, doors[1:] + doors[:1]):
    window(a, b, .13, 3.03, 13)


mesh = bpy.data.meshes.new("STUDIO")
mesh.from_pydata(verts, [], faces)
mesh.update()
for mat in [brick, glass, metal, slate, recess, luminous]:
    mesh.materials.append(mat)
indices = {mat: i for i, mat in enumerate(mesh.materials)}
for polygon, mat in zip(mesh.polygons, materials):
    polygon.material_index = indices[mat]
uv = mesh.uv_layers.new()
for loop, coord in zip(uv.data, coords):
    loop.uv = coord

obj = bpy.data.objects.new("STUDIO • Story Hotel Malmö", mesh)
bpy.context.collection.objects.link(obj)
target = root / "public/malmo/story.glb"
target.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", export_yup=True)
