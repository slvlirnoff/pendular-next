# Deploying Pareto on one VM

Four long-running containers behind one domain:

```
internet -> caddy (80/443, TLS, compression, headers) -> app (site + API, :8787) -> motis (routing, :8080)
                                                            \                        |  real time, each minute
                                                             `-> otd (:8090) <--------'
                                                    occupancy, formation, prices    -> opentransportdata.swiss
```

Only `caddy` publishes ports. `motis`, `app` and `otd` are reachable inside the compose network only.
Data (timetable index, parking) is built by a one-off container and mounted read-only.

| File | Purpose |
| --- | --- |
| `compose.yml`, `Caddyfile`, `.env.example` | the stack |
| `Dockerfile.app` | site build + API (Node 22, pnpm via corepack, non-root `node`, cwd `apps/api`); also builds the redesigned site, served under `/next/` beside the current one, Paths, served under `/paths/`, and Prism, which is off (`VALHALLA_URL: "off"` in `compose.yml`) unless `compose.prisme.yml` is added |
| `Dockerfile.motis` | MOTIS binary from a **pinned** release, non-root, serves a mounted data dir |
| `Dockerfile.data` | one-off tooling: curl, bzip2, python3 + osmium, node + tsx, the same MOTIS binary |
| `compose.motis-fork.yml`, `Dockerfile.motis-fork` | optional: the patched MOTIS (last trip home inside the zones of a pass), see below |
| `compose.prisme.yml`, `Dockerfile.valhalla` | optional: Prism (`/prisme/`) and the Valhalla service it needs for the car times, see below |
| `Dockerfile.otd` | the opentransportdata.swiss gateway (`apps/otd-gateway`): holds the keys, see "Real time, occupancy, formation, prices" |
| `update-data.sh` | builds new data aside, checks it, swaps it in (also the first data build) |
| `pendular/`, `plaza/` | Pendular and the Plaza demo (shop, admin, mock partners, Paths with on-demand and its own MOTIS): compose projects of their own on the same VM, behind this Caddy; see their README.md. Plaza's data: `plaza/update-data.sh`, **never `update-data.sh` here** (it recreates Pareto's MOTIS and app) |

Why the MOTIS binary is downloaded at build time (pinned `MOTIS_VERSION`) instead of copied from
`data/motis/bin`: the image builds identically on any machine with no prior setup, and the data image
takes the binary *from the motis image*, so the index is always written and read by the same MOTIS
version. `fetch.sh` uses `latest`, which would let server and index drift apart.

## Sizing

| | |
| --- | --- |
| VM | 2 vCPU, **4 GB RAM**, 40 GB disk (Infomaniak Public Cloud: e.g. a 2 vCPU / 4 GB flavour) |
| Running | motis ~1.0 GB of its own memory with one timetable year, ~1.5 GB while two are loaded side by side in December (limit 2 GB); otd ~0.25-0.35 GB (limit 512 MB); app ~0.1-0.2 GB, caddy ~0.03 GB |
| Data refresh | the MOTIS import needs ~3 GB RAM for ~2 minutes while the stack keeps running (~5 GB at its peak while two timetable years are loaded): **add a 4 GB swap file** (below) |
| Disk | images ~1.5 GB; each release ~2 GB (two kept: current + previous); a refresh temporarily needs ~2 GB more for the raw downloads (the script refuses to start with less than 10 GB free) |

## First deployment

1. **VM.** Ubuntu 24.04 (or similar), Docker Engine with the compose plugin. Open inbound TCP 80 and
   443 (and UDP 443 for HTTP/3) in the Infomaniak security group; keep SSH restricted.
2. **Swap** (needed for the import on 4 GB):
   ```sh
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
3. **DNS.** Create an A (and AAAA) record for your host name pointing to the VM's public IP *before*
   starting Caddy, otherwise the certificate request fails.
4. **Clone and configure.**
   ```sh
   git clone <repo-url> pareto && cd pareto/deploy
   cp .env.example .env
   $EDITOR .env        # SITE_ADDRESS=pareto.example.ch ; DATA_DIR=/srv/pareto (any path with ~10 GB free)
   sudo mkdir -p /srv/pareto && sudo chown "$USER" /srv/pareto
   ```
5. **First data build** (downloads ~1 GB, imports ~2 min; builds the images first):
   ```sh
   ./update-data.sh
   ```
   It ends with "stack not running yet" and the `current` symlink in place.
6. **Start.**
   ```sh
   docker compose up -d
   docker compose ps          # motis becomes healthy after ~1 min, then app, then caddy
   curl -s https://pareto.example.ch/api/health
   curl -s https://pareto.example.ch/api/health/services   # MOTIS and the others; more under "Health"
   ```
   Without a domain (`SITE_ADDRESS=localhost`) the site is at `https://localhost` with Caddy's local certificate.

If `docker compose up` complains that `.../current/motis` does not exist, step 5 has not completed:
that is intentional (compose will not invent an empty data directory).

## Updating the app

```sh
cd pareto && git pull
cd deploy && docker compose up -d --build app caddy
```
`app` is rebuilt (lockfile is respected: `pnpm install --frozen-lockfile`). To change the MOTIS
version, edit `MOTIS_VERSION` in `.env`, then `docker compose build motis data && ./update-data.sh`
(the index must be rebuilt with the new binary).

## Optional: the MOTIS fork (last trip home with a zone pass)

Off by default. The patched MOTIS (`tools/motis-fork`) can restrict a search to the route sections
a zone pass covers; the app then shows the last trip home by any line of the pass instead of the
last one by the morning's route. The image `ghcr.io/<owner>/pendular-motis:fork-latest` is built by
`.github/workflows/motis-fork-image.yml` (never on the VM: 25 minutes on 4 cores). To use it, add to `.env`:

```sh
COMPOSE_FILE=compose.yml:compose.motis-fork.yml
GHCR_OWNER=<github owner of the repository, lower case>
```

and run `docker compose up -d`. The overlay replaces the `motis` image, mounts
`tools/motis-fork/segments.csv` from the checkout (`SEGMENTS_FILE` to use another file) at the path
given in `MOTIS_SEGMENT_TAGS`, and sets `MOTIS_SEGMENT_FILTER=1` on `app`. Both must go together:
the filter with the release MOTIS makes every last-trip search fail (the app then falls back to
the route search, so nothing breaks, but nothing is gained either). The fork is the same MOTIS
version, so the imported data and `update-data.sh` are unchanged; a private image needs
`docker login ghcr.io` first. Regenerate the segment file after a new timetable year or a fare
data import (`pnpm tsx tools/motis-fork/export-segments.ts`, about 20 seconds, needs
`data/raw/gtfs.zip`) and recreate `motis`. Check the log line
`segments.csv: … rows, … route sections tagged` in `docker compose logs motis`.
This overlay has not been run on a VM yet (needs Docker Compose 2.24 or later for `!reset`).

## Optional: shared bikes

Off by default. With `SHAREDMOBILITY_CONTACT=<e-mail address>` in `.env`, `update-data.sh` adds the
national shared-mobility feed (sharedmobility.ch, see `data/motis/GBFS.md`) to each new release, and
the planner suggests shared bikes where a network exists (Geneva, Bern, Zürich). To enable it on the
release already running, without a new import:
```sh
set -a; . ./.env; set +a
MOTIS_CONFIG="$(realpath "$DATA_DIR/current")/motis/config.yml" bash ../data/scripts/enable-gbfs.sh
docker compose up -d --force-recreate --no-deps motis     # loads the feed in about 30 seconds
```

## Real time, occupancy, formation, prices (the `otd` service)

`otd` (`apps/otd-gateway`, see its comments and the main README, "Real time") is the only container
that talks to the opentransportdata.swiss API and holds its keys. Put them in `.env` (see
`.env.example`); each one left empty turns its part off, and nothing fails without them:

| Key | Gives | Used by |
| --- | --- | --- |
| `GTFS_RT_TOKEN` | delays, cancellations, added trips | MOTIS, every minute |
| `GTFS_SA_TOKEN` | service alerts (repaired: journey ids, stop places) | MOTIS, every minute |
| `FORMATION_SERVICE_TOKEN` | the train at the platform, today | Paths, when a connection is opened |
| `OJP_FARE_TOKEN` | prices (NOVA, also half fare and saver tickets) | Paths, after a search |
| none | occupancy forecast (93 days, SBB, BLS, SOB, THURBO, zb), downloaded once a day into the `otd_cache` volume | Paths, with every search |

What each release brings for it, written by `update-data.sh`: `trip-ids.tsv` (the SBB journey id
and days of each trip, `data/scripts/build-trip-ids.py`) and, in `motis/config.yml`, the real-time
addresses turned to `http://otd:8090/…` (the repository's file names `127.0.0.1:8090`, as on a
workstation). `otd` is recreated with `motis` and `app`. A release built before this change has
neither: MOTIS then asks the old address and logs a failed fetch each minute, harmlessly, until
the next `./update-data.sh`.

Limits of the keys (free plan): 5 requests a minute for the feeds (`otd` asks at most every 30 s,
MOTIS gets the same copy), 50 a minute and 20 000 a day for formation and prices. `otd` keeps 40 a
minute and 18 000 a day for each (`FORMATION_PER_MINUTE`, `FARES_PER_MINUTE`… to change them), keeps
each train's formation for the day (asked again after 10 minutes) and each price for 6 hours, and
answers "none" rather than exceed them. The price service prices one trip per request: a search
showing 5 connections costs 5 requests the first time.

Check: `docker compose exec otd node -e "fetch('http://127.0.0.1:8090/status').then(r=>r.text()).then(console.log)"`
(the gateway's own notes), or from outside `/api/health/realtime` and `/api/health/sources` ("Health" below).
(what was fetched when, the budgets used), and in `docker compose logs motis` the lines
`GTFS-RT update stats for tag=…`.

## Optional: Prism (the reach of a work site, under `/prisme/`)

Off by default. Prism needs the time by car at rush hour, by bike and on foot from a site to
everywhere around it, which comes from Valhalla: a fifth container, the project's own image at a pinned version
(`ghcr.io/valhalla/valhalla`, `VALHALLA_VERSION`, 3.9.3). To turn it on, add to `.env`:

```sh
COMPOSE_FILE=compose.yml:compose.prisme.yml
# with the MOTIS fork: COMPOSE_FILE=compose.yml:compose.motis-fork.yml:compose.prisme.yml
```

then run `./update-data.sh` (before `docker compose up -d` the first time: the Valhalla
container does not start without its data). With the overlay the script also, in the new release:

1. builds Valhalla's road tiles from the same OSM extract as MOTIS, with the slope of every
   section (terrain heights: 0.5 GB downloaded once from Tilezen's public tiles and kept in
   `$DATA_DIR/elevation`), writes Pareto's rush-hour speeds onto every road section and packs
   the tiles into `valhalla/tiles.tar` (`data/scripts/build-valhalla.sh`, run inside the
   Valhalla image: about 6 minutes on 4 cores);
2. starts a throw-away Valhalla on them, prints six reference drives against typical times, and
   computes the drives to every car park into `prisme-drives.json` (one search of the road sections towards each car park: 5 to 10 minutes) and the
   walks to every stop, from the hectares and the car parks around it, into `prisme-walks.bin`
   (about 10 minutes, 50 MB);
3. recreates `valhalla` with the other containers when the new release is swapped in.

| | |
| --- | --- |
| Memory | valhalla: the car's answer is every road section reached within two hours, 200 to 300 MB a computation around a city. Over 30 computations across the country, half of them two at once, it held 1.9 to 2.0 GB of its own without growing, and 5.8 GB at the peak with the tiles mapped from the disk (2.2 GB, given back under pressure): limit 6 GB (`VALHALLA_MEM`). Matrices of thousands of places are what made it grow (7 GB in trials): neither the app nor the data update asks for one any more. app: 1.6 GB at the peak with two computations at once (the grid of inhabited hectares, the walks to the stops, the road sections being read, the last twelve results of up to 12 MB each), limit 3 GB (`APP_MEM`). MOTIS limit raised to 4 GB (`MOTIS_MEM`): a computation took it past 2 GB with two timetable years loaded. With otd (0.5 GB) the limits add up to 13.5 GB: the stack wants a **16 GB VM** |
| CPU | a result takes 7 to 19 seconds on 4 cores, the longest for a site in the middle of the country (the car search and its answer 6 to 18 of them, alongside about a hundred timetable searches by MOTIS); two are computed at once, the others wait, and two at once took 25 to 40 seconds each. `VALHALLA_THREADS` (2): each thread more adds to Valhalla's memory |
| Disk | 0.8 GB more per release |
| Data refresh | about 25 minutes longer; the tile build takes a few GB of memory for a few minutes (the swap file helps) |

Not checked on a server yet: the image and the script steps were written against the upstream
image's file list and tested piece by piece outside Docker (the tile script, the service files,
the drives script run from a bare tree). Watch the first `update-data.sh` run.

To have Prism at the root of a host of its own as well, point that name's DNS at the VM and add
`PRISME_ADDRESS=prism.example.ch` to `.env` (Caddy's third site, and `PRISME_HOST` of the app),
then `docker compose up -d --build app caddy`. A former host (Prism was called Prisme, at
`prisme.…`) goes to `PRISME_OLD_ADDRESS`: Caddy sends every address there on to the same one on
`PRISME_ADDRESS` (308). The image holds a second build of Prism for that
(`apps/prisme/dist-root`, base `/`); its API stays `/api/prisme/…`.

Prism's API (`/api/prisme/…`) keeps nothing on disk; an uploaded list of addresses is located
and forgotten.

## Optional: Paths (the trip planner under `/paths/`, or on a host of its own)

The app image builds and serves Paths with no further step (see the main README, "Paths"), at
`https://<SITE_ADDRESS>/paths/`. To have it at the root of a host of its own as well, point that
name's DNS at the VM and set in `.env`:

```
PATHS_ADDRESS=paths.example.ch        # Caddy's second site, and PATHS_HOST of the app
PARETO_URL=https://pareto.example.ch  # where its "compare annual prices" link goes
```

then `docker compose up -d --build app caddy`. The image holds a second build of Paths for that
(`apps/paths/dist-root`, base `/`, with the fonts, icons and map style); its API stays
`/api/paths/…`. On that host only, the browser may be asked for the position ("My position":
`geolocation=(self)`).

Its
build-time settings are build arguments of `Dockerfile.app` (`VITE_PATHS_BOUNDS`,
`VITE_PATHS_TICKET_URL`, `VITE_PATHS_PLAZA_URL`, `VITE_PATHS_RIDE_URL`, `VITE_PATHS_PLANNER_URL`); `PATHS_CLOCK`, `PATHS_BIKE_CARRIAGE` and `FLEX_PATH` are
environment variables of the `app` service.

Two things in `Caddyfile` are **not** changed and stay closed until you decide otherwise:

- **"My position"** under `/paths/` needs the browser's permission, which the header
  `Permissions-Policy "geolocation=()"` refuses on Pareto's host (it is allowed on
  `PATHS_ADDRESS`). To allow it there too, send `geolocation=(self)` for `/paths/*`.
- **The search box widget** (`/paths/<lang>/widget`) is made to be embedded, which
  `X-Frame-Options "DENY"` and `frame-ancestors 'none'` forbid. To allow it, drop
  `X-Frame-Options` and name the embedding sites in `frame-ancestors` for that page only.

A sketch, to adapt and check with `caddy validate` before use (it has not been run here); inside
`route`, directives apply in the order written, so the later ones win for their paths:

```
route {
	header {
		# … the headers as they are today …
	}
	@paths path /paths /paths/*
	header @paths Permissions-Policy "geolocation=(self), camera=(), microphone=()"
	@pathsWidget path_regexp ^/paths/(fr|de|it|en)/widget/?$
	header @pathsWidget {
		-X-Frame-Options
		# today's policy with only frame-ancestors changed
		Content-Security-Policy "… frame-ancestors https://www.example.ch https://partner.example; …"
	}
	reverse_proxy app:8787 {
		# … as today …
	}
}
```

Nothing else differs from Pareto: Paths uses the same base map (OpenFreeMap) and the same MOTIS.
Its API (`/api/paths/…`) keeps nothing; the site sends positions and trip ends in request bodies
and keeps the view after the `#` of the address, so the access log holds neither.

## Optional: Paths on other sites (`<paths-planner>`)

The app image also serves the embeddable planner (`apps/paths-embed`): the script at
`https://<host>/embed/paths-embed.js`, the configurator at `/embed/` and three example sites at
`/embed/examples/`. Any page can load the script (`Access-Control-Allow-Origin: *`), but the
planner's API answers another site only for a key listed in `.env`, from that key's addresses:

```
PATHS_EMBED_SITES=gletschblick=https://www.hotel-gletschblick.example; nordtal=https://nordtal.example,https://www.nordtal.example
PATHS_EMBED_PER_MINUTE=600           # requests a minute per key, all its visitors together
PATHS_EMBED_PER_CLIENT=40            # requests a minute per visitor of a key (by address)
```

A visitor uses about 10 requests a minute while searching (a search, its prices, a suggestion
per pause in typing), so 600 serves some 60 people searching at once. The key is public (it is in
the page): the budget per visitor, by the address Caddy saw (last entry of `X-Forwarded-For`),
keeps one client from using up a site's budget. `key=*` lets a key work from any address (for
trying it out). Pages of Pareto's and Paths' own
hosts need no key. Every preflight is answered, so an unknown key or address gets a `403` the page can read, a key over its budget `429` with
`Retry-After`; the widget then shows "Trips cannot be shown on this site yet" and says why in the
browser console. Apply with `docker compose up -d app`.

Caddy's own Content-Security-Policy covers only the configurator and the examples on our host
and is not changed. What the partner's page must allow is in `apps/paths-embed/README.md`.

## Optional: usage statistics (Umami)

Counts the pages opened and what is done on the three sites, to see that the tools are used and
how. [Umami](https://umami.is) (open source) runs here with its own Postgres: nothing goes to a
third party, there is no cookie and nothing is stored in the browser.

```sh
cd deploy
# .env: STATS_ADDRESS=stats.example.ch   (DNS to this VM), then:
./setup-stats.sh
docker compose up -d --build app caddy    # the sites that send, and Caddy's new routes
```

`setup-stats.sh` writes the secrets to `.env` (`UMAMI_APP_SECRET`, `UMAMI_DB_PASSWORD`,
`UMAMI_ADMIN_PASSWORD`, and `COMPOSE_PROFILES=stats` so that the two services start with the
others from then on), starts `umami` and `umami-db`, gives the dashboard's `admin` a password of
its own in place of Umami's well-known first one, and creates the three sites (Pareto, Paths,
Prism). It can be run again. The dashboard is `https://<STATS_ADDRESS>/`, user `admin`, password
`UMAMI_ADMIN_PASSWORD` of `.env`. Memory: about 200 MB for Umami and 40 MB for Postgres at rest
(limits 768 MB and 512 MB).

How it works: a page posts to `/_s/api/send` on its own host, and Caddy hands that to Umami
(`Caddyfile`), so the pages' content security policy stays `'self'`. Without the `stats` profile
that address answers 502 and the page stops sending after the first try. The sender is
`apps/web/src/lib/track.ts`, used by the four sites; it replaces Umami's own script, which would
send the address of the page with the places in it. A visit is held together by a hash of the
visitor's address and browser that Umami computes and changes every month; the address itself is
not kept.

What is sent: the path of the page (never its query or what follows `#`), the language and
screen size of the browser, the site a visitor came from (without its query), and these events.
None holds a place, coordinates, a stop, a date or anything typed, except Prism's `field`: the
site analysed is a work site, no private matter, and where there is interest is worth knowing:

| Site | Event | With |
|---|---|---|
| Pareto, both versions | `compare` | days a week, weekend or not, arrival window, age group, half fare, class, Vaud resident, car cost basis, found or failed, the wait as a range, number of options, kind of the cheapest and of the fastest; redesign: what asked for it (search, setting, link) |
| | `option_open` | kind of the way opened, the sort order |
| | `sort`, `tab`, `lang`, `example` | what was chosen (an example by its label) |
| Pareto | `timetable_open`, `timetable` | direction, within zones or route, connections found |
| | `departure_pick`, `show_on_map` | kind of the way shown |
| Pareto redesign | `to_classic` | |
| Paths | `plan_search` | now, leaving or arriving; the options that differ from the usual ones (`c1.slow.no-boat`); connections found |
| | `place_select`, `plan_start` | kind of place and how it was chosen; which end |
| | `trip_open`, `run_open` | changes, minutes, direct or not; mode of the vehicle |
| | `locate` | what "My position" was for, given or refused |
| | `share`, `ticket_click`, `ticket_click_list` (Book on a row of the list), `pareto_open`, `lang`, `widget_search` | how it was shared; the language; which ends the embedded box had |
| Prism | `field` | the site: its name as chosen or typed, its kind (address, stop, place, point) and its place to about 100 m (`46.517,6.629`); direction, kind of day, window, from the form or a link, found or failed (and why), the wait as a range, fare zones or not, commuters counted or not, number of car parks |
| | `field_cancel` | the wait as a range |
| | `layer`, `weight` | the layer shown, the people counted |
| | `view` | the control moved and its value once it rests (minutes, changes, frequency, bike on or off) |
| | `select` | the chart or car-park list a selection was made in |
| | `own_data` | size of the list and share not found, as ranges |
| | `edit_setup`, `lang` | |

Where a search is about (a municipality) is left out for now: it needs a floor under which a
small municipality is not named.

Paths' events are also announced on the page for a hosting site to count (`paths:track`, root
README, "Counting use").

## Weekly data refresh

`./update-data.sh` builds into `$DATA_DIR/releases/<timestamp>.partial`, then verifies: `parking.json`
parses and has sites, MOTIS files exist, and a throw-away MOTIS container loads the new index and
geocodes "Lausanne". Only then does it rename the directory, flip the `current` symlink, and recreate
`motis` and `app` (about a minute of downtime for routing; recreate, not restart, because the bind
mount is resolved when the container is created). If the recreated services are not healthy, it flips
back to the previous release. Any earlier failure deletes the partial directory; running data is never
touched. Two releases are kept (`KEEP_RELEASES`).

### The pipeline's page

Every run, good or not, is written down in `$DATA_DIR/pipeline/runs/<timestamp>` and shown at
`https://<site>/pipeline/` (a static page, `deploy/pipeline`, served by Caddy): the runs, the
release served now, and for each run its stages in order (images, timetables, streets, parking,
MOTIS, journey ids, and with Prism Valhalla, the drives and the walks, then the release put
together, the test and the swap), each with when it ran and how long, what it made and what it
printed. A run can be followed while it goes; a failed stage shows the end of its log.

| File of a run | What it holds |
|---|---|
| `events.jsonl` | one line per thing that happened: a stage started, what it made, how it ended |
| `logs/<stage>.txt` | what the stage printed; for MOTIS also the logs it writes of each part of its import, and after a rollback the last lines of each service |
| `summary.json` | its line in the list (`runs.json`, beside the page) |

What a stage made is read by `data/scripts/pipeline-facts.py`: each file with its size, date and
SHA-256, and counts (the tables of each timetable, the parts of MOTIS's data, Valhalla's tiles by
level, car parks, walks). A new number there shows on the page without changing it.

The page is public, like the sites. Before anything printed reaches a log, the values of `.env`
whose names say key, token, secret, password or contact are replaced by `***`, and so is any
e-mail address. The last 60 runs are kept (`KEEP_RUNS`); they outlive the releases they made.

`docker compose up -d caddy` once after this arrives, for Caddy to see the directory. Started
before the first run, Docker makes `$DATA_DIR/pipeline` as root: the update then takes it back
by itself.

Check it by hand once: `./update-data.sh` then `docker compose ps`.

Schedule (not installed automatically). systemd, `/etc/systemd/system/pareto-data.service`:
```ini
[Unit]
Description=Pareto data refresh
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=pareto            # a user in the docker group
ExecStart=/home/pareto/pareto/deploy/update-data.sh
TimeoutStartSec=2h
```
and `/etc/systemd/system/pareto-data.timer`:
```ini
[Unit]
Description=Weekly Pareto data refresh

[Timer]
OnCalendar=Tue *-*-* 04:30:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
```
`sudo systemctl daemon-reload && sudo systemctl enable --now pareto-data.timer`.
Cron alternative: `30 4 * * 2 /home/pareto/pareto/deploy/update-data.sh >> /var/log/pareto-data.log 2>&1`.

Note the timetable years in `data/motis/config.yml` (`first_day`, `num_days`, and the datasets):
around the change of timetable in December the ending year is loaded next to the new one (see
"Two timetable years side by side" in the main README). When the old year is over, remove its
dataset from the config; when a new year is published, update the `GTFS_URL` default in
`data/scripts/fetch.sh` (or set `GTFS_URL` in `.env`; `GTFS_PREVIOUS_URL`, `OSM_URL` and
`PARKING_URL` work the same way). After pulling a change of `deploy/Dockerfile.data` or of the
memory limit in `compose.yml`, `./update-data.sh` rebuilds the data image and recreates `motis`.

## Backups

Nothing personal is stored: the app keeps no database, no sessions, no logs of requests beyond the
container stdout (Caddy access log, rotated by Docker at 3 x 10 MB). Everything is reproducible from
the repository plus `update-data.sh`. The one exception is the usage statistics, when they are on:
their counts live in the `umami_db` volume, and are lost with it.

Worth keeping (all small): your `deploy/.env`, and the Caddy `caddy_data` volume (TLS account and
certificates; losing it only means re-issuing, but Let's Encrypt has rate limits):
```sh
docker run --rm -v pareto_caddy_data:/d -v "$PWD":/b alpine tar czf /b/caddy_data.tgz -C /d .
```
With the usage statistics on, their database too (the secrets it goes with are in `.env`):
```sh
docker compose exec -T umami-db pg_dump -U umami umami | gzip > umami.sql.gz
```
Not worth backing up: `$DATA_DIR/releases` (rebuilt in ~10 minutes). Take a VM snapshot before
big changes if you like.

## Operations

```sh
docker compose logs -f app            # also: motis, caddy
docker compose ps
docker compose restart app            # does NOT pick up new data; use update-data.sh
```

### Health

How the installation is doing, one address per question (`apps/api/src/health.ts`). They are
public, like the rest of `/api/`, so that a monitor on another machine can read them; none gives
a key, an address of a person or a path of the machine. Every answer has `ok`.

| Address | Says | `ok` is false when |
|---|---|---|
| `/api/health` | the app answers (what the container's own check asks; asks nothing else) | never |
| `/api/health/services` | MOTIS, the otd gateway, Valhalla (with Prism): up or down, how fast, the app's memory and start | MOTIS or Valhalla is down: the answer is then **503**. The gateway down is listed in `down` only: the sites work without real time |
| `/api/health/data` | the release (`release.json`: its name, the timetables' versions and days, written by `update-data.sh`), the days MOTIS can plan on and how many are left (`timetable.daysLeft`), each file of the release with its date and size (with Prism: the road tiles, the drives to the car parks and the walks to the stops, and that these fit the hectares), each dataset of the image with its year or date | a file or dataset is missing or does not fit, or the timetable has no day left |
| `/api/health/realtime` | each feed: when it was fetched (`ageS`), how much it holds, whether and when MOTIS last took it (`takenByMotis`, `takenAgoS`, by timetable year); what MOTIS shows (`motis`: of the next 40 departures at Zürich HB, how many carry real time); the shared-mobility feed (`sharedMobility.providers`) | a feed with a key is older than 5 minutes or was never fetched, or the gateway is down |
| `/api/health/sources` | train formation, prices (OJP Fare), occupancy forecast: calls, answers, errors, the last of each and when, the last 20 outcomes, what the key's budget has left | a source is `failing` (its last calls all failed), or the forecast is missing or does not cover today |

`/sources` makes no call to opentransportdata.swiss: the gateway notes how the calls made for
travellers went (`apps/otd-gateway/src/calls.ts`) and this reads its notes, so a source nobody
used since the gateway started is `idle`, not checked. A status there is `off` (no key), `idle`,
`ok` (the last call was answered, even with "nothing for this train"), `unsteady` (the last one
failed, others of the last five did not) or `failing`. The other addresses ask MOTIS, the gateway
and Valhalla, at most once every 10 seconds each (once a minute for MOTIS's departures and
shared mobility, and for the files), however often they are read.

MOTIS does not say when it last took real time or shared mobility, so `/realtime` shows it from
both sides: that MOTIS asked the gateway (it does once a minute per timetable year) and that
departures carry real time. At night none may (`motis.status: "none"`) while the feeds are fine.
`HEALTH_RT_STOP` names another station to look at.

A status page that reads these addresses from another machine, with alerts, is in
`deploy/status/` (Gatus): see its README. `update-data.sh` tells it how each update went
(`STATUS_PUSH_URL` and `STATUS_PUSH_TOKEN` in `.env`).
