#!/usr/bin/env bash
# Fetches the raw inputs: timetables (GTFS), street network (OSM), parking, MOTIS binary.
# The OSM clean-up needs the osmium command-line tool (apt install osmium-tool, brew install
# osmium-tool) and python3 with the "osmium" package (pip install osmium).
# A failed download never replaces a good file: each file is written to .part and moved on success.
set -euo pipefail
cd "$(dirname "$0")/.."
RAW=raw; mkdir -p "$RAW" motis/bin
UA="pareto-data-pipeline"

fetch() { # url dest
  local url="$1" dest="$2"
  echo "fetch $dest"
  curl -fsSL --retry 4 --retry-delay 2 -A "$UA" "$url" -o "$dest.part"
  mv "$dest.part" "$dest"
}

GTFS_URL="${GTFS_URL:-https://data.opentransportdata.swiss/dataset/timetable-2027-gtfs2020/permalink}"
# The timetable year that is ending, for its last days: MOTIS loads it next to the new one
# (dataset "ch26" in motis/config.yml). Only the days from the config's first_day on are kept
# (scripts/trim-gtfs.py): the whole year is 4.5 GB of text, nearly all of it over. The cut also
# removes trips held twice on the day of the change, on which the MOTIS import never ends.
# It is fetched as long as motis/config.yml names it: once that year is over, remove the
# dataset there.
GTFS_PREVIOUS_URL="${GTFS_PREVIOUS_URL:-https://data.opentransportdata.swiss/dataset/timetable-2026-gtfs2020/permalink}"
OSM_URL="${OSM_URL:-https://planet.osm.ch/switzerland-padded.osm.pbf}"
# Départements next to Geneva (Haute-Savoie, Ain). Add others the same way, separated by spaces.
OSM_EXTRA="${OSM_EXTRA-https://download.openstreetmap.fr/extracts/europe/france/rhone_alpes/haute_savoie-latest.osm.pbf https://download.openstreetmap.fr/extracts/europe/france/rhone_alpes/ain-latest.osm.pbf}"
# On-demand zones (GTFS-Flex, SKI): shuttles such as myBuxi. scripts/build-flex.py repairs the
# headers MOTIS cannot read (", location_id") and writes the zones, hours and booking rules that
# Paths shows (build/flex.json, read by apps/api as FLEX_PATH). Fetched while motis/config.yml
# names input/gtfs-flex.zip.
FLEX_URL="${FLEX_URL:-https://data.opentransportdata.swiss/dataset/gtfsflex/permalink}"
PARKING_URL="${PARKING_URL:-https://data.opentransportdata.swiss/dataset/bike-and-car-parking/permalink}"
# MOTIS is pinned to the version everything was tested with. The asset is chosen by platform;
# set MOTIS_URL to override (asset names as on the MOTIS release page).
MOTIS_VERSION="${MOTIS_VERSION:-v2.11.4}"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) MOTIS_ASSET=motis-linux-amd64.tar.bz2 ;;
  Linux-aarch64|Linux-arm64) MOTIS_ASSET=motis-linux-arm64.tar.bz2 ;;
  Darwin-arm64) MOTIS_ASSET=motis-macos-arm64.tar.bz2 ;;
  Darwin-x86_64) MOTIS_ASSET=motis-macos-x86_64.tar.bz2 ;;
  *) MOTIS_ASSET=motis-linux-amd64.tar.bz2 ;;
esac
MOTIS_URL="${MOTIS_URL:-https://github.com/motis-project/motis/releases/download/$MOTIS_VERSION/$MOTIS_ASSET}"

case "${1:-all}" in
  gtfs|all)
    fetch "$GTFS_URL" "$RAW/gtfs.zip"
    if grep -q 'input/gtfs-2026.zip' motis/config.yml; then
      fetch "$GTFS_PREVIOUS_URL" "$RAW/gtfs-2026-full.zip"
      first_day="$(sed -n 's/^ *first_day: *\([0-9-]*\).*/\1/p' motis/config.yml | head -n 1)"
      python3 scripts/trim-gtfs.py "$RAW/gtfs-2026-full.zip" "$RAW/gtfs-2026.zip.part" "$first_day"
      mv "$RAW/gtfs-2026.zip.part" "$RAW/gtfs-2026.zip"
      rm -f "$RAW/gtfs-2026-full.zip"
    fi ;;&
  osm|all)
    # Clipped extracts hold ways whose nodes lie outside the clip; MOTIS refuses those.
    fetch "$OSM_URL" "$RAW/switzerland-raw.osm.pbf"
    # The Swiss extract is padded by some 20 km only: commuters from further across the border
    # (Annecy, Bonneville, Bellegarde for Geneva) would have no streets, hence no car route
    # and no walk to their stop. OSM_EXTRA lists further extracts to merge in.
    merge=("$RAW/switzerland-raw.osm.pbf")
    for url in $OSM_EXTRA; do
      name="$(basename "$url")"
      fetch "$url" "$RAW/extra-$name"
      merge+=("$RAW/extra-$name")
    done
    if [ "${#merge[@]}" -gt 1 ]; then
      osmium merge "${merge[@]}" -o "$RAW/merged-raw.osm.pbf" --overwrite --no-progress
      # Extracts of different dates overlap: keep the latest version of each object.
      osmium time-filter "$RAW/merged-raw.osm.pbf" -o "$RAW/merged.osm.pbf" --overwrite --no-progress
      rm -f "$RAW/merged-raw.osm.pbf"
    else
      cp "$RAW/switzerland-raw.osm.pbf" "$RAW/merged.osm.pbf"
    fi
    # The temporary name keeps the .osm.pbf ending: the writer picks the format from it.
    scripts/complete-ways.sh "$RAW/merged.osm.pbf" "$RAW/switzerland-part.osm.pbf"
    rm -f "$RAW/merged.osm.pbf"
    mv "$RAW/switzerland-part.osm.pbf" "$RAW/switzerland.osm.pbf" ;;&
  flex|all)
    if grep -q 'input/gtfs-flex.zip' motis/config.yml; then
      fetch "$FLEX_URL" "$RAW/gtfs-flex-raw.zip"
      mkdir -p build
      # mybuxi Gotthard: its virtual stops and fare zones (data/mybuxi, scripts/build-mybuxi.py) replace the odv_31 polygon.
      python3 scripts/build-flex.py "$RAW/gtfs-flex-raw.zip" "$RAW/gtfs-flex.zip.part" build/flex.json ../mybuxi/gotthard.json
      mv "$RAW/gtfs-flex.zip.part" "$RAW/gtfs-flex.zip"
    fi ;;&
  parking|all) fetch "$PARKING_URL" "$RAW/bike-and-car-parking.json" ;;&
  motis|all) fetch "$MOTIS_URL" "$RAW/motis.tar.bz2"; tar -xjf "$RAW/motis.tar.bz2" -C motis/bin ;;&
esac
# MOTIS reads its inputs from motis/input (see motis/config.yml).
mkdir -p motis/input
[ -f "$RAW/gtfs.zip" ] && ln -sf ../../raw/gtfs.zip motis/input/gtfs.zip
[ -f "$RAW/gtfs-2026.zip" ] && ln -sf ../../raw/gtfs-2026.zip motis/input/gtfs-2026.zip
[ -f "$RAW/gtfs-flex.zip" ] && ln -sf ../../raw/gtfs-flex.zip motis/input/gtfs-flex.zip
[ -f "$RAW/switzerland.osm.pbf" ] && ln -sf ../../raw/switzerland.osm.pbf motis/input/switzerland.osm.pbf
date -u +%FT%TZ > "$RAW/fetched-at.txt"
ls -la "$RAW"
