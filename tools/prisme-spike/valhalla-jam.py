"""Writes Pareto's rush-hour slow-down into Valhalla's road tiles, so that a car search (a route,
a matrix, an isochrone) returns the time at rush hour by itself and chooses its way knowing it.

    python3 tools/prisme-spike/valhalla-jam.py VALHALLA.json OUT_DIR [--scale 1.0]
    valhalla_add_predicted_traffic -c VALHALLA.json OUT_DIR

Every road section gets two speeds beside its own: "free flow" (its own speed, unchanged) and
"constrained" (its own speed divided by the factor of its surroundings). Valhalla uses the
constrained speed for a search without a time or between 07:00 and 19:00, and the free-flow speed
at night. The factor is Pareto's (packages/engine/src/density.ts, TRAFFIC_CLASSES): by residents
plus jobs within 1 km of the road, read every 250 m along the section.

--scale s uses 1 + s x (factor - 1) instead: the factors were fitted on MOTIS's street times, and
Valhalla's own times are not the same (see the calibration in the README).

The road sections and their speeds are read straight from the tile files (the Python package has
no call for an edge's speed): header, then nodes of 32 bytes, transitions of 8 bytes, then the
sections of 48 bytes each, whose speed is byte 16. The script stops if those sizes do not add up
to speeds between 1 and 140 km/h.
"""
import json, math, os, sys
import numpy as np
from valhalla._valhalla import GraphId, GraphTileHeader, _GraphUtils

config, out_dir = sys.argv[1], sys.argv[2]
scale = float(sys.argv[sys.argv.index('--scale') + 1]) if '--scale' in sys.argv else 1.0
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')

# Pareto's classes: residents + jobs within 1 km, factor.
CLASSES = [(30_000, 3.0), (10_000, 1.5), (2_000, 1.3), (0, 1.1)]

# --- density within 1 km, on the hectare grid ---------------------------------------------------
d = json.load(open(os.path.join(root, 'packages/engine/data/density/density-1km.json')))
ids = np.cumsum(np.array(d['key'], dtype=np.int64))
width, cell, e0, n0 = d['width'], d['cellM'], d['e0'], d['n0']
rows = int(ids.max() // width) + 1
grid = np.zeros((rows, width), dtype=np.float64)
grid[ids // width, ids % width] = np.array(d['res'], dtype=np.float64) + np.array(d.get('jobs') or [0] * len(ids), dtype=np.float64)
R = d['radiusM'] // cell
# Sum over the disc: one run of cells per row offset, taken from running sums along the rows.
run = np.zeros((rows, width + 1))
run[:, 1:] = np.cumsum(grid, axis=1)
around = np.zeros_like(grid)
for dy in range(-R, R + 1):
    half = int(math.floor(math.sqrt(R * R - dy * dy)))
    lo = np.clip(np.arange(width) - half, 0, width)
    hi = np.clip(np.arange(width) + half + 1, 0, width)
    strip = run[:, hi] - run[:, lo]
    if dy >= 0:
        around[: rows - dy] += strip[dy:]
    else:
        around[-dy:] += strip[: rows + dy]
factor_grid = np.full(around.shape, CLASSES[-1][1], dtype=np.float32)
for limit, f in reversed(CLASSES):
    factor_grid[around >= limit] = f
factor_grid = 1 + scale * (factor_grid - 1)
OUTSIDE = 1 + scale * (CLASSES[-1][1] - 1)

def factor_at(lon, lat):
    p = (lat * 3600 - 169028.66) / 10000
    l = (lon * 3600 - 26782.5) / 10000
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3
    c, r = int((e - e0) // cell), int((n - n0) // cell)
    return float(factor_grid[r, c]) if 0 <= r < rows and 0 <= c < width else OUTSIDE

# --- the tiles ------------------------------------------------------------------------------------
tile_dir = json.load(open(config))['mjolnir']['tile_dir']
utils = _GraphUtils(config)
HEADER, NODE, TRANSITION, EDGE = GraphTileHeader.byte_size(), 32, 8, 48
M_PER_DEG = 111_320.0
edges = slowed = 0
for folder, _, files in os.walk(tile_dir):
    for name in files:
        if not name.endswith('.gph'):
            continue
        path = os.path.join(folder, name)
        tile = GraphId.from_tile_path(os.path.relpath(path, tile_dir))
        h = GraphTileHeader.from_file(path)
        raw = open(path, 'rb').read()
        start = HEADER + h.nodecount * NODE + h.transitioncount * TRANSITION
        speeds = np.frombuffer(raw, dtype=np.uint8, count=h.directededgecount * EDGE, offset=start)[16::EDGE]
        if len(speeds) and not (speeds.min() >= 1 and speeds.max() <= 140):
            sys.exit('%s: speeds %d to %d km/h: the tile layout is not the one this script reads' % (path, speeds.min(), speeds.max()))
        lines = []
        for i in range(h.directededgecount):
            shape = utils.get_edge_shape(GraphId(tile.tileid(), tile.level(), i))
            # The factor every 250 m along the section, weighted by length.
            total = weighted = 0.0
            for (x1, y1), (x2, y2) in zip(shape, shape[1:]):
                length = math.hypot((x2 - x1) * M_PER_DEG * math.cos(math.radians(y1)), (y2 - y1) * M_PER_DEG)
                steps = max(1, int(round(length / 250)))
                for k in range(steps):
                    t = (k + 0.5) / steps
                    weighted += factor_at(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t) * length / steps
                total += length
            f = weighted / total if total > 0 else factor_at(*shape[0])
            speed = int(speeds[i])
            jam = max(1, int(round(speed / f)))
            lines.append('%d/%d/%d,%d,%d' % (tile.level(), tile.tileid(), i, speed, jam))
            edges += 1
            slowed += jam < speed
        target = os.path.join(out_dir, os.path.relpath(path, tile_dir)[:-4] + '.csv')
        os.makedirs(os.path.dirname(target), exist_ok=True)
        open(target, 'w').write('\n'.join(lines) + '\n')
print('%d road sections, %d slowed, scale %.2f' % (edges, slowed, scale))
