#!/usr/bin/env bash
# Refreshes the data (timetable, OSM, parking, MOTIS index; with the Prism overlay also Valhalla's
# road tiles, the drives to the car parks and the walks to the stops) without touching what is serving.
#
#   1. builds into a NEW directory  $DATA_DIR/releases/<timestamp>.partial
#   2. checks the result (files present, parking.json parses, a throw-away MOTIS loads it and answers)
#   3. only then renames it to releases/<timestamp>, flips the "current" symlink and recreates the
#      motis and app containers; if the new MOTIS is not healthy afterwards, the symlink is flipped back.
# Any failure before step 3 deletes the partial directory and leaves the running data untouched.
#
# Every run, good or not, is written down stage by stage in $DATA_DIR/pipeline/runs/<timestamp>:
# when each stage started and ended, what it made (files with their checksums, counts: see
# data/scripts/pipeline-facts.py) and what it printed. The page of deploy/pipeline shows them at
# /pipeline/ of the site; the runs outlive the releases they made (KEEP_RUNS).
#
# Needs only Docker (with the compose plugin). Run from anywhere:  deploy/update-data.sh
# Options (environment): SKIP_SMOKE=1 skips the throw-away MOTIS check; KEEP_RELEASES=2 and
# KEEP_RUNS=60 (defaults).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
DEPLOY_DIR=$PWD
REPO_DIR=$(dirname "$DEPLOY_DIR")

if [ -f .env ]; then set -a; . ./.env; set +a; fi
DATA_DIR=$(realpath -m "${DATA_DIR:-./data}")
export DATA_DIR
KEEP_RELEASES=${KEEP_RELEASES:-2}
KEEP_RUNS=${KEEP_RUNS:-60}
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

# ---- the run, written down for the pipeline's page ------------------------------------------
# One directory per run: events.jsonl (one line per thing that happened: a stage started, what
# it made, how it ended), logs/<stage>.txt (what the stage printed) and summary.json (one line,
# for the list of runs). Lines are appended as they happen, so a run can be followed while it
# goes. Writing these never fails the update.
PIPE="$DATA_DIR/pipeline"
RUN="$PIPE/runs/$STAMP"
STARTED=$(date -u +%FT%TZ)
STAGE=
STAGE_PID=
STAGE_T0=0
FAILED_STAGE=
# Caddy serves $PIPE: started before the first run, Docker made the directory, as root.
if ! mkdir -p "$RUN/logs" 2>/dev/null; then
  docker run --rm -v "$DATA_DIR:/d" --entrypoint sh pareto-data:local -c "mkdir -p /d/pipeline && chown $(id -u):$(id -g) /d/pipeline" 2>/dev/null || true
  mkdir -p "$RUN/logs" || die "cannot write to $PIPE: sudo chown $(id -un) $PIPE"
fi

# A text inside a JSON string.
js() { local s=$1; s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/ }; s=${s//$'\t'/ }; s=${s//$'\r'/}; printf '%s' "$s"; }
event() { printf '%s\n' "$1" >> "$RUN/events.jsonl" || true; }

# What is printed goes to the page: the secrets of .env (keys, tokens, passwords, the contact
# address of the shared-mobility feed) and any e-mail address are taken out on the way.
SCRUB=$(mktemp)
chmod 600 "$SCRUB"
if [ -f .env ]; then
  for name in $(grep -oE '^[A-Za-z_][A-Za-z0-9_]*' .env | grep -iE 'KEY|TOKEN|SECRET|PASSWORD|PWD|CONTACT' || true); do
    value=${!name:-}
    [ "${#value}" -ge 6 ] || continue
    printf 's/%s/***/g\n' "$(printf '%s' "$value" | sed 's/[][\\.*^$/+?(){}|]/\\&/g')" >> "$SCRUB"
  done
fi
printf '%s\n' 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/***@***/g' >> "$SCRUB"

exec 3>&1 4>&2
# stage <id> <title>: what follows, until the next stage, is that stage: timed, and printed
# into its own log as well as here.
stage() {
  stage_end ok
  STAGE=$1
  STAGE_T0=$SECONDS
  event "{\"t\":\"stage\",\"id\":\"$1\",\"title\":\"$(js "$2")\",\"at\":\"$(date -u +%FT%TZ)\"}"
  exec > >(sed -u -E -f "$SCRUB" | tee -a "$RUN/logs/$1.txt" >&3) 2>&1
  STAGE_PID=$!
  log "== $2"
}
stage_end() {  # ok|failed [why]
  [ -n "$STAGE" ] || return 0
  exec >&3 2>&4
  wait "$STAGE_PID" 2>/dev/null || true
  event "{\"t\":\"end\",\"id\":\"$STAGE\",\"status\":\"$1\",\"at\":\"$(date -u +%FT%TZ)\",\"seconds\":$((SECONDS - STAGE_T0))${2:+,\"why\":\"$(js "$2")\"}}"
  [ "$1" = ok ] || FAILED_STAGE=$STAGE
  STAGE=
}
# facts <stage>: what the stage made (data/scripts/pipeline-facts.py), for the page.
facts() {
  local out
  out=$(docker run --rm --user "$(id -u):$(id -g)" -v "$NEW:/r:ro" -v "$REPO_DIR/data/scripts:/s:ro" \
    --entrypoint python3 pareto-data:local /s/pipeline-facts.py "$1" /r 2>/dev/null | tail -n 1) || true
  case "$out" in
    '{'*'}') event "{\"t\":\"facts\",\"stage\":\"$1\",\"facts\":$out}" ;;
    *) log "nothing read of what stage $1 made (the page shows it without)" ;;
  esac
}
# fact <label> <value> [unit]: one number or word of the stage going on.
fact() {
  local v=$2
  case "$v" in ''|*[!0-9]*) v="\"$(js "$v")\"" ;; esac
  event "{\"t\":\"facts\",\"stage\":\"$STAGE\",\"facts\":{\"numbers\":[{\"label\":\"$(js "$1")\",\"value\":$v${3:+,\"unit\":\"$(js "$3")\"}}]}}"
}
# also_log <name> <file>: a log a tool wrote by itself, shown under the stage going on (its end, if long).
also_log() {
  [ -s "$2" ] || return 0
  local to="$STAGE-$(basename "$1" .txt).txt"
  tail -c 2000000 "$2" | sed -E -f "$SCRUB" > "$RUN/logs/$to" 2>/dev/null || return 0
  event "{\"t\":\"log\",\"stage\":\"$STAGE\",\"name\":\"$(js "$1")\",\"file\":\"$to\"}"
}
# The line of this run in the list, and the list itself (runs.json: the runs kept, the releases
# on the disk and the one served).
summary() {  # running|ok|failed [why]
  printf '{"stamp":"%s","startedAt":"%s","status":"%s"%s%s%s}\n' "$STAMP" "$STARTED" "$1" \
    "$([ "$1" = running ] || printf ',"endedAt":"%s","seconds":%s' "$(date -u +%FT%TZ)" "$SECONDS")" \
    "${FAILED_STAGE:+,\"failedStage\":\"$FAILED_STAGE\"}" "${2:+,\"why\":\"$(js "$2")\"}" > "$RUN/summary.json" || true
  local current kept runs
  current=$(readlink "$DATA_DIR/current" 2>/dev/null || true)
  kept=$(find "$DATA_DIR/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' -printf '"%f"\n' | sort | paste -sd, -)
  runs=$(find "$PIPE/runs" -mindepth 2 -maxdepth 2 -name summary.json | sort -r | xargs -r cat | paste -sd, -)
  printf '{"updatedAt":"%s","current":"%s","kept":[%s],"runs":[%s]}\n' "$(date -u +%FT%TZ)" "${current#releases/}" "$kept" "$runs" > "$PIPE/runs.json.tmp" \
    && mv "$PIPE/runs.json.tmp" "$PIPE/runs.json" || true
  chmod -R a+rX "$PIPE" 2>/dev/null || true
}

cleanup() {
  rc=$?
  set +e
  docker rm -f "$CHECK_NAME" "$VALHALLA_CHECK" >/dev/null 2>&1
  if [ "$rc" -ne 0 ]; then
    log "FAILED (exit $rc): running data was not touched."
    why=${WHY:-stopped with exit $rc}
    at=${STAGE:-}
    stage_end failed "$why"
    event "{\"t\":\"done\",\"status\":\"failed\",\"at\":\"$(date -u +%FT%TZ)\",\"seconds\":$SECONDS,\"why\":\"$(js "$why")\"}"
    summary failed "$why"
    tell_status false "${at:+$at: }$why"
  fi
  exec >&3 2>&4
  if [ -d "$NEW" ]; then
    # Files written by the container may belong to another uid; remove through a container if needed.
    rm -rf "$NEW" 2>/dev/null || docker run --rm -v "$DATA_DIR/releases:/r" --entrypoint rm pareto-data:local -rf "/r/$STAMP.partial" || true
  fi
  rm -f "$SCRUB"
}
trap cleanup EXIT

mkdir -p "$NEW/raw" "$NEW/build" "$NEW/motis"
# The page itself, from this checkout: it reads the files beside it.
cp "$DEPLOY_DIR/pipeline/index.html" "$DEPLOY_DIR/pipeline/pipeline.js" "$PIPE/" 2>/dev/null || true

# Prism (compose.prisme.yml in COMPOSE_FILE): the stack then has a valhalla service.
PRISME=
# The terrain heights (0.5 GB) are downloaded once and kept beside the releases.
if docker compose config --services | grep -qx valhalla; then PRISME=1; mkdir -p "$NEW/valhalla" "$DATA_DIR/elevation"; fi

event "{\"t\":\"run\",\"stamp\":\"$STAMP\",\"at\":\"$STARTED\",\"prisme\":${PRISME:-0},\"motis\":\"$(js "${MOTIS_VERSION:-}")\",\"code\":\"$(js "$(git -C "$REPO_DIR" log -1 --format='%h %s' 2>/dev/null | cut -c1-90 || true)")\"}"
summary running

stage images "Docker images"
[ -z "$PRISME" ] || docker compose build valhalla
# With the fork overlay, motis is a published image (no build): pull it instead, and the data
# image takes its MOTIS binary from that same image.
if docker compose config motis | grep -q '^    build:'; then
  docker compose build motis data otd
else
  docker compose pull motis
  docker compose build data otd
fi

log "building into $NEW"
# in_data <commands>: in the data image. The scripts and config.yml come from this checkout;
# raw/, build/ and motis/data from the new directory. The MOTIS binary is the one inside the
# image (same version as the server), so fetch.sh's "motis" step is skipped.
in_data() {
  docker compose --profile tools run --rm --no-deps --user "$(id -u):$(id -g)" \
    -e RELEASE_STAMP="$STAMP" -e RELEASE_MOTIS="${MOTIS_VERSION:-}" -e RELEASE_PRISME="$PRISME" -e RELEASE_SHARED="${SHAREDMOBILITY_CONTACT:+1}" \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/data/motis/config.yml:/pipeline/data/motis/config.yml:ro" \
    -v "$REPO_DIR/data/mybuxi:/pipeline/data/mybuxi:ro" \
    -v "$NEW/raw:/pipeline/data/raw" \
    -v "$NEW/build:/pipeline/data/build" \
    -v "$NEW/motis:/pipeline/data/motis/data" \
    data bash -euxo pipefail -c "$1"
}

stage gtfs "Timetables (GTFS)"
in_data 'cd /pipeline/data/scripts && ./fetch.sh gtfs' || die "the timetables were not fetched"
[ -s "$NEW/raw/gtfs.zip" ] || die "gtfs.zip missing"
facts gtfs

stage osm "OpenStreetMap"
in_data 'cd /pipeline/data/scripts && ./fetch.sh osm' || die "the streets were not fetched or not put together"
[ -s "$NEW/raw/switzerland.osm.pbf" ] || die "switzerland.osm.pbf missing"
facts osm

stage flex "On-demand zones (GTFS-Flex)"
in_data 'cd /pipeline/data/scripts && ./fetch.sh flex' || die "the on-demand zones were not fetched or not built"
if grep -q 'input/gtfs-flex.zip' "$REPO_DIR/data/motis/config.yml"; then
  [ -s "$NEW/raw/gtfs-flex.zip" ] || die "gtfs-flex.zip missing"
  [ -s "$NEW/build/flex.json" ] || die "flex.json missing"
fi
facts flex

stage parking "Station parking"
in_data 'cd /pipeline/data/scripts && ./fetch.sh parking && cd /pipeline && tsx data/scripts/build-parking.ts' || die "the parking was not fetched or not built"
[ -s "$NEW/build/parking.json" ] || die "parking.json missing"
docker compose --profile tools run --rm --no-deps --user "$(id -u):$(id -g)" \
  -v "$NEW/build:/b:ro" data node -e '
    const j = JSON.parse(require("fs").readFileSync("/b/parking.json", "utf8"));
    if (!Array.isArray(j.sites) || j.sites.length < 100) { console.error("parking.json: too few sites"); process.exit(1); }
    console.log("parking.json ok:", j.sites.length, "sites");' || die "parking.json: too few sites"
facts parking

stage motis "MOTIS import"
imported=0
in_data 'cd /pipeline/data/motis && motis import -c config.yml -d data' || imported=$?
# What MOTIS wrote of each part of its import, whether it ended well or not.
for f in "$NEW"/motis/logs/*.txt; do also_log "$(basename "$f")" "$f"; done
[ "$imported" -eq 0 ] || die "the MOTIS import failed"
for f in config.yml tt.bin; do [ -s "$NEW/motis/$f" ] || die "MOTIS data incomplete: $f missing"; done
[ -d "$NEW/motis/osr" ] || die "MOTIS data incomplete: osr/ missing"
facts motis

stage ids "Trip IDs and release info"
# Journey ids of the service alerts, for the otd service (from the timetables just imported).
# release.json: what this release was built from, for /api/health/data; the release is good without it.
in_data 'python3 /pipeline/data/scripts/build-trip-ids.py /pipeline/data/build/trip-ids.tsv
  python3 /pipeline/data/scripts/write-release.py /pipeline/data/raw /pipeline/data/build/release.json || true' || die "the journey ids were not built"
[ -s "$NEW/build/trip-ids.tsv" ] || die "trip-ids.tsv missing"
facts ids

# Prism: road tiles with the rush-hour speeds, then the drives to every car park, asked from a
# throw-away Valhalla on those tiles (which also proves that they load and answer).
if [ -n "$PRISME" ]; then
  VALHALLA_IMAGE="$(docker compose config --images valhalla)"
  stage valhalla "Valhalla road tiles"
  log "building Valhalla's road tiles (about 6 minutes)"
  # Built at the path where the service will read them (/data/valhalla): the service file names it.
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e VALHALLA_DIR=/data/valhalla -e OSM_FILE=/pipeline/data/raw/switzerland.osm.pbf -e ELEVATION_DIR=/data/elevation \
    -v "$DATA_DIR/elevation:/data/elevation" \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages/engine/data/density:/pipeline/packages/engine/data/density:ro" \
    -v "$NEW/raw:/pipeline/data/raw:ro" \
    -v "$NEW/valhalla:/data/valhalla" \
    "$VALHALLA_IMAGE" bash /pipeline/data/scripts/build-valhalla.sh || die "Valhalla's road tiles were not built"
  [ -s "$NEW/valhalla/valhalla.json" ] && [ -s "$NEW/valhalla/tiles.tar" ] || die "Valhalla data incomplete"
  # The service reads the packed file only.
  rm -rf "$NEW/valhalla/tiles"

  log "starting a throw-away Valhalla on the new tiles"
  # A search as far as a site's (the city car parks) holds 200 to 300 MB of road sections: 4 GB to be at ease.
  docker run -d --name "$VALHALLA_CHECK" --memory 4g \
    -v "$NEW/valhalla:/data/valhalla:ro" -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    "$VALHALLA_IMAGE" valhalla_service /data/valhalla/valhalla.json 2 >/dev/null
  ok=
  for _ in $(seq 1 30); do
    if docker exec "$VALHALLA_CHECK" sh -c 'curl -fsS http://127.0.0.1:8002/status >/dev/null' 2>/dev/null; then ok=1; break; fi
    [ "$(docker inspect -f '{{.State.Running}}' "$VALHALLA_CHECK")" = true ] || break
    sleep 2
  done
  [ -n "$ok" ] || { docker logs --tail 30 "$VALHALLA_CHECK" || true; die "new Valhalla did not answer"; }
  # Six reference drives at rush hour, against typical times: printed, for the log.
  docker exec "$VALHALLA_CHECK" python3 /pipeline/data/scripts/valhalla-check.py || die "new Valhalla failed the reference drives"
  facts valhalla

  stage drives "Prism: car park drive times"
  log "computing the drives to the car parks (5 to 10 minutes)"
  # In the network of that container, so that 127.0.0.1:8002 is the service.
  docker run --rm --network "container:$VALHALLA_CHECK" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e PARKING_PATH=/pipeline/data/build/parking.json -e PRISME_DRIVES_PATH=/pipeline/data/build/prisme-drives.json \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages:/pipeline/packages:ro" \
    -v "$NEW/build:/pipeline/data/build" \
    --entrypoint tsx pareto-data:local /pipeline/data/scripts/build-prisme-drives.ts --fresh --parallel 2 || die "the drives to the car parks failed"
  docker run --rm -v "$NEW/build:/b:ro" --entrypoint node pareto-data:local -e '
    const n = Object.keys(JSON.parse(require("fs").readFileSync("/b/prisme-drives.json", "utf8"))).length;
    if (n < 300) { console.error("prisme-drives.json: too few car parks:", n); process.exit(1); }
    console.log("prisme-drives.json ok:", n, "car parks");' || die "prisme-drives.json missing or too small"
  facts drives

  stage walks "Prism: walk times to stops"
  log "computing the walks to the stops (about 10 minutes)"
  docker run --rm --network "container:$VALHALLA_CHECK" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -e PARKING_PATH=/pipeline/data/build/parking.json -e PRISME_WALKS_PATH=/pipeline/data/build/prisme-walks.bin \
    -v "$REPO_DIR/data/scripts:/pipeline/data/scripts:ro" \
    -v "$REPO_DIR/packages:/pipeline/packages:ro" \
    -v "$NEW/raw:/pipeline/data/raw:ro" \
    -v "$NEW/build:/pipeline/data/build" \
    --entrypoint tsx pareto-data:local /pipeline/data/scripts/build-prisme-walks.ts --parallel 2 || die "the walks to the stops failed"
  [ "$(stat -c %s "$NEW/build/prisme-walks.bin" 2>/dev/null || echo 0)" -gt 10000000 ] || die "prisme-walks.bin missing or too small"
  facts walks
  docker rm -f "$VALHALLA_CHECK" >/dev/null
  mv "$NEW/build/prisme-drives.json" "$NEW/prisme-drives.json"
  mv "$NEW/build/prisme-walks.bin" "$NEW/prisme-walks.bin"
fi

stage assemble "Assemble release"
# Shared bikes: the import writes a fresh config.yml, so the shared-mobility feed is added to
# each new release (its contact address comes from .env, never from the repository).
if [ -n "${SHAREDMOBILITY_CONTACT:-}" ]; then
  MOTIS_CONFIG="$NEW/motis/config.yml" bash "$REPO_DIR/data/scripts/enable-gbfs.sh"
fi

# Real time: the repository's config.yml names the gateway as on a workstation (127.0.0.1:8090);
# in the stack it is the otd service.
sed -i 's#http://127.0.0.1:8090/#http://otd:8090/#g' "$NEW/motis/config.yml"

# Release layout: parking.json, trip-ids.tsv, flex.json and release.json at the top, MOTIS data in motis/. The raw downloads are not kept.
mv "$NEW/build/parking.json" "$NEW/parking.json"
mv "$NEW/build/trip-ids.tsv" "$NEW/trip-ids.tsv"
[ ! -f "$NEW/build/flex.json" ] || mv "$NEW/build/flex.json" "$NEW/flex.json"
[ ! -f "$NEW/build/release.json" ] || mv "$NEW/build/release.json" "$NEW/release.json"
rmdir "$NEW/build"
rm -rf "$NEW/raw"
chmod -R a+rX "$NEW"
facts assemble

if [ -z "${SKIP_SMOKE:-}" ]; then
  stage smoke "Smoke test"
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
  fact "geocoder results for Lausanne" "$hits"
fi

# ---- swap (nothing above this line has changed what is served) ----
stage swap "Go live"
PREVIOUS=$(readlink "$DATA_DIR/current" 2>/dev/null || true)
fact "previous release" "${PREVIOUS#releases/}"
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
    # What the services said, before they are replaced again.
    for svc in app motis otd ${PRISME:+valhalla}; do
      docker compose logs --no-color --tail 200 "$svc" > "$RUN/logs/.$svc.tmp" 2>&1 || true
      also_log "$svc" "$RUN/logs/.$svc.tmp"
      rm -f "$RUN/logs/.$svc.tmp"
    done
    if [ -n "$PREVIOUS" ] && [ -d "$DATA_DIR/$PREVIOUS" ]; then
      log "rolling back to $PREVIOUS"
      ln -sfn "$PREVIOUS" "$DATA_DIR/current.tmp"; mv -T "$DATA_DIR/current.tmp" "$DATA_DIR/current"
      recreate
    fi
    die "the services were not healthy with the new data: rolled back"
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
# And the oldest runs.
find "$PIPE/runs" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n +"$((KEEP_RUNS + 1))" | while read -r r; do rm -rf "$PIPE/runs/$r"; done
stage_end ok
event "{\"t\":\"done\",\"status\":\"ok\",\"at\":\"$(date -u +%FT%TZ)\",\"seconds\":$SECONDS,\"release\":\"$STAMP\"}"
summary ok
tell_status true
log "done"
