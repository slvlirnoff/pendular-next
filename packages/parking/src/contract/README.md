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
| `deskTask.ts` | Desk actions per inbox reason, what to check, the asked summary, inbox groups (shared by the API and the fixture API) |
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

## Usability fixes (T0, 9 Dec 2026)

Added for the fix plan from usability run 1. All new fields are optional unless said, so seeded
data and older screens keep working. The parking API answers the new routes from
`apps/parking-api/src/routes/stubs.ts` until the task named below writes the real handler in its
own routes file (it replaces the stub; delete the stub then). Stubs answer `501 notImplemented`
for writes that need the task.

| # | What | Where | Real handler |
|---|---|---|---|
| 1 | Desk verbs per inbox reason: `DeskAction` (`grant`, `refuse`, `waitlist`, `askDocument`, `proofValid`, `proofInvalid`, `receiptOk`, `withdraw`, `upholdAppeal`, `rejectAppeal`, `allowOverQuota`, `refuseDays`, `remindPartner`, `fixAddress`). `DecideBody.decision` takes any of them, plus `days` and `location`; a reason is required for `ACTIONS_NEEDING_REASON`. `InboxItem` gets `expectedActions`, `whatToCheck`, `asked`, `groups`, `whyText` and `standingText` (i18n keys + params; `why`/`standing` English strings are deprecated). `Inbox.groups` counts the filter chips `INBOX_GROUPS` (incl. `spotCheck`, `carpoolPartner`). `RequestDetail.task` is the A2 task card (`quotaDays`, `appealCapacity`). `DecideResult.done` feeds the Saved message | types, dto, deskTask | T1 |
| 2 | Carpool partner side: `CarpoolInvitation` (K2 reads it from the crew; the T3 `ParkingRequest.carpool.partners` list is gone) | routes below | T3, K2 |
| 3 | Pending days: `CalendarDay.mine.state` and `DayHolding.kind` add `requested` (decided at `decidedAt`) and `waitlisted` (`position`); `Booking.decidedAt`, `waitlistPosition` | dto, types | T4 |
| 4 | Slots (T6 built it): one list `CompanyConfig.slotTypes`, `SlotType { id, label, from, to (to <= from = ends next day), weight, shiftId?, carParkIds? }` (`full` always exists); `CompanyConfig.release { partial, splitOnRebook }`, `shiftSlotsOpenToAll`; `Offer.slotIds`, `OfferPrice.bySlot` (else day price x weight). Capacity is counted per time segment between slot edges (`engine/slots.ts`); occupancy cells are per segment (`part: "07:00-13:00"`) plus the day (`part: 'full'`, the car park's busiest segment). `slotId` on new bookings and releases; `part` stays as a derived label. `CalendarView.slots`, `release`, `book.leftBySlot` feed the Book screen. Company/site/car park `slotTypes`, `SlotType.kind`, price unit and periods `halfDay`/`shift` are gone | types, `engine/slots.ts`, `contract/slotsView.ts` | T6 |
| 5 | Offer versions: the offer keeps its id; `Offer.version`, `validFrom`; every version is an `OfferVersion` record (`changes`, `textFixes`, the whole offer), `OffersView.versions` (`OfferVersionInfo`: status past/current/scheduled, requests, grants, days); `ParkingRequest.offerVersion` (set at creation), `Grant`/`Booking.offerVersion` (derived from the request when absent). Helpers in `offerVersions.ts`; engine `offerFor(ctx, request)`, API `svc.offerOf(request)` | types, dto, route below | T7 |
| 6 | Address change: `AddressChangeRequest` (employee asks, desk approves, then refresh). T8 adds: inbox reason `addressChange` (in group `address`) and verb `keepAfterMove` (or `refuse`) for a request or permit whose rules fail from the new home (a notice, never an instant withdrawal); `AddressText` sent as `DecideBody.address`, `LocationBody.address`, `AddressChangeDecideBody.address` with a pin (replaces R2's label on the pin); shared helpers in `contract/addressChange.ts` (`checkAddressBody`, `affectedOf`, `recheckAfterMove`, `awaitingMove`, `dueMoves`). Since 10 Dec an approval takes effect on `effectiveOn`: a future one keeps `approvedHome` and waits (no `appliedOn`); `POST /api/demo/clock` applies due moves (home, commute, recheck) and sets `appliedOn`; a newer approval cancels one still waiting; rounds (yearly, daily, any day) read each person at the home they will have on the round's first day (`covers.from`): an approved move dated on or before it counts, from `approvedHome` and `approvedCommute` (computed at approval; `moveBy`) | types, dto, addressChange | T8 |
| 7 | `Employee.employment { from?, to? }` for joiners and leavers (first and last working day). Leaver effects in `engine/employment.ts` (`leaverEffects`: grants end, later bookings cancelled, requests closed or shortened, freed spaces promoted from the day after via `promoteWaitlist(freed.from)`). `POST /api/employees/:id/leave` (`LeaveBody`, `LeaveResult`); upload `fullList`, `missingLeaveOn`, column `leavesOn`, `UploadResult.diff`; `EmployeeRow.employment`, `HomeView.employee.employment`, `SurveyView.invitation`, `PrepublishCheck.leavers`; data in `data/demo/employment.json` | types, dto, routes | T13 |
| 8 | Survey: `CompanySettings.surveyRequiredForRequests`, `Offer.requiresSurvey`, `MyOffer.surveyRequired` | types, dto | T12 |
| 9 | Data age: `CommuteRecord.fetchedAt/source`, trips and Pareto answers are `Fresh<…>` (`fetchedAt`, `source: saved/live`); refresh routes below | fixtures, dto | T9 |
| 10 | Proofs: `Proof.fileId`, `fileUrl`, `mimeType`, `amountChf`, `documentDate`, `item`, `coversPeriod`, `checkNote`; `ProofInput` for requests and appeals (the appeal keeps its proofs); upload `POST /api/files` (base64 JSON, PDF/JPG/PNG, 5 MB). The download `GET /api/files/:id` serves bytes, outside the JSON contract (T11 registers it; identity from `X-Demo-User` or `?as=`, desk or owner only). The desk types amount, date, item and period with `PUT /api/requests/:id/proofs/:proofId` (`ProofFactsBody`); seeded proofs come with sample PDFs (`@pareto/parking/proofs`) | types, dto, routes | T11 |
| 12 | Switch with a picked start: `period.from` is any date the employee picks; `ParkingRequest.switchFrom { grantId, offerId, endsOn }` (the day before); `MyOffer.givesUp[].grantId/endsOn/offerName`, `earliestStart`, `window`; `CreateRequestBody.acknowledgedGivesUp` | types, dto | T4, T5 |
| 13 | Carpool crew grant: replaced by K2 (driver permit at the carpool rate, passenger grants); `Grant.crewShares` is gone | types | K2 |

Employee status (T4): `GET /api/me/offers` sends `window` (`offerWindow()` in `offerWindow.ts`,
shared by the API, the fixture API and the app) and `givesUp[].grantId/offerName/endsOn`.
`POST /api/me/requests` answers 409 `alreadyHeld` (offer already granted for that period), 409
`acknowledge` (a switch without `acknowledgedGivesUp`), 400 when a picked start is not after
today, and sets `late: true` after the round's window; appeals answer 409 `notAppealable` for a
day request or a late one.
`CalendarDay.mine` / `DayHolding` show `requested` and `waitlisted` days; `mine.requestId` names
the request of a day asked without a booking.

Quota days (R1, `quota.ts`, shared by the API, the fixture API and both apps): a quota request
keeps every asked day in `dates`; `quotaDayStates()` gives each its own state (`waiting`,
`allowed`, `refused`, `cancelled`) from its booking and the desk's decision events
(`RequestEvent.days`, optional). `QuotaDay` adds optional `state`, `by`, `at`, `reason`.
`allowOverQuota` / `refuseDays` take waiting days only (no `days` = every waiting day); a decided
day is rejected with `dayDecided: <date> is already <state>` (take an allowed day back through
`withdraw`). `POST /api/me/bookings` splits a save per month: days within what is left go to the
round as before; days over it follow `quotaRuleOf(offer, config).overQuota` (X0: a configured
quota group wins over the offer's own quota): `deskApproval` (default, no maximum) makes one Quota
request with a pending booking per day (no `roundId`), `strict` answers 409 `overQuota` before
anything is made. Days are counted under `countKey` (the group, else the offer).
`CalendarView.quotaStatus` carries the policy to Book. A day freed after the daily round goes to the first waiting person whose part fits;
`roundWithPromoted()` marks their waitlist line granted, and `stillWaiting()` counts the rest.

Appeals: `ParkingRequest.appeal.outcome` (`upheld`, `rejected`) and `decidedAt`. Upholding gives a
reserve space if one is free, else the top of the waitlist. An appeal is only against a
published decision, so a round never touches an open appeal.
Process flows (11 Dec): the window is `appealDaysOf(offer)` (offer `appeal.withinDays`, default 14) from the
decision. A granted request can also be appealed while `MyRequest.grantAppeal` is set (the desk ended or
moved its permit, `grantChangeToAppeal`); the appeal stores `appeal.grant` and upholding it reverts the change
(`revertEnd`, or a move back; 409 `cannotRevert`). A desk `offerSpace` message unanswered after
`acceptWithinDays` gets `answer: 'expired'` when the clock moves (`offersToExpire`). `GET /api/me/offers` sets
`surveyRequired`; a request then answers 409 `surveyFirst` unless the desk files it.

Text keys the screens translate (EN/FR/DE/IT): `inbox.why.<reason>`, `inbox.check.<reason>.<n>`,
`inbox.standing.<tier|waitlist|instant|firstCome|deskReview|pending>`, `prepublish.<kind>`,
`desk.done.<action>`. Each `TextRef` carries an English `fallback`.

## Next phase contract (X0, 9 Dec 2026)

One contract PR for fix plan 2 (wave B and C): space types and driver-led carpool (K0), the
company configuration, appeal outcome and proof timing per offer, quota policy per request
type, and messages on a request. Everything is additive and optional; no behaviour changes.
Routes whose writes need a later task are listed in `PENDING_ROUTES` (`routes.ts`): the API
(`apps/parking-api/src/routes/stubs.ts`) and the fixture API answer their GETs from the data
(empty lists, `null`, or the derived config) and their writes with 501 `notImplemented` naming
the task. The task writes the real handler in its own routes file and deletes its entries from
`PENDING_ROUTES` and `stubs.ts`.

| # | What | Where | Fills it |
|---|---|---|---|
| 1 | Pools: `SpacePool.purpose` (`PoolPurpose`: yearly, occasional, visitor, reserve, carpool; absent = from `category`, `poolPurposeOf()` in `config.ts`), `features[{ feature: ev/accessible/motorbike/wide/covered, spaces, kw?, namedSpaces? }]` (counts may overlap), `unusedGoesTo` per feature, about that feature's spaces only (general = ordinary spaces of the pool, the default for EV; daily = out of the yearly round, booked day by day; keep = kept free for the need, the default for accessible), `openToDaily` for the whole pool (default on for yearly, carpool and visitor, off for reserve; 14 Dec: a visitor pool keeps `keptForSameDay` spaces, default a quarter rounded up, and never lends its EV or accessible spaces), `dailyFirst` per feature. 10 Dec: no reducedMobility or ev pools any more (accessible and EV are features of the yearly, occasional and visitor pools); `restrictedTo` is deprecated and unread | types | K1 engine, K5 data, K4 desk |
| 2 | Vehicles: `Employee.vehicles[{ plate, kind: car/ev/phev/motorbike, seats?, checkedAt? }]` (replaces `declared.plates`, kept for older data) | types | K5, K3 |
| 3 | Needs vs wishes on a request: `ParkingRequest.needs { reducedMobility?, motorbike? }` decide who and where; `wishes { ev?, carParkPrefs[] }` only steer which space; same on `CreateRequestBody`; both APIs clean them with `needsAndWishesOf` (`contract/vehicles.ts`: EV wish only with an EV or PHEV, car parks only from the offer) | types, dto | K1, K3 |
| 4 | Assignment pass: `Placement.assigned` (`SpaceAssignment`: car park, pool, space, features, `prefRank`, `ev: met/listed`, `accessibleOverflow`), `RoundResult.assignment { accessibleOverflow[], evList[] }`, `PrepublishCheck.assignment` (counts and texts, not items to clear), `Grant.features`, `GateRow.features`; `Tier.poolPurposes` (replaces pool ids once K1 lands), `Round.siteId` (one yearly round per site), `RoundPolicy.tieBreak` | types, dto | K1 |
| 5 | Carpool: `Employee.carpool` = `CarpoolProfile` (opt-in, role, seats offered, plate, days, arrive/depart windows, pick-up point never shown to others); `CarpoolCrew { driverId, permitRequestId, grantId?, seats, passengers[CrewPassenger], status, graceUntil? }`; passenger grant = `Grant.kind 'carpoolPermit'` with `crewRole: 'passenger'` and `crewId` (no space, no price); `ParkingRequest.crewId`. Views: `CarpoolMatch` (opaque `matchId`, first name + initial, area, detour, time gaps, days in common), `MyCrew`, `DeskCrewRow`. `crewShares` stays until K2 removes it | types, dto, routes below | K2 API, K3 app, K4 desk |
| 6 | Company configuration: `CompanyConfig` (every company / tool-default rule of the rules review: exclusion zone, reduced-mobility source, HR field mapping, slots, visitor billing, release credit, carpool incl. grace days and passenger perks, tie-break, renewal tier, daily round times, desk review days, holiday calendar, workdays, timezone, working weeks, space value, survey, shift buffer, trusted declarations, bad-PT departures, quota groups…). `Company.config` holds it once C1 lands; until then `companyConfigOf()` derives it from `settings` + `TOOL_DEFAULTS` (`config.ts`), and `companyConfigProblems()` checks a PUT body | types, `config.ts`, routes below | C1 reads it everywhere, T16 edits it |
| 7 | Appeals and proofs per offer: `Offer.appeal { allowed, onUphold: grant/reserveSpace/topOfWaitlist/subsidy, withinDays? }`, `Offer.proofTiming: before/after`. Absent: `appealOf(offer)` gives the default by type (permits: reserve space else top of waitlist; subsidies and budget: the subsidy; others: no appeal), `proofTimingOf(offer)` gives bike invoice before, others after. Read both through these helpers (`config.ts`) so C2 changes one place | types, `config.ts` | C2 |
| 8 | Quota per request type (Cyprien Q1): `Offer.quota` = `OfferQuota { perMonth?, perYear?, groupId?, overQuota: strict/deskApproval }` (absent = deskApproval, no maximum); shared quotas `QuotaGroup` in `CompanyConfig.quotaGroups` and `OffersView.quotaGroups`; `QuotaStatus` on `MyOffer.quota` and `CalendarView.quotaStatus`. Asking for more: `ParkingRequest.kind: 'quotaIncrease'` + `quotaIncrease` (`QuotaIncrease`), inbox reason `quota`, desk grants or refuses. **Precedence:** an offer whose `quota.groupId` names a configured group uses the group's `perMonth`, `perYear` and `overQuota` and counts days with the group's other offers; otherwise the offer's own `quota`; `overQuota` absent = `deskApproval`. Read it with `quotaRuleOf(offer, config)` (`config.ts`; `countKey` = what days are counted under) | types, dto, `config.ts`, routes below | R1 (strict/desk), C1 (groups, increase) |
| 9 | Passenger PT subsidy (Cyprien Q5): allowed by default; a company forbids it by putting `'carpoolPassenger'` in `ExclusivityGroup.roles` of the PT subsidy's group (`ExclusivityRole`) | types | K2 |
| 11 | Refresh outcome per person: `RefreshResult.changed` and `refreshed[].changed` (false = the fetched answer equals the saved one), so the desk can count updated vs unchanged | dto | R5 (API compares before saving) |
| 10 | Messages (done, T18, see below): `RequestMessage { id, requestId, from: desk/employee, by, at, kind: text/askDocument/offerSpace/clarify, body, attachments?, document?, proposal?, answer?, readAt? }`; `ParkingRequest.waitingOn: desk/employee/null`; unread counts `Inbox.unreadMessages`, `InboxItem.unread/waitingOn`, `HomeView.unreadMessages/waitingOnMe`, `MyRequest.unread/waitingOn`; `MessageThread` | types, dto, routes below | T18 |
| 11 | Pre-publish check: `PrepublishCheck` (open appeals of people in the round, pending carpools, proofs to check, late requests, each with a link) and `PublishBody { simulationId, capacity, policy, overrides, confirmOpenItems }`; `Simulation.simulationId`, `RoundResult.simulationId`, `RoundResult.late`, `ParkingRequest.late` | dto, types, `contract/prepublish.ts` (shared by API and mock) | T2 |

## One company configuration (C1, 9 Dec 2026)

`Company.config` (`CompanyConfig`) is the **only** copy of every company rule; read it with
`companyConfigOf(company)` (fills optional values with `TOOL_DEFAULTS`, cached per company object).
`Company.settings` is deprecated: all its fields are optional and only read for files written
before C1. What moved and where it is read:

- `ProcessContext.config` replaces `settings`; `InsightsInput.config` too. Subjects get `config`
  (`subjectFor({ …, config })`) for the exclusion zone, shift buffer and trusted declarations.
- New rule field `outsideExclusionZone` (access): the computed walk home → site
  (`modes.walk.minutes`, null over 45 min) is longer than `exclusionZone.maxWalkMin` (10 Dec 2026:
  replaces `maxKm`/`maxPtMin`; old saved configs are converted by `exclusionZoneOf`). The yearly and monthly permits' eligibility name it instead of copying
  the numbers.
- Working days: `workCalendar(config, siteId?)` (`calendar.ts`) = `workdays` + canton holidays
  (`holidayCalendar.canton`, per site in `bySite`, `cantonHolidays()` for VD, GE, NE, FR, BE, ZH,
  BS, TI; federal days otherwise) + `closingDays`. Engine (release days, daily round time, desk due
  dates), API (`svc.holidays` is the calendar) count with it.
- Time zone: `tzOffset(date, time, config.timezone)`; the API helper `at()` follows `setTimeZone()`.
- Offers are looked up by type (`offerOfType`), never by a demo id. The PT subsidy's share and cap
  live only on its offer; the bike's per-item caps in `Offer.subsidy.itemCaps`.
- Values the configuration owns are put on served offers by `offersWithConfig` (daily round time
  on the occasional offer, release credit on the release offer). They are not in the company file's
  offers, but the API stores the served copy at seed. A config change (T16 `PUT /api/company/config`)
  must re-run `offersWithConfig` and rewrite the stored offers in place, not as a new offer version.
- `subjectFor` and `RuleSubject` require `config`: without it the exclusion zone cannot be checked.
- `visitor.billing`: `hostCostCentre` (a ledger line to the host's cost centre), `free` (a CHF 0
  line), `notTracked` (no line).
- HR fields: `hiddenRuleFields(config)` hides rule fields whose HR data the company lacks
  (`hrFields[key].source = 'none'`, or left out once any field is mapped).
- Additive type changes: `OfferSubsidy.itemCaps`, `per: 'day'`, `CompanyConfig.carpool.crewMax`,
  `holidayCalendar.closingDays`, `badPt.noUsablePtRatio`, `shuttle`, `geocoders`.
## Company onboarding (T16, 9 Dec 2026)

Desk screen A12 (`#onboarding/<step>`): company, sites, rules (`CompanyConfig`), car parks and pools,
slots (names and hours only until the slot review D2), offers and exclusivity groups, tier policies
and the yearly round of each site, HR field mapping, staff file, review. Shared checks in
`contract/onboarding.ts` (API and mock answer alike); `contract/onboardingDemo.ts` lists the calls that
rebuild Demo SA from an empty company (an API test runs them and compares with `data/demo`;
`pnpm demo:onboard` runs them against a running API; Reset brings the seeded demo back).

| Route | What |
|---|---|
| `GET /api/onboarding` | `OnboardingView`: each step's state (`todo`, `fix`, `check`, `done`), counts and problems (`d.onb.p.<key>` + English `text`); `ready` = nothing to fix |
| `POST /api/demo/blank` | Empty company to onboard (`{ name, id? }`): desk users and clock kept, every list empty. Demo only |
| `POST /api/demo/snapshot`, `GET /api/demo/snapshots`, `POST /api/demo/restore` | Simulation (S1): save the whole state (clock included) as `{ name }` in `PARKING_SNAPSHOT_DIR` (default temp dir), list, restore. Demo only, outside `ROUTES` |
| `POST /api/demo/scenario` | Simulation start state (S1b) `{ name: 'open-round-2027' }`: seed with both 2027 yearly rounds open until Mon 14 Dec 23:59, run Tue 15 Dec 06:00, ~30% of requests taken back. Demo only, outside `ROUTES` |
| `PUT /api/company` | `CompanyProfileBody`: name, legal entities, fiscal year start, languages |
| `PUT /api/company/config` | **Merges** the body's top-level keys over the company's own values (each step sends its group), checks with `companyConfigProblems` + `configProblemsFor` (time zone, slots, HR sources and columns, ids of the default site and main car park…), then re-runs `offersWithConfig` and rewrites the stored offers **in place** (no new version) and moves open daily rounds to the new `dailyRoundAt` |
| `GET /api/settings/lock`, `POST /api/settings/open`, `POST /api/settings/freeze` | Q11 settings lock (Cyprien 10 Dec): `Company.settingsLock` (`SettingsLock`), absent = open until a round is published, then frozen (`settingsLockOf`). Frozen: each settings change (`SETUP_ROUTES`) needs a reason. Open needs a reason; while open, settings changes need none and the log takes the opening reason. Freeze closes them |
| `POST /api/sites`, `PUT /api/sites/:id`, `DELETE /api/sites/:id` | `SiteInput` (optional `id` on POST); removal refused (409 `siteInUse`) while car parks or employees remain. The first site becomes `defaultSiteId` |
| `DELETE /api/carparks/:id` | Refused (409 `carParkInUse`) with running permits, booked days or a yearly round |
| `GET /api/round-policies`, `PUT /api/round-policies/:id` | Tier policies rounds start from (`policies.ts`). A policy holds what decides a round: `kind` (yearly/daily), daily `runsAt` and `leftoversUntil`, yearly `acceptWithinDays`, `tieBreak` (each absent = the company value). An offer names its policy (`roundPolicyId`, a site's own in `roundPolicyBySite`; both change in place, not as a version). Saving a policy updates the rounds built from it that are not published and whose tiers the desk did not change by hand (daily rounds keep their own lottery seed), retimes open daily rounds and the occasional offer's `calendar.runsAt`. The desk saves a round's tiers back with this route ("Save to policy") |
| `PUT /api/exclusivity-groups` | Replaces the list; `Offer.exclusivityGroupId` follows (first group naming the offer) |
| `POST /api/rounds` | `CreateRoundBody`: the yearly round of a site from a policy (offer, policy, car parks and capacity default from the site's yearly offer and pools; without dates, the site's next period) |
| `GET /api/sites/:id/next-round` | `NextRoundView`: the period and dates the site's next yearly round would have (`nextYearlyPeriod`: after its last yearly round, else the next period from today; dates from the offer calendar moved to that year). Yearly rounds are made on their own (10 Dec, `ensureYearlyRounds`): every active yearly offer with its policy keeps one coming round per site (on load, clock moves, offer/policy/car park saves, publish). `POST /api/rounds` stays for scripts; an untouched made round (open, never simulated, no request or override) gives way to it |

Additive: `CarParkInput.id?` and `POST /api/offers` `id?` (a slug, unused; for reproducible ids);
`UploadColumn` gains `language`, `workdays`, `start`, `end`, `onCall`, `shiftWork`, `companyCar`,
`reducedMobility`. The upload maps columns from `CompanyConfig.hrFields` for every source but
`none` (an HR export or LDAP attribute arrives as a column of the same file), and reports a shift
the person's site does not have (kept without it). New offers get the configuration's values
(`offersWithConfig`) on POST/PUT as at seed.

## Messages on a request (T18, 9 Dec 2026)

Rules in `contract/messages.ts`, shared by the API (`apps/parking-api/src/routes/messages.ts`, collection
`messages`) and the fixture API. The desk writes `text`, `clarify`, `askDocument` (the desk's
"Ask for a document" decision also posts one) or `offerSpace` (car park, optional space, a
period or days); the employee writes `text`, with documents (they join the request's proofs and
put it in `proofToCheck`). An employee reply answers open questions, and with documents the open
document asks (`answer: accepted`). Accepting an offered space grants it through the desk's
`grant`, in the name of the desk user who offered it, on the proposed car park and dates
(409 `alreadyGranted` on a granted request, `alreadyAnswered`, `requestClosed`). `waitingOn`:
an open desk ask waits on the employee; an employee message without `answeredAt` waits on the
desk (a desk message or decision sets it; order never comes from times, the demo clock stands
still). A request waiting on the desk for a message is in the inbox (`whyText` key
`inbox.why.message`, no reasons); one waiting on the employee leaves `needCheck` and sorts last.
The employee sees desk messages with `by: "desk"`. `POST …/messages/read` marks the other side's
messages read (HR and finance read without marking).

## Sites across offers and rounds (10 Dec 2026)

The site is the boundary for anything that hands out a space (Cyprien: Renens staff do not park in
Lausanne and the other way round). Helpers in `src/sites.ts`.

- An employee only asks for, books, is placed in or is offered a car park of their own site. The API
  and the mock refuse another site's offer or car park (409 `otherSite`); desk terms, moves and offered
  spaces only take the person's own site's car parks.
- An offer decided by a yearly round (`oneSiteOffer`) is for one site, with that site's car parks:
  `yearly-permit-lhq` and `yearly-permit-renens`, each with its own tier policy. The offer editor and
  `POST/PUT /api/offers` refuse two sites or a car park outside the offer's sites (onboarding:
  `offerOneSite`, `offerOtherSite`).
- Day offers (occasional, visitor, release), the monthly permit, temporary medical and subsidies may
  list several sites; `GET /api/me/offers` returns them with the person's site's car parks only
  (`offerForSite`). Carpool is Lausanne HQ only (the only carpool pool).
- Every round names its site (`Round.siteId`; `roundSite()` reads older data from its car parks): one
  yearly round per site and year (`yearlyRoundAt`), one daily round per car park and day. A yearly
  offer's request window and default period come from its site's round (`yearlyRoundNow`), not the offer calendar's fixed dates.
  `RoundSummary.siteId` is new; the desk round list has a Site column; the desk home shows the main
  site's yearly round.
- Motorbikes (10 Dec): `OfferType` `motorbike`, the demo's `motorbike-day` (CHF 2 a day, HQ garage's
  10 covered motorbike spaces): a day ticket, first come (`runFirstCome` into the `motorbike` pool),
  no daily round, no quota. Only for people who declared a motorbike (`hasMotorbike`): others see it
  `notEligible`, a request is refused 409 `noMotorbike`. `isDayOffer()` = occasional, visitor,
  motorbike. Charged on the ledger at the ticket's price.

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
| `GET /api/demo/companies` | Sign-in page (S1): the demo companies (`DemoCompanies`): the one this server holds (`open`, its desk users and personas as `accounts`), then the planned demos of 12 Dec (`PLANNED_DEMOS`, not loaded). No user needed; lists names like the role switcher |
| `POST /api/demo/sign-in` | `SignInBody` `{ email, method? }` → `SignInResult` (company, user id for X-Demo-User, `desk` or `employee`). Demo: no password; any case; a leaver cannot. 404 `unknownEmail`. Kept in the security stream (`auth.signIn`, `auth.signInFailed`, `why.engine` = `demo` or `sso`) |
| `POST /api/auth/login` | Production only (`Health.mode`): `LoginBody` → `LoginResult`, sets the `pendular_session` cookie (HttpOnly, SameSite=Lax, Secure behind TLS). 401 `badLogin`; 429 `tooManyAttempts`. Demo: 404 |
| `POST /api/auth/logout` | Production: clears the session cookie (`auth.signOut` line) |
| `POST /api/auth/set-password` | Production: `SetPasswordBody` (one-time token from the bootstrap or an invitation, 72 h) → `LoginResult` + session cookie. Password at least `MIN_PASSWORD` characters |
| `GET /api/auth/session` | `SessionInfo`: who is signed in; `employeeId` = a desk user's own app, `deskUserId` = an employee's desk account (both modes). The employee app sends `X-Pendular-App: me`: in production a desk user's session then acts as their employee record |
| `POST /api/demo/sign-out` | `auth.signOut` line for the X-Demo-User; the apps then forget the user and the company |
| `GET /api/me` | Who the X-Demo-User header is |
| `GET /api/company` | Company, sites, car parks, pools |

### A1 Inbox

| Route | What |
|---|---|
| `GET /api/desk/inbox` | Today's numbers and the requests that need a person; `sites` = one line per site of the desk user (occupancy, next daily round, yearly round) for the Dashboard strip |
| `POST /api/desk/decide` | Grant, refuse, ask for a document, waitlist, or a task verb (`DeskAction`); one or many |
| `GET /api/rounds` | Scheduled and past rounds |
| `GET /api/rounds/years` | U3 yearly rounds over the years (`roundYears()`): requests, refused before the run, capacity, tiers (candidates, granted, cut-off), waitlist afterwards (granted from it, median days, waiting per month end) |
| `GET /api/occupancy` | Per pool, day and time segment (T6) plus the day's busiest segment: granted, booked, released, free |
| `GET /api/desk/address-changes` | Address changes asked by employees |
| `POST /api/desk/address-changes/:id/decide` | Approve or refuse an address change; approving refreshes the commute |

### A2 Request detail

| Route | What |
|---|---|
| `POST /api/desk/decide` | Grant, refuse, ask for a document, waitlist; one or many |
| `GET /api/requests/:id` | A request with employee, commute evidence, placement, history |
| `PUT /api/requests/:id/proofs/:proofId` | The desk types what a proof says (amount, date, item, period) |
| `PUT /api/requests/:id/decision/reason` | The desk corrects the wording of a decided request's reason (`{ reason }`); the decision stays, the history keeps both wordings |
| `GET /api/files/:id` | The proof file itself (bytes, not JSON): desk or owner only |
| `GET /api/employees/:id/trips` | Paths trips home to site on a date |
| `GET /api/employees/:id/pareto` | Pareto's yearly comparison for the person |
| `GET /api/employees/:id` | One employee with commutes, grants, requests |
| `POST /api/employees/:id/refresh` | Fetch commute, Pareto and Paths data again (or when missing) |

### A3 Allocation rounds

| Route | What |
|---|---|
| `GET /api/rounds` | Scheduled and past rounds |
| `GET /api/rounds/:id` | A round: policy, capacity, overrides, latest result |
| `PUT /api/rounds/:id/policy` | Save the tier policy (tier editor) |
| `PUT /api/rounds/:id/dates` | Move a yearly round's dates (opens, closes, runs, period) before it runs; waiting requests join it (B1) |
| `POST /api/rounds/:id/simulate` | Run without saving, with another capacity or tier order; diff |
| `POST /api/rounds/:id/overrides` | Pin in, pin out, move car park |
| `DELETE /api/rounds/:id/overrides/:employeeId` | Remove an override |
| `GET /api/rounds/:id/compare` | Diff with the previous simulation or the published result |
| `POST /api/rounds/:id/run` | Run or re-run the round (before publishing) |
| `GET /api/rounds/:id/prepublish` | Pre-publish check: open appeals, pending carpools, proofs, late requests |
| `POST /api/rounds/:id/publish` | Publish the simulation on screen (`PublishBody`): grants, waitlist, decision sentences |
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
| `GET /api/offers` | Offers (the version in force), exclusivity groups, saved rules, every version with its counts (T7) |
| `GET /api/offers/:id` | One offer |
| `POST /api/offers` | New offer |
| `PUT /api/offers/:id` | Save an offer in place: any change while nobody asked for it, else only texts (noted as a text fix) and open/closed; other changes answer 409 `versionNeeded` (T7) |
| `POST /api/offers/:id/versions` | New version from `validFrom` (today or later, default today) for new requests; same id, version n+1; a version still waiting for its date is replaced; the demo clock passing `validFrom` puts it in force (T7) |
| `POST /api/eligibility/count` | How many employees pass a condition, per rule |

### A6 Employees

| Route | What |
|---|---|
| `GET /api/employees` | Employees with commute figures, filters (`siteId`, `department`, `segment`, `quality`, `q`, `employment`, F8 `ids`: comma list), counts |
| `GET /api/employees/:id` | One employee with commutes, grants, requests |
| `POST /api/employees/upload` | CSV upload with column mapping; saves the people at once, new addresses are found in the background (`toLocate`) |
| `GET /api/data-jobs` | Background jobs after an upload (`EmployeeDataStatus`): addresses, commutes (Pareto), trips (Paths), each with left / done / failed. Any desk role; the desk banner polls it. While `busy`, `POST /api/rounds/:id/run` and `/publish` answer 409 `dataComputing` |
| `GET /api/geocode/queue` | Addresses below street level, to fix |
| `PUT /api/employees/:id/location` | Move the pin; recomputes the commute |
| `POST /api/employees/:id/leave` | Set a last working day (T13): grants end, requests close, freed spaces go down the waitlist (`dryRun` says what would change) |
| `POST /api/employees/:id/refresh` | Fetch commute, Pareto and Paths data again (or when missing) |
| `POST /api/employees/refresh` | Refresh several employees |
| `GET /api/desk/address-changes` | Address changes asked by employees |
| `POST /api/desk/address-changes/:id/decide` | Approve or refuse an address change |

### A7 Occupancy

| Route | What |
|---|---|
| `GET /api/occupancy` | Per pool, day and time segment (T6) plus the day's busiest segment: granted, booked, released, free |
| `GET /api/occupancy/gate` | Today's list for the gate or reception |
| `GET /api/exports/access.csv` | Access-control list CSV for a day |
| `GET /api/exports/access.xlsx` | Access-control list XLSX for a day (T10): one sheet per car park (`carParkId`, default all), expected arrival and departure, one line a person and slot. Bytes: `client.download` |

### A8 Finance (Payroll is its tab)

| Route | What |
|---|---|
| `GET /api/finance` | Revenue and cost by month and cost centre, holders |
| `POST /api/finance/whatif` | Fewer spaces, new price, new subsidy |
| `GET /api/exports/payroll.csv` | Payroll CSV for a month |
| `GET /api/exports/parking-costs.pdf` | G7 parking and costs report, PDF (from Finance): car parks, occupancy, permits by tier, money by cost centre incl. pool vehicles and claims. API only: the mock answers 501 |
| `GET /api/reports/parking-use` | U0/U2 parking use of a period (`from`, `to`, `siteId`; default this year up to yesterday): per car park booked car spaces per working day (busiest time segment, engine occupancy), median/P85/P95/max, days at 85 %/95 %, weekday and month tables, unmet (still waiting on the day) and refused day requests, releases rebooked by weekday, permit share by department/contract/distance (grade for HR only). `parkingUse()` in `contract/parkingUse.ts` |
| `GET /api/exports/parking-use.xlsx` | U2 the same as a workbook |
| `GET /api/exports/payroll.xlsx` | Payroll XLSX for a month (T10), with the finance summary, cost centres and months |

### A9 Insights

| Route | What |
|---|---|
| `GET /api/insights/:siteId` | Map cells, reach shares, finders, carpool, shuttles |
| `GET /api/insights/:siteId/hectares` | Prism's layers for the site |
| `POST /api/insights/finders/:id/save` | Save a finder as a tier rule, eligibility rule or campaign list |

### A10 Climate report (modal split and CO2, cat. 6 + 7)

| Route | What |
|---|---|
| `GET /api/modal-split` | Commuting split: modelled, declared (`declaredExtrapolated`, `coverage`), G2 `observedSplit` (from grants per working day: permit or booking `carAlone`, carpool, PT subsidy `pt`, bike subsidy `bike`, else `unknown`; `observedDays`); `coverage.benefitPct`: people whose mode is the benefit they hold (no survey answer, or the benefit started after it); gap; survey status. `allocated` (benefits held) is still sent, no longer shown. Labels are keys to translate: allocated `permit`, `carpoolPermit`, `ptSubsidy`, `bikeSubsidy`, `budget`, `none`; the others the survey's `MainMode` (+ `unknown`) |
| `GET /api/exports/scope3` | Scope 3 category 7 rows (`?year=`, default the demo year) |
| `GET /api/exports/scope3.csv` | Scope 3 category 7 as CSV |
| `GET /api/exports/scope3.xlsx` | Scope 3 category 7 as XLSX (T10): life cycle (headline) and direct-only rows, by mode, by site, factors, notes. `?year=&siteId=` |
| `GET /api/exports/report.pdf` | Climate report, PDF (G5): commuting and business travel, Scope 3 cat. 6 and 7, pool vehicles as Scope 1/2, travel policy, survey. API only: the mock answers 501 |
| `GET /api/reports/climate` | G0-G3 `ClimateView` (contract/climate.ts): cat. 7 and cat. 6 totals (mobitool v3.1, life cycle and direct), pool vehicles (Scope 1 fuel, 2 electric), per person, travel splits (observed per pool, expensed, searched, imported), policy counts, boundary. `?year=&siteId=&department=` |
| `GET /api/exports/climate.xlsx` | G5 one workbook: summary, cat. 7 sheets, cat. 6, Scope 1-2 pool vehicles, trips, travel splits, travel policy, factors, notes. `?year=&siteId=` |

### E1 Home

| Route | What |
|---|---|
| `GET /api/employees/:id/trips` | Paths trips home to site on a date |
| `GET /api/me/home` | Today's and tomorrow's trip matching what the person holds |
| `GET /api/me/grants` | What I hold |
| `GET /api/me/carpool-invitations` | Carpool requests where I am a partner |
| `POST /api/me/requests/:id/confirm-carpool` | Confirm as a carpool partner |
| `POST /api/me/requests/:id/decline-carpool` | Decline as a carpool partner |
| `POST /api/employees/:id/refresh` | Fetch commute, Pareto and Paths data again (or when missing) |

### E2 My commute

| Route | What |
|---|---|
| `GET /api/employees/:id/pareto` | Pareto's yearly comparison for the person |
| `GET /api/me/commute` | Options side by side and what each offer changes |
| `GET /api/me/address` | My address changes |
| `POST /api/me/address` | Ask to change my home address (the desk approves) |

### E3 Offers and request form

| Route | What |
|---|---|
| `GET /api/offers` | Offers (the version in force), exclusivity groups, saved rules, every version with its counts (T7) |
| `GET /api/me/offers` | Offers for me: held, eligible, not eligible with reasons |
| `POST /api/me/requests` | Ask for an offer |
| `POST /api/me/requests/:id/confirm-carpool` | Confirm as a carpool partner |
| `POST /api/files` | Upload a proof file (base64 JSON) |
| `GET /api/me/grants` | What I hold |

### E4 Book and release

| Route | What |
|---|---|
| `POST /api/me/requests` | Ask for an offer |
| `GET /api/me/calendar` | Book and release calendar for a month |
| `POST /api/me/bookings` | Book days |
| `DELETE /api/me/bookings/:id` | Cancel a booking |
| `PUT /api/me/bookings/:id/visitor` | A visitor day's plate (given later, empty = none yet) or arrival time (sim-world-1); `MyOffer.heldDays` carries `bookingId`, `plate`, `arrival` |
| `POST /api/me/releases` | Release my space on days |
| `DELETE /api/me/releases/:id` | Undo a release before the round runs |
| `GET /api/me/grants` | What I hold |

### E5 My requests

| Route | What |
|---|---|
| `GET /api/me/requests` | My requests with rank, sentence, next best options |
| `POST /api/me/requests/:id/appeal` | Appeal a decision |
| `POST /api/me/requests/:id/cancel` | Cancel a request |
| `GET /api/me/carpool-invitations` | Carpool requests where I am a partner |
| `POST /api/me/requests/:id/decline-carpool` | Decline as a carpool partner |
| `POST /api/me/requests/:id/remind-carpool` | Remind partners who have not answered (rate-limited) |
| `POST /api/files` | Upload a proof file (base64 JSON), e.g. for an appeal |

### E6 Survey

| Route | What |
|---|---|
| `GET /api/me/survey` | Commute survey (SV0): the year's campaign state, my week pre-filled from what the tool knows (`prefill`: HR days, grants, bookings, crews, releases, last answer), levers from live offers and the campaign's measures, company questions for my site, reward. `state` `notYet` before the window, `none` without a campaign |
| `PUT /api/me/survey` | Save my answers (only the week is required; views optional). 409 `closed` outside my window (a joiner's window runs 30 days from their first day, unless the desk closed the campaign) |
| `GET /api/me/week-check` | Week check (SV3): my usual week pre-filled, `current` (a week given within 365 days), `due` (joiner +4 weeks, approved move, benefit start or end, work-day change; at most once a month) |
| `PUT /api/me/week-check` | Confirm my usual week (week, car, winter). Kept on the year's answer (`via: 'weekCheck'`, `weekAt`). An offer with `requiresSurvey` answers 409 `surveyFirst` until the week is current |

### Next phase routes (X0)

Writes marked with a task are in `PENDING_ROUTES` until that task lands.

| Route | What | Task |
|---|---|---|
| `GET /api/company/config` | The company configuration, `source: company` (stored in `Company.config` since C1; `derived` only for files from before C1). Desk page A11 `#company` lists it read-only with each value's source | C1 |
| `PUT /api/company/config` | Save the configuration (onboarding) | done (T16) |
| `GET /api/me/vehicles` | My declared vehicles: plate, kind (car, ev, phev, motorbike), seats | K3 |
| `PUT /api/me/vehicles` | Save the whole list; a vehicle whose plate and kind stay keeps the desk's check (`contract/vehicles.ts`) | K3 |
| `GET /api/me/carpool/profile` | My carpool opt-in profile, or null | K2 |
| `PUT /api/me/carpool/profile` | Opt in or out, role, days, windows, pick-up | K2 |
| `GET /api/me/carpool/matches` | Opted-in colleagues who fit my route and times | K2 |
| `GET /api/me/carpool/crew` | The crew I drive or ride in | K2 |
| `POST /api/me/carpool/crew/invite` | Driver invites a match or an opted-in colleague by email | K2 |
| `POST /api/me/carpool/crew/leave` | Passenger leaves, or the driver removes a passenger | K2 |
| `POST /api/me/carpool/ask` | Passenger asks a driver on their way for a ride; a driver with no crew yet answers with one tap that asks for the carpool permit with them aboard (B4) | desktop |
| `POST /api/me/carpool/ask/withdraw` | Passenger takes back an ask the driver has not answered (B4) | B4 |
| `POST /api/me/carpool/crew/answer` | Driver takes along, or declines, a colleague who asked to ride | desktop |
| `GET /api/desk/carpool/crews` | Every crew with names and spaces freed | K2 |
| `POST /api/desk/carpool/nudge` | Ask a corridor's people who have not opted in to do so (`contract/carpoolNudge.ts`): sets `Employee.carpoolNudge`; `CarpoolCorridor.optedIn` counts who already did | K4 (done) |
| `GET /api/requests/:id/messages` | Messages on a request (desk and owner) | T18 |
| `POST /api/requests/:id/messages` | Write: text, ask a document, offer a space, clarify | T18 |
| `POST /api/requests/:id/messages/:mid/answer` | Accept or decline an offered space | T18 |
| `POST /api/requests/:id/messages/read` | Mark read for the caller | T18 |
| `POST /api/me/quota-increase` | Ask for a higher monthly quota for a period (C1 left it; D0 hands it to P4) | P4 |

## Daily-task screens (D0, 9 Dec 2026)

One contract PR for the screen review of the daily tasks (mockups M1-M10, review page
`reviews/daily-tasks/screens.html` in the project files). The desk starts from a person: find
them, see what they see, act for them. Everything is additive and optional; nothing behaves
differently yet. Every new route is in `PENDING_ROUTES` naming its task (P1-P9): GETs answer the
empty view of `PENDING_GETS` (`contract/daily.ts`, shared by `apps/parking-api/src/routes/stubs.ts`
and the fixture API) so screens can be built against the final shapes; writes check the caller
then answer 501 `notImplemented`. A task writes its handler in its own routes file (API) and in the
fixture API, then deletes its keys from `PENDING_ROUTES` and `PENDING_GETS`. DTOs are in
`contract/daily.ts`, domain types at the end of `types.ts` ("Daily-task screens"). The API's
store has the new collections already (`state.ts`, Postgres migration `008_daily_tasks`), empty:
no P task adds a migration.

Decided (Cyprien, 9 Dec): temporary medical parking is an offer the company configures (price,
exclusivity, payroll as usual), not a desk-only grant. Requests made by the desk skip the
person's quota.

| Task | What | Types | Routes |
|---|---|---|---|
| P1 | Search (M1) and person page (M2, screen A13) | `SearchResult` (`PersonHit`, `RequestHit`, `SpaceHit`), `PersonView` (`PersonHolding`, `PersonWaiting`, `LastContact`, `PersonAction`), `PersonHistory`, `EmployeeAppView` | `GET /api/desk/search`, `GET /api/desk/people/:id`, `GET /api/desk/people/:id/history`, `GET /api/desk/people/:id/app` |
| P2 | Contacts and acting on behalf (M3) | `Contact`, `ContactChannel`, `MadeByDesk` (`madeBy` on `ParkingRequest`, `Grant`, `Booking`, `Release`), `ContactBody`, `ContactUpdateBody`, `OnBehalf*Body`, `OnBehalfCheck` | `GET/POST /api/desk/contacts`, `PUT /api/desk/contacts/:id`, `GET /api/desk/people/:id/check`, `POST /api/desk/people/:id/requests`, `…/bookings`, `…/releases` |
| P3 | Grant terms and grant actions (M4) | `DecideBody.terms` (`GrantTerms`) and `preview` → `DecideResult.preview` (`GrantPreview`); `Grant.reviewOn`, `condition` (`GrantCondition`), `suspensions`, `changes` (`GrantChange`), `plate`; `GrantActionBody`, `GrantActionResult`, `GrantDetail` | `GET /api/grants/:id`, `POST /api/grants/:id/actions` |
| P4 (done) | Inbox additions (M5) and the quota increase | `Inbox.tiles` (`InboxTiles`), `waiting` (`WaitingItem`), `due` (`DueItem`), `followUps`, `threads` (`ThreadSummary`, P9 fills); `InboxItem.lastContact`; `RemindBody`, `RemindResult`; `DecideBody.grantedPerMonth`. Rules in `contract/inboxExtras.ts` (due window today + 6 days, waiting over 5 days, one reminder a request per 24 h as a `reminded` history line + a `reminder` notification; `withdrawOn` only for an offered space, `acceptWithinDays`) and `contract/quotaIncrease.ts` (one open ask per quota, grant all or fewer days, `QuotaStatus.increase` raises `perMonth` for every month the period touches; `expectedActions/whatToCheck(reasons, kind)`) | `POST /api/desk/remind`, `POST /api/me/quota-increase` |
| P5 | Notifications (M10) and round campaigns (M6) | `Notification`, `OutboxEmail`, `Employee.notify`, `CompanyConfig.notifications`, `HomeView.news`; `Round.campaign` (`RoundCampaign`, `CampaignDate`, `CampaignMessage`), `CampaignView`, `NotAskedSummary`, `CampaignPreview` | `GET /api/me/notifications`, `POST /api/me/notifications/read`, `GET/PUT /api/me/settings`, `GET /api/desk/outbox`, `GET/PUT /api/rounds/:id/campaign`, `POST /api/rounds/:id/campaign/remind` |
| P6 | Closures with dates (M7) | `Closure`, `ClosureFix`, `OccupancyCell.closed`, `CompanyConfig.closureCompensation`; `ClosureBody`, `ClosureImpact`, `ClosureHit` | `GET/POST /api/closures`, `POST /api/closures/impact`, `PUT/DELETE /api/closures/:id` |
| P7 | Payroll month close and statements (M8, M10) | `CompanyConfig.payroll` (`PayrollConfig`, `WageCode`), `PayrollMonth`, `LedgerLine.wageCode`, `correctionOf`; `PayrollMonthView`, `PayrollChange`, `PayrollYearRow`, `Statement`; payroll XLSX query `layout`, `changesOnly` | `GET /api/payroll/:month`, `POST /api/payroll/:month/close`, `GET /api/payroll/year/:year`, `GET /api/me/statement`, `GET /api/desk/people/:id/statement` |
| P8 | Roles and reception (M9, screen A14) | `DeskRole` gains `reception`; `DeskUser.email`, `siteIds`, `carParkIds`; `ROLE_ACCESS` (`DeskArea`), `Me.access`; `Employee.internalPhone`; `Incident`; `PlateLookup`, `ReceptionList`, `IncidentBody` | `GET/PUT /api/desk-users`, `GET /api/reception/plate`, `GET /api/reception/today`, `GET/POST /api/reception/incidents` |
| P9 (done) | Life events and the desk thread (M10, screen E7) | `LifeEventKind`, `LifeEventOption`; `ParkingRequest.kind: 'suspension'` + `suspension`, `SuspensionBody`; `DeskThreadMessage`, `DeskThread`, `DeskThreadBody`; `DeskAddressBody` (added). Rules in `contract/deskThread.ts`: T18's message rules without a request (a desk message answers the person's open ones, the employee reads "desk"), a desk message is news (`threadNews`); life events say where each leads (temporary need = active desk-reviewed one-off permit offers at the person's site); a suspension request goes to the inbox as `manualProcess`, grant runs P3 `suspend` (no terms, `linkSuspension` names the request), refuse as usual; `asksForOffer` keeps such requests out of rounds; a new vehicle moves a permit's plate from tomorrow (`plateChangesAfter`, P3 `changeVehicle`) | `GET /api/me/life-events`, `POST /api/me/suspensions`, `GET/POST /api/me/desk-thread`, `POST /api/me/desk-thread/read`, `GET/POST /api/desk/people/:id/thread`, `POST /api/desk/people/:id/thread/read`, `POST /api/desk/people/:id/address` (added: the desk changes an address, approved at once) |

Every D0 route, for the route list check: `GET /api/desk/search`, `GET /api/desk/people/:id`,
`GET /api/desk/people/:id/history`, `GET /api/desk/people/:id/app`, `GET /api/desk/contacts`,
`POST /api/desk/contacts`, `PUT /api/desk/contacts/:id`, `GET /api/desk/people/:id/check`,
`POST /api/desk/people/:id/requests`, `POST /api/desk/people/:id/bookings`,
`POST /api/desk/people/:id/releases`, `GET /api/grants/:id`, `POST /api/grants/:id/actions`,
`POST /api/desk/remind`, `GET /api/me/notifications`, `POST /api/me/notifications/read`,
`GET /api/me/settings`, `PUT /api/me/settings`, `GET /api/desk/outbox`,
`GET /api/rounds/:id/campaign`, `PUT /api/rounds/:id/campaign`,
`POST /api/rounds/:id/campaign/remind`, `GET /api/closures`, `POST /api/closures/impact`,
`POST /api/closures`, `PUT /api/closures/:id`, `DELETE /api/closures/:id`,
`GET /api/payroll/:month`, `POST /api/payroll/:month/close`, `GET /api/payroll/year/:year`,
`GET /api/me/statement`, `GET /api/desk/people/:id/statement`, `GET /api/desk-users`,
`PUT /api/desk-users`, `GET /api/reception/plate`, `GET /api/reception/today`,
`GET /api/reception/incidents`, `POST /api/reception/incidents`, `POST /api/reception/access`,
`DELETE /api/reception/access/:id`, `POST /api/reception/visitors/:id/arrived`, `POST /api/reception/let-in`, `GET /api/reception/taxis`, `POST /api/reception/taxis/:id`, `POST /api/me/incidents`,
`POST /api/me/incidents/:id/take`, `POST /api/desk/incidents/:id/close`,
`PUT /api/employees/:id/record`, `GET /api/me/life-events`,
`POST /api/me/suspensions`, `GET /api/me/desk-thread`, `POST /api/me/desk-thread`,
`POST /api/me/desk-thread/read`, `GET /api/desk/people/:id/thread`,
`POST /api/desk/people/:id/thread`, `POST /api/desk/people/:id/thread/read`,
`POST /api/desk/people/:id/address`.

**Grant model (Cyprien 10 Dec 2026).** Every granted request has a grant, and `ParkingRequest.grantIds`
lists them (oldest first; a move adds the next segment). Permits, carpool permits, subsidies and budgets are
made as before. New kinds: `days` (occasional and motorbike days: one grant per request, `dates` = its granted
days, each booking carries `grantId`; the gate list and occupancy still read the bookings), `visitor` (a host's
visitor days, `visitor` = the name) and `quota` (a granted quota increase: `quota.perMonth` for the period).
The kind `booking` is gone. An early end stores `endReason` (returned, switched, withdrawn, leaver, moved,
crewEnded, conditionUnmet, daysCancelled), `endedAt`, and for a move `replacedBy`. The state on a day
(starting, active, suspended, ended) is `grantStateOn(g, day)`, computed, never stored, so it cannot go stale.
`settleRequest` (engine/grantModel.ts) keeps this in line: the API runs it on the requests, bookings and grants
each write changed, the mock after every write, the seed on everything. `isPeriodGrant` = what "held" meant
before (permit, carpool permit, subsidy, budget). Not yet: the seed's Jan–Nov day history and visitor bookings
have no request, so no grant.

**Grants list and grant page (Cyprien 10 Dec 2026, G1-G4).** `GET /api/grants` lists who has what:
`state` active (default, running or suspended) / due (review in 14 days or a document due) / starting / ended / all,
`kind` all / permits / subsidies / carpool / days (day, visitor and quota grants only with `days`), `offerId`,
`siteId`, `carParkId`, `q` (name, plate, grant or request id), `limit`; `counts` per state with the other filters.
`GET /api/grants/:id` is the grant page (`GrantPage`, a `GrantDetail` plus state, gate plate, origin request and
round, payments this year, releases, previous / next grant, carpool crew). Builders in `contract/grants.ts`.

**Requests list and person Days tab (Cyprien 10 Dec 2026, Q5-Q6).** `GET /api/desk/requests` lists every request:
`state` open (default) / desk / employee (who has to answer) / granted / refused / closed / all, `offerId`, `siteId`,
`roundId`, `employeeId`, `byDesk`, `days` (day bookings, i.e. occasional, motorbike and visitor offers, are left out
unless `days=1`), `q` (name, request id, plate), `limit`; `counts` per state. `GET /api/desk/people/:id/days` (`?month=`)
gives the person's booked, waitlisted, cancelled, visitor and released days of a month, the permits running in it and
the months that have days. Builders in `contract/requestList.ts`.

**Desk note (Cyprien 10 Dec 2026).** One internal working note per person, request or grant
(`DeskNote`, `DeskNoteKind`; rules in `contract/deskNotes.ts`). `GET /api/desk/notes/:kind/:id`
(kind `person`, `request`, `grant`) answers `{ note }` (null when none), `PUT /api/desk/notes/:kind/:id`
(`DeskNoteBody { text }`) saves it in place, the previous text kept in `versions` (newest first, at
most 20; an empty text clears the note); `GET /api/desk/people/:id/notes` lists the person's notes
with text (their own, their requests', their grants'). Desk users who see the person page read
them; the mobility manager writes. Store collection `deskNotes`, read by no `/api/me` route: the
employee, and the desk's read-only "Open their app", never see a note.

**Day access and visitor plates (B4).** `Booking.plate` holds a visitor's car plate (`BookBody.plate`,
employee and desk visitor forms); the gate list and the plate lookup read it. Reception adds a plate
for today with `POST /api/reception/access` (`DayAccessBody`: car park, plate, name, optional
employee and note) and removes it with `DELETE /api/reception/access/:id`; the `DayAccess` keeps who
added it (`by`, `at`), lives in the meta singleton (`Meta.dayAccess`, no migration), and shows on the
gate list and today's list as `why: 'added'` with `addedBy`.

**Visitor arrival (Cyprien 14 Dec).** A visitor row of the gate list and today's list carries `bookingId` and,
once ticked, `arrivedAt`. Reception ticks a visitor in with `POST /api/reception/visitors/:id/arrived`
(`VisitorArrivalBody.undo` takes a mistaken tick back; only today's granted visitor bookings, 409 `arrived`
when already ticked); the booking keeps `arrivedAt`/`arrivedBy` and the host gets a note. When the demo clock
passes `arrival` + 30 minutes with nobody ticked in, the host gets one reminder (`lateNoticeAt`;
`contract/visitorArrival.ts`). The host's visitor day (`HeldDay.arrivedAt`) shows the time.

**Medical parking, prorated amounts, payslip (B6, run 4 Y3, Y8, QW5).** `Offer.maxStayDays` makes
an offer temporary (demo `temporary-medical`, 90 days): `POST /api/me/requests` needs `period`
(From to Until, from today, at most that many days; 400 otherwise) and the document kind
`medicalCertificate`, whose `coversPeriod` the desk types (`certificateCover` compares it with the
stay). The grant ends on Until; five days before, the clock sends one `reminder` news
(`Grant.endReminderAt`, `endRemindersDue`). `CreateRequestBody.extendsGrantId` asks to extend: the
period starts the day after the grant (409 `notExtendable` once it has ended, `alreadyAsked` while
one waits); granted, the same grant runs to the new Until (`extendedGrant`, change key
`grant.change.extended`). `GET /api/me/grants` answers `MyGrant` (a `Grant` with `pay`: a yearly or
monthly subsidy's `SubsidyPay`: monthly amount, `heldChf` prorated by day exactly as the ledger, first
payslip; and `gapBefore`: days with no permit and no subsidy before it). `GrantPage.pay` is the same
for the desk. `MyOffer.yearlyChf` is a PT subsidy's yearly amount for the person, so the form shows
what a start date pays (`yearlyAmountFor`) and warns about days with nothing (`gapBefore`).
`LeaveResult.notWorkingDay` warns when the last day is a weekend or holiday; `named[].pay` says what a
subsidy still pays. Helpers: `engine/subsidyPay.ts`, `engine/temporary.ts`.

**Reception, roles and HR records (B5, run 4 Y4, Y5, QW1).** `GET /api/reception/plate` also
knows a permit holder who released today (`why: 'releasedToday'`, `released { id, rebooked }`,
`freeDaySpaces`), a plate that counts from a later day (`plateFrom`), and searches a name (text with
no digit: `byName`, `matches`, at most 8, staff of reception's sites). `POST /api/reception/let-in`
(`LetInBody`) takes a released day back (no release credit) or, when it was rebooked, puts the
holder on a free day space (409 `noFreeSpace` otherwise). Employees report "Someone is in my space"
or "Area full" with `POST /api/me/incidents` (`MeIncidentBody`; `Incident.reportedBy: 'employee'`,
kind `full`), which answers the nearest free day space (`NearestSpace`); `POST
/api/me/incidents/:id/take` books it today at no charge (`Booking.incidentId`, left out of the
ledger). `Inbox.incidents` lists open incidents for the dashboard; `POST /api/desk/incidents/:id/close`
closes one. HR writes staff records (`ROLE_ACCESS.hr.write` has `employees`; `HR_PERSON_WRITES`:
ask on someone's behalf, log a call, suspend or resume a grant): `PUT /api/employees/:id/record`
(`StaffRecordBody`: contract %, a joiner's first day). A suspension past the last grant held keeps
`carriesTo`; the next grant of the same kind carries the rest (`carrySuspensions`).

**Roles (P8, built).** `contract/reception.ts` decides who reaches what, for the API (`app.ts`
calls `Service.roleAllows` before every route): a route belongs to the desk
areas of its screens (A2 = inbox and people, A13 = people, A14 = reception; payroll routes =
`payroll`; `PUT /api/desk-users` = `users`). A desk role needs one of them in `ROLE_ACCESS.see`,
and in `write` for a write (what-if, eligibility count and closure impact count as reads). Shell
reads (`GET /api/company`, `/company/config`, `/desk-users`) are open to every desk role, the
offers and staff list to all but reception. Refusals are 403 `notForRole` or `readOnly`. A handler
that lets a read-only role change one area calls `svc.deskWrite(who, area)` (P7: HR closes the
payroll month; P7 decided HR only, not the mobility manager). Reception works for
`DeskUser.carParkIds` only (403 `notYourCarPark`), never gets an employee id, and cannot open proof
files. A P task that adds a desk screen adds its path to `PATH_AREAS` in the desk's `lib/roles.ts`
(an unknown path falls back to the area of the same name, else the inbox).
P1 landed (search and person page): the API (`routes/people.ts`) and the fixture API share the
builders of `contract/person.ts` (`search`, `personView`, `personHistory`, with a `PersonSource`
of plain collections). Later tasks feed their collections into `PersonSource` (contacts, desk
thread, incidents) and the person page shows them. Additive fields: `PersonView.quota`,
`PersonHistoryItem.offer`, `event` (the request event, worded like A2's history) and `sentence`.
History `kind` takes several kinds, comma-separated. "See their app" runs the person's own
`/api/me` GETs and the T14 filter.

Rules the tasks share:

- **Privacy (T14) holds.** Reception (P8) sees name, department, internal phone, why allowed and
  space; never commute, address, payroll or history. Employee answers still go through
  `forEmployee`. Contact files are desk-only like proofs.
- **One sentence everywhere.** The line on the person page, the home card, the e-mail and the
  inbox say the same thing from the same `TextRef` / `Localized` (R6 wording rules).
- **Dates are inclusive last days** (`to`, `lastDay`, `endedOn`, closure `to`), like T5's `endedOn`.
- **Actions from a date.** Grant actions (P3), closures (P6) and suspensions (P9) change what
  happens from a date; the ledger and the gate list read them; P7 shows the payroll effect.
- **History.** Anything done for a person (P2 `madeBy`, P3 `changes`, P8 incidents, P9 thread) is
  findable by P1's history; P1 reads collections that are empty until their task lands.

### P3 built: grant terms and grant actions

- Rules in `engine/grantActions.ts` (exported from `@pareto/parking`), used by the API
  (`apps/parking-api/src/routes/grants.ts`, the decide path in `routes/desk.ts`) and the fixture API.
- `POST /api/desk/decide` with `terms` (grant, upholdAppeal): car park, pool, space (pinned, else the
  first free named space; reduced mobility goes to the car park's reduced-mobility pool), from, to,
  `reviewOn`, `condition`. The price follows the car park (offer version of the request). A condition
  is sent as a T18 `askDocument` message (`condition.messageId`); `proofValid` on that request marks it
  met; with `ifMissing: 'remindThenEnd'` the grant ends on `endOn` when the demo clock passes it.
  `preview: true` saves nothing and answers `preview` (sentence + `effects`). Terms or preview with any
  other decision are rejected.
- `POST /api/grants/:id/actions` (`dryRun` answers without saving). A move from a later date ends the
  grant the day before and makes `<id>-m<n>` at the new car park; an end, a move or a shorter `to`
  hands the space to the waitlist from the next day (T13 `promoteWaitlist(freed.from)`).
  Suspensions: no fee or subsidy (ledger basis "13/31 days, 18 suspended"), the person is off the gate
  list, the space counts as released into the occasional pool (occupancy, `freeSpaces`), the place is
  kept. `plateOn(grant, date)` gives the gate plate (vehicle change from its date).
- Change lines and effects are `TextRef`s whose words (four languages) are `GRANT_WORDS`;
  `grantText(ref, today)` renders them, so the desk and the employee read the same sentence.
- T18 offered space on a request already granted: accepting moves the held permit (from the
  proposal's period start, today at the earliest); days on a held request are still refused
  (`answerProblem(…, holdsSpace)`).

### P2 as built (contacts and acting on behalf)

- Shared builders in `contract/contacts.ts`: `contactProblem`, `newContact`,
  `updatedContact`, `listContacts` (`?open=true` = follow-ups not done, earliest first),
  `freeOver` (fewest free spaces over the dates, optionally with a feature), `onBehalfCheck`.
- `OnBehalfCheck.lines` keys: `check.eligible`, `check.rule` (params `fr`/`en`/`de`/`it`: the rule's
  words), `check.alreadyAsked`, `check.alreadyHeld`, `check.givesUp` (a "one of" group: what ends
  on `endsOn`), `check.alongside`, `check.free` / `check.freeFeature`, `check.quota`,
  `check.skipsQuota`. Offer names travel as `offerId`, car parks as `carParkId`.
- Acting for a person runs the employee's own code (`createRequest`, `bookFor`, `releaseFor` in
  `apps/parking-api/src/routes/me.ts`) with `Acting`: `madeBy` on the request, bookings and
  releases, the request's first history line by the desk user with "made by the desk from an
  e-mail" (`madeByText`), and the person's monthly quota skipped. A contact's files join the
  request's proofs; the contact lists what was made (`requestIds`, `bookingIds`, `releaseIds`).
- Additive contract fields: `FileUploadBody.employeeId` (the desk uploads a file for a person; it is
  stored as theirs), `SeedFile.contacts`.
- Demo seed: offer `temporary-medical` ("Temporary parking (medical)", type `monthlyPermit`,
  desk review, free, no exclusivity group, Cyprien 9 Dec); contacts `C-0001` Anne (E-0010) e-mail
  with `certificat_medical.pdf`, `C-0002` Camille's call today 09:12, `C-0003` Daniel (E-0019),
  call back today.
## Closures with dates (P6, built 10 Dec 2026)

Rules in `engine/closures.ts`; routes in `contract/closures.ts` (`closureOps`, shared by the API's
`routes/closures.ts` and the fixture API). Desk: "Closures" on each car park card of A4
(`screens/Closures.tsx`), `OccupancyCell.closed` shown in A7.

- **Spaces closed per pool**: all in the pool named (`poolIds[0]`), else spread over the car
  park's pools by size. Only `applied` closures count; drafts change nothing.
- **Who is hit** (working days from today): per pool, permits past its capacity less the closure
  (named spaces first, then holders of the closed featured spaces, then a lottery seeded by the
  closure, so the same people every day), then the last granted bookings. `POST /api/closures/impact?id=`
  leaves the closure being edited out of those already applied. No end date: the next 42 days.
- **Fixes**: a move, day by day, to a free space of the same car park (occasional, reserve,
  yearly), then the site's other car parks; people on EV or accessible spaces go to pools with
  that feature first (K1). Else permits get `CompanyConfig.closureCompensation` (default: the
  release credit a day, `closureCompensationOf`), bookings are cancelled (nothing charged).
  The desk may change each person's fix (`ClosureBody.fixes`).
- **Applying**: a moved permit stays one grant; the fix on the closure is read by occupancy (off
  its pool, held in the pool it moved to), the gate lists and the ledger
  (`closureCredit` lines, in payroll `subsidies`). Bookings hit are moved or cancelled. One
  `Notification` (`kind: 'closure'`) per person and grant or booking, written to the
  `notifications` collection for P5 to show and e-mail; no other person's name.
- **Changing an applied closure** works its fixes out again; **cancelling** gives the spaces
  back. Bookings already moved or cancelled stay so in both cases.
- Demo: `CL-0001`, a draft at the Renens lot (12 spaces, 14 to 18 Dec, row C resurfaced).
- Not done: yearly round capacity ignores closures (the desk sets it); the daily round's
  featured EV spaces (`featuredFree`) do not subtract closed featured spaces.

### Telling people: `notify()` (P5, landed)

- **News comes by itself for decisions and desk messages.** After every write route, the API
  (`apps/parking-api/src/notify.ts`, `afterWrite`) and the fixture API (`afterWrite` in
  `fixtureApi.ts`) run `newsFromChanges` (`contract/notify.ts`): each request whose decision changed
  and each new desk message (T18) becomes a `Notification` for its owner, plus an `OutboxEmail`
  per their choice (`each` now; `digest` once a day at `CompanyConfig.notifications.digestAt`,
  default 17:00, except urgent news: offered spaces and round results; `off` none). The employee
  who made the write gets no news of it.
- **Other events call it.** P3 (grant changes), P6 (closures), P7 (statements), P9 (desk thread)
  build a `News` (`employeeId`, `kind`, `title`/`body` in every language, ids, one `action`) and call
  `notifyEmployee(svc, news)` in the API, `notifyOne(news)` in the fixture API. Never put a
  colleague's or a desk user's name in it.
- **Campaigns** (`contract/campaign.ts`): `campaignOf(round)` = the stored campaign or one built
  from the round's dates with default messages; announce and reminder steps go out on their day
  while requests are open (clock or save); results go out on publish with the message of each
  person's outcome (`{firstName}`, `{place}`, `{appealUntil}`, `{offer}`); "who has not asked" =
  holders whose grant ends and last waitlist, with no request since the round opened.

## Privacy between employees (T14, 9 Dec 2026)

An employee never sees another employee's name, id, e-mail, plate or home address, nor which desk user
did something. Both the API (`app.ts`) and the fixture API run every answer to an employee through
`forEmployee` (`contract/privacy.ts`): any desk user id reads `"desk"` (`DESK_AUTHOR`, shown
"Mobility desk"), and the desk task card (`RequestDetail.task`) is left out. Carpool is the one
opt-in: who invited you, or whom you invited, shows by first name and initial; full names once
both accepted. The desk keeps full names (no min-5 aggregation). `GET /api/demo/users` (the role
switcher) is demo only. `apps/parking-api/test/privacy-t14.test.ts` walks every employee GET as each
persona and crew member, before and after a day of activity, on the API and the mock. Not
covered: what the desk types in free text (reasons, messages).

## Fleet and business trips (F0, 10 Dec 2026)

Pool vehicles per site, the employee's trip for work under the company's travel policy, pool
vehicle bookings with check-out and return, damage reports, and refunds of trip mobility costs
priced by Paths. Review page: project files `reviews/fleet/index.html`; mockups
`specs/fleet-mockups/` (canvas https://claude.ai/artifact/NeyNjkTcDhq8v1HCwuQF3o). Same desk and
employee apps; code in its own folder (`src/fleet/`), product name later.

Decisions (the review page's suggestions, accepted by Cyprien): pass type and zones declared and
checked against the PT subsidy proof, the part outside the pass priced from the last stop inside
it; refund basis is company config (half-fare, 2nd class; 1st above 2 h each way); no approval
inside the policy, desk approval outside it, claims within 5 % of the Paths reference approved on
sending; pool cars hold spaces of a `fleet` pool; trips from home refund the shorter of home and
site to the place (company option); the employee pays and claims (company SBB account later);
private use later; e-bikes booked like cars; Mobility shown as a partner with a link, never booked.

| What | Where |
|---|---|
| Domain: `FleetVehicle`, `FleetCategory`, `VehicleBlock`/`BlockFix`, `FleetBooking`, `DamageReport`, `Place`, `BusinessTrip`, `TripOption`, `PolicyVerdict`, `RefundReference`/`PricedLeg`, `ExpenseClaim`, `PtPass`, `DrivingLicence`, `TravelPolicy` | `../fleet/types.ts` (re-exported by `../types.ts`) |
| `CompanyConfig.travel` (read with `travelPolicyOf(config)`, tool defaults `TRAVEL_DEFAULTS`), `Employee.ptPass`, `Employee.licence`, rule field `drivingLicence` (`licenceValid`, `../fleet/licence.ts`), pool purpose `fleet`, ledger kinds `travelRefund` and `fleetUsage`, notification kinds `fleet` and `travel` (+ `fleetBookingId`, `tripId`, `claimId`) | types, `config.ts` |
| DTOs per screen; `FLEET_PENDING_GETS` (empty answers; `null` = 404 for one thing by id) | `fleet.ts` |
| `HomeView.fleetToday` (F6), `HomeView.tripsToClaim` (F7) | `dto.ts` |
| Desk areas `fleet` (A15, A16, A18) and `travel` (A17, A18); HR and finance read `travel`, finance reads `fleet` | `daily.ts` `ROLE_ACCESS`, `reception.ts` |
| `data/demo/fleet.json` (`FleetFile`: vehicles, places; F1 adds blocks, bookings, damage, trips, claims, passes, licences), made by `data/demo/fleet.ts` from `synth.ts`; `data/demo/business-trips/<fromId>--<placeId>.json` (`BusinessTripFile`, F3 records them); `Fixtures.fleet`, `Fixtures.businessTrip()` | `../fixtures.ts`, `node/loadFixtures.ts`, parking-ui `mock.ts` |
| API store collections `fleetVehicles`, `places`, `vehicleBlocks`, `fleetBookings`, `damageReports`, `businessTrips`, `expenseClaims` (seeded from `fleet.json`), Postgres migration `009_fleet` | `apps/parking-api` |

Screens: employee E8 Trip for work (search, train detail, pool car), E9 My vehicle booking, E10
Claims; desk A15 Fleet calendar, A16 Vehicle detail, A17 Trips and claims, A18 Fleet and travel
report, A19 Travel policy. Every route below starts in `PENDING_ROUTES`, naming its task.

| Task | Routes |
|---|---|
| F5 fleet desk (A15, A16) | `GET /api/fleet/calendar`, `GET /api/fleet/vehicles`, `GET /api/fleet/overview` (Fleet screens 11 Dec: header tiles and Needs you), `POST /api/fleet/vehicles`, `GET /api/fleet/vehicles/:id`, `PUT /api/fleet/vehicles/:id`, `DELETE /api/fleet/vehicles/:id` (B2: only while it has no booking, block or damage report; plate and space refused twice), `POST /api/fleet/vehicles/:id/damage`, `GET /api/fleet/blocks`, `POST /api/fleet/blocks/impact`, `POST /api/fleet/blocks`, `PUT /api/fleet/blocks/:id`, `DELETE /api/fleet/blocks/:id`, `POST /api/fleet/bookings`, `GET /api/fleet/bookings/:id`, `PUT /api/fleet/bookings/:id`, `DELETE /api/fleet/bookings/:id`, `POST /api/fleet/damage/:id/decide`, `PUT /api/fleet/damage/:id` (run 3: the desk corrects an open report's text or severity; the old text stays in `corrections`), `POST /api/fleet/bookings/:id/check` (Cyprien 14 Dec: return check after the return time, `ReturnCheckBody`: car there, key in the box, odometer, energy, condition; a car still out but found returns the booking; damage opens a report; Needs you kind `returnCheck` for returns of the last 14 days not checked, until the vehicle goes out again: then the check is refused 409 `outAgain`)  Landed (F5): shared ops `contract/fleetDesk.ts` (`fleetDeskOps(store)`), API `routes/fleet.ts`, mock. Applying a block or a desk change sends notify() news (kind `fleet`, `fleetBookingId`); a cancelled block leaves moved bookings where they went. `GET /api/fleet/bookings/:id` landed with F6 (`fleetBookingView`). `News` carries `fleetBookingId`, `tripId`, `claimId` (copied onto the notification). F10: on `POST`/`PUT /api/fleet/vehicles` an optional field sent as `null` is cleared; `internalPrice.perKmChf` must be a finite number. Company places (`POST`/`PUT /api/places`) need a role that writes `config` or `fleet` (HR reads them, F10); `Place.contact` and `Place.archivedOn` are optional. HR writes `travel` (decides claims and trips) since F10 Q1. |
| Y10 driving licences (A16, B7) | `GET /api/fleet/licences`, `PUT /api/fleet/licences/:employeeId`, `DELETE /api/fleet/licences/:employeeId`  Rules in `contract/licences.ts` (`licenceList`, `licenceState`: expired, seen over `recheckMonths` ago (`recheck`), ends within 60 days, valid; `due`: bookings waiting for a check). The desk records categories and an optional end date (`DrivingLicence.expiresOn`), seen now by the desk user. `POST /api/fleet/bookings` refuses a vehicle at another site than the person's with 409 `vehicleOtherSite` (message = vehicle and place) unless `otherSiteOk: true`. The fleet manager reads `GET /api/reports/fleet` without claims, costs per cost centre or employee ids (`fleetReportForFleet`). `VehicleDetail.lastTrips[].from/to` carry the hours. Y7: `MyOffer.checks` (`RuleCheck[]`, every condition met or not with the person's value) and `MyRequest.scoreWords` (score parts in words), from `ruleChecksFor` / `scoreWords` in the engine. |
| F6 trips and bookings (E8, E9) | `GET /api/places`, `POST /api/places`, `PUT /api/places/:id` (desk: change a company place; `archived` takes it off the search for new trips, past trips keep it), `GET /api/desk/places` (Business trips › Places, `DeskPlaceRow`: trips, planned, last trip; `archived=1`), `POST /api/me/places`, `POST /api/me/trips/search`, `GET /api/me/trips`, `GET /api/me/trips/:id`, `GET /api/me/trips/:id/fleet`, `POST /api/me/trips/:id/choose`, `DELETE /api/me/trips/:id`, `GET /api/me/fleet-bookings`, `GET /api/me/fleet-bookings/:id`, `POST /api/me/fleet-bookings/:id/checkout`, `POST /api/me/fleet-bookings/:id/return`, `POST /api/me/fleet-bookings/:id/damage`, `PUT /api/me/fleet-bookings/:id`, `DELETE /api/me/fleet-bookings/:id`  Landed (F6), with `GET /api/fleet/bookings/:id`: shared ops `contract/trips.ts` (`tripOps(store)`), booking view `contract/fleetView.ts` (`fleetBookingView`: key code from 24 h before, `can` flags, last return without names), API `routes/trips.ts`, mock. A search fills `BusinessTrip.facts` every time. Trips come from live Paths (`PARKING_LIVE_API_URL`), else a recorded answer for that date, else an estimate (`contract/tripEstimate.ts`, `TripView.source: 'estimate'`, hint `travel.hint.estimate`) until F3 records business trips. Licence check at pick-up (Cyprien 14 Dec 2026, `fleet/licence.ts`): the licence no longer decides who may book; when the desk has not seen it, or saw it longer ago than `TravelPolicy.fleet.licenceCheck.recheckMonths` (12), it ended, or lacks the vehicle's category (`FleetVehicle.licenceNeeded`, default B for cars and vans), the search hints `travel.hint.licenceBy` (`params.when` = the deadline: `deadline.workingDaysBefore` working days before pick-up at `deadline.at`, default 1 day, 17:00) or `travel.hint.licencePickUp`, choose answers `travel.done.fleetLicence(PickUp)`, `FleetBookingView.licenceCheck` is set, no key code and no check-out until the desk records the licence (`PUT /api/fleet/licences/:employeeId`). When the key window (45 min after pick-up) ends first, the booking closes as `noShow` with `noShowReason: 'licenceNotChecked'`, no charge, a `fleet` news to the person (`licenceNoShowsDue`, clock tick in the API and mock). The desk sees these bookings in Fleet › Needs you (`FleetNeed` kind `licence`, next 7 days) and Driving licences (`LicenceList.due`, next 14 days; `#/fleet-licences/<employee>` opens the form; state `recheck`). Desk bookings for someone are no longer refused for a licence. Choosing a pool car again cancels the previous booking; cancelling a booking puts the trip back to draft; an approval-pending trip holds a confirmed booking (F7 cancels it on refusal). Planned trips in the past read as done; `giveBack` marks the trip done and sets the internal charge. Employee screens: tab Trips (`#trips`, `#trips/<id>`, `/train/<pid>`, `/car`, `#trips/booking/<id>`), Home `fleetToday` card. |
| F7 claims (E10, A17) | `GET /api/me/claims`, `POST /api/me/claims`, `PUT /api/me/pt-pass`, `GET /api/travel/inbox`, `GET /api/travel/claims`, `POST /api/travel/claims/:id/decide`, `GET /api/travel/trips`, `GET /api/travel/trips/:id`, `POST /api/travel/trips/:id/decide` |
| F8 fleet report (A18), landed | `GET /api/reports/fleet` (contract/fleetReport.ts), `GET /api/exports/scope3-cat6.xlsx` (report/fleetWorkbook.ts) |
| F9 travel policy (A19) | `POST /api/travel/policy/preview` (landed: shared op `contract/travelPolicy.ts`, API `routes/travel.ts`, mock; body `{ policy, tripId? }`, answers the trip's options under the edited and the saved policy, `changed`, `samples`, `problems`). The policy is saved with `PUT /api/company/config { travel }`, checked by `travelPolicyProblems`. Trips keep `BusinessTrip.facts` (what the search knew, PT rides with fares) so a later policy can be previewed. Onboarding step `travel` (optional) |
| F7 claims (E10, A17) | Landed: shared ops `contract/claims.ts` (API `routes/claims.ts`, mock). `GET/POST /api/me/claims` (prompts from done PT and own-car trips with the Paths reference kept on the trip, pass coverage left out; within `claims.autoApproveWithinPct` approved on sending, else `stops`), `PUT /api/me/pt-pass` (declared), `GET /api/travel/inbox` (claims waiting, trips asking the desk or with a reason, open damage), `GET /api/travel/claims`, `POST /api/travel/claims/:id/decide` (`refundReference` = min(reference, claimed), `refundClaimed`, `refundAmount`, `refuse` and `ask` need a note), `POST /api/travel/trips/:id/decide`. Approved claims carry `payrollMonth` (this month until its cut-off, else the next open one) and become `travelRefund` ledger lines (`ProcessContext.claims`), wage code `CompanyConfig.payroll.wageCodes.travelRefund`; shown as `paid` once that month closes. Not in payroll "changes since last month" (per trip). `HomeView.tripsToClaim`. Demo receipts `sample-receipt-EC-*` open as generated PDFs. Since 10 Dec: `POST /api/me/claims/:id/answer` (`ClaimAnswerBody`: the person answers the desk's last question, `questions[].answer`; demo EC-00507 Ines asked); a train ticket may be claimed before the trip (`ClaimPrompt.beforeTrip`, not counted in `tripsToClaim`); several claims per trip (a second ticket is checked against what the Paths price leaves; km once per trip). J0-J3 (Cyprien 10 Dec): a trip is the parent of its claims; a claim sent without `tripId` records a past trip first (`BusinessTrip.recordedAfter`, `ClaimBody.to`); `GET /api/travel/trips?view=todo|upcoming|travelled|all&month=&employeeId=` → `TripList` (rows with policy check, phase, company cost of the pool vehicle, refunds, claims waiting) and `GET /api/travel/trips/:id` → `TripDeskView` (chosen option, Paths budget used/left, every claim, booking, history, `can`); no bulk decision (the bulk route was removed: each ticket is checked); a reason given is inside the policy (no approval; refusable before the trip; not in `/api/travel/inbox`); `PayrollMonthView.travel` lists the month's refunds per person |

Rules the tasks share (F2 writes them in `src/fleet/`, pure, used by the API and the mock):
availability of a vehicle for a window (bookings, blocks, buffer after each booking per kind,
handover each side), category assignment (any free vehicle of the category, same car park first),
block clashes and proposed moves, the policy verdict of each option, the refund reference (class,
half-fare, pass coverage, from-home rule) and the claim check (auto-approve within the tolerance,
else `ClaimStop` reasons). Privacy (T14) holds: an employee never sees who else booked a vehicle;
passengers are named only by the driver.

## Address corrections (AG0, 10 Dec 2026)

Review: https://claude.ai/artifact/KhH8TEgFvdydHsJkaCMKNu (Cyprien took every recommendation). A
**correction** of the address on record is not a **move**: it was always true, so it applies at
once (no date) and rounds not yet published read it; a move keeps T8's date rules. Helpers in
`contract/addressCorrection.ts`, API in `apps/parking-api/src/domain/correction.ts`.

- `AddressChangeRequest.kind` (`move` | `correction`, absent = move), `origin` (`employee`, `hr`,
  `desk`, `appeal`, `ask`, `upload`), `askId`, `appealOf`, `note`, `needsDesk` (`CorrectionCheck`),
  `reviews`. Pin fixes (Employees list, the request's Fix address) write a correction record too.
- `HomeAddress.doubts` (`AddressDoubt`: register field mismatches, `fallback`, `farFromTown`) and
  `confirmed { by, at }`; `pinLevel()` reads a home in one word, `homeToCheck()` says which the
  "Addresses to check" list shows (not confirmed and not a clean house match).
- An employee's correction is taken at once unless `correctionChecks()` finds a reason
  (results change, the register does not find the house, the pin moved over 200 m from the
  register's point); then the desk decides it with `POST /api/desk/address-changes/:id/decide`.
- The desk and HR (write area `employees`) correct directly. A published yearly round is never run
  again: a request whose result would now be better gets inbox reason `addressCorrected`
  (actions `upholdAppeal`, `keepResult`).
- `AddressAsk` (store `addressAsks`): the desk or HR asks people to confirm their home; due in 5
  working days, one reminder when the clock passes it; answered by confirming, correcting or moving.

| Task | Routes |
|---|---|
| AG0/AG2 employee | `POST /api/me/address/correct`, `POST /api/me/address/confirm`, `GET /api/me/address/ask` |
| AG4/AG5 desk and HR | `POST /api/desk/people/:id/address/preview`, `POST /api/desk/people/:id/address/correct` (`appealOf` from an appeal) |
| AG3 asks | `GET /api/desk/address-asks`, `POST /api/desk/address-asks`, `POST /api/desk/address-asks/:id/cancel` |
| Address checks (11 Dec) | `GET /api/desk/address-checks` (`AddressCheckItem[]`: statements waiting for the desk and doubtful homes a request depends on, by due date), `POST /api/desk/people/:id/address/ask-hr` (`HrAskBody`; an `AddressAsk` with `to: 'hr'`), `POST /api/desk/address-asks/:id/answer` (`HrAnswerBody`, HR answers) |

Address checks (Cyprien 11 Dec 2026, review https://claude.ai/artifact/VKwuwkzT2ZYcDVycUappVg):
the address on record decides permits, so only the desk or HR sets it. `POST /api/me/address/correct`
never applies: it is a statement the desk checks (`needsDesk` always holds `employeeStated`; no pin
is taken from the employee). `POST /api/me/address/confirm` answers an ask, and does not mark the
home checked (`pinLevel` ignores `confirmed.by: 'employee'`). An appeal may carry `address`
("my address on record is wrong"): a pending correction with `origin: 'appeal'` and `appealOf`.
`readsCommute(offer, policy)` (contract/addressCheck.ts): rules or round tiers read a commute field;
a desk-reviewed request under such an offer with a doubtful home gets `addressFailed`. Subsidies
are never recomputed on an address change.
| AG6 HR | `GET /api/exports/address-corrections.xlsx` (`since`, default 1 Jan; corrections for HR to apply; no write-back). Upload keeps a file address that is the same place spelled otherwise, or an approved move waiting for its date (`UploadResult.addressesKept`); a real change is a move from today (`origin: 'upload'`), requests checked again once located |
| Tables (15 Dec) | One list contract for the desk lists (`listQuery.ts`): `q`, `sort` (`key` or `-key`), `page`, `pageSize` (50, at most 200) and the list's filters; `GET /api/employees` adds `ratio` (`lt15`, `15to25`, `gt25`) and `byRatio`; `GET /api/grants` and `GET /api/desk/requests` read `sort`, `page`, `pageSize` (older `limit`/`offset` still read). `GET /api/exports/list.xlsx` and `GET /api/exports/list.csv` (`list` = employees, grants, requests; `cols` = `key:Label|…`; `values` = `field.value:Label|…`; `lang`) export every matching row in the sort shown; logged as an export with a reason. TB3-TB7 (16 Dec): `GET /api/fleet/licences` reads `q`, `state`, `siteId`, `cat`, `sort`, and pages only when `page`/`pageSize` is given (`total`, `bySite`, `byCategory`); route-backed exports (`ROUTE_EXPORT_LISTS`: licences, gate, trips, places, crews, deskUsers, vehicles) read the rows of the list's own route as the user may see them, `cols` keys are paths in a row (`licence.expiresOn`), `ids` keeps the rows the screen's search and filters kept; the role is checked on the list's route. Search rule everywhere: `textMatches` (every word in some field, accents, case and plate spaces ignored) |

## Audit log (A0, 10 Dec 2026)

Every action by everyone (desk users, employees, system jobs, the clock) as one event, so a
decision can be audited later: ISO 27001 A.8.15/A.8.16/A.5.33, Swiss DPO Art. 4 (logging), nFADP
and GDPR retention and erasure. Review page: https://claude.ai/artifact/1u42yRvR4ikKaY1L9zPL9r
(project files `reviews/audit-log/index.html`). Cyprien approved all 13 recommendations on 10 Dec.

| What | Where |
|---|---|
| `AuditDraft` / `AuditEvent` (actor, `onBehalfOf`, `viewAs`, `via`, action, category, outcome, source, subjects, field diffs, `why`, `sensitive`, `count`, `file`, `ctx`, `cause`, `seq`/`prev`/`hash`), `AuditSeal`, streams `changes` / `access` / `security` | `audit.ts` |
| `AUDIT_WRITES`: action name and category of every route that may save (fixed names, a test checks every route) | `audit.ts` |
| `AUDIT_READS`: how each read is logged (`own` never, `names` when the desk or system reads, `sensitive` synchronously, `export` always with a file entry); `FILE_READ` for `/api/files/:id` | `audit.ts` |
| Builders, pure: `auditFromWrite` (parent event from `DocChange`s and the meta before/after), `auditSystem` (follow-ups with `cause`), `auditRead`, `auditRefusal`, `auditSignIn`; `diffDocs`, `metaChanges`, `sensitiveOf` | `audit.ts` |
| Chain: `canonicalJson`, `lineHash` (SHA-256 of prev hash + line), `chainLine`, `verifyChain` (gaps, prev, hash, seals) | `audit.ts` |
| Rules decided: retention `AUDIT_RETENTION` + `AUDIT_RETENTION_LIMITS` + `retentionMonths(category, config)` (Q5), own file `ownFileAllowed` (Q10, `DeskUser.employeeId`), `reasonRequired` / `fileReasonRequired` (Q11), alerts `AUDIT_ALERTS` (Q12), `CompanyConfig.audit` | `audit.ts`, `../types.ts` |
| Role `auditor` (area `audit`; sees `audit` and `people`, writes `audit` = closes alerts only); demo user `desk-audit` (Sabine Mettler); screen A20 | `daily.ts`, `reception.ts`, `data/demo/synth.ts` |

How the API uses it (A1): in `app.ts`'s write loop, take `Db.changesOf` for every collection
before `afterWrite`/`settleGrants` (the route's own changes, `auditFromWrite`), again after them
(`auditSystem` with `cause`), with the meta copy from `Db.begin`; append in the same transaction.
Reads (A3): `auditRead` after the handler, before the answer for `readIsSync` classes. The fixture
API does the same in `handle()`. "Open their app" must send the desk user and `viewAs` (A3).

| Task | Routes |
|---|---|
| A2 storage and seal | `GET /api/audit/status`, `POST /api/audit/verify`. Landed with A1 (see below) |
| A4 audit screens (A20, person Audit tab, History tabs) | `GET /api/audit`, `GET /api/audit/people/:id`, `GET /api/audit/history/:kind/:id`, `POST /api/audit/export` |
| A5 alerts (landed; `?state=open` or `closed`, close body `{ note? }`, auditor) | `GET /api/audit/alerts`, `POST /api/audit/alerts/:id/close` |
| A5 erasure (landed; auditor, reason required) | `POST /api/audit/people/:id/erase` |

All have landed. A5 alerts: rules in `auditAlerts.ts` (`alertsFor` over new lines with an
`AlertWatch`, `chainAlert`, `alertsOf` builds `AuditAlert` from the lines, `roundRunningAt`,
`offHours`). An alert is a security line `alert.raised` (actor `system:alerts`, `AuditDraft.alert`
= rule, the lines that raised it, who); closing is the write `audit.alert.close` (subject kind
`alert`, note in `why.reason`). The API's `AuditLog` runs the rules after every kept batch
(`AuditOptions.alertCtx`) and on failed chain checks; the mock runs them once over the demo
history (which has two late payroll exports). Times are the tool's (`appAt`).

A5 retention and erasure (Cyprien 10 Dec: redaction, not crypto-shredding): `AuditEvent.redacted`
says what was taken out of a line and why. The line keeps its place and stored hash; `verifyChain`
does not recompute a redacted line's hash but checks the links around it and `redactionAllowed`
(retention only past the category's least time, `AUDIT_RETENTION_LIMITS`). `retentionDue` +
`redactForRetention` (body, or only `ctx` after 13 months), `redactForErasure` (values of changed
fields, reason, file, ctx; ids, actions, outcome stay). The API purges when the status is asked
(`AuditLog.purgeDue`, one `audit.purge` line), Postgres allows the update only under
`set local audit.redact = 'on'` (migration `013_audit_redact`). Erasing the person's record
itself is not built. Q11 health proofs: `hasOpenRequest`; `/api/files/:id` answers 400
`reasonRequired` to the desk without one (header or `?reason=`). `GET /api/audit/history/:kind/:id`
is open to the areas that can open an item (A4 checks the item); the full log, the person Audit
tab, export and alerts are the auditor's. Reading or exporting the log is itself logged.

A1 + A2 landed (10 Dec): `apps/parking-api/src/audit.ts` (`AuditLog`: chains per company and
stream, tails move only once the store has the lines; `forWrite` = parent + `system.afterWrite` and
`system.settleGrants` follow-ups with `cause`; `forSave` for saves outside a write route, data jobs
as `system.dataJobs`; demo reset/blank as one line, the log survives them). Every write route's
lines go to `Store.apply` with its changes (`ChangeSet.audit`, same transaction); refusals 401/403
and Q10 (`ownFile`, 403) go on the security chain. `Db` keeps a copy of each document's value
before the first write (`auditChanges()`, `metaAtBegin()`). `AuditDraft.appAt` = the demo clock;
`at` = server UTC. Postgres: schema `audit` (migration `011_audit`: `lines`, `subjects`, `seals`,
triggers refusing update and delete). Seals: `sealDue` signs each finished UTC day's last line
(HMAC, `PARKING_AUDIT_KEY`, else a demo key marked `demo-hmac-sha256:`), hourly in server.ts and on
`GET /api/audit/status`; `verify` walks the chains and the seals. The mock keeps no log yet (A4).
Not yet: mandatory reasons in the screens (Q11, with A4: the API does not
refuse a missing reason yet except where routes already did), round seed and config version in
`why`, month partitions and purge (A5).

A3 landed (10 Dec): reads go on the `access` chain from `logRead` in app.ts (`auditRead` with
`readFacts` from `apps/parking-api/src/auditReads.ts`: count of a list, people named, health data via
`isHealthOffer`). Exports, files and sensitive reads are kept before the answer leaves (no line, no
data: 503 `auditUnavailable`; file and CSV/XLSX bytes hashed, query kept as `file.filters`); other
reads are batched (`AuditLog.queue`, every second or 200 lines). Employees' own reads make no line.
`/api/files/:id` opened by the desk = `file.open`. Worker routes (perf E) are checked, logged and
refused in the main thread. "Open their app" now sends `X-Demo-View-By` (`DESK_VIEW_HEADER`,
`?by=` on the employee app URL): the desk user must see people, every write is refused 403
`deskView`, reads are logged as the desk user with `viewAs`.

A6 landed (10 Dec): `demoAuditHistory` (`auditHistory.ts`, pure) builds the demo's log from 1 Oct
to the demo clock: requests made, appeals, round results (one `round.publish` per publish), grant
changes, logged contacts, payroll closes (`source.app = 'import'`, as the seed records them), plus
a few persona reads/exports and one refusal. Every line has `ctx.session = 'demo-history'`. The API
imports it into an empty log only (`openApp({ auditHistory: true })`, set in server.ts; tests leave
it off); the mock will use the same lines (A4).

A4 landed (10 Dec): `auditQuery.ts` (pure): `auditQueryOf` (GET /api/audit's query), `auditMatches`/
`auditFind` (newest first by server time, stream, line; cursor `before` = "<at>~<stream>~<seq>"),
`auditView` (names now), `auditPageOf`, `auditPersonOf`, `auditHistoryOf` (no ctx),
`canSeeHistory` (`HISTORY_KIND_AREAS`; a basic people scope reads no parking history; the auditor
all), `auditExportProblem` (reason required, 400 `reasonRequired`), `auditExportOf`. `AuditStore.find`
(memory: `auditFind`; Postgres: SQL on `audit.lines`/`audit.subjects`). Routes GET /api/audit,
people/:id, history/:kind/:id, POST export are live (API and mock; the mock's log = the demo
history chained in the browser, nothing live). The export's own access line carries the reason
and the file (name, hash of the lines, rows, people). Desk: `#audit` (A20, menu Settings, auditor),
person tab `#people/<id>/audit` (auditor), "Audit trail" folded at the bottom of request and grant
pages (`components/AuditTrail.tsx`).

Q11 landed (10 Dec): a desk write that `reasonRequired` names (refusals, overrides, ending or
suspending a grant, config, company, desk users, round policies, audit export) needs a reason: in
the body (`reason`/`note`/`why`) or `X-Audit-Reason` (`AUDIT_REASON_HEADER`, URI-encoded; client
`CallArgs.reason`). Without it: 400 `reasonRequired`. The reason lands in `why.reason`.
Desk: `useAction` asks through `components/ReasonPrompt.tsx` when the form had none. Not yet: a
reason to open a health proof with no open request (`fileReasonRequired`).


## Fleet screens (11 Dec 2026)

Review page: https://claude.ai/artifact/7pZ2Drv7AuXR1pL6BZyXrd (decided with Cyprien). One Fleet screen (Week, Day, List) over the same rows; the fleet manager role lands on it (no Dashboard).

- `FleetVehicle.energy?` (`electric | hybrid | petrol | diesel`); `shapeOf(kind)` (car, van, ebike, cargoBike: an `ev` is a car) and `isElectric(v)` (EV tag, cars and vans only) in `fleet/usage.ts`.
- `TravelPolicy.fleet.usageTarget` per shape (tool defaults: car 30 % and van 15 % of working hours, ebike 0.3 and cargoBike 0.2 trips a working day). `usageOf(v, …)` gives `VehicleUse` (measure, value, target, low, trips).
- `GET /api/fleet/overview?siteId=`: tiles (out = taken out or booked now, free, off service) and `needsYou` (late returns, damage with reporter, last trip and driver contact, due and not planned, draft blocks; blocking damage first).
- `FleetVehicleRow` and `FleetCalendarRow` carry the same row label: `shape`, `electric`, `now: FleetNow` (driver with contact, `until`, `reason`, `late`); the list adds `next` and `use90`. Both sort by shape, site, name. A one-day calendar range is the Day view.
- Q9: an open damage report with severity `blocks` and no applied block holds the vehicle (`FleetState.damage`, `stopsBookings`): no new booking until the desk applies a block or closes the report.
- Report: `byVehicle` one row per vehicle (e-bikes too) with `shape`, `electric`, `siteName`, `use`; `byShape` totals; `damage` (reports, blocking, working days lost); idle text and headline per type target (`fleetReport.under*`, `headlineUnder`).


## Commute survey (SV0-SV9, 14 Dec 2026)

Review page: https://claude.ai/artifact/D5odFc4u3jXHnncVpExbVW (Q1-Q12 decided with Cyprien). Company module `survey`
(`CompanyConfig.modules.survey`, absent = on): off hides the employee survey, the week check, the desk Survey screen and
the offers' week-check option; writes answer 409 `moduleOff`; answers already given are kept.

- A yearly **campaign** per company (`SurveyCampaign`, kept in API meta `surveys`, seed `surveys`): audience (`siteIds`),
  window (`opensOn`..`closesOn`), reminders (`afterDays`, `beforeCloseDays`; sent by the daily job to people who have
  not answered, one per clock jump), reward (`none` or a seeded prize `draw`; `credit` not built), up to 5 company
  questions (`SurveyQuestion`, 4 kinds, from `SURVEY_BANK` or own), measures the company could offer (levers).
- Answers: facts per person (week, car, winter), views only as totals on the desk (satisfaction, barriers,
  would-change, company questions; comments unsigned). Opt-ins `contact` (named lists for the desk).
- **Week check**: the only part an offer can require (`Offer.requiresSurvey`, desk `PUT /api/surveys/required`).

| Route | What |
|---|---|
| `GET /api/surveys` | Campaigns with state and progress (by site/department, low groups), the next reminder, a draft for the next one, the question bank, the offers and which need the week check |
| `PUT /api/surveys/required` | The offers that need the week check first |
| `PUT /api/surveys/:year` | Create or change the campaign of a year (409 once closed; questions fixed once open) |
| `POST /api/surveys/:year/launch` | Launch it (people see it from `opensOn`; opening news then) |
| `POST /api/surveys/:year/close` | Close it now |
| `POST /api/surveys/:year/draw` | Draw the prize winners once closed (seeded; week-check-only answers excluded); winners get news |
| `GET /api/surveys/:year/results` | Totals: week split (before/after winter), car, satisfaction, barriers, would-change, measures known, company questions, comments; contact lists by name |

## Storage at scale (ST0, ST1, 15 Dec 2026)

Review page https://claude.ai/artifact/FFP6GzkH88TNDjWzL58wYK. The browser mock (`?mock=1`, `fixtureApi.ts`) is gone (MK):
the parking API answers every route; tests reach it in process with `apps/parking-api/test/support/handler.ts`.

- **Waiting lists close before the day** (ST1): a waitlisted day closes when its slot starts, or at
  `CompanyConfig.waitlistClosesAt` the day before (e.g. `18:00`; absent/null = slot start). After that,
  `promoteWaitlist` offers nothing from it. The clock job (`Service.closeWaitlists`, in `advanceClock`) moves the
  request to `expired` (history line `statusChanged`, `days`), cancels its waiting bookings and sends one notice
  "No space came free" (`waitlistClosedNews`; only for days closed yesterday or today, older data closes silently).
  Engine: `engine/waitlistClose.ts` (`waitlistClosesAt`, `waitlistClosed`, `closeWaitlists`). Flows: the day
  waitlist ends in "Closed when the slot starts"; daily policies show "Waiting list closes".
- **Quota** (PR 230): a day waiting for a round counts only while that round is unpublished; publishing a daily
  round moves its bookings on (`waitlisted`, refused = `cancelled`).
- **New records** (ST0, filled by later tasks): `CommuteVersion` (figures of a person and site at a date, ST5),
  `MonthCount` (per person and month, ST6), `Placement.commuteVersionId` (ST5) and `Placement.say` (sentence as
  key + values, ST2).

## Offer categories (JM task 2, Cyprien 15 Dec 2026)

Plan page https://claude.ai/artifact/Cij4PG24V2mNeKkFRZEM6i (O1-O11 decided). Helpers in `contract/categories.ts`.

- `Offer.category` (`OfferCategory`: `commute` | `business` | `operations`); absent = the type's default
  (`categoryOf`, `CATEGORY_OF_TYPE`). Only a `genericRequest` picks its own. Screens say "Offers" for commute and
  "Request types" for business and operations; the code keeps `Offer`.
- New types: `workDay` (business: a day at a car park for work, first come, occasional pools, never over capacity;
  `ParkingRequest.work` / `Booking.work` = reason or trip, cost centre), `placeRequest` (business: a company place to
  add, `PlaceAsk`; approved = a company `Place` with `requestId`), `taxi` (operations: `TaxiDetails`; inbox
  `taxiToBook` → `taxiBooked` with `DecideBody.taxi`, then `taxiCost` → `taxiDone` with `DecideBody.costChf`;
  `taxiStateOf`), `genericRequest` (business or operations, `Offer.requestFields` from `REQUEST_FIELDS`, details in
  `GenericDetails`).
- Money: only commute offers reach payroll (`onPayroll`); business and operations go to a cost centre. Work days are
  outside the monthly days (`countsInQuota`).
- Module `operations` (`CompanyModules.operations`, absent = on): visitor spaces (with parking), taxis, operations
  requests. `modulesOfOffer` / `offerModuleOff`: `POST /api/me/requests` and `POST /api/offers` are refused by the
  offer's modules (a travel-only company asks for a new place or a business request).
- Who handles (O8, `handlersOf`): the mobility desk all; reception also taxis and visitors. Line managers stay out.
- `GET /api/desk/requests?category=` lists one category's requests (the desk's Operations list).
- Behaviour (PR 2, `contract/requestTypes.ts`): a work day is `POST /api/me/requests` with the
  `work-day` offer, `carParkId`, `dates`, `work`; it books days of the car park's day offer (same pools, daily round,
  pair release at another site) with `work` on request and bookings, skips the quota, and the ledger charges the day
  price to `work.costCentre` (kind `requestCost`, no employee, never payroll). `checkRequestType` / `asDeskTask` file a
  new place, taxi or other request for the desk; `deskTypeStep` runs its desk step (grant = new company place or
  approved with an optional `costChf`; a taxi is never "attributed"). Taxi fares and approved costs are `requestCost`
  lines paid out (negative) in the month entered; finance per cost centre shows them as `requests`.
  `GET /api/reception/taxis` (open or all) and `POST /api/reception/taxis/:id` (`taxiBooked` / `taxiDone`) are
  reception's taxi list; reception does not call `/api/desk/decide`. Request rows carry `category` (work days = business).
- Demo data: Demo SA has `work-day`, `new-place`, `taxi`, `other-business`; the other companies keep what fits
  (`profiles.ts` `requestTypes`), added to their saved states as offers only (no requests yet).
- Business trips, claims and fleet bookings stay module features (O2), set up in the desk's Business setup.
