// Pendular usability scenario, run 2 (after the fix PRs 16-26): data for the page and the markdown copy.
// Step ids are the same as run 1 where the step is the same, so results can be compared; new steps have new ids.
const D = (h = 'inbox', as = 'desk-mobility') => `http://localhost:5177/?as=${as}#/${h}`;
const E = (id, h = 'home') => `http://localhost:5178/?as=${id}#/${h}`;

export const meta = {
  run: 'run-2',
  title: 'Pendular usability scenarios, run 2',
  basis: 'parking/main after PRs 16 to 26 (contract T0, data T5, rounds T2, carpool T3, employee app T4, desk tasks T1, refresh T9, desk polish T15, proof files T11, XLSX and PDF T10)',
  run1: 'https://claude.ai/artifact/KjTYUCF6Dz6odNTjefsQhb',
};

export const parts = [
  {
    id: 'S', title: 'Setup, before every part',
    intro: 'Pull only once PRs 22, 18, 21 and 26 are merged into parking/main (25 already is). Reset before parts A, B and C.',
    steps: [
      { id: 'S-01', who: 'Terminal on WSL, /home/cyprien/code/pendular-next', act: 'Stop any running dev servers (run 1 lost time to stale Vite servers). git fetch && git checkout parking/main && git pull; pnpm install; then PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking with the PathWorks API running, so T9 can fetch live data. Do not run pnpm demo:synth.', exp: 'API :8789, desk :5177, employee :5178. GET /api/health answers. Proof files are stored under apps/parking-api/.files/ (PARKING_FILES_DIR).', chk: ['Note the parking/main commit and whether the live API is on (T9 steps depend on it).'] },
      { id: 'S-02', who: `Desk, ${D()}`, act: 'Reset demo. Read the clock and the inbox.', exp: 'Clock Wed 9 Dec 2026 10:00. Inbox 9 items: Marco Bianchi (proof), Camille Rochat (appeal), Marta Pereira (address), Sofia Martins (partner), Nina Keller (proof), Anne Sauthier, Hugo Rey, Christophe Pittet (spot checks), Daniel Morel (quota, 11 and 14 Dec). Occupancy tile out of 360 spaces.', chk: ['D: chips include Spot checks and Partners; Request column says what was asked.'] },
      { id: 'S-03', who: 'Both apps', act: 'Open the employee app as E-0001 via URL, switch persona; in the desk switch to desk-hr and desk-finance and back.', exp: 'A read-only banner on every desk screen for HR and finance (T15).', chk: [] },
      { id: 'S-04', who: 'Both apps', act: 'Time and labels check, keep in mind for every step.', exp: 'Times local (UTC+1). Trips end at home and site names, never START or END. Car chip minutes equal the trip shown.', chk: ['Flag any time one hour off and any START/END label.'] },
    ],
  },
  {
    id: 'A', title: 'Part A · each request type, end to end',
    intro: 'The order changed from run 1 so each step meets the state it needs: the proof check (A2) comes before publishing the yearly round (A1-05), and releases (A6) before the 15:00 round (A4).',
    groups: [
      { title: 'A1 · Yearly permit: a late request', steps: [
        { id: 'A1-01', who: `Mélanie Duc, ${E('E-0032', 'offers/yearly-permit')}`, act: 'Read the yearly permit card.', exp: '"Closed on 31 Oct, the round ran 15 Nov, asking now puts you at the end of the waitlist"; one date format; "Allocation round" explained; price per car park.', chk: ['I: would she understand she is late and what that means?'] },
        { id: 'A1-02', who: 'Mélanie', act: 'Fill the form: car park, plate VD 123456, 1 dependant, tick "I understand". Screenshot, Send.', exp: 'Confirmation with her waitlist rank.', chk: ['B: is the tick present and does Send say what happens?'] },
        { id: 'A1-03', who: `Mélanie, ${E('E-0032', 'requests')}`, act: 'Read the card.', exp: '"End of the waitlist, you get a permit if one is given back"; no Appeal button (late request); Cancel present.', chk: [] },
        { id: 'A1-04', who: `Desk, ${D('rounds/round-yearly-2027-lhq')}`, act: 'Simulate; find Mélanie.', exp: 'She is in a "Late requests" list under the waitlist, never ranked among on-time requests. Request counts agree between list and page (371).', chk: ['D: is the late list easy to find?'] },
      ] },
      { title: 'A2 · Reduced mobility proof, before publishing (Marco)', steps: [
        { id: 'A2-01', who: `Marco Bianchi, ${E('E-0003', 'requests')}`, act: 'Read the 2027 permit card.', exp: 'The disability card is listed as "received, being checked".', chk: [] },
        { id: 'A2-02', who: 'Desk, inbox, Marco, open', act: 'Read the task card; open the card in the proof viewer (Open and Download too).', exp: 'Task card: what was asked, why it is here, what to check. Actions: "Proof valid (stays in the round)", "Proof not valid", "Ask again"; other decisions behind "Other decision". The sample PDF opens ("DEMO SAMPLE").', chk: ['D: is the proof viewer inside or next to the task card?', 'B: does each action say what it does here?'] },
        { id: 'A2-03', who: 'Desk', act: 'Press "Proof valid". Then Simulate the 2027 round and find Marco.', exp: '"Saved" with a link to the next item; Marco leaves the inbox; in the simulation he is in tier 1 (reduced mobility).', chk: ['D: his card now says "checked".'] },
      ] },
      { title: 'A1 (continued) · Publish and appeal', steps: [
        { id: 'A1-05', who: `Desk, ${D('rounds/round-yearly-2027-lhq')}`, act: 'Simulate. Press Publish…, read "Before you publish", screenshot it. Then tick and "Publish anyway".', exp: 'The check lists Camille\'s open appeal (on the 2026 decision), Sofia\'s pending carpool and Mélanie\'s late request, each with a link; who is told; "cannot be undone". Publish applies the simulation on screen; Camille and Sofia are untouched; the round shows a read-only banner.', chk: ['F: do the links let you clear items and come back?', 'Check after: Camille still in the inbox, Sofia\'s carpool still waiting.'] },
        { id: 'A1-06', who: `Léa Favre, ${E('E-0002', 'requests')}`, act: 'Read the 2027 card.', exp: 'Waitlisted with tier, rank and cut-off in one sentence; the old waiting text gone; other ways (PT subsidy) offered.', chk: ['I: does she understand why?'] },
        { id: 'A1-07', who: 'Léa', act: 'Appeal with text "I now drop my child at the crèche in Morges at 07:30" and attach a small PDF or photo. Screenshot, Send.', exp: '"Appeal sent on 9 Dec, answer by …"; the file uploads with a sent state.', chk: [] },
        { id: 'A1-08', who: 'Desk, inbox, Appeals chip, Léa', act: 'Read the task card; open her attachment.', exp: 'Appeal first among the evidence; actions "Uphold (reserve space at Lausanne HQ garage, n free, or first on the waitlist)" and "Reject".', chk: ['D: capacity left shown?', 'Pareto hours per year consistent with minutes (fixed in T15).'] },
        { id: 'A1-09', who: 'Desk', act: 'Reject with reason "No change in tier: crèche drop-off is not a criterion this year". Screenshot, confirm.', exp: '"Saved"; next-item link; history names Claire Dubois. As Léa: "Appeal refused on 9 Dec" with the desk\'s reason; she keeps her waitlist place.', chk: [] },
      ] },
      { title: 'A3 · Early shift appeal on last year\'s waitlist (Camille)', steps: [
        { id: 'A3-01', who: 'Desk, inbox, Camille Rochat', act: 'Read the task card, her appeal and shift schedule (proof viewer), the evidence and the Paths card for 9 and 10 Dec.', exp: 'She is number 4 on the published 2026 waitlist and appeals it; shift 06:00, first PT arrival 06:36; Paths card with "Saved … · Refresh" (T9).', chk: ['Time: 06:36 local.', 'D: no ratio 9.99 shown as a number.'] },
        { id: 'A3-02', who: 'Desk', act: 'Uphold with reason "No PT reaches the site before your 06:00 shift". Screenshot, confirm.', exp: 'A reserve space at the LHQ garage if one is free, else first on the 2026 waitlist; the button said which before pressing.', chk: [] },
        { id: 'A3-03', who: `Camille, ${E('E-0004', 'requests')}`, act: 'Read the cards (2026 appeal and 2027 request).', exp: 'One current sentence each: "Appeal accepted on 9 Dec" with the outcome; nothing stacked.', chk: [] },
      ] },
      { title: 'A5 · Over the monthly quota (Daniel)', steps: [
        { id: 'A5-01', who: `Daniel Morel, ${E('E-0019', 'book')}`, act: 'He has used 7 of 8 days. Pick three more free days next week. Screenshot the warning, save.', exp: 'Warning that it is more than the days left; the extra days go to the desk as Quota; the calendar shows them as asked.', chk: [] },
        { id: 'A5-02', who: 'Desk, inbox, Daniel', act: 'Read the task card.', exp: 'Days one by one with days used / limit and free spaces per day; allow or refuse each day.', chk: ['B: allow one day, refuse another with a reason.'] },
      ] },
      { title: 'A6 · Release a day (before the 15:00 round)', steps: [
        { id: 'A6-01', who: `Ines Bovet, ${E('E-0001')}`, act: 'Tomorrow (Thu 10 Dec): release. Screenshot before.', exp: '"Take it back until 15:00 on Wed 9 Dec"; the release credit shown; Home stays on Tomorrow.', chk: [] },
        { id: 'A6-02', who: `Ines, ${E('E-0001', 'book/release')}`, act: 'Release three days next week, take one back, save.', exp: 'Button says "Release 2 days"; a message says what happened.', chk: ['F: half-day release still missing (T6): note it.'] },
      ] },
      { title: 'A4 · Occasional day and the 15:00 round', steps: [
        { id: 'A4-01', who: `Sofia Martins, ${E('E-0005', 'book')}`, act: 'Look at Thu 10 and Fri 11 Dec.', exp: 'Spaces left, price per day and half day shown before picking, quota left.', chk: [] },
        { id: 'A4-02', who: 'Sofia', act: 'Pick Thu 10 Dec, Morning. Screenshot, "Ask for this day".', exp: 'Message: decided at 15:00 today; the day shows dashed "asked", never "booked".', chk: ['F: no Shift option yet (T6).'] },
        { id: 'A4-03', who: `Sofia, ${E('E-0005')}`, act: 'Home, Tomorrow.', exp: '"Asked, decided at 15:00 on Wed 9 December"; trip labelled Public transport with real stop names.', chk: [] },
        { id: 'A4-04', who: `Desk, inbox tile "Open daily round"`, act: 'Read the daily round; Simulate.', exp: 'Day covered (Thu 10 Dec), "50 pool spaces + n released = …" (Ines\'s release counted), no Publish button, "the clock runs it at 15:00".', chk: [] },
        { id: 'A4-05', who: 'Desk footer', act: 'Press the clock button that moves to 15:05.', exp: 'The button names the time; "n round(s) ran".', chk: [] },
        { id: 'A4-06', who: 'Sofia, Requests and Home', act: 'Read the 10 Dec result.', exp: 'Granted (morning) or waitlisted with the same sentence as on the round page (hover); no Appeal on a day request.', chk: [] },
        { id: 'A4-08', who: 'Sofia, Book', act: 'Cancel the 10 Dec booking if granted. Screenshot the confirmation.', exp: '"Cancel this booking" with a confirm; message after; the space goes to the next waiting person.', chk: [] },
      ] },
      { title: 'A6 (continued) · After the round', steps: [
        { id: 'A6-04', who: 'Ines, Home', act: 'Read 10 Dec.', exp: '"Offered to colleagues"; no take-back once rebooked; no colleague named.', chk: [] },
        { id: 'A6-05', who: `Desk, ${D('occupancy')}`, act: 'Read 10 Dec, full day and half days.', exp: 'Grid shows numbers (full day = busier half); released and rebooked counts.', chk: [] },
      ] },
      { title: 'A7 · Carpool (T3 rules; a redesign K0 to K5 will change pricing)', steps: [
        { id: 'A7-01', who: `Sofia, ${E('E-0005', 'requests')}`, act: 'Read the carpool request; press Remind.', exp: '"Waiting for your partners"; Léo not answered; Remind works once per 24 h ("tooSoon" after).', chk: [] },
        { id: 'A7-02', who: `Léo Barbey, ${E('E-0006')}`, act: 'Home and Requests: find the invitation.', exp: 'Invitation card with Sofia\'s name, car park, period, his share, what he gives up and when; Confirm / Decline.', chk: ['I: is it clear what confirming changes for him?'] },
        { id: 'A7-03', who: 'Léo', act: 'Confirm. Screenshot before.', exp: 'One carpool permit for the crew, price split; each own permit or subsidy ends the day before. Sofia sees "Léo confirmed" and the grant.', chk: ['Note: Cyprien\'s redesign drops the split (driver pays). Record what you see.'] },
        { id: 'A7-04', who: `Luc Favre, ${E('E-0008', 'offers/carpool')}`, act: 'Ask with one partner (any colleague), plate, tick. Then as that partner, Decline.', exp: 'The offer is open to everyone; after the decline Luc\'s request is refused "a partner declined… ask again with someone else".', chk: ['Privacy: the partner sees only name, car park and period.'] },
        { id: 'A7-05', who: 'Desk, a Partner item (make a new one as in A7-04 without answering)', act: 'Read the task card.', exp: '"Remind the partners" only; Grant behind Other decision is refused while a partner has not answered.', chk: [] },
      ] },
      { title: 'A8 · Switch to the PT subsidy; PT spot checks', steps: [
        { id: 'A8-01', who: `Léa, ${E('E-0002', 'commute')}`, act: 'My commute: read the PT subsidy line and the data age line.', exp: '"Saved … · Refresh" header (T9); the subsidy effect in CHF.', chk: [] },
        { id: 'A8-02', who: `Léa, ${E('E-0002', 'offers/pt-subsidy')}`, act: 'Pick "Start on" Mon 14 Dec, add a receipt file, tick. Screenshot, Send.', exp: '"Your Yearly parking permit ends on Sun 13 December" on the form and the tick; offer names, no ids.', chk: [] },
        { id: 'A8-03', who: 'Léa, Home, Book, Requests', act: 'Check 11 Dec (still her space) and 14 Dec (PT pass).', exp: 'Permit card with its new end date; 2027 round request cancelled "you took the PT subsidy instead".', chk: [] },
        { id: 'A8-04', who: 'Desk, inbox, Spot checks chip, Anne Sauthier', act: 'Open the receipt; type amount, date, PT pass, period; read "To pay".', exp: 'Actions "Receipt OK" / "Withdraw the subsidy"; to pay = 50 % capped at 600.', chk: [] },
        { id: 'A8-05', who: 'Desk, inbox', act: 'Pick Hugo and Christophe, bulk. Screenshot the confirmation.', exp: 'Only shared actions (Receipt OK, Withdraw); confirmation lists the names; both leave the inbox.', chk: [] },
      ] },
      { title: 'A9 · Bike subsidy (Nina)', steps: [
        { id: 'A9-01', who: `Nina Keller, ${E('E-0007', 'requests')}`, act: 'Read the card.', exp: 'First e-bike subsidy; invoice "received, being checked".', chk: [] },
        { id: 'A9-02', who: `An employee whose Offers shows Bike subsidy as Eligible (e-bike under 45 min)`, act: 'Ask with a real invoice file (any small PDF or JPG).', exp: 'Upload shows sending then sent; the request goes to the desk.', chk: [] },
        { id: 'A9-03', who: 'Desk, inbox, Nina', act: 'Open the invoice; type amount 2400, date, item e-bike.', exp: 'To pay CHF 600 (cap); actions Proof valid (grants the subsidy) / not valid / ask again; proof first among the evidence.', chk: [] },
        { id: 'A9-04', who: 'Desk, the request from A9-02', act: '"Proof not valid" without and with a reason.', exp: 'A reason is required; the employee sees it.', chk: [] },
      ] },
      { title: 'A10 · Visitor', steps: [
        { id: 'A10-01', who: `Ines, ${E('E-0001', 'offers/visitor')}`, act: 'Book for "M. Dupont" on Fri 11 Dec; then find it in Requests and cancel it (confirm).', exp: 'Listed with a formatted date and "Cancel the booking".', chk: ['D: plate and arrival time still not asked (known).'] },
        { id: 'A10-02', who: `Desk, ${D('occupancy')}`, act: 'Book it again, then gate list 11 Dec; download the access list XLSX.', exp: '"M. Dupont · Visitor of Ines Bovet"; XLSX sheet per car park with expected arrival and departure, no duplicate rows.', chk: [] },
      ] },
      { title: 'A11 · Budget, monthly permit, cancel, survey', steps: [
        { id: 'A11-01', who: 'Any non-holder, Offers, Mobility budget', act: 'Ask.', exp: 'Granted at once; one money format (CHF 1’000).', chk: [] },
        { id: 'A11-02', who: 'Any employee, Offers, Monthly permit', act: 'Read.', exp: '"Requests for January open on 15 Dec"; Ask disabled.', chk: [] },
        { id: 'A11-03', who: 'Mélanie, Requests', act: 'Cancel her late request.', exp: 'Confirm first; card says "Cancelled by you".', chk: [] },
        { id: 'A11-04', who: 'Ines, Home, survey tile', act: 'Answer and send.', exp: 'Thanks page; desk Modal split coverage +1.', chk: ['Shift questions still shown to non-shift workers? (T12)'] },
      ] },
    ],
  },
  {
    id: 'B', title: 'Part B · every desk action',
    intro: 'Reset first. Claire Dubois (desk-mobility) unless stated.',
    groups: [
      { title: 'B1 · Inbox', steps: [
        { id: 'B1-01', who: D(), act: 'Read tiles and table; every chip; switch to FR.', exp: 'Occupancy out of 360; chips with Spot checks and Partners; Request column says what was asked; Why and Standing translated; due within 2 days highlighted.', chk: [] },
        { id: 'B1-02', who: D(), act: 'Pick Marco and Marta, then Anne and Hugo; open the bulk bar each time; cancel.', exp: 'Mixed reasons offer only shared actions (maybe none); a refusal asks a reason; every bulk asks to confirm with names.', chk: [] },
      ] },
      { title: 'B2 · Task card per reason', intro: 'Open each, screenshot the full page, do not decide unless stated.', steps: [
        { id: 'B2-01', who: 'Proof: Marco', act: 'Read.', exp: 'Proof valid (stays in the round) / not valid / ask again; viewer opens the card.', chk: [] },
        { id: 'B2-02', who: 'Appeal: Camille', act: 'Read.', exp: 'Uphold says reserve space or first on the waitlist, with n free.', chk: [] },
        { id: 'B2-03', who: 'Address: Marta Pereira (E-0020)', act: 'Fix the address inside the request (search, pin), save.', exp: 'The request goes on; she leaves the inbox; her commute and Pareto refresh (T9).', chk: [] },
        { id: 'B2-04', who: 'Partner: Sofia', act: 'Read; press Remind.', exp: 'Remind only; no confirm on the partner\'s behalf.', chk: [] },
        { id: 'B2-05', who: 'Quota: Daniel', act: 'Read.', exp: 'Per-day used/limit and free spaces.', chk: [] },
        { id: 'B2-06', who: 'Spot check: Anne', act: 'Read.', exp: 'Receipt OK / Withdraw; receipt opens.', chk: [] },
        { id: 'B2-07', who: 'Any', act: 'Other requests and History.', exp: 'Dates asked and outcome sentence; desk users by name.', chk: [] },
        { id: 'B2-08', who: 'Same page as desk-hr and desk-finance', act: 'Switch user.', exp: 'Banner; actions off with a reason; proof values without inputs.', chk: [] },
      ] },
      { title: 'B3 · Rounds', steps: [
        { id: 'B3-01', who: D('rounds'), act: 'Round list.', exp: 'Counts agree with each round page.', chk: [] },
        { id: 'B3-02', who: D('rounds/round-yearly-2027-lhq'), act: '20% fewer, Simulate, Compare.', exp: 'Compare works after the first simulation (against the stored run).', chk: [] },
        { id: 'B3-03', who: 'Same', act: 'Each tier; click a score.', exp: 'Names for everyone; score parts on click; no "move to" own car park.', chk: [] },
        { id: 'B3-04', who: 'Same', act: 'Edit tiers: Add tier (empty), who = shift work, rank by home km, cap 5; add a saved rule from Insights; Simulate with these tiers; Save.', exp: 'Live "n of N meet the rule"; a tier that places nobody says why.', chk: [] },
        { id: 'B3-05', who: 'Same', act: 'Override a row twice.', exp: 'Second override warns what it replaces ("Replace override").', chk: [] },
        { id: 'B3-06', who: 'Same', act: 'Publish… and cancel at the check; then publish.', exp: 'Pre-publish check; then read-only banner.', chk: [] },
        { id: 'B3-07', who: 'Daily round', act: 'Read.', exp: 'No Publish; spaces explained.', chk: [] },
      ] },
      { title: 'B4 to B6 · Setup, offers, employees', steps: [
        { id: 'B4-02', who: D('setup'), act: 'Edit LHQ garage pools: put 10 too many, save; then a valid change.', exp: 'Pool names next to fields; a check in words; "Saved: Lausanne HQ garage".', chk: [] },
        { id: 'B4-03', who: D('setup'), act: 'Add a car park (Renens, rented, 20 spaces, one yearly pool).', exp: 'Saved; error texts in words.', chk: [] },
        { id: 'B5-01', who: D('offers/yearly-permit'), act: 'Read; follow "Edit the tiers on the round".', exp: 'Link opens the round; saved rules listed with Add.', chk: [] },
        { id: 'B5-02', who: D('offers/occasional'), act: 'Change the day price to 9, save; check Sofia\'s Book.', exp: 'Applies at once (offer versions are T7, not built): note the risk.', chk: [] },
        { id: 'B6-01', who: D('employees'), act: 'Search, filters, open an employee; press Refresh for the page.', exp: 'Formatted dates, requests with outcomes; segment labels with the data rule; refresh result per person (T9).', chk: [] },
        { id: 'B6-02', who: D('employees'), act: 'Paste the CSV below; Check only; then Upload.', exp: '"Nothing was saved" with a result per line; then "3 rows · 3 added"; E-9003 in Addresses to fix.', chk: [], csv: 'id;first_name;last_name;site;department;address;postcode;town;contract_pct\nE-9001;Paul;Test;lausanne-hq;R&D;Avenue de la Gare 10;1003;Lausanne;100\nE-9002;Rita;Test;renens;Sales;Rue du Simplon 5;1020;Renens;80\nE-9003;Hugo;Test;lausanne-hq;IT;Chemin inconnu 99;1099;Nulle-Part;100' },
        { id: 'B6-03', who: D('employees'), act: 'Fix E-9003 on the map.', exp: 'Leaves the list; commute computed; saved trips and Pareto forgotten and fetched again.', chk: [] },
      ] },
      { title: 'B7 to B11 · Reports and exports', steps: [
        { id: 'B7-01', who: D('occupancy'), act: 'Grid by full and half day, next week, gate list, plate search; access list XLSX and the CSV link.', exp: 'Numbers in every cell; XLSX with arrival and departure, one sheet per car park.', chk: [] },
        { id: 'B8-01', who: D('finance'), act: 'What if: −20 spaces, permit +10, PT subsidy 60 %; payroll XLSX for December.', exp: 'Signed results (fees in, subsidies out, net), CO2, who is affected; "301 permits (LHQ 241, Renens 40, P+Rail 20)".', chk: [] },
        { id: 'B9-01', who: D('insights'), act: 'Finders; carpool corridors; Save a finder as a rule.', exp: 'Corridors named by direction and main places; "saved, see Offers" with a link.', chk: [] },
        { id: 'B10-01', who: D('modal-split'), act: 'Download Scope 3 XLSX and the PDF report.', exp: 'XLSX with life-cycle and direct sheets, factors, notes; PDF of 13 pages, 12 sections, headline 872.7 t life cycle and 499.0 t direct on the demo data.', chk: ['I: read the PDF as a sustainability manager: what is missing?'] },
        { id: 'B11-01', who: 'All XLSX files', act: 'Open in a spreadsheet.', exp: 'Typed dates and CHF, frozen header with filter, a Notes sheet, no formulas, no duplicates.', chk: [] },
      ] },
    ],
  },
  {
    id: 'C', title: 'Part C · across both apps',
    steps: [
      { id: 'C-01', who: 'Every employee screen', act: 'List every place another employee is named.', exp: 'Only carpool partners and the invitation sender.', chk: [] },
      { id: 'C-02', who: 'Both apps', act: 'FR, DE, IT on Home, Offers, Requests, Inbox, A2, Rounds, the pre-publish check.', exp: 'No raw keys, no English API texts.', chk: [] },
      { id: 'C-03', who: 'Employee 390 px, desk 1280 and 1024', act: 'Home, Book, Inbox, A2 with the proof viewer.', exp: 'Nothing cut.', chk: [] },
      { id: 'C-04', who: 'Both apps with ?mock=1', act: 'Inbox, A2, Home, Occupancy exports.', exp: 'Same rules as the API; PDF report disabled in mock mode; XLSX works.', chk: [] },
      { id: 'C-05', who: 'Run 1 report', act: 'For each step id that exists in both runs, write improved, same or worse.', exp: 'A "vsRun1" value per step in results.json.', chk: [] },
    ],
  },
];

export const gaps = [
  ['Slots (shift, half day) per car park', 'Book has no shift slot and releases are full days only.', 'T6, not built'],
  ['Offer edits apply at once', 'Changing a live offer changes it for everyone; versions are planned.', 'T7, not built'],
  ['Employee address change', 'Only the desk moves a pin; the employee cannot ask.', 'T8, not built'],
  ['Survey requirement and targeting', 'No mandatory option; shift questions shown to everyone.', 'T12, not built'],
  ['Leavers and joiners', 'No seeded cases yet.', 'T13, not built'],
  ['Messages on a request', 'Desk and employee cannot write to each other.', 'T18, not built'],
  ['Carpool pricing', 'T3 splits the price; the redesign (K0 to K5) has the driver pay the discounted rate with a 30-day grace.', 'Redesign, pending'],
  ['Visitor details', 'No plate or arrival time asked for visitors.', 'not planned yet'],
  ['No-PT sentinel', 'ptCarRatio 9.99 still numeric in the data; screens should hide it.', 'contract change left open by T5'],
  ['Report language', 'PDF report in English with a glossary; FR and DE to follow.', 'T10 guess'],
  ['Bike caps per item', 'CHF 300 bike, 600 e-bike taken from the offer text.', 'T11 guess'],
];
