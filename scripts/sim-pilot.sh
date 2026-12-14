#!/usr/bin/env bash
# Organic usage simulation pilot in one line: `pnpm sim:pilot` (add --dry for wakes only, --resume after a crash).
# Starts its own parking stack on separate ports (API 8790, desk 5187, employee 5188), so a stack already
# running on 8789/5177/5178 is left alone, then the actors' browser server and the director.
# Output: docs/usability/sim/pilot-out/ (world.log, turns.jsonl, diaries/, shots/).
set -euo pipefail
cd "$(dirname "$0")/.."

API_PORT=${SIM_API_PORT:-8790}
DESK_PORT=${SIM_DESK_PORT:-5187}
ME_PORT=${SIM_ME_PORT:-5188}
BROWSER_PORT=${SIM_PORT:-8799}
CONFIG=${SIM_CONFIG:-docs/usability/sim/pilot.json}
OUT=docs/usability/sim/pilot-out
# "state": "world" in the config starts the API from the year run (data/demo/world), otherwise the classic seed.
CFG_STATE=$(node -e "const s=require('./'+process.argv[1]).state; console.log(s === 'world' ? process.cwd() + '/data/demo/world/state.json.gz' : (s || 'classic'))" "$CONFIG")
mkdir -p "$OUT"

# Playwright is not a repo dependency: a global install, the repo's, or NODE_PATH pointing at one.
# It must be recent enough for page.ariaSnapshot({ mode: 'ai' }) (1.49 is not).
node -e "require('playwright').chromium.launch().then(async (b) => { const p = await b.newPage(); await p.ariaSnapshot({ mode: 'ai' }); await b.close(); })" >/dev/null 2>&1 \
  || { echo "No usable Playwright: install a recent one (npm i -g playwright && npx playwright install chromium) or run with NODE_PATH=<dir holding node_modules/playwright>"; exit 1; }

[ -f data/demo/company.json ] || pnpm demo:synth
if [ -z "${PARKING_LIVE_API_URL+x}" ] && curl -fsS -m 2 http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
  export PARKING_LIVE_API_URL=http://127.0.0.1:8787
fi

pids=()
# pnpm and tsx watch start children of their own: kill the whole tree, or the API stays on its port.
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null || true; }
trap 'for p in "${pids[@]}"; do killtree "$p"; done' EXIT INT TERM
PARKING_DEMO_STATE=${PARKING_DEMO_STATE:-$CFG_STATE} PARKING_API_PORT=$API_PORT pnpm --filter @pareto/parking-api dev >"$OUT/api.log" 2>&1 & pids+=($!)
PARKING_API_URL=http://127.0.0.1:$API_PORT pnpm --filter @pareto/parking-desk exec vite --port "$DESK_PORT" --strictPort >"$OUT/desk.log" 2>&1 & pids+=($!)
PARKING_API_URL=http://127.0.0.1:$API_PORT pnpm --filter @pareto/parking-me exec vite --port "$ME_PORT" --strictPort >"$OUT/me.log" 2>&1 & pids+=($!)

echo "Waiting for the parking API on :$API_PORT…"
for _ in $(seq 1 90); do curl -fsS -m 2 "http://127.0.0.1:$API_PORT/api/health" >/dev/null 2>&1 && break; sleep 2; done
curl -fsS "http://127.0.0.1:$API_PORT/api/health" >/dev/null || { echo "API did not start, see $OUT/api.log"; exit 1; }
for p in "$DESK_PORT" "$ME_PORT"; do for _ in $(seq 1 30); do curl -fsS -m 2 "http://localhost:$p/" >/dev/null 2>&1 && break; sleep 1; done; done

# A browser server left from an earlier run would answer health checks for this one: stop it.
pkill -f "docs/usability/sim/browser-server.mjs" 2>/dev/null && sleep 1 || true
SIM_FORBID=$(node -e "console.log(require('./$CONFIG').cast.map(a=>a.user).filter(u=>/^E-/.test(u)).join(','))") SIM_PORT=$BROWSER_PORT SIM_OUT=$OUT SIM_API=http://127.0.0.1:$API_PORT SIM_DESK=http://localhost:$DESK_PORT/ SIM_ME=http://localhost:$ME_PORT/ \
  node docs/usability/sim/browser-server.mjs >"$OUT/browser.log" 2>&1 & pids+=($!)
for _ in $(seq 1 30); do curl -fsS -m 2 "http://127.0.0.1:$BROWSER_PORT/health" >/dev/null 2>&1 && break; sleep 1; done

SIM_OUT=$OUT SIM_API=http://127.0.0.1:$API_PORT SIM_PORT=$BROWSER_PORT node docs/usability/sim/director.mjs "$CONFIG" "$@" 2>&1 | tee -a "$OUT/director.log"
