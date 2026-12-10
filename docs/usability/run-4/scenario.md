# Pendular usability run 4: personas and everyday use cases

Two sources: the run 4 steps below (written knowing the tool), and the 152 blind daily tasks in
`testing/daily-tasks.md` (written without it). Each step carries the blind task ids it tests in `[brackets]`;
Part T adds a probe for every blind task no step covers. Coverage per task: **covered** (doable, ease 2-3),
**partly** (doable with friction, or only part of the goal), **not** (no way in the tool), **out of scope?**
(hardware, rooms, keys: reported, not dropped). Stressful tasks (!) and the 9 stress moments get their own section.

Basis: parking/main after PR 117 (business trips desk) and the employee vehicle PR. Run on Cyprien's WSL from the
W1 worktree, live Paths/Pareto/Prism on :8787 (`PARKING_LIVE_API_URL`). Rebuild: `pnpm install`, `pnpm demo:synth`
(keeps recorded files), restart `pnpm dev:parking`, `POST /api/demo/reset`. Demo today Wed 9 Dec 2026 10:00.

## How each step is scored

Every use case starts from a neutral screen (employee Today, desk Inbox, or the role's landing screen) with no URL.
The tester reads the trigger, finds the way, does the task, and records:

- **Ease** (0 to 3): 3 found and done at once; 2 one hesitation or a wrong turn; 1 found only after a search through menus;
  0 not found in 60 s (then the URL is used and the rest still scored). Seconds and clicks.
- **Screen** (ok / issue): readability (size, contrast, density), clarity (labels, plain nouns, one way to do it),
  simplicity (no duplicated controls, no dead ends), wording rule (plain nouns, no slogans, dd.mm.yyyy, no raw keys or codes).
- **Correct** (ok / issue / wrong): the result, numbers, dates and what other people see match the rules
  (CLAUDE.md domain rules, contract README).
- **Told** (ok / issue / na): the other side (employee or desk) sees the result, in news or e-mail.
- Result: pass / partial / fail / blocked. A note with the exact words seen, and screenshots.

Screens: desk 1440x900; employee phone 390x844 and employee desktop 1440x900 (sidebar layout from PR 108).
Screenshots in `docs/usability/run-4/shots/<step>_<n>_<slug>.png`. Results in `docs/usability/run-4/results.json`,
report as a page with findings ranked by impact.

Order: one state for parts E, K, D, H, F, R, V; reset before part Q. Steps that change data say so.

---

## Part E · Employees (phone first, then desktop for E-01, E-05, E-09)

### Ines Bovet (E-0001) · holds a permit, bad public transport, two children
- **E-01** Today: "Do I have a space tomorrow, and where?" Read Today and Tomorrow. Expect the space (or its car park), the trip, any desk message. `[DRV-01]`
- **E-02** "I'm working from home Monday and Tuesday next week": release both days. Expect the credit stated, take-back until the round, the days marked. `[DRV-02 DRV-03 LVR-06]`
- **E-03** "I want only Wednesday afternoon off": release a half day. Expect the half day shown as half, the right credit. `[PRT-06]`
- **E-04** "What did I pay in November and why?": find payments. Expect each line with dates and rule, the same as the desk statement. `[DRV-10 MOT-04]`
- **E-05** "I'm moving to Lausanne on 1 Feb": report the move. Expect the form, what is checked again, the request shown as waiting on the desk. `[DRV-15 HR-03]`
- **E-06** "I changed my car": change the plate. Expect the new plate on the gate list from tomorrow, said in words. `[DRV-06]`
- **E-07** "I have a visitor on Friday": book a visitor space. Expect the visitor's name on the card, the cost centre charged. `[REC-03]`

### Léa Favre (E-0002) · could switch to public transport, 2027 waitlist
- **E-08** "Where am I for 2027?": read the request. Expect tier, rank, cut-off, what happens next, other options. `[DRV-09 PT-07]`
- **E-09** "Would a PT subsidy be better for me?": compare on Commute and Benefits. Expect cost per year with and without, what she gives up. `[NEW-03 PT-09]`
- **E-10** Switch to the PT subsidy from 1 Feb with a receipt. Expect the permit ending the day before, the 2027 request withdrawn, both said before confirming. `[DRV-11 PT-01 PT-02]`

### Marco Bianchi (E-0003) · reduced mobility
- **E-11** "Is my disability card checked?": read the request. Expect the document state and the answer date. `[RMB-01 RMB-03]`
- **E-12** "I need an accessible space next week, my usual one is taken by works": ask the desk. Expect a thread to the desk, answer time. `[RMB-04]`

### Camille Rochat (E-0004) · early shift, appeal
- **E-13** Book an early-shift day. Expect the Early shift slot only for her, its times and price. `[PRT-06]`
- **E-14** Read her appeal. Expect the appeal date, the answer date, her waitlist place kept. `[DRV-09 MOB-09]`

### Nina Keller (E-0007) · cyclist at Renens
- **E-15** "Did they pay my e-bike?": find the subsidy state. Expect the invoice state and the amount, or what is missing. `[BIK-02]`
- **E-16** "I broke my wrist and can't cycle for six weeks": temporary medical need. Expect the form with dates and the certificate. `[DRV-14 BIK-03]`

### Motorbike rider (E-0513, or the persona the vehicle PR adds)
- **E-17** Book a motorbike day for tomorrow. Expect the motorbike offer (CHF 2), first come, no quota; a car driver does not see it as available. `[MOT-01]`
- **E-18** Declare a second vehicle (car) and check which plate the gate gets. `[DRV-07 NEW-04]`

## Part K · Carpool

- **K-01** Sofia (E-0005, driver, crew forming): invite a matched colleague, remind once. Expect first name + initial, seats, a once-a-day reminder with a plain sentence. `[CPD-01 CPD-06 NEW-05]`
- **K-02** Léo (E-0006, invited): confirm from Today. Expect what he gets and gives up, then Sofia's permit granted, both told. `[CPP-01]`
- **K-03** Passenger of an active crew (E-0285, driver E-0173): "My driver is on holiday tomorrow": book an occasional day as a passenger. Expect first in line, quota of 6, the ride-home allowance. `[CPP-02 CPP-03]`
- **K-04** Passenger asks a driver for a ride (PR 108). Expect the request reaches the driver, who accepts or declines. `[CPP-01]`
- **K-05** Driver in grace (E-0378): read the page. Expect the grace end date, the standard price after it, suggested partners. `[CPD-03]`
- **K-06** A passenger leaves a crew. Expect the driver told, the grace period starting, the desk crew list updated. `[CPP-04 CPD-03 LVR-05]`

## Part D · Mobility manager (Claire, desk-mobility)

- **D-01** Inbox: "What needs me today?" Expect tiles that add up and link, due dates, a plain reason per row. `[MOB-01]`
- **D-02** Phone call: "Camille Rochat, where am I?" Find her by name, e-mail and plate; answer from the person page. `[MOB-04]`
- **D-03** Check Marco's disability card and decide. Expect the proof inline, the decision told to him. `[MOB-03 RMB-01]`
- **D-04** Decide Camille's appeal (uphold: reserve space). Expect the space named, the waitlist unchanged for others. `[MOB-09]`
- **D-05** E-mail from Anne (temporary need after surgery): log it and grant on a condition. Expect the condition, its due date, a reminder. `[MOB-05 DRV-14]`
- **D-06** Daily round: read today's round, simulate, publish. Expect counts that add up (pool, released, booked), who is told. `[MOB-02]`
- **D-07** Yearly round 2027: read tiers, simulate, the pre-publish check, publish. Expect the tier policy visible from the round and the daily round policy switchable (Cyprien's point). `[MOB-06 MOB-07 MOB-08 DRV-08]`
- **D-08** Occupancy next week by slot: find the busiest day and the free spaces. Expect half days and full days consistent. `[MOB-02 MOB-11]`
- **D-09** Close 12 spaces at Renens next week for works. Expect who is hit, the fix, the people told in their language, occupancy lowered. `[MOB-10]`
- **D-10** Raise the yearly price by CHF 10 from 1 Jan for current holders. Expect who is affected, news and mail. `[MOB-16]`
- **D-11** Offers and tier policies: find where to edit the yearly permit's eligibility and the tiers. Expect one place for each, no duplicate with Company setup. `[MOB-06]`
- **D-12** Change a person's grant: move Ines to Renens from a date, suspend Marco for a leave over New Year. Expect the preview, the fee, the dates over the year end. `[HR-04]`
- **D-13** Insights: find people who could switch to PT and the carpool potential north. Expect counts per finder, no "campaign list" button, a map. `[MOB-12 MOB-13]`
- **D-14** Modal split and climate report: download the PDF. Expect the Prism pages per site, readable numbers. `[MOB-15 EXE-02 EXE-05]`
- **D-15** Desk users: add a reception user for Renens only. Expect the role's menu limited.

## Part H · HR (Martin, desk-hr)

- **H-01** "Payroll cut-off is tomorrow": read December changes and corrections. Expect wage codes, one line per change, totals that match the file. `[FIN-01 FIN-02]`
- **H-02** Close December; then a late change shows as a correction in January. Expect only HR can close, January readable. `[FIN-03 FIN-04]`
- **H-03** "Hugo Rey leaves on 31 Jan": set the last working day. Expect what ends named, the employee told. `[HR-02 LVR-01]`
- **H-04** Upload a joiner with reduced mobility (CSV); then make his yearly request (Do for). Expect the joiner welcome, the request in the need tier (run 3 L-13 bug). `[HR-01 HR-08 MOB-22 NEW-02]`
- **H-05** "Why was CHF 85 deducted from Ines?" Statement. Expect each line with dates and rule. `[DRV-10]`

## Part F · Finance (Paola, desk-finance) and Fleet (desk-fleet)

- **F-01** Finance: costs by cost centre, visitor charges, the payroll file's cost-centre sheet. Read only. `[FIN-07 FIN-10]`
- **F-02** Finance What if: permit price +10 and PT subsidy cap +100. Expect per car park, people affected. `[FIN-08 EXE-04]`
- **F-03** Fleet manager: week calendar of pool vehicles; book a car for someone on Thursday. Expect the clash check, the booking on the employee's Trips. `[FLT-01 TRV-01]`
- **F-04** Fleet: take a car off service for two days. Expect clashes moved and the people told. `[FLT-07]`
- **F-05** Business trips desk (PR 117): find this week's trips, one waiting claim; approve or ask. Expect the Paths price, the 5 % rule, payroll line. `[FIN-05 TRV-06]`
- **F-06** Employee side: plan a business trip (trip search), book a pool car, claim a train ticket. Expect the price, the claim state, the refund on payments. `[TRV-01 TRV-02 TRV-05]`
- **F-07** Fleet report: usage per vehicle and per month. Expect numbers that match the calendar. `[FLT-05]`

## Part R · Reception (Nadia, desk-reception)

- **R-01** "Whose car is VD 482 117?" by plate. Expect the person, today's right in words (holder who released today is not "no permit"). `[MOB-18 REC-04]`
- **R-02** A car parked with no right: log an incident. Expect the incident list, the desk told. `[DRV-05 RMB-02]`
- **R-03** Today's list: find visitors arriving this morning. Expect names, hosts, times. `[REC-01]`
- **R-04** Try to open a person page or payroll by URL. Expect a plain refusal.

## Part V · Viewer (desk-viewer)

- **V-01** Read modal split, climate report and fleet report. Expect read-only, no buttons that act. `[EXE-01 EXE-02 EXE-06]`
- **V-02** Try any write (round publish, offer edit). Expect hidden or refused in plain words.

## Part Q · Across the apps (after a reset)

- **Q-01** Screen quality sweep: every desk screen at 1440x900 and every employee screen at 390x844 and 1440x900. Per screen: title is a plain noun, no narrating subtitle, dates dd.mm.yyyy, money never wraps, tables scroll in their card, the main button in view. List each breach.
- **Q-02** Duplicates and dead ends: list controls or settings reachable in two places (company setup vs parking setup, offers, tiers, desk users) and links that go nowhere.
- **Q-03** FR, DE, IT on the person page, Today, payments, fleet, claims: no raw keys or English left.
- **Q-04** Privacy: no other employee's name on employee screens except opted-in carpool crews. `[RMB-05 CPP-05 EXE-07 HR-09]`
- **Q-05** Mock mode (`?mock=1`) on five screens: same answers as the API.
- **Q-06** Verdict per persona: how easy their everyday tasks are (easy / some friction / hard), with the three worst moments.

## Part T · Blind daily tasks not covered above (probe each: find a way from the role's landing screen in 60 s)

Each probe records the place tried, the verdict (covered / partly / not / out of scope?) and the words seen.

### Regular driver (Ines E-0001)
- **T-01** `[DRV-04 !]` Take back the day released in E-02 before the round. Expect the day back, nobody else hit.
- **T-02** `[DRV-05 !]` "Someone is in my space": report it from the employee app; where to park now.
- **T-03** `[DRV-07 !]` Temporary plate for this week only (partner's car); the gate list shows it for those days.
- **T-04** `[DRV-08]` Renew for 2027 in the yearly round; the deadline shown on Today before it passes.
- **T-05** `[DRV-12]` Park at Renens tomorrow for a meeting (other site day).
- **T-06** `[DRV-13]` Ask for a space with a charger (EV).
- **T-07** `[DRV-16 !]` Barrier or badge does not open at 07:30 (out of scope? check for a help or contact line).
- **T-08** `[DRV-17 MOB-14]` Commuting survey: employee answers; desk writes, sends, chases non-answers.

### Public transport user (Léa E-0002 after E-10)
- **T-09** `[PT-03]` When and how much the subsidy shows on the payslip.
- **T-10** `[PT-04 !]` Trains cancelled: a car day space today as a PT subsidy holder.
- **T-11** `[PT-05]` Monthly pass: claim each month.
- **T-12** `[PT-06 !]` Lost pass, new receipt mid-year: replace the proof.
- **T-13** `[PT-08]` Shuttle from the station to Renens and its times (trip search).
- **T-14** `[CPP-06 LVR-02 !]` Subsidy with carpool passenger grant (exclusivity); a leaver's unused subsidy (refund or owed).

### Cyclist (Nina E-0007)
- **T-15** `[BIK-01 BIK-06]` Bike room space, shower, locker, socket (out of scope?).
- **T-16** `[BIK-04]` Log bike days for a per-day bonus.
- **T-17** `[BIK-05 !]` Report a stolen bike (out of scope? where would she ask the desk).

### Part-timer (a 60 % employee from the staff list, picked at run time)
- **T-18** `[PRT-01 PRT-05]` A price that fits three days a week; the percentage rising to 80 % in April.
- **T-19** `[PRT-02 PRT-03]` Book Mon-Tue-Wed every week in one go; swap Wednesday for Thursday this week.
- **T-20** `[PRT-04 ! HR-05 HR-07 !]` Part-time in the round (how tiers treat it); HR changes 100 % to 60 %; fairness figures for the works council.

### New joiner and leaver
- **T-21** `[NEW-01 ! NEW-06 ! REC-05]` Day one with no login: where to park, reception lets them in.
- **T-22** `[LVR-03]` Return badge or remote (out of scope?).
- **T-23** `[LVR-04 ! HR-02]` Open travel claim when leaving: still paid, shown to HR at the last day.

### Reduced mobility (Marco E-0003)
- **T-24** `[RMB-02 !]` Someone without a card in the accessible space again: report it.
- **T-25** `[RMB-06 !]` Lift out of order: told before arriving (desk notice to a site).
- **T-26** `[HR-06]` Confidentiality: who on the desk sees the reason and the card.

### Motorbike rider
- **T-27** `[MOT-02]` Ten day tickets at once.
- **T-28** `[MOT-03 ! BIK-03 !]` Rainy or snowy week: a car day space for a rider or cyclist.
- **T-29** `[MOT-05 !]` Motorbike area full on arrival.
- **T-30** `[MOT-06]` Yearly motorbike permit vs day tickets.

### Carpool
- **T-31** `[CPD-02 ! CPD-08]` Driver alone today, or on holiday two weeks: the crew's space.
- **T-32** `[CPD-04]` Add a third passenger.
- **T-33** `[CPD-05 !]` Driver sick at 06:30: tell passengers, one of them drives.
- **T-34** `[CPD-07]` What the driver pays, what passengers pay.

### Mobility manager
- **T-35** `[MOB-11]` Released days not booked: why (occupancy, release vs booking).
- **T-36** `[MOB-17 !]` Neighbour complaint: show the alternatives offered (modal split, offers).
- **T-37** `[MOB-19]` 30 visitor spaces for a client event.
- **T-38** `[MOB-20]` Weekly no-shows: list and remind.
- **T-39** `[MOB-21 !]` Two permits or a fake address: investigate.

### HR
- **T-40** `[HR-09 !]` Complaint about a colleague seeing personal data: where to check what was shown.
- **T-41** `[HR-10 FIN-06]` Taxable or not, salary certificate box F, yearly totals per employee.

### Finance
- **T-42** `[FIN-04 !]` Charged twice or after leaving: correct next month.
- **T-43** `[FIN-09 !]` Who approved a claim and when (audit).

### Fleet
- **T-44** `[FLT-02 !]` Scratch or low fuel on return: log and charge.
- **T-45** `[FLT-03 FLT-04]` Service, MFK and tyre dates.
- **T-46** `[FLT-06 !]` Who drove car X on 3 Nov 14:20 (fine).
- **T-47** `[FLT-08]` Driving licence validity for bookers.
- **T-48** `[FLT-09]` Add an electric car, retire a diesel.
- **T-49** `[FLT-10 ! REC-06]` Keys not returned; reception hands out keys (out of scope?).

### Business trips (employee side)
- **T-50** `[TRV-03]` Claim km for own car.
- **T-51** `[TRV-04 !]` Rejected claim: reason and fix.
- **T-52** `[TRV-07]` EUR receipt converted.
- **T-53** `[TRV-08 !]` Cancelled trip: car and advance cancelled.

### Reception
- **T-54** `[REC-02 !]` Visitor with no booking: find a space.
- **T-55** `[REC-07]` Contractor vans for two weeks.
- **T-56** `[REC-08 REC-09 !]` Visitor cars still in at end of day; who is on site by car (emergency).

### Viewer / executive
- **T-57** `[EXE-03]` Cost per employee and trend.

## Part S · Stress moments (run as one sequence each, timed)

- **S-1** Monday 07:45, both car parks full, three calls at once (MOB-01/02, REC-02, DRV-05).
- **S-2** Round publish day: notifications, disappointed employees, first appeals (MOB-08, DRV-09).
- **S-3** Payroll lock day with a late leaver and a double charge (FIN-03, FIN-04, HR-02).
- **S-4** Snow day: cyclists and riders want car spaces (BIK-03, MOT-03).
- **S-5** Car park closure with one week's notice (MOB-10).
- **S-6** New joiner day one, no login (NEW-01, NEW-06, REC-05).
- **S-7** Carpool driver sick at 06:30 (CPD-05, CPP-02).
- **S-8** Pool car fine three weeks later (FLT-06).
- **S-9** Board needs the CO2 number by Friday (EXE-05, MOB-15).

## Report additions

- Coverage table: all 152 task ids with step, verdict, ease, and a note; totals per persona; every (!) task listed with its verdict.
- Out-of-scope list (badge, barrier, bike room, keys, lifts): "not covered, out of scope?" with a one-line suggestion (contact line, notice, or nothing).
