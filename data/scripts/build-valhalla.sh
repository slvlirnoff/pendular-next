#!/usr/bin/env bash
# Builds what Prisme needs for the car: Valhalla's road tiles from the OSM extract that MOTIS
# uses, Pareto's rush-hour slow-down written onto every road section, the tiles packed into one
# file, and the files of the two services that read it. Needs Valhalla 3.9 (its commands valhalla_build_config,
# valhalla_build_tiles, valhalla_add_predicted_traffic and valhalla_build_extract on the PATH) and python3 with numpy.
# deploy/update-data.sh runs it inside the Valhalla image; on a workstation,
# "pip install pyvalhalla" installs the same programs. About 3 minutes for the tiles, 3 for the
# slow-down; 1.6 GB under data/build/valhalla (0.8 GB once tiles/ is deleted: the services
# read tiles.tar).
#
#   data/scripts/build-valhalla.sh            everything
#   data/scripts/build-valhalla.sh --config   only the two service files (the tiles are kept)
#
# Then:
#   valhalla_service data/build/valhalla/valhalla.json 4        port 8002, VALHALLA_URL
#   valhalla_service data/build/valhalla/valhalla-near.json 4   port 8003, VALHALLA_NEAR_URL
#   python3 data/scripts/valhalla-check.py                      six reference drives, against :8002
#   pnpm tsx data/scripts/build-prisme-drives.ts                the drives to the car parks
#
# VALHALLA_DIR: where to build (default data/build/valhalla). The service files name the tiles by
# their full path, so build where the services will read them.
# ELEVATION_DIR: the terrain heights (default data/raw/elevation), downloaded once (0.5 GB) and
# kept: the tiles then know the slope of every road section, which the bike and the walk count.
set -euo pipefail
cd "$(dirname "$0")/../.."
V="${VALHALLA_DIR:-data/build/valhalla}"
case "$V" in /*) ;; *) V="$PWD/$V" ;; esac
OSM="${OSM_FILE:-data/raw/switzerland.osm.pbf}"
SCALE="${JAM_SCALE:-1.4}"
ELEV="${ELEVATION_DIR:-data/raw/elevation}"
case "$ELEV" in /*) ;; *) ELEV="$PWD/$ELEV" ;; esac
mkdir -p "$V"

valhalla_build_config --mjolnir-tile-dir "$V/tiles" > "$V/valhalla.json"
# Three settings decide whether a matrix from one place takes seconds or minutes:
# - the method: one search outward from the one place (the default took 40 s for 1,500 places);
# - how far that search goes, whatever is asked: 95 km for the drives to a site (90 minutes),
#   36 km for the drives to a station car park. Hence two services on the same tiles;
# - how many places one request may hold.
python3 - "$V" "$ELEV" <<'PY'
import json, os, sys
v, elev = sys.argv[1], sys.argv[2]
for name, port, reach in (('valhalla', 8002, 95000), ('valhalla-near', 8003, 36000)):
    c = json.load(open(f'{v}/valhalla.json'))
    c['thor']['source_to_target_algorithm'] = 'timedistancematrix'
    c['service_limits']['auto']['max_matrix_distance'] = reach
    # The bike and the e-bike go an hour (asked up to 25 km as the crow flies), the walk too.
    c['service_limits']['bicycle']['max_matrix_distance'] = 40000
    c['service_limits']['pedestrian']['max_matrix_distance'] = 8000
    for way in ('auto', 'bicycle', 'pedestrian'):
        c['service_limits'][way]['max_matrix_location_pairs'] = 30000
    # On foot and by bike no boat is taken: that needs the right to rule ways out.
    c['service_limits']['allow_hard_exclusions'] = True
    c['httpd']['service']['listen'] = f'tcp://*:{port}'
    c['httpd']['service']['drain_seconds'] = 1
    # The services read the tiles packed in one file, mapped into memory and shared by their
    # threads: 0.4 GB of their own memory. From the directory, every thread keeps up to 1 GB of
    # tiles of its own (1.9 GB measured with two threads), for the same time per site.
    c['mjolnir']['tile_extract'] = f'{v}/tiles.tar'
    c['mjolnir'].pop('traffic_extract', None)
    # Read when the tiles are built only: the services need no heights.
    c['additional_data']['elevation'] = elev + '/'
    # No borders or time zones file.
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
# Terrain heights of Switzerland and around, one file per degree (Tilezen's "skadi" tiles, from
# SRTM and national surveys, about 30 m): those missing are downloaded.
for lat in 45 46 47; do
  for lon in 05 06 07 08 09 10; do
    f="$ELEV/N$lat/N${lat}E0$lon.hgt"
    [ -s "$f" ] && continue
    mkdir -p "$ELEV/N$lat"
    curl -fsS --retry 3 "https://elevation-tiles-prod.s3.amazonaws.com/skadi/N$lat/N${lat}E0$lon.hgt.gz" | gunzip > "$f.part"
    [ "$(stat -c %s "$f.part")" = 25934402 ] || { echo "elevation file N${lat}E0$lon is incomplete" >&2; exit 1; }
    mv "$f.part" "$f"
  done
done
rm -rf "$V/tiles" "$V/jam" "$V/tiles.tar"
valhalla_build_tiles -c "$V/valhalla.json" "$OSM" > "$V/build.log" 2>&1
# Pareto's factors were fitted on MOTIS's street times. On Valhalla's, made 1.4 times stronger,
# they bring the six reference drives within 1.3 minutes of the typical times.
python3 data/scripts/valhalla-jam.py "$V/valhalla.json" "$V/jam" --scale "$SCALE"
valhalla_add_predicted_traffic -c "$V/valhalla.json" -j "$(nproc)" "$V/jam" >> "$V/build.log" 2>&1
rm -rf "$V/jam"
valhalla_build_extract -c "$V/valhalla.json" -v >> "$V/build.log" 2>&1
[ -s "$V/tiles.tar" ] || { echo "tiles.tar was not written, see $V/build.log" >&2; exit 1; }
