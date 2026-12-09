# @pareto/parking-me (:5178)

Employee app, Vite + React. Default user `E-0001`; switch with `?as=E-000x`.
- `src/screens/` E1 Home, E2 Commute, E3 Offers, E4 Book (and release), E5 Requests, E6 Survey
- Logic in `src/lib/` (home, calendar, commute, offers, survey; times shown in Europe/Zurich), tests in `test/`
- i18n `src/i18n.ts` (FR/EN/DE/IT, FR fallback)
- Never show another employee's name or data unless they opted in (carpool).
- `pnpm dev:parking-me` · tests `pnpm vitest run apps/parking-me` · `pnpm --filter @pareto/parking-me typecheck`
