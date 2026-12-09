# Pendular fix plan (20 tasks)

From usability run 1 (https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb), the code gaps and Cyprien's inputs, 9 Dec 2026.

## Wave A · start now
T0 is small and goes first; T5 can start at once since it only touches data and the engine rules. The others start once T0 merges (a few hours).

### T0 · P0 · Contract for the fixes
Most fixes need new fields or routes. One small contract PR first keeps the parallel threads from colliding.

Owns: packages/parking/src/types.ts, contract/ (routes, dto, fixtureApi, README)
Waits for: nothing
From:
- A2-02, B2-*: decisions need verbs per inbox reason
- A7-02: no route for invitations
- A4-03: no requested state
- Cyprien: slot types, offer versions, address change, survey mandatory, leave/join dates, data freshness

```
T0 · Contract for the fixes

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: packages/parking/src/types.ts, contract/ (routes, dto, fixtureApi, README).

Open a "contract:" PR that adds, without behaviour changes (fixture API answers stubs where needed):
1. Desk decision verbs per inbox reason: DeskAction = proofValid | proofInvalid | receiptOk | withdraw | upholdAppeal | rejectAppeal | allowOverQuota | refuseDays | remindPartner | fixAddress | grant | refuse | waitlist | askDocument. InboxItem gets expectedActions: DeskAction[], whatToCheck (i18n key + params), asked (dates/part/period/carPark/amount summary). InboxReason gets spotCheck and carpoolPartner filter groups. why/standing become keys + params, not English text.
2. GET /api/me/carpool-invitations and POST /api/me/requests/:id/decline-carpool; partner view type.
3. CalendarDay.mine and HomeDay holding: add "requested" (waiting for a round) and "waitlisted".
4. SlotType per company and car park: { id, kind: full|am|pm|shift, from, to, label } on Site/CarPark; Booking.part references a slot id.
5. Offer versioning: Offer.version, Offer.replaces?, Offer.replacedBy?, Request.offerVersion.
6. AddressChangeRequest (employee asks, desk approves) as a request kind or its own entity, with POST /api/me/address and desk decide.
7. Employee.employment { from, to? } for joiners and leavers.
8. CompanySettings.surveyRequiredForRequests: boolean.
11. GET /api/rounds/:id/prepublish: the pre-publish check (open appeals of people in the round, carpool confirmations pending, proofs to check, late requests), each with a link to the request.
12. Switch requests (e.g. permit to PT subsidy) carry a start date the employee picks (period.from); the conflicting grant ends the day before.
13. Carpool crew grant: one shared space, partners[], priceShare per partner.
9. CommuteRecord / Pareto / trip answers: fetchedAt, source (saved|live), and POST /api/employees/:id/refresh.
10. Proof gets fileUrl?, amountChf?, documentDate?; appeal accepts proofs from the app.
Update README tables. Tests: typecheck, fixtureApi answers every new route.
```

### T5 · P0 · Data and rule consistency
Wrong numbers and impossible states make every other screen look broken in a demo.

Owns: data/demo (seed, synth, company), packages/parking/src/engine rules, apps/parking-api/src/state.ts seeding
Waits for: nothing
From:
- B1-01: 720 vs 470 vs 360 spaces
- B8-01: 301 permits on a 240-space pool
- A7-03, A8-04: permit plus carpool, permit plus PT subsidy
- A9-01: second bike subsidy
- A1-01: Eligible on Offers, refused on send
- A5-01: quota not enforced
- A5-02: Saturday, wrong site car park
- A3-01: appeal on an already granted request
- B2-03: address item with exact quality, already granted
- A6-05, B7-01: occupancy grid empty for full days
- A10-02, B11-01: duplicate CSV rows
- A3-01, B6-01: ratio 9.99 shown
- B6-01: segment label vs rule
- B3-01: 423 vs 375 requests

```
T5 · Data and rule consistency

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: data/demo (seed, synth, company), packages/parking/src/engine rules, apps/parking-api/src/state.ts seeding.

Fix the demo data and the rules that let impossible states exist. Owned: data/demo/*, packages/parking/src/engine, apps/parking-api/src/state.ts and the occupancy computation used by GET /api/occupancy.
- One capacity truth: car park totals, pool sums, inbox occupancy tile, setup header and mock fixtures agree (today 720 / 470 / 360). Ledger permits never exceed pool capacity.
- Exclusivity enforced at grant time in the engine (permit vs PT subsidy vs budget vs carpool), and the seed holds no overlapping grants. Bike subsidy once every N years enforced.
- /api/me/offers evaluates exactly the rules used on submit (the 3 km rule made Sara "Eligible" then refused).
- Quota: booking more days than left raises the warning and sends the extra days to the desk as Quota.
- Seed: appeals only follow a published decision (Camille's appeal must be against an earlier refusal, not the unpublished 2027 round); no request on a weekend, car park on the employee's site, no appeal on a granted request, Jonas's address item has locality quality and no second permit, Sara holds no duplicate permit. Keep the persona stories in the README true.
- Occupancy returns full-day cells (or the UI folds am/pm; coordinate with T15, which owns the reports UI) so the grid is not empty.
- No duplicate rows in exports; sentinel values (9.99, '–') become null and the UI shows "no PT".
- Segment rule and its label agree (desk label says 1.3x, data uses 1.6 and 50 min).
- Round request counts agree between list and page.
Tests per rule; re-run docs/usability steps A1-01, A5, A7-03, A8-04, A9-01, B1-01, B7-01 by API.
```

## Wave B · after T0
Parallel, owned areas do not overlap.

### T1 · P0 · Desk: decide by task, not by four buttons
Cyprien's main complaint, confirmed by 14 steps: the agent cannot tell what to check or which button fits.

Owns: apps/parking-desk/src/screens/Inbox.tsx, RequestDetail.tsx, apps/parking-api/src/routes/desk.ts
Waits for: T0
From:
- A2-02, B2-01: no "proof valid"; Grant bypasses the round
- A8-04, B2-06: Grant on a granted subsidy
- B2-03: address cannot be fixed from the request
- B2-04: Grant confirms the partner for them
- B2-05, A5-02: no quota or occupancy
- A1-08, B2-02: appeal with no capacity shown
- B1-02: bulk applies Refuse without reason or confirmation
- A8-05: bulk grant leaves items in the inbox
- B1-01, C-02: why/standing in English, no spot-check or partner chip
- B2-07: other requests are bare
- A1-09: no Saved message, raw "desk-mobility"

```
T1 · Desk: decide by task, not by four buttons

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-desk/src/screens/Inbox.tsx, RequestDetail.tsx, apps/parking-api/src/routes/desk.ts. Wait for: T0.

Rework A1 inbox and A2 request detail so the page states the task and offers only the actions that fit it. Owned: Inbox.tsx, RequestDetail.tsx, desk i18n, apps/parking-api/src/routes/desk.ts.
- Top of A2: a "Task" card: what was asked (offer, dates/part/period, car park, amount), why it is here (reason), what to check (checklist per reason), and the expected actions as the only primary buttons (T0 DeskAction). Examples: proof in a round -> "Proof valid (stays in the round, tier 1)" / "Proof not valid" / "Ask again"; spot check -> "Receipt OK" / "Withdraw subsidy"; appeal -> "Uphold" (a reserve-pool space if one is free, else top of the waitlist, said on the button) / "Reject"; address -> inline address fix (reuse Employees fix-on-map component) ; partner -> "Remind Léo" / wait, no grant; quota -> per-day allow/refuse with used/limit and free spaces per day. Secondary actions behind "Other decision".
- Evidence below, ordered by relevance to the reason (commute table is not first for a bike invoice).
- Other requests: what was asked, outcome sentence, reason.
- Inbox: Request column shows the asked summary; chips for spot checks and partners; due soon highlighted; texts from keys (FR/DE/IT).
- Bulk: only actions shared by every picked reason; reason required for refusals; a confirmation listing names and the action; processed items leave the inbox.
- After any decision: "Saved" message, next item link; history shows names, not ids.
Proof viewing waits for T11 (show the file link when fileUrl exists). Tests for the action sets per reason and for bulk. Acceptance: steps A2-02, A8-04, A8-05, B1-02, B2-01..07 pass on a re-run.
```

### T2 · P0 · Rounds: publish what you see, no hidden side effects
Publishing silently closed an appeal, cancelled a carpool and used an old run; a late request jumped the queue.

Owns: apps/parking-api/src/routes/rounds.ts, service.ts (runRound, publishRound, setClock), apps/parking-desk/src/screens/Rounds.tsx, TierEditor.tsx
Waits for: T0
From:
- Cyprien, 9 Dec: pre-publish check of appeals and pendings
- A1-05: publish used the stored run, closed Camille's appeal, cancelled Sofia's carpool
- A1-04: late request ranked with on-time ones
- A4-04, B3-07: daily round offers Publish; extra spaces unexplained
- B3-02: compare empty after first simulation
- B3-03: ids for some names, "move to" same car park, no score parts
- B3-04: no live pass count; Add tier pre-filled; new tier places nobody
- B3-05: second override replaces the first silently
- B3-06: no undo warning, editor vanishes without message
- A4-05: clock button does not say it moves time

```
T2 · Rounds: publish what you see, no hidden side effects

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-api/src/routes/rounds.ts, service.ts (runRound, publishRound, setClock), apps/parking-desk/src/screens/Rounds.tsx, TierEditor.tsx. Wait for: T0.

Make rounds predictable. Owned: routes/rounds.ts, the round parts of service.ts, Rounds.tsx, TierEditor.tsx.
- Publish applies the simulation the desk confirmed (the one on screen), not a stored older run. The confirmation says it cannot be undone and who is told.
- Pre-publish check (Cyprien, 9 Dec): before Publish, a checklist from GET /api/rounds/:id/prepublish lists open appeals of people in the round, pending carpool confirmations, proofs to check and late requests, each linking to the request, so the desk clears them first and has fewer individual follow-ups afterwards. Publish stays possible with items open, after an explicit confirm.
- Appeals only exist against a published decision; an appeal open at publish time is about an earlier decision (e.g. an eligibility refusal) and the round never touches it. Pending carpool requests are left as they are.
- Late requests (after closesAt) never enter the ranking: they sit at the end of the waitlist in arrival order, shown in a "Late requests" list.
- Daily rounds: no manual Publish; show the day covered, spaces = pool + releases (explain the extra), and that the clock runs it at 15:00.
- Compare works after the first simulation (against the stored run).
- Ranked list: names everywhere, no "move to" own car park, score parts on hover/expand.
- Tier editor: live "n pass" per rule and per tier, Add tier starts empty, a tier that places nobody shows why.
- Overrides: one per person, replacing asks first.
- Published round: a clear read-only banner instead of hiding controls.
- Desk clock buttons say what time they move to.
Tests for publish side effects and late requests. Acceptance: A1-04, A1-05, A4-04, B3-02..07.
```

### T3 · P0 · Carpool end to end
The partner cannot accept, and the offer is not eligible for anyone without an already confirmed carpool.

Owns: apps/parking-me/src/screens/Carpool*.tsx (new), small hooks in Home.tsx and Requests.tsx, apps/parking-api/src/routes/me.ts carpool parts, offer rules for carpool
Waits for: T0, T5
From:
- A7-02: Léo sees nothing
- A7-04: "Not eligible: Confirmed carpool: yes" for everyone
- A7-01: no way to remind
- A7-03: carpool space plus yearly permit
- B2-04: desk can confirm for the partner

```
T3 · Carpool end to end

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me/src/screens/Carpool*.tsx (new), small hooks in Home.tsx and Requests.tsx, apps/parking-api/src/routes/me.ts carpool parts, offer rules for carpool. Wait for: T0, T5.

Make carpool work for both people. Owned: new apps/parking-me/src/screens/Carpool.tsx (+ lib), the carpool routes in routes/me.ts, the carpool offer's eligibility in data/demo/company.json (coordinate with T5). Touch Home.tsx and Requests.tsx only to mount an invitation card.
- Eligibility: "carpool confirmed" is the result of the request, not a precondition. The requester picks partners; the request waits for them.
- Partner: an invitation card on Home and Requests ("Sofia asked you to share a carpool space from 1 Jan"), with Confirm / Decline, what it changes for them (gives up their own permit? cost split), and status after.
- Requester: sees each partner's status, can remind (rate-limited) and withdraw.
- Desk: Partner reason offers "Remind" only (T1 owns the buttons; you provide POST remind).
- When all confirm: the crew gets one shared space, the price split evenly between partners; each partner's own permit ends the day before the carpool starts (T5 engine exclusivity), and both are told.
- Privacy: partner sees requester's name, car park and period only.
Tests for invitation listing, confirm, decline, exclusivity. Acceptance: A7-01..05 pass without the curl workaround.
```

### T4 · P0 · Employee app tells the truth about status
Employees do not see desk reasons or pending states, and old sentences stay after decisions.

Owns: apps/parking-me/src/screens (Home, Book, Requests, Offers), lib, i18n; apps/parking-api/src/routes/me.ts (non-carpool parts)
Waits for: T0
From:
- A1-09: desk reason not shown, "desk answers within 5 days" stays
- A2-01: proof not shown as received
- A3-03, A4-08, A11-03: stacked old sentences
- A4-02, A4-03: pending shows as booked or nothing
- A4-02, A4-08: no save confirmation, cancel unclear, no confirm
- A6-01: release text wrong after the round, credit not shown
- A1-01: dates twice, window closed not said
- A1-02: no "I understand" tick
- A8-02: raw "yearly-permit"; no end date
- A10-01: ISO date, no cancel for visitor
- A11-02: monthly permit opens 15th not said
- S-04, A4-03: "Walk to END", space number missing, car chip vs trip minutes

```
T4 · Employee app tells the truth about status

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me/src/screens (Home, Book, Requests, Offers), lib, i18n; apps/parking-api/src/routes/me.ts (non-carpool parts). Wait for: T0.

Make every employee card show the current truth. Owned: apps/parking-me (except new Carpool screen from T3), non-carpool parts of routes/me.ts.
- One current sentence per request: decision sentence replaces placement/waiting text; the desk's reason is shown; appeal banner turns into the answer once decided; proofs show "received, being checked" with the document name.
- Pending states: "Asked, decided at 15:00 today" on the calendar day and on Home; waitlisted with position.
- Every save says what happened; cancel says "Cancel booking" and asks to confirm; visitor bookings listed with cancel.
- Switching offers (e.g. permit to PT subsidy): the employee picks the start date (any date, not fixed 1 Jan); the form and cards say the permit ends the day before.
- Offers: say when a window is closed and what asking now means; one date format; the "I understand" tick when giving something up, with the offer name (not id) and the date it ends; monthly permit opening date.
- Release: correct text before/after the round, credit shown at release time.
- Trips: site and home names instead of START/END; space number; car chip minutes consistent with the trip shown.
- Formats: CHF with ’ thousands everywhere, no ISO dates, plural forms.
Tests in apps/parking-me/test. Acceptance: A1-01..03, A1-09, A2-01, A3-03, A4-01..08, A6-01, A8-02, A8-03, A10-01, A11-02, A11-03, S-04.
```

### T9 · P1 · Saved Paths and Pareto data: fetch when missing, refresh on demand
Cyprien: some commuters have no saved Pareto or Paths data. Wherever saved data is shown, missing data should be fetched and a refresh offered. Links to W1's live CommuteSource.

Owns: apps/parking-api/src/sources.ts (CommuteSource), routes/employees.ts refresh, a shared "data age" component in packages/parking-ui
Waits for: T0
From:
- Cyprien, 9 Dec
- A3-01: no recorded trip for most dates
- B6-01: PT "–" for a Lausanne employee

```
T9 · Saved Paths and Pareto data: fetch when missing, refresh on demand

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-api/src/sources.ts (CommuteSource), routes/employees.ts refresh, a shared "data age" component in packages/parking-ui. Wait for: T0.

Owned: apps/parking-api/src/sources.ts and the live CommuteSource (coordinate with W1 work), POST /api/employees/:id/refresh, a DataAge/Refresh component in packages/parking-ui used by A2 (Pareto, Paths cards), E1 Home trips and E2 Commute.
- When a saved Pareto result, Paths trip for a date or commute record is missing, fetch it live (Pareto /api/compare, Paths, Prism /locate) and save it with fetchedAt and source.
- Show "saved on <date>" and a Refresh button wherever saved data is shown; the desk can refresh one person or a list.
- Without network (mock or offline) say "not available offline" instead of empty cards.
- Expose refresh(employeeId) for T8 (address change) to call.
Tests with a fake source. Acceptance: A2 Paths card on a date without recording shows live trips or a clear offline message.
```

### T15 · P1 · Desk setup, offers, employees and reports polish
Many partial results on the other desk screens; each is small.

Owns: apps/parking-desk/src/screens (ParkingSetup, Offers, Employees), reports/*, App.tsx shell
Waits for: T0
From:
- S-03: read-only users see no banner
- B4-02: pool fields unlabeled, raw 400 error, no Saved
- B5-01: "tiers are edited on its round" not a link
- B6-01: employee detail has ISO dates; segment label
- B6-02: Check only shows nothing
- B8-01: what-if levers, sign, no affected list
- B9-01: saved finder cannot be found
- A6-05, B7-01: occupancy grid empty (UI side)
- A1-08: Pareto hours per year inconsistent

```
T15 · Desk setup, offers, employees and reports polish

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-desk/src/screens (ParkingSetup, Offers, Employees), reports/*, App.tsx shell. Wait for: T0.

Polish the remaining desk screens. Owned: ParkingSetup.tsx, Offers.tsx, Employees.tsx, reports/*, App.tsx shell.
- Read-only banner on every screen for desk-hr and desk-finance; actions hidden or disabled with a reason.
- Setup: pool name next to each field, validation messages in words, Saved message.
- Offers: link to the round's tiers; show where saved finders/rules appear.
- Employees: detail with formatted dates, requests with outcomes; segment label matches the rule; Check only shows per-line results.
- Finance what-if: levers named as the spec (spaces, price, subsidy), signed results, list of who is affected.
- Occupancy: grid shows full-day and half-day cells (with T5's data fix).
- Insights: after "Save finder", say where it went and link there.
- Check Pareto hours per year against minutes and working days.
Acceptance: S-03, B4-02, B5-01, B6-01, B6-02, B7-01, B8-01, B9-01.
```

### T10 · P1 · XLSX exports and the CO2 / mobility PDF report
Cyprien: all exports XLSX instead of CSV; the CO2 report should be a proper PDF report.

Owns: apps/parking-api/src/routes/reports.ts exports, packages/parking/src/insights (scope3), new report generator, desk ModalSplit/Finance/Occupancy export buttons
Waits for: T0
From:
- Cyprien, 9 Dec
- B10-01, B11-01: CSV only, no time column, duplicate rows
- Research: https://claude.ai/artifact/382sdcCM8nCjZm31cUNzZw

```
T10 · XLSX exports and the CO2 / mobility PDF report

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-api/src/routes/reports.ts exports, packages/parking/src/insights (scope3), new report generator, desk ModalSplit/Finance/Occupancy export buttons. Wait for: T0.

Owned: export routes in routes/reports.ts, a new report module (e.g. packages/parking/src/report), export buttons in desk reports.
- XLSX for access list (with arrival time and plate), payroll, Scope 3, gate list: one sheet per table, typed cells (dates, CHF), header row frozen, a "Notes" sheet with sources and factors. Keep CSV behind a secondary link.
- PDF report per the research page (12 sections: mobility-plan diagnostic for Vaud/Geneva including parking supply and pricing, modal split allocated/modelled/declared, Scope 3 category 7 with method). Headline CO2 uses mobitool full life-cycle factors; show direct-only next to it; a method note states factors, sources, coverage and extrapolation.
- Generated server-side from the same data as the screens; downloadable from Modal split.
Tests: workbook opens and sums match the screen; PDF renders all sections with the demo data.
```

### T11 · P1 · Proof documents that the desk can open
Proofs are file names only, so no check can really happen; invoices and receipts lack amount and date.

Owns: apps/parking-api (file store + routes), apps/parking-me request and appeal forms, desk proof viewer component
Waits for: T0
From:
- A2-02, B2-01: card cannot be opened
- A9-03: no invoice amount, date or bike type
- A8-04: receipt without amount or period
- A1-07: appeal has no attachment

```
T11 · Proof documents that the desk can open

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-api (file store + routes), apps/parking-me request and appeal forms, desk proof viewer component. Wait for: T0.

Owned: a small file store in apps/parking-api (local disk in dev, memory in tests), upload/download routes, the upload fields in apps/parking-me forms and the appeal form, a ProofViewer component for the desk (T1 mounts it).
- Upload real files (PDF, JPG, PNG, max size), store, serve to the desk and the owner only.
- Invoice and receipt fields: amount, date, type (bike, e-bike, PT pass), period; the desk sees them beside the preview and the computed amount to pay (capped).
- Appeal form accepts attachments.
- Seed demo files for the seeded proofs.
Tests for access control. Acceptance: B2-01, A9-03, A8-04 show and open the document.
```

## Wave C · after wave B
Product changes Cyprien asked for, then a second run.

### T6 · P1 · Slot types per company and car park
Cyprien: shift, half day and full day must be configured per company, since availability for booking depends on it.

Owns: Setup screen (slot editor), engine booking/occupancy/daily round by slot, Book screen
Waits for: T0, T5, T15
From:
- Cyprien, 9 Dec
- A4-02: no shift option
- A6-02: no half-day release
- A6-05: occupancy cells am/pm vs full

```
T6 · Slot types per company and car park

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: Setup screen (slot editor), engine booking/occupancy/daily round by slot, Book screen. Wait for: T0, T5, T15.

Configure bookable slots per site and car park, then use them everywhere. Owned: slot editor in ParkingSetup (after T15 merges), engine booking, occupancy and daily-round code for slots, Book.tsx slot picker.
- Setup: slots per car park (full day 07:00–19:00, morning, afternoon, early shift 05:30–14:00, …), which offers may book which slots, price per slot.
- Occupancy counts per slot; a full day uses both halves; shifts overlap correctly.
- Booking and release offer only the configured slots (half-day release included); daily round allocates per slot.
- Gate list and access export carry the slot times.
Tests for overlap rules. Acceptance: Camille can book her shift slot; Ines can release a morning.
```

### T7 · P1 · Offer versions instead of edits
Cyprien: editing a live offer breaks history and requests in the pipeline. Create a new offer based on the old one that replaces it for new requests.

Owns: Offers screen, offer routes, engine lookups by version
Waits for: T0, T15
From:
- Cyprien, 9 Dec
- B5-02: price change applied at once to an open offer

```
T7 · Offer versions instead of edits

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: Offers screen, offer routes, engine lookups by version. Wait for: T0, T15.

Owned: offer routes (POST /api/offers/:id/versions), Offers.tsx editing flow (after T15), engine and request lookups by offerVersion.
- Editing an offer that has requests or grants creates a draft version; publishing it replaces the old one for new requests from a chosen date. Old requests and grants keep their version (price, rules, texts).
- Offer page shows versions, what changed, how many requests and grants each has.
- Typos in texts may be fixed in place (flagged as text-only).
Tests: old grant keeps its price after a new version. Acceptance: B5-02 re-run shows the version flow.
```

### T8 · P1 · Address changes approved by the desk, with a data refresh
Cyprien: an employee changing their address must not apply automatically; the desk approves. Any address update forces a refresh of Prism, Pareto and Paths data.

Owns: apps/parking-me (profile/address screen), desk inbox reason addressChange, routes/employees.ts
Waits for: T0, T1, T9
From:
- Cyprien, 9 Dec
- Today the employee app cannot change an address at all; only the desk moves the pin (B6-03)

```
T8 · Address changes approved by the desk, with a data refresh

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me (profile/address screen), desk inbox reason addressChange, routes/employees.ts. Wait for: T0, T1, T9.

Owned: a "My address" screen in apps/parking-me, inbox reason addressChange (T1 action set: approve / reject / ask proof), routes for it, the refresh call.
- Employee proposes a new address (swisstopo search), sees "waiting for the desk" and what may change (eligibility, rank) once approved.
- Desk sees old vs new on a map, the commute before/after (computed on approval), approves or rejects with a reason.
- On approval or a desk pin move: call T9 refresh for commute, Pareto and Paths; re-evaluate eligibility; flag affected requests and grants for review (do not change them silently).
Tests for the approval path and that refresh runs. Acceptance: an address change by E-0002 shows in the inbox and refreshes her commute after approval.
```

### T12 · P1 · Survey: mandatory option, then the builder
Cyprien: if participation is low, a company can make answering the survey mandatory before any request. The survey builder stays a later piece, after discussing its content.

Owns: company settings, request guard in routes/me.ts, Survey screens; builder later
Waits for: T0, T4
From:
- Cyprien, 9 Dec
- A11-04: shift question shown to a non-shift worker, stray capital

```
T12 · Survey: mandatory option, then the builder

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: company settings, request guard in routes/me.ts, Survey screens; builder later. Wait for: T0, T4.

Part 1 now: company setting "survey required before any request" (desk Settings or Offers page); when on, the employee request forms point to the survey first and the API refuses with a clear code; reminders shown on Home. Fix question targeting (no shift questions for non-shift workers) and the sentence capitalisation.
Part 2 later, after a content discussion with Cyprien: desk survey builder (custom questions, reminders, reward or requirement per offer).
```

### T13 · P1 · Leavers and mid-year joiners
Cyprien: the demo and tests need employees leaving and joining mid-run, and the handling must be visible.

Owns: data/demo (after T5), engine (end grants, promote waitlist), finance proration, employee upload diff, usability script
Waits for: T0, T5
From:
- Cyprien, 9 Dec

```
T13 · Leavers and mid-year joiners

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: data/demo (after T5), engine (end grants, promote waitlist), finance proration, employee upload diff, usability script. Wait for: T0, T5.

Owned: leaver/joiner data in data/demo, engine handling, finance proration, upload diff in Employees (coordinate with T15).
- Seed 3 leavers (one permit holder, one waitlisted, one PT subsidy) with end dates in Dec–Feb, and 3 joiners starting in January.
- Leaving: grants end on the last day, released space goes to the waitlist (promotion with a sentence for the person promoted), subsidies prorated, payroll export shows it, open requests closed with a reason.
- Joining: can ask mid-year (late-request path from T2), eligible offers from the start date, survey invitation.
- Employee upload: a new list that drops or adds people shows a diff ("3 leave, 3 join") and asks before applying.
- Add steps for this to docs/usability/scenario (steps.mjs).
Tests for promotion and proration.
```

### T18 · P1 · Messages on each request, desk and employee
Cyprien: for spot checks, subsidies, changes, appeals and proofs the desk and the employee need to write to each other: ask for a better scan, ask for information, clarify a decision ("we can grant this, but it would be space X at site Z").

Owns: new RequestThread component (packages/parking-ui), A2 task card hook, employee request card hook, message routes in apps/parking-api, contract additions
Waits for: T1, T4, T11
From:
- Cyprien, 9 Dec

```
T18 · Messages on each request, desk and employee

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: new RequestThread component (packages/parking-ui), A2 task card hook, employee request card hook, message routes in apps/parking-api, contract additions. Wait for: T1, T4, T11.

Add a message thread to every request. Owned: RequestMessage type and routes (small "contract:" PR first: GET/POST /api/requests/:id/messages, mark read, unread counts on GET /api/desk/inbox and GET /api/me/requests), a RequestThread component in packages/parking-ui, its mount points on the A2 task card (T1) and the employee request card (T4), attachments via T11's upload.
- Desk writes from A2, with quick templates ("Please send a clearer scan", "We need more information about…", "We can grant this, but it would be space X at site Z: do you accept?"). A message can set the request to "waiting for the employee", shown in the inbox with its own filter and due date; the employee's reply puts it back to "waiting for the desk".
- An offer-to-accept message (alternative space, other dates) has Accept / Decline buttons for the employee; accepting applies it through the normal decide path.
- Employee writes from the request card and can attach a file (new scan) that lands in the proofs list.
- Notifications both sides: unread badges on the inbox row and nav, on the employee Requests tab and Home; e-mail is out of scope for the demo (show a "would be e-mailed" note).
- History shows messages in order with names; messages are visible only to the desk and that employee (privacy).
Tests for status changes and access. Acceptance: desk asks Nina for a clearer invoice, she uploads one, the item returns to the desk with the new file.
```

### T19 · P1 · Carpool: grant on the first partner, add partners later
Cyprien: a carpool is granted as soon as one partner accepts; the others are not needed, and partners can be added later.

Owns: carpool parts of routes/me.ts and engine, Carpool screen (T3 files)
Waits for: T3
From:
- Cyprien, 9 Dec, after reading the reviews

```
T19 · Carpool: grant on the first partner, add partners later

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: carpool parts of routes/me.ts and engine, Carpool screen (T3 files). Wait for: T3.

Change the carpool rule built in T3. Owned: T3's carpool files and the carpool rule in the engine.
- Grant the crew space as soon as one invited partner confirms; others stay "invited" and join when they confirm.
- The requester (and any confirmed member) can invite more partners later from the carpool card; a partner can leave; if the last partner leaves, the space goes back to a normal request state with a sentence and the desk is told.
- Price split recomputes when members change (evenly among confirmed members), effective the next month; each joining member's own permit ends the day before they join.
- Desk A2 shows members with dates joined and left.
Tests for join, add, leave, price split.
```

### T14 · P2 · Privacy pass
Cyprien's rule: no employee sees other employees unless they opted in (carpool). Run 1 found no leak (C-01), so this is a check, not a rebuild.

Owns: all employee-facing routes and screens
Waits for: T3
From:
- C-01 passed
- A7-04: partner picker lists every colleague with department

```
T14 · Privacy pass

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: all employee-facing routes and screens. Wait for: T3.

Audit every /api/me route and employee screen for other people's data. Keep names only for carpool partners who agreed. Partner picker: search by name, show department only after a match, and let people opt out of being findable. Add a test that walks /api/me routes as each persona and fails if another employee's id or name appears outside carpool.
```

### T16 · P2 · Company onboarding flows
Cyprien: later, look at creating and configuring a new company end to end; probably many missing screens.

Owns: new desk area: company, sites, car parks, offers, tiers, employees wizard
Waits for: T6, T7, T13
From:
- Cyprien, 9 Dec

```
T16 · Company onboarding flows

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: new desk area: company, sites, car parks, offers, tiers, employees wizard. Wait for: T6, T7, T13.

First a scenario, not code: write docs/usability steps for a new company from zero (company and sites, slots, car parks and pools, offers and eligibility, rounds and tiers, employee upload and address fixing, first yearly round, survey). Run it on the app, list missing screens, then propose a wizard with a checklist page in the desk. Build after Cyprien reviews the list.
```

### T17 · P1 · Usability run 2
Check the fixes and the new flows the same way, with screenshots for comments.

Owns: docs/usability (script + run), local WSL session
Waits for: T1, T2, T3, T4, T5

```
T17 · Usability run 2

Repo slvlirnoff/pendular-next, base branch parking/main; open your PR into parking/main. Read packages/parking/src/contract/README.md first. Contract types change only through the T0 "contract:" PR; if you need more, add it there or say so in your PR. Run report with screenshots per step: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb (results also in docs/usability/run-1/results.json on branch claude/usability-run-1). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change. Do not touch files owned by another task except where the task says so.

You own: docs/usability (script + run), local WSL session. Wait for: T1, T2, T3, T4, T5.

Update docs/usability/steps.mjs (branch claude/project-thread-rknrto) with steps for slots, offer versions, address approval, leavers and joiners, survey requirement and XLSX/PDF exports, then hand to the local session to run as run-2 with the same screenshot names and results.json. Build the comment page and compare with run 1 (pass/partial/fail per step).
```
