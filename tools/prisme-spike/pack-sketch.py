"""Packs the output of reach.ts and a few lake outlines for the sketch in docs/prisme-proposal.

    python3 -I tools/prisme-spike/pack-sketch.py OUT_DIR WATER.geojsonseq SITE.json [SITE.json ...]

WATER: `osmium tags-filter switzerland.osm.pbf r/natural=water w/natural=water` then
`osmium export -f geojsonseq --geometry-types=polygon`. Writes OUT_DIR/site-<n>.json (the hectares
reach.ts kept: within 90 minutes by car or by public transport; columns as base64) and
OUT_DIR/context.json (lakes over 3 km2 and town names, in LV95 metres).
"""
import base64, json, struct, sys

out_dir, water, sites = sys.argv[1], sys.argv[2], sys.argv[3:]

def lv95(lat, lon):
    p = (lat * 3600 - 169028.66) / 10000
    l = (lon * 3600 - 26782.5) / 10000
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3
    return e, n

def b64(fmt, values):
    return base64.b64encode(struct.pack('<%d%s' % (len(values), fmt), *values)).decode()

def parks(items):
    return [{'name': c['name'], 'onward': c['onward'], 'capacity': c['capacity'], 'e': round(lv95(c['lat'], c['lon'])[0]), 'n': round(lv95(c['lat'], c['lon'])[1])} for c in items]

for i, path in enumerate(sites):
    d = json.load(open(path))
    col = lambda name: d[name]
    packed = {
        'summary': d['summary'], 'e0': d['e0'], 'n0': d['n0'], 'cellM': d['cellM'], 'site': d['site'], 'n': len(d['x']),
        'u16': {name: b64('H', [min(65535, v) for v in col(name)]) for name in ('x', 'y', 'res', 'wa', 'jobs')},
        'u8': {name: b64('B', col(name)) for name in ('pt0', 'pt1', 'pt2', 'pt', 'conn', 'car', 'carEmpty', 'bike', 'rail', 'ride')},
        # Which car park: 255 for none.
        'at': {name: b64('B', [v if 0 <= v < 255 else 255 for v in col(name)]) for name in ('railAt', 'rideAt')},
        'railParks': parks(d['railParks']), 'rideParks': parks(d['rideParks']),
        # The time by each city car park on its own, in the order of rideParks.
        'rideEach': [b64('B', column) for column in d['rideEach']],
    }
    assert len(d['railParks']) < 255
    json.dump(packed, open('%s/site-%d.json' % (out_dir, i), 'w'), separators=(',', ':'))
    print(path, len(d['x']), 'hectares')

def area(ring):
    return abs(sum(ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1] for k in range(len(ring) - 1))) / 2

def simplify(pts, tol):
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        norm = (dx * dx + dy * dy) ** 0.5 or 1
        far, at = 0, -1
        for k in range(a + 1, b):
            dist = abs(dy * (pts[k][0] - ax) - dx * (pts[k][1] - ay)) / norm
            if dist > far:
                far, at = dist, k
        if far > tol:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [p for p, k in zip(pts, keep) if k]

lakes = []
for line in open(water, encoding='utf8'):
    line = line.strip().lstrip('\x1e')
    if not line:
        continue
    f = json.loads(line)
    g = f['geometry']
    polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
    for poly in polys:
        ring = [lv95(lat, lon) for lon, lat in poly[0]]
        if area(ring) < 3e6:
            continue
        # A closed ring has no chord to measure from: cut it at the point furthest from its start.
        far = max(range(len(ring)), key=lambda k: (ring[k][0] - ring[0][0]) ** 2 + (ring[k][1] - ring[0][1]) ** 2)
        s = simplify(ring[:far + 1], 80) + simplify(ring[far:], 80)[1:]
        lakes.append([round(v) for p in s for v in p])
towns = [
    ('Lausanne', 46.5197, 6.6323, 1), ('Genève', 46.2044, 6.1432, 1), ('Bern', 46.9480, 7.4474, 1), ('Fribourg', 46.8065, 7.1620, 1), ('Neuchâtel', 46.9900, 6.9293, 1),
    ('Yverdon-les-Bains', 46.7785, 6.6410, 1), ('Sion', 46.2331, 7.3606, 1), ('Biel/Bienne', 47.1368, 7.2468, 1),
    ('Nyon', 46.3833, 6.2396, 2), ('Morges', 46.5113, 6.4985, 2), ('Vevey', 46.4628, 6.8419, 2), ('Montreux', 46.4312, 6.9107, 2), ('Bulle', 46.6195, 7.0570, 2),
    ('Martigny', 46.1028, 7.0730, 2), ('Monthey', 46.2548, 6.9543, 2), ('Aigle', 46.3180, 6.9646, 2), ('Payerne', 46.8220, 6.9380, 2), ('Moudon', 46.6690, 6.7970, 2),
    ('Echallens', 46.6413, 6.6336, 2), ('Romont', 46.6960, 6.9190, 2), ('Vallorbe', 46.7120, 6.3790, 2), ('Orbe', 46.7250, 6.5320, 2), ('Gland', 46.4210, 6.2700, 2),
    ('La Chaux-de-Fonds', 47.1035, 6.8328, 2), ('Estavayer-le-Lac', 46.8490, 6.8480, 2), ('Thun', 46.7580, 7.6280, 2), ('Solothurn', 47.2088, 7.5323, 2),
    ('Thonon-les-Bains', 46.3710, 6.4790, 2), ('Pontarlier', 46.9040, 6.3550, 2), ('Annemasse', 46.1940, 6.2340, 2), ('Sainte-Croix', 46.8220, 6.5030, 2), ('Murten', 46.9280, 7.1170, 2),
]
json.dump({'lakes': lakes, 'towns': [{'name': t[0], 'e': round(lv95(t[1], t[2])[0]), 'n': round(lv95(t[1], t[2])[1]), 'rank': t[3]} for t in towns]},
          open('%s/context.json' % out_dir, 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(lakes), 'lakes', sum(len(l) for l in lakes) // 2, 'points')
