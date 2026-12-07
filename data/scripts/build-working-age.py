"""People of working age (20 to 64) per hectare, in the order of the engine's density file.

    python3 -I data/scripts/build-working-age.py data/raw/density/pop2025_ha.csv packages/reach/data/working-age.json

The source is the hectare file of STATPOP (see packages/engine/data/density/SOURCES.md for the
address), the one the density file is built from. It has no column for 20 to 64: the ages come
in five-year classes per sex (BBM01 to BBM19, BBW01 to BBW19; class 05 is 20 to 24, class 13 is
60 to 64). The statistics office writes 3 for every count of 1 to 3, so adding 18 classes
overstates small hectares. The share of the classes is therefore applied to the total:
working age = BBTOT x (classes 05 to 13) / (classes 01 to 19).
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
working = [0] * len(ids)
total = raw = 0.0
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
        share = sum(by_class[4:13]) / every if every > 0 else 0
        working[i] += float(v[col['BBTOT']]) * share
        total += float(v[col['BBTOT']])
        raw += sum(by_class[4:13])
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump({'source': 'BFS STATPOP 2025, hectares, age classes 05 to 13 as a share of BBTOT', 'working': [round(x) for x in working]}, open(out, 'w'), separators=(',', ':'))
print('residents %d, of working age %d (%.1f %%); the classes added up as they are would give %d' % (total, sum(round(x) for x in working), 100 * sum(working) / total, raw))
