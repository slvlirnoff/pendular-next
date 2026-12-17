#!/usr/bin/env bash
# Builds the data of the Plaza demo's Paths (its own MOTIS with the on-demand zones, flex.json,
# parking.json) into $PLAZA_DATA_DIR and swaps it in, without touching what is serving until the
# new data has passed its checks. The same steps as deploy/update-data.sh (which serves Pareto and
# must not be run for Plaza: it recreates Pareto's motis and app), with Plaza's own MOTIS config
# (motis-config.yml here: one timetable year + GTFS-Flex) and no Prism.
#
#   1. builds into $PLAZA_DATA_DIR/releases/<timestamp>.partial (downloads: GTFS, OSM, GTFS-Flex, parking)
#   2. checks it: files present, a throw-away MOTIS loads it and answers
#   3. flips the "current" symlink and recreates plaza-motis and plaza-paths; rolls back if
#      plaza-paths is not healthy afterwards
#
# Run from anywhere:  deploy/plaza/update-data.sh        (about 20 minutes; needs only Docker)
# Options (environment, or .env here): PLAZA_DATA_DIR (./data), PLAZA_MOTIS_IMAGE (the image that
# serves the data: the import uses its binary), PLAZA_IMPORT_MEM (6g: the import's memory cap, which
# keeps it from crowding the services on the VM), REUSE_RAW=<dir> (take gtfs.zip and
# switzerland.osm.pbf from that directory instead of downloading them), SKIP_SMOKE=1, KEEP_RELEASES=2.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
HERE=$PWD
REPO_DIR=$(cd ../.. && pwd)

if [ -f .env ]; then set -a; . ./.env; set +a; fi
DATA_DIR=$(realpath -m "${PLAZA_DATA_DIR:-./data}")
MOTIS_IMAGE=${PLAZA_MOTIS_IMAGE:-ghcr.io/slvlirnoff/pendular-motis:fork-latest}
DATA_IMAGE=plaza-data:local
IMPORT_MEM=${PLAZA_IMPORT_MEM:-6g}
KEEP_RELEASES=${KEEP_RELEASES:-2}
MIN_FREE_GB=${MIN_FREE_GB:-8}

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

command -v docker >/dev/null || die "docker not found"
mkdir -p "$DATA_DIR/releases"
exec 9>"$DATA_DIR/.update.lock"
flock -n 9 || die "another update is running"

free_gb=$(df -Pk "$DATA_DIR" | awk 'NR==2 {print int($4/1024/1024)}')
[ "$free_gb" -ge "$MIN_FREE_GB" ] || die "only ${free_gb} GB free in $DATA_DIR, need ${MIN_FREE_GB} GB"

STAMP=$(date -u +%Y%m%d-%H%M%S)
NEW="$DATA_DIR/releases/$STAMP.partial"
FINAL="$DATA_DIR/releases/$STAMP"
CHECK_NAME="plaza-motis-check-$STAMP"

cleanup() {
  rc=$?
  set +e
  docker rm -f "$CHECK_NAME" >/dev/null 2>&1
  if [ "$rc" -ne 0 ]; then
    if [ -n "${ROLLED_BACK:-}" ]; then log "FAILED (exit $rc): the new data was served and taken back; running on $ROLLED_BACK again."
    else log "FAILED (exit $rc): the running data was not touched."; fi
  fi
  if [ -d "$NEW" ]; then
    rm -rf "$NEW" 2>/dev/null || docker run --rm -v "$DATA_DIR/releases:/r" --entrypoint rm "$DATA_IMAGE" -rf "/r/$STAMP.partial"
  fi
}
trap cleanup EXIT
mkdir -p "$NEW/raw" "$NEW/build" "$NEW/motis"

log "== images"
docker image inspect "$MOTIS_IMAGE" >/dev/null 2>&1 || docker pull "$MOTIS_IMAGE"
# The data tools with the MOTIS binary of the image that will serve the index.
docker build -q -t "$DATA_IMAGE" -f "$REPO_DIR/deploy/Dockerfile.data" \
  --build-context motis_image="docker-image://$MOTIS_IMAGE" "$REPO_DIR/deploy" >/dev/null

# in_data <commands>: in the data image, laid out as the repository (scripts and this config.yml
# from the checkout; raw/, build/ and motis/data in the new directory).
in_data() {
  docker run --rm --user "$(id -u):$(id -g)" --memory "$IMPORT_MEM" --network bridge \
    -e RELEASE_STAMP="$STAMP" -e RELEASE_MOTIS="$MOTIS_IMAGE" \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$HERE/motis-config.yml:/pipeline/data/motis/config.yml:ro" \
    -v "$REPO_DIR/data/mybuxi:/pipeline/data/mybuxi:ro" \
    -v "$NEW/raw:/pipeline/data/raw" \
    -v "$NEW/build:/pipeline/data/build" \
    -v "$NEW/motis:/pipeline/data/motis/data" \
    "$DATA_IMAGE" bash -euo pipefail -c "$1"
}

log "== timetable and streets"
if [ -n "${REUSE_RAW:-}" ]; then
  log "taking gtfs.zip and switzerland.osm.pbf from $REUSE_RAW"
  cp "$REUSE_RAW/gtfs.zip" "$REUSE_RAW/switzerland.osm.pbf" "$NEW/raw/"
else
  in_data 'cd /pipeline/data/scripts && ./fetch.sh gtfs && ./fetch.sh osm' || die "the timetable or the streets were not fetched"
fi
[ -s "$NEW/raw/gtfs.zip" ] && [ -s "$NEW/raw/switzerland.osm.pbf" ] || die "gtfs.zip or switzerland.osm.pbf missing"

log "== on-demand zones (GTFS-Flex) and station parking"
in_data 'cd /pipeline/data/scripts && ./fetch.sh flex && ./fetch.sh parking && cd /pipeline && tsx data/scripts/build-parking.ts' \
  || die "the on-demand zones or the parking were not built"
[ -s "$NEW/raw/gtfs-flex.zip" ] && [ -s "$NEW/build/flex.json" ] || die "gtfs-flex.zip or flex.json missing"
[ -s "$NEW/build/parking.json" ] || die "parking.json missing"

log "== MOTIS import"
# The inputs are linked here, in the container that imports (each run is a fresh container).
in_data 'cd /pipeline/data/motis && mkdir -p input && for f in gtfs.zip gtfs-flex.zip switzerland.osm.pbf; do ln -sf ../../raw/$f input/$f; done
  motis import -c config.yml -d data' || die "the MOTIS import failed"
for f in config.yml tt.bin; do [ -s "$NEW/motis/$f" ] || die "MOTIS data incomplete: $f missing"; done
[ -d "$NEW/motis/osr" ] || die "MOTIS data incomplete: osr/ missing"
# Journey ids of the service alerts (the app's data check wants the file), and what the release was built from.
in_data 'python3 /pipeline/data/scripts/build-trip-ids.py /pipeline/data/build/trip-ids.tsv' || die "the journey ids were not built"
[ -s "$NEW/build/trip-ids.tsv" ] || die "trip-ids.tsv missing"
in_data 'python3 /pipeline/data/scripts/write-release.py /pipeline/data/raw /pipeline/data/build/release.json' || log "no release.json (the release is good without it)"

log "== assemble"
# Real time: the config names the gateway as on a workstation; here it is Pareto's otd service.
sed -i 's#http://127.0.0.1:8090/#http://otd:8090/#g' "$NEW/motis/config.yml"
mv "$NEW/build/parking.json" "$NEW/build/flex.json" "$NEW/build/trip-ids.tsv" "$NEW/"
[ ! -f "$NEW/build/release.json" ] || mv "$NEW/build/release.json" "$NEW/release.json"
rm -rf "$NEW/build" "$NEW/raw"
chmod -R a+rX "$NEW"

if [ -z "${SKIP_SMOKE:-}" ]; then
  log "== smoke test: a throw-away MOTIS on the new data"
  docker run -d --name "$CHECK_NAME" --memory 3g -v "$NEW/motis:/data:ro" "$MOTIS_IMAGE" >/dev/null
  ok=
  for _ in $(seq 1 60); do
    if docker exec "$CHECK_NAME" curl -fsS http://127.0.0.1:8080/api/v1/health >/dev/null 2>&1; then ok=1; break; fi
    [ "$(docker inspect -f '{{.State.Running}}' "$CHECK_NAME")" = true ] || break
    sleep 5
  done
  [ -n "$ok" ] || { docker logs --tail 30 "$CHECK_NAME" || true; die "new MOTIS did not become healthy"; }
  hits=$(docker exec "$CHECK_NAME" curl -fsS 'http://127.0.0.1:8080/api/v1/geocode?text=Andermatt' | grep -o '"type"' | wc -l)
  [ "$hits" -gt 0 ] || die "new MOTIS geocoder returned nothing for 'Andermatt'"
  docker rm -f "$CHECK_NAME" >/dev/null
  log "smoke test ok ($hits geocoder hits)"
fi

log "== go live"
PREVIOUS=$(readlink "$DATA_DIR/current" 2>/dev/null || true)
mv "$NEW" "$FINAL"
ln -sfn "releases/$STAMP" "$DATA_DIR/current.tmp"
mv -T "$DATA_DIR/current.tmp" "$DATA_DIR/current"
log "current -> releases/$STAMP (previous: ${PREVIOUS:-none})"

compose() { docker compose -f "$HERE/compose.yml" "$@"; }
if [ -n "$(compose ps -q plaza-motis 2>/dev/null)" ]; then
  recreate() { compose up -d --force-recreate --no-deps plaza-motis plaza-paths; }
  log "recreating plaza-motis and plaza-paths"
  recreate
  healthy=
  for _ in $(seq 1 60); do
    st=$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q plaza-paths)" 2>/dev/null || true)
    m=$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q plaza-motis)" 2>/dev/null || true)
    if [ "$st" = healthy ] && [ "$m" = healthy ]; then healthy=1; break; fi
    sleep 5
  done
  if [ -z "$healthy" ]; then
    compose logs --no-color --tail 50 plaza-motis plaza-paths || true
    if [ -n "$PREVIOUS" ] && [ -d "$DATA_DIR/$PREVIOUS" ]; then
      log "rolling back to $PREVIOUS"
      ln -sfn "$PREVIOUS" "$DATA_DIR/current.tmp"; mv -T "$DATA_DIR/current.tmp" "$DATA_DIR/current"
      recreate
      ROLLED_BACK="$PREVIOUS"
      # The release that failed is not kept (it would count as one of KEEP_RELEASES).
      rm -rf "$FINAL" 2>/dev/null || docker run --rm -v "$DATA_DIR/releases:/r" --entrypoint rm "$DATA_IMAGE" -rf "/r/$STAMP"
    fi
    die "plaza-motis / plaza-paths not healthy with the new data: rolled back"
  fi
else
  log "Plaza not running yet: start it with  docker compose up -d --build  (in $HERE)"
fi

mapfile -t old < <(find "$DATA_DIR/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' -printf '%f\n' | sort -r | tail -n +"$((KEEP_RELEASES + 1))")
for r in "${old[@]}"; do
  [ "releases/$r" = "$(readlink "$DATA_DIR/current")" ] && continue
  log "removing old release $r"
  rm -rf "$DATA_DIR/releases/$r"
done
log "done"
