# Usability run kit

- `scenario.md`: the run 2 script (86 steps). Same content as `index.html` (open it in a browser for tables).
- `steps.mjs` + `build.mjs`: source; `node build.mjs <outdir>` regenerates both.
- Run 1 script and results: branch `claude/usability-run-1`, `docs/usability/run-1/`.

## Before run 2

1. Wait until PRs 22, 18, 21 and 26 are merged into `parking/main` (the script expects proof files, data refresh, desk polish and XLSX/PDF exports).
2. `git fetch origin parking/main && git checkout parking/main && git pull`, then `pnpm install`.
3. Start with live data refresh: `PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking` (step S-01).
4. Reset the demo from the desk nav footer before part A, before B and before C.

No carpool curl workaround any more: T3 gives the partner an invitation screen (A7).

## Where to put results

Commit on your own branch (e.g. `claude/usability-run-2`, from `parking/main`):

- `docs/usability/run-2/shots/<step>_1_arrive.png`, `<step>_2_before.png`, `<step>_3_after.png`, extras `<step>_4_slug.png`
- `docs/usability/run-2/results.json` (format at the end of `scenario.md`; add `vsRun1` per step)

Desk shots 1440x900, employee app 390x844, full page PNG. Then push and give the branch name: the comment page is built from those files, side by side with run 1.
