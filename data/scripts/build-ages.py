"""Residents by age per hectare, in the order of the engine's density file: of working age (20 to
64), young (15 to 24: apprentices and students), and 65 or older.

    python3 -I data/scripts/build-ages.py data/raw/density/pop2025_ha.csv packages/reach/data/ages.json

The source is the hectare file of STATPOP (see packages/engine/data/density/SOURCES.md for the
address), the one the density file is built from. The ages come in five-year classes per sex
(BBM01 to BBM19, BBW01 to BBW19; class 04 is 15 to 19, class 05 is 20 to 24, class 13 is 60 to
64, class 14 is 65 to 69). The statistics office writes 3 for every count of 1 to 3, so adding
classes overstates small hectares. The share of the classes is therefore applied to the total:
working age = BBTOT x (classes 05 to 13) / (classes 01 to 19), and likewise for the others.
"""
import json, os, sys

src, out = sys.argv[1], sys.argv[2]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
d = json.load(open(os.path.join(root, 'packages/engine/data/density/density-1km.json')))
ids, acc = [], 0
for k in d['key']:
    acc += k
    ids.append(acc)
at = {v: i for i, v in enumerate(ids)}
# name: first and last class (1 to 19)
GROUPS = {'working': (5, 13), 'young': (4, 5), 'senior': (14, 19)}
out_cols = {name: [0.0] * len(ids) for name in GROUPS}
total = 0.0
with open(src, encoding='utf8') as f:
    head = f.readline().rstrip('\n').split(';')
    col = {h: i for i, h in enumerate(head)}
    ages = [(col['BBM%02d' % k], col['BBW%02d' % k]) for k in range(1, 20)]
    for line in f:
        v = line.rstrip('\n').split(';')
        if v[col['NOLOC']] == '1':
            continue
        cell = int((int(v[col['N_KOORD']]) - d['n0']) // d['cellM']) * d['width'] + int((int(v[col['E_KOORD']]) - d['e0']) // d['cellM'])
        i = at.get(cell)
        if i is None:
            continue
        by_class = [float(v[m]) + float(v[w]) for m, w in ages]
        every = sum(by_class)
        for name, (a, b) in GROUPS.items():
            out_cols[name][i] += float(v[col['BBTOT']]) * (sum(by_class[a - 1:b]) / every if every > 0 else 0)
        total += float(v[col['BBTOT']])
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump({'source': 'BFS STATPOP 2025, hectares, age classes as a share of BBTOT: working 05 to 13, young 04 to 05, senior 14 to 19',
           **{name: [round(x) for x in c] for name, c in out_cols.items()}}, open(out, 'w'), separators=(',', ':'))
print('residents %d; %s' % (total, ', '.join('%s %d (%.1f %%)' % (name, sum(round(x) for x in c), 100 * sum(c) / total) for name, c in out_cols.items())))
