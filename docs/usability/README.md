# Usability run kit

- `scenario.md`: the script (90 steps). Same content as `index.html` (open it in a browser for tables).
- `steps.mjs` + `build.mjs`: source; `node build.mjs <outdir>` regenerates both.
- Carpool workaround (step A7-03; no partner screen exists yet):
  `curl -X POST -H "X-Demo-User: E-0006" http://localhost:8789/api/me/requests/R-01031/confirm-carpool`

## Where to put results

Commit on your own branch (e.g. `claude/usability-run-1`, from this one):

- `docs/usability/run-1/shots/<step>_1_arrive.png`, `<step>_2_before.png`, `<step>_3_after.png`, extras `<step>_4_slug.png`
- `docs/usability/run-1/results.json` (format at the end of `scenario.md`)

Desk shots 1440x900, employee app 390x844, full page PNG. Then push and give the branch name: the comment page is built from those files.
