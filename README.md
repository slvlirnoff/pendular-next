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
| `packages/paths` | Paths, the trip planner: its contract (places, stops, departures, trips), the MOTIS implementation, the ticket link. |
| `apps/paths` | The site of Paths: one search box on a map (see below). |
| `apps/paths-embed` | `<paths-planner>`, Paths as one custom element for other sites, with its configurator and three example sites (see its README). |
| `packages/reach` | Prism's computation: the travel times from every inhabited hectare to one site, by each way of travelling. |
| `apps/prisme` | The site of Prism: the reach of a work site on a map (see below). |
| `apps/otd-gateway` | What Pareto takes from opentransportdata.swiss beyond the timetable, with the keys: real time for MOTIS (GTFS-RT and service alerts, repaired), and for Paths occupancy forecast, train formation and prices (see "Real time" and "Occupancy, formation, prices" below). |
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
data/scripts/fetch.sh                      # timetables, streets, parking, MOTIS binary (about 1.3 GB)
pnpm tsx data/scripts/build-parking.ts     # data/build/parking.json
(cd data/motis && ./bin/motis import -c config.yml -d data)   # about 5 minutes, 10 with two timetable years
python3 data/scripts/build-trip-ids.py     # data/build/trip-ids.tsv, for the service alerts (40 s)
scripts/dev.sh                             # starts PostgreSQL, MOTIS, API, analytics and the site
pnpm test
```

| Service | Address |
| --- | --- |
| Site (Pareto) | http://127.0.0.1:5173 |
| Redesigned site | http://127.0.0.1:5174 |
| Paths | http://127.0.0.1:5175 |
| Prism (needs Valhalla, see below) | http://127.0.0.1:5176 |
| API | http://127.0.0.1:8787 |
| Pareto Plural (no sign-in, this machine only) | http://127.0.0.1:8788 |
| MOTIS | http://127.0.0.1:8080 |
| Real-time feeds (`/status` says what was fetched) | http://127.0.0.1:8090 |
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

### Paths, the trip planner on a map

`apps/paths` is a second, simpler product on the same stack: a map with one search box. Choosing
a place (or touching the map) zooms on it; a stop shows its lines and next departures, any place
offers **From here** and **To here**, which open the two fields of a trip search. Connections are
listed with their lines (SBB pictograms, as in Pareto), drawn on the map, and open in full:
platforms, time to change, stops passed, the vehicle's whole run.

| | Address |
| --- | --- |
| While developing (`scripts/dev.sh` starts it) | http://127.0.0.1:5175/fr/ |
| Installed (served by the API when `apps/paths/dist` is there) | `/paths/fr/` |
| The search box alone, to embed | `/paths/fr/widget` |

- **Parts.** `packages/paths` holds the contract (`src/types.ts`: `PathsProvider` with `places`,
  `placeAt`, `stopsIn`, `departures`, `trips`, `run`) and its implementation on MOTIS
  (`src/motis.ts`). `apps/api/src/paths.ts` serves it under `/api/paths/…`. The site only knows
  the contract: another source (OJP, a formation or occupancy service, SIRI-SX notices) is another
  implementation of it, or fills the fields the contract already has (`notices`, `occupancy`,
  `platformChanged`, `cancelled`, `realTime`), which the site already shows when present.
- **The address is the state.** What the page shows is written after the `#` of its address
  (`apps/paths/src/lib/url.ts`): `p` a place, `r` a vehicle's run, `from`/`to` the ends of a trip,
  `t` a local time (`2026-12-24T18:00`), `arr=1` to arrive by it, `o` the options
  (`c1.slow.stepfree.bike.by-car.to-bike.no-boat`, see `packages/paths/src/options.ts`), `c` the
  connection open. A link opens the same view; "Share" on a connection pins its departure time.
- **Options.** Fewest changes (direct, 1, 2), walking speed, without steps (MOTIS wheelchair
  profile), bike taken along, first stop reached on foot, by bike or by car, door reached on foot
  or by bike, and which public transport is used. `planParams` in `packages/paths/src/motis.ts`
  says what each becomes for MOTIS.
- **By car is park and rail, as in Pareto.** The car is driven to a P+Rail car park, not to any
  stop. The rules are Pareto's own, shared in `packages/engine/src/planner/access.ts`: car parks
  within reach of the origin, with a known price, not at the door and not next to the
  destination; a drive of at most half the whole way by car; the best six by drive, time to
  park and public transport on from there; then, per connection, nothing one could walk to or
  board at a car park nearer the origin, and nothing that saves less than five minutes on the
  fastest connection from the door. `packages/paths/src/parkRail.ts` applies them to a
  timetable search: connections from the door and by each car park are listed together, the
  driven ones with the car park, its day price and the time to park. Two things differ from
  Pareto, which compares commutes: the rush-hour factor of the drive applies only when the trip
  is at rush hour (Monday to Friday, 6:30 to 9:00 and 16:00 to 18:30), and "earlier" and
  "later" are times of Paths' own (`pr.e.…`, `pr.l.…`), since several searches stand behind one
  list. It needs the car parks (`data/build/parking.json`, as Pareto); without them, or with a
  bike taken along, MOTIS drives to whichever stop is quickest.
- **The widget.** `/paths/<lang>/widget` is the search box alone, for a home page or a partner's
  site. Its address takes what the planner's takes, so an end or a time can be filled in:
  `<iframe src="https://…/paths/fr/widget#to=46.80315,7.15105~Fribourg/Freiburg~sch_Parentch:1:sloid:4100&t=2026-12-24T18:00&target=_top">`
  (`target=_top` opens the planner in place of the embedding page, otherwise in a new tab). The
  simplest way to get a place right is to choose it in the planner and copy it from the address.
  Embedding needs the headers of `deploy/README.md`, "Paths".
- **Tickets.** With `VITE_PATHS_TICKET_URL` set, a connection has a "Buy a ticket" button. The
  pattern takes `{from} {to}` (DiDok/UIC stop numbers, as NOVA has them), `{fromName} {toName}`,
  `{date} {time}` (local departure), `{via}`, `{lang}` and `{payload}` (the whole connection, JSON
  in base64url: `TicketPayload` in `packages/paths/src/ticket.ts`), `{adults}` and `{children}`
  (the ages, comma separated). The payload is ours: what a given shop expects has to be agreed
  with it. With `VITE_PATHS_PLAZA_URL` (the Plaza shop) and no ticket pattern, the button sends
  the basket to `{plaza}/basket/new?payload=…` ("Book train + shuttle" when there is a shuttle).
- **On-demand shuttles.** With the dataset `flex` in `data/motis/config.yml` (GTFS-Flex, fetched
  and repaired by `data/scripts/fetch.sh flex`) and `data/build/flex.json` (API: `FLEX_PATH`,
  `off` to turn it off), trips can start or end with a shuttle (mybuxi, Publicar, …). MOTIS does
  not check the zone's days, hours or minimum notice for the whole ride: `packages/paths/src/flex.ts`
  does, merges a bus hop inside the zone into the shuttle and moves a shuttle for the whole way
  into the zone's hours. The map shows the zones in view, a zone card (hours, booking, price,
  pick-up points) and links to book a ride in Plaza (`VITE_PATHS_RIDE_URL`, marks `{zone}
  {from} {fromName} {lang}`; `{plaza}/ride?…` by default). Shuttle fares are in `FLEX_FARES`
  (mybuxi Gotthard: CHF 8, children under 12 free with an adult, to 16 half price); others say
  "price when booked".
- **Seats in the vans.** One seat per traveller, small children included. Where the van's size is
  known (`FLEX_VAN_SEATS`, mybuxi Gotthard: 7), a larger group gets no shuttle and the answer
  says why (note `shuttleGroupTooLarge`, `vanSeats`); elsewhere Paths warns from 7 people on.
  With `FLEX_SEATS_OSDM` (`odv_31=http://plaza-partners:8804`; `FLEX_SEATS_CLIENT_ID`,
  `FLEX_SEATS_CLIENT_SECRET`) the API asks the operator's OSDM on-demand API for each shuttle of
  an answer (`packages/paths/src/seats.ts`, 2.5 s at most, kept a minute): `onDemand.seats` is
  `free` (seats left) or `full` (with the operator's next free pick-up), and the site shows it.
- **Travellers.** The options take adults and the ages of children (`p2.k4-9` in the address).
  Train prices count adults and children from 6; the travellers go to the shop.
- **Counting use.** Each step is announced on the page as a `paths:track` event, and pushed to
  `window.dataLayer` when the hosting page has one (`apps/paths/src/lib/track.ts`):
  `place_select`, `plan_start`, `plan_search`, `trip_open`, `run_open`, `ticket_click`, `ticket_click_list`, `share`,
  `locate`, `lang`, `pareto_open`, `widget_search`. Events say how the planner is used, never
  where someone is or goes: no place, no position, no time of travel. An installation with its
  own statistics counts them too, on its own server (`deploy/README.md`, "Usage statistics");
  otherwise Paths sends nothing anywhere.
- **Positions.** The traveller's position is asked only on "My position", used for that search
  and kept nowhere. What says where someone is or goes stays out of server logs: the view is
  after the `#` (never sent), and the site sends positions, trip ends and typed searches in the
  body of a POST. The places chosen lately (five, never points of the map or one's own position)
  are kept in the browser only, with a link under them to clear them.
- **Settings.** At build time: `VITE_PATHS_BOUNDS` (`west,south,east,north`, the map shown first;
  Switzerland by default), `VITE_PATHS_TICKET_URL`, `VITE_PATHS_PLAZA_URL`, `VITE_PATHS_RIDE_URL`, `VITE_PATHS_PLANNER_URL` (where the widget
  opens the planner; this site by default). For the API: `PATHS_CLOCK=2026-12-15T08:00` starts
  the clock of Paths at that local time, to try a timetable before its first day or to
  demonstrate; `PATHS_BIKE_CARRIAGE=1` when the timetable says which vehicles carry bikes (the
  Swiss GTFS does not: without it "I take my bike along" plans the bike at both ends and says
  that carriage has to be checked). Colours, fonts and radii are the tokens of
  `apps/web/src/styles/tokens.css`; the words are in `apps/paths/src/i18n`, in four languages.
- **Tests.** `packages/paths/test` (options, request parsing, ticket link, park and rail, MOTIS
  mapping on answers recorded from MOTIS 2.11 with the 2027 timetable, in `test/fixtures`),
  `apps/paths/test` (the address, the four languages saying the same), `apps/api/test`.
- **Real time** (delays, cancellations, notices) comes from MOTIS, fed by `apps/otd-gateway` (see
  "Real time" below). A notice is shown with a departure or a leg only when it applies at that
  time (`impactPeriod`): MOTIS gives a stop's notices with every departure, next month's works
  included. Times are written as on the departures board, the timetable's and "+3" when late,
  in the list of connections and at the head of one too (`Clock`, `scheduledEnds`); a small
  green live signal when real time says "on time", so that it is told apart from "no news".
- **Occupancy, formation, prices** come from `apps/otd-gateway` too (see "Occupancy, formation,
  prices" below): occupancy with every search and board, the formation when a connection is
  opened, prices just after the list is shown: "from CHF …", half-fare card, second class, the
  cheapest ticket (a saver one when there is one). No choice of class or card for now. Under
  the results, "Compare annual prices for this trip" opens Pareto on the same two places, the
  arrival window around the trip's arrival, half fare.
- **Not there yet.** Platform changes: the Swiss GTFS-RT does not carry them. Shared vehicles
  are not on the map.
- To drop it again: delete `apps/paths`, `packages/paths`, `apps/api/src/paths.ts` and its test,
  the Paths lines in `apps/api/src/server.ts`, `deploy/Dockerfile.app`, `scripts/dev.sh` and the
  root `package.json`, and the dependency in `apps/api/package.json`.

### Prism, the reach of a work site

`apps/prisme` answers one question for one place: who can come to work here, and how? The site
and the arrival window are chosen (or, the other way, the hours people leave); the page then
shows, hectare by hectare, the time on foot, by bike and e-bike, by public transport, by car at
rush hour, by P+Rail and by a city car park followed by metro or bus, and counts the people
within the minutes allowed: by any way, and by each.

| | Address |
| --- | --- |
| While developing (`scripts/dev.sh` starts it) | http://127.0.0.1:5176/en/ |
| Served by the API when `apps/prisme/dist` is there | `/prisme/en/` |
| On a host of its own (`PRISME_HOST`, the build in `apps/prisme/dist-root`) | `/en/` |

It needs three things beyond what Pareto needs, all built once:

```sh
pip install pyvalhalla                         # or any install of Valhalla 3.9: only its programs are used
data/scripts/build-valhalla.sh                 # road tiles with the rush-hour speeds and the slopes (5 minutes, 1.6 GB; downloads 0.5 GB of terrain heights once)
valhalla_service data/build/valhalla/valhalla.json 4 &        # port 8002; scripts/dev.sh starts this one
pnpm tsx data/scripts/build-prisme-drives.ts   # the drives to every car park (5 minutes): data/build/prisme-drives.json
pnpm tsx data/scripts/build-prisme-walks.ts    # the walks to every stop (5 minutes): data/build/prisme-walks.bin
```

- **Parts.** `packages/reach` computes the field of a site (`src/field.ts`, `computeField`): the
  times of every inhabited hectare within two hours by car or by public transport, about
  120,000 of them around Lausanne. `apps/api/src/prisme.ts` serves it (`POST /api/prisme/field`)
  as lines of JSON while it is computed: progress, hectares as their time is known (nearest
  first), then the whole field in columns. The page counts in the browser (`apps/prisme/src/lib/stats.ts`),
  so the minutes allowed, the limits on changes and frequency and the dataset counted change
  the figures without a new computation.
- **What it asks.** Public transport: MOTIS, every stop's time to the site at each arrival time
  of the window (every 5 minutes, every 10 beyond two hours), the fastest kept, once per limit
  on changes; then each hectare walks to its stops. Everything on the streets is Valhalla's, one
  search from the site per way of travelling. Car: on roads slowed by Pareto's rush-hour
  factors (`data/scripts/valhalla-jam.py`), plus the minutes to park at the site. Bike and
  e-bike: two searches within 25 km, a plain bike at 16 km/h on the flat and an e-bike at 22,
  each on its own route. On foot: 4.5 km/h on the flat, up to an hour. For all three the
  tiles carry the slope of every section (terrain heights, about 30 m): uphill is slower,
  downhill faster, so the way to the site and the way home differ, and no boat is taken.
  P+Rail and P+Ride: the prepared drive to each car park, 5 minutes to change, then public
  transport from its stop. 7 to 19 seconds for a site on four cores (the car takes 6 to 18 of
  them, alongside the timetable); a field computed is kept in memory (the last 12).
- **How fine.** People are counted by hectare, and every hectare has its own time by every
  way of travelling. On foot, by bike and by e-bike Valhalla spreads out once from the site,
  or in towards it, and answers with a raster of seconds of about a hectare a cell (111 by
  77 m): a hectare takes the slowest cell it touches (the fastest would be a path that only
  passes by). By car a raster as far as two hours has cells of 550 by 380 m, each holding
  the fastest road that crosses it. So the car reads the road sections the search reached
  instead (`packages/reach/src/sections.ts`): 1 to 1.6 million of them around a city, each
  with the time at its far end, 200 to 300 MB read as it arrives and turned into points
  every 25 m along the roads. A hectare takes the nearest point, up to a kilometre away.
  Against 1,500 hectares routed one at a time at Lausanne that is 0.03 minutes apart at the
  median and over 3 minutes for 1 %; a 1 km square was 0.9 minutes apart and over 3 for
  12 %, and a matrix of every hectare over 3 for 4 % (and it left out hectares more than
  95 km away by road). The search goes 10 minutes beyond the 90 asked; a hectare further by
  car has no car time. The site is joined to a road a car can start from: not a motorway or
  an expressway, a ramp or a tunnel that passes by. The drives to the car parks are prepared
  the same way, one search towards each car park, read by 1 km square at its busiest hectare
  (`data/scripts/build-prisme-drives.ts`).
- **The walk to a stop** is prepared, since it does not depend on the site
  (`data/scripts/build-prisme-walks.ts`, `packages/reach/src/walks.ts`): around every place
  with stops (the stops within the same 50 m, 42,000 places) Valhalla walks outward and
  inward once, up to 25 minutes, and answers with a raster of about a hectare a cell; each
  hectare takes the slowest cell it touches (the fastest would be a path that only passes by).
  That is 7.6 million walks, each with its time to the stop and from it. A stop is found
  again by where it is; one the file does not know is reached in a straight line times 1.3, as
  every stop is without the file. A car park is a point, and the hectare of a station also
  holds the far side of the tracks: the same rasters are read at the car park itself, the
  cell it is in, for its walk to each stop within 8 minutes.
- **Car parks.** One counts for a hectare when the trip through it is at least 5 minutes
  shorter than public transport from the door (Pareto's rule for driving on to board the same
  vehicle), among those within the minutes allowed by car; "Faster than car" when it also beats
  the car. No distance from home is asked: who lives within a walk of the car park's stop saves
  nothing by driving to it. Rules in `REACH_RULES` (`packages/reach/src/field.ts`). Station car
  parks and city car parks are counted the same way: each for everyone it serves, not only where
  it is the fastest, since the fastest may be full. A city car park is counted as if it were the
  only one. Station car parks come by the hundred, often along one line: a hectare has up to
  three, and one further from home than another is among them only when the trip through it is
  shorter by 5 minutes and by at least the extra minutes of driving (to drive on and board the
  same train is no gain). Clicking one on the map or in the list keeps its hectares only; the
  hectares that gain through another car park turn grey.
- **Ways and limits.** The minutes allowed door to door apply to every way; on foot, by bike
  and by e-bike have minutes of their own on top (15, 20 and 30 by default). The bike and the
  e-bike count as ways of coming only once ticked (off by default; `ways=bike,ebike` in the
  address); their map layers and their lines in the reach chart are there either way. "Good public
  transport" is public transport under two limits, changes (1 by default) and connections an
  hour (2); the charts by changes and by frequency show it without them. The headline counts
  who has a way at all; the map "Best way" gives each hectare the first possible one of a fixed
  order: on foot, bike, e-bike, good public transport, the faster of P+Rail and P+Ride, car
  (`bestWay`, `apps/prisme/src/lib/stats.ts`).
- **Fare zones.** Where the site is in a fare network, each hectare with public transport gets
  the zones of the smallest pass between its stop and the site (`packages/reach/src/zones.ts`,
  over the engine's fare data): a map layer, and a count by zones with the price of the yearly
  pass, to see whom a subsidy up to so many zones would reach. It is the smallest pass, which
  is not always the one of the fastest connection; a hectare outside the network is counted apart.
- **Datasets.** Residents of working age (20 to 64), aged 15 to 24 and aged 65 or more
  (`packages/reach/data/ages.json`, built by `data/scripts/build-ages.py` from STATPOP), all
  residents and jobs (Pareto's density grid), the people who work in the municipality of the
  site today, where they live (employed persons by municipality of home and of work, 2020,
  spread over each municipality like its residents of working age:
  `packages/reach/src/commuters.ts`, `packages/reach/data/SOURCES.md`), or a list of one's own: a CSV with coordinates or addresses (staff, visitors,
  places), read in the browser. Addresses are located by `POST /api/prisme/locate`, which keeps
  nothing; each point then takes the times of its hectare.
- **Selections.** A click on a bar, a segment or a row of a chart (best way, fare zones,
  duration, compared to car, changes, frequency, the two classes of a kind of car park, a car
  park in the list or on the map) keeps only those people: the map switches to the layer of
  that chart and shows their hectares, everything else is counted over them. Several bars of
  one chart add up; several charts narrow each other, so that "direct, three zones or fewer,
  car faster" is three clicks. Each chart keeps counting what the other charts leave, its own
  bars whole, so the selection can be widened there (`count`, `apps/prisme/src/lib/stats.ts`).
  The selection shows over the map, one label per chart with its way out; a hectare selected
  that the layer shown does not count is dark grey. A click in the reach chart sets the
  minutes allowed.
- **Exports**, both made in the browser from the analysis shown, selection included. The
  workbook (`apps/prisme/src/lib/workbook.ts`, written by `apps/prisme/src/lib/xlsx.ts`) has
  one sheet for the settings, one per chart with its figures and a chart, one for the list of
  one's own ("points analysed": every column of the file, then the place and the times of each row) and one row
  per hectare within the minutes allowed, with its municipality and every time: 200,000 rows
  and 19 MB for Zurich main station at 120 minutes, written in 10 seconds. The report
  (`apps/prisme/src/components/Report.tsx`) is a sheet per map with its charts, in the layout
  of PathWorks Tech's documents, which the browser prints or saves as a PDF. With a selection it
  says what is selected and counts nothing else; its reach table and chart stop at the minutes
  allowed when no figure changes beyond them.
- **The address is the state**: site, direction, day, window, minutes allowed and accepted,
  limits, dataset, map layer and selection (`sel=best.3_chg.0.1`; not the car parks selected,
  whose numbers are those of one computation) are in the query string, so a link opens the
  same analysis.
- **Settings of the API.** `VALHALLA_URL` (default `http://127.0.0.1:8002`; `off`: no Prism),
  `PRISME_DRIVES_PATH` (default `data/build/prisme-drives.json`; without the file P+Rail and
  P+Ride stay empty), `PRISME_WALKS_PATH` (default `data/build/prisme-walks.bin`; without the
  file a stop is reached in a straight line).
- **Deployed** with the overlay `deploy/compose.prisme.yml`, which adds the Valhalla container
  and has `deploy/update-data.sh` build its data (`deploy/README.md`, "Optional: Prism");
  without it `deploy/compose.yml` sets `VALHALLA_URL: "off"`.
- **Four languages** (`apps/prisme/src/i18n`): English and French, and a first German and Italian
  in their Swiss form (ss, Velo, ÖV; posteggio, TP), still to be read by native speakers.
  `apps/prisme/test/i18n.test.ts` checks that all four say the same things. The proposal and the
  feasibility test Prism came from:
  `docs/prisme-proposal/`, `tools/prisme-spike/`.

### Real time

MOTIS reads delays, cancellations and added trips (GTFS-RT) and service alerts (GTFS-SA) of
opentransportdata.swiss every minute, through `apps/otd-gateway` on port 8090. It holds the keys
(`GTFS_RT_TOKEN`, `GTFS_SA_TOKEN` in `.env` at the root; `scripts/dev.sh` gives them to it alone),
so `data/motis/config.yml` names it and holds none. Without keys it serves empty feeds.

Why GTFS-RT and GTFS-SA rather than SIRI-ET and SIRI-SX (both read by MOTIS 2.11, measured on
7.12.2026):

| | GTFS-RT | SIRI-ET |
| --- | --- | --- |
| Size of one update | 9 MB | 150 MB |
| Trips | `trip_id` of the GTFS timetable: 100% found | `ch:1:ServiceJourney:…`, unknown to the timetable: MOTIS matches by stops and times |
| Stops | SLOIDs of the timetable: 180 617 of 180 619 the same | 25 483 of 77 714 calls at stops the timetable does not have |

SIRI-SX gives MOTIS less than GTFS-SA: one language, no text for 866 situations of 1003 (their
texts are in publishing actions MOTIS does not read), lines named `85:37:37`, not by route_id.

What `apps/otd-gateway` repairs (`src/gtfsrt.ts`, with the measures in its comments):

- **The service alerts as delivered do not load.** Their trips carry the SBB journey id
  (`ch:1:sjyid:…`) as a string in field 7, which GTFS-RT defines as a message: MOTIS rejects the
  whole feed (`parser_error`). The field is taken out.
- **Their trip_ids name the wrong trips.** They are those of the timetable version the alert was
  written against; 97% named another trip, or one not running that day. The journey id names the
  trip: it is looked up, with the date, in `data/build/trip-ids.tsv` (journey id, trip_id and
  days of each trip, from `trips.txt` and the calendar; `data/scripts/build-trip-ids.py`, to run
  again after each new timetable).
- **Stations are named by their stop place** (`ch:1:sloid:1037`), which the GTFS has as a parent
  station (`Parentch:1:sloid:1037`): they become that, and count for all its platforms.
- **References to past days** (nine in ten: the alerts list every trip of every day they cover,
  months back) are taken out.
- **Each timetable year gets its own part** (`/gtfs-rt/j26`, `/gtfs-rt/j27`, from the year in the
  ids): given both, MOTIS would create each added trip twice.

Result: trip updates 100% applied; alerts' references 99.5% resolved (none before). Check it in
the MOTIS log (`GTFS-RT update stats for tag=…`) or `http://127.0.0.1:8080/metrics`. The
opentransportdata.swiss limit is 5 requests a minute per key: upstream is asked at most every
30 s, and the last good copy is served for 5 minutes when it fails.

On the VM: the `otd` service of `deploy/compose.yml`, its keys in `deploy/.env`; each data release
brings `trip-ids.tsv` and names `http://otd:8090` in MOTIS's configuration (`deploy/README.md`).

### Occupancy, formation, prices

None of them goes through MOTIS: it has no place for them, and they are asked for the rides of
an answer. `packages/paths` (`extras.ts`) asks `apps/otd-gateway`, which keeps to the limits of the
keys and caches; each answers "don't know" rather than fail, and a search never waits long for
them. Each ride carries what they are asked with: its `journey` (operator number = GTFS
agency_id, train number = trip_short_name, operating day from MOTIS's trip id, NOVA category).

- **Occupancy forecast** (`src/occupancy.ts`): opentransportdata.swiss's daily download, no key:
  93 days ahead, SBB, BLS, SOB, THURBO and zb trains, first and second class, station to station.
  A ride's level is the highest of the sections it travels. Filled in by the planner (MOTIS has no
  field for it) for every train of a search and of a board: one local lookup, no request upstream.
  Matched on 7.12.2026: 48 of the 48 trains leaving Lausanne in an hour.
- **Train formation** (`src/formation.ts`, Train Formation Service): asked train by train (no
  bulk download), for today only (the operators' live data). So it is asked when a connection is
  opened, not with the search, for each train of it, and kept per train and day (asked again
  after 10 minutes for late changes). Shown at the stop where the traveller boards and the one
  where they get off: the coaches along the platform under the sector letters, their class, the
  restaurant, low-floor access, bikes, prams, wheelchair spaces, family zone, where two units
  cannot be passed between, and the coaches that leave the train before the traveller's stop.
  Drawn in the order of the train at every stop: the service does not say which end goes first,
  so it is not turned to put sector A on the left (the same train would look reversed from one
  stop to the next). No occupancy per coach: neither service has it. Operators: SBB, BLS, SOB, THURBO, RhB, zb, SZU,
  MBC, TPF, TRN, ÖBB (`EVU` in the code: the service names them, not by number).
- **Prices** (`src/fares.ts`, OJP Fare, NOVA): the planner's own trips are priced, no OJP search
  is needed (NOVA reads the stops by number, the stops between, times, operator, category and
  train number). One trip per request (the service prices only the first of several), full fare
  in OJP 1.0 and half fare in OJP 2.0 (each fails on the other). The answer is the best ticket of
  each class: a saver ticket when there is one. Paths asks for half fare and shows second class.
  Kept 6 hours per trip.

Budgets: formation and prices share nothing, each key allows 50 requests a minute and 20 000 a
day; the gateway keeps 40 and 18 000. A busy minute shows connections without price, opened
connections without formation.

### Two timetable years side by side

Swiss timetables change in mid-December. `data/motis/config.yml` loads the year that is ending
(dataset `ch26`) next to the new one (`ch`), so a trip can be planned for today and for after the
change alike; a search across the night of the change mixes both. MOTIS shows each station once
and lists the departures of both years on its board. Pareto compares commutes on a day of the new
year (`referenceDate` in the rules) and is not affected: of the 18 reference commutes of
`tools/golden`, 17 come out identical and one gains a slower alternative (footpaths between stops
that only the old year's feed knows now also serve the new year).

- `data/scripts/fetch.sh` downloads both feeds and cuts the ending year down to its last days
  (`data/scripts/trim-gtfs.py`, from the config's `first_day`): whole, it is 2.6 million trips,
  nearly all of them over.
- The cut also leaves out trips that are exact copies of another one running on the same days
  (same line, direction, destination, stops and times): 423 in December 2026, 352 of them the
  Saturday buses of the Hegau-Bodensee network (Singen, Konstanz) on 12.12.2026, where the new
  version of the timetable starts a day before the old one ends. A board listed each of those
  buses twice, and since every copy "continues in seat" into every copy of the next trip, a
  roster of twenty trips became a million chains on which the MOTIS import never ended. The
  transfers of a copy move onto the trip that stays, so staying seated is kept.
- MOTIS needs about 0.4 GB more memory while both are loaded (1.5 GB of its own instead of
  1.0 GB; `deploy/compose.yml` allows 2 GB); the import takes about 10 minutes from scratch
  and 5 GB at its peak.
- **Once the old year is over** (13 December 2026): remove the `ch26` dataset from
  `data/motis/config.yml` (the feed is then no longer fetched) and move `first_day` on. The
  real-time year of each dataset (`/gtfs-rt/j27`) moves on with it. Next
  December, the same block with the then-ending year's address (`GTFS_PREVIOUS_URL`) does it again.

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
