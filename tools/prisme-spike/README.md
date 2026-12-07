# Prisme feasibility test

Not product code. It answers one question for the Prisme proposal (`docs/prisme-proposal/`): what
does it cost to compute, for one work site, the travel time from every inhabited hectare of
Switzerland by public transport, by car at rush hour with parking, by bike, by P+Rail and by city
park and ride?

Measured on 7 December 2026 (four cores, MOTIS 2.11.4 unpatched, Valhalla 3.9.3, timetable 2027):
8.2 s for CHUV, 8.9 s for Y-Parc in Yverdon, once the drives to the car parks are prepared (0.14 s
per station car park, kept in `data/build/prisme-drives.json`). The stages and their times are
printed at the end of each run (`cost`).

## Once

```sh
# MOTIS must allow many destinations in one street search (the bike): in data/motis/data/config.yml,
# limits.onetomany_max_many: 20000 (the default is 128), then restart it.
pnpm tsx data/scripts/build-parking.ts

# People of working age per hectare, from the statistics office's STATPOP file.
python3 -I data/scripts/build-working-age.py data/raw/density/pop2025_ha.csv packages/reach/data/working-age.json

# Valhalla: road tiles, then Pareto's rush-hour slow-down written onto every road section.
pip install pyvalhalla
V=data/build/valhalla
valhalla_build_config --mjolnir-tile-dir $V/tiles > $V/valhalla.json
valhalla_build_tiles -c $V/valhalla.json data/raw/switzerland.osm.pbf
python3 data/scripts/valhalla-jam.py $V/valhalla.json $V/jam --scale 1.4
valhalla_add_predicted_traffic -c $V/valhalla.json -j 4 $V/jam
python3 data/scripts/valhalla-check.py $V/valhalla.json   # the six reference drives: 1.3 min off on average
```

Three settings in `valhalla.json` decide whether the matrix takes seconds or minutes:

- `thor.source_to_target_algorithm`: `timedistancematrix` (one search outward from the one place).
  The default method took 40 s for 1,500 places and ran out of memory at 7,000.
- `service_limits.auto.max_matrix_distance`: the search goes as far as this, whatever is asked.
  95000 for the drives to a site (90 minutes: 3 to 5 s), 36000 for the drives to a station car park
  (about 1 s each alone). So two services on the same tiles, the second from a copy of the file
  with the smaller limit and another port.
- `service_limits.auto.max_matrix_location_pairs`: 30000.

```sh
valhalla_service $V/valhalla.json 4        # port 8002, VALHALLA_URL
valhalla_service $V/valhalla-near.json 4   # port 8003, VALHALLA_NEAR_URL
```

`--scale 1.4`: Pareto's factors were fitted on MOTIS's street times; on Valhalla's they leave the
six reference drives 4.9 minutes from the typical times, and 1.3 minutes once made 1.4 times
stronger (Pareto today: 2.5).

The product code that came out of this test is `packages/reach` and `apps/prisme` (README,
"Prisme"). `try-field.ts` times that code for one site against the running services:
`npx tsx tools/prisme-spike/try-field.ts 46.5253,6.6422 to`.

## A site

```sh
CHUNK=5000 pnpm tsx tools/prisme-spike/reach.ts --site 46.5253,6.6422 --name "CHUV, Lausanne" --out /tmp/chuv.json
```

Options: `--date` (default: Pareto's reference Tuesday), `--from`, `--to` (arrival window, default
07:00 to 09:00), `--step` (minutes between arrival times, default 5), `--max` (longest public
transport time, default 120).

`pack-sketch.py` turns the output into the files the sketch in `docs/prisme-proposal/index.html`
reads (`site-<n>.json`, `context.json`); its header says how.

What is rough here, and what the product should do instead, is in the proposal under "What the
figures mean, and where they are soft".
