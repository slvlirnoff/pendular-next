#!/usr/bin/env bash
# Turns the usage statistics on (README, "Usage statistics"): writes their secrets to .env,
# starts Umami and its database, gives the dashboard's "admin" a password of its own and creates
# the sites (Pareto, Paths, Prism, Pendular and its demo, the Plaza demo). Safe to run again: it only adds what is missing, and brings
# the name and domain of a site up to date.
#   ./setup-stats.sh
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "no .env here: copy .env.example first" >&2; exit 1; }

# The value of a variable of .env ('' when absent or commented out).
env_of() { sed -n "s/^$1=//p" .env | tail -n 1; }
secret() { openssl rand -hex "$1"; }
add() { printf '%s=%s\n' "$1" "$2" >> .env; echo ".env: $1 added"; }

if [ -z "$(env_of UMAMI_APP_SECRET)" ]; then
  [ -n "$(tail -c 1 .env)" ] && echo >> .env
  printf '\n# Usage statistics (written by setup-stats.sh): keep them, the database is tied to them.\n' >> .env
  add UMAMI_APP_SECRET "$(secret 32)"
fi
[ -n "$(env_of UMAMI_DB_PASSWORD)" ] || add UMAMI_DB_PASSWORD "$(secret 16)"
NEW_ADMIN=0
if [ -z "$(env_of UMAMI_ADMIN_PASSWORD)" ]; then
  add UMAMI_ADMIN_PASSWORD "$(secret 12)"
  NEW_ADMIN=1
fi

# The services start with the others from now on (docker compose up -d).
PROFILES="$(env_of COMPOSE_PROFILES)"
case ",$PROFILES," in
  *,stats,*) ;;
  ,,) add COMPOSE_PROFILES stats ;;
  *) echo "COMPOSE_PROFILES is set in .env without 'stats': add it there (COMPOSE_PROFILES=$PROFILES,stats)" >&2; exit 1 ;;
esac

docker compose --profile stats up -d --wait umami-db umami

docker compose --profile stats exec -T \
  -e ADMIN_PASSWORD="$(env_of UMAMI_ADMIN_PASSWORD)" \
  -e SITE_DOMAIN="$(env_of SITE_ADDRESS)" \
  -e PATHS_DOMAIN="$(env_of PATHS_ADDRESS)" \
  -e PRISME_DOMAIN="$(env_of PRISME_ADDRESS)" \
  -e PENDULAR_DOMAIN="$(env_of PENDULAR_ADDRESS)" \
  -e PENDULAR_DEMO_DOMAIN="$(env_of PENDULAR_DEMO_ADDRESS)" \
  -e PLAZA_DEMO_DOMAIN="$(env_of PLAZA_ADDRESS)" \
  umami node --input-type=module - < stats-sites.mjs

# Caddy reads STATS_ADDRESS when it starts.
docker compose up -d caddy

STATS="$(env_of STATS_ADDRESS)"
echo
echo "Dashboard: https://${STATS:-stats.localhost}/  (user admin, password: UMAMI_ADMIN_PASSWORD in .env)"
[ "$NEW_ADMIN" = 1 ] && echo "The password was created just now; change it in the dashboard if you like, and then in .env too."
[ -n "$STATS" ] || echo "STATS_ADDRESS is not set in .env: the dashboard only answers at stats.localhost on this machine."
