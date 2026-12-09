#!/usr/bin/env bash
# Pendular, the parking tool, without routing: the parking API (:8789) on the demo fixtures and
# both sites, the mobility desk (:5177) and the employee front (:5178). No MOTIS, Valhalla,
# PostgreSQL or keys. Add ?mock=1 to a site's address to run it with no API at all.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f data/demo/company.json ] || pnpm demo:synth

pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT INT TERM
pnpm --filter @pareto/parking-api dev & pids+=($!)
pnpm --filter @pareto/parking-desk dev & pids+=($!)
pnpm --filter @pareto/parking-me dev & pids+=($!)
echo "Parking API  http://127.0.0.1:8789/api/health"
echo "Desk         http://localhost:5177/"
echo "Employee     http://localhost:5178/"
wait
