"""Rebuild the Malmö skyline and bridge with Blender 4.3: blender -b -P art/malmo/skyline.py

Local coordinates in metres, X east, Y north. Footprints and heights from
© OpenStreetMap contributors (https://www.openstreetmap.org/copyright, ODbL).
References for facade patterns and structural details, no embedded photographs:
https://commons.wikimedia.org/wiki/File:Malmö_Live_August_2024_01.jpg
https://commons.wikimedia.org/wiki/File:Malmö_Live,_augusti_2015-1.jpg
https://commons.wikimedia.org/wiki/File:Turning_Torso2.jpg
https://commons.wikimedia.org/wiki/File:Turning_Torso_structure.svg
https://commons.wikimedia.org/wiki/File:Klaffbron2_malmo.jpg
"""

import math
import random
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector


OUTPUT = Path(__file__).resolve().parents[2] / "public" / "malmo"
SIZE = 1024
METAL = (194, 200, 202)
STONE = (224, 224, 218)
ROOF = (87, 90, 96)
SLATE = (44, 52, 57)
CLAY = (193, 77, 47)
OCHRE = (207, 164, 86)
UP = Vector((0, 0, 1))


def edges(points):
    return zip(points, points[1:] + points[:1])


class Landmark:
    """One draw call per landmark. An atlas keeps small detail in the mipmaps."""

    def __init__(self, name, row_height, atlas_height=1024):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.name = name
        self.rng = random.Random(441)
        self.atlas = np.full((atlas_height, SIZE, 4), 255, dtype=np.float32)
        self.row_height = row_height
        self.swatches = {}
        self.vertices, self.faces, self.uvs = [], [], []

    def strip(self, index, wall, width, style, gap=3):
        """Paint a strip of cladding, recessed glass, blinds and frame shadows."""
        row = index * self.row_height
        h = self.row_height
        pixels = self.atlas[row:row+h, :, :3]
        pixels[:] = wall
        pixels[::h//4] *= 0.94
        pixels[:, ::width] *= 0.89
        for col in range(0, SIZE, width):
            if style == "porthole":
                y, x = np.ogrid[:h, :width]
                circle = (x - width / 2)**2 + (y - h / 2)**2 < 12**2
                pixels[:, col:col+width][circle] = SLATE
                continue
            margin = gap
            if style == "staggered":
                # The hotel windows taper to narrow slits towards one corner.
                margin += round(min(col / (390 if wall == STONE else 660), 1) ** 1.5 * 8)
                if margin > 7 and (col // width) % 2:
                    continue
            lo, hi = (26, h-21) if style == "square" else (6, h-6)
            x0, x1 = col + margin, col + width - margin
            pixels[lo-2:hi+3, x0-1:x1+1] = (33, 44, 56)
            pane = pixels[lo:hi, x0:x1]
            pane[:] = self.rng.choice([(49, 82, 99), (59, 81, 103), (41, 61, 74), (69, 93, 117)])
            if self.rng.random() < 0.28:
                pane[self.rng.randrange(hi-lo):] += (38, 32, 23)
            if self.rng.random() < 0.014:
                pane[:] = (176, 148, 111)
            pane[:] *= np.linspace(0.68, 1.21, hi-lo)[:, None, None]
            pane[-4:] *= 0.68
            pane[:, :2] *= 0.67
            pane[:, -1:] *= 1.32
            if style in ("square", "curtain"):
                pane[13:16] = METAL
                pane[:13] *= 0.57
            if style == "curtain":
                pixels[hi+3:, x0:x1] = (151, 174, 178)
                pixels[:lo-2, x0:x1] = (135, 159, 165)
            pixels[lo-3, x0-1:x1+1] = np.array(wall) * 1.06

    def face(self, points, color, span=None):
        start = len(self.vertices)
        self.vertices.extend(points)
        self.faces.append(range(start, start + len(points)))
        if span:
            bottom = color * self.row_height
            left, right = span
            uv = [(left, bottom + 1), (right, bottom + 1),
                  (right, bottom + self.row_height - 1), (left, bottom + self.row_height - 1)]
        else:
            x = self.swatches.setdefault(color, len(self.swatches) * 64)
            self.atlas[-64:, x:x+64, :3] = color
            uv = [(x + 32, len(self.atlas) - 32)] * len(points)
        self.uvs.extend((x / SIZE, y / len(self.atlas)) for x, y in uv)

    def slab(self, plan, z0, z1, color):
        lower = [Vector((*p, z0)) for p in plan]
        upper = [Vector((*p, z1)) for p in plan]
        self.face(lower[::-1], color)
        self.face(upper, color)
        for (a, b), (c, d) in zip(edges(lower), edges(upper)):
            self.face([a, b, d, c], color)

    def tube(self, start, end, radius, color=STONE, count=6):
        a, b = Vector(start), Vector(end)
        axis = (b - a).normalized()
        u = axis.orthogonal().normalized() * radius
        v = axis.cross(u)
        ring = [u * math.cos(t) + v * math.sin(t) for t in np.arange(count) * math.tau / count]
        for p, q in edges(ring):
            self.face([a+p, a+q, b+q, b+p], color)

    def sign(self, text, a, b, z, color):
        curve = bpy.data.curves.new(text, "FONT")
        curve.body = text
        curve.align_x = "CENTER"
        curve.resolution_u = 2
        curve.extrude = 0.035
        obj = bpy.data.objects.new(text, curve)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.update()
        start, end = Vector((*a, z)), Vector((*b, z))
        direction = (end - start).normalized()
        origin = (start + end) / 2
        scale = (end - start).length / obj.dimensions.x
        mesh = obj.to_mesh()
        letters = [
            origin + scale * (direction * x + UP * y + direction.cross(UP) * d)
            for x, y, d in (v.co for v in mesh.vertices)
        ]
        for poly in mesh.polygons:
            self.face([letters[i] for i in poly.vertices], color)
        obj.to_mesh_clear()
        bpy.data.objects.remove(obj, do_unlink=True)

    def export(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.uv_layers.new().data.foreach_set("uv", np.array(self.uvs, np.float32).ravel())
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        material = bpy.data.materials.new(self.name + " cladding")
        material.use_nodes = True
        material.use_backface_culling = True
        nodes = material.node_tree.nodes
        texture = nodes.new("ShaderNodeTexImage")
        image = bpy.data.images.new(self.name + " atlas", SIZE, len(self.atlas), alpha=False)
        image.pixels.foreach_set(np.clip(self.atlas / 255, 0, 1).ravel())
        image.pack()
        texture.image = image
        material.node_tree.links.new(texture.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
        mesh.materials.append(material)
        OUTPUT.mkdir(parents=True, exist_ok=True)
        bpy.ops.export_scene.gltf(filepath=str(OUTPUT / (self.name + ".glb")), export_format="GLB")


def malmo_live():
    # OSM 332179782, (12.9936 E, 55.6073 N). Wings in local metres,
    # simplified only at collinear joins. Upper floors overhang the canal walk.
    m = Landmark("live", 64)
    for i in range(5):
        m.strip(i, STONE, 32, "staggered" if i >= 3 else "hotel", 4)
    for i, color in enumerate([CLAY, OCHRE]):
        m.strip(5 + i*2, color, 32, "staggered", 5)
        m.strip(6 + i*2, color, 32, "hall", 7)
    m.strip(9, SLATE, 32, "lobby", 2)

    def wing(plan, height, floors, row=0, base=-0.3):
        # OSM rings here use clockwise winding. Lay out the strips left to right.
        plan = [Vector(p) for p in reversed(plan)]
        m.face([(*p, height) for p in plan], ROOF)
        if base > 0:
            m.face([(*p, base) for p in plan[::-1]], SLATE)
        for a, b in edges(plan):
            n = min(32, max(1, round((b-a).length / 1.32)))
            for floor in range(floors):
                z = base + (height - base) * floor / floors
                top = base + (height - base) * (floor+1) / floors
                strip = row + floor % 2
                if base < 0 and floor == 0:
                    strip = 9
                elif row == 0:
                    strip = m.rng.randrange(3)
                    if height != 65 and floor >= floors * 0.6:
                        strip = 3 + floor % 2
                m.face([(*a, z), (*b, z), (*b, top), (*a, top)], strip, (0, n * 32))
            m.tube((*a, height), (*b, height), 0.12, SLATE)

    # 182754746, 182754760 and 182754757: the three staggered hotel volumes.
    wing([(63.2,8.9), (54,-5.8), (35,6), (40.8,15.3), (48.3,18.2)], 45, 13)
    wing([(50.6,19), (35.9,13.4), (29.6,29.8), (34,31.5), (37.8,27.5), (44.7,34.1)], 65, 19)
    wing([(41.6,55.6), (53.8,42.6), (37.8,27.5), (25.5,40.5)], 85, 25)
    m.tube((42,42,85), (42,42,91), 0.10, ROOF)
    m.sign("CLARION HOTEL MALMÖ LIVE", (50,19.8), (44.2,34), 65.26, SLATE)
    for t in np.linspace(0,1,9):
        x = 50 - 5.8*t
        y = 19.8 + 14.2*t
        m.tube((x,y,65), (x,y,65.29), 0.048, SLATE)
    # 182754747, split at the colour change between the two auditoria.
    wing([(-3.4,-27.8), (-1.6,-42.6), (-46.2,-47.8), (-50,-15.4), (-41.6,-18.1),
          (-32.6,10), (-53.8,16.8), (-54.7,23.8), (-20.4,27.9), (-17.5,28.2)], 20.9, 5, 5)
    wing([(0.7,-38.2), (-3.4,-27.8), (-17.5,28.2), (-18.9,35.6), (26.8,44.2),
          (27.2,42.1), (25.5,40.5), (34,31.5), (29.6,29.8), (35.9,13.4),
          (40.8,15.3), (35,6), (46,-0.8), (39.9,-13.9), (47.9,-17.6), (48.7,-19.8)], 21, 5, 7)
    # 182754749, 751, 752, 753 and 758.
    wing([(48.7,-19.8), (50.8,-25.2), (2.8,-43.7), (0.7,-38.2)], 21, 4, 7, 4)
    wing([(-1.6,-42.6), (-0.9,-49), (-45.4,-54.2), (-46.2,-47.8)], 20.9, 4, 5, 4)
    wing([(-60.9,19), (-32.6,10), (-41.6,-18.1), (-69.9,-9)], 14, 4, 5)
    wing([(-23.3,42.6), (25.2,51.9), (26.8,44.2), (-18.9,35.6), (-17.5,28.2),
          (-20.4,27.9)], 20.8, 4, 7, 4)
    wing([(73.7,-1.3), (63,-24.5), (39.9,-13.9), (46,-0.8), (54,-5.8), (60.6,4.8)], 8, 2)
    m.slab([(47,-1), (61,-7), (64.5,0), (51,6)], 8.1, 10.6, SLATE)
    m.export()


def turning_torso():
    # Way 30926877 (12.976303 E, 55.613284 N) and parts 940786317–940786326.
    # The 190 m circular core is offset 1.6 m east of the mapped entrance axis.
    m = Landmark("torso", 128)
    m.strip(0, STONE, 64, "curtain", 4)
    m.strip(1, STONE, 64, "square", 13)
    m.strip(2, STONE, 64, "square", 13)
    m.strip(3, STONE, 128, "porthole")
    m.strip(4, SLATE, 64, "lobby", 3)
    m.strip(5, STONE, 64, "curtain", 4)

    def twist(x, y, z):
        theta = math.radians(57 - z / 184 * 90)
        c, s = math.cos(theta), math.sin(theta)
        return Vector((1.6 + x*c - y*s, x*s + y*c, z))

    # Rounded shell, the porthole strips and glazed facets facing the spine.
    plan = [(19.5,0), (6.1,9), (2.5,11.7), (-5.7,11.1), (-14.1,8), (-15,0),
            (-14.1,-8), (-5.7,-11.1), (2.5,-11.7), (6.1,-9)]
    core = [(1.6 + 6*math.cos(t), 6*math.sin(t)) for t in np.arange(32)*math.tau/32]
    m.slab(core, 0, 190, METAL)
    for block in range(9):
        base = 4 + block*20
        top = base + 20
        # The deep shadow joint opens on the curved side. The spine continues.
        underside = base + (1.25 if block else 0)
        m.face([twist(*p, underside) for p in reversed(plan)], SLATE)
        m.face([twist(*p, top) for p in plan], ROOF)
        for level in range(6):
            z = underside + (top-underside) * level/6
            z1 = underside + (top-underside) * (level+1)/6
            for side, (a,b) in enumerate(edges(plan)):
                if side in (0,9):
                    row, width = m.rng.choice([0, 5]), 12 * 64
                elif side in (1,8):
                    row, width = 3, 128
                else:
                    row, width = m.rng.choice([1, 2]), 5 * 64
                m.face([twist(*a, z), twist(*b, z), twist(*b, z1), twist(*a, z1)],
                       row, (0, width))
            m.tube(twist(22.6,0,z), twist(22.6,0,z1), 0.46, STONE, 10)
            for sign in (-1,1):
                m.tube(twist(19.1,sign*0.26,z1-0.2), twist(22.6,0,z1), 0.15)
        for sign in (-1,1):
            m.tube(twist(22.6,0,base), twist(2.6,sign*11.7,top), 0.38, STONE, 8)
        if block:
            m.tube(twist(22.6,0,base), twist(22.6,0,underside), 0.46, STONE, 10)
    m.tube(twist(22.6,0,0), twist(22.6,0,4), 0.62)
    for a,b in edges(plan):
        m.face([twist(*a,-0.2), twist(*b,-0.2), twist(*b,4), twist(*a,4)], 4, (0,384))

    # Entrance over the pool (OSM 1992392), footbridge 149021388.
    pool = [(18.5,26.9)] + [
        (1.9 + 22.7*math.cos(t), -0.3 + 22.7*math.sin(t))
        for t in np.linspace(math.radians(18), math.radians(-261), 29)
    ]
    m.slab(pool[::-1], -0.3, 0.15, (47, 90, 107))
    for a, b in edges(pool):
        m.tube((*a,0.2), (*b,0.2), 0.18, METAL)
    a, b = Vector((-11,-19.8)), Vector((-5.7,-11.6))
    side = Vector((1.9,-1.23))
    m.slab([a-side, a+side, b+side, b-side], 0.06, 0.32, ROOF)
    for rail in (side, -side):
        for t in (0.09, 0.7):
            p = a.lerp(b,t) + rail
            m.tube((*p,0.32), (*p,3.6), 0.09, METAL)
        for z in (0.6, 1.25):
            m.tube((*(a+rail),z), (*(b+rail),z), 0.045, METAL)
        for t in np.linspace(0,1,8):
            p = a.lerp(b,t) + rail
            m.tube((*p,0.32), (*p,1.25), 0.045, METAL)
    m.slab([a-side, a+side, b+side, b-side], 3.6, 3.9, METAL)
    m.export()


def klaffbron():
    # 10608574, 1009101396. Centred on (12.9937137 E, 55.61259375 N).
    # +X follows the deck east towards Studio, +Y crosses to the north footpath.
    m = Landmark("bridge", 64, atlas_height=256)
    green, shade = (147, 216, 204), (69, 134, 131)
    iron = (39, 60, 62)
    # Rows of rivets in the top plates. Ripples and streaks in the paint.
    rng = np.random.default_rng(163)
    for i, base in enumerate([green, shade, (194, 191, 182)]):
        strip = m.atlas[64*i:64*i+64, :, :3]
        strip[:] = np.array(base) + rng.normal(0, 2, strip.shape[:2])[:, :, None]
        if i == 2:
            strip[:] += rng.normal(0, 5, SIZE)[None, :, None]
            strip[:3] *= 0.75
            continue
        strip[:4] *= 0.61
        strip[-3:] *= 1.18
        for x in range(12, SIZE, 24):
            for y in (10,54):
                strip[y-3:y+2, x-2:x+3] *= 0.49
                strip[y:y+3, x-3:x+1] *= 1.88

    def beam(a, b, width, depth, color=green, rivets=False, normals=None):
        # Oriented rectangular steel section, with paired flange plates.
        a, b = Vector(a), Vector(b)
        axis = (b-a).normalized()
        side = Vector((0,1,0)) if abs(axis.y) < 0.9 else Vector((-1,0,0))
        na, nb = normals or (axis.cross(side).normalized(),) * 2

        def section(w, d, offset, fill, strip=None):
            def corners(at, normal):
                u, v = side*w/2, normal*d/2
                return [at + normal*offset + p for p in (-u-v, u-v, u+v, -u+v)]

            start, end = corners(a, na), corners(b, nb)
            for i,((p,q), (r,s)) in enumerate(zip(edges(start), edges(end))):
                if strip is None or i % 2:
                    m.face([p, q, s, r], fill)
                else:
                    span = min(SIZE, 24 * round((b-a).length * 6))
                    m.face([q, s, r, p], strip, (0, span))
            if not normals:
                m.face(start[::-1], fill)
                m.face(end, fill)

        if rivets:
            section(width*0.29, depth, 0, shade, 1)
            for sign in (-1,1):
                section(width, 0.045, sign*depth/2, color, 0)
        else:
            section(width, depth, 0, color)

    # Concrete counterweight and cradle over the eastern abutment.
    x0, x1, y0, z0, z1 = 14.2, 17.25, 5.05, 5.8, 10.05
    box = [(x0,-y0), (x1,-y0), (x1,y0), (x0,y0)]
    m.face([(*p,z1) for p in box], STONE)
    m.face([(*p,z0) for p in reversed(box)], ROOF)
    for a,b in edges(box):
        m.face([(*a,z0), (*b,z0), (*b,z1), (*a,z1)], 2, (0,SIZE))
    for x in [10.9, 14.4, 16.9]:
        beam((x,-4.8,5.61), (x,4.8,5.61), 0.35, 0.32, rivets=True)

    for sign in (-1, 1):
        y = 4.8 * sign

        def truss(a, b, w=0.36, d=0.27):
            beam((a[0],y,a[1]), (b[0],y,b[1]), w, d, rivets=True)

        # Five triangular bays and the steepened section carrying the rocker.
        truss((-17.25,0.16), (11,0.16), 0.46, 0.32)
        truss((-12.65,3.96), (6,3.96), 0.42)
        truss((6,3.96), (10.9,5.61), 0.43)
        truss((10.9,5.61), (17.1,5.61), 0.45)
        truss((10.9,5.61), (14.6,8.05))
        for i in range(7):
            x = -17.25 + 4.65*i
            h = 5.61 if i == 6 else 3.96
            if i > 0:
                truss((x,0.18), (x,h), 0.32)
                beam((x-0.37,y,h-0.23), (x+0.37,y,h-0.23), 0.46, 0.39)
            if i in (1,3,5):
                truss((x-4.65,0.18), (x,h-0.16))
                truss((x+4.65,0.18), (x,h-0.16))

        # Curved rolling track and radial stiffeners.
        angles = np.linspace(0, math.pi/2, 17)
        rocker = [(10.65 + 6.38*math.sin(t), 5.61 - 5.21*math.cos(t)) for t in angles]
        normals = [Vector((-math.sin(t), 0, math.cos(t))) for t in angles]
        for i, (a,b) in enumerate(zip(rocker, rocker[1:])):
            beam((a[0],y,a[1]), (b[0],y,b[1]), 0.50, 0.54, rivets=True, normals=normals[i:i+2])
        for p in (rocker[5], rocker[10]):
            truss((10.65,5.61), p, 0.36, 0.34)

        # Black pedestrian parapets, steel stanchions and roadside handrails.
        for z in (0.2,1.23):
            beam((-17.25,8.2*sign,z), (17.25,8.2*sign,z), 0.065, 0.08, iron)
        for i,x in enumerate(np.linspace(-17.25,17.25,193)):
            r = 0.08 if i % 12 == 0 else 0.022
            beam((x,8.2*sign,0.03 if i % 12 == 0 else 0.16), (x,8.2*sign,1.23), r, r, iron)
        beam((-17.25,4.54*sign,0.81), (17.25,4.54*sign,0.81), 0.08, 0.15, iron)
        for x in np.linspace(-17.25,17.25,16):
            beam((x,4.56*sign,0), (x,4.56*sign,0.81), 0.07, 0.08, iron)

    # Transform local bridge coordinates to the same metric east/north
    # frame as the other landmarks.
    axis = Vector((33.0, -10.15, 0)).normalized()
    cross = UP.cross(axis)
    m.vertices = [axis*x + cross*y + UP*z for x,y,z in m.vertices]
    m.export()


malmo_live()
turning_torso()
klaffbron()
