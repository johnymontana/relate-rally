"""Artwork and matching UV islands for the Blender shells. No network access."""

import subprocess
from math import cos, pi, sin
from pathlib import Path

MARKS = Path(__file__).with_name("marks")
SIZE = 2048
# Number, shell, main stripe, contrast stripe, keyline, title partner, graph.
KITS = {
    "07": ("07", "f4f8fb", "006bde", "002b43", "64ed88", "neo4j", "SHORTEST PATH"),
    "alpine": ("21", "004397", "00bf66", "8fe3e8", "ceff4c", "relate", "SPANNING TREE"),
    "tarmac": ("33", "071928", "8671ff", "8fe3e8", "faff00", "relate", "EULER CIRCUIT"),
    "arctic": ("46", "e3faff", "00c6e6", "083253", "ff6717", "relate", "SNOWFLAKE GRAPH"),
}
# Texture pixels, top left origin. Leave gutters between islands for mipmaps.
ISLANDS = {
    "hood": (16, 948, 840, 750),
    "roof": (882, 948, 700, 750),
    "wing": (16, 1724, 1070, 220),
    "screen": (1110, 1724, 920, 158),
    "radiator": (1606, 950, 420, 120),
    "hatch": (1606, 1094, 420, 132),
    "tail": (1606, 1250, 420, 98),
    "intake": (1606, 1372, 420, 300),
    "blade": (1110, 1908, 920, 110),
    "deck": (16, 1967, 1070, 69),
}


def uv(island, u, v):
    x, y, w, h = ISLANDS[island]
    return ((x + u * w) / SIZE, 1 - (y + v * h) / SIZE)


def flank_uv(side, y, z):
    # Orthographic wrap in metres. Opposite flanks share the cuts, never the type.
    return ((1024 + 466 * y) / SIZE, 1 - (flank_origin(side) + 466 * (1 - z)) / SIZE)


def flank_origin(side):
    return 48 if side == 1 else 512


def mark(name, cx, cy, w, color="ffffff"):
    source = (MARKS / (name + ".svg")).read_text()
    ratio = 33.2 / 158 if name == "relate" else 130 / 391
    h = w * ratio
    return source.replace("currentColor", "#" + color).replace(
        "<svg ", f'<svg x="{cx - w / 2}" y="{cy - h / 2}" width="{w}" height="{h}" '
    )


def label(word, x, y, size, color="ffffff", gap=2):
    return (
        f'<text x="{x}" y="{y}" text-anchor="middle" font-family="Nimbus Sans Narrow" '
        f'font-size="{size}" font-weight="bold" font-style="italic" '
        f'letter-spacing="{gap}" fill="#{color}">{word}</text>'
    )


def graph(points, edges, route, color, key, r=12):
    """Draw the edges first, with one traversal picked out in a second ink."""
    parts = []
    visited = set(route)
    for chains, stroke, width in [(edges, color, r * 0.36), ([route], key, r * 0.68)]:
        for chain in chains:
            path = " ".join(f"{points[i][0]},{points[i][1]}" for i in chain)
            parts.append(f'<polyline points="{path}" stroke="#{stroke}" stroke-width="{width}" fill="none"/>')
    for i, (x, y) in enumerate(points):
        fill = key if i in visited else color
        parts.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#{fill}"/>')
        if i in visited:
            parts.append(
                f'<circle cx="{x}" cy="{y}" r="{r * 1.65}" stroke="#{key}" stroke-width="2.5" fill="none"/>'
            )
    return "".join(parts)


def motif(slug, color, key):
    if slug == "arctic":
        # Six three-tipped branches. Pick out one diameter of the tree.
        pts, edges = [(100, 100)], []
        for i in range(6):
            a = i * pi / 3
            joint = len(pts)
            for r, angle in [(45, 0), (90, 0), (70, -0.4), (70, 0.4)]:
                pts.append((100 + r * sin(a + angle), 100 + r * cos(a + angle)))
            edges.extend([[0, joint, joint + 1], [joint + 2, joint, joint + 3]])
        return graph(pts, edges, [2, 1, 0, 13, 14], color, key, 6)

    # Shortest path, spanning tree and closed Euler tour.
    pts = [(100 + 76 * cos(i * 2 * pi / 5), 100 + 76 * sin(i * 2 * pi / 5)) for i in range(5)] + [(100, 100)]
    if slug == "tarmac":
        return graph(pts, [], [0, 1, 5, 2, 3, 4, 5, 0], color, key)
    edges = [[0, 1, 2, 3, 4, 0]] + [[i, 5] for i in range(5)]
    path = [1, 5, 4] if slug == "07" else [0, 1, 2, 5, 3, 4]
    return graph(pts, edges, path, color, key)


def arctic_flank(base, accent, navy, key):
    # Cut the ice field into overlapping ridges above the door and arches.
    flake = motif("arctic", "ffffff", key)
    return f"""
      <rect x="-2160" y="-72" width="4320" height="970" fill="#{base}"/>
      <path fill="#8ae8f7" d="M-2160 198L-1760 94 -1474 196 -1103 40 -857 201 -592 53 -108 366
        371 195 520 114 671 184 920 84 1340 345 1646 164 2160 520V898H-2160Z"/>
      <path fill="#{accent}" d="M-2160 -72H-1633L-1392 224 -1118 151 -902 252 -658 31 -238 319
        510 371 903 165 1212 282 1756 124 2160 258V898H-2160Z"/>
      <path fill="#{navy}" d="M-2160 405L-1927 236 -1480 411 -1005 97 -467 268 -200 213
        626 237 844 433 1512 217 1695 376 2160 292V898H-2160Z"/>
      <path fill="#0b466a" d="M-2160 435L-1927 236 -1646 731 -1005 97 -542 764
        835 455 1523 226 1714 488 2160 377V899H-2160Z"/>
      <path fill="url(#dots)" d="M-2160 226L-1355 333 -824 93 -484 412 -2160 836Z"/>
      <path fill="#{navy}" d="M-716 215L-358 265 685 234 891 537 -583 799Z"/>
      <path fill="#{base}" d="M-850 861L-115 690 1012 551 2160 381V898H-850Z"/>
      <path fill="#{accent}" d="M-688 864L479 709 2160 433V572L341 818Z"/>
      <path fill="#{key}" d="M-1211 96L-742 79 -135 232 -783 122Z M-825 838L-115 665 2160 356
        2160 408 -115 690Z M560 176L1195 108 981 155Z"/>
      <g transform="translate(-2020 209) scale(2.4)">{flake}</g>
      <g transform="translate(657 216) scale(1.13)">{flake}</g>
      <g transform="translate(1601 214) scale(1.46)">{flake}</g>
    """


def artwork(slug):
    number, base, accent, contrast, key, title, topic = KITS[slug]
    partner = "relate" if title == "neo4j" else "neo4j"
    navy = "002b43" if slug == "07" else "04172a"
    blue = {"tarmac": "5641d8", "arctic": "0b527c"}.get(slug, "0761d1")
    aqua = "8fe3e8"
    foil = navy if slug in ("07", "arctic") else "ffffff"
    out = [
        f'''<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}">
    <defs>
      <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
        <circle cx="4" cy="4" r="2.5" fill="#fff" opacity=".32"/>
      </pattern>
      <linearGradient id="speed" x1="0" y1="0" x2="1" y2=".2">
        <stop offset="0" stop-color="#{blue}"/><stop offset=".92" stop-color="#{navy}"/>
      </linearGradient>
    </defs><rect width="100%" height="100%" fill="#{navy}"/>'''
    ]

    def flank():
        if slug == "arctic":
            out.append(arctic_flank(base, accent, navy, key))
            return
        out.append(f"""
          <rect x="-2160" y="-72" width="4320" height="970" fill="#{base}"/>
          <path fill="#{accent}" d="M-2160 -72H-640L-117 251 -820 806 -2160 835Z"/>
          <path fill="#{navy}" d="M-2160 388L-1664 210 -1231 356 -357 87 206 182 887 670 2115 547V898H-2160Z"/>
          <path fill="url(#speed)" d="M-2110 470L-460 135 880 194 318 665 -1990 831Z"/>
          <path fill="url(#dots)" d="M-2150 31L-1190 33 -716 306 -2095 651Z"/>
          <path fill="#{accent}" d="M-648 177L658 176 1308 91 1142 156 395 263Z"/>
          <path fill="#{key}" d="M-727 193L486 218 1376 98 1332 117 474 238Z"/>
          <path fill="#{accent}" d="M-884 493L-574 604 1422 393 2131 302 2160 457 -445 724Z"/>
          <path fill="#{navy}" d="M-657 239L242 249 669 457 430 697 -568 720 -801 571Z"/>
          <path fill="#{contrast}" d="M-951 876L511 561 1566 450 1054 562 -812 875Z"/>
          <path fill="#{key}" d="M-768 797L434 560 1163 472 867 560 521 598Z"/>
          <path fill="#{blue}" d="M-1100 853L916 556 730 660 -887 881Z"/>
          <path fill="#{accent}" d="M1518 223L2160 98 2160 384 1645 526Z"/>
          <path fill="#{key}" d="M1660 449L2138 292 2145 321 1660 464Z"/>
        """)
        out.append(
            graph(
                [
                    (-2115, 295),
                    (-1920, 190),
                    (-1750, 69),
                    (-1673, 228),
                    (-1484, 136),
                    (-1355, 40),
                    (-1165, 123),
                    (-987, 71),
                    (-887, 185),
                    (-698, 81),
                    (-784, 350),
                    (-643, 451),
                    (-1001, 279),
                ],
                [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 3, 12, 6, 8, 10, 11], [4, 6, 3], [8, 12, 10]],
                [0, 1, 3, 4, 6, 8, 10, 11],
                "ffffff",
                key,
                17,
            )
        )
        out.append(
            graph(
                [
                    (743, 379),
                    (867, 240),
                    (984, 323),
                    (1094, 199),
                    (1215, 273),
                    (1380, 193),
                    (1470, 282),
                    (1571, 218),
                    (1688, 343),
                    (1935, 194),
                ],
                [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [0, 2, 4, 6, 8], [1, 3, 5, 7, 9]],
                [0, 1, 3, 5, 7, 9],
                blue if slug == "07" else aqua,
                accent,
                14,
            )
        )

    for side in (1, -1):
        # Local drawing units are millimetres. Window line at the top, road below.
        out.append(f'<g transform="translate(1024,{flank_origin(side)}) scale(.466)">')
        flank()
        # Counter-reflect the vinyl before mapping to the opposite door.
        out.append(f'<g transform="translate(-164 397) scale({side} 1)">')
        out.append(mark(title, 0, 0, 696 if title == "relate" else 562))
        out.append("</g>")
        out.append(f'<g transform="translate(473 411) scale({side} 1)">')
        out.append("""<rect x="-205" y="-190" width="410" height="380" rx="14" fill="#061624"/>
            <rect x="-191" y="-130" width="382" height="306" rx="6" fill="#ffffff"/>""")
        out.append(label("CYPHER", 0, -146, 42, key, 7))
        out.append(label(number, 0, 138, 310, "071723", -6))
        out.append("</g>")
        out.append(f'<g transform="translate(-256 598) scale({side} 1)">')
        out.append(mark(partner, -124 * side, -1, 308 if partner == "neo4j" else 358))
        out.append(label("GRAPH DATA", 206 * side, -16, 36, aqua, 3))
        out.append("</g>")
        out.append(f'<g transform="translate(239 708) skewY(-7) scale({side} 1)">')
        out.append(label(topic, 0, 10, 60, navy if slug == "arctic" else "ffffff", 6))
        out.append("</g></g>")

    def island(name, pieces, bg=navy):
        x, y, w, h = ISLANDS[name]
        out.append(f'<rect x="{x - 7}" y="{y - 7}" width="{w + 14}" height="{h + 14}" fill="#{bg}"/>')
        out.append(f'<svg x="{x}" y="{y}" width="{w}" height="{h}" overflow="hidden">{pieces}</svg>')

    badge = motif(slug, aqua, key)
    island(
        "hood",
        f"""<path d="M0 0H840V286L690 458 709 750H131L147 458 0 286Z" fill="url(#speed)"/>
        <path d="M0 0H255L126 336 233 750H124L18 319Z M840 0H585L714 336 607 750H716L822 319Z" fill="#{accent}"/>
        <path d="M185 0L73 364 164 750H141L47 364 163 0Z M655 0L767 364 676 750H699L793 364 677 0Z" fill="#{key}"/>
        <path fill="url(#dots)" d="M0 0H330L196 328 0 602Z M840 0H510L644 328 840 602Z"/>
        <g transform="translate(304 112) scale(1.16)">{badge}</g>"""
        + label(topic, 420, 390, 24, key, 3)
        + mark(partner, 420, 565, 362 if partner == "neo4j" else 415)
        + label("GRAPH RACING", 420, 684, 23, "ffffff", 6),
        base,
    )
    island(
        "roof",
        f"""<path fill="#{accent}" d="M0 0H275L83 750H0Z M700 0H425L617 750H700Z"/>
        <path fill="#{navy}" d="M0 0H165L18 750H0Z M700 0H535L682 750H700Z"/>
        <path fill="#{key}" d="M128 0H148L16 750H0Z M572 0H552L684 750H700Z"/>"""
        + label(number, 350, 610, 323, foil, -4)
        + label(topic, 350, 672, 24, foil, 4),
        base,
    )
    # Traversal across the hatch lip. The broad cyan strokes read at race distance.
    island(
        "deck",
        graph(
            [
                (40, 34),
                (148, 12),
                (203, 53),
                (291, 19),
                (405, 45),
                (502, 12),
                (603, 51),
                (714, 25),
                (803, 52),
                (913, 16),
                (1027, 36),
            ],
            [[0, 2, 4, 6, 8, 10], [1, 3, 5, 7, 9]],
            list(range(11)),
            aqua,
            key,
            8,
        ),
    )
    island(
        "wing",
        f"""<path fill="#{accent}" d="M0 0H208L88 220H0Z M1070 0H862L982 220H1070Z"/>
        <path fill="#{key}" d="M222 0H248L128 220H102Z M848 0H822L942 220H968Z"/>"""
        + mark("relate", 535, 110, 558),
    )
    island(
        "screen",
        mark("relate", 460, 79, 492)
        + f'<g transform="translate(30 6) scale(.73)">{badge}</g>'
        + f'<g transform="translate(747 6) scale(.73)">{badge}</g>',
        "08141d",
    )
    island("radiator", mark("neo4j", 210, 60, 295), "070c13")
    island("hatch", mark("neo4j", 210, 66, 316))
    island("tail", mark("relate", 210, 49, 339))
    island("intake", f'<g transform="translate(109 51)">{badge}</g>')
    island("blade", label(topic, 460, 82, 76, key, 12))
    return "".join(out) + "</svg>"


def bake(slug, directory):
    """Rasterize once per car at authoring time. Blender packs the resulting map."""
    source = Path(directory) / (slug + ".svg")
    source.write_text(artwork(slug))
    png = source.with_suffix(".png")
    subprocess.run(["inkscape", str(source), "--export-filename=" + str(png)], check=True)
    return png
