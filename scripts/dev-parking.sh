#!/usr/bin/env bash
# Pendular, the parking tool: the parking API (:8789) on the demo fixtures and
# both sites, the mobility desk (:5177) and the employee front (:5178). Needs no MOTIS, Valhalla,
# PostgreSQL or keys, and uses the PathWorks API on :8787 when it runs. ?mock=1 runs a site with no API.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f data/demo/company.json ] || pnpm demo:synth

# Paths for trips for work and the place search: the PathWorks API of scripts/dev.sh when it runs
# (MOTIS behind it). What it answers is kept in the parking API's own store (memory, or Postgres),
# never written to data/demo. Set PARKING_LIVE_API_URL yourself to use another API, or
# PARKING_LIVE_API_URL= (empty) to stay on recorded data.
if [ -z "${PARKING_LIVE_API_URL+x}" ] && curl -fsS -m 2 http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
  export PARKING_LIVE_API_URL=http://127.0.0.1:8787
fi
if [ -n "${PARKING_LIVE_API_URL:-}" ]; then
  echo "Live Paths, Pareto and Prism from $PARKING_LIVE_API_URL (answers kept in the API store, not in data/demo)"
else
  echo "No PathWorks API on :8787: trips for work are estimated, the place search knows company places only"
fi

pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT INT TERM
pnpm --filter @pareto/parking-api dev & pids+=($!)
pnpm --filter @pareto/parking-desk dev & pids+=($!)
pnpm --filter @pareto/parking-me dev & pids+=($!)
echo "Parking API  http://127.0.0.1:8789/api/health"
echo "Desk         http://localhost:5177/"
echo "Employee     http://localhost:5178/"
wait
