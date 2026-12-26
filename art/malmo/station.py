"""Rebuild station.glb, posthuset.glb and borshus.glb with python art/malmo/station.py.

Needs Pillow, Blender 4.3 and DejaVu Sans Bold. Geometry in metres in the
station's local grid, simplified from © OpenStreetMap contributors (ODbL)
ways 330653386 (including parts 941081384–412), 52243653 and 52201121. References
https://commons.wikimedia.org/wiki/Category:Malm%C3%B6_b%C3%B6rshus
https://commons.wikimedia.org/wiki/Category:Centralposthuset,_Malm%C3%B6
and
https://en.wikipedia.org/wiki/Malm%C3%B6_Central_Station (2019 and 2023).
The facade atlas is original artwork. Window details, lighting, colours and
the clock time are artistic estimates. The outlying platform sheds are separate.
"""

from math import sin, cos, radians, pi
from pathlib import Path
from random import Random
import subprocess
import sys
import tempfile

SIZE = (2048, 1536)
POST_SIZE = (1024, 1536)
# Each UV island gets a gutter to avoid texture bleed in the lower mip levels.
TILES = {
    'west': (8, 8, 192, 1008),
    'office': (216, 8, 192, 1008),
    'brick': (424, 8, 256, 512),
    'tile': (424, 536, 256, 480),
    'hall': (696, 8, 224, 432),
    'portal': (936, 8, 544, 544),
    'east': (696, 456, 224, 816),
    'white': (1496, 8, 200, 432),
    'zinc': (936, 568, 432, 448),
    'clock': (1384, 568, 400, 944),
    'vertical': (1800, 568, 96, 944),
    'sign': (8, 1032, 672, 96),
    'glass': (8, 1144, 672, 384),
    'copper': (936, 1032, 432, 200),
    'metal': (936, 1248, 432, 128),
    'stone': (936, 1392, 432, 128),
}


POST = {
    'bay': (8, 8, 240, 1008),
    'brick': (264, 8, 256, 512),
    'roof': (264, 536, 256, 480),
    'monument': (536, 8, 384, 384),
    'dial': (536, 408, 360, 360),
    'dome': (536, 784, 184, 232),
    'copper': (736, 784, 216, 120),
    'metal': (736, 920, 216, 96),
    'stone': (8, 1032, 240, 120),
    'glass': (264, 1032, 680, 120),
    'arch': (8, 1168, 456, 344),
    'lantern': (480, 1168, 456, 344),
}


BORS = {
    'palazzo': (8, 8, 288, 944),
    'porte': (312, 8, 280, 432),
    'ochre': (312, 456, 280, 256),
    'cornice': (312, 728, 280, 224),
    'glass': (608, 8, 408, 304),
    'zinc': (608, 328, 408, 280),
    'metal': (608, 624, 408, 144),
    'stone': (608, 784, 408, 168),
    'exchange': (8, 968, 1008, 152),
    'cafe': (8, 1136, 640, 144),
    'terrace': (8, 1296, 640, 144),
    'table': (664, 1136, 176, 224),
    'green': (856, 1136, 160, 224),
}


def palazzo(name, img, draw, font, rng):
    """Two-tone rendering and period glazing on Malmö Börshus."""
    from PIL import ImageFont
    w, h = img.size
    rect, line = draw.rectangle, draw.line
    if name in ('exchange', 'cafe', 'terrace'):
        label, size = {
            'exchange': ('M A L M Ö   B Ö R S H U S', 63),
            'cafe': ('D E L I B A R E N', 62),
            'terrace': ('RESTAURANG   BAR', 54),
        }[name]
        img.paste('#f3e5c8' if name == 'exchange' else '#212329', (0,0,w,h))
        for shift, color in [(6, '#342d29'), (0, '#ad874d' if name == 'exchange' else '#efd7ae')]:
            draw.text((w/2+shift, h/2+shift), label, color,
                      ImageFont.truetype(font, size), anchor='mm')
    elif name in ('cornice', 'ochre', 'table'):
        for y in range(0,h,28):
            color = {'cornice': '#fcf1d8', 'ochre': '#efca84', 'table': '#aa7951'}[name]
            rect((0,y,w,y+27),color)
            line((0,y,w,y),'#be9e70')
    elif name == 'green':
        img.paste('#263b23', (0,0,w,h))
        for i in range(1500):
            x, y = rng.randrange(w), rng.randrange(h)
            f = rng.randrange(70)
            draw.ellipse((x,y,x+6,y+6), (30+f,55+f,21+f//2))
    else:
        img.paste('#efca84', (0,0,w,h))
        for y in range(0,h,44):
            line((0,y,w,y), '#bc9264', 2)
            line((0,y+2,w,y+2), '#ffeac9', 2)
        if name == 'palazzo':
            rect((0,837,w,h), '#85837e')
            for y in (35, 392, 443, 830):
                rect((0,y,w,y+18), '#ae875c')
                rect((0,y,w,y+10), '#fff7de')
            for x in (36, 229):
                rect((x, 72, x+24, 393), '#ba9059')
                rect((x, 72, x+19, 393), '#ffefcc')
            rect((30,62,254,88), '#fcf2d9')
        windows = [(68,213,100,369,0),(73,209,538,821,28)]
        for a,b,t,bottom,arc in windows if name=='palazzo' else [(26,254,69,432,64)]:
            jamb = '#fffbe3' if name=='palazzo' else '#363a3e'
            for offset, color in [(15,'#aa8460'),(12,'#fff2d7'),(7,'#433732'),(0,jamb)]:
                rect((a-offset,t+arc-offset,b+offset,bottom+offset),color)
                if arc:
                    draw.pieslice((a-offset,t-offset,b+offset,t+2*arc),180,360,color)
            if arc:
                draw.pieslice((a+9,t+8,b-9,t+2*arc),180,360,'#334e5c')
            for y in range(t+arc+4,bottom-6):
                k = int(75*(1-(y-t)/(bottom-t)))
                color = (13+k,24+k,30+k) if y < t+(bottom-t)*.71 else (30,39,40)
                line((a+6,y,b-6,y),color)
            for fraction in ([.5] if name=='palazzo' else [.25,.5,.75]):
                x = a+(b-a)*fraction
                line((x,t,x,bottom),jamb,7)
            for fraction in (.31,.63):
                y = t+(bottom-t)*fraction
                line((a,y,b,y),jamb,10 if fraction<.5 else 3)
            rect((a-15,bottom,b+15,bottom+9),'#fff8e6')
            rect((a-15,bottom+10,b+15,bottom+16),'#756d63')


def paint_atlas(filename, tiles):
    from PIL import Image, ImageDraw, ImageFont, ImageOps
    rng = Random(4501)
    atlas = Image.new('RGB', SIZE if tiles is TILES else POST_SIZE, '#473a32')
    font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

    def noise(rgb, amount=12):
        delta = rng.randint(-amount, amount)
        return tuple(max(0, min(255, n + delta)) for n in rgb)

    for name, (u, v, w, h) in tiles.items():
        img = Image.new('RGB', (w, h), '#f7ecd8')
        draw = ImageDraw.Draw(img)
        rect, line, circle = draw.rectangle, draw.line, draw.ellipse

        def cornice(y, color='#743e2d'):
            rect((0, y - 3, w, y+9), '#342627')
            rect((0, y-2, w, y+5), color)
            line((0, y-2, w, y-2), '#d8ada0', 2)

        def pane(x, y, width, height, arch=0, glow=False):
            left, right, bottom = x-width//2, x+width//2, y+height
            for margin, color in [(11, '#613b33'), (8, '#af694f'),
                                  (4, '#522f25'), (0, '#271f22')]:
                a, b = left-margin, right+margin
                rect((a, y+arch-margin, b, bottom+margin//2), color)
                if arch:
                    draw.pieslice((a, y-margin, b, y+2*arch), 180, 360, color)
            glass = '#abcee0' if glow else '#7e969d'
            if arch:
                draw.pieslice((left+7, y+8, right-7, y+2*arch), 180, 360, glass)
            for i in range(y+arch+5, bottom-6):
                k = (bottom-i)/height
                color = (round(34+62*k), round(44+72*k), round(51+76*k))
                if glow and i > y+height*.47:
                    color = (166, 122, 76)
                if i > y+height*.72:
                    color = (52, 54, 56)
                line((left+6, i, right-6, i), color)
            line((x, y+arch, x, bottom), '#28262a', 5)
            line((left+3, y+arch+3, right-4, y+arch+3), '#201b21', 6)
            if height > 145:
                line((left+2, y+height*.41, right-3, y+height*.41), '#211923', 6)
            rect((left-9, bottom, right+9, bottom+7), '#392929')
            line((left-9, bottom, right+9, bottom), '#d4a88d', 2)

        if tiles is BORS and name not in ('glass', 'zinc', 'metal', 'stone'):
            palazzo(name, img, draw, font, rng)
        elif name in ('west', 'office', 'brick', 'hall', 'portal', 'vertical', 'bay', 'dial', 'arch'):
            img.paste('#c69477', (0, 0, w, h))
            for y in range(0, h, 5):
                for x in range(-8 if y % 10 else 0, w, 16):
                    color = (103, 80, 71) if y % 95 < 6 and tiles is TILES else (166, 83, 55)
                    rect((x, y, x+14, y+4), noise(color, 19))
            if name == 'bay':
                for y in (10, 208, 662, 932):
                    rect((0, y, w, y+10), '#ba8064')
                for x in (61, 179):
                    for y in (103, 307, 510):
                        pane(x, y, 64, 98, 12)
                pane(120, 728, 174, 171, 33)
                rect((0, 951, w, h), '#a48c79')
            elif name == 'arch':
                pane(228, 26, 293, 273, 66)
                for x in (150, 306):
                    line((x, 96, x, 300), '#282625', 9)
            elif name == 'dial':
                for r, color in [(139, '#b18a6d'), (119, '#291e1f'), (108, '#f4e9cd')]:
                    circle((180-r, 180-r, 180+r, 180+r), color)
                for i in range(12):
                    a = pi*i/6
                    line((180+83*sin(a), 180+83*cos(a), 180+108*sin(a), 180+108*cos(a)), '#231e1b', 8)
                line((110, 136, 180, 180, 229, 150), '#221c19', 12)
            elif name in ('west', 'office'):
                cornice(10)
                for x in range(0, w, 32):
                    draw.pieslice((x, 31, x+31, 66), 180, 360, '#662d25')
                for y in (177, 186, 434, 656, 662, 962):
                    cornice(y)
                for x in range(0, w, 16):
                    rect((x, 186, x+8, 202), '#632a20')
                pane(96, 76, 66, 88)
                pane(96, 245, 82, 152, 41, name == 'office')
                pane(96, 491, 76, 120)
                pane(96, 721, 110, 206, 24, name == 'west')
                rect((0, 966, w, h), '#675a51')
                line((0, 966, w, 966), '#b8ad96', 4)
            elif name == 'hall':
                cornice(22)
                cornice(101)
                pane(112, 153, 134, 245, 38, True)
            elif name == 'portal':
                cornice(15)
                cornice(116)
                pane(272, 156, 354, 388, 143, True)
                for x in (50, 494):
                    pane(x, 68, 29, 90, 14)
            elif name == 'vertical':
                for i, letter in enumerate('CENTRALSTATION'):
                    for offset, color in [(4, '#311e1e'), (0, '#fffbe9')]:
                        draw.text((48+offset, 50+65*i+offset), letter, color,
                                  ImageFont.truetype(font, 64), anchor='mm')
        elif name in ('white', 'east', 'clock'):
            for y in range(0, h, 24):
                rect((0, y, w, y+1), '#cfb9a6')
            if name == 'clock':
                cornice(42, '#e9dbc0')
                cornice(66, '#e9dbc0')
                for r, color in [(118, '#d3bca7'), (110, '#ffffff'),
                                 (104, '#302937'), (95, '#fcf1d8')]:
                    circle((200-r, 292-r, 200+r, 292+r), color)
                for i in range(60):
                    a = pi*i/30
                    r = 72 if i % 5 == 0 else 86
                    line((200+r*sin(a), 292+r*cos(a), 200+94*sin(a), 292+94*cos(a)),
                         '#161529', 7 if r == 72 else 2)
                line((136, 253, 200, 292, 248, 264), '#161529', 8)
                circle((188, 280, 212, 304), '#14183c')
                draw.polygon(((163, 506), (237, 506), (237, 572), (200, 598), (163, 572)), '#1d4267')
                for x, y in [(177, 530), (220, 530), (198, 564)]:
                    rect((x-7, y-3, x+7, y+4), '#f0c33a')
                for x in (146, 254):
                    pane(x, 702, 80, 202, 40)
            elif name == 'east':
                cornice(18, '#e8d8c6')
                pane(112, 42, 100, 61)
                pane(112, 180, 96, 207, 22)
                cornice(405, '#dfcdbf')
                cornice(458, '#dfcdbf')
                pane(112, 510, 95, 236, 21, True)
            else:
                pane(100, 100, 88, 256, 12)
        elif name == 'glass':
            for x in range(0, w, 56):
                for y in range(0, h, 64):
                    rect((x, y, x+55, y+63), '#132634')
                    rect((x+2, y+2, x+54, y+61), noise((66, 98, 116), 22))
                    line((x+3, y+3, x+54, y+3), '#bdcfce')
        elif name == 'sign':
            rect((0, 0, w, h), '#121a26')
            draw.text((336, 46), 'CENTRALSTATION', '#fffdf4',
                      ImageFont.truetype(font, 66), anchor='mm')
        elif name in ('monument', 'lantern'):
            bronze = name == 'monument'
            dark, light, field = (('#311e19', '#b99471', '#715041') if bronze else
                                  ('#264445', '#bad9c3', '#669588'))
            img.paste(field, (0,0,w,h))
            for y in (5, h*.26, h*.7, h-8):
                line((0,y,w,y), dark, 6)
                line((0,y-4,w,y-4), light, 3)
            for i in range(4):
                x, b = i*w/4, w/4
                line((x,0,x,h), dark, 7)
                line((x+6,0,x+6,h), light, 2)
                draw.arc((x+8,h*.31,x+b-8,h*.63),180,360,dark,9)
                draw.arc((x+8,h*.32,x+b-8,h*.63),180,360,light,3)
                draw.polygon([(x+6,h*.84),(x+b/2,h*.72),(x+b-4,h*.84),(x+b/2,h*.96)],
                             outline=light,width=4)
                rect((x+15,h*.09,x+b-12,h*.19), dark)
        elif name == 'dome':
            img.paste('#463232', (0,0,w,h))
            gold = '#f9cc64'
            rect((0,0,w-1,h-1), outline=gold, width=9)
            draw.arc((0,-h*.4,w,h*.4),0,180,gold,10)
            draw.arc((6,h*.44,w-6,h*1.52),180,360,gold,9)
            circle((71,136,113,186), gold)
        elif name in ('tile','roof'):
            for x in range(0, w, 12):
                for y in range(0, h, 20):
                    rect((x, y, x+11, y+19), noise((130, 61, 39) if name == 'tile' else (75, 50, 46), 19))
                    line((x, y, x+11, y), '#472c25', 3)
                    line((x, y+2, x, y+18), '#d9895b' if name == 'tile' else '#9d7770', 2)
        else:
            rgb = {'zinc': (71, 79, 81), 'copper': (121, 160, 142),
                   'stone': (156, 139, 122), 'metal': (37, 41, 47)}[name]
            for x in range(0, w, 36):
                rect((x, 0, x+34, h), noise(rgb, 7))
                line((x+35, 0, x+35, h), noise(rgb, 22), 2)

        # Soft occlusion beneath deep overhangs and above the pavement.
        if name in ('palazzo', 'bay', 'west', 'office', 'east', 'hall', 'arch'):
            draw_alpha = ImageDraw.Draw(img, 'RGBA')
            for i in range(h//14):
                weight = round(98*(1-i/(h//14))**2)
                draw_alpha.line((0,i,w,i), (23,17,15,weight))
                draw_alpha.line((0,h-i-1,w,h-i-1), (23,17,15,weight//2))

        # Pad with mirrored edge pixels for bilinear filtering.
        for x in (-1, 0, 1):
            for y in (-1, 0, 1):
                patch = ImageOps.mirror(img) if x else img
                if y:
                    patch = ImageOps.flip(patch)
                a, b = max(0, -x*(w-8)), max(0, -y*(h-8))
                patch = patch.crop((a, b, 8 if x > 0 else w, 8 if y > 0 else h))
                atlas.paste(patch, (u+x*w+a, v+y*h+b))

    atlas.save(filename, quality=89, subsampling=1)


if '--' not in sys.argv:
    with tempfile.TemporaryDirectory() as temp:
        atlas = Path(temp) / 'Centralstation.jpg'
        paint_atlas(atlas, TILES)
        paint_atlas(atlas.with_name('Posthuset.jpg'), POST)
        paint_atlas(atlas.with_name('Borshus.jpg'), BORS)
        subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code',
                        '1', '--python', __file__, '--', str(atlas)], check=True)
    sys.exit()

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
verts, faces, uvs = [], [], []


def face(tex, points, coords=None):
    """A flat shaded polygon. Input points follow outward-facing winding."""
    i = len(verts)
    verts.extend(points)
    faces.append(range(i, i+len(points)))
    u, v, w, h = TILES[tex]
    for a, b in coords or ((0, 1), (1, 1), (1, 0), (0, 0)):
        uvs.append(((u+a*w)/SIZE[0], 1-(v+b*h)/SIZE[1]))


def wall(tex, x, y, X, Y, base, top, n=1):
    for i in range(n):
        a, b = x+(X-x)*i/n, y+(Y-y)*i/n
        c, d = x+(X-x)*(i+1)/n, y+(Y-y)*(i+1)/n
        face(tex, [(a,b,base), (c,d,base), (c,d,top), (a,b,top)])


def box(tex, x, y, X, Y, base, top, nx=1, ny=1):
    wall(tex, x, y, X, y, base, top, nx)
    wall(tex, X, y, X, Y, base, top, ny)
    wall(tex, X, Y, x, Y, base, top, nx)
    wall(tex, x, Y, x, y, base, top, ny)
    face(tex, [(x,y,top), (X,y,top), (X,Y,top), (x,Y,top)])
    if base > 0:
        face(tex, [(x,Y,base), (X,Y,base), (X,y,base), (x,y,base)])


def gable(x, y, X, Y, base, peak, tex='zinc', end='brick'):
    mid = (x+X)/2
    for a,b,c,d in [(x,y,X,y), (X,Y,x,Y)]:
        face(end, [(a,b,base), (c,d,base), (mid,b,peak)], [(0,1), (1,1), (.5,0)])
    face(tex, [(x,Y,base), (x,y,base), (mid,y,peak), (mid,Y,peak)])
    face(tex, [(X,y,base), (X,Y,base), (mid,Y,peak), (mid,y,peak)])


def hip(x, y, X, Y, base, top, inset):
    a, b, c, d = x+inset, y+inset, X-inset, Y-inset
    face('zinc', [(x,y,base), (X,y,base), (c,b,top), (a,b,top)])
    face('zinc', [(X,y,base), (X,Y,base), (c,d,top), (c,b,top)])
    face('zinc', [(X,Y,base), (x,Y,base), (a,d,top), (c,d,top)])
    face('zinc', [(x,Y,base), (x,y,base), (a,b,top), (a,d,top)])
    face('zinc', [(a,b,top), (c,b,top), (c,d,top), (a,d,top)])


# Red-brick terminal. The projecting pediment faces Skeppsbron.
box('brick', -44.4, -39.6, -24.4, 17.8, -.25, 18, 4, 9)
for x, X, y, Y in [(-44.5, -24.3, -39.6, -39.6), (-24.3, -44.5, 17.8, 17.8)]:
    wall('west', x, y-.04 if y < 0 else y+.04, X, Y-.04 if y < 0 else Y+.04, 0, 18, 5)
for a, b, n in [(17.8, 9.9, 2), (9.9, -4.7, 5), (-4.7, -15.7, 3),
                (-15.7, -31.6, 5), (-31.6, -39.6, 2)]:
    x = -44.85 if n == 3 else -44.5
    for i in range(n):
        y, Y = a+(b-a)*i/n, a+(b-a)*(i+1)/n
        wall('west' if i % 2 else 'office', x, y, x, Y, 0, 18)
        if i == 0:
            box('brick', x-.18, y-.32, x+.72, y+.15, -.1, 17.95)
        box('metal', x-.15, Y+.35, x+.12, y-.35, 10.1, 10.19)
        if n != 3:
            mid = (y+Y)/2
            # Angled canvas awnings over the attic windows.
            face('copper', [(x-1, mid+.92, 15.5), (x-1, mid-.92, 15.5),
                            (x, mid-.92, 16.8), (x, mid+.92, 16.8)])
box('metal', -44.85, -39.9, -24.1, 18.12, 17.9, 18.22)
gable(-44.9, -35.7, -24.1, 13.9, 18.22, 23, 'tile')
for y in (-39.93, 9.85):
    hip(-44.94, y, -24.06, y+8.34, 18.22, 23, 4.1)
for a, b in [(-4.7, -15.7), (-15.7, -4.7)]:
    x = -45.05 if a > b else -24.0
    face('brick', [(x,a,18), (x,b,18), (x,-10.2,25)], [(0,1), (1,1), (.5,0)])
for k in range(-2, 3):
    y = -10.2 + k*1.15
    box('metal', -45.075, y-.22, -44.98, y+.22, 18.42, 21.7-abs(k)*1.35)
for y in (-4.7, -15.7):
    face('tile', [(-45.05,y,18), (-24,y,18), (-24,-10.2,25), (-45.05,-10.2,25)]
         [::1 if y < -10 else -1])
box('brick', -45.1, -5.28, -44.3, -4.17, .08, 17.6)
wall('vertical', -45.12, -4.17, -45.12, -5.28, 6.15, 16.8)
for z, width in [(.12, 5), (.25, 4.75), (.38, 4.5), (.5, 4.25)]:
    box('stone', -45-width, -15, -44, -5.5, z-.14, z)
box('glass', -45.2, -14.65, -44.7, -5.7, .51, 4.8)
box('metal', -49, -15.9, -44.39, -4.6, 4.76, 5)
box('copper', -49.12, -16, -44.37, -4.5, 5, 5.48)
for y in (-14.8, -5.8):
    box('metal', -48.25, y, -48.1, y+.14, .3, 4.79)

# Centralplan entrance and red waiting hall.
box('hall', -24.4, -39.6, 30.3, -27.6, -.25, 7, 17, 4)
box('metal', -24.4, -39.74, 30.3, -27.4, 7, 7.25)
box('brick', -8.45, -40.8, .68, -27.6, -.23, 8.86, 2, 3)
wall('portal', -8.46, -40.82, .69, -40.82, 0, 8.86)
wall('sign', -7.86, -40.86, .09, -40.86, 6.1, 7.23)
box('metal', -8.5, -40.92, .72, -27.5, 8.82, 9)
box('glass', 10, -39.88, 28.84, -39.52, 0, 4.08)
wall('sign', 15.4, -39.95, 23.5, -39.95, 4.1, 5.26)

# Clock tower with open lantern above the cream city-side pavilions.
box('white', 30.3, -39.5, 35.3, -34.5, -.23, 5.25, 2, 2)
box('clock', 30.3, -39.5, 35.3, -34.5, 5.25, 17.42)
for z in (5.2, 16.53, 17.51):
    box('stone', 30.12, -39.68, 35.48, -34.32, z, z+.18)
for i in range(4):
    for j in range(4):
        if i in (0, 3) or j in (0, 3):
            x, y = 30.3+i*1.56, -39.5+j*1.56
            box('stone', x, y, x+.32, y+.32, 17.42, 20)
box('stone', 30.24, -39.56, 35.36, -34.44, 19.7, 20)
box('metal', 29.73, -40.07, 35.87, -33.93, 20, 20.16)
hip(29.73, -40.07, 35.87, -33.93, 20.16, 21, 3)
box('metal', 32.75, -37.05, 32.85, -36.95, 20.9, 25)
for a,b in [(35.3,46.4), (96.5,109)]:
    box('white', a, -39.5, b, -27.6, -.25, 5.5, 4, 4)
    hip(a, -39.5, b, -27.6, 5.5, 7, 5)
for a,b,n in [(46.4,57.5,3), (57.5,85.35,9), (85.35,96.5,3)]:
    z = 11 if n == 3 else 10
    y = -39.6 if n == 3 else -39.42
    box('east', a, y, b, -27.6, -.25, z, n, 3)
    box('metal', a-.05, y-.2, b+.05, -27.42, z, z+.12)
    hip(a-.05, y-.2, b+.05, -27.42, z+.12, z+2, 5)
box('hall', 109, -39.39, 135.5, -27.6, -.25, 5, 8, 4)
box('hall', 124.45, -52, 135.57, -39.25, -.25, 4, 4, 4)
gable(124.43, -52.1, 135.59, -39, 4, 6)

# Inner concourse, barrel vault and northern glass hall.
box('hall', -36.7, 25.65, 11.86, 47.8, -.3, 5, 13, 6)
hip(-36.9, 25.55, -11.9, 47.97, 5, 7, 10)
box('hall', -34.1, 17.8, -24.2, 25.65, -.22, 5, 2, 2)
box('glass', -24.4, -27.6, 11.85, 26.1, -.22, 6, 3, 4)
box('brick', -12.33, 26, 4.43, 47.84, 4.99, 6, 4, 4)
for x in (-24.4, 4.5):
    box('zinc', x, -27.6, x+7.3, 25.5, 6, 7)
for i in range(14):
    a, b = i*pi/14, (i+1)*pi/14
    x, z = -3.95+8.38*cos(a), 6+7*sin(a)
    X, Z = -3.95+8.38*cos(b), 6+7*sin(b)
    face('zinc', [(x,-27.6,z), (x,47.88,z), (X,47.88,Z), (X,-27.6,Z)])
    for y, rev in [(-27.6, 1), (47.88, -1)]:
        face('brick', [(x,y,z), (X,y,Z), (-3.95,y,6)][::rev], [(0,1), (1,1), (.5,0)])
box('glass', -7.6, -21, -.4, 41.4, 10.5, 13.5, 1, 6)
gable(-7.6, -21, -.4, 41.4, 13.5, 15)
box('glass', 11.86, -27.6, 27.6, 88.6, -.28, 6, 1, 7)
# North-facing pitched glazed curtain wall.
for x, d in [(11.86, -1), (27.6, 1)]:
    for j in range(4):
        y, Y = 22.4+j*16.55, 22.4+(j+1)*16.55
        face('glass', [(x,y,6), (x,Y,6), (x,Y,8+2*j), (x,y,6+2*j)][::d])
    face('metal', [(x-.2,22.4,6.01), (x+.2,22.4,6.01), (x+.2,88.6,14.01), (x-.2,88.6,14.01)])
face('glass', [(27.6,88.6,6), (11.86,88.6,6), (11.86,88.6,14), (27.6,88.6,14)])
face('glass', [(11.86,22.4,6), (27.6,22.4,6), (27.6,88.6,14), (11.86,88.6,14)])
wall('sign', 23.6, 88.66, 15.86, 88.66, 3.35, 4.45)

# One draw per pass. glTF's Y up conversion maps north to negative Z.
def export(name, slug, angle):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    uv = mesh.uv_layers.new(name='Masonry')
    uv.data.foreach_set('uv', [v for pair in uvs for v in pair])
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = .68
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = bpy.data.images.load(str(Path(sys.argv[-1]).with_name(name+'.jpg')))
    mat.node_tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
    mesh.materials.append(mat)
    model = bpy.data.objects.new(name, mesh)
    model.rotation_euler.z = radians(angle)
    bpy.context.collection.objects.link(model)
    out = Path(__file__).resolve().parents[2] / 'public/malmo' / (slug+'.glb')
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_image_format='AUTO')


export('Centralstation', 'station', 15.6)
bpy.ops.wm.read_factory_settings(use_empty=True)
verts, faces, uvs = [], [], []
TILES = POST
SIZE = POST_SIZE

# Centralposthuset. Western facade towards Posthusplatsen.
box('brick', -18, -30.3, 18, 30.3, -.3, 18, 8, 14)
for a, b in [(18, -18), (-18, 18)]:
    y = 30.34 if a > b else -30.34
    wall('bay', a, y, b, y, 0, 18, 7)
wall('bay', -18.04, 26, -18.04, -26, 0, 18, 11)
wall('bay', 18.04, -30.3, 18.04, 30.3, 0, 18, 12)
box('glass', 18, -14, 18.5, 14, -.12, 12, 1, 1)
for z, h, tex in [(1,.16,'stone'), (6,.16,'metal'), (17.9,.45,'metal'), (20,.35,'copper')]:
    box(tex, -18.32, -30.57, 18.32, 30.57, z, z+h)
box('glass', -17.85, -30.25, 17.85, 30.25, 18.35, 20, 3, 5)
for y in range(-30,31):
    for x in (-18.03, 17.85):
        box('metal', x, y-.055, x+.18, y+.055, 18.35, 20)
# Steep tiled roof with raised central ridge and patinated chimneys.
for side in (1, -1):
    x = -18.3*side
    for i in range(6):
        a = -30.55 + i*10.18
        face('roof', [(x,a+10.18,20.35),(x,a,20.35),(-8*side,a,25),(-8*side,a+10.18,25)][::side])
    for y in (-23, -16, -10, 10, 16, 23):
        box('copper', -16.5*side-1.5, y-.87, -16.5*side+1.5, y+.87, 20.7, 21.72)
        box('glass', -16.55*side-1.48, y-.65, -16.55*side+1.48, y+.65, 20.68, 21.49)
    y = -30.54*side
    face('roof', [(-18.3,y,20.35), (18.3,y,20.35), (8,y,25), (-8,y,25)][::side])
box('copper', -8.1, -30.25, 8.1, 30.25, 25, 25.67)
gable(-8, -30.25, 8, 30.25, 25.67, 28, 'roof')
for y in (-18,-4,4,18):
    box('copper', -4, y-.4, -1, y+.4, 25.6, 30)
    box('metal', -4.04, y-.43, -.96, y+.43, 29.4, 29.79)
    box('copper', -4.08, y-.46, -.92, y+.46, 30, 30.18)

# Projecting entrance, clock gable, stone gallery and cantilevered balconies.
box('brick', -19.2, -3, -11, 3, 1, 23)
wall('bay', -19.25, 3, -19.25, -3, 0, 18)
wall('dial', -19.28, 2, -19.28, -2, 19, 23)
face('brick', [(-19.2,3,23),(-19.2,-3,23),(-19.2,0,27)], [(0,1),(1,1),(.5,0)])
for side in (-1,1):
    face('roof', [(-19.2,3*side,23),(-11,3*side,23),(-11,0,27),(-19.2,0,27)][::-side])
    y = 21*side
    box('stone', -19.53, y-2.22, -18, y+2.22, 13.88, 14.15)
    box('stone', -19.55, y-2.22, -19.44, y+2.22, 15.15, 15.28)
    for i in range(16):
        dy = y-2.11+i*.28
        box('stone', -19.5, dy-.04, -19.37, dy+.04, 14.14, 15.18)
box('brick', -24.45,-13.8,-17.8,13.8,-.15,6.2,2,9)
wall('arch', -24.49,13.8,-24.49,-13.8,1.18,5.52,8)
box('stone', -24.56,-13.9,-17.7,13.9,-.1,1.2,2,8)
box('stone', -24.56,-13.9,-17.7,13.9,5.71,6.26,2,8)
box('arch', -24.6,-3.57,-19,3.57,6.26,8.62,2,4)
for i in range(9):
    y = -13.8+3.45*i
    box('stone', -24.69,y-.13,-24.23,y+.13,1.2,5.63)
    box('stone', -24.65,y-.17,-24.3,y+.17,6.24,7.16 if abs(y)>4 else 9.3)

# Front steps flanking the arcaded lobby.
for side in (-1,1):
    for step in range(8):
        extent = (16.6-step*.33)*side
        y, Y = sorted((extent, 13.82*side))
        box('stone', -24.32, y, -20.78, Y, step*.15-.01, (step+1)*.15)
    y, Y = sorted((14.28*side, 13.82*side))
    box('stone', -24.31, y, -20.77, Y, 1.17, 1.29)
    for i in range(6):
        y = (3.55+i*1.7)*side
        box('stone', -24.66, y-.12, -24.31, y+.12, 6.23, 7.04)
box('stone', -24.71, -13.87, -24.4, 13.87, 6.94, 7.13)
box('stone', -24.77, -3.59, -18.7, 3.59, 8.62, 8.87)
for side in (-1,1):
    x = 9.7*side
    box('stone', x-1.05, -30.53, x+1.05, -30.27, .04, 4)
    wall('metal', x-.79, -30.55, x+.79, -30.55, .14, 3.25)
    box('metal', x-1.25, -31.37, x+1.25, -30.25, 3.52, 3.68)

# Both copper towers have open belvederes. The south cupola features gilding.
for side in (-1, 1):
    y = 27.24*side
    cladding = 'monument' if side < 0 else 'lantern'
    box('brick', -11.2, y-3.38, -4.9, y+3.38, 18.14, 25)
    wall('dial', -8+2.02*side,30.65*side,-8-2.02*side,30.65*side,20.6,24.64)
    box(cladding, -11.35,y-3.27,-4.81,y+3.27,25,31.55)
    for z in (24.92,26.65,29.54,31.55):
        box('metal',-11.46,y-3.34,-4.73,y+3.34,z,z+.16)
    for i in range(12):
        a, b = i*pi/6, (i+1)*pi/6

        def ring(angle, r, h):
            return (-8.08+r*cos(angle), y+r*sin(angle), h)

        x, Y, _ = ring(a, 2.86, 32)
        box('metal', x-.12,Y-.12,x+.12,Y+.12,31.6,34.63)
        for j in range(4):
            x, Y, _ = ring(a+(b-a)*j/4, 3.05, 32)
            box('metal', x-.028, Y-.028, x+.028, Y+.028, 32.1, 33)
        for r, z, R, Z, tex in [(3.25,31.6,3.25,32.15,'metal'),
                                (3.1,33,3.1,33.13,'metal'),
                                (3.12,34.54,3.12,34.78,'metal'),
                                (3.12,34.78,2.51,36.39,'dome' if side < 0 else 'copper'),
                                (2.51,36.39,.01,37.2,'metal')]:
            face(tex, [ring(a,r,z), ring(b,r,z), ring(b,R,Z), ring(a,R,Z)])

export('Posthuset', 'posthuset', 7.25)

bpy.ops.wm.read_factory_settings(use_empty=True)
verts, faces, uvs = [], [], []
TILES = BORS

# Malmö Börshus on Skeppsbron. Wings step around a glazed atrium.
def wing(x, y, X, Y, nx, ny):
    box('palazzo', x, y, X, Y, -.16, 10.4, nx, ny)
    for z, height, depth in [(5.36,.22,.12), (10.05,.24,.23), (10.28,.19,.4)]:
        box('cornice', x-depth, y-depth, X+depth, Y+depth, z, z+height)
    for a in (x,X):
        for b in (y,Y):
            box('cornice', a-.31, b-.31, a+.31, b+.31, 0, 10.15)
            box('stone', a-.34, b-.34, a+.34, b+.34, 0, 1.07)
    hip(x-.41, y-.41, X+.41, Y+.41, 10.47, 12.83, min((X-x)/2, (Y-y)/2, 7))


wing(-11.7, -36.85, 20.86, 12.45, 11, 15)
wing(-20.75, -46.85, -.81, -27.19, 7, 6)
wing(-20.8, 6.87, -11.74, 31.57, 3, 8)
wing(-12.0, 32.61, 20.7, 46.85, 9, 5)
box('glass', -11.93,12.47,18.8,32.56, -.18,10.07, 3,2)
for i in range(10):
    y = 12.53+2.21*i
    box('cornice', 18.8, y,18.9, y+.09,0,10.36)
for z in (1,5,9.9):
    box('metal', 18.8,12.41,18.93,32.64,z,z+.11)

# Triple arched entry facing the station. Deep cornices catch the afternoon sun.
box('palazzo', 20.84,-17.94,21.39,-4.21,-.17,10.57,1,3)
wall('ochre', 21.41,-17.64,21.41,-15.34,0,5.13)
wall('ochre', 21.41,-6.81,21.41,-4.32,0,5.13)
wall('porte', 21.42,-15.34,21.42,-6.81,.05,5.13,3)
for y in (-17.91, -15.43, -12.94, -10.1, -7.23, -4.29):
    span = .17 if -15.42 < y < -7.24 else .47
    box('cornice', 21.12,y-span,21.68,y+span,0,5.3)
    box('stone', 21.19,y-span-.05,21.75,y+span+.05,0,.62)
    box('cornice',21.19,y-span-.11,21.76,y+span+.11,4.77,5.2)
for y in (-17.89,-4.29):
    box('cornice',21.02,y-.55,21.49,y+.55,5.46,10.3)
    for z in (1.2,2.5,3.8,6.2,7.61,8.92):
        box('stone',21.48,y-.15,21.55,y+.15,z,z+.32)
box('cornice',20.61,-18.63,21.84,-3.78,5.27,5.55)
box('cornice',20.61,-18.64,21.82,-3.74,10.12,10.48)
box('cornice',18.53,-18.31,21.51,-4.02,10.47,12.12)
wall('exchange',21.53,-16.56,21.53,-5.71,10.47,12.09)
box('zinc',18.41,-18.42,21.68,-3.88,12.1,12.28)
# Main entrance towards the post office.
box('palazzo', -1.8,46.81,11.21,47.18,-.15,10.97,3,1)
box('cornice', -1.86,46.92,11.27,47.22,10.72,12.28)
wall('exchange',9.91,47.23,-.53,47.23,10.77,12.27)
wall('porte',6.82,47.29,2.48,47.29,.02,5.28)
for x in (-1.87, 2.28, 6.94,11.12):
    box('cornice',x-.35,47.09,x+.35,47.47,0,10.6)
for x in (-10.6,-2.94,11.95,19.65):
    box('cornice', x,51.17,x+.12,51.29,.02,14.9)
    box('stone',x-.22,50.95,x+.34,51.5,-.12,.47)
    face('glass',[(x,51.25,14.78),(x-1.18,50.9,13.8),(x-.62,50.67,10.02),(x,51.25,11.42)])

# Restaurant terrace on the canal and the café canopy along Skeppsbron.
box('palazzo',2.08,-37.26,14.1,-36.8,-.1,11.4,6,1)
for x in (2.08,14.1):
    box('cornice',x-.41,-37.48,x+.41,-36.8,.03,11.52)
box('cornice',1.44,-37.67,14.67,-36.81,5.12,5.57)
box('cornice',1.44,-37.67,14.67,-36.81,11.22,11.57)
hip(1.36,-37.75,14.75,-29.71,11.57,13.14,3.79)
wall('porte',6.36,-37.32,9.95,-37.32,.03,4.98)
box('glass',-.63,-45.27,4.38,-36.93,.09,3.57)
hip(-.69,-45.38,4.46,-36.88,3.57,4.76,2.34)
box('metal',5.12,-40.71,17.71,-36.74,3.23,3.55)
box('metal',5.12,-40.72,17.71,-40.61,2.96,3.54)
wall('terrace',9.41,-40.74,13.42,-40.74,2.96,3.52)
for x in (5.17,11.35,17.56):
    box('metal',x,-40.63,x+.08,-40.53,.04,3.32)
face('metal',[(24.11,-1.87,3.05),(24.11,8.68,3.05),(20.82,8.68,4.51),(20.82,-1.87,4.51)])
box('metal',24,-1.87,24.12,8.68,2.63,3.14)
wall('cafe',24.14,1.07,24.14,5.73,2.64,3.13)
for y in (-1.78,8.45):
    box('metal',23.83,y,23.92,y+.09,.02,3.11)
for x,y in [(6.47,-43.13),(10.64,-43.13),(14.81,-43.13),
            (22.97,-.15),(22.97,3.38),(22.97,6.88)]:
    box('table',x-.51,y-.51,x+.51,y+.51,.76,.84)
    box('metal',x-.07,y-.07,x+.07,y+.07,0,.79)
    if y < -35:
        box('metal',x-.04,y-.04,x+.04,y+.04,.79,2.9)
        hip(x-1.6,y-1.6,x+1.6,y+1.6,2.55,2.97,1.58)
    for s in (-1,1):
        Y = y+s*.75
        box('table',x-.26,Y-.24,x+.26,Y+.24,.41,.49)
        box('table',x-.26,Y+s*.23-.03,x+.26,Y+s*.23+.03,.47,1.04)
        for X in (x-.21,x+.17):
            box('metal',X,Y-.18,X+.05,Y+.18,0,.42)
for x,y in [(18.67,-42.47),(18.67,-39.71),(24.42,-1.22),(24.42,3.49),(24.42,8.2)]:
    box('metal',x-.42,y-1,x+.42,y+1,0,.62)
    box('green',x-.39,y-.95,x+.39,y+.95,.6,1.34)
export('Borshus', 'borshus', 15.8)
