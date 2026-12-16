# @pareto/parking

Pure TS, no React. Read `src/contract/README.md` first.

- `src/types.ts` domain types · `src/fixtures.ts` data/demo file formats (contract: change via `contract:` PR)
- `src/contract/` routes, DTOs, typed client (the browser mock `fixtureApi.ts` was dropped on 15 Dec 2026, MK)
- `src/process.ts` engine entry points; `src/engine/` rounds/tiers, rules, processes, ledger, occupancy; `contextFromFixtures()` in `engine/fixtureContext.ts`
- `src/engine/spaces.ts` (K1): which space. Pool features (`featuresOf`, older reducedMobility/ev pools read as features), `roundCarParkIds` (site rounds), `tierPurposes` (tiers name purposes, not pool ids), `slotsOf`, `needsOf`/`reducedMobilityOf` (per `CompanyConfig.reducedMobility.source`), `featuredFree` (daily: unused or released EV/accessible spaces, per `unusedGoesTo`), `spareFree` + `opensToDaily` (whole pools open to the daily round: yearly/carpool by default, reserve/visitor when `openToDaily`), kept spaces (`SpaceSlot.keptFor`: accessible, EV when not `general`, motorbike never a car), `seedForRound`. round.ts: tiers decide who, then `assignYearly`/`assignDaily` fill `Placement.assigned` and `RoundResult.assignment`; ties = seeded lottery, `withTieBreak` adds seniority when the company says so
- `src/engine/routing.ts` (R2): `routeOf(offer, request?)` says where a request goes (round, instant, spot check, desk checks first, desk review, partners); API submit (`runRoute`), fixAddress (`backToRound`), the mock and the employee app all use it
- `src/insights/` finders, carpool crews, shuttles, modal split, Scope 3 rows (A9/A10)
- `src/report/` exports and report (T10): `xlsx.ts` writer (no formulas, quote-prefix on risky text), `workbooks.ts` (access, payroll, Scope 3), `data.ts` report figures; `pdf.ts` the 12-section PDF (pdfkit, node only: `@pareto/parking/report/pdf`)
- `src/engine/dates.ts` plain date arithmetic (`addDays`, `toMin`, `lastOfMonth`…), exported as `@pareto/parking/dates`: the API, the apps and data/demo use it, do not copy it
- `src/node/` node-only helpers (`loadFixtures`)
- Tests: `test/` (`engine/`, `contract`, `insights`, `synth` checks synthetic files match `data/demo/synth.ts`)
  `pnpm vitest run packages/parking` · typecheck `tsc -p packages/parking`
