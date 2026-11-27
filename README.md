# Pareto

Compares the ways of commuting between a home and a workplace in Switzerland over a year:
cost, door-to-door time, changes, frequency and CO₂. Prices are tuned for the canton of Vaud
(Mobilis); national tariffs elsewhere. Estimates for comparison, not binding prices.

## Layout

| Path | What |
| --- | --- |
| `packages/engine` | The commute engine: planner, fares, zones, CO₂, routing adapter. No state, no personal data. |
| `packages/engine/data` | Tariff tables, zone table, emission factors: data with sources and validity dates. |
| `apps/api` | HTTP API (`POST /api/compare`, `GET /api/places`). |
| `apps/web` | The site. |
| `apps/web-next` | The redesigned site, installed beside the current one for comparison (see below). |
| `apps/analytics` | Pareto Plural: staff list, address check, analysis for a site, indicators, export. |
| `data/` | Data pipeline: fetch scripts, MOTIS configuration, parking build. Raw and built data are not committed. |
| `tools/` | One-off extraction tools (Mobilis zones). |

## Run locally

Needs Node 22 with pnpm, the osmium command-line tool (`apt install osmium-tool` or
`brew install osmium-tool`), Python 3 with the `osmium` package (`pip install osmium`), about
6 GB of free memory for the MOTIS import and 8 GB of disk. Pareto Plural also needs
PostgreSQL 16.

```sh
pnpm install
data/scripts/fetch.sh                      # timetable, streets, parking, MOTIS binary (about 1 GB)
pnpm tsx data/scripts/build-parking.ts     # data/build/parking.json
(cd data/motis && ./bin/motis import -c config.yml -d data)   # about 5 minutes
scripts/dev.sh                             # starts PostgreSQL, MOTIS, API, analytics and the site
pnpm test
```

| Service | Address |
| --- | --- |
| Site (Pareto) | http://127.0.0.1:5173 |
| Redesigned site | http://127.0.0.1:5174 |
| API | http://127.0.0.1:8787 |
| Pareto Plural (no sign-in, this machine only) | http://127.0.0.1:8788 |
| MOTIS | http://127.0.0.1:8080 |
| PostgreSQL | port 5433, database and user `pendular` (name kept from before the rename) |

Good to know:

- `scripts/dev.sh` starts only what is not already running, and writes logs to
  `/tmp/pareto-logs`. Do not pipe its output (it waits for the pipe to close).
- It finds PostgreSQL under `/usr/lib/postgresql/*/bin` (Debian, Ubuntu). Elsewhere, start
  PostgreSQL yourself on port 5433 with a database and a user named `pendular`, or start
  analytics by hand: `DATABASE_URL=postgres://… pnpm --filter ./apps/analytics start`.
- The API and analytics read their data files once at start: restart them after changing
  tariffs, zones or parking, and after a new MOTIS import.
- The first search after MOTIS starts takes several seconds; later ones about one second.
- Fare zones, tariff kilometres, density and tariff tables are committed, so no extra step.
  Refresh the official fare data with `pnpm tsx tools/nova-import/import.ts` (6 minutes).
- Check results against the reference commutes: `pnpm tsx tools/golden/run.ts`
  (`--update` records the current results as the new reference).
- An example staff list for Pareto Plural: `apps/analytics/examples/staff-chuv.csv`
  (60 invented people around Lausanne, with a few wrong addresses on purpose).

### The redesigned site, side by side

`apps/web-next` is a second site on the same API: it says the answer first, compares every way
in one table and shows one way in full beside it. It is there to be compared with the current
site, which it leaves as it is.

| | Current site | Redesigned site |
| --- | --- | --- |
| While developing (`scripts/dev.sh` starts both) | http://127.0.0.1:5173/fr/ | http://127.0.0.1:5174/fr/ |
| Installed (one address, served by the API) | `/fr/…` | `/next/fr/…` |

- A search has the same address in both (`?h=…&w=…`), so a link can be compared by adding or
  removing `/next`. The footer of the redesigned site links to the same search in the current one.
- It reuses the current site's place search, map, method page, formatting, translations
  (`@web/…` is `apps/web/src`) and public files (pictograms, fonts, map style); its own words
  are in `apps/web-next/src/i18n`, in the four languages.
- `pnpm --filter @pareto/web-next build` writes `apps/web-next/dist`, which the API serves under
  `/next/` when it is there. The image of `deploy/Dockerfile.app` builds both sites.
- The rules of the page are plain functions with tests (`apps/web-next/test`): what the first
  sentences say (`src/lib/verdict.ts`: the cheapest way, what it saves against driving, an early
  last trip home, and the faster way worth its price, at most CHF 30 per hour saved), and how the
  table is put together (`src/lib/families.ts`: a block per way of travelling, two lines shown).
- To drop it again: delete `apps/web-next`, the `/next` routes in `apps/api/src/server.ts`, and its
  lines in `deploy/Dockerfile.app`, `scripts/dev.sh`, `vitest.config.ts` and the root `package.json`.

### MOTIS fork (optional)

With the release MOTIS, the last trip home of a public-transport option is the last connection by
the route of the morning trip. A patched MOTIS (`tools/motis-fork`, see its README for the build)
can search on every line a zone pass covers instead. It reads the same imported data, on its own
port, with the segment file `tools/motis-fork/segments.csv` (zones of every section between two
consecutive stops, all zonal networks; rewrite it with `pnpm tsx tools/motis-fork/export-segments.ts`):

```sh
MOTIS_SEGMENT_TAGS=$PWD/tools/motis-fork/segments.csv <motis-build>/motis server -d <copy of data/motis/data, port 8082>
(cd apps/api && MOTIS_URL=http://127.0.0.1:8082 MOTIS_SEGMENT_FILTER=1 pnpm start)
```

`MOTIS_SEGMENT_FILTER=1` is off by default and must only be set when `MOTIS_URL` is the fork.
Each option then says which search gave its last trip home (`returnTrips.within`: `pass`, `route`
or `any`). Deployment: `deploy/README.md`.

### Shared bikes

The overview shows one box when a shared bike makes the commute better: the whole trip, or the
last or first leg of a public transport trip (the rule: `packages/engine/src/planner/sharedBike.ts`;
its thresholds are the `sharedBike…` rules, and `sharedBike: false` switches it off). It needs
the national shared-mobility feed (GBFS) in the MOTIS configuration, see `data/motis/GBFS.md`.
The feed asks for a contact e-mail address, which is not in the repository:

```sh
SHAREDMOBILITY_CONTACT=<your address> bash data/scripts/enable-gbfs.sh   # adds the block to data/motis/data/config.yml
```

then restart MOTIS (no re-import). Without the feed nothing else changes: the box simply never
appears. Operators and prices: `packages/engine/data/sharing/bike-share.json`, with the sources
and what could not be found in `SOURCES.md` next to it.

## The MOTIS fork locally

Two planner features need our MOTIS fork (branch `segment-tags` of `slvlirnoff/motis`): the last
trip home inside a pass's zones, and the search for cheaper tickets by zone path. The fork is
published as an image; it reads the same imported data as the release.

```sh
docker login ghcr.io                       # once: user name + a token that can read packages
scripts/motis-fork.sh pull

# either run MOTIS from the image …
MOTIS_IMAGE=ghcr.io/slvlirnoff/pendular-motis:fork-latest scripts/dev.sh
# … or copy the binary out once, after which plain scripts/dev.sh uses it (Linux, glibc 2.39+)
scripts/motis-fork.sh binary && scripts/dev.sh
```

Stop a running MOTIS first (the start script only starts what is not answering): kill the
`motis server` process, or `scripts/motis-fork.sh stop` for the container. With the fork behind
it, the start script sets `MOTIS_SEGMENT_FILTER=1` for the API; restart the API too.
The hop table the fork loads is `tools/motis-fork/segments.csv` (committed; regenerate with
`pnpm tsx tools/motis-fork/export-segments.ts` after a new timetable or fare import).

## Data and credits

Timetable and parking: opentransportdata.swiss. Streets and places: © OpenStreetMap contributors.
Routing: MOTIS. Tariffs: Mobilis, Alliance SwissPass. Emission factors: mobitool.
Shared-bike stations: sharedmobility.ch, Swiss Federal Office of Energy.
Pictograms: SBB. Car costs: TCS.
