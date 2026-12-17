#!/usr/bin/env bash
# Plaza demo partners: hub :8800 (Behind the scenes panel), SwissPass :8801, Stripe :8802, SBB SMAPI :8803,
# myBuxi on-demand :8804, the Perrons in front of SBB (:8811) and myBuxi (:8812, portal /portal), and Mailpit (SMTP 1025, inbox http://localhost:8025) when it can be started:
# a mailpit binary on PATH, else Docker (axllent/mailpit). Without Mailpit the Email tab stays empty.
# See apps/partners/README.md.
set -uo pipefail
cd "$(dirname "$0")/.."
LOG="${PARETO_LOG_DIR:-/tmp/pareto-logs}"; mkdir -p "$LOG"
up() { curl -sf -m 2 "$1" >/dev/null 2>&1; }

if ! up http://127.0.0.1:8025/api/v1/info; then
  if command -v mailpit >/dev/null; then
    nohup mailpit --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025 --max 500 > "$LOG/mailpit.log" 2>&1 </dev/null &
  elif command -v docker >/dev/null && docker info >/dev/null 2>&1; then
    docker rm -f plaza-mailpit >/dev/null 2>&1
    docker run -d --name plaza-mailpit -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit:v1.27 >/dev/null \
      || echo "Mailpit did not start (docker)"
  else
    echo "No Mailpit: install it (https://mailpit.axllent.org) or Docker to see Plaza's e-mails."
  fi
fi

trap 'kill 0' EXIT
pnpm --filter @pareto/perron dev &
pnpm --filter @pareto/partners dev &
wait
