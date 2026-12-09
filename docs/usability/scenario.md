# Pendular usability scenarios, run 2 (86 steps)

Basis: parking/main after PRs 16 to 26 (contract T0, data T5, rounds T2, carpool T3, employee app T4, desk tasks T1, refresh T9, desk polish T15, proof files T11, XLSX and PDF T10). Run 1 results: https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb

Checks on every step: D data shown, F findable, I intuitive, B button matches the step. Score ok/issue/na; step pass/partial/fail/blocked.
Screenshots in ~/pendular-usability/run-2/shots/: <step>_1_arrive.png, <step>_2_before.png (just before any send/save), <step>_3_after.png, extras <step>_4_slug.png. Desk 1440x900, employee 390x844, full page.
Order: S, then A in order; reset before B and before C. Times: stored UTC, shown Europe/Zurich (UTC+1).

## Setup, before every part
Pull only once PRs 22, 18, 21 and 26 are merged into parking/main (25 already is). Reset before parts A, B and C.

- **S-01** · Terminal on WSL, /home/cyprien/code/pendular-next
  - Do: Stop any running dev servers (run 1 lost time to stale Vite servers). git fetch && git checkout parking/main && git pull; pnpm install; then PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking with the PathWorks API running, so T9 can fetch live data. Do not run pnpm demo:synth.
  - Expect: API :8789, desk :5177, employee :5178. GET /api/health answers. Proof files are stored under apps/parking-api/.files/ (PARKING_FILES_DIR).
  - Check: Note the parking/main commit and whether the live API is on (T9 steps depend on it).
- **S-02** · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Reset demo. Read the clock and the inbox.
  - Expect: Clock Wed 9 Dec 2026 10:00. Inbox 9 items: Marco Bianchi (proof), Camille Rochat (appeal), Marta Pereira (address), Sofia Martins (partner), Nina Keller (proof), Anne Sauthier, Hugo Rey, Christophe Pittet (spot checks), Daniel Morel (quota, 11 and 14 Dec). Occupancy tile out of 360 spaces.
  - Check: D: chips include Spot checks and Partners; Request column says what was asked.
- **S-03** · Both apps
  - Do: Open the employee app as E-0001 via URL, switch persona; in the desk switch to desk-hr and desk-finance and back.
  - Expect: A read-only banner on every desk screen for HR and finance (T15).
- **S-04** · Both apps
  - Do: Time and labels check, keep in mind for every step.
  - Expect: Times local (UTC+1). Trips end at home and site names, never START or END. Car chip minutes equal the trip shown.
  - Check: Flag any time one hour off and any START/END label.

## Part A · each request type, end to end
The order changed from run 1 so each step meets the state it needs: the proof check (A2) comes before publishing the yearly round (A1-05), and releases (A6) before the 15:00 round (A4).

### A1 · Yearly permit: a late request


- **A1-01** · Mélanie Duc, http://localhost:5178/?as=E-0032#/offers/yearly-permit
  - Do: Read the yearly permit card.
  - Expect: "Closed on 31 Oct, the round ran 15 Nov, asking now puts you at the end of the waitlist"; one date format; "Allocation round" explained; price per car park.
  - Check: I: would she understand she is late and what that means?
- **A1-02** · Mélanie
  - Do: Fill the form: car park, plate VD 123456, 1 dependant, tick "I understand". Screenshot, Send.
  - Expect: Confirmation with her waitlist rank.
  - Check: B: is the tick present and does Send say what happens?
- **A1-03** · Mélanie, http://localhost:5178/?as=E-0032#/requests
  - Do: Read the card.
  - Expect: "End of the waitlist, you get a permit if one is given back"; no Appeal button (late request); Cancel present.
- **A1-04** · Desk, http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq
  - Do: Simulate; find Mélanie.
  - Expect: She is in a "Late requests" list under the waitlist, never ranked among on-time requests. Request counts agree between list and page (371).
  - Check: D: is the late list easy to find?

### A2 · Reduced mobility proof, before publishing (Marco)


- **A2-01** · Marco Bianchi, http://localhost:5178/?as=E-0003#/requests
  - Do: Read the 2027 permit card.
  - Expect: The disability card is listed as "received, being checked".
- **A2-02** · Desk, inbox, Marco, open
  - Do: Read the task card; open the card in the proof viewer (Open and Download too).
  - Expect: Task card: what was asked, why it is here, what to check. Actions: "Proof valid (stays in the round)", "Proof not valid", "Ask again"; other decisions behind "Other decision". The sample PDF opens ("DEMO SAMPLE").
  - Check: D: is the proof viewer inside or next to the task card?
  - Check: B: does each action say what it does here?
- **A2-03** · Desk
  - Do: Press "Proof valid". Then Simulate the 2027 round and find Marco.
  - Expect: "Saved" with a link to the next item; Marco leaves the inbox; in the simulation he is in tier 1 (reduced mobility).
  - Check: D: his card now says "checked".

### A1 (continued) · Publish and appeal


- **A1-05** · Desk, http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq
  - Do: Simulate. Press Publish…, read "Before you publish", screenshot it. Then tick and "Publish anyway".
  - Expect: The check lists Camille's open appeal (on the 2026 decision), Sofia's pending carpool and Mélanie's late request, each with a link; who is told; "cannot be undone". Publish applies the simulation on screen; Camille and Sofia are untouched; the round shows a read-only banner.
  - Check: F: do the links let you clear items and come back?
  - Check: Check after: Camille still in the inbox, Sofia's carpool still waiting.
- **A1-06** · Léa Favre, http://localhost:5178/?as=E-0002#/requests
  - Do: Read the 2027 card.
  - Expect: Waitlisted with tier, rank and cut-off in one sentence; the old waiting text gone; other ways (PT subsidy) offered.
  - Check: I: does she understand why?
- **A1-07** · Léa
  - Do: Appeal with text "I now drop my child at the crèche in Morges at 07:30" and attach a small PDF or photo. Screenshot, Send.
  - Expect: "Appeal sent on 9 Dec, answer by …"; the file uploads with a sent state.
- **A1-08** · Desk, inbox, Appeals chip, Léa
  - Do: Read the task card; open her attachment.
  - Expect: Appeal first among the evidence; actions "Uphold (reserve space at Lausanne HQ garage, n free, or first on the waitlist)" and "Reject".
  - Check: D: capacity left shown?
  - Check: Pareto hours per year consistent with minutes (fixed in T15).
- **A1-09** · Desk
  - Do: Reject with reason "No change in tier: crèche drop-off is not a criterion this year". Screenshot, confirm.
  - Expect: "Saved"; next-item link; history names Claire Dubois. As Léa: "Appeal refused on 9 Dec" with the desk's reason; she keeps her waitlist place.

### A3 · Early shift appeal on last year's waitlist (Camille)


- **A3-01** · Desk, inbox, Camille Rochat
  - Do: Read the task card, her appeal and shift schedule (proof viewer), the evidence and the Paths card for 9 and 10 Dec.
  - Expect: She is number 4 on the published 2026 waitlist and appeals it; shift 06:00, first PT arrival 06:36; Paths card with "Saved … · Refresh" (T9).
  - Check: Time: 06:36 local.
  - Check: D: no ratio 9.99 shown as a number.
- **A3-02** · Desk
  - Do: Uphold with reason "No PT reaches the site before your 06:00 shift". Screenshot, confirm.
  - Expect: A reserve space at the LHQ garage if one is free, else first on the 2026 waitlist; the button said which before pressing.
- **A3-03** · Camille, http://localhost:5178/?as=E-0004#/requests
  - Do: Read the cards (2026 appeal and 2027 request).
  - Expect: One current sentence each: "Appeal accepted on 9 Dec" with the outcome; nothing stacked.

### A5 · Over the monthly quota (Daniel)


- **A5-01** · Daniel Morel, http://localhost:5178/?as=E-0019#/book
  - Do: He has used 7 of 8 days. Pick three more free days next week. Screenshot the warning, save.
  - Expect: Warning that it is more than the days left; the extra days go to the desk as Quota; the calendar shows them as asked.
- **A5-02** · Desk, inbox, Daniel
  - Do: Read the task card.
  - Expect: Days one by one with days used / limit and free spaces per day; allow or refuse each day.
  - Check: B: allow one day, refuse another with a reason.

### A6 · Release a day (before the 15:00 round)


- **A6-01** · Ines Bovet, http://localhost:5178/?as=E-0001#/home
  - Do: Tomorrow (Thu 10 Dec): release. Screenshot before.
  - Expect: "Take it back until 15:00 on Wed 9 Dec"; the release credit shown; Home stays on Tomorrow.
- **A6-02** · Ines, http://localhost:5178/?as=E-0001#/book/release
  - Do: Release three days next week, take one back, save.
  - Expect: Button says "Release 2 days"; a message says what happened.
  - Check: F: half-day release still missing (T6): note it.

### A4 · Occasional day and the 15:00 round


- **A4-01** · Sofia Martins, http://localhost:5178/?as=E-0005#/book
  - Do: Look at Thu 10 and Fri 11 Dec.
  - Expect: Spaces left, price per day and half day shown before picking, quota left.
- **A4-02** · Sofia
  - Do: Pick Thu 10 Dec, Morning. Screenshot, "Ask for this day".
  - Expect: Message: decided at 15:00 today; the day shows dashed "asked", never "booked".
  - Check: F: no Shift option yet (T6).
- **A4-03** · Sofia, http://localhost:5178/?as=E-0005#/home
  - Do: Home, Tomorrow.
  - Expect: "Asked, decided at 15:00 on Wed 9 December"; trip labelled Public transport with real stop names.
- **A4-04** · Desk, inbox tile "Open daily round"
  - Do: Read the daily round; Simulate.
  - Expect: Day covered (Thu 10 Dec), "50 pool spaces + n released = …" (Ines's release counted), no Publish button, "the clock runs it at 15:00".
- **A4-05** · Desk footer
  - Do: Press the clock button that moves to 15:05.
  - Expect: The button names the time; "n round(s) ran".
- **A4-06** · Sofia, Requests and Home
  - Do: Read the 10 Dec result.
  - Expect: Granted (morning) or waitlisted with the same sentence as on the round page (hover); no Appeal on a day request.
- **A4-08** · Sofia, Book
  - Do: Cancel the 10 Dec booking if granted. Screenshot the confirmation.
  - Expect: "Cancel this booking" with a confirm; message after; the space goes to the next waiting person.

### A6 (continued) · After the round


- **A6-04** · Ines, Home
  - Do: Read 10 Dec.
  - Expect: "Offered to colleagues"; no take-back once rebooked; no colleague named.
- **A6-05** · Desk, http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Read 10 Dec, full day and half days.
  - Expect: Grid shows numbers (full day = busier half); released and rebooked counts.

### A7 · Carpool (T3 rules; a redesign K0 to K5 will change pricing)


- **A7-01** · Sofia, http://localhost:5178/?as=E-0005#/requests
  - Do: Read the carpool request; press Remind.
  - Expect: "Waiting for your partners"; Léo not answered; Remind works once per 24 h ("tooSoon" after).
- **A7-02** · Léo Barbey, http://localhost:5178/?as=E-0006#/home
  - Do: Home and Requests: find the invitation.
  - Expect: Invitation card with Sofia's name, car park, period, his share, what he gives up and when; Confirm / Decline.
  - Check: I: is it clear what confirming changes for him?
- **A7-03** · Léo
  - Do: Confirm. Screenshot before.
  - Expect: One carpool permit for the crew, price split; each own permit or subsidy ends the day before. Sofia sees "Léo confirmed" and the grant.
  - Check: Note: Cyprien's redesign drops the split (driver pays). Record what you see.
- **A7-04** · Luc Favre, http://localhost:5178/?as=E-0008#/offers/carpool
  - Do: Ask with one partner (any colleague), plate, tick. Then as that partner, Decline.
  - Expect: The offer is open to everyone; after the decline Luc's request is refused "a partner declined… ask again with someone else".
  - Check: Privacy: the partner sees only name, car park and period.
- **A7-05** · Desk, a Partner item (make a new one as in A7-04 without answering)
  - Do: Read the task card.
  - Expect: "Remind the partners" only; Grant behind Other decision is refused while a partner has not answered.

### A8 · Switch to the PT subsidy; PT spot checks


- **A8-01** · Léa, http://localhost:5178/?as=E-0002#/commute
  - Do: My commute: read the PT subsidy line and the data age line.
  - Expect: "Saved … · Refresh" header (T9); the subsidy effect in CHF.
- **A8-02** · Léa, http://localhost:5178/?as=E-0002#/offers/pt-subsidy
  - Do: Pick "Start on" Mon 14 Dec, add a receipt file, tick. Screenshot, Send.
  - Expect: "Your Yearly parking permit ends on Sun 13 December" on the form and the tick; offer names, no ids.
- **A8-03** · Léa, Home, Book, Requests
  - Do: Check 11 Dec (still her space) and 14 Dec (PT pass).
  - Expect: Permit card with its new end date; 2027 round request cancelled "you took the PT subsidy instead".
- **A8-04** · Desk, inbox, Spot checks chip, Anne Sauthier
  - Do: Open the receipt; type amount, date, PT pass, period; read "To pay".
  - Expect: Actions "Receipt OK" / "Withdraw the subsidy"; to pay = 50 % capped at 600.
- **A8-05** · Desk, inbox
  - Do: Pick Hugo and Christophe, bulk. Screenshot the confirmation.
  - Expect: Only shared actions (Receipt OK, Withdraw); confirmation lists the names; both leave the inbox.

### A9 · Bike subsidy (Nina)


- **A9-01** · Nina Keller, http://localhost:5178/?as=E-0007#/requests
  - Do: Read the card.
  - Expect: First e-bike subsidy; invoice "received, being checked".
- **A9-02** · An employee whose Offers shows Bike subsidy as Eligible (e-bike under 45 min)
  - Do: Ask with a real invoice file (any small PDF or JPG).
  - Expect: Upload shows sending then sent; the request goes to the desk.
- **A9-03** · Desk, inbox, Nina
  - Do: Open the invoice; type amount 2400, date, item e-bike.
  - Expect: To pay CHF 600 (cap); actions Proof valid (grants the subsidy) / not valid / ask again; proof first among the evidence.
- **A9-04** · Desk, the request from A9-02
  - Do: "Proof not valid" without and with a reason.
  - Expect: A reason is required; the employee sees it.

### A10 · Visitor


- **A10-01** · Ines, http://localhost:5178/?as=E-0001#/offers/visitor
  - Do: Book for "M. Dupont" on Fri 11 Dec; then find it in Requests and cancel it (confirm).
  - Expect: Listed with a formatted date and "Cancel the booking".
  - Check: D: plate and arrival time still not asked (known).
- **A10-02** · Desk, http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Book it again, then gate list 11 Dec; download the access list XLSX.
  - Expect: "M. Dupont · Visitor of Ines Bovet"; XLSX sheet per car park with expected arrival and departure, no duplicate rows.

### A11 · Budget, monthly permit, cancel, survey


- **A11-01** · Any non-holder, Offers, Mobility budget
  - Do: Ask.
  - Expect: Granted at once; one money format (CHF 1’000).
- **A11-02** · Any employee, Offers, Monthly permit
  - Do: Read.
  - Expect: "Requests for January open on 15 Dec"; Ask disabled.
- **A11-03** · Mélanie, Requests
  - Do: Cancel her late request.
  - Expect: Confirm first; card says "Cancelled by you".
- **A11-04** · Ines, Home, survey tile
  - Do: Answer and send.
  - Expect: Thanks page; desk Modal split coverage +1.
  - Check: Shift questions still shown to non-shift workers? (T12)

## Part B · every desk action
Reset first. Claire Dubois (desk-mobility) unless stated.

### B1 · Inbox


- **B1-01** · http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Read tiles and table; every chip; switch to FR.
  - Expect: Occupancy out of 360; chips with Spot checks and Partners; Request column says what was asked; Why and Standing translated; due within 2 days highlighted.
- **B1-02** · http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Pick Marco and Marta, then Anne and Hugo; open the bulk bar each time; cancel.
  - Expect: Mixed reasons offer only shared actions (maybe none); a refusal asks a reason; every bulk asks to confirm with names.

### B2 · Task card per reason
Open each, screenshot the full page, do not decide unless stated.

- **B2-01** · Proof: Marco
  - Do: Read.
  - Expect: Proof valid (stays in the round) / not valid / ask again; viewer opens the card.
- **B2-02** · Appeal: Camille
  - Do: Read.
  - Expect: Uphold says reserve space or first on the waitlist, with n free.
- **B2-03** · Address: Marta Pereira (E-0020)
  - Do: Fix the address inside the request (search, pin), save.
  - Expect: The request goes on; she leaves the inbox; her commute and Pareto refresh (T9).
- **B2-04** · Partner: Sofia
  - Do: Read; press Remind.
  - Expect: Remind only; no confirm on the partner's behalf.
- **B2-05** · Quota: Daniel
  - Do: Read.
  - Expect: Per-day used/limit and free spaces.
- **B2-06** · Spot check: Anne
  - Do: Read.
  - Expect: Receipt OK / Withdraw; receipt opens.
- **B2-07** · Any
  - Do: Other requests and History.
  - Expect: Dates asked and outcome sentence; desk users by name.
- **B2-08** · Same page as desk-hr and desk-finance
  - Do: Switch user.
  - Expect: Banner; actions off with a reason; proof values without inputs.

### B3 · Rounds


- **B3-01** · http://localhost:5177/?as=desk-mobility#/rounds
  - Do: Round list.
  - Expect: Counts agree with each round page.
- **B3-02** · http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq
  - Do: 20% fewer, Simulate, Compare.
  - Expect: Compare works after the first simulation (against the stored run).
- **B3-03** · Same
  - Do: Each tier; click a score.
  - Expect: Names for everyone; score parts on click; no "move to" own car park.
- **B3-04** · Same
  - Do: Edit tiers: Add tier (empty), who = shift work, rank by home km, cap 5; add a saved rule from Insights; Simulate with these tiers; Save.
  - Expect: Live "n of N meet the rule"; a tier that places nobody says why.
- **B3-05** · Same
  - Do: Override a row twice.
  - Expect: Second override warns what it replaces ("Replace override").
- **B3-06** · Same
  - Do: Publish… and cancel at the check; then publish.
  - Expect: Pre-publish check; then read-only banner.
- **B3-07** · Daily round
  - Do: Read.
  - Expect: No Publish; spaces explained.

### B4 to B6 · Setup, offers, employees


- **B4-02** · http://localhost:5177/?as=desk-mobility#/setup
  - Do: Edit LHQ garage pools: put 10 too many, save; then a valid change.
  - Expect: Pool names next to fields; a check in words; "Saved: Lausanne HQ garage".
- **B4-03** · http://localhost:5177/?as=desk-mobility#/setup
  - Do: Add a car park (Renens, rented, 20 spaces, one yearly pool).
  - Expect: Saved; error texts in words.
- **B5-01** · http://localhost:5177/?as=desk-mobility#/offers/yearly-permit
  - Do: Read; follow "Edit the tiers on the round".
  - Expect: Link opens the round; saved rules listed with Add.
- **B5-02** · http://localhost:5177/?as=desk-mobility#/offers/occasional
  - Do: Change the day price to 9, save; check Sofia's Book.
  - Expect: Applies at once (offer versions are T7, not built): note the risk.
- **B6-01** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Search, filters, open an employee; press Refresh for the page.
  - Expect: Formatted dates, requests with outcomes; segment labels with the data rule; refresh result per person (T9).
- **B6-02** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Paste the CSV below; Check only; then Upload.
  - Expect: "Nothing was saved" with a result per line; then "3 rows · 3 added"; E-9003 in Addresses to fix.
  - CSV:
```
id;first_name;last_name;site;department;address;postcode;town;contract_pct
E-9001;Paul;Test;lausanne-hq;R&D;Avenue de la Gare 10;1003;Lausanne;100
E-9002;Rita;Test;renens;Sales;Rue du Simplon 5;1020;Renens;80
E-9003;Hugo;Test;lausanne-hq;IT;Chemin inconnu 99;1099;Nulle-Part;100
```
- **B6-03** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Fix E-9003 on the map.
  - Expect: Leaves the list; commute computed; saved trips and Pareto forgotten and fetched again.

### B7 to B11 · Reports and exports


- **B7-01** · http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Grid by full and half day, next week, gate list, plate search; access list XLSX and the CSV link.
  - Expect: Numbers in every cell; XLSX with arrival and departure, one sheet per car park.
- **B8-01** · http://localhost:5177/?as=desk-mobility#/finance
  - Do: What if: −20 spaces, permit +10, PT subsidy 60 %; payroll XLSX for December.
  - Expect: Signed results (fees in, subsidies out, net), CO2, who is affected; "301 permits (LHQ 241, Renens 40, P+Rail 20)".
- **B9-01** · http://localhost:5177/?as=desk-mobility#/insights
  - Do: Finders; carpool corridors; Save a finder as a rule.
  - Expect: Corridors named by direction and main places; "saved, see Offers" with a link.
- **B10-01** · http://localhost:5177/?as=desk-mobility#/modal-split
  - Do: Download Scope 3 XLSX and the PDF report.
  - Expect: XLSX with life-cycle and direct sheets, factors, notes; PDF of 13 pages, 12 sections, headline 872.7 t life cycle and 499.0 t direct on the demo data.
  - Check: I: read the PDF as a sustainability manager: what is missing?
- **B11-01** · All XLSX files
  - Do: Open in a spreadsheet.
  - Expect: Typed dates and CHF, frozen header with filter, a Notes sheet, no formulas, no duplicates.

## Part C · across both apps


- **C-01** · Every employee screen
  - Do: List every place another employee is named.
  - Expect: Only carpool partners and the invitation sender.
- **C-02** · Both apps
  - Do: FR, DE, IT on Home, Offers, Requests, Inbox, A2, Rounds, the pre-publish check.
  - Expect: No raw keys, no English API texts.
- **C-03** · Employee 390 px, desk 1280 and 1024
  - Do: Home, Book, Inbox, A2 with the proof viewer.
  - Expect: Nothing cut.
- **C-04** · Both apps with ?mock=1
  - Do: Inbox, A2, Home, Occupancy exports.
  - Expect: Same rules as the API; PDF report disabled in mock mode; XLSX works.
- **C-05** · Run 1 report
  - Do: For each step id that exists in both runs, write improved, same or worse.
  - Expect: A "vsRun1" value per step in results.json.

## Still open after these PRs

- **Slots (shift, half day) per car park**: Book has no shift slot and releases are full days only. (T6, not built)
- **Offer edits apply at once**: Changing a live offer changes it for everyone; versions are planned. (T7, not built)
- **Employee address change**: Only the desk moves a pin; the employee cannot ask. (T8, not built)
- **Survey requirement and targeting**: No mandatory option; shift questions shown to everyone. (T12, not built)
- **Leavers and joiners**: No seeded cases yet. (T13, not built)
- **Messages on a request**: Desk and employee cannot write to each other. (T18, not built)
- **Carpool pricing**: T3 splits the price; the redesign (K0 to K5) has the driver pay the discounted rate with a 30-day grace. (Redesign, pending)
- **Visitor details**: No plate or arrival time asked for visitors. (not planned yet)
- **No-PT sentinel**: ptCarRatio 9.99 still numeric in the data; screens should hide it. (contract change left open by T5)
- **Report language**: PDF report in English with a glossary; FR and DE to follow. (T10 guess)
- **Bike caps per item**: CHF 300 bike, 600 e-bike taken from the offer text. (T11 guess)

## results.json

{ "run":"run-2","commit","dataSource","startedAt","steps":[{"id","result","D","F","I","B","note","shots":[],"vsRun1":"better|same|worse|new"}],"top5":[] }

Commit to docs/usability/run-2/{shots,results.json} on your own branch (e.g. claude/usability-run-2).