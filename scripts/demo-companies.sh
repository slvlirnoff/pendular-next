#!/usr/bin/env bash
# The other demo companies on real data (data/demo/companies/README.md), on the machine that runs the
# routing stack (MOTIS, Valhalla, the Pareto API on 8787). About three hours; the hospital's year is most of it.
#
#   scripts/demo-companies.sh                       # all four, then day one and the empty company
#   COMPANIES="atelier-nord" scripts/demo-companies.sh
#   SKIP_RECORD=1 scripts/demo-companies.sh         # synthetic homes and figures (no stack needed)
#
# Writes data/demo/companies/<id>/fixtures/ (recorded employees and commutes, hectares, prism) and
# data/demo/companies/<id>/state.json.gz + audit.json.gz. Logs in data/demo/companies/<id>/build.log.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPANIES=${COMPANIES:-"atelier-nord broye-services conseil-lavaux hopitaux-alpes-leman"}
API_URL=${API_URL:-http://127.0.0.1:8787}
export API_URL

if [ -z "${SKIP_RECORD:-}" ]; then
  curl -fsS -m 5 "$API_URL/api/health" >/dev/null || { echo "No Pareto API on $API_URL: start the stack (scripts/dev.sh) or set SKIP_RECORD=1"; exit 1; }
fi

pnpm tsx data/demo/companies/make.ts $COMPANIES
for id in $COMPANIES; do
  dir=data/demo/companies/$id
  log=$dir/build.log
  echo "== $id ($(date +%H:%M))" | tee "$log"
  if [ -z "${SKIP_RECORD:-}" ]; then
    EMPLOYEES_PATH=$dir/fixtures/employees.json pnpm tsx data/demo/staff.ts 2>&1 | tee -a "$log"
    DEMO_DIR=$dir/fixtures pnpm tsx data/demo/record.ts commutes --parallel 3 2>&1 | tail -n 20 | tee -a "$log"
    DEMO_DIR=$dir/fixtures pnpm tsx data/demo/record.ts hectares 2>&1 | tail -n 5 | tee -a "$log"
    # Carpool crews, cast and fleet again, on the recorded homes and figures (recorded files are kept).
    pnpm tsx data/demo/companies/make.ts "$id" 2>&1 | tee -a "$log"
  fi
  (cd apps/parking-world && pnpm tsx src/cli.ts --demo-dir "../../$dir/fixtures" --year --from 2026-01-05 --to 2026-12-08 --wake 07:30 --out "../../$dir") > "$dir/world.log" 2>&1
  tail -n 3 "$dir/world.log" | cut -c1-400 | tee -a "$log"
  rm -f "$dir/days.jsonl" "$dir/log.json"
done
# Day one needs Atelier Nord's fixtures; the empty company needs nothing.
(cd apps/parking-world && pnpm tsx src/companies.ts) 2>&1 | tee -a data/demo/companies/companies.log
echo "done $(date +%H:%M)"
