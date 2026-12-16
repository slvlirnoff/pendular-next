# Pendular usability run 5: what changed since run 4, what is still weak, and the words

Basis: parking/main **e9c5cdb** (run 4 fixes B1-B8, address corrections PR 141, audit log A0-A6). Run on Cyprien's WSL
from the W1 worktree with live Paths/Pareto/Prism on :8787 (`PARKING_LIVE_API_URL`). Rebuild first: `git pull`,
`pnpm install`, `pnpm demo:synth` (keeps recorded files), restart `pnpm dev:parking`, `POST /api/demo/reset`.
Demo today Wed 9 Dec 2026 10:00.

Run 5 has three aims, in this order of weight:

1. **Re-test every run 4 step that was partial or failed**, and every blind task that was partly or not covered and that
   B1-B8 claimed to fix (ids kept from run 4, so the report can compare).
2. **Test what is new**: address corrections (employee, desk, HR, upload), the audit log and the auditor role, settings
   lock and mandatory reasons, reception let-in and name search, HR staff records, medical dates and extension,
   subsidy pay per month, motorbike days, other-site day with paired release, EV wish, temporary car, carpool asks,
   licences, round dates, first-come occasional days, and a short from-scratch setup.
3. **Words**: every screen, news item, e-mail and PDF, read against the wording rule (Part W). This part feeds the
   wording fix bundle, so quote the exact text.

Steps that passed cleanly in run 4 are **not** redone unless a fix touched them (listed as "smoke" in Part Z: one look,
one line).

## How each step is scored

Same as run 4. Start from the role's landing screen with no URL. Record:

- **Ease** 0-3 (3 found and done at once; 2 one wrong turn; 1 found only after a search through menus; 0 not found in 60 s,
  then use the URL and still score the rest), seconds and clicks.
- **Screen** ok / issue: readability, clarity, one way to do it, wording rule (below).
- **Correct** ok / issue / wrong: result, numbers, dates, what others see.
- **Told** ok / issue / na: the other side sees it (news, e-mail in the Outbox, desk dashboard).
- Result pass / partial / fail / blocked, a note with **the exact words seen**, screenshots.
- **vsRun4**: better / same / worse for every step that has a run 4 id.

Wording rule to apply everywhere (CLAUDE.md, N12): headings and column titles are plain nouns; no questions or slogans as
titles; no sentence that narrates the screen or the intent behind it ("This page helps you…", "Here you can…", "What the
tool wrote…"); no sales or AI-sounding phrasing ("seamless", "at a glance", "effortless", "smart", "in one place",
"peace of mind", "no surprises", "simply", exclamation marks, em-dash asides); no greeting on a screen; dates dd.mm.yyyy
or "Fri 11 Dec", 24 h; no raw keys, ids or codes; one idea per sentence; say a thing once per screen.

Screens: desk 1440x900; employee phone 390x844 and desktop 1440x900. Shots in `docs/usability/run-5/shots/<step>_<n>_<slug>.png`.
Results in `docs/usability/run-5/results.json` (same shape as run 4 plus `vsRun4`), wording hits in
`docs/usability/run-5/words.json` (`{screen, role, lang, text, problem, suggestion}`), coverage of the 152 blind tasks in
`docs/usability/run-5/coverage.json` (same shape as run 4). Commit on branch `claude/usability-run-5`. Report as a page
with findings ranked by impact, a run 4 vs run 5 table, and the coverage totals.

Order: one state for parts E, K, D, C, H, F, R, A, N (N-13 to N-16 last, they move the clock); reset (`POST /api/demo/reset`) before Part O; Part O runs on a second
stack (API :8790, desk :5187, app :5188, as in setup test 1); reset again before Parts W and Z.

---

## Part E · Employees (phone first; desktop for E-01, E-05, E-16, E-20)

### Ines Bovet (E-0001) · permit, bad PT
- **E-03** (run 4 partial) Release Wednesday 16 afternoon only. Expect the half day drawn as a half on the calendar, the
  month counter counting it as a half (or as "1 afternoon"), CHF 2 credit only for that day. `[PRT-06]`
- **E-06** (run 4 partial) Change the car plate. Expect the date the gate list uses ("from Thu 10 Dec") in the saved
  message, seats kept, no "one plate" sentence that contradicts car + motorbike. `[DRV-06]`
- **T-03** (run 4 not) Partner's car this week: add a temporary car with From/Until (B3). Expect max 3, the dates on the
  vehicle list, reception finds the temporary plate on those days only. `[DRV-07]`
- **E-07** (run 4 partial) Visitor space Friday with an arrival time. Expect "Booked" (not "asked") when granted at once,
  arrival time on the card, a second visitor bookable the same week, who pays said once and plainly. `[REC-03]`
- **T-05** (run 4 not) Meeting at Renens tomorrow (B3 pair): ask for a day at Renens. Expect the sentence that her own
  Lausanne space is released that day with the usual credit, and taken back if Renens refuses; after the 15:00 round (or
  desk decision) both sides consistent on Today, Payments and the desk occupancy. `[DRV-12]`
- **T-06** (run 4 partial) Electric car: book a day with the charger wish (B3 QW11). Expect a charging space first, else a
  normal space and a sentence that says so. `[DRV-13]`
- **T-02** (run 4 partial) "Someone is in my space": report a problem (B5 incidents). Expect where to park now (free space
  taken, no charge), the desk and reception see the incident. `[DRV-05 RMB-02]`
- **T-07** (run 4 out of scope) Barrier does not open: the site help line (B5 QW6) visible where she would look at 07:30. `[DRV-16]`
- **T-04** (run 4 partial) 2027 request: Today and Requests show the round dates and results date (B1). `[DRV-08]`

### Léa Favre (E-0002) · switch to PT subsidy
- **E-10b** (run 4 gap) Switch to the PT subsidy from 1 Feb. Expect the January gap warning (B6), the subsidy per month
  and its first payslip on the grant, the yearly amount prorated. `[PT-01 PT-03]`
- **T-09** Payments after the switch: the subsidy line per month. `[PT-03]`

### Marco Bianchi (E-0003) and Nina Keller (E-0007)
- **E-12** (run 4 partial) Accessible space at Renens next Tuesday: day ask at the other site with the accessible need.
  Expect a way, or a plain "ask the desk" with the thread. `[RMB-04]`
- **X-NINA** (run 4 issue) Nina's Ask for: the yearly Renens permit's eligibility sentence (B7 words). Expect a readable
  "not eligible because …" with no "yes" for unmet conditions. `[—]`
- **E-15** Nina's bike subsidy: the amount asked and to be paid shown. `[BIK-02]`
- **E-16** (run 4 fail) Nina, broken wrist, six weeks: Temporary parking (medical) with From/Until and a certificate (B6).
  Expect max 90 days said, price, the end reminder told; then ask to extend by two weeks. `[DRV-14 BIK-03]`

### Motorbike rider Maxime Rochat (E-0513)
- **E-17** (run 4 fail) Book a motorbike day for Wed 16 Dec and then three more days. Expect the form stays usable while
  days are held (B3), no quota, CHF 2. Ines (no motorbike) does not see it as eligible or sees why. `[MOT-01 MOT-02]`

### Joiner, leaver, part-timer (pick at run time from the staff list)
- **T-21** (run 4 partial) A joiner starting Monday: Today on day one says where to park (B1 firstDays). `[NEW-01]`
- **T-14** (run 4 partial) A leaver with a PT subsidy: the last month prorated, refund or owed amount shown (B6). `[LVR-02]`
- **T-18** Part-timer at 60 %: what the round does with the percentage, said to the employee. `[PRT-04 PRT-01]`

### Address corrections (new, PR 141 + B8 stories)
- **E-20** Valérie Girard (E-0408), wrong Payerne pin: find "Fix my address on record" from Commute, see the pending
  correction AC-B8-PIN, its state and what it changes. Phone: the Town field must not overflow at 390 px (known bug). `[DRV-15]`
- **E-21** Anna Meier (E-0059): the desk asked her to confirm her address (AA-B8-POSTBOX). Expect a Today card, confirm
  or correct in one step, the desk's ask closed. `[—]`
- **E-22** Ines: report a typo in her street (correction, not a move). Expect it applies at once when nothing changes,
  says so, no desk wait; compare with E-05's move flow (both findable, clearly different). `[DRV-15]`

## Part K · Carpool

- **K-01** (run 4 partial) Sofia invites from the match list. Expect only people who can be invited; others hidden or
  marked with the reason before the click; no "detour 0 min" for most. `[CPD-01 CPD-06]`
- **K-04** (run 4 fail) Léa asks a driver to ride (B4 pending crew). Expect the ask reaches a driver without a crew, the
  driver accepts with one tap (carpool permit asked), both told; Léa can withdraw her ask. `[CPP-01]`
- **K-03** (run 4 partial) Passenger books a day when the driver is away (QW7 daysOff). Expect first in line said, the
  ride-home question answered or plainly absent. `[CPP-02 CPP-03]`
- **K-06** (run 4 partial) A passenger leaves the crew. Expect a date choice, the page afterwards correct (no "You have the
  carpool permit"), the old 2026 invitation card gone. `[CPP-04 LVR-05]`
- **K-02b** News sender: "From the mobility desk" only when a desk user acted; otherwise from Pendular (B4). `[—]`

## Part D · Mobility manager (desk-mobility)

- **D-01** (run 4 pass, retest words and menu) Dashboard and menu: groups open as left (Y11), appeal rows carry the
  year, "Day asks waiting" row (B8), incidents (B5), address checks. `[MOB-01]`
- **D-06** Daily round: counts that add up with "day asks waiting" and released-before-15:00. `[MOB-02]`
- **D-07b** Yearly round 2027 after reset: round dates card (B1) shows the offer dates; change the results date; employee
  Requests follow. Pre-publish check lists doubtful homes (address gap). `[MOB-06 MOB-07]`
- **D-08** (run 4 partial) Occupancy next week: halves drawn as halves, Thu occasional shows asks waiting, released counted. `[MOB-02 MOB-11]`
- **D-10** (run 4 issue) Raise the yearly price with empty date fields: expect a plain message, not silence; holders count
  shown before saving. `[MOB-16]`
- **D-11** (run 4 partial) Company configuration: no raw field names (maxWalkMin), months and shift names in the desk
  language, no false "no travel policy" line. `[MOB-06]`
- **D-12** (run 4 partial) Suspend Marco over New Year into his 2027 grant (B5 carry). Expect one suspension shown on both
  grants and the fee per month. `[HR-04]`
- **D-16** Medical: grant Nina's E-16 ask, certificate covers 5 of 6 weeks. Expect the stay check warning, the end date,
  then the extension request decided on the same grant. `[MOB-05 DRV-14]`
- **D-17** Fleet: book a pool car for a Lausanne person when only Renens has one (B7). Expect the other-site warning before
  booking; Licences tab shows expiry; a person with an ended licence is refused in words. `[FLT-08 TRV-01]`
- **D-18** Insights: Bad PT, could switch, carpool north (smoke, insight fixes). `[MOB-12]`

## Part C · Address corrections on the desk (new)

- **C-01** Dashboard → addresses to check: open Valérie's pin correction. Expect old and new pin on a map, what changes
  (tier, exclusion zone, rank), approve; she is told; the 2027 draft round uses the new home. `[MOB-21]`
- **C-02** Ask a person to confirm their address (single and bulk of 5). Expect Waiting on employee, one reminder rule. `[—]`
- **C-03** HR corrects an address that changes a result: expect it waits for the mobility manager (HR cannot approve its
  own). `[HR-03]`
- **C-04** Export address corrections (XLSX). Expect a reason asked (audit), a readable file. `[—]`
- **C-05** Re-upload the staff list with one spelling change and one real move: expect "kept" for the spelling, a move with
  origin upload for the other. `[HR-08]`

## Part H · HR (desk-hr)

- **H-03** (run 4 partial) HR sets Hugo Rey's last working day itself (B5). Expect the grant that ends named, Sunday refused
  or flagged, the subsidy prorated (B6), the employee told. `[HR-02 LVR-01]`
- **H-04** (run 4 partial) HR uploads a joiner and asks on his behalf. Expect HR can, the upload warnings (B2) readable. `[HR-01 HR-08]`
- **H-06** HR changes a contract from 100 % to 60 % from 1 April. Expect a way, or the gap named (HR-05 still open). `[HR-05 PRT-05]`
- **H-07** HR's banner and buttons: no "read only" banner where HR can act; no End early / Edit terms buttons that 403. `[—]`
- **H-02** (smoke) Close December; a late release becomes a January correction; employee Payments show the correction. `[FIN-03 FIN-04]`

## Part F · Finance and fleet

- **F-02** (run 4 partial) What if: price +10 → affected staff count is the holders, not 0. `[FIN-08]`
- **F-03** (run 4 partial) Fleet manager books for someone: person picker shows a list (B7 PersonPick), other-site warning. `[FLT-01]`
- **F-07** Fleet manager reaches the fleet report from the menu; no costs shown to that role. `[FLT-05]`
- **T-46** Who drove car X on 3 Nov at 14:20. `[FLT-06]`

## Part R · Reception (desk-reception)

- **R-01** (run 4 partial) Plate VD 482 117 (Ines, released today). Expect "released today", the let-in action (B5);
  **known bug**: the list below says "Nobody on today's list matches" after the plate hit. `[MOB-18 REC-04]`
- **R-05** Name search "Bovet": max 8 results, no ids. `[REC-04]`
- **R-06** Let Ines in on her released day: not rebooked → release undone and credit taken back, she is told; rebooked →
  occasional space or plain refusal. `[—]`
- **R-03** (run 4 partial) Visitors list with arrival times and plates, real names (B8). `[REC-01]`
- **R-07** Temporary plate (Ines T-03) found on its days only. `[DRV-07]`

## Part A · Audit log and auditor (new, desk-audit Sabine Mettler)

- **A-01** Auditor lands where? Menu limited to audit and read-only screens. Expect no write button anywhere.
- **A-02** "Who approved Léa's claim BT-01053 and when?" Find it in the audit log by person and subject. `[FIN-09]`
- **A-03** "Who looked at Marco's disability card?" Person → Audit tab, reads of the proof file. `[HR-06 HR-09]`
- **A-04** Alerts card: two off-hours exports from the demo history; close one with a note. `[—]`
- **A-05** Export the log for November: a reason asked, the file readable (columns, dates, no raw JSON in cells). `[—]`
- **A-06** Verify the chain: status in words. `[—]`
- **A-07** Erase a leaver in the audit log: confirm "cannot be undone", reason, lines shown redacted afterwards. `[—]`
- **A-08** As mobility manager after A-03: open their app as Marco (read-only view), then check the audit log names the desk
  user, not Marco. `[—]`
- **A-09** Settings lock: as mobility manager edit an offer while frozen → reason asked; open settings with a reason; freeze.
  Expect each step plain and logged. `[—]`
- **A-10** Request and grant pages: the audit trail card reads like a history a person understands (who, what, when). `[—]`

## Part N · Never tested thoroughly (Cyprien, 11 Dec 01:01)

Features that no run so far walked end to end. Same scoring. Steps N-01 to N-12 on the shared state after Part A;
N-13 to N-16 move the demo clock, so run them last, then reset before Part W.

- **N-01** Desk Requests list (`#requests`) and Grants list (`#grants`): filter by offer, state, site and year; open one;
  bulk tick and act. Expect counts that match the dashboard and rounds, filters kept on back.
- **N-02** Round overrides and grant outside the round: give one person a space by hand in the 2027 draft, re-simulate,
  check the override is kept and logged; then grant a late request outside the round with a reason. `[MOB-08]`
- **N-03** Tie-break lottery: simulate twice, same seed, same order; the person page says "tie at the cut-off, lottery". 
- **N-04** Desk thread "offer a space" (T18): offer Camille an alternative space with dates; she accepts in the app;
  then a second offer she declines. Expect the grant, the payroll line, both sides told; waiting-on-employee badge.
- **N-05** Mobility budget and bike subsidy rules: who is offered the budget, its exclusivity with permit and PT subsidy;
  a second bike subsidy inside the 3-year period is refused in words. `[BIK-02]`
- **N-06** Employee work trips not yet walked: own-car km claim, damage report with photo on a pool car, key box code the
  day before, cancel a pool booking. Desk/fleet side of each. `[TRV-03 FLT-02 TRV-08]`
- **N-07** Fleet calendar drag a booking to another vehicle; the person told; fleet report counts follow. `[FLT-01]`
- **N-08** Travel policy: change the pool-car threshold, read the preview, save; a new trip search follows it, an old
  planned trip does not. `[TRV-06]`
- **N-09** Modules: switch off fleet, then travel expenses, in Company configuration. Expect menus, employee tabs and
  reports to drop them cleanly (no dead links, no empty tiles); switch back on.
- **N-10** Employee settings: e-mail each / digest / off, language change; the next desk decision arrives in the chosen
  language and mode (Outbox). Carpool opt-out removes her from every list at once.
- **N-11** Survey desk side: where the desk sees answers, response rate, reminders to non-answerers; mandatory survey
  for an offer if set. `[MOB-14 DRV-17]`
- **N-12** Ctrl K search for screens and people; browser back and reload on 5 deep desk links and 5 employee screens;
  two desk users (mobility + HR) open the same person and act one after the other: the second sees the change.
- **N-13** Clock to 15:01 today: the daily round publishes; employees with asks see granted or waitlisted on Today; the
  occupancy and dashboard counts move; released-but-not-rebooked spaces credit as decided (credit never depends on a
  rebooking, Cyprien 9 Dec).
- **N-14** Clock to Fri 18 Dec 17:00 (payroll cut-off) and Mon 21 Dec: reminders that were due go out once (Outbox),
  carpool grace and medical end reminders fire, campaign reminder dates fire, nothing fires twice after a reload.
- **N-15** Clock to Fri 1 Jan 2027 then Mon 4 Jan: 2027 grants become current on Today, 2026 ones show as ended, Payments
  start January, the first daily round of the year runs, a leaver's grants are gone, carpool grace expired drivers pay the
  standard price.
- **N-16** Mock mode parity on the steps above that passed (`?mock=1`): same words and numbers as the API on 8 screens;
  list differences.
- **N-17** If time allows: restart the API on Postgres (`PARKING_DATABASE_URL`), redo E-02, D-04, H-02 and the audit
  chain verify; everything survives the restart.

## Part O · From-scratch setup, short (second stack, after reset)

Re-run setup test 1 (`docs/usability/setup-1/test1-notes.md` on `claude/usability-run-4`, staff file `test1-staff.csv`):
50 staff, one site, one car park of 10 spaces, set up on 9 Dec.

- **O-01** Create company, site, car park, offers (yearly, occasional, PT subsidy). Expect offer defaults per kind (B2),
  checklist warnings that are right, no raw field names. Time it.
- **O-02** Upload staff with 2 duplicate e-mails and 1 odd plate. Expect upload warnings in words (B2).
- **O-03** Employees ask yearly, occasional and subsidy. Expect the yearly round covers 1 Jan (B1), day bookings decided
  (first-come at once or the daily round runs), subsidy granted.
- **O-04** Publish the first yearly round; employees see the result. Verdict on ease (setup minutes, wrong turns).

## Part W · Words (after reset; FR and EN fully, DE and IT spot check)

Record each hit in `words.json`. Quote exactly. One line per hit, with a plain replacement.

- **W-01** Employee app, every tab and Me page, phone and desktop, EN then FR: titles, sub-titles, empty states, help
  lines, confirmations, errors (force two: a full day, a missing file).
- **W-02** Desk, every menu screen per role (mobility, HR, finance, fleet, reception, viewer, auditor), EN then FR.
- **W-03** News items: open 10 different employee news (grant, refusal, waitlist, appeal answer, carpool invite, price
  change, closure, payroll correction, address answer, medical end reminder). Look for greetings on screen, "in Pendular"
  inside Pendular, sentences that explain the system instead of the fact.
- **W-04** E-mails: desk Outbox, open 8 e-mails of different kinds; subject lines, greeting, sign-off, the same fact said
  twice, missing year on dates.
- **W-05** PDFs and files: climate report PDF, finance "Parking and costs 2026" PDF, payroll XLSX, Scope 3 XLSX,
  address-corrections XLSX, audit export. Headings, footnotes, method notes, column titles.
- **W-06** Help and empty states: screens with no data (new company from Part O), tooltips, placeholders (placeholders
  must not be a real demo plate).

## Part Z · Smoke (run 4 passes touched by fixes: one look each, one line)

E-01, E-02, E-04, E-09, E-13, E-14, K-02, K-05, D-02, D-03, D-04, D-09, D-13, D-14, D-15, H-01, H-05, F-01, F-04, F-05,
F-06, R-02, R-04, V-01, V-02, Q-04 (privacy), Q-05 (mock mode: employee app shows the offline banner).

## Coverage of the 152 blind tasks

Redo `coverage.json` for all 152 tasks (testing/daily-tasks.md). Start from run 4's file; re-probe every task that was
P or N in run 4 (78 tasks), keep C/O unless a smoke step changed it. Report totals per verdict and the moves (P→C, N→P …).

## Report

Page with: headline counts vs run 4 (steps pass/partial/fail; tasks C/P/N/O); new findings ranked by impact; the known
bugs confirmed or gone; the wording hits grouped by screen with counts per role; persona verdicts (easy / some friction /
hard) with the three worst moments each. Link the page in the thread.
