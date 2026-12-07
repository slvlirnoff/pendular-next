#!/usr/bin/env bash
# Builds what Prisme needs for the car: Valhalla's road tiles from the OSM extract that MOTIS
# uses, Pareto's rush-hour slow-down written onto every road section, and the files of the two
# services that read those tiles. Needs python3 with the "pyvalhalla" package (pip install
# pyvalhalla), which brings the valhalla_* commands. About 3 minutes for the tiles, 2 for the
# slow-down; 1 GB under data/build/valhalla.
#
#   data/scripts/build-valhalla.sh            everything
#   data/scripts/build-valhalla.sh --config   only the two service files (the tiles are kept)
#
# Then:
#   valhalla_service data/build/valhalla/valhalla.json 4        port 8002, VALHALLA_URL
#   valhalla_service data/build/valhalla/valhalla-near.json 4   port 8003, VALHALLA_NEAR_URL
#   pnpm tsx data/scripts/build-prisme-drives.ts                the drives to the car parks
set -euo pipefail
cd "$(dirname "$0")/../.."
V="${VALHALLA_DIR:-data/build/valhalla}"
OSM="${OSM_FILE:-data/raw/switzerland.osm.pbf}"
SCALE="${JAM_SCALE:-1.4}"
mkdir -p "$V"

valhalla_build_config --mjolnir-tile-dir "$PWD/$V/tiles" > "$V/valhalla.json"
# Three settings decide whether a matrix from one place takes seconds or minutes:
# - the method: one search outward from the one place (the default took 40 s for 1,500 places);
# - how far that search goes, whatever is asked: 95 km for the drives to a site (90 minutes),
#   36 km for the drives to a station car park. Hence two services on the same tiles;
# - how many places one request may hold.
python3 - "$V" <<'PY'
import json, os, sys
v = sys.argv[1]
for name, port, reach in (('valhalla', 8002, 95000), ('valhalla-near', 8003, 36000)):
    c = json.load(open(f'{v}/valhalla.json'))
    c['thor']['source_to_target_algorithm'] = 'timedistancematrix'
    c['service_limits']['auto']['max_matrix_distance'] = reach
    c['service_limits']['auto']['max_matrix_location_pairs'] = 30000
    c['httpd']['service']['listen'] = f'tcp://*:{port}'
    c['httpd']['service']['drain_seconds'] = 1
    # No packed tiles, no borders or time zones file: the tile directory is all there is.
    for k in ('tile_extract', 'traffic_extract'):
        c['mjolnir'].pop(k, None)
    c['mjolnir']['admin'] = os.path.abspath(f'{v}/admin.sqlite')
    c['mjolnir']['timezone'] = os.path.abspath(f'{v}/tz.sqlite')
    # The parts of one service talk through these; the second service needs its own.
    if name != 'valhalla':
        for part, key in (('loki', 'proxy'), ('thor', 'proxy'), ('odin', 'proxy'), ('httpd', 'loopback'), ('httpd', 'interrupt')):
            c[part]['service'][key] = c[part]['service'][key].replace('/tmp/', '/tmp/near_')
    json.dump(c, open(f'{v}/{name}.json', 'w'), indent=2)
PY
[ "${1:-}" = "--config" ] && exit 0

[ -f "$OSM" ] || { echo "missing $OSM: run data/scripts/fetch.sh first" >&2; exit 1; }
rm -rf "$V/tiles" "$V/jam"
valhalla_build_tiles -c "$V/valhalla.json" "$OSM" > "$V/build.log" 2>&1
# Pareto's factors were fitted on MOTIS's street times. On Valhalla's, made 1.4 times stronger,
# they bring the six reference drives within 1.3 minutes of the typical times.
python3 data/scripts/valhalla-jam.py "$V/valhalla.json" "$V/jam" --scale "$SCALE"
valhalla_add_predicted_traffic -c "$V/valhalla.json" -j 4 "$V/jam" >> "$V/build.log" 2>&1
python3 data/scripts/valhalla-check.py "$V/valhalla.json"
