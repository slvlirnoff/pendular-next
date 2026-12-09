# @pareto/parking

Pure TS, no React. Read `src/contract/README.md` first.

- `src/types.ts` domain types · `src/fixtures.ts` data/demo file formats (contract: change via `contract:` PR)
- `src/contract/` routes, DTOs, typed client, `fixtureApi.ts` (mock mode answers from fixtures)
- `src/process.ts` engine entry points; `src/engine/` rounds/tiers, rules, processes, ledger, occupancy; `contextFromFixtures()` in `engine/fixtureContext.ts`
- `src/insights/` finders, carpool crews, shuttles, modal split, Scope 3 rows (A9/A10)
- `src/node/` node-only helpers (`loadFixtures`)
- Tests: `test/` (`engine/`, `contract`, `insights` with snapshot, `synth` checks synthetic files match `data/demo/synth.ts`)
  `pnpm vitest run packages/parking` · snapshot: add `-u` · typecheck `tsc -p packages/parking`
