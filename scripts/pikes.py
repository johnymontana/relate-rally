"""Build Pikes Peak from the pinned OSM chain and USGS 3DEP. See docs/pikes-data.md."""

import gzip
import hashlib
import json
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.request import Request, urlopen

import numpy as np
import rasterio
from pyproj import Transformer
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d, map_coordinates, uniform_filter1d
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "pikes"
ROAD = OUTPUT / "road.json.gz"
# NAD83 / UTM zone 13N. Each 10 km square has six pixels of overlap on each edge.
UTM = Transformer.from_crs(4326, 26913, always_xy=True)
WGS = Transformer.from_crs(26913, 4326, always_xy=True)
TILES = [
    (431, "CO_ArapahoRooseveltPikeNF_D23", "f031fd068166cf308bdb1d8d07ed681077a3dff625f65d1cd2b47245c49d8248"),
    (430, "CO_ArapahoRooseveltPikeNF_D23", "e144e6b0357dc0b825172f30fe84744ad60fd714b1fbacac27415c2df7045516"),
    (431, "CO_CONMGaps_D24", "c0acfdc0239302a5321f7e12b10ae1a204fa8341c1e79fadc0b0970a1c22989e"),
]
BOUNDS = (-105.11379, 38.81542, -105.00138, 38.93803)
WIDTH, HEIGHT, BLOCK = 9760, 13600, 40


def snapshot(xml):
    """Refresh the short ordered road extract from an OSM map XML download."""
    root = ET.parse(xml)
    nodes = {int(n.get("id")): n for n in root.iter("node")}
    ways = {int(w.get("id")): w for w in root.iter("way")}
    sequence = [-1546863127, -480330056, -243875436, -243875438, -243875437, -38340858,
                -38340857, -243875435, 243875440, -38340855, -38340854, 1013894019]
    chain, sections = [], []
    for way in sequence:
        w = ways[abs(way)]
        ids = [int(n.get("ref")) for n in w.iter("nd")]
        if way < 0:
            ids.reverse()
        if chain:
            if chain[-1] != ids[0]:
                raise ValueError(f"Broken Pikes Peak Highway chain at {way}")
        else:
            ids = ids[ids.index(452805626):]
        sections.append(dict(id=abs(way), version=int(w.get("version")), start=max(0, len(chain)-1)))
        chain.extend(ids[1:] if chain else ids)
    if chain[-1] != 452805018:
        raise ValueError("Check the new summit terminus")
    points = [[n, float(nodes[n].get("lon")), float(nodes[n].get("lat"))] for n in chain]
    data = dict(source="© OpenStreetMap contributors", license="https://www.openstreetmap.org/copyright",
                name="Pikes Peak Highway", ways=sections, nodes=points)
    ROAD.write_bytes(gzip.compress(json.dumps(data, separators=(",", ":")).encode(), mtime=0))


def lidar(cache):
    full = np.empty((20000, 10000), dtype=np.float32)
    for north, project, digest in TILES:
        file = cache / f"USGS_1M_13_x49y{north}_{project}.tif"
        if not file.exists():
            url = f"https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/{project}/TIFF/{file.name}"
            request = Request(url, headers={"User-Agent": "RelateRally/1.0 (github.com/johnymontana/relate-rally)"})
            with urlopen(request, timeout=180) as response, file.open("wb") as out:
                shutil.copyfileobj(response, out)
        with file.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError(f"Changed or incomplete DEM {file}")
        with rasterio.open(file) as src:
            tile = src.read(1, window=rasterio.windows.Window(6, 6, 10000, 10000))
        rows = (431 - north) * 10000
        dest = full[rows:rows+10000]
        if project == "CO_CONMGaps_D24":
            np.copyto(dest, tile, where=dest < 0)
        else:
            dest[:] = tile
    return full


def sample(grid, x, y, spacing=1):
    rows = (4310000 - y) / spacing - 0.5
    cols = (x - 490000) / spacing - 0.5
    z = map_coordinates(grid, [rows, cols], order=1, cval=-1)
    if not (2000 < z.min() <= z.max() < 4500):
        raise ValueError(f"Check LiDAR coverage {z.min()} to {z.max()}")
    return z


def chainage(xy):
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(xy, axis=0), axis=1))]


def road(grid):
    points = np.array(json.loads(gzip.decompress(ROAD.read_bytes()))["nodes"])[:, 1:]
    path = np.column_stack(UTM.transform(*points.T))
    s = chainage(path)
    curve = CubicSpline(s, path)
    stations = np.linspace(0, s[-1], round(s[-1]) + 1)
    centre = curve(stations)
    dx, dy = curve(stations, nu=1).T
    normal = np.column_stack((dy, -dx)) / np.hypot(dx, dy)[:, None]

    # On steep cuts the mapped line can run into the hillside. At one-metre
    # intervals search for the flattest 6 m strip near the mapped centreline.
    lateral = np.arange(-12, 12.01, 0.25)
    ribbon = centre[:, None, :] + lateral[None, :, None] * normal[:, None, :]
    z = sample(grid, *ribbon.transpose(2, 0, 1))
    slope = np.abs(np.gradient(z, 0.25, axis=1))
    cost = uniform_filter1d(np.minimum(0.4, slope**1.5), 25, axis=1)
    cost += 0.00065 * lateral**2  # prefer the mapped position on open ground
    best = lateral[np.argmin(gaussian_filter1d(cost, 2.5, axis=0), axis=1)]
    offset = gaussian_filter1d(best, 7)
    offset *= np.clip(np.minimum(stations, stations[-1] - stations) / 20, 0, 1)
    xy = centre + offset[:, None] * normal
    xy[1:-1] = gaussian_filter1d(xy, 1.6, axis=0, mode="nearest")[1:-1]
    s = chainage(xy)
    z = gaussian_filter1d(sample(grid, *xy.T), 6, mode="nearest")
    if np.max(np.abs(np.diff(z) / np.diff(s))) > 0.22:
        raise ValueError("Check the fitted road grade")
    # Store at regular intervals for project() and retain the two endpoints.
    stations = np.linspace(0, s[-1], int(np.ceil(s[-1] / 3.6)) + 1)
    x, y, z = CubicSpline(s, np.column_stack((xy, z)))(stations).T
    lon, lat = WGS.transform(x, y)
    route = np.column_stack((lon.round(7), lat.round(7), z.round(2))).tolist()
    print(f"{len(route)} points, {s[-1]:.1f} m horizontal, {z[0]:.1f} to {z[-1]:.1f} m")
    return route, xy


def encode(values):
    # Decimetres and modulo-65536 second differences within each tile.
    z = np.rint(values * 10).astype("<u2")
    z[..., 1:, :] -= z[..., :-1, :]
    z[..., 1:] -= z[..., :-1]
    return z.tobytes()


def terrain(grid, xy):
    west, south, east, north = BOUNDS

    def project(i, j):
        return UTM.transform(west + (east-west)*i/WIDTH, north - (north-south)*j/HEIGHT)

    # Keep every block with its centre within 55 m of the driving line.
    j, i = np.indices((HEIGHT//BLOCK, WIDTH//BLOCK))
    centres = np.column_stack([a.ravel() for a in project((i+0.5)*BLOCK, (j+0.5)*BLOCK)])
    present = (cKDTree(xy).query(centres, distance_upper_bound=55)[0] < 55).reshape(j.shape)
    dj, di = np.indices((BLOCK, BLOCK)) + 0.5
    fine = sample(grid, *project(i[present, None, None]*BLOCK+di, j[present, None, None]*BLOCK+dj))

    averaged = grid.reshape(2000, 10, 1000, 10).mean(axis=(1, 3))
    j, i = np.indices((HEIGHT//10, WIDTH//10))
    coarse = sample(averaged, *project(i*10+5, j*10+5), spacing=10)
    header = np.array([WIDTH, HEIGHT, BLOCK], dtype="<u2").tobytes()
    raw = header + present.astype("u1").tobytes() + encode(coarse) + encode(fine)
    return gzip.compress(raw, compresslevel=9, mtime=0)


if __name__ == "__main__":
    cache = Path(sys.argv[1])
    cache.mkdir(exist_ok=True, parents=True)
    OUTPUT.mkdir(exist_ok=True, parents=True)
    if len(sys.argv) > 2:
        snapshot(sys.argv[2])
    grid = lidar(cache)
    route, xy = road(grid)
    pack = terrain(grid, xy)
    (OUTPUT / "terrain.dem").write_bytes(pack)
    data = dict(bounds=BOUNDS, route=route)
    (ROOT / "src/geo/pikes.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
