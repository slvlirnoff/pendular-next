# @pareto/parking-me (:5178)

Employee app, Vite + React. Default user `E-0001`; switch with `?as=E-000x`.
- Four tabs + Me menu (N8, `src/lib/nav.tsx`: every address, old ones redirect): Today (`Home.tsx`, calendar `Book.tsx` at `#today/days`), Benefits (`Benefits.tsx`: Mine, Ask for = `Offers.tsx`, `Requests.tsx`, `Payments.tsx`), Commute (`Commute.tsx`, `Carpool.tsx`, `DayTrip.tsx`), Work trips (`trips/`, `Claims.tsx`), Me (`Me.tsx`: desk messages, Report a change, settings, survey, demo persona). A tab is a place; each action has one home, link to it with `to.*`, never spell an address
- Logic in `src/lib/` (home, calendar, commute, offers, survey; times shown in Europe/Zurich), tests in `test/`
- i18n `src/i18n.ts` (FR/EN/DE/IT, FR fallback)
- Never show another employee's name or data unless they opted in (carpool).
- `pnpm dev:parking-me` · tests `pnpm vitest run apps/parking-me` · `pnpm --filter @pareto/parking-me typecheck`
