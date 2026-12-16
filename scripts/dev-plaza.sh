#!/usr/bin/env bash
# Plaza webshop: API on :8791 and web on :5180. Run the partners (pnpm dev:partners: mocks on 8800-8804)
# and Mailpit (SMTP 1025, UI 8025) beside it; see apps/plaza-api/README.md.
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'kill 0' EXIT
pnpm --filter @pareto/plaza-api dev &
pnpm --filter @pareto/plaza-web dev &
wait
