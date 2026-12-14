# Pendular on the Pareto VM

Two instances of Pendular, the corporate mobility tool, next to the Pareto stack (`deploy/compose.yml`,
project `pareto`) on the same VM, as a compose project of its own (`pendular`):

| Host | Service | What |
| --- | --- | --- |
| `PENDULAR_ADDRESS` (pendular.pathworkstech.ch) | `pendular-api` + `pendular-db` | the real instance: `PARKING_MODE=production`, normal sign-in, Postgres, nightly backups |
| `PENDULAR_DEMO_ADDRESS` (pendular-demo.pathworkstech.ch) | `pendular-demo-api` | the demo: world-sim state in memory, reset every night at 03:00 UTC |

Both are served by `pendular-web` (employee app at `/`, desk at `/desk/`, API at `/api/`), which picks the
instance by host. Pareto's Caddy terminates TLS for both hosts and hands them to `pendular-web:80` over
Pareto's network (`pareto_default`); that is the only link between the two projects.

## First setup

```sh
git clone https://github.com/slvlirnoff/pendular-next.git ~/pendular && cd ~/pendular && git checkout parking/main
cd deploy/pendular && cp .env.example .env
for k in PENDULAR_DB_PASSWORD PENDULAR_SESSION_SECRET PENDULAR_ADMIN_TOKEN PENDULAR_AUDIT_KEY; do echo "$k=$(openssl rand -hex 32)"; done >> .env
sudo mkdir -p /srv/pendular/files /srv/pendular/backups && sudo chown -R 1000:1000 /srv/pendular
docker compose up -d --build
```

The demo alone (before the real instance is ready): `docker compose up -d --build pendular-web pendular-demo-api pendular-demo-reset`.

### Pareto's Caddy

`deploy/Caddyfile` has a block for the two hosts and `deploy/compose.yml` passes `PENDULAR_ADDRESS` and
`PENDULAR_DEMO_ADDRESS` to Caddy; set both in `deploy/.env`. They take effect the next time Caddy is
recreated (`docker compose up -d caddy`, a few seconds without the sites). Without a recreate, load them
into the running Caddy (no interruption; a `git pull` replaces the Caddyfile's inode, which the running
container's single-file mount does not see, hence the copy):

```sh
cd ~/pareto/deploy
docker cp Caddyfile pareto-caddy-1:/etc/caddy/Caddyfile.next
docker compose exec -e PENDULAR_ADDRESS=pendular.pathworkstech.ch -e PENDULAR_DEMO_ADDRESS=pendular-demo.pathworkstech.ch \
  caddy caddy reload --config /etc/caddy/Caddyfile.next --adapter caddyfile
```

### The company

The real instance starts empty. Create the company and its people once the API runs (idempotent; see
`apps/parking-api/PRODUCTION.md`); keep `company.json` out of git (e.g. `/srv/pendular/company.json`):

```sh
docker compose exec -T -e PARKING_ADMIN_TOKEN pendular-api node scripts/bootstrap.mjs /dev/stdin --links < /srv/pendular/company.json
```

## Update

```sh
cd ~/pendular && git pull --ff-only && cd deploy/pendular && docker compose up -d --build
```

## Backups

`pendular-backup` writes `/srv/pendular/backups/<date>/pendular.dump` (pg_dump, custom format) and
`files.tar.gz` (uploaded proof files) at 02:00 UTC and keeps 14 days; `/srv/pendular/backups/last-ok` is
touched after each good one. A backup now: `docker compose exec pendular-backup sh /backup.sh now`.

Off-site: `pendular-offsite` (profile `offsite`: `COMPOSE_PROFILES=offsite` in `.env`) copies the last three
days of backups at 03:00 UTC to `pendular/` in the Swift container `Backup` (Infomaniak Public Cloud) and removes
copies there older than 60 days (`offsite.sh`). Its credentials are the `OS_*` values of an OpenStack RC
file, written once as `offsite.env` (git-ignored, mode 600; single quotes keep a `$` in the password as it
is, so the password must not contain a single quote):

```sh
( set -a; . ~/.openstack-rc; umask 077; env | grep '^OS_' | sed "s/=\(.*\)/='\1'/" > offsite.env )
docker compose run --rm pendular-offsite now     # a copy now
```

Restore into a stopped API:

```sh
docker compose stop pendular-api
docker compose exec -T pendular-db pg_restore -U pendular -d pendular --clean --if-exists < /srv/pendular/backups/<date>/pendular.dump
tar -C /srv/pendular/files -xzf /srv/pendular/backups/<date>/files.tar.gz
docker compose start pendular-api
```

## Address register

`pendular-register` downloads swisstopo's official building address directory every day at 04:00 UTC
into `/srv/pendular/register/building-addresses.csv` (cantons `PENDULAR_REGISTER_CANTONS`, default
Romandie and Bern), which both APIs read for the address checks (`PARKING_REGISTER_FILE`) and reload
within the hour. An update now: `docker compose exec pendular-register python /register.py now`.

## Memory

`pendular-demo-api` holds the demo company in memory: about 1.6 GB after start, and each other demo company adds its own once opened (limit 5 GB). The real
instance is small (limit 1 GB). The VM has 15 GB, about 9.5 GB free with the Pareto stack.
