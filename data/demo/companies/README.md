# Other demo companies

Demo SA lives in `data/demo`. The other companies on the demo server live here, one folder each. The API
loads every `<id>/state.json.gz` (and `audit.json.gz`) beside Demo SA (`PARKING_DEMO_COMPANIES`, default this
folder). The `X-Demo-Company` header, `?company=` or the sign-in e-mail's domain picks the company.

| Id | Company | Feel | Modules | Built |
|---|---|---|---|---|
| `atelier-nord` | Atelier Nord SA | Precision workshop at Y-Parc, Yverdon. 50 staff, weak public transport, 15 spaces, two shifts, ties by seniority | parking, carpool | WSL |
| `broye-services` | Services techniques Broye | Intercommunal technical services, Payerne and the Moudon depot. 140 staff, FR/DE | fleet | WSL |
| `conseil-lavaux` | Conseil Lavaux SA | Consultancy in Cully, clients across Switzerland. 80 staff | travel and expenses | WSL |
| `hopitaux-alpes-leman` | Groupe hospitalier Alpes-Léman | Five hospital sites from Vevey to Monthey (VD and VS). 4,000 staff, 24-hour shifts | all | WSL |
| `atelier-nord-day-one` | Atelier Nord SA | The morning of the first upload: addresses and commutes still queued | parking, carpool | WSL (after Atelier Nord's addresses) |
| `new-company` | Nouvelle entreprise SA | Empty, one desk user: onboarding from the start | (all, nothing set) | anywhere |

Companies and people are invented; places are real towns. Profiles: `profiles.ts`. Offers and tiers use Demo SA's
as templates, with each company's prices, policy and wording (`make.ts`).

## Build (Cyprien's WSL: real addresses, Pareto commutes, Prism)

`scripts/demo-companies.sh` does it all, about three hours (the hospital's year is most of it):

1. `pnpm tsx data/demo/companies/make.ts`: fixtures in `<id>/fixtures/` (synthetic, homes on the BFS commuter flows).
2. `EMPLOYEES_PATH=<id>/fixtures/employees.json pnpm tsx data/demo/staff.ts`: homes at real building addresses.
3. `DEMO_DIR=<id>/fixtures pnpm tsx data/demo/record.ts commutes` and `hectares`: Pareto and Prism figures.
4. `make.ts` again (keeps the recorded files, redoes carpool and fleet on them).
5. The year: `apps/parking-world` `src/cli.ts --demo-dir data/demo/companies/<id>/fixtures --year --from 2026-01-05 --to 2026-12-08 --wake 07:30 --out data/demo/companies/<id>`.
6. `apps/parking-world` `src/companies.ts`: `new-company` and `atelier-nord-day-one`.

Without the WSL (tests, a quick look) steps 1, 5 and 6 run anywhere on the synthetic homes.
