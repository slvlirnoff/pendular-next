# Pendular fix plan 2 (22 tasks)

From usability run 2 (docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/)), the space types and carpool review, the rules vs company config review and open follow-ups, 9 Dec 2026.

## Questions for Cyprien
- Q1 (R1): Over quota: can an employee always ask the desk for extra days, or only up to a ceiling? Recommended: Always ask; the desk decides. A ceiling can come later as a company setting. Answer: Flexible: set on each request definition, strict or over quota through desk approval with no maximum; quotas may differ by request type; a request to raise one’s quota is possible. Now in R1 and X0.
- Q2 (R2): Bike subsidy: does the desk check the invoice before granting, or grant at once and spot-check (like the PT receipt)? Recommended: Check before granting for bike (one-off, amounts vary), spot-check after for PT. Kept per offer (proofTiming). Answer: Agreed.
- Q3 (R2): When the desk fixes an address, does the permit request keep its original submission date in the round? Recommended: Yes, it keeps its place: the error was not the employee’s fault. Answer: Yes.
- Q4 (R4): Money format: Swiss "CHF 1’000" in every language, or each language’s own (fr-CH uses a thin space)? Recommended: Swiss apostrophe everywhere, same as payslips. Answer: Agreed.
- Q5 (K2): May a carpool passenger also take the PT subsidy? Recommended: Yes at the normal rate, as a company setting (default on), since passengers hold no space. Answer: Yes by default, company setting in the end: a company can add "carpool passenger" to an exclusivity group. Now in K2 and X0.
- Q6 (T6): Do we hold the slot review (D2) before T6 starts, or build T6 with shift / morning / afternoon / evening and adjust? Recommended: Short review first; T6 starts in wave C anyway. Answer: Yes, review first (D2).
- Q7 (R4): Keep mock mode (offline demo) with a banner, or always demo on the API and keep mock for UI work only? Recommended: Keep it with a banner and a parity test; demos on the API. Answer: Yes.
- Q8 (C1): Public holidays: canton calendar per site (Vaud for the demo)? Recommended: Per site, from the canton; the company can add its own closing days. Answer: Yes.
- Q9 (X0): One contract PR for K0, company config and messages, instead of three? Recommended: One: types only, half a day, avoids three threads editing types.ts at once. Answer: Yes.

## To discuss before building
- D1 Survey redesign (before any build): Cyprien finds the mode buttons awful. Agree the survey content, how it is asked (inline, one question per screen, reminders), what makes it mandatory or rewarded, and the desk builder scope. Run 2 adds: Ines gets late-shift and shuttle questions she should not see, page 3 needs all 9 answers, "We ask because It takes…" (A11-04). Plan 1 T12 stays parked until then.
- D2 Slot handling review (before T6): Which slot shapes companies need (shift, morning, afternoon, evening), how a slot is priced, whether a released full day may be split, and how occupancy reads when slots overlap.

## Wave A · start now
Run 2 fixes need no contract change and run side by side. X0 (one contract PR for everything after) runs at the same time.

### R1 · P0 · Quota days: decide each day once, and let employees ask over quota
The two fails of run 2. Refusing 14 Dec also refused the already allowed 11 Dec, and an employee over quota cannot send the extra days at all.

Owns: desk quota task card (apps/parking-desk), the allowOverQuota / refuseDays case in apps/parking-api/src/routes/desk.ts, apps/parking-me/src/screens/Book.tsx, daily round re-offer after a cancel
Waits for: nothing
From:
- Cyprien (Q1): quota flexible, per request type; strict or over-quota through desk approval with no maximum, set on the request definition; a request to raise one’s quota later
- A5-02: allowed day comes back ticked, next Refuse refuses it too, it vanishes from the calendar
- A5-01: "Ask for 3 days" disabled when left < 0 (Book.tsx:249)
- A4-08: a cancelled occasional day does not go to the next on the waitlist
- Seed: Daniel should have 7 of 8 days left, has 0

```
R1 · Quota days: decide each day once, and let employees ask over quota

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: desk quota task card (apps/parking-desk), the allowOverQuota / refuseDays case in apps/parking-api/src/routes/desk.ts, apps/parking-me/src/screens/Book.tsx, daily round re-offer after a cancel.

1. Desk quota card: list each asked day with its own state (waiting, allowed, refused). Ticks and bulk Allow / Refuse apply to waiting days only; decided days show as text with who and when.
2. API: refuseDays and allowOverQuota act only on days still waiting. A day already granted or refused returns 409 dayDecided naming it (the desk may withdraw a granted day only through Withdraw, with a reason). Test: allow 11, refuse 14, 11 stays granted and on the employee calendar.
3. Quota policy per offer (X0 adds Offer.quota {perMonth, per: offer|group, overQuota: strict|deskApproval}; until X0 merges read it from company.json with deskApproval as default). Strict: days over the limit cannot be picked, with the reason shown. deskApproval (no maximum, per Cyprien): keep the button enabled as "Ask the desk for N extra days"; the request goes to the inbox as Quota with the days over the limit. Show "N within your days, M sent to the desk".
3b. Quotas can differ per request type (occasional full day, half day, visitor...), so count used days per offer or per quota group, not one global counter.
4. When an occasional booking is cancelled before the daily round, the day goes back to the pool; after the round, it goes to the first waitlisted person for that day (same rule as a release). Show it in the daily round view.
5. Fix the seed so Daniel has 7 of 8 days left as the script says (A5-01), or update the script line if 0 is deliberate.
```

### R2 · P0 · Requests land where the offer says
Fixing an address sent a yearly permit to "Desk review"; a bike invoice was granted without the desk seeing it; a refusal said the subsidy "ended" the day before it was asked.

Owns: fixAddress case and request routing in apps/parking-api (routes/desk.ts fixAddress, routes/me.ts submit, engine processes.ts route by offer), bike subsidy request form in apps/parking-me
Waits for: nothing
From:
- B2-03: after the address fix the request becomes "Desk review · Decided by the desk for this offer" and stays in the inbox; saved address drops the house number
- A9-02: bike subsidy with invoice granted at once (Nina’s went to the desk); no bike / e-bike choice; period "9 Dec 2026 to 9 Dec 2026"
- A9-04: refusing a granted subsidy says "It ended on Tue 8 December"
- A7-04: carpool form says "granted at once", confirmation says "desk checks within 5 working days"

```
R2 · Requests land where the offer says

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: fixAddress case and request routing in apps/parking-api (routes/desk.ts fixAddress, routes/me.ts submit, engine processes.ts route by offer), bike subsidy request form in apps/parking-me.

1. One routing function, used by submit, by fixAddress and by the mock: from the offer's process (round, instant, desk review, instant with spot check) and the request's state, return where it goes. fixAddress re-runs eligibility and sends a yearly permit back to the round queue with its original submission date (not late), out of the inbox.
2. Keep the full address (street and number) when the desk saves a pin.
3. Bike subsidy: ask bike or e-bike (cap from the offer's item caps), period = the offer's period (3 years from the invoice date), and route by the offer's proof timing. Bike: the desk checks the invoice before granting (Cyprien, Q2); PT receipts stay spot-checked after. Léo and Nina must behave the same.
4. Refusing or withdrawing something already granted ends it today (or the date the desk picks), never before the request date. Wording: "Withdrawn on <date>: <reason>", not "ended on" the day before.
5. The form, the confirmation and the card must say the same thing about what happens next: take the sentence from the routing result, not per-screen text.
```

### R3 · P0 · Employee cards: one reason, keep the context
After a decision the card repeats the desk’s reason two or three times, hides the waitlist place during an appeal, and leaves documents "being checked".

Owns: apps/parking-me request cards (Requests.tsx, Home cards, decision and appeal blocks), the decision sentence built in apps/parking-api
Waits for: nothing
From:
- A1-07 (worse): appeal turns the card into "Desk check" and hides her waitlist position
- A1-09, A3-03, A9-04: reason shown 2-3 times ("Appeal not upheld: …" + "The desk wrote: …")
- A1-09, A3-03, A9-01: documents still "being checked" after the decision
- A1-06: odd 2026 line "Tier 6, rank 1"
- A5-02, A7-04: a refused quota or carpool card offers Appeal

```
R3 · Employee cards: one reason, keep the context

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me request cards (Requests.tsx, Home cards, decision and appeal blocks), the decision sentence built in apps/parking-api.

1. Build each card from one model: status line, one reason block ("The desk wrote: …" only if the desk typed a reason; the API's decision.sentence no longer embeds the reason), what happens next, documents, actions.
2. During an appeal keep the underlying state visible: "On the waitlist, position 119 · Appeal sent, answer by Wed 16 Dec". After a rejected appeal the position comes back.
3. Documents take the state of the decision that used them: checked, not valid (with reason), or not needed any more.
4. Offer Appeal only where the offer allows it (permits, subsidies); quota refusals and carpool declines offer "Ask again" or the alternatives instead.
5. Bike subsidy card says whether it is the first one in the 3-year period.
6. Check the 2026 history line of Léa (A1-06) against the seed; fix whichever is wrong.
```

### R4 · P0 · One set of numbers
The same day shows different numbers on different screens: the first thing a demo audience notices.

Owns: packages/parking-ui formatters (new format.ts: money, ratio, minutes, dates with year), occupancy and availability counts in packages/parking/src/engine (occupancy.ts, a shared freeSpaces()), Home car chip, contract/fixtureApi parity
Waits for: nothing
From:
- S-04, A6-01: car chip 38 min vs a 50-min drive (Léa 29 vs 41)
- A6-05: Yearly 239 used + 13 released on 240 spaces; Occasional 50/50 while the round gave 63
- A5-02: 50 free on the desk vs "63 left" for the employee
- A3-01, B6-01, B6-03: ratio 9.99 printed
- A8-01, A11-01: "CHF 1,000" and "CHF 1’000" on one page
- A1-04: 371 vs 372 requests; B8-01: "Who is affected (20)" shows 17 rows, some only ids; B10-01: survey coverage 47.2% PDF vs 45.3% desk
- C-04: mock differs from API, no banner; A3-01, B2-07: dates without year

```
R4 · One set of numbers

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: packages/parking-ui formatters (new format.ts: money, ratio, minutes, dates with year), occupancy and availability counts in packages/parking/src/engine (occupancy.ts, a shared freeSpaces()), Home car chip, contract/fixtureApi parity.

1. One formatter module used by desk, employee app and reports: money (Swiss style per Q4), ratio (above a cap or with no usable PT: "no usable PT", never 9.99), durations, dates (add the year when it is not the current year).
2. Car chip on Home = the drive time of the trip shown below it (same source, same time of day).
3. Occupancy: a released space counts once (as released, not also as used); occasional capacity includes spaces released into it, so used never exceeds capacity. One freeSpaces(carPark, date, part) used by desk occupancy, the daily round and the employee Book screen.
4. Counts that must match: requests on the inbox page and the round list; what-if "who is affected" count and rows (with names, never bare ids; reduced-mobility holders excluded or flagged); survey coverage in PDF and desk (one function).
5. Data age: show it against the demo clock, or say "fetched live" without a time later than the demo clock.
6. Mock mode: a visible "Demo data (offline)" banner, and a parity test that runs the same scenario against fixtureApi and the API and compares occupancy, quota and first-screen numbers.
```

### R5 · P1 · Desk gaps: feedback, gate list, rules into tiers, read-only
Actions that work but give no answer, and the one list a guard needs ahead of time only shows today.

Owns: apps/parking-desk screens: Access / gate list, Insights "Save as a rule", TierEditor (rounds), bulk actions in Inbox, read-only shell and disabled buttons, Employees refresh; apps/parking-api/src/routes/reports.ts access export
Waits for: nothing
From:
- A10-02, B7-01: gate list fixed to today (Fri 11 visitor exists in the API); XLSX one car park per file
- B3-04, B9-01: "Save as a rule" and "Save tiers" give no message; no way to add a saved rule to a tier; a tier after "Everyone" gets generic text
- B1-02: bulk "Withdraw the subsidy" asks no reason
- B2-08 (worse): read-only users see disabled buttons with no reason, reason box and Refresh stay active
- B6-01: page Refresh ends with only "Updated."
- A1-09: Reject appeal saves at once (no confirm step)

```
R5 · Desk gaps: feedback, gate list, rules into tiers, read-only

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: apps/parking-desk screens: Access / gate list, Insights "Save as a rule", TierEditor (rounds), bulk actions in Inbox, read-only shell and disabled buttons, Employees refresh; apps/parking-api/src/routes/reports.ts access export.

1. Gate list: date picker (today by default, next 7 days), plate search kept; XLSX has one sheet per car park plus Notes.
2. Every save gives a result line: "Rule saved: 49 people match. Use it in a tier or an offer." / "Tiers saved, version 3. Simulate to see the effect."
3. Tier editor: "Add a saved rule" picker listing saved Insights rules with their live count. A tier placed after an "Everyone" tier shows a warning ("nobody reaches this tier") instead of the generic text.
4. Bulk actions that need a reason (withdraw, refuse, proof not valid) ask for one reason applied to all, shown in the confirm with the names.
5. Read-only roles: every disabled action has a tooltip and inline text "Read only for HR and finance"; reason box and Refresh disabled too.
6. Refresh on Employees reports per person: updated, unchanged, failed (with why).
7. Reject appeal gets the same confirm step as Uphold.
```

### R6 · P2 · Words and translations sweep
Small text errors that make a demo look unfinished.

Owns: i18n files of desk, employee app and API notes; merge last in wave A
Waits for: nothing
From:
- C-02: English API text in round notes in FR/DE/IT; raw key "d.event.reminded" in history
- A1-04 "1 people", B7-01 "1 vehicles" (plurals)
- A11-04 "We ask because It takes…"
- S-02 appeal Why cut mid-word; A2-03 raw date "2026-10-28 11:05"; A6-01 space label "-2/105"
- B6-01 dev note "guess: Pelias as a second source" visible

```
R6 · Words and translations sweep

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: i18n files of desk, employee app and API notes; merge last in wave A.

1. Move API-built notes (round notes, history events) to keys + params, translated in the apps.
2. ICU plurals everywhere a count is shown; grep for "{n} " patterns.
3. Truncate with an ellipsis at a word boundary and a "more" toggle; format every timestamp through R4's formatter (coordinate: R4 owns the formatter, you use it once merged or add a TODO).
4. Space labels as "Level -2, space 105". Remove dev notes from the UI.
5. Add a test that fails on any raw key (pattern a.b.c) rendered in the four languages on the listed screens.
```

### X0 · P0 · Contract for the next phase (K0 + company config + messages)
K1, K2, C1, C2 and T18 all need new types. One contract PR, no behaviour change, keeps the parallel threads from colliding. It includes K0 from the carpool review.

Owns: packages/parking/src/types.ts, contract/ (dto, routes, fixtureApi stubs, README)
Waits for: nothing
From:
- K0 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs
- CompanyConfig field list in https://claude.ai/artifact/VyBzGYKebvcpttVhjrqFDG
- T18 messages on requests (plan 1)
- Appeal outcome per offer; crew size from car seats

```
X0 · Contract for the next phase (K0 + company config + messages)

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: packages/parking/src/types.ts, contract/ (dto, routes, fixtureApi stubs, README).

Open a "contract:" PR with types, routes and fixture stubs only:
1. K0 as written in the space types and carpool review (https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs): pool purpose + features (ev with kW, accessible, motorbike, wide, covered), restrictedTo, unusedGoesTo; Employee.vehicles {plate, kind: car|ev|phev|motorbike, seats?}; request needs vs wishes (reducedMobility, ev, carParkPrefs[]); CarpoolProfile (opt-in, role, seats, days, arrive/depart windows, pick-up point); CarpoolCrew {driverId, permitRequestId, passengers[{employeeId, state, joinedOn}], graceUntil?}; passenger grant; match card type (first name + initial, area, detour, time fit, days) and its routes.
2. CompanyConfig: one object with the fields of the rules review (exclusionZone, reducedMobility.source, hrFields mapping, slotTypes, visitor.billing, releaseCredit, carpool {crewMin, discountPct or driverPriceChf, graceDays}, tieBreak, renewalTier, dailyRoundAt, leftoversUntil, deskReviewWorkingDays, holidayCalendar, workdays, timezone, workingWeeksPerYear, spaceValuePerYearChf, surveyRequired, shiftArrivalBufferMin, trustedDeclarations, badPt.minDeparturesInWindow). GET/PUT /api/company/config.
3. Offer.appeal.onUphold: grant | reserveSpace | topOfWaitlist | subsidy; Offer.proofTiming: before | after.
3b. Quota on the request definition: Offer.quota {perMonth, groupId? (several offers share one quota), overQuota: strict | deskApproval}; a QuotaIncrease request kind (employee asks for a higher monthly quota for a period, desk decides). Exclusivity groups may name "carpoolPassenger" so a company can forbid e.g. PT subsidy for passengers.
4. RequestMessage {id, requestId, from: desk|employee, kind: text|askDocument|offerSpace|clarify, body, attachments?, proposal? {carParkId, spaceId?, dates?}, answer?: accepted|declined, readAt?}; Request.waitingOn: desk|employee|null; routes GET/POST /api/requests/:id/messages, POST .../messages/:mid/answer; unread counts on inbox and employee home.
5. README: which task fills each stub.
```

## Wave B · after X0
Engines, company config, messages and the remaining product items. Owned areas do not overlap.

### K1 · P1 · Space assignment engine (which space, after who)
EV, accessible and motorbike spaces exist only as numbers; tiers hard-code one car park’s pool ids; reduced-mobility overflow is silent.

Owns: packages/parking/src/engine (round.ts assignment pass, occupancy, daily, lottery.ts)
Waits for: X0
From:
- K1 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs
- Rules review: tie-break default = seeded lottery, seniority a company option
- Rules review: reduced-mobility source (HR or declared + proof) and dedicated spaces are company config

```
K1 · Space assignment engine (which space, after who)

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: packages/parking/src/engine (round.ts assignment pass, occupancy, daily, lottery.ts). Wait for: X0.

Do K1 from https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs: one yearly round per site; tiers name pool purposes, not ids (drop the regex rewrite); after ranking, an assignment pass gives accessible spaces to checked reduced-mobility holders, EV spaces to EV wishes, then car park preferences, then any space; overflow listed for the pre-publish check; unusedGoesTo applied in the daily round; released EV / accessible spaces go to people with that need first.
Also: ties broken by a seeded lottery by default (seed stored on the round, shown in the round view); seniority only when CompanyConfig.tieBreak says so. Reduced mobility counts from the source the config names (HR field or checked declaration).
```

### K2 · P1 · Carpool engine and API (driver-led crews)
Carpool today has no driver, lists every colleague without consent and lets any pair skip the round.

Owns: engine processes.ts carpool parts, apps/parking-api carpool domain and routes, removal of the instant carpool offer and of the /api/demo/users partner picker
Waits for: X0
From:
- K2 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs
- Cyprien: grant when one partner accepts, others join later; 30-day grace when alone; crew can exceed 2 (7-seat car); no price split

```
K2 · Carpool engine and API (driver-led crews)

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: engine processes.ts carpool parts, apps/parking-api carpool domain and routes, removal of the instant carpool offer and of the /api/demo/users partner picker. Wait for: X0.

Do K2 from https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs: opt-in profiles; matches from insights/carpool.ts (direction, detour, arrival and departure windows); driver requests the carpool permit and invites passengers (from matches, or by work email if the colleague opted in); granted once one passenger confirms, others join later and their own permits end the day before they join; crew max = driver's vehicle seats - 1; driver pays the carpool rate, one payroll line, no crewShares; when all passengers leave, graceUntil = +30 days, then standard price and no carpool priority next round; passengers keep 6 occasional days and may take the PT subsidy by default (Cyprien, Q5); a company forbids it by putting carpoolPassenger in the PT subsidy's exclusivity group (X0), no separate switch. Remove the instant carpool offer and crewShares; migrate the demo crews.
```

### K5 · P1 · Demo data for space types and carpool
The new engines need vehicles, opted-in carpoolers and featured pools to show anything.

Owns: data/demo (synth.ts, company.json, seed), consistency tests
Waits for: X0
From:
- K5 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs

```
K5 · Demo data for space types and carpool

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: data/demo (synth.ts, company.json, seed), consistency tests. Wait for: X0.

Do K5 from https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs: vehicles with kinds (some EV, a few motorbikes, one 7-seater), ~25 opted-in carpool profiles along two corridors so matches appear, Sofia as a driver with Léo and one more passenger, pools with features. Keep persona stories (demo-seed stories) intact and update the usability script lines that change.
```

### C1 · P1 · One company configuration
Cyprien: every rule is tool-wide or company specific, and company ones belong to one configuration set at onboarding. 22 rules are stored twice, hard-coded or tied to "Demo SA".

Owns: data/demo/company.json + synth.ts config section, a config loader in packages/parking, the constants listed in the rules review, demo-company names in desk/API code
Waits for: X0
From:
- Rules review https://claude.ai/artifact/VyBzGYKebvcpttVhjrqFDG
- Stored twice: PT subsidy, release credit amount, exclusion zone, daily round time
- Constants: shift buffer 15 min, desk review 5 days, bike cap CHF 300, 44 working weeks
- Hard-coded: Demo SA, lhq-garage defaults, offer ids, /pt/i, Europe/Zurich; no public holidays
- Visitor billing to cost centre, slot names and costs, HR/LDAP field mapping: company

```
C1 · One company configuration

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: data/demo/company.json + synth.ts config section, a config loader in packages/parking, the constants listed in the rules review, demo-company names in desk/API code. Wait for: X0.

1. Load CompanyConfig (X0) once; every rule in the rules review marked company or tool default reads from it. Remove the second copy of each value stored twice (offer keeps price and subsidy; settings keep the rest).
2. Replace the constants and hard-coded demo names with config fields; look offers up by type, not id; timezone from config (no +01:00); public holidays from a canton calendar (Vaud for the demo) in working-day counts and rounds.
3. Visitor billing: hostCostCentre | free | notTracked. HR fields: a mapping table read by the employee upload; rules hide fields a company lacks.
4. A read-only "Company configuration" page in the desk listing every value and its source (T16 will make it editable).
5. Tests: changing a config value changes the outcome (e.g. tieBreak, deskReviewWorkingDays, holiday).
```

### C2 · P1 · Generic appeals and bad-PT frequency
Only the permit appeal is built; Cyprien wants the outcome to follow the offer. Bad PT ignores how often PT runs.

Owns: upholdAppeal / rejectAppeal in apps/parking-api/src/routes/desk.ts, appeal parts of the desk task card, packages/parking/src/insights (finders.ts, options.ts)
Waits for: X0
From:
- Rules review: upheld appeal outcome depends on the offer (space, subsidy, waitlist top)
- Rules review: bad PT should count frequency in the arrival window

```
C2 · Generic appeals and bad-PT frequency

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: upholdAppeal / rejectAppeal in apps/parking-api/src/routes/desk.ts, appeal parts of the desk task card, packages/parking/src/insights (finders.ts, options.ts). Wait for: X0.

1. Appeals on any offer that allows them; Uphold does what Offer.appeal.onUphold says (grant, reserve space else top of waitlist, subsidy granted, top of waitlist). Task card shows the outcome before confirming.
2. Bad PT: count PT departures reaching the site in the arrival window (from Paths trips); "bad" when below CompanyConfig.badPt.minDeparturesInWindow even if the ratio is fine. Show "2 connections between 07:00 and 08:00" on the employee detail and in finders.
```

### T18 · P1 · Messages on each request, desk and employee
Asked by Cyprien: the desk needs to ask for a new scan, clarify, or offer a specific space without refusing.

Owns: new RequestThread component (packages/parking-ui), hooks in the desk task card and the employee request card, message routes in apps/parking-api
Waits for: X0, R3
From:
- Plan 1 T18
- Run 2: Ask for a document exists but has no reply path

```
T18 · Messages on each request, desk and employee

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: new RequestThread component (packages/parking-ui), hooks in the desk task card and the employee request card, message routes in apps/parking-api. Wait for: X0, R3.

Fill X0's message routes. Desk: "Message" on every task card with kinds Ask for a document (employee uploads in reply), Clarify, Offer a space (car park, dates; employee Accept / Decline; Accept grants). Request shows "Waiting on employee" and leaves the due-soon count while waiting. Unread badges on inbox rows and on the employee Home. History records each message. Names: the employee sees "Mobility desk", not the desk user's name (T14).
```

### T8 · P1 · Address change approved by the desk
Cyprien: an employee address change needs desk approval and refreshes Paths, Pareto and Prism data.

Owns: apps/parking-me profile / address screen, desk inbox reason addressChange, routes/employees.ts
Waits for: X0, R2
From:
- Plan 1 T8
- Run 2 B2-03 (desk-side fix) and B6-03 (map fix leaves town "Nulle-Part", PT "–")

```
T8 · Address change approved by the desk

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me profile / address screen, desk inbox reason addressChange, routes/employees.ts. Wait for: X0, R2.

Employee asks for a new address (with a date); desk approves or refuses in the inbox; on approval R2's routing re-checks eligibility of open and granted requests (a permit inside the exclusion zone gets a notice, not an instant withdrawal) and forgets saved trips (T9). After a map fix, town, PT time and ratio refresh in the list (B6-03).
```

### T7 · P1 · Offer versions instead of edits
Cyprien: an edited offer becomes a new version for new requests; existing ones keep theirs.

Owns: Offers screen, offer routes, engine lookups by version
Waits for: X0
From:
- Plan 1 T7

```
T7 · Offer versions instead of edits

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: Offers screen, offer routes, engine lookups by version. Wait for: X0.

As in plan 1 T7 (https://claude.ai/artifact/GekQ8DCkPcXPKebVutRqD2#T7): saving an offer creates version n+1 from a date; requests keep offerVersion; the offer page shows versions and how many requests are on each.
```

### T13 · P1 · Leavers and mid-year joiners
Plan 1 item not started; also feeds K2 (a passenger who leaves) and the reserve pool.

Owns: data/demo (after K5), engine end grants and promote waitlist, finance proration, employee upload diff
Waits for: X0, K5
From:
- Plan 1 T13

```
T13 · Leavers and mid-year joiners

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: data/demo (after K5), engine end grants and promote waitlist, finance proration, employee upload diff. Wait for: X0, K5.

As in plan 1 T13 (https://claude.ai/artifact/GekQ8DCkPcXPKebVutRqD2#T13), plus: a leaving carpool passenger triggers K2's crew rules; a leaving permit holder promotes the waitlist with the same rule as R1's re-offer.
```

## Wave C · after K1, K2, C1
Screens on top of the new engines, privacy, slots, onboarding, then run 3.

### K3 · P1 · Employee app: vehicles, wishes, carpool profile and crew
Screens for the new space types and carpool model.

Owns: apps/parking-me (vehicles, request wishes, carpool profile, matches, crew)
Waits for: K1, K2, K5
From:
- K3 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs

```
K3 · Employee app: vehicles, wishes, carpool profile and crew

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: apps/parking-me (vehicles, request wishes, carpool profile, matches, crew). Wait for: K1, K2, K5.

Do K3 from https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs. Match cards show first name + initial, area, detour, time fit, days; never an address; full name only after both accept.
```

### K4 · P1 · Desk: pool features, assignment alerts, crews, corridor nudge
The desk must see who got which space, overflow, and every crew.

Owns: apps/parking-desk (setup features, round assignment and alerts, crews, corridor nudge)
Waits for: K1, K2, K5
From:
- K4 in https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs

```
K4 · Desk: pool features, assignment alerts, crews, corridor nudge

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: apps/parking-desk (setup features, round assignment and alerts, crews, corridor nudge). Wait for: K1, K2, K5.

Do K4 from https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs, including the round's lottery seed shown next to tie-broken ranks (K1).
```

### T14 · P1 · Privacy pass between employees
Cyprien: no employee sees another employee’s name or details unless they opted in (carpool). The desk keeps full names.

Owns: all employee-facing routes and screens (apps/parking-me, routes/me.ts), a test that scans employee responses for other people’s names
Waits for: K2, T18
From:
- Mockup "released space taken by <name>"
- Partner picker on GET /api/demo/users (removed by K2)
- Message author names (T18)

```
T14 · Privacy pass between employees

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: all employee-facing routes and screens (apps/parking-me, routes/me.ts), a test that scans employee responses for other people’s names. Wait for: K2, T18.

Audit every /api/me route and employee screen: remove other employees' names, departments, plates and addresses unless the person opted in and the relation exists (crew member after both accepted). "Your space was taken by a colleague", never a name. Add an API test that walks every /api/me route as each persona and fails on any other employee's name or id. The demo role switcher stays but is marked demo-only.
```

### T6 · P1 · Slot types per company
Cyprien: "half day" is one company’s word; others have morning, afternoon or evening slots with their own price. The rules review says slot handling needs its own review first (Q6).

Owns: engine booking / occupancy / daily round by slot, ledger pricing per slot, Book screen, occupancy grid
Waits for: C1, K1
From:
- Plan 1 T6
- Rules review: am/pm built into types and ledger; half-day release split

```
T6 · Slot types per company

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: engine booking / occupancy / daily round by slot, ledger pricing per slot, Book screen, occupancy grid. Wait for: C1, K1.

Starts only after the slot review D2 (Cyprien, Q6): replace am/pm with CompanyConfig.slotTypes {id, label, from, to, priceChf}; bookings, releases, occupancy (busiest slot = day figure), daily round and ledger work per slot; a released full day can be split by slot only if the config allows it.
```

### T16 · P2 · Company onboarding flows
Cyprien’s later work package: create a company from scratch with everything C1 put in one configuration.

Owns: new desk area: company, sites, car parks and pools, offers, tiers, slots, HR mapping, employee upload
Waits for: C1, T6, T7, T13
From:
- Plan 1 T16
- Rules review: config fields, HR/LDAP mapping

```
T16 · Company onboarding flows

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: new desk area: company, sites, car parks and pools, offers, tiers, slots, HR mapping, employee upload. Wait for: C1, T6, T7, T13.

Wizard that edits CompanyConfig (C1) step by step: company and sites, car parks and pools with features, slot types, offers (versioned, T7), tiers with saved rules, HR field mapping and employee upload, review page. The demo company must be reproducible by running the wizard.
```

### R9 · P1 · Usability run 3
Check the fixes and the new carpool and space flows the same way, with a comparison to run 2.

Owns: docs/usability (script + run), local WSL session
Waits for: R1, R2, R3, R4, R5, K3, K4, C1

```
R9 · Usability run 3

Repo slvlirnoff/pendular-next, base branch parking/main (PRs 16 to 28 merged); open your PR into parking/main. Read packages/parking/src/contract/README.md and the CLAUDE.md guides first. Contract types change only through the X0 "contract:" PR; if you need more, say so in your PR. Run 2 results with step ids and notes: docs/usability/run-2/results.json on branch claude/usability-run-2 (commit d3d74e0, screenshots in docs/usability/run-2/shots/). Keep EN/FR/DE/IT keys complete. Add tests next to the code you change; the mock (fixtureApi) and the real API must answer the same. Do not touch files owned by another task except where the task says so.

You own: docs/usability (script + run), local WSL session. Wait for: R1, R2, R3, R4, R5, K3, K4, C1.

Update the script: replace A7 carpool steps with the driver-led flow (opt in, match, invite, first accept grants, second joins later, all leave -> grace), add EV wish and accessible overflow steps, messages (T18), address approval (T8), gate list for another day. Results add vsRun2. Build the comment page with run 2 comparison.
```
