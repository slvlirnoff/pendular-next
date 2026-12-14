# Usage statistics and status (14 Dec 2026)

Two things, both off until the server is configured:

1. **Usage statistics**: the desk and the employee app count screens and actions in the server's Umami
   (`stats.pathworkstech.ch`, like Pareto, Paths and Prism). Code: `packages/parking-ui/src/stats.ts`.
2. **Status**: `GET /api/health/services` (database, live data; and, shown without making the API down:
   `addressSearch`, swisstopo's search the browsers ask, and `register`, the address directory: `off` without a
   file, `starting` while it is read) for the status page
   (`deploy/status`, group "7. Pendular").

## Configuration

| Variable (API) | |
|---|---|
| `PARKING_STATS_WEBSITE` | Umami website id. Real instance `419ad429-a5aa-4d68-a034-1474656094ae` (Pendular), demo `2264af62-fb25-4864-950e-06c22e2482d0` (Pendular demo). Unset = nothing is sent |
| `PARKING_STATS_SEND` | where the apps post, default `/_s/api/send` (same host; `deploy/pendular/Caddyfile` hands it to `umami:3000` with the client address) |

The API tells the apps in `GET /api/health` (`stats: { website, send }`). No script from elsewhere, no
cookie, nothing kept in the browser; the content security policy stays `connect-src 'self'`.

**Nothing is sent** when: the API names no site (development, tests), `?mock=1`, `?sim=1` (organic
simulation), the desk's read-only view of someone's app, or the browser asks not to be tracked (Do Not
Track, Global Privacy Control).

## What every event carries

- `tag` (Umami's tag filter, also on page views): `company/app/role`, e.g. `demo-sa/desk/mobilityManager`,
  `atelier-nord/me/badPt`, `pathworks/me/employee`, `-/login/anonymous`.
- `data`: `mode` (`demo` | `production`), `app` (`desk` | `me` | `login`), `company` (company id), `role`.
- `role`: a desk role (`mobilityManager`, `hr`, `finance`, `reception`, `viewer`, `fleetManager`,
  `auditor`), `employee`, or in the demo the persona's story (`badPt`, `couldSwitch`, `reducedMobility`,
  `earlyShift`, `carpool`, `cyclist`: invented people). Production employees are always `employee`.
- Page views: `/desk/<screen>`, `/me/<screen>`, `/login`. Ids, dates and queries become `:id`
  (`#/people/E-0042/audit` → `/desk/people/:id/audit`).

**Never sent (nFADP)**: names, e-mails, employee or desk user ids, addresses, places, dates, free text
(reasons, messages), request, grant or round ids, error messages. Counts are ranges (`1`, `2-5`, `6-20`…).

## Events

### Demo usage (`demo_*`, demo server only)

| Event | When | Data |
|---|---|---|
| `demo_sign_in` | a demo account is opened on the sign-in page | `company`, `as` (desk role or persona), `via` (`card`, `email`, `sso`) |
| `demo_sign_out` | Sign out | |
| `demo_switch_user` | the role switcher (desk) or persona switcher (employee Me) | `from`, `to` (roles) |
| `demo_clock` | the desk's demo clock is moved | `step` (`afterRound`, `nextDay`), `ran` (rounds run) |
| `demo_reset` | the demo is reset | |
| `demo_blank_company` | an empty company is started (onboarding demo) | |

The sign-in page itself is the page view `/login`; which demo company is used afterwards is in every
event's `company` and tag.

### Tool usage (both servers)

| Event | Route | Data |
|---|---|---|
| `request_create`, `request_cancel`, `request_appeal` | employee requests | |
| `booking_create`, `booking_cancel`, `booking_visitor` | day bookings | `days` |
| `release_create`, `release_cancel` | released days | `days` |
| `permit_suspend`, `quota_increase_ask` | | |
| `carpool_ask`, `carpool_invite`, `carpool_answer`, `carpool_leave`, `carpool_confirm`, `carpool_decline` | carpool | |
| `trip_search`, `trip_choose`, `claim_create` | business trips and claims | |
| `pool_car_checkout`, `pool_car_return` | pool cars | |
| `address_move`, `address_correct`, `survey_save`, `message_to_desk`, `incident_report` | | |
| `desk_decide` | desk decisions on requests | `decision`, `count` |
| `grant_action` | change, move, suspend, end a grant | `action`, `dryRun` |
| `round_create`, `round_simulate`, `round_run`, `round_publish`, `round_remind` | allocation rounds | |
| `offer_create`, `offer_version`, `closure_create` | | |
| `desk_booking`, `desk_release`, `desk_request` | the desk acting for a person | `days` |
| `address_decide`, `employees_upload` | | |
| `fleet_booking`, `vehicle_create`, `trip_decide`, `claim_decide` | fleet and travel desk | `decision` |
| `payroll_close`, `finance_whatif` | finance | |
| `reception_let_in`, `visitor_arrived` | reception | |
| `audit_export`, `config_save`, `desk_users_save` | | |
| `export` | any file downloaded (`GET /api/exports/…`) | `file` (e.g. `payroll.xlsx`) |
| `other` | any other change that worked | `route` (pattern, e.g. `PUT /api/places/:id`) |
| `refused` | the API said no (4xx, not 401, not a reason request) | `action`, `status`, `code` (e.g. `full`) |
| `sign_out` | production Sign out | |

Reads (GET), "mark as read" and previews are not counted. The list lives in `ACTION_EVENTS`
(`stats.ts`); `packages/parking-ui/test/stats.test.ts` checks each one is a real write of the contract.

## Status: `GET /api/health/services`

Public (also in production, no session), cached 15 s, 503 when something is down:

```json
{ "ok": true, "at": "2026-12-14T12:00:00Z", "mode": "production", "store": "postgres",
  "services": { "store": { "status": "up", "ms": 2 }, "live": { "status": "up", "ms": 40 } } }
```

`store`: the Postgres store answers `select 1` (memory: always up). `live`: `PARKING_LIVE_API_URL/api/health`
answers within 4 s (`off` without it). A failure says only `failed` or `timeout`.
