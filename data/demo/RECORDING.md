# Recorded demo data

The files of `data/demo/` flagged `"source": "recorded"` come from the full Pendular stack, so
that every other workstream can run on fixtures without MOTIS, Valhalla or keys. The others are
still `synth.ts`'s synthetic files, which `synth.ts` never overwrites once a file is recorded.

| File | Made by | Status |
|---|---|---|
| `employees.json` | `staff.ts` (and `--far 80`), then `record.ts personas` | recorded |
| `commutes.json` | `record.ts commutes`, then `record.ts personas` | recorded |
| `trips/<persona>-<date>.json` | `record.ts trips` | recorded |
| `pareto/<persona>.json` | `record.ts pareto` | recorded |
| `hectares-<site>.json` | `record.ts hectares` | recorded |
| `company.json`, `seed.json` | `synth.ts` | synthetic by design |
| `employees.json` `vehicles`, `carpool` | `profiles.ts`, on the recorded staff and car routes | declared, not recorded (K5) |

## Redo it in one go

On a machine with the imported data (see `scripts/dev.sh` and `deploy/README.md`):

```sh
PATH="$PWD/data/build/venv/bin:$PATH" scripts/dev.sh           # MOTIS, Valhalla, the API
pnpm tsx data/demo/synth.ts                                       # only if starting from scratch
pnpm tsx data/demo/staff.ts                                       # homes to real addresses
pnpm tsx data/demo/staff.ts --far 80                              # 80 city dwellers move to the Broye and the Gros-de-Vaud
pnpm tsx data/demo/record.ts commutes --parallel 4                # about 30 min
pnpm tsx data/demo/record.ts personas                             # each persona tells its story
pnpm tsx data/demo/record.ts trips && pnpm tsx data/demo/record.ts pareto
pnpm tsx data/demo/record.ts hectares                             # Prism, both sites, under a minute
pnpm tsx data/demo/profiles.ts                                    # vehicles and carpool profiles (K5), needs the commutes
pnpm demo:synth                                                   # seed.json on the new staff
pnpm vitest run packages/parking -u                               # the insights snapshot follows
```

`staff.ts` reads only a synthetic `employees.json`, so `git checkout` the synthetic one first to
redo it. `record.ts commutes --only E-0001,E-0002 --merge` records a few people again in place.

## What was used (recording of 9 December 2026)

| Piece | Version |
|---|---|
| Timetable | GTFS 2027 (opentransportdata.swiss, fetched 7 Dec 2026), plus the 2026 one until 12 Dec; MOTIS 2, Pendular fork `b3a7d30` |
| Reference day of commutes | Tuesday 19 January 2027 (Pareto's rule set `pareto-2027`) |
| Trips | Paths on the demo dates themselves, 9 and 10 December 2026 (still the 2026 timetable) |
| Streets | OSM Switzerland, fetched 11 Nov 2026 |
| Valhalla | 3.9.3; terrain heights N46E006 and N46E007 (Tilezen skadi) for bike climbs |
| Tariffs | Mobilis 13.12.2026; GA and Half Fare 13.12.2026; T601/T650 edition 1.6.2026 |
| Addresses | swisstopo, official directory of building addresses (download of 9 Dec 2026) |
| Where staff live | BFS, employed persons by commune of residence and work 2020 (`packages/reach`) |

## Choices worth knowing

- **Car times:** Pareto adds the time to find a space near the site (15 min in a city centre).
  Demo SA's drivers park in the company car park, so that is replaced by 3 minutes to the door, in
  `commutes.json` and in the car options of `pareto/*.json`. Parking at work costs nothing in the
  figures: what it costs is what the demo decides.
- **Hectares:** Prism's field for each site, weekday, arriving 07:30 to 08:00, every inhabited
  hectare within 15 km; car minutes adjusted like the commutes. Station car parks with the
  minutes they save over PT from the door (median of the hectares that use them).
- **Arrival window:** each person's own: the 30 minutes before they start, 15 minutes earlier for
  shift staff (as `synth.ts`).
- **PT last mile** (`ptLastLeg`): after the last train of the fastest PT option, from the station
  it arrives at to the site door; `headwayMin` is how often that bus, tram or metro runs in the
  90 minutes before the arrival (90 = once or less).
- **Personas:** their story is checked on the recorded figures; one that does not hold swaps homes
  with the nearest colleague of the same site and hours whose figures fit (names, ids and jobs
  stay). As recorded: Ines (bad PT) in St-Légier-La Chiésaz, PT 61 min vs car 38; Léa (could
  switch) in Morges, PT 24 vs car 29, refused a permit and takes the PT subsidy; Marco (reduced
  mobility) in Chavannes-près-Renens, 4.1 km out; Camille (early shift) in Chapelle-sur-Moudon,
  first PT arrival 06:36 for a 05:45 start; the carpool pair in Poliez-Pittet and Poliez-le-Grand,
  no PT alternative; Nina (cyclist) in Renens, 6 min by bike.
- **Further out:** real PT around Lausanne is good, so 80 staff who lived in Lausanne, Renens,
  Prilly or Pully moved to the Broye valley and the Gros-de-Vaud (Payerne, Moudon, Echallens and
  villages around), 60 of them working at the HQ: 70 of the 80 have no PT alternative.
- **Seed:** `synth.ts` makes `seed.json` on the recorded staff and commutes, so requests and
  rounds fit the recorded figures.
- **Addresses:** 13 staff have an address that failed geocoding and 65 a poor one, on purpose,
  for the desk's fix queue; the first have no commute record.
- **Declared fields (K5):** vehicles and carpool profiles are what employees declare, not what the
  stack records, so `profiles.ts` adds them to the recorded `employees.json` in a deterministic pass
  (rerun it after `staff.ts` or `record.ts personas`; a test fails when the file drifts).
- No real person's data: names are invented, homes are real residential buildings.
