# Usability run kit

- `scenario.md`: the run 3 script (daily tasks, trigger first). Same content as `index.html`.
- `steps.mjs` + `build.mjs`: source; `node build.mjs <outdir>` regenerates both and fails if a task of the daily tasks review has no step.
- Run 1 and 2 scripts: git history of this folder (run 2 = d615e5c). Results: branches `claude/usability-run-1`, `claude/usability-run-2`.
- `report-build.mjs` is the run 1 comment page builder; the run 3 page needs its scores (F, A, M, E, seconds, clicks, taskVerdicts).

## Before run 3

1. Wait until P9 (life events and desk thread) is merged into `parking/main`.
2. Stop every dev server. `git fetch origin && git checkout parking/main && git pull && pnpm install`.
3. `PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking` (step S-01). Never `pnpm demo:synth`.
4. Reset the demo at S-02, H-00 and O-03 only: parts D, X, E, M, L build on each other.

## Where to put results

New branch `claude/usability-run-3` from `parking/main`:

- `docs/usability/run-3/shots/<step>_1_arrive.png`, `_2_before.png`, `_3_after.png`, extras `_4_slug.png`
- `docs/usability/run-3/results.json` (format at the end of `scenario.md`)

Desk 1440x900, employee 390x844, full page PNG. Push and give the branch name.
