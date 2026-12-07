# Prisme feasibility test

Not product code. It answers one question for the Prisme proposal (`docs/prisme-proposal/`): what
does it cost to compute, for one work site, the travel time from every inhabited hectare of
Switzerland by public transport, car, bike and park and rail?

Measured on 7 December 2026 (four cores, MOTIS 2.11.4 unpatched, timetable 2027, nothing prepared in
advance): 12.9 s for CHUV, 15.9 s for Y-Parc in Yverdon. The stages and their times are printed at
the end of each run (`cost`).

```sh
# MOTIS must allow many destinations in one street search: in data/motis/data/config.yml,
# limits.onetomany_max_many: 20000 (the default is 128), then restart it.
pnpm tsx data/scripts/build-parking.ts
CHUNK=5000 pnpm tsx tools/prisme-spike/reach.ts --site 46.5253,6.6422 --name "CHUV, Lausanne" --out /tmp/chuv.json
```

Options: `--date` (default: Pareto's reference Tuesday), `--from`, `--to` (arrival window, default
07:00 to 09:00), `--step` (minutes between arrival times, default 5), `--max` (longest public
transport time, default 120), `--pr-saving` (minutes park and rail must save, default 10).

`pack-sketch.py` turns the output into the files the sketch in `docs/prisme-proposal/index.html`
reads (`site-<n>.json`, `context.json`); its header says how.

What is rough here, and what the product should do instead, is in the proposal under "What the
figures mean, and where they are soft".
