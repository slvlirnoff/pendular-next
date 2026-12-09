# Pendular contract

The one shared interface of the parking tool. Everything here changes only through a small
pull request titled `contract: …`; the thread that opens it tells the others which types moved.

| File | Holds |
|---|---|
| `../types.ts` | Domain types: company, site, car park, pool, employee, offer, request, grant, round, tier, booking, release, ledger line, survey answer |
| `../fixtures.ts` | Formats of `data/demo/` (CompanyFile, EmployeesFile, CommuteRecord, HectaresFile, TripFile, ParetoFile, SeedFile) |
| `routes.ts` | `Api`: every route with its params, query, body and response; `ROUTES` at run time |
| `dto.ts` | Request and response types per screen |
| `client.ts` | `createClient()`: the typed fetch client both apps use |
| `fixtureApi.ts` | The contract answered from the fixtures: mock mode (`?mock=1`) and the API's fallback until W3 |
| `../process.ts` | Signatures of the engine (W2), throwing until written |
| `../insights/` | Insights compute (W7): finders, carpool crews, shuttles, modal split, Scope 3 rows. The A9 and A10 routes of the fixture API answer from it |

## Calling it

```ts
import { createClient } from '@pareto/parking/contract';
const api = createClient({ user: 'desk-mobility' });            // or an employee id, e.g. 'E-0001'
const inbox = await api.call('GET /api/desk/inbox', {});
const round = await api.call('GET /api/rounds/:id', { params: { id: 'round-yearly-2027-lhq' } });
await api.call('POST /api/me/releases', { body: { dates: ['2026-12-18'], part: 'full' } });
```

In React, `useRoute(key, args)` from `@pareto/parking-ui` does the same and reloads on a user switch.

## Demo identity

No sign-in. Every request carries `X-Demo-User`: a desk user id (`desk-mobility` Claire Dubois,
mobility manager; `desk-hr` and `desk-finance`, read only) or an employee id. Routes under
`/api/me/` answer for that employee. The role switcher in both apps sets it.

Personas (`data/demo/employees.json` → `personas`):

| Persona | Id | Who | Story |
|---|---|---|---|
| `badPt` | E-0001 | Ines Bovet, R&D, Villars-le-Terroir | 74 min by PT vs 26 by car, 2 children; holds a permit, released today |
| `couldSwitch` | E-0002 | Léa Favre, HR, Morges | PT/car 1.13, holds a 2026 permit; in the 2027 round below the cut-off of the draft, waitlisted once the desk publishes |
| `reducedMobility` | E-0003 | Marco Bianchi, IT, Lausanne | Disability card to check (inbox) |
| `earlyShift` | E-0004 | Camille Rochat, Finance, Chapelle-sur-Moudon | Early shift (06:00) since November, first PT arrives 06:36; number 4 on the published 2026 waitlist and appeals it (inbox); her 2027 request waits in the round |
| `carpool` | E-0005 | Sofia Martins, R&D, Echallens | Asks for a carpool space with Léo Barbey (E-0006), who has not confirmed yet; neither is in the permit round |
| `cyclist` | E-0007 | Nina Keller, Sales at Renens, Prilly | First e-bike subsidy, invoice to check |

The demo's today is Wednesday 9 December 2026 (the mockups say Tuesday by mistake) (`GET /api/demo/clock`).

## Routes by screen

A route used by several screens is listed under each.

### Shell (both apps)

| Route | What |
|---|---|
| `GET /api/health` | Service, store and data source |
| `GET /api/demo/users` | Desk users and employees for the role switcher |
| `GET /api/demo/clock` | The demo's now |
| `POST /api/demo/clock` | Move the demo clock; runs rounds whose time passed |
| `POST /api/demo/reset` | Back to the seeded state |
| `GET /api/me` | Who the X-Demo-User header is |
| `GET /api/company` | Company, sites, car parks, pools |

### A1 Inbox

| Route | What |
|---|---|
| `GET /api/desk/inbox` | Today's numbers and the requests that need a person |
| `POST /api/desk/decide` | Grant, refuse, ask for a document, waitlist; one or many |
| `GET /api/rounds` | Scheduled and past rounds |
| `GET /api/occupancy` | Per pool and day or half day: granted, booked, released, free |

### A2 Request detail

| Route | What |
|---|---|
| `POST /api/desk/decide` | Grant, refuse, ask for a document, waitlist; one or many |
| `GET /api/requests/:id` | A request with employee, commute evidence, placement, history |
| `GET /api/employees/:id/trips` | Paths trips home to site on a date |
| `GET /api/employees/:id/pareto` | Pareto's yearly comparison for the person |
| `GET /api/employees/:id` | One employee with commutes, grants, requests |

### A3 Allocation rounds

| Route | What |
|---|---|
| `GET /api/rounds` | Scheduled and past rounds |
| `GET /api/rounds/:id` | A round: policy, capacity, overrides, latest result |
| `PUT /api/rounds/:id/policy` | Save the tier policy (tier editor) |
| `POST /api/rounds/:id/simulate` | Run without saving, with another capacity or tier order; diff |
| `POST /api/rounds/:id/overrides` | Pin in, pin out, move car park |
| `DELETE /api/rounds/:id/overrides/:employeeId` | Remove an override |
| `GET /api/rounds/:id/compare` | Diff with the previous simulation or the published result |
| `POST /api/rounds/:id/run` | Run or re-run the round (before publishing) |
| `POST /api/rounds/:id/publish` | Publish: grants, waitlist, decision sentences |
| `POST /api/eligibility/count` | How many employees pass a condition, per rule |

### A4 Parking setup

| Route | What |
|---|---|
| `GET /api/company` | Company, sites, car parks, pools |
| `POST /api/carparks` | Add a car park with its pools |
| `PUT /api/carparks/:id` | Change a car park and its pools |

### A5 Offers

| Route | What |
|---|---|
| `GET /api/offers` | Offers, exclusivity groups, saved rules |
| `GET /api/offers/:id` | One offer |
| `POST /api/offers` | New offer |
| `PUT /api/offers/:id` | Save an offer |
| `POST /api/eligibility/count` | How many employees pass a condition, per rule |

### A6 Employees

| Route | What |
|---|---|
| `GET /api/employees` | Employees with commute figures, filters, counts |
| `GET /api/employees/:id` | One employee with commutes, grants, requests |
| `POST /api/employees/upload` | CSV upload with column mapping; geocodes |
| `GET /api/geocode/queue` | Addresses below street level, to fix |
| `PUT /api/employees/:id/location` | Move the pin; recomputes the commute |

### A7 Occupancy

| Route | What |
|---|---|
| `GET /api/occupancy` | Per pool and day or half day: granted, booked, released, free |
| `GET /api/occupancy/gate` | Today's list for the gate or reception |
| `GET /api/exports/access.csv` | Access-control list CSV for a day |

### A8 Finance and reports

| Route | What |
|---|---|
| `GET /api/finance` | Revenue and cost by month and cost centre, holders |
| `POST /api/finance/whatif` | Fewer spaces, new price, new subsidy |
| `GET /api/exports/payroll.csv` | Payroll CSV for a month |

### A9 Insights

| Route | What |
|---|---|
| `GET /api/insights/:siteId` | Map cells, reach shares, finders, carpool, shuttles |
| `GET /api/insights/:siteId/hectares` | Prism's layers for the site |
| `POST /api/insights/finders/:id/save` | Save a finder as a tier rule, eligibility rule or campaign list |

### A10 Modal split and CO2

| Route | What |
|---|---|
| `GET /api/modal-split` | Allocated, modelled, declared split; gap; survey status; `declaredExtrapolated` and `coverage`. Labels are keys to translate: allocated `permit`, `carpoolPermit`, `ptSubsidy`, `bikeSubsidy`, `budget`, `none`; modelled and declared the survey's `MainMode` |
| `GET /api/exports/scope3` | Scope 3 category 7 rows (`?year=`, default the demo year) |
| `GET /api/exports/scope3.csv` | Scope 3 category 7 as CSV (XLSX later) |

### E1 Home

| Route | What |
|---|---|
| `GET /api/employees/:id/trips` | Paths trips home to site on a date |
| `GET /api/me/home` | Today's and tomorrow's trip matching what the person holds |
| `GET /api/me/grants` | What I hold |

### E2 My commute

| Route | What |
|---|---|
| `GET /api/employees/:id/pareto` | Pareto's yearly comparison for the person |
| `GET /api/me/commute` | Options side by side and what each offer changes |

### E3 Offers and request form

| Route | What |
|---|---|
| `GET /api/offers` | Offers, exclusivity groups, saved rules |
| `GET /api/me/offers` | Offers for me: held, eligible, not eligible with reasons |
| `POST /api/me/requests` | Ask for an offer |
| `POST /api/me/requests/:id/confirm-carpool` | Confirm as a carpool partner |
| `GET /api/me/grants` | What I hold |

### E4 Book and release

| Route | What |
|---|---|
| `POST /api/me/requests` | Ask for an offer |
| `GET /api/me/calendar` | Book and release calendar for a month |
| `POST /api/me/bookings` | Book days |
| `DELETE /api/me/bookings/:id` | Cancel a booking |
| `POST /api/me/releases` | Release my space on days |
| `DELETE /api/me/releases/:id` | Undo a release before the round runs |
| `GET /api/me/grants` | What I hold |

### E5 My requests

| Route | What |
|---|---|
| `GET /api/me/requests` | My requests with rank, sentence, next best options |
| `POST /api/me/requests/:id/appeal` | Appeal a decision |
| `POST /api/me/requests/:id/cancel` | Cancel a request |

### E6 Survey

| Route | What |
|---|---|
| `GET /api/me/survey` | The survey with my realistic alternatives |
| `PUT /api/me/survey` | Save my answers |

