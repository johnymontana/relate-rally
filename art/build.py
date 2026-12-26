"""Relate R07 | Original parametric rally homologation model.
Build: blender -b --factory-startup --python art/build.py -- [alpine|tarmac|arctic] [save] [render]
Options: save the source .blend, render three inspection views, or change chassis kit.
Typeface outlines: Nimbus Sans Bold Italic / Nimbus Sans Narrow Bold Oblique,
URW Base 35. Install fonts-urw-base35 on Debian for identical dimensions.
Design axes: +Y front, +Z up. glTF: -Z front, +Y up. All units in m.
"""

import sys
from math import cos, pi, sin, sqrt
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "art"))
import livery

DEST = ROOT / "public" / "cars"
DEST.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
materials = {}
slug = next((kit for kit in livery.KITS if kit in sys.argv), "07")
ALPINE = slug == "alpine"
TARMAC = slug == "tarmac"
ARCTIC = slug == "arctic"
scene.render.image_settings.file_format = "PNG"
number, paint, accent, stripes, key, _, topic = livery.KITS[slug]
driver = {"07": "E. DIJKSTRA", "alpine": "G. KIRCHHOFF", "tarmac": "L. EULER", "arctic": "H. VON KOCH"}[slug]
model_name = "relate-" + slug


def material(name, hexcolor, metal=0.0, rough=0.42, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = False
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    rgb = [((int(hexcolor[i : i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (0, 2, 4)] + [1.0]
    bsdf.inputs["Base Color"].default_value = rgb
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if glow:
        bsdf.inputs["Emission Color"].default_value = rgb
        bsdf.inputs["Emission Strength"].default_value = glow
    m.diffuse_color = rgb
    materials[name] = m
    return name


# Use a single packed, mipmapped color atlas for all printed bodywork.
wrap = material("Livery", "ffffff", 0.16, 0.275)
tree = materials[wrap].node_tree
with TemporaryDirectory() as folder:
    sheet = bpy.data.images.load(str(livery.bake(slug, folder)))
    sheet.name = "Relate Neo4j " + number
    sheet.pack()
    sheet.filepath = "//" + model_name + "-livery.png"
atlas = tree.nodes.new("ShaderNodeTexImage")
atlas.location = (-660, 320)
atlas.image = sheet
tree.links.new(atlas.outputs["Color"], tree.nodes.get("Principled BSDF").inputs["Base Color"])
tree.nodes.get("Principled BSDF").inputs["Coat Weight"].default_value = 0.19
tree.nodes.get("Principled BSDF").inputs["Coat Roughness"].default_value = 0.28

shell_paint = material("Paint", paint, 0.34 if TARMAC else 0.18, 0.31 if TARMAC else 0.29)
accent_paint = material("Accent", accent, 0.14, 0.29)
graphite = material("Trim", "252832", 0.35, 0.28)
stripe = material("Graphite", stripes, 0.26, 0.27)
rim = material("Forged", "c5eef5" if ALPINE else "555765", 0.56, 0.25) if ALPINE or TARMAC else None
carbon = material("Carbon", "101217", 0.19, 0.48)
rubber = material("Rubber", "242529", 0.0, 0.78)
black = material("Grille", "06070a", 0.0, 0.88)
glass = material("Crystal", "162738", 0.47, 0.115)
tint = material("Smoked polycarbonate", "192d40", 0.23, 0.145)
materials[tint].surface_render_method = "BLENDED"
materials[tint].node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = 0.655
led = material("LED", "eefaff", 0.3, 0.14, 1.6)
brake = material("Brake", "ff1017", 0.18, 0.22, 1.2)
lens = material("Garnet", "8c0211", 0.34, 0.18)
alloy = material("Alloy", "dce5e9", 0.68, 0.24)
steel = material("Steel", "696973", 0.56, 0.37)
yellow = material("Gold", "ffa310", 0.35, 0.34)
if ARCTIC:
    orange = material("Safety orange", key, 0.16, 0.3)
ink = material("Lettering", "fafafa", 0.05, 0.34)
# Two vertex-painted surfaces keep each rotating wheel to two draws.
tread = material("Compound", "ffffff", 0.01, 0.79)
forged = material("Rim", "ffffff", 0.47, 0.28)
for group in [tread, forged]:
    tree = materials[group].node_tree
    color = tree.nodes.new("ShaderNodeVertexColor")
    color.layer_name = "Finish"
    color.location = (-610, 290)
    tree.links.new(color.outputs["Color"], tree.nodes.get("Principled BSDF").inputs["Base Color"])
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def mix(a, b, t):
    return a * (1 - t) + b * t


def ramp(a, b, t):
    return min(1, max(0, (t - a) / (b - a)))


def steps(a, b, n):
    return [mix(a, b, i / n) for i in range(n + 1)]


def smooth(t):
    return t * t * (3.0 - 2.0 * t)


def curve(keys, t):
    """Cubic Hermite interpolation with zero tangent at local extrema."""
    x, y = keys[0]
    if t <= x:
        return y
    for i, (u, v) in enumerate(keys[1:]):
        if t <= u:
            d = (v - y) / (u - x)
            prev = (y - keys[i - 1][1]) / (x - keys[i - 1][0]) if i > 0 else d
            nxt = (keys[i + 2][1] - v) / (keys[i + 2][0] - u) if i + 2 < len(keys) else d
            m0 = 2 * d * prev / (d + prev) if prev * d > 0 else 0
            m1 = 2 * d * nxt / (d + nxt) if nxt * d > 0 else 0
            f = (t - x) / (u - x)
            return mix(y, v, smooth(f)) + f * (1.0 - f) * (u - x) * (m0 * (1.0 - f) - m1 * f)
        x, y = u, v
    return y


class Mesh:
    """Batch parts by material in each rigid body, leaving five animation pivots."""

    def __init__(self):
        self.v = []
        self.f = []
        self.mats = []
        self.shading = []
        self.ids = []
        self.uv = {}
        self.sections = []

    def section(self, name):
        self.sections.append((name, len(self.v), len(self.f)))

    def editable_parts(self, body):
        """Partition authoring parts after batching the single in-game chassis."""
        stops = self.sections[1:] + [("", len(self.v), len(self.f))]
        batched = body.data
        for (name, i, j), (_, end, stop) in zip(self.sections, stops):
            group = Mesh()
            group.v = self.v[i:end]
            group.f = [tuple(index - i for index in face) for face in self.f[j:stop]]
            group.shading = self.shading[j:stop]
            group.uv = {key - i: value for key, value in self.uv.items() if i <= key < end}
            names = [self.mats[mid] for mid in self.ids[j:stop]]
            group.mats = list(dict.fromkeys(names))
            group.ids = [group.mats.index(mat) for mat in names]
            if i == 0:
                body.data = group.export(name)
            else:
                spawn(name, group.export(name)).parent = body
        bpy.data.meshes.remove(batched)

    def patch(self, m, vs, faces, normal=None, smooth=False, flip=False):
        if m not in self.mats:
            self.mats.append(m)
        i = len(self.v)
        self.v.extend(vs)
        for face in faces:
            if normal is not None:
                a, b, c = [Vector(vs[k]) for k in face[:3]]
                flip = (b - a).cross(c - a).dot(normal) < 0
            self.f.append(tuple(k + i for k in (reversed(face) if flip else face)))
            self.shading.append(smooth)
            self.ids.append(self.mats.index(m))

    def grid(self, m, U, V, fn, flip=False, smooth=True, uv=None):
        k = len(U)
        if uv:
            first = len(self.v)
            self.uv.update((first + j * k + i, uv(u, v)) for j, v in enumerate(V) for i, u in enumerate(U))
        self.patch(
            m,
            [fn(u, v) for v in V for u in U],
            [(i, i + 1, i + k + 1, i + k) for i in range(k * (len(V) - 1)) if i % k < k - 1],
            smooth=smooth,
            flip=flip,
        )

    def export(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.v, [], self.f)
        if name.startswith("Rim"):
            mesh.materials.append(materials[tread])
            mesh.materials.append(materials[forged])
            source = [self.mats[i] for i in self.ids]
            mesh.polygons.foreach_set(
                "material_index", [0 if m in [rubber, carbon, black] else 1 for m in source]
            )
            colors = mesh.color_attributes.new(name="Finish", type="BYTE_COLOR", domain="CORNER")
            rgba = [tuple(materials[m].diffuse_color) for m in source]
            colors.data.foreach_set("color", [c for i, f in enumerate(self.f) for _ in f for c in rgba[i]])
        else:
            for m in self.mats:
                mesh.materials.append(materials[m])
            mesh.polygons.foreach_set("material_index", self.ids)
        if self.uv:
            layer = mesh.uv_layers.new(name="Vinyl")
            layer.data.foreach_set("uv", [c for f in self.f for i in f for c in self.uv.get(i, (0.5, 0.5))])
        mesh.polygons.foreach_set("use_smooth", self.shading)
        mesh.validate()
        mesh.update()
        return mesh


def spawn(name, data, pos=(0, 0, 0)):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = pos
    return obj


def quad(m, vs, n=None):
    part.patch(m, vs, [tuple(range(len(vs)))], n)


def panel(m, p, n, depth):
    n = Vector(n).normalized()
    front = [Vector(v) + depth * 0.5 * n for v in p]
    back = [Vector(v) - depth * 0.5 * n for v in p]
    if (front[1] - front[0]).cross(front[2] - front[0]).dot(n) < 0:
        front.reverse()
        back.reverse()
    L = len(p)
    rings = [(i, L + i, L + (i + 1) % L, (i + 1) % L) for i in range(L)]
    part.patch(m, front + back, [tuple(range(L)), tuple(reversed(range(L, L * 2)))] + rings)


def box(m, pos, size, bevel=0, rot=(0, 0, 0)):
    x, y, z = [s * 0.5 for s in size]
    b = min(x * 0.95, y * 0.95, z * 0.95, bevel)
    ring = (
        [
            (x, -y + b),
            (x, y - b),
            (x - b, y),
            (-x + b, y),
            (-x, y - b),
            (-x, -y + b),
            (-x + b, -y),
            (x - b, -y),
        ]
        if b
        else [(x, -y), (x, y), (-x, y), (-x, -y)]
    )
    mat = Matrix.Rotation(rot[2], 3, "Z") @ Matrix.Rotation(rot[1], 3, "Y") @ Matrix.Rotation(rot[0], 3, "X")
    verts = [Vector(pos) + mat @ Vector((a, c, h)) for h in [-z, z] for a, c in ring]
    L = len(ring)
    part.patch(
        m,
        verts,
        [tuple(reversed(range(L))), tuple(range(L, L * 2))]
        + [(i, (i + 1) % L, L + (i + 1) % L, L + i) for i in range(L)],
    )


def rod(m, a, b, r, sides=8, r2=None, closed=True):
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    u = axis.orthogonal().normalized()
    v = axis.cross(u)
    rim = [u * cos(th) + v * sin(th) for th in steps(0, 2 * pi, sides)[:-1]]
    verts = [a + p * r for p in rim] + [b + p * (r if r2 is None else r2) for p in rim]
    part.patch(
        m,
        verts,
        [(i, (i + 1) % sides, sides + (i + 1) % sides, sides + i) for i in range(sides)],
        smooth=True,
    )
    if closed:
        quad(m, verts[:sides], -axis)
        quad(m, verts[sides:], axis)


def pipe(m, pts, r, sides=6):
    for a, b in zip(pts, pts[1:]):
        rod(m, a, b, r, sides, closed=False)


def ribbon(m, fn, u0, u1, v0, v1, n=12, k=1, flip=False):
    part.grid(m, steps(u0, u1, n), steps(v0, v1, k), fn, flip)


def band(m, fn, points, n=8, k=1, flip=False):
    # Warp planar livery panels onto a compound body surface
    a, b, c, d = map(Vector, points)
    ribbon(m, lambda u, v: fn(*mix(mix(a, b, u), mix(d, c, u), v)), 0, 1, 0, 1, n, k, flip)


def vinyl(name, fn, n=20, k=6, flip=True):
    """Lay out the printed patch left to right and top to bottom as seen from outside."""
    part.grid(wrap, steps(0, 1, n), steps(0, 1, k), fn, flip, uv=lambda u, v: livery.uv(name, u, v))


def font(path):
    try:
        return bpy.data.fonts.load(path)
    except RuntimeError:
        return bpy.data.fonts.get("Bfont")


sans = font("/usr/share/fonts/opentype/urw-base35/NimbusSans-BoldItalic.otf")
cond = font("/usr/share/fonts/opentype/urw-base35/NimbusSansNarrow-BoldOblique.otf")


def decal(m, word, proj, w, h, normal, face=sans, kern=1.0):
    cu = bpy.data.curves.new("type", "FONT")
    if face:
        cu.font = face
    cu.body = word
    cu.resolution_u = 3
    cu.space_character = kern
    cu.size = 1
    temp = spawn("lettering", cu)
    deps = bpy.context.evaluated_depsgraph_get()
    obj = temp.evaluated_get(deps)
    data = obj.to_mesh()
    xs = [v.co.x for v in data.vertices]
    ys = [v.co.y for v in data.vertices]
    u = (max(xs) + min(xs)) * 0.5
    v = (max(ys) + min(ys)) * 0.5
    sx = w / (max(xs) - min(xs))
    sy = h / (max(ys) - min(ys))
    part.patch(
        m,
        [proj((x - u) * sx, (y - v) * sy) for x, y in zip(xs, ys)],
        [tuple(f.vertices) for f in data.polygons],
        normal,
    )
    obj.to_mesh_clear()
    bpy.data.objects.remove(temp, do_unlink=True)
    bpy.data.curves.remove(cu)


part = Mesh()
part.section("01   Shell and fenders")
# Body-in-white: wheel cutouts, curved bumpers, hood crease and arch shoulders.
axle = 1.275
nose = 2.11
tail = -2.07


def width(y):
    return curve(
        [
            (-2.07, 0.913),
            (-1.84, 0.971),
            (-1.24, 0.996),
            (-0.922, 0.978),
            (-0.677, 0.871),
            (-0.46, 0.854),
            (0.55, 0.85),
            (0.785, 0.889),
            (1.047, 0.973),
            (1.36, 0.995),
            (1.72, 0.968),
            (2.11, 0.871),
        ],
        y,
    )


def belt(y):
    return curve(
        [
            (-2.07, 0.926),
            (-1.83, 1.018),
            (-1.2, 0.999),
            (-0.6, 0.968),
            (0, 0.949),
            (0.854, 0.908),
            (1.57, 0.844),
            (1.83, 0.799),
            (2.11, 0.713),
        ],
        y,
    )


def hood(x, y):
    z = belt(y)
    # Pair of shallow hood power bulges
    return (
        z
        - 0.033 * (abs(x) / 0.7) ** 2
        + 0.031
        * smooth(ramp(0.38, 0.5, abs(x)))
        * smooth(ramp(0.63, 0.535, abs(x)))
        * smooth(ramp(0.76, 0.98, y))
        * smooth(ramp(2.08, 1.78, y))
    )


def endDepth(x, y):
    return y + 0.116 * ramp(-1.79, tail, y) * (x / 0.92) ** 4 - 0.154 * ramp(1.785, nose, y) * (x / 0.88) ** 4


def sideX(y, z):
    w = width(y)
    h = belt(y)
    return curve(
        [
            (0.14, w - 0.053),
            (0.33, w - 0.022),
            (0.5, w - 0.013),
            (h - 0.134, w),
            (h - 0.072, w - 0.018),
            (h - 0.033, 0.7),
        ],
        z,
    )


def side(s, y, z, d=0):
    return (s * (sideX(y, z) + d), endDepth(sideX(y, z), y), z)


def top(x, y, d=0):
    return (x, endDepth(x, y), hood(x, y) + d)


def cap(front, x, z, d=0):
    return (x, endDepth(x, nose if front else tail) + (d if front else -d), z)


def rear(x, z, d=0):
    return cap(False, x, z, d)


def front(x, z, d=0):
    return cap(True, x, z, d)


R = 0.39


def floor(y):
    v = abs(abs(y) - axle)
    return 0.338 + sqrt(max(0, R * R - v * v)) if v < R + 0.00001 else 0.171


station = set(steps(tail, nose, 46))
for s in [1, -1]:
    station.update([s * axle + R * cos(i * pi / 23) for i in range(24)])
    station.update([s * axle + i * (R + 0.001) for i in (-1, 1)])
station.update([-1.80, 0.79, 0.90])
station = sorted(station)
for s in [1, -1]:

    def bodySide(y, t):
        h = belt(y)
        z = mix(floor(y), h - 0.134, t) if t <= 1 else h - 0.134 + (t - 1) * 0.101
        return side(s, y, z)

    part.grid(
        wrap,
        station,
        [0, 0.33, 0.72, 1, 1.39, 1.65, 1.84, 1.95, 2],
        bodySide,
        s < 0,
        uv=lambda y, t: livery.flank_uv(s, y, bodySide(y, t)[2]),
    )
    part.grid(
        black,
        station,
        [0.52, 1],
        lambda y, t: (s * sideX(y, floor(y)) * t, endDepth(sideX(y, floor(y)), y), floor(y)),
        s > 0,
    )
# Leave the cockpit open under the glass. The map lives on the hood itself.
for a, b in [(tail, -1.80), (0.79, 0.90)]:
    part.grid(shell_paint, steps(-0.7, 0.7, 24), [v for v in station if a <= v <= b], top)
part.grid(
    wrap,
    steps(-0.7, 0.7, 36),
    [v for v in station if v >= 0.90],
    top,
    uv=lambda x, y: livery.uv("hood", 0.5 - x / 1.4, (y - 0.90) / (nose - 0.90)),
)
for isFront, y in [(False, tail), (True, nose)]:
    levels = [
        0.171,
        0.31,
        0.47,
        belt(y) - 0.134,
        belt(y) - 0.096,
        belt(y) - 0.072,
        belt(y) - 0.056,
        belt(y) - 0.04,
        belt(y) - 0.033,
    ]
    part.grid(shell_paint, steps(-1, 1, 27), levels, lambda u, z: cap(isFront, u * sideX(y, z), z), isFront)
    part.grid(
        shell_paint,
        steps(-0.7, 0.7, 20),
        [0, 1],
        lambda x, t: cap(isFront, x, mix(belt(y) - 0.033, hood(x, y), t)),
        isFront,
    )
box(black, (0, 0, 0.204), (1.49, 3.88, 0.11), 0.04)


part.section("02   Greenhouse and windows")


# Deep-set polycarbonate canopy and pillars; continuous roof profile.
def roof(y):
    return curve(
        [
            (-1.917, 0.981),
            (-1.79, 1.097),
            (-1.392, 1.427),
            (-1.244, 1.477),
            (-0.861, 1.503),
            (-0.366, 1.49),
            (-0.079, 1.446),
            (0.152, 1.335),
            (0.72, 0.992),
            (0.91, 0.891),
        ],
        y,
    )


def pane(u, y, d=0):
    w = curve([(-1.917, 0.715), (-1.38, 0.621), (-1.22, 0.626), (-0.18, 0.615), (0.85, 0.716)], y)
    return (w * u, y, roof(y) - 0.042 * u * u + d)


# Cut the roof at actual glass boundaries to avoid overlapping transparent sheets.
for a, b in [(-1.917, -1.836), (0.815, 0.91)]:
    ribbon(shell_paint, pane, -1, 1, a, b, 20, 5)
for a, b in [(-1.836, -1.416), (0.013, 0.815)]:
    for m, lo, hi in [(tint, -0.924, 0.924), (carbon, -1, -0.924), (carbon, 0.924, 1)]:
        ribbon(m, pane, lo, hi, a, b, 24 if m == tint else 2, 18)
ribbon(carbon, pane, -1, 1, -1.416, -1.363, 20, 4)
ribbon(carbon, pane, -1, 1, -0.036, 0.013, 20, 4)
vinyl("roof", lambda u, v: pane(2 * u - 1, mix(-0.036, -1.363, v)), 26, 28)


def window(s, y, t, d=0):
    a = Vector(side(s, y, belt(y) - 0.072))
    b = Vector(pane(s, y))
    # Tumblehome, roof-rail radius and reflection line
    x, y, z = mix(a, b, t)
    return (x + s * (0.023 * sin(pi * t) + d), y, z)


for s in [1, -1]:
    # Cut both apertures along the A and C pillars, with a dark ceramic border.
    for mat, left, right, lo, hi in [
        (shell_paint, lambda t: -1.917, lambda t: -1.65 + 0.345 * t, 0, 1),
        (shell_paint, lambda t: 0.741 - 0.372 * t, lambda t: 0.91, 0, 1),
        (shell_paint, lambda t: -1.65 + 0.345 * t, lambda t: 0.741 - 0.372 * t, 0, 0.117),
        (shell_paint, lambda t: -1.65 + 0.345 * t, lambda t: 0.741 - 0.372 * t, 0.955, 1),
        (carbon, lambda t: -1.65 + 0.345 * t, lambda t: -1.562 + 0.345 * t, 0.117, 0.955),
        (carbon, lambda t: 0.654 - 0.372 * t, lambda t: 0.741 - 0.372 * t, 0.117, 0.955),
        (carbon, lambda t: -1.562 + 0.345 * t, lambda t: 0.654 - 0.372 * t, 0.117, 0.16),
        (carbon, lambda t: -1.562 + 0.345 * t, lambda t: 0.654 - 0.372 * t, 0.90, 0.955),
        (tint, lambda t: -1.562 + 0.345 * t, lambda t: 0.654 - 0.372 * t, 0.16, 0.90),
    ]:
        part.grid(
            mat,
            steps(0, 1, 32 if right(0.5) - left(0.5) > 1 else 12),
            steps(lo, hi, 10 if hi - lo > 0.2 else 2),
            lambda u, t: window(s, mix(left(t), right(t), u), t),
            s < 0,
        )
    # B-pillar, division bar and sliding window
    for y, w in [(-0.66, 0.131), (-1.188, 0.041)]:
        part.grid(
            carbon,
            [0, 1],
            steps(0.124, 0.949, 6),
            lambda i, t: window(s, y + i * w + 0.105 * t, t, 0.014),
            s < 0,
        )
    # body color rising quarter trim
    part.grid(
        accent_paint,
        steps(0, 1, 16),
        steps(0, 1, 3),
        lambda u, v: window(
            s, mix(-1.699 + v * 0.227, -1.30 + v * 0.07, u), mix(0.0, 0.52, v * (1 - u)), 0.018
        ),
        s < 0,
    )
    pipe(steel, [window(s, y, 0.146, 0.015) for y in steps(-1.372, 0.63, 18)], 0.0045, 5)
    for y in (-0.39, 0.072):
        pipe(graphite, [window(s, y, 0.204, 0.016), window(s, y - 0.036, 0.675, 0.016)], 0.005, 5)
    for t in (0.204, 0.675):
        pipe(
            graphite,
            [window(s, y - 0.036 * ramp(0.204, 0.675, t), t, 0.016) for y in steps(-0.39, 0.072, 7)],
            0.005,
            5,
        )
    decal(yellow, number, lambda u, v: window(s, -0.894 + u * s, 0.59 + v, 0.024), 0.287, 0.417, X * s, cond)
    decal(
        ink,
        driver,
        lambda u, v: window(s, -0.88 + s * u, 0.282 + v, 0.023),
        0.248,
        0.068,
        X * s,
    )
    pipe(carbon, [pane(0.94 * s, y, 0.002) for y in steps(-1.415, -0.003, 16)], 0.006, 6)
vinyl("screen", lambda u, v: pane(0.984 - 1.968 * u, mix(-0.031, 0.168, v), 0.007), 26, 8)
part.section("03   Intake and aerials")
for mat, z, w in [(carbon, 0.001, 0.266), (shell_paint, 0.009, 0.258)]:

    def scoop(u, y):
        h = 0.1 * smooth(ramp(-0.739, -0.31, y))
        return (u * w, y, roof(y) + z + h * (1.0 - 0.21 * u * u - 0.77 * abs(u) ** 9))

    if mat == shell_paint:
        vinyl("intake", lambda u, v: scoop(1 - 2 * u, mix(-0.739, -0.199, v)), 20, 18)
    else:
        ribbon(mat, scoop, -1, 1, -0.739, -0.199, 18, 12)
part.grid(
    black,
    steps(-1, 1, 16),
    [0, 1],
    lambda u, t: (u * 0.256, -0.197, mix(roof(-0.199), scoop(u, -0.199)[2], t)),
    True,
)
for x in (-0.17, -0.085, 0, 0.085, 0.17):
    box(graphite, (x, -0.192, 1.509), (0.009, 0.024, 0.084))
# GPS and aerials
box(carbon, (-0.032, -1.318, 1.472), (0.083, 0.129, 0.034), 0.023)
for x, y, h in [(-0.032, -1.32, 0.236), (0.182, -1.294, 0.156), (-0.198, -1.195, 0.32)]:
    rod(carbon, (x, y, 1.45), (x, y, 1.502), 0.017, 8, 0.012)
    rod(carbon, (x, y, 1.497), (x, y - 0.113, 1.49 + h), 0.005, 6, 0.002)
part.section("04   Glass hardware")
decal(yellow, number, lambda u, v: pane(-0.688 + u, -1.734 + v, 0.017), 0.218, 0.138, -Y + Z, cond)
vinyl("hatch", lambda u, v: pane(-0.404 + 0.868 * u, mix(-1.678, -1.820, v), 0.009))
# Hatch perimeter trim and defroster traces
for y in steps(-1.789, -1.475, 9):
    pipe(graphite, [pane(t, y, 0.014) for t in steps(-0.901, 0.901, 10)], 0.0016, 4)
for s in (-1, 1):
    pipe(carbon, [pane(0.965 * s, y, 0.011) for y in steps(-1.887, -1.426, 13)], 0.007)
    pipe(graphite, [top(0.659 * s, y, 0.005) for y in steps(-2.068, -1.818, 7)], 0.005)
    p = Vector(top(s * 0.568, -2.008, 0.008))
    rod(carbon, p, p + 0.007 * Z, 0.026, 12)
    rod(steel, p + 0.008 * Z, p + 0.015 * Z, 0.016, 8)
    # Rear three-quarter extraction duct.
    for i in range(3):
        band(
            graphite,
            lambda y, z: side(s, y, z, 0.018),
            [
                (-1.735 + i * 0.065, 0.797),
                (-1.70 + i * 0.065, 0.798),
                (-1.646 + i * 0.065, 0.895),
                (-1.681 + i * 0.065, 0.894),
            ],
            2,
            3,
            s < 0,
        )
# Front wipers
for s in [1, -1]:
    pipe(
        carbon,
        [pane(t, 0.783 + 0.011 * s, 0.024) for t in steps(0.375 * s - 0.393, 0.375 * s + 0.393, 9)],
        0.011,
    )
    pipe(
        steel,
        [
            pane(t, 0.832 + 0.068 * (t - 0.375 * s), 0.024)
            for t in steps(0.375 * s - 0.184, 0.375 * s + 0.267, 8)
        ],
        0.008,
    )
part.section("05   Door, mirror and arch hardware")
# Wide body and door equipment
for s in [1, -1]:
    # Sill extension, with recessed air channel
    panel(
        carbon,
        [
            (s * 0.899, y, z)
            for y, z in [
                (-0.863, 0.149),
                (0.854, 0.149),
                (0.811, 0.241),
                (0.511, 0.238),
                (-0.504, 0.255),
                (-0.842, 0.405),
            ]
        ],
        s * X,
        0.094,
    )
    box(accent_paint, (s * 0.878, -0.012, 0.178), (0.16, 1.713, 0.031), 0.012)

    def paint(col, points, d=0.009, l=15, k=5):
        band(col, lambda y, z: side(s, y, z, d), points, l, k, s < 0)

    for y in [-0.612, 0.726]:
        pipe(
            graphite,
            [side(s, y - 0.033 * sin(t * pi), mix(0.24, belt(y) - 0.055, t), 0.006) for t in steps(0, 1, 14)],
            0.004,
        )
    # Recessed finger pocket, return spring and lever with a brushed top edge.
    pocket = Vector(side(s, -0.451, 0.814, 0.004))
    box(carbon, pocket, (0.017, 0.169, 0.043), 0.008)
    box(shell_paint, pocket + s * 0.015 * X + Z * 0.007, (0.026, 0.142, 0.021), 0.011)
    rod(
        steel,
        pocket + s * 0.027 * X + 0.052 * Y + Z * 0.006,
        pocket + s * 0.030 * X + 0.052 * Y + Z * 0.006,
        0.005,
        9,
    )
    # Air ducts aft of the door
    paint(carbon, [(-0.869, 0.263), (-0.709, 0.261), (-0.627, 0.582), (-0.935, 0.776)], 0.045)
    paint(black, [(-0.839, 0.323), (-0.747, 0.305), (-0.674, 0.565), (-0.92, 0.719)], 0.053)
    for i in range(5):
        pipe(
            graphite,
            [
                side(s, y, 0.364 + i * 0.046 + 0.049 * t, 0.059)
                for t in steps(0, 1, 5)
                for y in [mix(-0.758, -0.846 - 0.009 * i, t)]
            ],
            0.009,
        )
    # Streamlined mirror shells. The back of each shell is a rounded
    # rectangle with a rolled lip and an inset metal-coated reflector.
    pivot = Vector((s * 0.973, 0.505, 1.059))
    rot = Matrix.Rotation(-s * 0.216, 3, "Z") @ Matrix.Rotation(-s * 0.074, 3, "Y")

    def mirror(t, ring):
        y, w, h = ring

        def rounded(value):
            return (1 if value >= 0 else -1) * abs(value) ** 0.71

        return pivot + rot @ Vector((rounded(cos(t)) * w, y, rounded(sin(t)) * h))

    for mat, profile in [
        (
            orange if ARCTIC else accent_paint,
            [
                (0.084, 0.002, 0.001),
                (0.078, 0.043, 0.023),
                (0.061, 0.078, 0.036),
                (0.032, 0.099, 0.048),
                (0, 0.105, 0.053),
                (-0.022, 0.105, 0.054),
            ],
        ),
        (
            carbon,
            [
                (-0.022, 0.105, 0.054),
                (-0.042, 0.104, 0.055),
                (-0.059, 0.101, 0.054),
                (-0.063, 0.095, 0.051),
                (-0.062, 0.089, 0.044),
                (-0.054, 0.088, 0.043),
            ],
        ),
        (alloy, [(-0.054, 0.088, 0.043), (-0.059, 0.046, 0.021), (-0.061, 0.001, 0.001)]),
    ]:
        part.grid(mat, steps(0, 2 * pi, 24), profile, mirror, True)
    rod(carbon, (s * 0.774, 0.607, 0.957), (s * 0.835, 0.553, 0.986), 0.046, 12, 0.029)
    rod(carbon, (s * 0.824, 0.562, 0.983), (s * 0.936, 0.511, 1.034), 0.029, 12, 0.022)
    rod(steel, (s * 0.906, 0.522, 1.018), (s * 0.914, 0.519, 1.022), 0.025, 12)

    # Arch edge, fasteners and mudflaps
    for cy in [-axle, axle]:

        def arch(th, d, h):
            y = cy + (R + d) * cos(th)
            z = 0.338 + (R + d) * sin(th)
            return side(s, y, z, h)

        for col, inner, outer, h, depth in [
            (carbon, 0, 0.043, 0.012, 0.014),
            (graphite, 0.009, 0.039, 0.016, 0.016),
            (carbon, 0.039, 0.055, 0.016, 0),
        ]:
            ribbon(
                col, lambda th, t: arch(th, mix(inner, outer, t), mix(h, depth, t)), 0, pi, 0, 1, 42, 2, s > 0
            )
        for th in steps(0.139, pi - 0.139, 10):
            pt = Vector(arch(th, 0.026, 0.019))
            rod(steel, pt, pt + s * X * 0.006, 0.007, 6)
        panel(
            carbon,
            [
                (s * x, cy - 0.395, z)
                for x, z in [(0.711, 0.065), (1.006, 0.065), (1.006, 0.354), (0.711, 0.354)]
            ],
            -Y,
            0.018,
        )
        box(accent_paint, (s * 0.858, cy - 0.405, 0.091), (0.288, 0.009, 0.021))
        for flank in (-1, 1):
            pipe(carbon, [side(s, cy + flank * (R + 0.017), z, 0.01) for z in steps(0.168, 0.356, 6)], 0.016)


part.section("06   Rear bumper, diffuser and lights")
vinyl("deck", lambda u, v: top((u - 0.5) * 1.31, mix(-1.922, -2.063, v), 0.005), 32, 4)


# Hatch and rear bumper
def aft(m, pts, d, l=22, k=2):
    band(m, lambda x, z: rear(x, z, d), pts, l, k)


def turn_fitting(surface, x, z, start, sections, segments=24, rake=0):
    """Turn a stepped (radius, depth) section on the bumper, with a welded seam."""

    def ring(r, d):
        return [
            surface(x + r * cos(t), z + r * sin(t), d + rake * r * sin(t))
            for t in steps(0, 2 * pi, segments)[:-1]
        ]

    a = ring(*start)
    faces = [(i, j, segments + j, segments + i) for i in range(segments) for j in [(i + 1) % segments]]
    for mat, r, d in sections:
        if r == 0:
            quad(mat, a, Y if surface == front else -Y)
            break
        b = ring(r, d)
        part.patch(mat, a + b, faces, smooth=True, flip=surface == front)
        a = b


aft(carbon, [(-0.867, 0.15), (0.867, 0.15), (0.89, 0.438), (-0.89, 0.438)], 0.016)
aft(graphite, [(-0.85, 0.336), (0.85, 0.336), (0.88, 0.512), (-0.88, 0.512)], 0.019)
aft(accent_paint, [(-0.893, 0.442), (0.893, 0.442), (0.903, 0.598), (-0.903, 0.598)], 0.024)
aft(carbon, [(-0.895, 0.692), (0.895, 0.692), (0.891, 0.84), (-0.891, 0.84)], 0.012)
aft(graphite, [(-0.569, 0.662), (0.569, 0.662), (0.607, 0.79), (-0.607, 0.79)], 0.019)
aft(lens, [(-0.573, 0.746), (0.573, 0.746), (0.572, 0.784), (-0.572, 0.784)], 0.027)
# Split light guide with a row of isolated red emitters behind the upper edge.
aft(brake, [(-0.591, 0.753), (0.591, 0.753), (0.591, 0.762), (-0.591, 0.762)], 0.032)
for x in steps(-0.441, 0.441, 32):
    ribbon(brake, lambda u, v: rear(u, v, 0.031), x - 0.009, x + 0.009, 0.77, 0.776, 1)
# Recessed number plate and controls
box(carbon, (0, -2.099, 0.566), (0.499, 0.036, 0.152), 0.012)
box(yellow, (0, -2.119, 0.564), (0.463, 0.008, 0.118), 0.004)
decal(black, "GDB  " + number, lambda u, v: (u, -2.126, 0.565 + v), 0.365, 0.082, -Y, cond, 1.21)
vinyl("tail", lambda u, v: rear(0.444 * (u - 0.5), 0.743 - 0.103 * v, 0.035))
for s in [-1, 1]:
    for mat, pts, d in [
        (accent_paint, [(0.309, 0.497), (0.91, 0.47), (0.919, 0.694), (0.775, 0.722)], 0.029),
        (stripe, [(0.411, 0.405), (0.527, 0.405), (0.837, 0.618), (0.762, 0.631)], 0.037),
        (carbon, [(0.639, 0.278), (0.856, 0.255), (0.871, 0.508), (0.748, 0.505)], 0.048),
        (black, [(0.683, 0.321), (0.834, 0.305), (0.848, 0.469), (0.761, 0.469)], 0.056),
        (carbon, [(0.452, 0.713), (0.782, 0.545), (0.90, 0.832), (0.379, 0.842)], 0.04),
        (lens, [(0.498, 0.72), (0.809, 0.618), (0.901, 0.815), (0.404, 0.824)], 0.046),
        (brake, [(0.464, 0.763), (0.886, 0.753), (0.899, 0.798), (0.435, 0.797)], 0.052),
        (brake, [(0.785, 0.661), (0.84, 0.649), (0.891, 0.764), (0.814, 0.779)], 0.055),
        (brake, [(0.565, 0.71), (0.803, 0.661), (0.815, 0.689), (0.526, 0.735)], 0.059),
        (alloy, [(0.601, 0.732), (0.757, 0.712), (0.771, 0.728), (0.592, 0.747)], 0.061),
    ]:
        aft(mat, [(x * s, z) for x, z in pts], d, 10, 3)
    for i in range(4):
        pipe(
            steel, [rear(s * x, 0.333 + i * 0.035, 0.061) for x in steps(0.712 + i * 0.019, 0.835, 6)], 0.004
        )
    # A fluted reflector behind the clear reversing strip, plus angled separators
    # in the two red bars. Leave the perimeter lit for the braking silhouette.
    for i in range(9):
        x = 0.604 + i * 0.017
        z = 0.74 - (x - 0.604) * 0.135
        ribbon(
            steel,
            lambda t, v: rear(s * (x + 0.009 * v + t), z - v * 0.012, 0.064),
            0,
            0.004,
            0,
            1,
            1,
            1,
            s > 0,
        )
    for i in range(9):
        x = 0.494 + i * 0.036
        z = 0.763 - 0.01 * i / 10
        ribbon(
            lens,
            lambda t, v: rear(s * (x + 0.017 * v + t), mix(z, 0.798, v), 0.058),
            0,
            0.006,
            0,
            1,
            1,
            1,
            s < 0,
        )
    for i in range(3):
        z = 0.675 + 0.025 * i
        x = 0.806 + 0.406 * (z - 0.675)
        ribbon(
            lens,
            lambda u, v: rear(s * (x + u), z - 0.27 * u + v, 0.061),
            -0.028,
            0.028,
            0,
            0.005,
            2,
            1,
            s < 0,
        )
    band(
        accent_paint,
        lambda y, z: side(s, y, z, 0.012),
        [(tail, 0.461), (-1.683, 0.303), (-1.691, 0.433), (tail, 0.719)],
        19,
        6,
    )
    band(
        carbon,
        lambda y, z: side(s, y, z, 0.018),
        [(tail, 0.618), (-1.753, 0.807), (-1.716, 0.873), (tail, 0.827)],
        19,
        5,
    )
    band(
        brake,
        lambda y, z: side(s, y, z, 0.022),
        [(tail, 0.752), (-1.761, 0.841), (-1.735, 0.855), (tail, 0.797)],
        19,
        3,
    )
    # Side return and bumper winglets
    for i in range(3):
        box(
            carbon, (s * 0.906, -1.865, 0.227 + i * 0.057), (0.093, 0.38, 0.021), 0.031, (0.12, 0, -s * 0.102)
        )
    # Hatch clasp and seam
    pipe(
        graphite,
        [rear(s * x, z, 0.017) for x, z in [(0.332, 0.633), (0.529, 0.618), (0.562, 0.604), (0.538, 0.589)]],
        0.005,
    )
    rod(steel, (s * 0.405, -2.1, 0.626), (s * 0.405, -2.115, 0.626), 0.022, 9)
    box(carbon, (s * 0.404, -2.122, 0.628), (0.011, 0.006, 0.026))
    # Straked diffuser and recessed screws
    for i in range(3):
        panel(
            carbon,
            [
                (s * (0.294 + i * 0.151), y, z)
                for y, z in [(-2.152, 0.139), (-1.37, 0.137), (-1.432, 0.254), (-2.14, 0.278)]
            ],
            X,
            0.027,
        )
    for x in steps(0.267, 0.609, 6):
        pt = Vector(rear(s * x, 0.347, 0.029))
        rod(steel, pt, pt - 0.014 * Y, 0.006, 6)
box(carbon, (0, -1.942, 0.178), (1.775, 0.301, 0.046), 0.073)
aft(black, [(-0.263, 0.198), (0.263, 0.198), (0.191, 0.409), (-0.191, 0.409)], 0.048)
# Riveted thermal shield flanking the exhausts.
for s in (-1, 1):
    for z in steps(0.226, 0.384, 3):
        x = s * (0.257 - (z - 0.198) * 0.332)
        turn_fitting(
            rear,
            x,
            z,
            (0.009, 0.045),
            [(steel, 0.009, 0.052), (alloy, 0.004, 0.054), (black, 0, 0.054)],
            segments=6,
        )
for x in [-0.152, 0, 0.152] if TARMAC else [-0.085, 0.085]:
    # Rolled stainless lip, collar seam and a recessed, soot-darkened inner bore.
    turn_fitting(
        rear,
        x,
        0.291,
        (0.074, 0.027),
        [
            (steel, 0.071, 0.075),
            (alloy, 0.073, 0.078),
            (graphite, 0.071, 0.081),
            (steel, 0.067, 0.112),
            (alloy, 0.068, 0.119),
            (alloy, 0.064, 0.121),
            (steel, 0.061, 0.118),
            (graphite, 0.061, 0.108),
            (carbon, 0.061, 0.068),
            (black, 0, 0.068),
        ],
        segments=32,
        rake=0.199,
    )
# Tow strap at diffuser
for dx in [-0.033, 0.033]:
    rod(accent_paint, (-0.449 + dx, -2.08, 0.282), (-0.449 + dx, -2.17, 0.228), 0.012)
rod(accent_paint, (-0.483, -2.17, 0.228), (-0.416, -2.17, 0.228), 0.012)
part.section("07   Rear aero")
# Multi-element wing with airfoil profile and individual end plates
for s in [-1, 1]:
    panel(
        carbon,
        [(s * 0.496, y, z) for y, z in [(-1.283, 1.417), (-1.474, 1.337), (-1.978, 1.471), (-1.942, 1.537)]],
        s * X,
        0.029,
    )
    if not TARMAC:
        panel(
            graphite,
            [
                (s * 0.498, y, z)
                for y, z in [(-1.85, 1.326), (-1.898, 1.333), (-1.682, 1.453), (-1.642, 1.44)]
            ],
            X,
            0.028,
        )
    tip = [
        (-2.132, 1.652),
        (-2.135, 1.358),
        (-2.071, 1.309),
        (-1.864, 1.291),
        (-1.551, 1.415),
        (-1.595, 1.512),
    ]
    if TARMAC:
        tip = [
            (-2.153, 1.663),
            (-2.154, 1.348),
            (-2.089, 1.327),
            (-1.817, 1.345),
            (-1.495, 1.448),
            (-1.609, 1.518),
        ]
        panel(
            accent_paint,
            [(s * 0.9, y, z) for y, z in [(-2.146, 1.37), (-2.146, 1.32), (-1.949, 1.326), (-1.708, 1.398)]],
            s * X,
            0.009,
        )
    panel(carbon, [(s * 0.888, y, z) for y, z in tip], s * X, 0.021)
    panel(
        accent_paint,
        [(s * 0.902, y, z) for y, z in [(-2.119, 1.629), (-2.119, 1.556), (-1.732, 1.521), (-1.691, 1.524)]],
        s * X,
        0.004,
    )
    decal(ink, number, lambda u, v: (s * 0.908, -1.928 + s * u, 1.439 + v), 0.241, 0.134, X * s, cond)
    for y, z in [(-2.103, 1.52), (-1.68, 1.464), (-2.082, 1.347)]:
        rod(steel, (s * 0.897, y, z), (s * 0.91, y, z), 0.011, 7)
wing_sections = [(carbon, 1.495, 0.393, -1.675, 0.908)]
if not TARMAC:
    wing_sections.append((graphite, 1.322, 0.188, -1.924, 0.888))
for mat, h, chord, station, span in wing_sections:
    airfoil = [
        (0.0, 0.0),
        (0.16, -0.025),
        (0.39, -0.029),
        (0.78, -0.005),
        (1.0, 0.026),
        (1.0, 0.047),
        (0.674, 0.033),
        (0.198, 0.021),
        (0.044, 0.013),
        (0.0, 0.0),
    ]
    part.grid(
        mat,
        steps(-span, span, 12),
        airfoil,
        lambda x, p: (x, station - p[0] * chord, h + p[1] + 0.017 * (x / span) ** 4),
    )
box(accent_paint, (0, -2.071, 1.546), (1.78, 0.012, 0.027), 0.004)


# The top face follows the actual camber of the upper blade.
def wing_print(u, v):
    x = (u - 0.5) * 1.79
    t = 0.065 + 0.905 * v
    h = curve([(0.044, 0.013), (0.198, 0.021), (0.674, 0.033), (1, 0.047)], t)
    return (x, -1.675 - t * 0.393, 1.499 + h + 0.017 * (x / 0.908) ** 4)


vinyl("wing", wing_print, 32, 10)
box(carbon, (0, -1.596, 1.367), (1.314, 0.161, 0.041), 0.016, (0.155, 0, 0))
box(brake, (0, -1.683, 1.363), (0.415, 0.01, 0.025))


part.section("08   Front aero, lights and cooling")


# Nose, brake ducts, radiator and hood tie-downs
def fore(m, pts, d, l=20, k=2):
    band(m, lambda x, z: front(x, z, d), pts, l, k, True)


for mat, pts, d in [
    (accent_paint, [(-0.833, 0.177), (0.833, 0.177), (0.855, 0.442), (-0.855, 0.442)], 0.011),
    (carbon, [(-0.692, 0.186), (0.692, 0.186), (0.46, 0.618), (-0.46, 0.618)], 0.028),
    (black, [(-0.619, 0.234), (0.619, 0.234), (0.448, 0.578), (-0.448, 0.578)], 0.036),
    (graphite, [(-0.426, 0.613), (0.426, 0.613), (0.367, 0.685), (-0.367, 0.685)], 0.011),
    (carbon, [(-0.875, 0.147), (0.875, 0.147), (0.85, 0.203), (-0.85, 0.203)], 0.061),
]:
    fore(mat, pts, d)
# Intercooler fins behind an open hexagonal stone guard. Each cell curves around
# the nose and has a chamfered face and recessed wall to catch grazing light.
for z in steps(0.245, 0.567, 18):
    w = 0.612 - (z - 0.234) * 0.5
    ribbon(graphite, lambda u, v: front(u, v, 0.039), -w, w, z, z + 0.0035, 16, 1, True)
cell = 0.024
pitch = sqrt(3) * cell
for row in range(9):
    z = 0.262 + row * 1.5 * cell
    for col in range(-14, 15):
        x = pitch * (col + (row % 2) * 0.5)
        if abs(x) + pitch * 0.5 > 0.619 - (z - 0.234 + cell * 0.5) * 0.5:
            continue
        rays = [pi / 6 + i * pi / 3 for i in range(6)]
        outer, bevel, inner = [
            [front(x + r * cos(t), z + r * sin(t), d) for t in rays]
            for r, d in [(cell, 0.056), (0.021, 0.054), (0.021, 0.04)]
        ]
        faces = [(i, (i + 1) % 6, (i + 1) % 6 + 6, i + 6) for i in range(6)]
        part.patch(graphite, outer + bevel, faces, flip=True)
        part.patch(carbon, bevel + inner, faces, flip=True)
vinyl("radiator", lambda u, v: front(0.714 * (0.5 - u), 0.506 - 0.204 * v, 0.064))
for s in [1, -1]:
    for mat, pts, d in [
        (carbon, [(0.582, 0.259), (0.827, 0.226), (0.842, 0.476), (0.484, 0.531)], 0.039),
        (black, [(0.631, 0.274), (0.792, 0.264), (0.808, 0.431), (0.529, 0.491)], 0.045),
        (carbon, [(0.432, 0.524), (0.828, 0.453), (0.845, 0.629), (0.316, 0.672)], 0.051),
        (glass, [(0.461, 0.538), (0.814, 0.497), (0.833, 0.618), (0.35, 0.654)], 0.057),
        (led, [(0.367, 0.635), (0.816, 0.599), (0.821, 0.619), (0.351, 0.655)], 0.066),
        (led, [(0.75, 0.52), (0.778, 0.517), (0.807, 0.612), (0.791, 0.608)], 0.068),
        (led, [(0.465, 0.537), (0.761, 0.518), (0.763, 0.526), (0.453, 0.547)], 0.063),
    ]:
        fore(mat, [(x * s, z) for x, z in pts], d, 10, 3)
    # Three optical modules per side. Recessed rings and reflectors isolate
    # the bright emitter from the thin running light across the top.
    for x, z, r in [(0.516, 0.586, 0.038), (0.618, 0.578, 0.035), (0.704, 0.566, 0.031)]:
        turn_fitting(
            front,
            s * x,
            z,
            (r, 0.054),
            [
                (black, r, 0.071),
                (steel, 0.94 * r, 0.075),
                (alloy, 0.84 * r, 0.075),
                (graphite, 0.79 * r, 0.07),
                (glass, 0.75 * r, 0.063),
                (steel, 0.61 * r, 0.061),
                (glass, 0.48 * r, 0.071),
                (led, 0.39 * r, 0.076),
                (led, 0, 0.076),
            ],
            segments=20,
        )
    for x in [0.405, 0.419, 0.433]:
        z = 0.619 - (x - 0.405) * 0.105
        ribbon(
            yellow,
            lambda t, v: front(s * (x + t - 0.012 * v), z - 0.018 * v, 0.067),
            0,
            0.007,
            0,
            1,
            1,
            1,
            s < 0,
        )
    # Bellmouth ducts and stone deflectors feeding the front brakes.
    turn_fitting(
        front,
        s * 0.706,
        0.36,
        (0.081, 0.043),
        [
            (carbon, 0.076, 0.056),
            (steel, 0.071, 0.057),
            (graphite, 0.056, 0.052),
            (carbon, 0.05, 0.048),
            (black, 0, 0.048),
        ],
        segments=16,
    )
    for i in range(3):
        pipe(
            graphite,
            [front(s * x, 0.301 + i * 0.061, 0.063) for x in steps(0.64 - i * 0.019, 0.798, 4)],
            0.006,
        )
    for i in range(2):
        box(carbon, (s * 0.86, 1.873, 0.221 + i * 0.09), (0.164, 0.467, 0.035), 0.036, (-0.152, 0, s * 0.22))
    band(
        graphite,
        lambda y, z: side(s, y, z, 0.008),
        [(1.74, 0.69), (nose, 0.465), (nose, 0.637), (1.715, 0.735)],
        16,
        6,
        s < 0,
    )
    band(
        led,
        lambda y, z: side(s, y, z, 0.014),
        [(1.809, 0.69), (nose, 0.59), (nose, 0.62), (1.803, 0.709)],
        13,
        2,
        s < 0,
    )
    band(
        accent_paint,
        lambda y, z: side(s, y, z, 0.014),
        [(1.675, 0.269), (nose, 0.193), (nose, 0.43), (1.679, 0.468)],
        16,
        4,
        s < 0,
    )
    for mat, a, b, n, f, d in [
        (carbon, 0.338, 0.624, 1.058, 1.644, 0.018),
        (black, 0.353, 0.605, 1.085, 1.628, 0.027),
    ]:
        part.grid(
            mat,
            steps(a, b, 5),
            steps(n, f, 10),
            lambda x, y: top(s * (x - 0.114 * ramp(1.05, 1.64, y)), y, d),
            s < 0,
        )
    for i in range(7):
        y = 1.115 + i * 0.073
        ribbon(
            graphite,
            lambda x, v: top(s * (x - 0.014 * i), y + v * 0.038, 0.031 + v * 0.018),
            0.341,
            0.599,
            0,
            1,
            8,
            1,
            s < 0,
        )
    p = Vector(top(s * 0.545, 1.833, 0.006))
    rod(carbon, p, p + 0.014 * Z, 0.044, 16)
    rod(alloy, p + 0.014 * Z, p + 0.02 * Z, 0.023, 12)
    rod(steel, p + 0.021 * Z - 0.041 * X, p + 0.021 * Z + 0.041 * X, 0.005)
box(carbon, (0, 2.024, 0.159), (1.721, 0.332, 0.038), 0.115)


# Wrapped lamp lenses and fascia returns bridge curved bumper ends to the corners.
def return_panel(s, y, m, x, z0, z1, d, side_z0, side_z1, side_depth):
    def point(t, f):
        a = Vector(cap(y == nose, s * x, mix(z0, z1, f), d))
        b = Vector(side(s, y, mix(side_z0, side_z1, f), side_depth))
        v = mix(a, b, t)
        v.x += s * 0.014 * sin(pi * t)
        v.y += (0.007 if y == nose else -0.007) * sin(pi * t)
        return v

    ribbon(m, point, 0, 1, 0, 1, 5, 6, s * (1 if y == tail else -1) < 0)


for s in (-1, 1):
    return_panel(s, tail, accent_paint, 0.868, 0.447, 0.666, 0.031, 0.461, 0.668, 0.012)
    return_panel(s, tail, carbon, 0.845, 0.185, 0.449, 0.028, 0.171, 0.47, 0.018)
    return_panel(s, tail, carbon, 0.862, 0.627, 0.828, 0.045, 0.618, 0.827, 0.018)
    return_panel(s, tail, lens, 0.846, 0.67, 0.812, 0.056, 0.669, 0.806, 0.021)
    return_panel(s, tail, brake, 0.866, 0.748, 0.798, 0.058, 0.753, 0.797, 0.023)
    return_panel(s, nose, accent_paint, 0.818, 0.203, 0.442, 0.013, 0.193, 0.431, 0.016)
    return_panel(s, nose, carbon, 0.812, 0.232, 0.482, 0.045, 0.223, 0.466, 0.021)
    return_panel(s, nose, carbon, 0.805, 0.47, 0.632, 0.056, 0.465, 0.637, 0.014)
    return_panel(s, nose, led, 0.807, 0.595, 0.62, 0.068, 0.59, 0.62, 0.016)
    # Front bumper cheek dive planes
    for i in range(2):
        pts = [
            (s * x, y, z + i * 0.085)
            for x, y, z in [
                (0.824, 2.045, 0.30),
                (0.919, 1.99, 0.31),
                (0.995, 1.783, 0.366),
                (0.933, 1.757, 0.363),
            ]
        ]
        panel(carbon, pts, Z, 0.018)
    # Black washer nozzles in machined bezels and quarter-turn mesh fasteners.
    turn_fitting(
        front,
        s * 0.776,
        0.471,
        (0.017, 0.047),
        [(graphite, 0.017, 0.059), (steel, 0.012, 0.061), (black, 0, 0.061)],
        segments=12,
    )
    for x in (0.122, 0.349, 0.536):
        turn_fitting(
            front,
            s * x,
            0.218,
            (0.01, 0.025),
            [(graphite, 0.009, 0.038), (steel, 0.005, 0.04), (black, 0, 0.04)],
            segments=8,
        )

# Distinct homologation kits share only the mounting points.
if ALPINE or TARMAC or ARCTIC:
    part.section("08b   Stage equipment")
if ALPINE:
    # Cold-weather kit. Four anti-vibration lamp pods on a two-point mounting rail.
    for s in (-1, 1):
        box(carbon, (s * 0.276, 1.907, 0.808), (0.094, 0.257, 0.174), 0.025, (-0.24, 0, 0))
        rod(steel, (s * 0.299, 1.89, 0.734), (s * 0.414, 1.905, 0.886), 0.015)
        for j in (0, 1):
            axis = Vector((s * (0.03 + j * 0.182), 1, 0.042)).normalized()
            pos = Vector((s * (0.151 + 0.3 * j), 1.967 - j * 0.039, 0.948 - 0.036 * j))

            def element(m, b, e, rad, rad2):
                rod(m, pos + axis * b, pos + axis * e, rad, 24, rad2)

            element(graphite, -0.194, -0.063, 0.047, 0.137)
            element(carbon, -0.068, 0.062, 0.142, 0.142)
            element(accent_paint, 0.019, 0.041, 0.145, 0.145)
            element(alloy, 0.062, 0.069, 0.131, 0.13)
            element(black, 0.069, 0.074, 0.119, 0.12)
            element(led, 0.074, 0.078, 0.111, 0.106)
            element(alloy, 0.078, 0.082, 0.033, 0.036)
            for offset in (-0.053, 0, 0.053):
                a = pos + axis * 0.085 + Vector((offset, 0, 0.099))
                rod(graphite, a, a - 0.20 * Z, 0.003, 5)
        # Larger flaps and suspension debris guards
        for y in [-axle, axle]:
            box(accent_paint, (s * 0.875, y - 0.412, 0.122), (0.268, 0.008, 0.106), 0.003)
            decal(carbon, number, lambda u, v: (s * 0.878 + u, y - 0.418, 0.123 + v), 0.102, 0.067, -Y, cond)
        for dx in range(3):
            panel(
                accent_paint,
                [
                    (s * (0.487 + 0.137 * dx), y, z)
                    for y, z in [(-2.05, 1.55), (-2.05, 1.606), (-1.742, 1.528), (-1.737, 1.519)]
                ],
                s * X,
                0.009,
            )
    box(carbon, (0, 1.904, 0.845), (1.014, 0.064, 0.081), 0.024)
    # Rear high visibility chevrons and rain lamp
    for s in (-1, 1):
        for i in range(3):
            x = 0.281 + i * 0.058
            aft(
                ink,
                [(s * x, 0.502), (s * (x + 0.032), 0.502), (s * (x + 0.09), 0.579), (s * (x + 0.058), 0.579)],
                0.048,
                3,
            )
    box(carbon, (0, -2.156, 0.42), (0.122, 0.031, 0.062), 0.012)
    for i in range(5):
        for j in range(2):
            v = Vector(((i - 2) * 0.019, -2.166, 0.411 + j * 0.018))
            rod(brake, v, v - Y * 0.011, 0.007, 6)
elif ARCTIC:
    # Split the lamp rail around the centre duct. The outer pair lights the
    # apex through a hairpin while the inner beams point up the road.
    for s in (-1, 1):
        box(carbon, (s * 0.405, 1.948, 0.791), (0.429, 0.19, 0.082), 0.032, (-0.16, 0, 0))
        box(orange, (s * 0.405, 2.041, 0.777), (0.405, 0.013, 0.018), 0.005)
        for j in (0, 1):
            axis = Vector((s * (0.034 + j * 0.257), 1, 0.032)).normalized()
            pos = Vector((s * (0.298 + 0.22 * j), 1.992 - j * 0.036, 0.926 - 0.015 * j))
            # Finned housing, orange bezel, stepped reflector and four emitters.
            rod(steel, pos - Z * 0.146, pos, 0.025)
            for mat, start, end, r, r2 in [
                (graphite, -0.131, -0.071, 0.054, 0.094),
                (carbon, -0.073, 0.021, 0.102, 0.106),
                (orange, 0.02, 0.032, 0.107, 0.107),
                (black, 0.032, 0.038, 0.102, 0.095),
                (alloy, 0.038, 0.044, 0.089, 0.078),
                (glass, 0.044, 0.049, 0.076, 0.074),
            ]:
                rod(mat, pos + axis * start, pos + axis * end, r, 20, r2)
            for k in range(3):
                p = pos - axis * (0.017 + k * 0.021)
                rod(graphite, p, p - 0.007 * axis, 0.105, 20, closed=False)
            for dx in (-0.031, 0.031):
                for dz in (-0.031, 0.031):
                    p = pos + 0.048 * axis + dx * axis.cross(Z) + dz * Z
                    rod(led, p, p + 0.007 * axis, 0.027, 10, 0.023)

        # Deep urethane flaps, retaining straps and a reflective band across
        # the rear wing make the car easy to pick out against the snow.
        for y in (-axle, axle):
            box(orange, (s * 0.864, y - 0.414, 0.124), (0.281, 0.012, 0.201), 0.004)
            box(stripe, (s * 0.864, y - 0.422, 0.063), (0.279, 0.01, 0.024))
            for x in (0.747, 0.981):
                rod(steel, (s * x, y - 0.425, 0.195), (s * x, y - 0.423, 0.134), 0.007)
        box(orange, (s * 0.794, -2.08, 1.546), (0.185, 0.013, 0.026))
        for i in range(3):
            x = 0.27 + i * 0.062
            aft(
                ink,
                [(s * x, 0.494), (s * (x + 0.032), 0.494), (s * (x + 0.095), 0.575), (s * (x + 0.063), 0.575)],
                0.052,
                3,
            )
elif TARMAC:
    # Extended undertray, side fences, dive planes and sawtooth rear airfoil.
    box(carbon, (0, 1.911, 0.142), (1.798, 0.622, 0.039), 0.114)
    box(accent_paint, (0, 2.22, 0.148), (1.581, 0.019, 0.026), 0.007)
    for s in (-1, 1):
        box(carbon, (s * 0.921, 0, 0.144), (0.171, 1.691, 0.04), 0.018)
        box(accent_paint, (s * 0.999, 0.0, 0.139), (0.021, 1.672, 0.026), 0.008)
        for y in [-0.764, 0.62]:
            panel(
                carbon,
                [(s * 0.997, t, z) for t, z in [(y - 0.078, 0.143), (y + 0.16, 0.147), (y - 0.066, 0.296)]],
                s * X,
                0.019,
            )
        for i in range(3):
            x = s * (0.592 + 0.117 * i)
            panel(
                carbon,
                [(x, y, z) for y, z in [(-2.107, 1.516), (-2.109, 1.611), (-1.797, 1.526), (-1.792, 1.495)]],
                X,
                0.012,
            )
        for i in range(2):
            panel(
                carbon,
                [
                    (s * (0.72 + i * 0.13), y, z)
                    for y, z in [(-2.17, 0.132), (-2.157, 0.326), (-1.953, 0.365), (-1.851, 0.151)]
                ],
                X,
                0.022,
            )
            box(accent_paint, (s * (0.72 + i * 0.13), -2.17, 0.224), (0.027, 0.015, 0.174))
    box(carbon, (0, -2.092, 1.558), (1.795, 0.035, 0.081), 0.017, (-0.16, 0, 0))
    box(accent_paint, (0, -2.113, 1.561), (1.775, 0.022, 0.057), 0.009, (-0.16, 0, 0))
    vinyl("blade", lambda u, v: (0.625 * (u - 0.5), -2.13, 1.596 - 0.071 * v))

# The cabin is visible through the polycarbonate. Keep the door cards and
# equipment on the sprung body and the roof bars inside the window perimeter.
part.section("09   Monocoque and safety cell")
box(carbon, (0, -0.35, 0.31), (1.54, 2.93, 0.12), 0.06)
box(carbon, (0, -1.59, 0.664), (1.41, 0.32, 0.585), 0.06)
box(black, (0, 0.661, 0.646), (1.43, 0.301, 0.546), 0.05)
for s in [-1, 1]:
    # Trim the sill at the window line, covering the rack and wheel wells.
    part.grid(
        carbon,
        steps(-1.79, 0.79, 38),
        [0, 0.82, 1],
        lambda y, t: (s * (0.69 - 0.035 * sin(pi * t)), y, mix(0.349, belt(y) - 0.056, t)),
        s > 0,
    )
    box(graphite, (s * 0.675, -0.035, 0.705), (0.039, 0.971, 0.168), 0.018)
    panel(
        carbon,
        [(s * 0.65, y, z) for y, z in [(-0.31, 0.7), (0.188, 0.7), (0.11, 0.757), (-0.18, 0.775)]],
        X,
        0.019,
    )
    pipe(accent_paint, [(s * 0.638, 0.061, 0.758), (s * 0.619, 0, 0.708), (s * 0.638, -0.045, 0.754)], 0.009)
    # Bent front leg, main hoop and rear stays with gusseted intersections.
    pipe(
        alloy,
        [
            (s * 0.624, 0.499, 0.373),
            (s * 0.631, 0.538, 0.985),
            (s * 0.563, 0.105, 1.28),
            (s * 0.536, -0.086, 1.376),
            (s * 0.538, -0.59, 1.394),
        ],
        0.022,
        9,
    )
    pipe(
        alloy,
        [
            (s * 0.627, -0.613, 0.374),
            (s * 0.614, -0.626, 1.035),
            (s * 0.553, -0.586, 1.356),
            (s * 0.493, -0.589, 1.405),
            (0, -0.589, 1.424),
        ],
        0.026,
        10,
    )
    rod(alloy, (s * 0.51, -0.594, 1.389), (s * 0.572, -1.489, 0.912), 0.023)
    rod(alloy, (s * 0.503, -0.63, 1.35), (-s * 0.554, -1.523, 0.811), 0.019)
    rod(alloy, (s * 0.601, -0.623, 0.476), (s * 0.62, 0.518, 0.901), 0.022)
    rod(alloy, (s * 0.597, -0.625, 0.931), (s * 0.62, 0.505, 0.475), 0.023)
    rod(rubber, (s * 0.536, -0.092, 1.376), (s * 0.538, -0.548, 1.394), 0.032, 10)
    rod(rubber, (s * 0.61, -0.62, 1.031), (s * 0.555, -0.585, 1.34), 0.037, 10)
    panel(steel, [(s * 0.58, y, z) for y, z in [(-0.607, 1.364), (-0.579, 1.265), (-0.44, 1.365)]], X, 0.016)
    for y, z in [(-0.575, 1.318), (-0.506, 1.347)]:
        rod(carbon, (s * 0.571, y, z), (s * 0.59, y, z), 0.009)
    rod(alloy, (s * 0.53, -0.58, 1.393), (-s * 0.533, -0.084, 1.371), 0.017)
rod(alloy, (-0.537, -0.083, 1.375), (0.537, -0.083, 1.375), 0.022)
rod(alloy, (-0.59, -0.813, 1.019), (0.59, -0.813, 1.019), 0.023)
box(carbon, (0, -1.36, 0.887), (1.34, 0.55, 0.119), 0.028)
box(graphite, (0, -1.239, 0.992), (0.462, 0.269, 0.135), 0.039)
for x in (-0.15, 0.15):
    box(accent_paint, (x, -1.239, 0.997), (0.036, 0.279, 0.143), 0.008)

part.section("10   Competition seats and harnesses")
for s in (-1, 1):
    cx = 0.332 * s
    # Composite bucket, rolled shoulders and side head restraints.
    profile = [
        (0.445, 0.198, -0.163),
        (0.645, 0.219, -0.214),
        (0.836, 0.218, -0.277),
        (1.005, 0.249, -0.359),
        (1.064, 0.237, -0.378),
        (1.101, 0.142, -0.383),
        (1.238, 0.141, -0.393),
        (1.262, 0.092, -0.398),
    ]

    def bucket(u, p):
        z, w, y = p
        return (cx + u * w, y + 0.094 * u * u, z)

    part.grid(carbon, steps(-1, 1, 12), profile, bucket)
    for edge in (-1, 1):
        pipe(graphite, [bucket(edge, p) for p in profile], 0.017)
        box(carbon, (cx + edge * 0.147, -0.303, 1.178), (0.051, 0.212, 0.137), 0.024)
        box(rubber, (cx + edge * 0.124, -0.285, 1.177), (0.028, 0.168, 0.11), 0.012)
        box(carbon, (cx + edge * 0.197, -0.077, 0.55), (0.053, 0.467, 0.234), 0.019)
        slot = cx + edge * 0.08
        box(steel, (slot, -0.326, 1.003), (0.108, 0.056, 0.048), 0.012)
        box(black, (slot, -0.323, 1.002), (0.093, 0.066, 0.034), 0.012)
        # Shoulder webbing continues through the slots onto the harness bar.
        for a, b in [
            ((-0.815, 1.042), (-0.317, 1.002)),
            ((-0.317, 1.002), (-0.221, 0.942)),
            ((-0.221, 0.942), (-0.032, 0.562)),
        ]:
            quad(
                accent_paint,
                [(slot + dx, y, z) for dx, (y, z) in [(-0.034, a), (0.034, a), (0.034, b), (-0.034, b)]],
            )
        box(steel, (slot, -0.182, 0.856), (0.081, 0.018, 0.052), 0.006, (0.4, 0, 0))
    box(rubber, (cx, 0.051, 0.48), (0.361, 0.454, 0.082), 0.037)
    box(rubber, (cx, -0.208, 0.741), (0.326, 0.115, 0.537), 0.045, (0.28, 0, 0))
    box(rubber, (cx, -0.333, 1.167), (0.205, 0.102, 0.147), 0.035)
    box(accent_paint, (cx, -0.277, 1.187), (0.192, 0.009, 0.021), 0.004)
    rod(steel, (cx, -0.018, 0.565), (cx, 0.012, 0.565), 0.038, 12)

part.section("11   Dash, instruments and controls")
box(graphite, (0, 0.557, 0.824), (1.383, 0.391, 0.156), 0.071)
box(carbon, (0, 0.55, 0.904), (1.389, 0.36, 0.064), 0.029)
box(carbon, (-0.325, 0.41, 0.941), (0.354, 0.239, 0.135), 0.049)
box(glass, (-0.325, 0.281, 0.939), (0.3, 0.026, 0.095), 0.012)
for i in range(12):
    box(accent_paint if i < 8 else yellow, (-0.44 + i * 0.021, 0.263, 0.964), (0.013, 0.009, 0.009))
for x in (-0.584, 0.02, 0.572):
    rod(carbon, (x, 0.385, 0.846), (x, 0.337, 0.846), 0.049, 16)
    rod(black, (x, 0.333, 0.846), (x, 0.331, 0.846), 0.041, 16)
    for i in [-1, 0, 1]:
        rod(graphite, (x - 0.03, 0.328, 0.845 + i * 0.016), (x + 0.03, 0.328, 0.845 + i * 0.016), 0.004, 4)
hub_point = Vector((-0.325, 0.143, 0.905))
rod(graphite, hub_point, (-0.325, 0.415, 0.823), 0.046, 14)


def steer_point(a, r=0.158):
    return hub_point + r * Vector((cos(a), 0.281 * sin(a), 0.96 * sin(a)))


for i in range(28):
    pipe(yellow if i == 7 else rubber, [steer_point(2 * pi * j / 28) for j in (i, i + 1)], 0.018, 8)
for a in (0, pi, pi * 1.5):
    rod(carbon, hub_point, steer_point(a), 0.018, 6)
rod(accent_paint, hub_point, hub_point - Y * 0.028, 0.036, 12)
box(carbon, (0, 0.055, 0.526), (0.16, 0.592, 0.27), 0.033)
for x, h in [(-0.045, 0.924), (0.043, 0.805)]:
    rod(alloy, (x, 0.189, 0.578), (x, 0.143, h), 0.012)
    rod(graphite, (x, 0.155, h - 0.08), (x, 0.14, h + 0.019), 0.022, 10)
box(carbon, (0, 0.065, 1.258), (0.259, 0.047, 0.072), 0.022)
box(steel, (0, 0.042, 1.258), (0.234, 0.011, 0.055), 0.004)
rod(black, (0, 0.074, 1.26), (0, 0.09, 1.362), 0.012)

part.section("12   Wheel liners and struts")
# Close the inboard wheel wells behind the brakes. These shields and struts
# stay on the sprung body, clear of the tyres at full steering lock.
for s in [-1, 1]:
    for cy in [-axle, axle]:
        quad(
            black,
            [
                (s * 0.523, cy + dy, z)
                for dy, z in [
                    (-0.40, 0.224),
                    (0.40, 0.224),
                    (0.40, 0.731),
                    (-0.40, 0.731),
                ]
            ],
            s * X,
        )
        rod(steel, (s * 0.625, cy, 0.340), (s * 0.556, cy, 0.730), 0.019)
        rod(graphite, (s * 0.567, cy, 0.665), (s * 0.554, cy, 0.739), 0.043)
        rod(accent_paint, (s * 0.570, cy, 0.651), (s * 0.566, cy, 0.670), 0.047)

body = spawn("Body", part.export("Body"))
body_parts = part
body.location.z = {"07": 0, "alpine": 0.025, "tarmac": -0.026, "arctic": 0.032}[slug]

# Separate wheel assemblies, instanced front/rear so glTF carries only two meshes.
for s in [1, -1]:
    part = Mesh()

    def polar(x, r, th):
        return Vector((s * x, r * cos(th), r * sin(th)))

    def lathe(m, profile, n=48):
        # Share vertices over the 360 degree seam for uninterrupted specular highlights.
        edges = [(i, (i + 1) % n) for i in range(n)]
        part.patch(
            m,
            [polar(x, r, i * 2 * pi / n) for x, r in profile for i in range(n)],
            [
                (j + i, j + k, j + n + k, j + n + i)
                for j in range(0, (len(profile) - 1) * n, n)
                for i, k in edges
            ],
            smooth=True,
            flip=s < 0,
        )

    def hub(m, x1, x2, r, n=28):
        rod(m, (s * x1, 0, 0), (s * x2, 0, 0), r, n)

    # The carcass carries the load below the raised contact blocks. Moulded
    # shoulders and both sidewall beads remain visible at full steering lock.
    lathe(
        rubber,
        [
            (-0.117, 0.208),
            (-0.126, 0.264),
            (-0.121, 0.299),
            (-0.113, 0.314),
            (-0.096, 0.326),
            (-0.070, 0.329),
            (0.070, 0.329),
            (0.096, 0.326),
            (0.113, 0.314),
            (0.121, 0.299),
            (0.127, 0.278),
            (0.126, 0.247),
            (0.121, 0.230),
            (0.113, 0.206),
        ],
    )
    if TARMAC:
        # Four rounded slick ribs separated by three actual drainage channels.
        for j in [-1, 1]:
            for profile in [
                [
                    (0.005, 0.328),
                    (0.006, 0.336),
                    (0.010, 0.338),
                    (0.053, 0.338),
                    (0.058, 0.336),
                    (0.059, 0.328),
                ],
                [
                    (0.069, 0.328),
                    (0.070, 0.336),
                    (0.075, 0.338),
                    (0.091, 0.336),
                    (0.108, 0.329),
                    (0.116, 0.318),
                    (0.121, 0.294),
                ],
            ]:
                lathe(rubber, [(j * x, r) for x, r in profile[::j]])
    elif ARCTIC:
        # Four staggered rows of 30 tapered studs. The tread shoulders slope
        # away from the contact patch, leaving up to 4 mm of exposed metal.
        pitch = 2 * pi / 30
        for i in range(30):
            for j in (-1, 1):
                t = (i + 0.25 * j) * pitch
                for x0, x1, offset, r0, r1 in [
                    (0.003, 0.054, 0.31, 0.334, 0.334),
                    (0.059, 0.109, 0.03, 0.334, 0.328),
                ]:
                    vs = [
                        polar(j * x, r - depth, t + (offset + da + width) * pitch)
                        for depth in (0, 0.012)
                        for x, r, da in [(x0, r0, 0.12), (x1, r1, -0.12)]
                        for width in (-0.38, 0.38)
                    ]
                    part.patch(
                        rubber,
                        vs,
                        [(0, 1, 3, 2), (0, 2, 6, 4), (2, 3, 7, 6), (3, 1, 5, 7), (1, 0, 4, 5)],
                        flip=s * j < 0,
                    )
                    centre = j * (x0 + x1) / 2
                    angle = t + offset * pitch
                    radius = (r0 + r1) / 2
                    rod(
                        alloy,
                        polar(centre, radius - 0.004, angle),
                        polar(centre, radius + 0.004, angle),
                        0.007,
                        6,
                        0.004,
                    )
    else:
        # Opposed gravel chevrons turn over the shoulders. Stagger the two
        # rows by half a pitch to keep successive contact patches overlapping.
        count = 27 if ALPINE else 31
        pitch = 2 * pi / count
        for i in range(count):
            for j in [-1, 1]:
                t = (i + 0.25 * j) * pitch
                vs = [
                    polar(j * x, r - depth, t + pitch * (offset + width))
                    for depth in [0.0, 0.014]
                    for x, r, offset in [(0.004, 0.338, 0.24), (0.091, 0.336, 0), (0.118, 0.318, -0.09)]
                    for width in [-0.35, 0.35]
                ]
                outline = [0, 2, 4, 5, 3, 1, 0]
                part.patch(
                    rubber,
                    vs,
                    [(0, 1, 3, 2), (2, 3, 5, 4)]
                    + [(a, b, b + 6, a + 6) for a, b in zip(outline, outline[1:])],
                    flip=s * j < 0,
                )
    lathe(carbon, [(0.125, 0.242), (0.129, 0.245), (0.126, 0.249)])
    lathe(carbon, [(0.124, 0.287), (0.127, 0.290), (0.122, 0.294)])
    # Raised shoulder ribs and the paint dot for tyre balancing.
    rib = [(0.125, 0.293, 0), (0.119, 0.309, 0.032), (0.119, 0.309, 0.054), (0.125, 0.293, 0.022)]
    for i in range(60):
        t = 2 * pi * i / 60
        quad(carbon, [polar(x, r, t + u) for x, r, u in rib], X * s)
    rod(yellow, polar(0.126, 0.264, 1.35), polar(0.128, 0.264, 1.35), 0.006, 8)

    # Deep barrel, rolled outer lip and machined witness ring.
    wheel = ink if rim is None else rim
    lathe(graphite, [(-0.123, 0.229), (0.112, 0.228), (0.111, 0.194), (-0.123, 0.194)])
    lathe(
        wheel,
        [
            (0.117, 0.228),
            (0.129, 0.229),
            (0.134, 0.225),
            (0.134, 0.215),
            (0.128, 0.208),
            (0.108, 0.204),
            (0.093, 0.197),
            (0.046, 0.197),
        ],
    )
    lathe(orange if ARCTIC else accent_paint, [(0.135, 0.224), (0.135, 0.218)])
    lathe(alloy, [(0.135, 0.216), (0.135, 0.214)])
    hub(black, -0.119, -0.097, 0.204, 36)

    # Two-piece brake rotor. The slotted friction track floats on ten
    # independent bobbins around a stepped, dark anodised centre bell.
    hub(graphite, 0.020, 0.041, 0.177, 40)
    lathe(steel, [(0.037, 0.180), (0.045, 0.180), (0.046, 0.176)])
    lathe(alloy, [(0.046, 0.176), (0.046, 0.106)])
    lathe(steel, [(0.0465, 0.144), (0.0465, 0.142)])
    lathe(steel, [(0.046, 0.106), (0.046, 0.096), (0.042, 0.093)])
    lathe(graphite, [(0.042, 0.093), (0.047, 0.084), (0.066, 0.079), (0.072, 0.061)], 32)
    for i in range(10):
        a = 2 * pi * i / 10
        rod(steel, polar(0.044, 0.086, a), polar(0.052, 0.086, a), 0.006, 6)
        for offset in [0, 0.24]:
            slot = [(0.115, 0), (0.171, 0.155), (0.171, 0.180), (0.115, 0.038)]
            quad(graphite, [polar(0.047, r, a + offset + th) for r, th in slot], X * s)

    # Dished wheel centres and five hex nuts sitting in shadowed counterbores.
    hub(wheel, 0.068, 0.100, 0.073)
    lathe(wheel, [(0.091, 0.073), (0.103, 0.071), (0.107, 0.062), (0.107, 0.032)], 32)
    hub(steel, 0.098, 0.113, 0.033, 22)
    hub(graphite, 0.112, 0.116, 0.028, 20)
    hub(yellow, 0.115, 0.124, 0.020, 6)
    hub(carbon, 0.123, 0.126, 0.013, 12)
    for i in range(5):
        a = 2 * pi * (i + 0.5) / 5
        rod(carbon, polar(0.104, 0.051, a), polar(0.108, 0.051, a), 0.014, 10)
        rod(steel, polar(0.108, 0.051, a), polar(0.119, 0.051, a), 0.010, 6)
        rod(carbon, polar(0.118, 0.051, a), polar(0.120, 0.051, a), 0.005, 6)

    # Six-point cross sections run continuously from hub to rim, giving
    # real bevels along both sides of each spoke and a flat reflective face.
    spokes = {"07": 15, "alpine": 10, "tarmac": 12, "arctic": 8}[slug]
    for i in range(spokes):
        a = 2 * pi * i / spokes
        vs = []
        for x, r, width in [
            (0.105, 0.064, 0.009),
            (0.110, 0.085, 0.010),
            (0.120, 0.160, 0.009),
            (0.130, 0.195, 0.012),
            (0.131, 0.215, 0.016),
        ]:
            half = width * (2.3 if ARCTIC else 1.55 if ALPINE else 1.0)
            # Six pairs on the tarmac wheel fan out towards the rim.
            th = a + ((-1) ** i * (0.13 - 0.72 * (r - 0.064)) if TARMAC else 0)
            for d, w in [(0, 0.68), (0.003, 1.0), (0.027, 0.81)]:
                vs.extend(polar(x - d, r, th + k * w * half / r) for k in [-1, 1])
        outline = [0, 1, 3, 5, 4, 2, 0]
        part.patch(
            wheel,
            vs,
            [
                (j + u, j + u + 6, j + v + 6, j + v)
                for j in range(0, len(vs) - 6, 6)
                for u, v in zip(outline, outline[1:])
            ],
            flip=s < 0,
        )

    # Short metal valve stem tucked behind the barrel lip.
    valve = pi / spokes
    rod(carbon, polar(0.112, 0.211, valve), polar(0.120, 0.198, valve), 0.007)
    rod(alloy, polar(0.120, 0.198, valve), polar(0.129, 0.185, valve), 0.004)
    rod(graphite, polar(0.128, 0.187, valve), polar(0.132, 0.181, valve), 0.005, 6)
    mesh = part.export("Rim" + ("R" if s > 0 else "L"))
    for axis, label in [(axle, "F"), (-axle, "R")]:
        spawn("Wheel" + label + ("R" if s > 0 else "L"), mesh, (s * 0.857, axis, 0.338))

for o in scene.objects:
    print(o.name, len(o.data.vertices), "verts,", sum(len(p.vertices) - 2 for p in o.data.polygons), "tris")
bpy.ops.export_scene.gltf(
    filepath=str(DEST / (model_name + ".glb")),
    export_format="GLB",
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_cameras=False,
    export_lights=False,
)
if "save" in sys.argv:
    body_parts.editable_parts(body)
    body["Livery"] = "Relate × Neo4j / " + topic
    scene.unit_settings.system = "METRIC"
    # Store an uncluttered material preview of the body and its independent axles.
    view = (Vector((0, 0, 0.791)) - Vector((5.1, 5.75, 2.94))).to_track_quat("-Z", "Y")
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.region_3d.view_rotation = view
            space.region_3d.view_distance = 6.5
            space.region_3d.view_location = Vector((0, 0, 0.791))
            space.overlay.show_overlays = False
            space.shading.type = "MATERIAL"

    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "art" / (model_name + ".blend")), compress=True)
if "render" in sys.argv:
    # Studio inspection rig, kept out of the game asset
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.42, 0.54, 0.725, 1)
    bg.inputs["Strength"].default_value = 0.48
    bpy.ops.mesh.primitive_plane_add(size=200)
    floorObject = bpy.context.object
    floorObject.data.materials.append(materials["Steel"])
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 6
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 4
    scene.render.resolution_x = 1240
    scene.render.resolution_y = 848
    scene.render.resolution_percentage = 100

    def lookat(obj, pt):
        obj.rotation_euler = (Vector(pt) - obj.location).to_track_quat("-Z", "Y").to_euler()

    def area(loc, size, power, color):
        data = bpy.data.lights.new("Softbox", "AREA")
        data.energy = power
        data.shape = "RECTANGLE"
        data.size = size
        data.size_y = 0.9 * size
        data.color = color
        obj = spawn("Softbox", data, loc)
        lookat(obj, (0, 0, 0.7))

    area((5.0, 2.0, 6.0), 4.0, 850, (1, 0.95, 0.87))
    area((-3.0, 2.0, 4.0), 2.0, 330, (0.67, 0.84, 1.0))
    area((1.0, -4.0, 3.0), 4.0, 210, (1.0, 0.89, 0.79))
    cam = spawn("Camera", bpy.data.cameras.new("Camera"))
    scene.camera = cam
    for name, loc, pt, lens in [
        ("rear", (4.72, -6.35, 3.28), (0, -0.26, 0.687), 55),
        ("front", (4.62, 6.22, 2.83), (0, 0.18, 0.714), 53),
        ("chase", (0, -6.94, 2.749), (0, -1.0, 0.822), 48),
    ]:
        cam.location = loc
        lookat(cam, pt)
        cam.data.lens = lens
        scene.render.filepath = str(ROOT / "art" / (name + ".png"))
        bpy.ops.render.render(write_still=True)
