"""Writes Pareto's rush-hour slow-down into Valhalla's road tiles, so that a car search (a route,
a matrix, an isochrone) returns the time at rush hour by itself and chooses its way knowing it.

    python3 data/scripts/valhalla-jam.py VALHALLA.json OUT_DIR [--scale 1.0]
    valhalla_add_predicted_traffic -c VALHALLA.json OUT_DIR

Every road section gets two speeds beside its own: "free flow" (its own speed, unchanged) and
"constrained" (its own speed divided by the factor of its surroundings). Valhalla uses the
constrained speed for a search without a time or between 07:00 and 19:00, and the free-flow speed
at night. The factor is Pareto's (packages/engine/src/density.ts, TRAFFIC_CLASSES): by residents
plus jobs within 1 km of the road, read every 250 m along the section.

--scale s uses 1 + s x (factor - 1) instead: the factors were fitted on MOTIS's street times, and
Valhalla's own times are not the same (see the calibration in the README).

The road sections, their speeds and their shapes are read straight from the tile files, so the
script needs Python with numpy and nothing of Valhalla (written for the tiles of Valhalla 3.9):
a header of 272 bytes (counts at bytes 40 and 48, where the shapes start at byte 104), nodes of
32 bytes, transitions of 8 bytes, then the sections of 48 bytes each: speed at byte 16, where its
shape is in the low 25 bits of the second word, its direction along the shape in bit 61 of the
first. A shape is a run of varints (latitude, longitude, in millionths of a degree, each the
difference from the point before). The script stops if what it reads is not speeds between 1 and
140 km/h and shapes around Switzerland: another version of the tiles needs another look.
"""
import json, math, os, struct, sys
import numpy as np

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
HEADER, NODE, TRANSITION, EDGE = 272, 32, 8, 48

def shape_of(raw, shapes_at, edge_at):
    """The points (lon, lat) of a road section, in its own direction."""
    w0, w1 = struct.unpack_from('<QQ', raw, edge_at)
    info = shapes_at + (w1 & 0x1FFFFFF)
    w2 = struct.unpack_from('<I', raw, info + 8)[0]
    p = info + 12 + 4 * (w2 & 0xF)          # past the names
    end = p + ((w2 >> 4) & 0xFFFF)
    out, at = [], [0, 0]
    while p < end:
        for k in (0, 1):
            value = shift = 0
            while True:
                b = raw[p]
                p += 1
                value |= (b & 0x7F) << shift
                shift += 7
                if b < 0x80:
                    break
            at[k] += (value >> 1) ^ -(value & 1)
        out.append((at[1] * 1e-6, at[0] * 1e-6))
    if not (w0 >> 61) & 1:
        out.reverse()
    return out

M_PER_DEG = 111_320.0
edges = slowed = 0
for folder, _, files in os.walk(tile_dir):
    for name in files:
        if not name.endswith('.gph'):
            continue
        path = os.path.join(folder, name)
        # 2/000/784/109.gph is tile 784109 of level 2.
        parts = os.path.relpath(path, tile_dir)[:-4].split(os.sep)
        level, tile_id = int(parts[0]), int(''.join(parts[1:]))
        raw = open(path, 'rb').read()
        counts = struct.unpack_from('<Q', raw, 40)[0]
        node_count, edge_count = counts & 0x1FFFFF, (counts >> 21) & 0x1FFFFF
        transition_count = struct.unpack_from('<I', raw, 48)[0] & 0x3FFFFF
        shapes_at = struct.unpack_from('<I', raw, 104)[0]
        start = HEADER + node_count * NODE + transition_count * TRANSITION
        if start + edge_count * EDGE > shapes_at or shapes_at > len(raw):
            sys.exit('%s: the tile layout is not the one this script reads' % path)
        speeds = np.frombuffer(raw, dtype=np.uint8, count=edge_count * EDGE, offset=start)[16::EDGE]
        if len(speeds) and not (speeds.min() >= 1 and speeds.max() <= 140):
            sys.exit('%s: speeds %d to %d km/h: the tile layout is not the one this script reads' % (path, speeds.min(), speeds.max()))
        lines = []
        for i in range(edge_count):
            shape = shape_of(raw, shapes_at, start + i * EDGE)
            if not shape or not (3 < shape[0][0] < 13 and 43 < shape[0][1] < 50):
                sys.exit('%s: section %d has no shape around Switzerland: the tile layout is not the one this script reads' % (path, i))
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
            lines.append('%d/%d/%d,%d,%d' % (level, tile_id, i, speed, jam))
            edges += 1
            slowed += jam < speed
        target = os.path.join(out_dir, os.path.relpath(path, tile_dir)[:-4] + '.csv')
        os.makedirs(os.path.dirname(target), exist_ok=True)
        open(target, 'w').write('\n'.join(lines) + '\n')
print('%d road sections, %d slowed, scale %.2f' % (edges, slowed, scale))
