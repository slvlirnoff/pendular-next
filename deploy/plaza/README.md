# The Plaza demo on the Pareto VM

Plaza, the webshop of the on-demand demonstration (trains and mybuxi shuttles in one booking), with its
admin, its mock partners and a Paths that plans the shuttles, next to the Pareto stack (`deploy/compose.yml`,
project `pareto`) on the same VM, as a compose project of its own (`plaza`). Four hosts: the shop's, with
the admin, the mocks and Paths in folders; Pocket's; and one per Perron.

| Path on `PLAZA_ADDRESS` (plaza-demo.pathworkstech.ch) | Service | What |
| --- | --- | --- |
| `/` and `/api/*` | `plaza-web`, `plaza-api` | the shop (apps/plaza) and its API (apps/plaza-api) |
| `/admin/` and `/admin/api/*` | `plaza-web`, `plaza-admin-api` | the admin (apps/plaza-admin, apps/plaza-admin-api) |
| `/partners/{hub,swisspass,stripe,smapi,ondemand}/` | `plaza-partners` | the mocks and their consoles (apps/partners) |
| `/perron/mybuxi*`, `/pocket*` | `plaza-web` | redirects to the hosts below |
| `/paths/`, `/api/paths/*`, `/embed/` (+ `/fonts/`, `/icons/`, `/map/`) | `plaza-paths`, `plaza-motis` | Paths with the on-demand zones, on a MOTIS of its own |
| `/paths/health/*` | `plaza-paths` | its `/api/health/*` (MOTIS, data release), for the status page |
| `/_s/api/send` | Pareto's `umami` | usage statistics (site "Plaza demo"; Paths' pages count for "Paths") |

| Other host | Service | What |
| --- | --- | --- |
| `POCKET_ADDRESS` (pocket-demo.pathworkstech.ch) | `plaza-web`, `plaza-api` | Pocket, the traveller's wallet (the `/pocket/` page of the shop's build) and only `/api/pocket/*`; its own SwissPass client `pocket-demo`, its own session |
| `PERRON_SMAPI_ADDRESS` (smapi.perron-demo.pathworkstech.ch) | `plaza-perron` :8811 | SBB's Perron: ticket links and health only |
| `PERRON_MYBUXI_ADDRESS` (mybuxi.perron-demo.pathworkstech.ch) | `plaza-perron` :8812 | mybuxi's Perron: the provider portal (`/portal`), ticket links, health |

The mybuxi portal is the operator's own, on the hosted demo too (Cyprien 18.12, PR 288): anyone who opens it sees every
visitor's riders (names, SwissPass numbers) and can cancel any booking, run or van. The full ticket records stay behind the
Perron keys (`/portal/tickets.json` is gone).

The Perrons' records, the travellers' spaces, their OSDM proxy and webhooks, and Pocket's change nudges
(`/api/pocket/webhooks/*`) stay on the compose network. No CORS: each host proxies its own `/api`.

`plaza-db` (Postgres) is shared by the two APIs; `plaza-mailpit` holds the e-mails Plaza sends and is not
published (the panel shows a basket's own). Pareto's Caddy terminates TLS for the host and hands it to
`plaza-web:80` over Pareto's network (`pareto_default`), as for Pendular (`deploy/pendular`). `plaza-motis`,
`plaza-paths` and `plaza-partners` are on that network too: real time and prices come from Pareto's `otd` service
(the SBB mock prices trains from OJP Fare through it, `OTD_FARES_URL`, with the T601 table where it gives no price). Paths'
MOTIS is Plaza's own, so nothing here touches Paths in production.

A production Plaza would rather put the shop, the admin and Paths on hosts of their own, with the real
partners instead of the mocks.

## First setup

```sh
git clone https://github.com/slvlirnoff/pendular-next.git ~/plaza && cd ~/plaza && git checkout plaza/main
cd deploy/plaza
for k in PLAZA_DB_PASSWORD PLAZA_DEMO_ADMIN_TOKEN PLAZA_ADMIN_SECRET; do echo "$k=$(openssl rand -hex 24)"; done > .env
printf 'PLAZA_ADDRESS=plaza-demo.pathworkstech.ch\nPOCKET_ADDRESS=pocket-demo.pathworkstech.ch\nPERRON_SMAPI_ADDRESS=smapi.perron-demo.pathworkstech.ch\nPERRON_MYBUXI_ADDRESS=mybuxi.perron-demo.pathworkstech.ch\nPLAZA_DATA_DIR=/srv/plaza\n' >> .env && chmod 600 .env
sudo mkdir -p /srv/plaza && sudo chown "$(id -u):$(id -g)" /srv/plaza
./update-data.sh            # Paths' data: MOTIS with the on-demand zones (about 20 min, see below).
                            # This one, in deploy/plaza. NEVER ../update-data.sh: that is Pareto's and
                            # recreates Pareto's MOTIS and app (Paths in production).
docker compose up -d --build
```

### Pareto's Caddy

This branch's `deploy/Caddyfile` has one block for the four hosts (`PLAZA_ADDRESS`, `POCKET_ADDRESS`,
`PERRON_SMAPI_ADDRESS`, `PERRON_MYBUXI_ADDRESS`), and its `deploy/compose.yml` passes them to Caddy.
DNS must point the hosts at the VM before Caddy asks for the certificates (done 17.12.2026 for all four).

> **Warning (16.12.2026):** the checkout Pareto's stack runs from (`~/pareto`) is on another branch: its
> `Caddyfile` has neither the Plaza block nor the Pendular one, and its `compose.yml` passes neither
> `PLAZA_ADDRESS` nor the Pendular hosts to Caddy (`PLAZA_ADDRESS` is in `~/pareto/deploy/.env` already, unused
> until then). Both hosts live only in the running Caddy, loaded as below. **A recreate of Pareto's Caddy from
> `~/pareto` (`docker compose up -d caddy`, a `--build` of the stack, a change of its compose file) drops
> plaza-demo and both Pendular hosts.** After one, compare and load again:
> `diff ~/pareto/deploy/Caddyfile ~/plaza/deploy/Caddyfile`, then the two commands below. The durable fix,
> still open: bring the Plaza and Pendular blocks and their variables into the branch `~/pareto` runs.

Load it into the running Caddy without a recreate (as in `deploy/pendular/README.md`; name every host the
file uses that the container's environment does not have yet):

```sh
docker cp ~/plaza/deploy/Caddyfile pareto-caddy-1:/etc/caddy/Caddyfile.next
docker exec -e PLAZA_ADDRESS=plaza-demo.pathworkstech.ch -e POCKET_ADDRESS=pocket-demo.pathworkstech.ch \
  -e PERRON_SMAPI_ADDRESS=smapi.perron-demo.pathworkstech.ch -e PERRON_MYBUXI_ADDRESS=mybuxi.perron-demo.pathworkstech.ch \
  -e PENDULAR_ADDRESS=pendular.pathworkstech.ch \
  -e PENDULAR_DEMO_ADDRESS=pendular-demo.pathworkstech.ch \
  pareto-caddy-1 caddy reload --config /etc/caddy/Caddyfile.next --adapter caddyfile
```

### Usage statistics

The site "Plaza demo" is in `deploy/stats-sites.mjs` (`PLAZA_DEMO_DOMAIN` from `PLAZA_ADDRESS` in
`setup-stats.sh`). The shop counts its pages (`apps/plaza/src/track.ts`): the kind of page only (`/basket/:id`,
`/order/:id`, no query), never a basket or order id, a name or an e-mail. The admin is not counted.
`PLAZA_STATS_WEBSITE=` (empty) in `.env` builds a shop that counts nothing.

## Update

```sh
cd ~/plaza && git pull --ff-only && cd deploy/plaza && docker compose up -d --build
```

## Paths' data

`update-data.sh` here builds a release into `$PLAZA_DATA_DIR/releases/<stamp>` (GTFS 2027, OSM, the national
GTFS-Flex feed, station parking; `motis-config.yml`: one timetable year and the `flex` dataset), checks it with
a throw-away MOTIS, flips `current` and recreates `plaza-motis` and `plaza-paths` (rolled back if they are not
healthy). Never run `deploy/update-data.sh` for Plaza: it is Pareto's and recreates Pareto's MOTIS and app.
The import runs with `--memory ${PLAZA_IMPORT_MEM:-6g}` so that it cannot crowd the services. A release
built elsewhere (e.g. a workstation, `REUSE_RAW=<data/raw>` to skip the downloads) can be copied to
`/srv/plaza/releases/` and linked as `current`.

Timetable year: `motis-config.yml` (`first_day`, one year) and `data/scripts/fetch.sh` (the GTFS permalink of
the year) name 2027. For 2028, change both when the new timetable is published (December), then run
`update-data.sh`; the status line "Plaza data release" warns 21 days before the year ends.

## Memory

`plaza-motis` ~1.5 GB (one timetable year, limit 3 GB), `plaza-paths` ~300 MB, the APIs and the mocks
~100-200 MB each, Postgres and Mailpit a few tens. Some 2.5 GB in all.

## Mailpit, and resetting the demo

The whole inbox (every visitor's e-mails) only through a tunnel:
`docker compose exec plaza-mailpit wget -qO- http://127.0.0.1:8025/mail/api/v1/messages | head`.
A full reset of the shop, the mocks and Mailpit: `POST /api/demo/reset` with `X-Demo-Admin: $PLAZA_DEMO_ADMIN_TOKEN`.

## Local test

`compose.local.yml` publishes `plaza-web` on :8095 without Pareto's Caddy:

```sh
docker network create pareto_default   # once, without a Pareto stack on the machine
printf 'PLAZA_ADDRESS=plaza-demo.localhost\nPLAZA_PUBLIC_URL=http://plaza-demo.localhost:8095\nPOCKET_PUBLIC_URL=http://pocket-demo.localhost:8095\nPERRON_SMAPI_PUBLIC_URL=http://smapi.perron-demo.localhost:8095\nPERRON_MYBUXI_PUBLIC_URL=http://mybuxi.perron-demo.localhost:8095\nPLAZA_SECURE_COOKIES=0\nPLAZA_OTD_URL=\n' >> .env
docker compose -f compose.yml -f compose.local.yml up -d --build
```
