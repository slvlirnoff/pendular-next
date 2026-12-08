#!/usr/bin/env bash
# Refreshes the data (timetable, OSM, parking, MOTIS index; with the Prisme overlay also Valhalla's
# road tiles, the drives to the car parks and the walks to the stops) without touching what is serving.
#
#   1. builds into a NEW directory  $DATA_DIR/releases/<timestamp>.partial
#   2. checks the result (files present, parking.json parses, a throw-away MOTIS loads it and answers)
#   3. only then renames it to releases/<timestamp>, flips the "current" symlink and recreates the
#      motis and app containers; if the new MOTIS is not healthy afterwards, the symlink is flipped back.
# Any failure before step 3 deletes the partial directory and leaves the running data untouched.
#
# Needs only Docker (with the compose plugin). Run from anywhere:  deploy/update-data.sh
# Options (environment): SKIP_SMOKE=1 skips the throw-away MOTIS check; KEEP_RELEASES=2 (default).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
DEPLOY_DIR=$PWD
REPO_DIR=$(dirname "$DEPLOY_DIR")

if [ -f .env ]; then set -a; . ./.env; set +a; fi
DATA_DIR=$(realpath -m "${DATA_DIR:-./data}")
export DATA_DIR
KEEP_RELEASES=${KEEP_RELEASES:-2}
MIN_FREE_GB=${MIN_FREE_GB:-10}

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
WHY=
die() { WHY=$*; log "ERROR: $*"; exit 1; }

# Tells the status page (deploy/status) how the update went: STATUS_PUSH_URL is the address of
# its "Weekly data update" line and STATUS_PUSH_TOKEN its word, both in .env. Without them
# nothing is told; a status page that does not answer never fails the update.
tell_status() {  # true|false [why]
  [ -n "${STATUS_PUSH_URL:-}" ] && [ -n "${STATUS_PUSH_TOKEN:-}" ] || return 0
  command -v curl >/dev/null || { log "status page not told: curl not found"; return 0; }
  curl -fsS -m 20 -o /dev/null -X POST -G -H "Authorization: Bearer $STATUS_PUSH_TOKEN" \
    --data-urlencode "success=$1" --data-urlencode "error=${2:-}" --data-urlencode "duration=${SECONDS}s" \
    "$STATUS_PUSH_URL" || log "status page not told: it did not take the result"
}

command -v docker >/dev/null || die "docker not found"
mkdir -p "$DATA_DIR/releases"

# One update at a time.
exec 9>"$DATA_DIR/.update.lock"
flock -n 9 || die "another update is running"

free_gb=$(df -Pk "$DATA_DIR" | awk 'NR==2 {print int($4/1024/1024)}')
[ "$free_gb" -ge "$MIN_FREE_GB" ] || die "only ${free_gb} GB free in $DATA_DIR, need ${MIN_FREE_GB} GB (raw download + index)"

STAMP=$(date -u +%Y%m%d-%H%M%S)
NEW="$DATA_DIR/releases/$STAMP.partial"
FINAL="$DATA_DIR/releases/$STAMP"
CHECK_NAME="pareto-motis-check-$STAMP"
VALHALLA_CHECK="pareto-valhalla-check-$STAMP"
cleanup() {
  rc=$?
  docker rm -f "$CHECK_NAME" "$VALHALLA_CHECK" >/dev/null 2>&1 || true
  if [ -d "$NEW" ]; then
    # Files written by the container may belong to another uid; remove through a container if needed.
    rm -rf "$NEW" 2>/dev/null || docker run --rm -v "$DATA_DIR/releases:/r" --entrypoint rm pareto-data:local -rf "/r/$STAMP.partial" || true
  fi
  if [ "$rc" -ne 0 ]; then
    log "FAILED (exit $rc): running data was not touched."
    tell_status false "${WHY:-stopped with exit $rc}"
  fi
}
trap cleanup EXIT

mkdir -p "$NEW/raw" "$NEW/build" "$NEW/motis"

# Prisme (compose.prisme.yml in COMPOSE_FILE): the stack then has a valhalla service.
PRISME=
# The terrain heights (0.5 GB) are downloaded once and kept beside the releases.
if docker compose config --services | grep -qx valhalla; then PRISME=1; mkdir -p "$NEW/valhalla" "$DATA_DIR/elevation"; fi

log "building images (cached when unchanged)"
[ -z "$PRISME" ] || docker compose build valhalla
# With the fork overlay, motis is a published image (no build): pull it instead, and the data
# image takes its MOTIS binary from that same image.
if docker compose config motis | grep -q '^    build:'; then
  docker compose build motis data otd
else
  docker compose pull motis
  docker compose build data otd
fi

log "fetching inputs and building into $NEW"
# The scripts and config.yml come from this checkout; raw/, build/ and motis/data from the new directory.
# The MOTIS binary is the one inside the image (same version as the server), so fetch.sh's "motis" step is skipped.
docker compose --profile tools run --rm --no-deps --user "$(id -u):$(id -g)" \
  -e RELEASE_STAMP="$STAMP" -e RELEASE_MOTIS="${MOTIS_VERSION:-}" -e RELEASE_PRISME="$PRISME" -e RELEASE_SHARED="${SHAREDMOBILITY_CONTACT:+1}" \
  -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
  -v "$REPO_DIR/data/motis/config.yml:/pipeline/data/motis/config.yml:ro" \
  -v "$NEW/raw:/pipeline/data/raw" \
  -v "$NEW/build:/pipeline/data/build" \
  -v "$NEW/motis:/pipeline/data/motis/data" \
  data bash -euxo pipefail -c '
    cd /pipeline/data/scripts
    ./fetch.sh gtfs
    ./fetch.sh osm
    ./fetch.sh parking
    cd /pipeline
    tsx data/scripts/build-parking.ts
    cd /pipeline/data/motis
    motis import -c config.yml -d data
    # Journey ids of the service alerts, for the otd service (from the timetables just imported).
    python3 /pipeline/data/scripts/build-trip-ids.py /pipeline/data/build/trip-ids.tsv
    # What this release was built from, for /api/health/data; the release is good without it.
    python3 /pipeline/data/scripts/write-release.py /pipeline/data/raw /pipeline/data/build/release.json || true
  '

log "checking the result"
[ -s "$NEW/build/parking.json" ] || die "parking.json missing"
docker compose --profile tools run --rm --no-deps --user "$(id -u):$(id -g)" \
  -v "$NEW/build:/b:ro" data node -e '
    const j = JSON.parse(require("fs").readFileSync("/b/parking.json", "utf8"));
    if (!Array.isArray(j.sites) || j.sites.length < 100) { console.error("parking.json: too few sites"); process.exit(1); }
    console.log("parking.json ok:", j.sites.length, "sites");'
for f in config.yml tt.bin; do [ -s "$NEW/motis/$f" ] || die "MOTIS data incomplete: $f missing"; done
[ -d "$NEW/motis/osr" ] || die "MOTIS data incomplete: osr/ missing"
[ -s "$NEW/build/trip-ids.tsv" ] || die "trip-ids.tsv missing"

# Prisme: road tiles with the rush-hour speeds, then the drives to every car park, asked from a
# throw-away Valhalla on those tiles (which also proves that they load and answer).
if [ -n "$PRISME" ]; then
  VALHALLA_IMAGE="$(docker compose config --images valhalla)"
  log "building Valhalla's road tiles (about 6 minutes)"
  # Built at the path where the service will read them (/data/valhalla): the service files name it.
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e VALHALLA_DIR=/data/valhalla -e OSM_FILE=/pipeline/data/raw/switzerland.osm.pbf -e ELEVATION_DIR=/data/elevation \
    -v "$DATA_DIR/elevation:/data/elevation" \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages/engine/data/density:/pipeline/packages/engine/data/density:ro" \
    -v "$NEW/raw:/pipeline/data/raw:ro" \
    -v "$NEW/valhalla:/data/valhalla" \
    "$VALHALLA_IMAGE" bash /pipeline/data/scripts/build-valhalla.sh
  [ -s "$NEW/valhalla/valhalla.json" ] && [ -s "$NEW/valhalla/tiles.tar" ] || die "Valhalla data incomplete"
  # The services read the packed file only.
  rm -rf "$NEW/valhalla/tiles"

  log "starting a throw-away Valhalla on the new tiles"
  # Both services in one container: the far one (:8002, as served) and the near one (:8003).
  docker run -d --name "$VALHALLA_CHECK" --memory 3g \
    -v "$NEW/valhalla:/data/valhalla:ro" -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    "$VALHALLA_IMAGE" sh -c 'valhalla_service /data/valhalla/valhalla-near.json 2 & exec valhalla_service /data/valhalla/valhalla.json 2' >/dev/null
  ok=
  for _ in $(seq 1 30); do
    if docker exec "$VALHALLA_CHECK" sh -c 'curl -fsS http://127.0.0.1:8002/status >/dev/null && curl -fsS http://127.0.0.1:8003/status >/dev/null' 2>/dev/null; then ok=1; break; fi
    [ "$(docker inspect -f '{{.State.Running}}' "$VALHALLA_CHECK")" = true ] || break
    sleep 2
  done
  [ -n "$ok" ] || { docker logs --tail 30 "$VALHALLA_CHECK" || true; die "new Valhalla did not answer"; }
  # Six reference drives at rush hour, against typical times: printed, for the log.
  docker exec "$VALHALLA_CHECK" python3 /pipeline/data/scripts/valhalla-check.py || die "new Valhalla failed the reference drives"

  log "computing the drives to the car parks (about 10 minutes)"
  # In the network of that container, so that 127.0.0.1:8002 and :8003 are the two services.
  docker run --rm --network "container:$VALHALLA_CHECK" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e PARKING_PATH=/pipeline/data/build/parking.json -e PRISME_DRIVES_PATH=/pipeline/data/build/prisme-drives.json \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages:/pipeline/packages:ro" \
    -v "$NEW/build:/pipeline/data/build" \
    --entrypoint tsx pareto-data:local /pipeline/data/scripts/build-prisme-drives.ts --fresh --parallel 2

  log "computing the walks to the stops (about 10 minutes)"
  docker run --rm --network "container:$VALHALLA_CHECK" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e PARKING_PATH=/pipeline/data/build/parking.json -e PRISME_WALKS_PATH=/pipeline/data/build/prisme-walks.bin \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages:/pipeline/packages:ro" \
    -v "$NEW/raw:/pipeline/data/raw:ro" \
    -v "$NEW/build:/pipeline/data/build" \
    --entrypoint tsx pareto-data:local /pipeline/data/scripts/build-prisme-walks.ts --parallel 2 || die "the walks to the stops failed"
  [ "$(stat -c %s "$NEW/build/prisme-walks.bin" 2>/dev/null || echo 0)" -gt 10000000 ] || die "prisme-walks.bin missing or too small"
  docker rm -f "$VALHALLA_CHECK" >/dev/null
  docker run --rm -v "$NEW/build:/b:ro" --entrypoint node pareto-data:local -e '
    const n = Object.keys(JSON.parse(require("fs").readFileSync("/b/prisme-drives.json", "utf8"))).length;
    if (n < 300) { console.error("prisme-drives.json: too few car parks:", n); process.exit(1); }
    console.log("prisme-drives.json ok:", n, "car parks");' || die "prisme-drives.json missing or too small"
  mv "$NEW/build/prisme-drives.json" "$NEW/prisme-drives.json"
  mv "$NEW/build/prisme-walks.bin" "$NEW/prisme-walks.bin"
  rm -f "$NEW/valhalla/valhalla-near.json"
fi

# Shared bikes: the import writes a fresh config.yml, so the shared-mobility feed is added to
# each new release (its contact address comes from .env, never from the repository).
if [ -n "${SHAREDMOBILITY_CONTACT:-}" ]; then
  MOTIS_CONFIG="$NEW/motis/config.yml" bash "$REPO_DIR/data/scripts/enable-gbfs.sh"
fi

# Real time: the repository's config.yml names the gateway as on a workstation (127.0.0.1:8090);
# in the stack it is the otd service.
sed -i 's#http://127.0.0.1:8090/#http://otd:8090/#g' "$NEW/motis/config.yml"

# Release layout: parking.json, trip-ids.tsv and release.json at the top, MOTIS data in motis/. The raw downloads are not kept.
mv "$NEW/build/parking.json" "$NEW/parking.json"
mv "$NEW/build/trip-ids.tsv" "$NEW/trip-ids.tsv"
[ ! -f "$NEW/build/release.json" ] || mv "$NEW/build/release.json" "$NEW/release.json"
rmdir "$NEW/build"
rm -rf "$NEW/raw"
chmod -R a+rX "$NEW"

if [ -z "${SKIP_SMOKE:-}" ]; then
  log "smoke test: starting a throw-away MOTIS on the new data"
  # The image compose would run (the release build, or the fork image with the overlay).
  MOTIS_IMAGE="$(docker compose config --images motis)"
  docker run -d --name "$CHECK_NAME" --memory 2g -v "$NEW/motis:/data:ro" "$MOTIS_IMAGE" >/dev/null
  ok=
  for _ in $(seq 1 60); do
    if docker exec "$CHECK_NAME" curl -fsS http://127.0.0.1:8080/api/v1/health >/dev/null 2>&1; then ok=1; break; fi
    [ "$(docker inspect -f '{{.State.Running}}' "$CHECK_NAME")" = true ] || break
    sleep 5
  done
  [ -n "$ok" ] || { docker logs --tail 30 "$CHECK_NAME" || true; die "new MOTIS did not become healthy"; }
  hits=$(docker exec "$CHECK_NAME" curl -fsS 'http://127.0.0.1:8080/api/v1/geocode?text=Lausanne' | grep -o '"type"' | wc -l)
  [ "$hits" -gt 0 ] || die "new MOTIS geocoder returned nothing for 'Lausanne'"
  docker rm -f "$CHECK_NAME" >/dev/null
  log "smoke test ok ($hits geocoder hits)"
fi

# ---- swap (nothing above this line has changed what is served) ----
PREVIOUS=$(readlink "$DATA_DIR/current" 2>/dev/null || true)
mv "$NEW" "$FINAL"
ln -sfn "releases/$STAMP" "$DATA_DIR/current.tmp"
mv -T "$DATA_DIR/current.tmp" "$DATA_DIR/current"
log "current -> releases/$STAMP (previous: ${PREVIOUS:-none})"

# otd too: its bind mount of "current" is resolved when the container starts.
recreate() { docker compose up -d --force-recreate --no-deps otd motis ${PRISME:+valhalla} app; }

if [ -n "$(docker compose ps -q motis 2>/dev/null)" ]; then
  log "recreating otd, motis${PRISME:+, valhalla} and app"
  recreate
  healthy=
  for _ in $(seq 1 60); do
    st=$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q app)" 2>/dev/null || true)
    if [ "$st" = healthy ]; then healthy=1; break; fi
    sleep 5
  done
  if [ -z "$healthy" ]; then
    log "services not healthy with the new data"
    if [ -n "$PREVIOUS" ] && [ -d "$DATA_DIR/$PREVIOUS" ]; then
      log "rolling back to $PREVIOUS"
      ln -sfn "$PREVIOUS" "$DATA_DIR/current.tmp"; mv -T "$DATA_DIR/current.tmp" "$DATA_DIR/current"
      recreate
    fi
    die "update rolled back"
  fi
else
  log "stack not running yet: start it with  docker compose up -d"
fi

# Keep the newest releases (rollback), delete the rest.
mapfile -t old < <(find "$DATA_DIR/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' -printf '%f\n' | sort -r | tail -n +"$((KEEP_RELEASES + 1))")
for r in "${old[@]}"; do
  [ "releases/$r" = "$(readlink "$DATA_DIR/current")" ] && continue
  log "removing old release $r"
  rm -rf "$DATA_DIR/releases/$r"
done
tell_status true
log "done"
