"""Rebuild the browser data pack using Python, numpy and Pillow.

Run from the repository root with
    node src/geo/pack_roads.mjs  # only when refreshing OSM
    python src/geo/pack_turini.py /path/to/cache

The first run requests ~225 MB of public IGN LiDAR HD tiles and an aerial
orthophoto. The OSM road centreline snapshot is kept fixed to preserve stage
starts and finishes. See public/geo/credits.html for licensing.
"""

import gzip
import json
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np
from PIL import Image, ImageDraw

BASE = Path(__file__).resolve().parent
OUTPUT = BASE.parents[1] / "public" / "geo"
BOUNDS = (7.35, 43.944, 7.44, 44.014)
WIDTH, HEIGHT = 7200, 7800
BLOCK = 40
TILES = 6


def request(path, bbox, w, h, layer, mime):
    if path.exists():
        return path
    query = urlencode(dict(
        SERVICE="WMS", VERSION="1.3.0", REQUEST="GetMap", LAYERS=layer,
        STYLES="normal", CRS="CRS:84", BBOX=",".join(map(str, bbox)),
        WIDTH=w, HEIGHT=h, FORMAT=mime,
    ))
    url = "https://data.geopf.fr/wms-r/wms?" + query
    headers = {"User-Agent": "RelateRally/1.0 (github.com/johnymontana/relate-rally)"}
    with urlopen(Request(url, headers=headers), timeout=60) as response:
        body = response.read()
        if response.headers.get_content_type() != mime.split(";")[0]:
            raise ValueError("Unexpected IGN response")
    path.write_bytes(body)
    return path


def lidar(cache):
    west, south, east, north = BOUNDS
    w, h = WIDTH // TILES, HEIGHT // TILES
    dx, dy = (east - west) / TILES, (north - south) / TILES
    layer = "IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G"
    full = np.empty((HEIGHT, WIDTH), dtype="<f4")
    for x in range(TILES):
        for y in range(TILES):
            box = (west + dx*x, north - dy*(y+1), west + dx*(x+1), north - dy*y)
            path = request(cache / f"{x}-{y}.bin", [round(v, 9) for v in box],
                           w, h, layer, "image/x-bil;bits=32")
            tile = np.fromfile(path, "<f4").reshape(h, w)
            full[y*h:(y+1)*h, x*w:(x+1)*w] = tile
    if not (0 < full.min() <= full.max() < 3276):
        raise ValueError("Missing elevation data or elevations outside packed range")
    return full


def blocks(array):
    return array.reshape(HEIGHT//BLOCK, BLOCK, WIDTH//BLOCK, BLOCK).transpose(0, 2, 1, 3)


def encode(array):
    # Elevations in 5 cm increments with modulo-65536 second differences.
    z = np.rint(array * 20).astype("<u2")
    vertical = np.diff(z, axis=-2, prepend=np.zeros_like(z[..., :1, :]))
    return np.diff(vertical, axis=-1, prepend=np.zeros_like(z[..., :1])).astype("<u2").tobytes()


def pack(full, roads):
    west, south, east, north = BOUNDS
    mask = Image.new("L", (WIDTH, HEIGHT))
    draw = ImageDraw.Draw(mask)
    for line in roads:
        xy = [((x-west)/(east-west)*WIDTH, (north-y)/(north-south)*HEIGHT) for x, y in line]
        draw.line(xy, fill=255, width=48, joint="curve")
    present = blocks(np.asarray(mask)).any(axis=(2, 3))
    fine = blocks(full)[present]
    coarse = full.reshape(HEIGHT//10, 10, WIDTH//10, 10).mean(axis=(1, 3))
    header = np.array([WIDTH, HEIGHT, BLOCK], dtype="<u2").tobytes()
    raw = header + present.astype("u1").tobytes() + encode(coarse) + encode(fine)
    return gzip.compress(raw, mtime=0)


if __name__ == "__main__":
    cache = Path(sys.argv[1])
    cache.mkdir(exist_ok=True, parents=True)
    OUTPUT.mkdir(exist_ok=True, parents=True)
    snapshot = json.loads(gzip.decompress((OUTPUT / "roads.json.gz").read_bytes()))
    roads = [*snapshot["presets"].values(), *(way["line"] for way in snapshot["ways"])]
    dem = pack(lidar(cache), roads)
    photo = request(cache / "aerial.jpg", BOUNDS, 2400, 2600, "ORTHOIMAGERY.ORTHOPHOTOS", "image/jpeg")
    (OUTPUT / "turini.dem").write_bytes(dem)
    (OUTPUT / "turini.jpg").write_bytes(photo.read_bytes())
