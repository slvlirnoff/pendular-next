# @pareto/parking-api (:8789)

Hono server answering the contract routes (`packages/parking/src/contract/routes.ts`).
- `src/server.ts` start (env `PARKING_API_PORT`, `PARKING_API_HOST`, `PARKING_DEMO_DIR`, `PARKING_DATABASE_URL`)
- `src/app.ts` app · `src/routes/` desk, rounds, setup, employees, me, reports · `src/service.ts`, `src/state.ts` (seeding), `src/seed.ts`
- `src/domain/engine.ts` calls the engine in `@pareto/parking` · `src/store/` memory (default) and Postgres (schema `parking`)
- Audit log (A1/A2): `src/audit.ts` + the write loop in `app.ts`; every write's lines go to `store.apply` with it (`ChangeSet.audit`); Postgres schema `audit` is append-only; `PARKING_AUDIT_KEY` signs seals
- Production mode (`PARKING_MODE=production`, `PRODUCTION.md`): `src/production.ts` sits in front of the app (session cookie, SSO, admin bootstrap, demo routes 404), `src/auth.ts` (scrypt, HMAC session, OIDC; Node), credentials in `store.credentials` (Postgres migration 014). Tests `test/production.test.ts`.
- Usage statistics and status (`STATS.md`): `PARKING_STATS_WEBSITE` (Umami site, told the apps in `GET /api/health`), `GET /api/health/services` (store + live, public, for `deploy/status`). Sender and event list: `packages/parking-ui/src/stats.ts`.
- Identity: header `X-Demo-User`; `/api/me/*` answers for that employee. `POST /api/demo/reset` reseeds.
- Run alone: `pnpm dev:parking-api` · tests `pnpm vitest run apps/parking-api` (Postgres test skipped without `PARKING_DATABASE_URL`) · typecheck `tsc -p apps/parking-api`
- Saved data (T9): `src/saved.ts` answers trips / Pareto / commutes from the store, else the recorded fixtures, else the live source (`src/live.ts`, on when `PARKING_LIVE_API_URL` is set), and keeps live answers with `fetchedAt`. `refresh(svc, id)` fetches again (T8 calls it after an address change). Trip ends START/END become the home and the site (`nameTripEnds` in `@pareto/parking`).
- Tests that need "the API answering a request" without a server: `test/support/handler.ts` (`apiHandler(fx).handle({ method, url, headers, body })`, `apiFetch(fx)` for the typed client). The desk, employee and `packages/parking` tests use it too (the browser mock went on 15 Dec 2026, MK).
- Kept values (ST10c, 15 Dec): `Service.monthMemo` keeps a value per month (ledger lines, parking use day figures, the insights' light year copy) until a write touches that month (`MONTHS_OF` in `state.ts`: a write moves the months its document was and is about); with `persist` it is also saved in Postgres (`parking.kept`, migration 016), dropped by the writes of its months in their own transaction. A new report that reads a year should go through it; `test/kept-months.test.ts` compares with the whole-table result.
