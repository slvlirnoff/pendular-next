"""The six reference drives of the car calibration (packages/engine/data/density/SOURCES.md), by Valhalla.

    python3 data/scripts/valhalla-check.py [http://127.0.0.1:8002]

Asks a running Valhalla service (the one of data/build/valhalla/valhalla.json).

Prints, per drive: Valhalla's time on empty roads (the road's own speed), its time at rush hour
(the "constrained" speeds written by valhalla-jam.py; the same as empty roads before that step),
the typical time read from a navigation service on a weekday at 08:06, and what Pareto computes
today with MOTIS (street time x factor along the route).
"""
import json, sys, urllib.request

url = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8002').rstrip('/')
P = {'lovatens': (46.6925, 6.8615), 'epfl': (46.5191, 6.5668), 'lucens': (46.7085, 6.8393), 'gare': (46.5167, 6.6291),
     'flon': (46.5207, 6.6301), 'echallens': (46.6413, 6.6337), 'romont': (46.6936, 6.9119)}
# drive: (typical minutes, low, high, MOTIS street minutes, Pareto today)
DRIVES = {'lucens gare': (45, 35, 60, 26, 42), 'lucens epfl': (45, 35, 60, 31, 47), 'lucens flon': (45, 35, 60, 26, 41),
          'echallens flon': (35, 24, 45, 15, 29), 'echallens epfl': (26, 22, 30, 17, 26), 'lovatens romont': (7, 7, 7, 6, 7)}

def minutes(a, b, speed_types):
    q = {'locations': [{'lat': P[a][0], 'lon': P[a][1]}, {'lat': P[b][0], 'lon': P[b][1]}], 'costing': 'auto',
         'costing_options': {'auto': {'speed_types': speed_types}}, 'directions_type': 'none'}
    request = urllib.request.Request(url + '/route', json.dumps(q).encode(), {'Content-Type': 'application/json'})
    return json.load(urllib.request.urlopen(request, timeout=60))['trip']['summary']['time'] / 60

print('%-16s %6s %6s %8s %14s %6s %6s' % ('drive', 'empty', 'rush', 'typical', '(range)', 'MOTIS', 'Pareto'))
err = 0.0
for name, (typical, low, high, motis, pareto) in DRIVES.items():
    a, b = name.split(' ')
    empty = minutes(a, b, ['predicted'])        # no predicted speeds exist: the road's own speed
    rush = minutes(a, b, ['constrained'])
    err += abs(rush - typical)
    print('%-16s %6.1f %6.1f %8d %14s %6d %6d' % (name, empty, rush, typical, '(%d-%d)' % (low, high), motis, pareto))
print('mean distance from the typical time: %.1f min' % (err / len(DRIVES)))
