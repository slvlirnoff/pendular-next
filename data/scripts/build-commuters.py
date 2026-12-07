"""Who works in a municipality, by the municipality they live in, and the municipality of every
hectare of the engine's density file: what Prisme needs to count the people who work around a
site today (packages/reach/src/commuters.ts).

    python3 -I data/scripts/build-commuters.py data/raw/commuters/commuters.csv \
        data/raw/commuters/g1g20_10182020 packages/reach/data/commuters.json

Sources, both from the Federal Statistical Office (addresses in packages/reach/data/SOURCES.md):
  - "Employed persons by commune of residence and work, 2014, 2018 and 2020" (CSV). The year 2020
    and the perspective of the commune of work are read: for every commune of work, the communes
    of residence of at least 5 of its workers; the rest is grouped per canton under commune 7777
    ("other communes") and cannot be placed. Communes as on 18.10.2020.
  - "Generalised municipal boundaries" of the same day, as a shapefile (.shp and .dbf beside each
    other, LV95). Read here without a library: polygons only, GMDNR and GMDNAME.

A hectare belongs to the commune whose polygon holds its centre; one just outside every polygon
(a shore, the border: the boundaries are generalised) takes the commune of the nearest hectare
within 500 m.
"""
import bisect, csv, json, os, struct, sys

YEAR = '2020'
OTHER = '7777'
NEAR_CELLS = 5

src, shape, out = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
d = json.load(open(os.path.join(root, 'packages/engine/data/density/density-1km.json')))
width, e0, n0, cell = d['width'], d['e0'], d['n0'], d['cellM']
ids, acc = [], 0
for k in d['key']:
    acc += k
    ids.append(acc)

# ---- the communes: number and name (.dbf), outline (.shp), in the same order
dbf = open(shape + '.dbf', 'rb').read()
count, head_len, rec_len = struct.unpack('<IHH', dbf[4:12])
fields, o, at = {}, 32, 1
while dbf[o] != 0x0D:
    name, size = dbf[o:o + 11].split(b'\0')[0].decode(), dbf[o + 16]
    fields[name] = (at, size)
    at += size
    o += 32
def attr(i, name):
    a, size = fields[name]
    return dbf[head_len + i * rec_len + a:head_len + i * rec_len + a + size].decode('utf8').strip()
communes = [(int(attr(i, 'GMDNR')), attr(i, 'GMDNAME')) for i in range(count)]

shp = open(shape + '.shp', 'rb').read()
rings_of, o = [], 100
while o < len(shp):
    words = struct.unpack('>i', shp[o + 4:o + 8])[0]
    rec = shp[o + 8:o + 8 + 2 * words]
    o += 8 + 2 * words
    kind = struct.unpack('<i', rec[:4])[0]
    if kind not in (5, 15, 25):
        sys.exit('not a polygon shapefile (shape type %d)' % kind)
    parts, points = struct.unpack('<ii', rec[36:44])
    starts = list(struct.unpack('<%di' % parts, rec[44:44 + 4 * parts])) + [points]
    xy = struct.unpack('<%dd' % (2 * points), rec[44 + 4 * parts:44 + 4 * parts + 16 * points])
    rings_of.append([[(xy[2 * j], xy[2 * j + 1]) for j in range(starts[p], starts[p + 1])] for p in range(parts)])
if len(rings_of) != count:
    sys.exit('%d outlines for %d communes' % (len(rings_of), count))

# ---- the commune of every hectare: each outline is filled row by row (even-odd over its rings,
# so that holes and enclaves come out right), and the hectares of the row within are taken
rows = {}
for i, cid in enumerate(ids):
    rows.setdefault(cid // width, []).append((cid % width, i))
cols = {r: [c for c, _ in v] for r, v in rows.items()}
commune_of = [-1] * len(ids)
for k, rings in enumerate(rings_of):
    ys = [y for ring in rings for _, y in ring]
    for r in range(int((min(ys) - n0) // cell), int((max(ys) - n0) // cell) + 1):
        if r not in rows:
            continue
        y = n0 + (r + 0.5) * cell
        xs = []
        for ring in rings:
            for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                if (y1 <= y) != (y2 <= y):
                    xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        xs.sort()
        for a, b in zip(xs[::2], xs[1::2]):
            # hectares whose centre e0 + (c + 0.5) * cell lies in [a, b)
            lo = bisect.bisect_left(cols[r], (a - e0) / cell - 0.5)
            hi = bisect.bisect_left(cols[r], (b - e0) / cell - 0.5)
            for _, i in rows[r][lo:hi]:
                commune_of[i] = k
inside = sum(1 for k in commune_of if k >= 0)
near = 0
for i, cid in enumerate(ids):
    if commune_of[i] >= 0:
        continue
    r, c, best = cid // width, cid % width, None
    for rr in range(r - NEAR_CELLS, r + NEAR_CELLS + 1):
        if rr not in rows:
            continue
        lo = bisect.bisect_left(cols[rr], c - NEAR_CELLS)
        for cc, j in rows[rr][lo:]:
            if cc > c + NEAR_CELLS:
                break
            # Only hectares placed by their own centre lend their commune (the others are below -1).
            if commune_of[j] >= 0:
                dist = (rr - r) ** 2 + (cc - c) ** 2
                if dist <= NEAR_CELLS ** 2 and (best is None or dist < best[0]):
                    best = (dist, commune_of[j])
    if best:
        near += 1
        commune_of[i] = -2 - best[1]
commune_of = [k if k >= -1 else -2 - k for k in commune_of]

# ---- the flows: commune of work -> commune of residence -> employed persons
index = {number: k for k, (number, _) in enumerate(communes)}
flows = [dict() for _ in communes]
other = [0] * len(communes)
unknown = 0
with open(src, encoding='utf-8-sig', newline='') as f:
    for r in csv.DictReader(f):
        if r['PERSPECTIVE'] != 'W' or r['REF_YEAR'] != YEAR:
            continue
        work, home, n = index.get(int(r['GEO_COMM_WORK'])), r['GEO_COMM_RESID'], int(r['VALUE'])
        if work is None:
            unknown += n
        elif home == OTHER or int(home) not in index:
            other[work] += n
        else:
            flows[work][index[int(home)]] = flows[work].get(index[int(home)], 0) + n

# Runs of hectares of the same commune: [commune, hectares, commune, hectares, ...].
runs = []
for k in commune_of:
    if runs and runs[-2] == k:
        runs[-1] += 1
    else:
        runs += [k, 1]
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump({
    'source': 'BFS, employed persons by commune of residence and work %s (AHV, STATPOP, STATENT), communes and generalised boundaries as on 18.10.2020' % YEAR,
    'year': int(YEAR),
    'ids': [number for number, _ in communes],
    'names': [name for _, name in communes],
    'cells': runs,
    'flows': [[x for home in sorted(fl) for x in (home, fl[home])] for fl in flows],
    'other': other,
}, open(out, 'w'), ensure_ascii=False, separators=(',', ':'))
placed = sum(sum(fl.values()) for fl in flows)
res = d['res']
print('%d communes; %d hectares: %d inside an outline, %d taken from a neighbour, %d without (%.2f %% of residents)' % (
    len(communes), len(ids), inside, near, len(ids) - inside - near, 100 * sum(res[i] for i, k in enumerate(commune_of) if k < 0) / sum(res)))
print('employed %d: %d by commune of residence (%.1f %%), %d under "other communes"%s; %d pairs; %.1f MB' % (
    placed + sum(other), placed, 100 * placed / (placed + sum(other)), sum(other), '; %d in communes of work not in the boundaries' % unknown if unknown else '',
    sum(len(fl) for fl in flows), os.path.getsize(out) / 1e6))
