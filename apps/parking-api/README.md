# Parking API (`@pareto/parking-api`, :8789)

Every route of `packages/parking/src/contract` on a store. Hono, no Node API outside
`src/server.ts` and `src/store/postgres.ts`, so the same app also bundles for the browser.

```sh
pnpm dev:parking-api                     # memory store, seeded from data/demo
PARKING_DATABASE_URL=postgres://parking:parking@localhost:5432/parking pnpm dev:parking-api
```

| Piece | File | What |
|---|---|---|
| State | `src/state.ts` | Every collection in memory, indexed; tracks each request's writes |
| Stores | `src/store/` | `memoryStore()` (default, nothing kept across restarts) and `postgresStore(url)`: schema `parking`, one table per collection (id, employee_id, jsonb), migrations in `parking.migrations` at start |
| Seed | `src/seed.ts` | data/demo + a year of history: the published 2026 round, releases, bookings and visitors on every working day from January to November (Vaud holidays closed), subsidies month by month, three appeals. Deterministic |
| Sources | `src/sources.ts` | `Geocoder` and `CommuteSource` interfaces with recorded implementations (offline); W1 adds live ones |
| Engine | `src/domain/engine.ts` | Thin wrapper over W2's engine in packages/parking (processes, rounds, ledger, occupancy) plus the daily capacity helpers. The insights, finders, modal split and Scope 3 routes call W7's `packages/parking/src/insights` directly |
| Service | `src/service.ts` | Who is calling, applying process results (ending what a new grant replaces), daily rounds, run and publish, the demo clock |
| Routes | `src/routes/` | One file per screen group, typed from `Api` |

## Demo identity and rights

`X-Demo-User` names a desk user or an employee. Desk screens refuse employees (403); desk
changes need the mobility manager (HR and finance are read only, 403; no header, 401). `/api/me`
routes need an employee (401). An employee may read their own `/api/employees/:id`, trips and
Pareto comparison.

## Demo clock

`POST /api/demo/clock { now }` moves time. Daily rounds whose time passed run and publish (one per
working day and car park with an occasional pool, at `dailyRoundAt` the working day before);
open yearly rounds whose time passed run (the desk publishes). An open daily round for the next
working day always exists. `POST /api/demo/reset` goes back to the seed (and empties Postgres
back to it).

## Tests

`pnpm test` runs the API tests. The Postgres test runs when
`PARKING_TEST_DATABASE_URL` is set; it drops and rebuilds the `parking` schema of that database.
