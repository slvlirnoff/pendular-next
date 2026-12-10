// Pendular usability run 3: daily tasks, trigger first.
// Each step carries the task ids of the daily tasks review (D, M, H, C, E, X) it tests, and the
// run 3 scenario (R3-xx) it belongs to when there is one. build.mjs checks every task is covered.
const D = (h = 'inbox', as = 'desk-mobility') => `http://localhost:5177/?as=${as}#/${h}`;
const E = (id, h = 'home') => `http://localhost:5178/?as=${id}#/${h}`;

export const meta = {
  run: 'run-3',
  title: 'Pendular usability run 3: daily tasks',
  basis: 'parking/main after P1 to P9 (search and person page, contacts and act-for, grant terms, inbox additions and quota increase, notifications and campaign, closures, payroll close, roles and reception, life events and desk thread)',
  review: 'https://claude.ai/artifact/V6q6qr4RukL4y4buErxPnE',
  screens: 'https://claude.ai/artifact/6xPnvLhRS1imbdyDcMNk49',
  run2: 'branch claude/usability-run-2, docs/usability/run-2/',
};

// The 39 tasks of the daily tasks review: id, actor, task, status in the review (9 Dec), what should have changed it.
export const tasks = [
  ['D1', 'Desk', '"Where is my request?" by phone or email', 'part', 'P1 search and person page'],
  ['D2', 'Desk', 'Work the inbox', 'yes', 'P4 tiles, due, follow-ups'],
  ['D3', 'Desk', 'Ask the employee for more', 'wip', 'T18 request messages'],
  ['D4', 'Desk', 'Request arriving by email or on paper', 'no', 'P2 request for a person'],
  ['D5', 'Desk', 'Urgent temporary need, granted on a condition', 'no', 'P3 grant terms, temporary-medical offer'],
  ['D6', 'Desk', 'Do it for them: release, book, cancel, visitor', 'no', 'P2 act for'],
  ['D7', 'Desk', 'Change an existing permit', 'no', 'P3 grant actions, P9 suspension'],
  ['D8', 'Desk', 'Space taken, gate does not open, wrong car', 'part', 'P1 plate search, P8 incidents'],
  ['D9', 'Desk', 'Chase what is waiting on people', 'part', 'P4 waiting list and reminders'],
  ['D10', 'Desk', 'Under-used permits and no-shows', 'no', 'none (no usage data)'],
  ['D11', 'Desk', 'Explain a refusal', 'part', 'P1 one-line answer'],
  ['M1', 'Mobility manager', 'Run the yearly permit campaign', 'part', 'P5 campaign'],
  ['M2', 'Mobility manager', 'Occupancy review and pool sizes', 'yes', 'P6 closures in occupancy'],
  ['M3', 'Mobility manager', 'Price or rule change for next year', 'wip', 'T7 offer versions'],
  ['M4', 'Mobility manager', 'Mobility plan and CO2 report', 'yes', 'T10'],
  ['M5', 'Mobility manager', 'Commuter survey', 'part', 'none (T12 parked)'],
  ['M6', 'Mobility manager', 'Answer management: "what if we lose car park B?"', 'part', 'P6 closure impact'],
  ['H1', 'HR and finance', 'Payroll export before cut-off', 'part', 'P7 month view, wage codes'],
  ['H2', 'HR and finance', 'Close the month and handle corrections', 'no', 'P7 close'],
  ['H3', 'HR and finance', 'Feed joiners, leavers and moves', 'wip', 'T13'],
  ['H4', 'HR and finance', '"Why was CHF 85 deducted?"', 'no', 'P7 statement'],
  ['H5', 'HR and finance', 'Salary certificate figures', 'part', 'P7 yearly totals'],
  ['H6', 'HR and finance', 'Welcome a new hire', 'no', 'none'],
  ['H7', 'HR and finance', 'Recharge cost centres', 'yes', ''],
  ['C1', 'Company admin', 'Set up the company', 'wip', 'T16 onboarding, P8 desk users'],
  ['C2', 'Company admin', 'Define offers and rules', 'wip', 'T7, C2'],
  ['C3', 'Company admin', 'Temporary capacity change', 'no', 'P6 closures'],
  ['C4', 'Company admin', 'Feed other systems', 'part', 'P7 payroll layouts'],
  ['E1', 'Employee', '"Do I have a space tomorrow?"', 'yes', ''],
  ['E2', 'Employee', 'Book or release days', 'yes', 'T6 slots'],
  ['E3', 'Employee', 'Be told when something changes', 'no', 'P5 news and e-mails'],
  ['E4', 'Employee', 'Apply in the campaign, appeal', 'yes', 'P5 result messages'],
  ['E5', 'Employee', 'Life change: move, new car, injury, carpool', 'wip', 'T8, K2, P9 life events'],
  ['E6', 'Employee', '"What do I pay?"', 'no', 'P7 statement'],
  ['E7', 'Employee', 'Ask the desk something with no request', 'part', 'P9 desk thread'],
  ['E8', 'Employee', 'Book a visitor space', 'yes', ''],
  ['X1', 'Reception', 'Whose car is this?', 'no', 'P8 reception'],
  ['X2', 'Line manager', 'Confirm a business need', 'no', 'none'],
  ['X3', 'CSR, management', 'Read the numbers', 'part', 'P8 roles (no viewer role)'],
];

// The 13 run 3 scenarios of the review.
export const scenarios = [
  ['R3-01', 'Camille calls: "where am I?"'],
  ['R3-02', "Anne emails a doctor's note"],
  ['R3-03', 'Ines is ill this week'],
  ['R3-04', 'Reception: whose car is VD 482 117?'],
  ['R3-05', 'Daniel asks why 14 Dec was refused'],
  ['R3-06', 'HR payroll, cut-off tomorrow'],
  ['R3-07', 'Joiners in January'],
  ['R3-08', 'Renens closed for works'],
  ['R3-09', 'Permit price +10 % from 2027'],
  ['R3-10', 'Léa moved and changed car'],
  ['R3-11', '"What did I pay this year?"'],
  ['R3-12', 'Campaign: who has not asked'],
  ['R3-13', 'Carpool driver left alone'],
];

export const parts = [
  {
    id: 'S', title: 'Setup',
    intro: 'Run once P9 (life events and desk thread) is merged into parking/main. One reset at S-02 carries parts D to L on the same state; part H resets and moves the clock; part O wipes the company and resets at the end.',
    steps: [
      { id: 'S-01', tasks: [], who: 'Terminal on WSL, /home/cyprien/code/pendular-next', act: 'Stop every running dev server. git fetch origin && git checkout parking/main && git pull; pnpm install; then PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking with the PathWorks API running. Do not run pnpm demo:synth.', exp: 'API :8789, desk :5177, employee :5178; GET http://localhost:8789/api/health answers. git log shows the P9 merge.', chk: ['Note the parking/main commit and whether the live API is on.'] },
      { id: 'S-02', tasks: ['D2'], who: `Desk as Claire Dubois, ${D()}`, act: 'Reset demo (footer). Read the clock, the tiles and the table.', exp: 'Clock Wed 9 Dec 2026 10:00. Tiles include Waiting on employees (0), Due within 7 days, Follow-ups (Daniel Morel call-back, due today), Threads; a Last contact column. The 9 seeded request items as in run 2.', chk: ['Write down the tile numbers: later steps compare with them.'] },
      { id: 'S-03', tasks: ['D3'], who: 'Desk, inbox, Nina Keller (bike invoice), open the request', act: 'Setup for D9: in the request messages, "Ask for a document": "The photo of the invoice is cut at the bottom, please send the whole page." Send.', exp: 'The request reads "waiting on the employee"; back on the inbox, Waiting on employees = 1 with Nina. (The seed has no request waiting on an employee, so this step makes one.)', chk: [] },
      { id: 'S-04', tasks: ['C1', 'X3'], who: 'Desk user switch (footer): Claire Dubois, Martin Steiner (HR), Paola Rossi (finance), Nadia Keller (reception)', act: 'Open each and read the menu and the landing screen.', exp: 'Each role sees its own menu; HR and finance read-only banners except where they write (HR on Payroll); reception lands on #/reception with nothing else in the menu.', chk: ['Note which menu entries each role has; part X and H use it.'] },
    ],
  },
  {
    id: 'D', title: 'Part D · desk operator, starting from a call or an e-mail',
    intro: 'Claire Dubois (desk-mobility). Start every scenario on the Inbox with no URL: read the trigger, start the stopwatch, stop it when the right person or item is on screen. The URL is only a fallback after 30 s.',
    groups: [
      { title: 'R3-01 · Camille calls: "where am I?"', sc: 'R3-01', steps: [
        { id: 'D-01', tasks: ['D1'], who: `Desk, ${D()}`, trigger: 'Phone: "Bonjour, c\'est Camille Rochat. I applied for 2027, where am I on the list and when will I know?"', act: 'Find Camille from the header search. Then try the same search with her e-mail camille.rochat@demo-sa.ch, her plate VD 123 456 and her request R-01026.', exp: 'Each search gives her result line; it opens #/people/E-0004. Found in under 30 s.', chk: ['Seconds to her page; which search words worked.'] },
        { id: 'D-02', tasks: ['D1', 'D11'], who: `Camille's person page, ${D('people/E-0004')}`, act: 'Answer her from this page only: 2027 status, her 2026 waitlist place and appeal, when she will know.', exp: 'A one-line answer at the top; she holds nothing; 2027 request waiting for the round (results planned 14 Dec); 2026 waitlist place 4 with an open appeal; her 09:12 call today (C-0002) in the history. No other employee named.', chk: ['A: could you read the answer out loud without another screen?', 'D11: is the rule or tier that applies said in words she would understand?'] },
        { id: 'D-03', tasks: ['D1'], who: 'Same page, "See their app"', act: 'Open the read-only view of her app; compare with the employee app as E-0004 (#/requests).', exp: 'The same cards and sentences as in her app.', chk: [] },
        { id: 'D-04', tasks: ['D1'], who: 'Same page, "Log a contact"', act: 'Log the call: phone, incoming, "Asked her 2027 place. Told: results on 14 Dec, appeal on 2026 answered by Friday." No follow-up. Save.', exp: 'Newest first in her history, by Claire Dubois, with the time.', chk: ['Clicks from search to logged call.'] },
      ] },
      { title: "R3-02 · Anne e-mails a doctor's note", sc: 'R3-02', steps: [
        { id: 'D-05', tasks: ['D4'], who: `Desk, ${D()}`, trigger: 'E-mail (already logged 08:52 as C-0001): "Knee surgery on Monday, I cannot take the train for 6 weeks. Note attached. Can I park near the entrance?" Anne Sauthier.', act: 'Find Anne and the e-mail with its file.', exp: 'Search "sauthier" opens #/people/E-0010; contact C-0001 with certificat_medical.pdf (covers 14 Dec to 22 Jan) in her history; the file opens.', chk: [] },
        { id: 'D-06', tasks: ['D4'], who: 'Anne\'s person page, "Do for this person", New request', act: 'Make the request: Temporary medical parking, Mon 14 Dec 2026 to Fri 22 Jan 2027, from the e-mail C-0001 with its file. Read the checks. Screenshot, Send.', exp: 'Checks in words: eligible, free spaces over the dates, quota not counted, and what happens to her PT subsidy over the same weeks (she holds it for 2026 and 2027). The request shows "made by Claire Dubois for Anne, from an e-mail".', chk: ['A: is the PT subsidy overlap said before sending?'] },
        { id: 'D-07', tasks: ['D5'], who: 'The new request (inbox or person page)', act: 'Grant with terms: Lausanne HQ garage, a space near the entrance if the screen offers one, ends 22 Jan 2027, review on 15 Jan, condition "Original certificate by Fri 11 Dec". Read the sentence preview. Screenshot, Grant.', exp: 'The preview is one sentence with car park, dates, review and condition with its deadline; after saving, the grant shows those terms.', chk: ['M: could you pick a space type (accessible pool is restricted to reduced mobility)? Note what you could choose.'] },
        { id: 'D-08', tasks: ['E3', 'D5'], who: `Anne, ${E('E-0010')}`, act: 'Read Home news, Requests, Settings. Then desk #/outbox.', exp: 'A news card: granted from Mon 14 Dec to Fri 22 Jan, with the condition and its deadline; the request shows the end date; an e-mail to Anne listed in the desk outbox (the demo sends none).', chk: ['E: is the condition clear to her: what to send, by when, what happens if not?'] },
        { id: 'D-09', tasks: ['D5', 'D7'], who: "Anne's person page, grant actions", act: 'Mark the condition met (dry run first, then save).', exp: 'The dry run says what changes; the history gains a line; Anne gets no question any more.', chk: [] },
      ] },
      { title: 'R3-03 · Ines is ill this week', sc: 'R3-03', steps: [
        { id: 'D-10', tasks: ['D6'], who: `Desk, ${D()}`, trigger: 'Phone: "Ines Bovet, I am sick until Friday, please free my space."', act: 'Find Ines; Do for this person, Release: Thu 10 and Fri 11 Dec (today she already released). Read the checks, screenshot, save; log the call from the same dialog if offered.', exp: 'Days released as done by the desk; the release credit follows the company rule (CHF 4, not tied to a rebooking); occupancy for 10 Dec counts one more released space.', chk: ['Clicks from search to saved release.'] },
        { id: 'D-11', tasks: ['D6', 'E8'], who: 'Same, Do for: visitor', act: 'Book a visitor for Ines on Fri 11 Dec: "M. Dupont". Then look for a way to cancel a booking for her.', exp: 'Visitor on the gate list of 11 Dec, "Visitor of Ines Bovet". Cancel on behalf: record whether it exists.', chk: [] },
        { id: 'D-12', tasks: ['E1', 'E3'], who: `Ines, ${E('E-0001')}`, act: 'Home, Tomorrow; news.', exp: 'Tomorrow says released (by the desk); a news card says the desk released 10 and 11 Dec for her and booked the visitor.', chk: [] },
      ] },
      { title: 'D2 · The inbox routine', steps: [
        { id: 'D-13', tasks: ['D2'], who: `Desk, ${D()}`, act: 'Marco: Proof valid. Spot checks: pick Hugo Rey and Christophe Pittet, bulk "Receipt OK" (confirm). Read the Due within 7 days list.', exp: 'Each saves with a next-item link; tiles update; due dates in local time.', chk: [] },
        { id: 'D-14', tasks: ['D2', 'D9'], who: 'Inbox, Follow-ups: Daniel Morel call-back (C-0003, due today)', act: 'Open his quota request (11 and 14 Dec): allow 11 Dec, refuse 14 Dec with reason "8 of 8 days used in December". Then close the follow-up and log the call-back.', exp: 'Per-day used/limit and free spaces; the refusal asks a reason; the follow-up leaves the list; history shows decision and call.', chk: ['Is the follow-up linked to the request, or two separate places?'] },
      ] },
      { title: 'R3-05 · Daniel asks why 14 Dec was refused', sc: 'R3-05', steps: [
        { id: 'D-15', tasks: ['D11', 'D1'], who: `Desk, ${D()}`, trigger: 'E-mail from daniel.morel@demo-sa.ch: "Why was my 14 December refused when the garage looked empty?"', act: 'Find the request from the e-mail address; answer in the request thread: the quota, and that he can ask for more days.', exp: 'Search by e-mail gives Daniel; the request says quota 8 of 8 used and the reason; reply sent in the thread.', chk: ['D11: does the screen give the rule in words you can paste into the answer?'] },
        { id: 'D-16', tasks: ['E2', 'E3', 'D2'], who: `Daniel, ${E('E-0019', 'book')}`, act: 'Read the reply (Requests badge). Under the quota line, ask for 2 more days in December, reason "site audit". Back on the desk, decide the quota increase: give 1 of 2.', exp: 'The ask lands in the inbox as a quota increase; "grant fewer" possible; Daniel sees 9 days a month for December and a news card.', chk: [] },
      ] },
      { title: 'D3 and D9 · Waiting on the employee', steps: [
        { id: 'D-17', tasks: ['D9'], who: 'Inbox, Waiting on employees (Nina from S-03)', act: 'Read the list; Remind; press Remind again.', exp: 'Nina, since when, what was asked; the first reminder goes (news + outbox); the second is refused for 24 h with a reason.', chk: ['Is there a withdraw-after-deadline (acceptWithinDays)? Note it.'] },
        { id: 'D-18', tasks: ['D3', 'E3'], who: `Nina, ${E('E-0007', 'requests')}`, act: 'Answer the question with a file (any small PDF or JPG). Then back on the desk.', exp: 'Nina sees the question and the reminder; after her answer the desk has an unread badge, the request waits on the desk again, the new file is in the proof viewer.', chk: [] },
      ] },
      { title: 'D7 · Change an existing permit', steps: [
        { id: 'D-19', tasks: ['D7'], who: `Desk, ${D()}`, trigger: 'E-mail from Ines: "New car from Monday 14 Dec, VD 999 001."', act: 'Person page, grant actions, Change vehicle from Mon 14 Dec. Dry run, screenshot, save. Then Occupancy gate list for 11 and 14 Dec.', exp: '11 Dec shows VD 482 117, 14 Dec shows VD 999 001.', chk: [] },
        { id: 'D-20', tasks: ['D7'], who: 'Ines, grant actions, Move', act: 'Dry run a move to the Renens surface lot from 14 Dec; read the fee effect; cancel without saving.', exp: 'The dry run says new car park, price difference and date; nothing saved.', chk: [] },
        { id: 'D-21', tasks: ['D7'], who: `Marco Bianchi, ${D('people/E-0003')}`, trigger: 'Marco\'s manager: "Marco is on sabbatical from 14 Dec to 31 Jan."', act: 'Suspend his permit 14 Dec to 31 Jan (dry run, then save). Then Occupancy 15 Dec and the gate list.', exp: 'Suspended days not charged; his space counted in the occasional pool; the gate list skips him; Marco gets a news card.', chk: ['What happens to his 2027 request? Note it.'] },
      ] },
      { title: 'D8 and D10 · At the car park', steps: [
        { id: 'D-22', tasks: ['D8'], who: `Desk, ${D()}`, trigger: 'Phone 08:10 from the garage: "A car is in space 105, the gate list says it is free today."', act: 'Search "105", then "VD 482 117". Find who holds 105 today and who booked it.', exp: 'Space 105 is Ines\'s; she released today, so the plate has no right today; whoever booked the released space is shown to the desk.', chk: ['Can the desk log an incident here, or only reception (X-02)?'] },
        { id: 'D-23', tasks: ['D10'], who: 'Desk, anywhere', act: 'Look for usage per permit holder or no-shows (who never comes on Mondays).', exp: 'Expected missing (no gate or check-in data). Record where you looked.', chk: [] },
      ] },
    ],
  },
  {
    id: 'X', title: 'Part X · reception, line managers, readers',
    groups: [
      { title: 'R3-04 · Reception: whose car is this?', sc: 'R3-04', steps: [
        { id: 'X-01', tasks: ['X1'], who: `Nadia Keller (reception), ${D('reception', 'desk-reception')}`, trigger: 'At the gate: "A car is parked in 105 (level -2). Plate VD 482 117. Whose is it?"', act: 'Plate lookup.', exp: 'Ines Bovet, department, internal phone 4412, why the car may or may not park today ("no right today": released), the space. No address, commute, payroll or history.', chk: ['Seconds to the phone number.'] },
        { id: 'X-02', tasks: ['X1', 'D8'], who: 'Reception, today\'s list and incidents', act: 'Read today\'s list for the LHQ garage. Log an incident: "VD 482 117 in 105 on a released day, holder called". Then as Claire, Ines\'s person page history.', exp: 'The list shows today\'s holders and visitors; the incident is saved and shows in Ines\'s history on the desk.', chk: [] },
        { id: 'X-03', tasks: ['X1'], who: `Reception, ${D('people/E-0001', 'desk-reception')} and #/payroll`, act: 'Open by URL.', exp: 'Refused: not for this role.', chk: [] },
      ] },
      { title: 'X2 and X3 · Occasional users', steps: [
        { id: 'X-04', tasks: ['X2'], who: 'Line manager (no account)', act: 'Look for any way a manager confirms a business need (an e-mail link, a role).', exp: 'Expected missing. Record.', chk: [] },
        { id: 'X-05', tasks: ['X3', 'M4'], who: `Paola Rossi (finance), ${D('modal-split', 'desk-finance')}`, act: 'Read Modal split, Finance; download the PDF report.', exp: 'Read-only, everything readable; no viewer role or share link (check #/users roles).', chk: [] },
        { id: 'X-06', tasks: ['C1', 'X3'], who: `Claire, ${D('users')}`, act: 'Read desk users and roles; give Nadia the Renens lot too; save. Then as Martin (HR) open the same page.', exp: 'Saved; Martin sees it read-only. Roles listed with what each can do.', chk: [] },
      ] },
    ],
  },
  {
    id: 'E', title: 'Part E · employees',
    intro: 'Employee app at 390x844. The state goes on from part D.',
    groups: [
      { title: 'R3-10 · Léa moved and changed car', sc: 'R3-10', steps: [
        { id: 'E-01', tasks: ['E5'], who: `Léa Favre, ${E('E-0002')}`, trigger: 'She moved to Chemin des Vignes 4, 1162 St-Prex, and has a new car VD 230 999.', act: 'From Home, "Something changed?": Moving. Ask the address change. Screenshot, send.', exp: 'Says the desk approves it and what changes after (commute, offers).', chk: ['Seconds to find where to start.'] },
        { id: 'E-02', tasks: ['E5'], who: 'Léa, "Something changed?": New car', act: 'Change the plate to VD 230 999. Save.', exp: 'Says from when the gate list shows it; the vehicle reads unchecked.', chk: [] },
        { id: 'E-03', tasks: ['E5', 'D2'], who: 'Desk, inbox, address change for Léa', act: 'Approve. Then her person page: commute, Pareto, Paths refreshed.', exp: 'Figures refresh (or say when they will); Léa gets a news card; the gate list from tomorrow shows VD 230 999.', chk: [] },
      ] },
      { title: 'E5 · Other life events', steps: [
        { id: 'E-04', tasks: ['E5', 'D7'], who: `Ines, ${E('E-0001')}`, trigger: 'Parental leave 21 to 31 Dec.', act: '"Something changed?": Long leave. Ask to suspend 21 to 31 Dec. Then the desk decides it (inbox).', exp: 'Desk grants it (P3 suspend); Ines sees the suspended days and the fee effect.', chk: [] },
        { id: 'E-05', tasks: ['E5'], who: `Hugo Rey, ${E('E-0014')} (PT subsidy holder)`, act: '"Something changed?": Temporary need. Follow it to the end without sending.', exp: 'Leads to the Temporary medical parking offer with a file upload; says the desk decides and what happens to his PT subsidy.', chk: [] },
      ] },
      { title: 'E7 · Ask the desk with no request', steps: [
        { id: 'E-06', tasks: ['E7'], who: `Léo Barbey, ${E('E-0006')}`, act: '"Ask the desk": "Can I park my motorbike in the garage?" Send.', exp: 'Thread with the message and "the desk answers within … working days".', chk: [] },
        { id: 'E-07', tasks: ['E7', 'D2'], who: `Desk, ${D()}`, act: 'Find the question (Threads tile or Léo\'s person page) and answer: "Yes, 10 motorbike spaces at level -1, book them as occasional days."', exp: 'Thread tile counts it; answer saved; Léo sees it with an unread badge and a news card.', chk: [] },
      ] },
      { title: 'E1 to E3, E6, E8 · Everyday', steps: [
        { id: 'E-08', tasks: ['E3'], who: `Anne, ${E('E-0010', 'settings')}`, act: 'Set e-mails to daily digest; save. Desk #/outbox.', exp: 'Saved; the outbox shows her next mails as a 17:00 digest (offers and round results still sent at once).', chk: [] },
        { id: 'E-09', tasks: ['E6'], sc: 'R3-11', who: `Ines, ${E('E-0001', 'requests/payments')}`, trigger: 'Payslip day: "What did I pay this year?"', act: 'Read each month and the year.', exp: 'Permit fee per month, release credits (CHF 4 each), the December lines including the desk release; year totals.', chk: ['Write down the 2026 totals: H-04 compares them.'] },
        { id: 'E-10', tasks: ['E8'], who: `Ines, ${E('E-0001', 'offers/visitor')}`, act: 'Book a visitor for Mon 14 Dec "Mme Rossi"; look for plate, arrival time, instructions to share.', exp: 'Booked, in Requests with Cancel. Plate and arrival: record whether asked.', chk: [] },
        { id: 'E-11', tasks: ['E2'], who: `Sofia Martins, ${E('E-0005', 'book')}`, act: 'Ask for Thu 10 Dec, Morning. Then desk footer "15:05". Then Sofia Home and Requests.', exp: 'Dashed "asked" until 15:00; after the round granted or waitlisted with a sentence and a news card.', chk: [] },
        { id: 'E-12', tasks: ['E1'], who: `Ines and Marco, ${E('E-0003')}`, act: 'Home, Tomorrow for each.', exp: 'Ines: released (desk). Marco: his permit, and a note about the suspension from 14 Dec.', chk: [] },
      ] },
    ],
  },
  {
    id: 'M', title: 'Part M · mobility manager',
    intro: 'Claire Dubois. The clock is now Wed 9 Dec 15:05.',
    groups: [
      { title: 'R3-12 · Campaign: who has not asked', sc: 'R3-12', steps: [
        { id: 'M-01', tasks: ['M1'], who: `Desk, ${D('rounds/round-yearly-2027-lhq/campaign')}`, trigger: '"How many permit holders have not asked for 2027? Remind them."', act: 'Read the dates and the "has not asked" list; press Remind.', exp: 'Dates: announce 1 Oct, reminders 20 and 28 Oct, results 14 Dec, appeals 28 Dec. A count and names. Requests closed on 31 Oct, so the reminder is refused with that reason (or sent): record which.', chk: ['M: if refused, does the screen say what to do instead?'] },
        { id: 'M-02', tasks: ['M1'], who: 'Round, Simulate, Publish…', act: 'Simulate; read the pre-publish check; publish; read the Campaign tab.', exp: 'Open items listed with links; after publish the results date is today, appeals close in 14 days; result messages per outcome in the outbox.', chk: [] },
        { id: 'M-03', tasks: ['E4', 'E3'], who: `Léa, ${E('E-0002', 'requests')}`, act: 'Read the result news and card. Appeal: "I drop my child at the crèche in Morges at 07:30", attach a file, send. Desk: reject with reason. Léa reads it.', exp: 'Result in one sentence with tier and place; appeal sent with a date; the refusal reason shown; she keeps her place.', chk: [] },
      ] },
      { title: 'R3-09 · Permit price +10 % from 2027', sc: 'R3-09', steps: [
        { id: 'M-04', tasks: ['M3'], who: `Desk, ${D('finance')}`, trigger: 'Management approved permit prices +10 % from 1 Jan 2027.', act: 'What if: permit +10 %. Then Offers, Yearly permit, New version from 1 Jan 2027 with the new prices. Save.', exp: 'What-if shows fees in, net, who is affected; the new version applies to new requests and 2027 lines; 2026 lines unchanged.', chk: ['E: are current holders told? Check the outbox.'] },
      ] },
      { title: 'M2, M4 to M6', steps: [
        { id: 'M-05', tasks: ['M2'], who: `Desk, ${D('occupancy')}`, act: 'Next week by full and half day; then Parking setup, change one pool by 2 spaces and save.', exp: 'Numbers per cell, releases reused, suspended Marco counted in the occasional pool; saved with the car park named.', chk: [] },
        { id: 'M-06', tasks: ['M4'], who: `Desk, ${D('modal-split')}`, act: 'Download Scope 3 XLSX and the PDF report.', exp: 'Both download; same headline figures as run 2 unless data changed.', chk: [] },
        { id: 'M-07', tasks: ['M5'], who: 'Desk, survey status (Modal split) and Company config', act: 'Find response rate, a reminder, a mandatory option.', exp: 'Expected partial (T12 parked). Record what exists.', chk: [] },
        { id: 'M-08', tasks: ['M6'], who: `Desk, ${D('setup')}`, trigger: 'Management: "What if we lose the Renens surface lot from 1 March?"', act: 'Use a draft closure of the whole lot from 1 Mar 2027 (impact, do not apply), or Finance what-if. Record which you used.', exp: 'Who is hit and the proposed fixes; or capacity and money effect. Discard the draft.', chk: [] },
      ] },
    ],
  },
  {
    id: 'L', title: 'Part L · admin and lifecycle: closures, offers, exports, slots, carpool, leavers and joiners',
    groups: [
      { title: 'R3-08 · Renens closed for works', sc: 'R3-08', steps: [
        { id: 'L-01', tasks: ['C3'], who: `Desk, ${D('setup')}, Renens surface lot, Closures`, trigger: 'Facility management: resurfacing row C, 14 to 18 Dec (draft CL-0001), and level -1 out from 12 to 23 Jan for works.', act: 'Open CL-0001: impact, then apply. Then a new closure 20 spaces 12 to 23 Jan 2027: impact, apply.', exp: 'Capacity per day, who is hit, proposed moves or occasional days and the CHF 4 credit; applied: people told (outbox), occupancy shows the drop, closed cells marked.', chk: ['2027 permits are only just published: does the January closure find them?'] },
        { id: 'L-02', tasks: ['C3', 'E3'], who: 'An employee from the CL-0001 impact list, employee app', act: 'Home news, Book for 14 Dec, Payments.', exp: 'Says where to park those days, and the credit line.', chk: [] },
      ] },
      { title: 'C2 and C4 · Offers and other systems', steps: [
        { id: 'L-03', tasks: ['C2'], who: `Desk, ${D('offers/temporary-medical')}`, act: 'Read the offer: who, price, exclusivity, review, versions; follow to the company config.', exp: 'Rules in words; versions listed; links work.', chk: [] },
        { id: 'L-04', tasks: ['C4', 'D7'], who: `Desk, ${D('occupancy')} and ${D('payroll')}`, act: 'Access list XLSX for 14 Dec; payroll XLSX December with layout abacus and changes only.', exp: 'Ines with VD 999 001 on 14 Dec, Marco absent; payroll file in the chosen layout. No schedule (record).', chk: [] },
      ] },
      { title: 'Slots per company', steps: [
        { id: 'L-05', tasks: ['C1', 'E2'], who: `Desk, ${D('company')}`, act: 'Read slot types.', exp: 'Full day, Morning, Afternoon, Early shift, Late shift (Renens only), Night: times and weights.', chk: [] },
        { id: 'L-06', tasks: ['E2'], who: `Camille, ${E('E-0004', 'book')} and Sofia, ${E('E-0005', 'book')}`, act: 'Compare the slot choices; as Ines release Mon 14 Dec afternoon only.', exp: 'Camille sees Early shift; Sofia not; half-day release saved; occupancy half days count it.', chk: [] },
      ] },
      { title: 'R3-13 · Carpool driver left alone', sc: 'R3-13', steps: [
        { id: 'L-07', tasks: ['E5'], who: `Sofia, ${E('E-0005', 'carpool')}`, act: 'Read her crew (forming, Léo and one more invited) and the matches; Remind.', exp: 'Passengers by first name and initial; seats 3; remind once a day.', chk: [] },
        { id: 'L-08', tasks: ['E5', 'D2'], who: `Léo, ${E('E-0006')} then desk`, act: 'Léo confirms; E-0404 declines. Desk grants Sofia\'s carpool request R-01028.', exp: 'Crew active; driver pays the carpool rate; passengers pay nothing.', chk: [] },
        { id: 'L-09', tasks: ['D9', 'E5'], who: `Léo, ${E('E-0006', 'carpool')}`, trigger: 'Léo quits the crew.', act: 'Léo leaves. Then Sofia\'s carpool page and desk #/crews.', exp: 'Sofia: carpool rate until a date 30 days on, then the standard price, with suggested partners. Desk: crew in grace with the end date. (The seed cannot give "alone for 25 days": record the date shown.)', chk: ['Can the desk find all drivers in grace in one list?'] },
        { id: 'L-10', tasks: ['D9'], who: `Desk, ${D('insights')}`, act: 'Carpool corridors: nudge the north corridor to opt in.', exp: 'Nudge sent, outbox lists it.', chk: [] },
      ] },
      { title: 'R3-07 · Leavers and joiners', sc: 'R3-07', steps: [
        { id: 'L-11', tasks: ['H3'], who: `Desk, ${D('employees')}`, act: 'Find the seeded leavers (E-0047 17 Dec, E-0157 18 Dec, E-0152 29 Jan) and joiners (E-0655 4 Jan, E-0612 11 Jan, E-0745 18 Jan).', exp: 'First and last working days shown; E-0157\'s permit ends 18 Dec and the space goes down the waitlist; E-0152 leaves the 2027 waitlist.', chk: [] },
        { id: 'L-12', tasks: ['H3'], who: "Desk, Hugo Rey's person page or Employees", trigger: 'HR: "Hugo Rey leaves on 31 Jan."', act: 'Set the last working day 31 Jan 2027.', exp: 'Says which grants end and which requests close; his PT subsidy ends 31 Jan.', chk: [] },
        { id: 'L-13', tasks: ['H3', 'H6', 'D4'], who: `Desk, ${D('employees')}`, trigger: 'HR extract: one more joiner on 4 Jan with reduced mobility.', act: 'Upload the CSV below, mapping hired_on to hiredOn and reduced_mobility to reducedMobility (Check, then Upload). Then on the new person: make a 2027 yearly permit request with the reduced-mobility proof (Do for).', exp: 'Added with first day 4 Jan and reduced mobility; the request sits in the reduced-mobility tier. Welcome message: expected missing.', chk: [], csv: 'id;first_name;last_name;site;department;address;postcode;town;contract_pct;hired_on;reduced_mobility\nE-9101;Paul;Test;lausanne-hq;R&D;Avenue de Cour 30;1007;Lausanne;100;2027-01-04;yes' },
      ] },
    ],
  },
  {
    id: 'H', title: 'Part H · HR and finance, a week later',
    intro: 'Reset, then move the clock to Thu 17 Dec 09:00 (payroll cut-off on the 18th).',
    groups: [
      { title: 'R3-06 · Payroll cut-off tomorrow', sc: 'R3-06', steps: [
        { id: 'H-00', tasks: [], who: 'Terminal', act: 'curl -s -X POST http://localhost:8789/api/demo/reset; curl -s -X POST http://localhost:8789/api/demo/clock -H "content-type: application/json" -d \'{"now":"2026-12-17T09:00:00+01:00"}\'', exp: 'The answer lists the daily rounds that ran (10 to 17 Dec). Desk clock reads Thu 17 Dec 09:00.', chk: [] },
        { id: 'H-01', tasks: ['H1'], who: `Martin Steiner (HR), ${D('payroll', 'desk-hr')}`, trigger: '"Payroll cut-off is tomorrow."', act: 'Read December: changes since November with wage codes and why; corrections (Luc Perret CHF -15.20); totals. Download payroll.xlsx changes only.', exp: 'Each change explained in one line; wage codes 5410 to 6140; the file matches the screen.', chk: ['A: can HR explain every change from this view alone?'] },
        { id: 'H-02', tasks: ['H2'], who: 'Same; first as Claire (mobility manager)', act: 'Claire tries to close December (refused). Martin closes it (confirm). Then Claire ends a permit early backdated to 15 Dec (grant action). Martin reads January.', exp: 'Only HR closes; December frozen; the late change shows as a correction in January.', chk: [] },
        { id: 'H-03', tasks: ['H4'], who: 'Martin, header search', trigger: 'Ines: "Why was CHF 85 deducted?" (use whatever her December line says)', act: 'Find Ines; Statement.', exp: 'Each line with dates and rule; the same lines as her app now (open #/requests/payments as E-0001: the reset undid part D, so E-09 numbers differ).', chk: [] },
        { id: 'H-04', tasks: ['H5', 'E6'], who: `Martin, ${D('payroll')} year 2026`, act: 'Yearly totals per person; find Ines.', exp: 'Fees and subsidies per person for the salary certificate; Ines equals her app totals now.', chk: [] },
        { id: 'H-05', tasks: ['H6'], who: 'Martin, joiner E-0655 (starts 4 Jan)', act: 'Look for a welcome or invite.', exp: 'Expected missing. Record.', chk: [] },
        { id: 'H-06', tasks: ['H7'], who: `Paola (finance), ${D('finance', 'desk-finance')}`, act: 'Costs by cost centre; payroll XLSX cost centre sheets; visitor days.', exp: 'Per cost centre, read-only; Paola cannot close a month.', chk: [] },
      ] },
    ],
  },
  {
    id: 'O', title: 'Part O · onboarding a company (wipes the demo)',
    intro: 'Last, because it starts from an empty company. Reset after.',
    steps: [
      { id: 'O-01', tasks: ['C1'], who: `Claire, ${D('onboarding')}`, act: 'Read every step on the current Demo SA.', exp: 'Each step says what it holds and what to fix.', chk: [] },
      { id: 'O-02', tasks: ['C1', 'C2'], who: 'Same, start from an empty company', act: 'Walk the steps: company, site, car park with pools, slot types, offers (yearly permit, occasional, PT subsidy), HR fields, staff upload (B6-02 CSV of run 2), desk users and roles, yearly round. Time the whole.', exp: 'Each step blocks only on real gaps and says why; the review lists what is left.', chk: ['Minutes for a minimal company.'] },
      { id: 'O-03', tasks: [], who: 'Desk footer', act: 'Reset demo.', exp: 'Demo SA back.', chk: [] },
    ],
  },
  {
    id: 'Q', title: 'Part Q · across both apps',
    steps: [
      { id: 'Q-01', tasks: [], who: 'Every employee screen visited', act: 'List every place another employee is named.', exp: 'Only carpool crews, matches (first name and initial) and invitations.', chk: [] },
      { id: 'Q-02', tasks: [], who: 'Both apps', act: 'FR then DE on: person page, Log contact, Do for dialogs, grant terms, reception, payroll, closures, campaign, Home news, Something changed, Ask the desk.', exp: 'No raw keys or English API texts.', chk: [] },
      { id: 'Q-03', tasks: [], who: 'Both apps with ?mock=1', act: 'Search and person page, reception plate, payroll month, closure impact, desk thread.', exp: 'Same answers as the API.', chk: [] },
      { id: 'Q-04', tasks: [], who: 'Results', act: 'For each of the 39 tasks, give a verdict now: supported, partly or missing, against the review\'s status.', exp: 'A taskVerdicts entry per task in results.json.', chk: [] },
    ],
  },
];

export const gaps = [
  ['No usage data', 'No gate passages or check-ins, so no no-show or under-use view (D10).', 'not planned'],
  ['Line manager approval', 'No confirm-by-link step for a business need (X2).', 'not planned'],
  ['Welcome for joiners', 'No invite or welcome message on the start date (H6).', 'not planned'],
  ['Viewer role', 'No read-only viewer or share link for CSR or management (X3).', 'not planned'],
  ['Survey reminders and mandatory', 'T12 parked; discuss the survey first (M5).', 'parked'],
  ['P3 leftovers', 'No named spaces in demo pools; no UI to edit the terms of an existing grant.', 'P3 open'],
  ['P6 leftovers', 'Yearly round capacity ignores closures; daily EV spaces not reduced by closures.', 'P6 open'],
  ['Seed limits', 'No crew alone for 25 days; no campaign with requests still open; payroll needs a clock move.', 'setup steps instead'],
];
