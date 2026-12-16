# @pareto/parking-desk (:5177)

Mobility desk (admin), Vite + React, hash routes. Default user `desk-mobility` (Claire Dubois).
- `src/App.tsx` shell + nav · `src/screens/` A1 Dashboard (Inbox.tsx, `#inbox`; rows from `lib/todo.ts`, also the menu badges), A2 RequestDetail, A3 Rounds, A4 ParkingSetup, A5 Offers, A6 Employees, A11 CompanyConfig (C1), A12 Onboarding (T16, `#onboarding/<step>`)
- `src/reports/` A7 Occupancy, A8 Finance, A9 Insights (+ map), A10 ModalSplit, own dict `reports/i18n.ts`
- `src/lib/`, `src/components/` helpers · i18n `src/i18n.ts` + `src/i18n/w4-{fr,en,de,it}.ts`
- Data via `useRoute` / client from `@pareto/parking-ui`, always from the parking API (the browser mock `?mock=1` went on 15 Dec 2026); `?as=…`. "Employee view" opens :5178 with `?as=`.
- `pnpm dev:parking-desk` · tests `pnpm vitest run apps/parking-desk` · `pnpm --filter @pareto/parking-desk typecheck`
