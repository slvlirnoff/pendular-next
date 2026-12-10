# Pendular usability run 3: daily tasks (80 steps)

Basis: parking/main after P1 to P9 (search and person page, contacts and act-for, grant terms, inbox additions and quota increase, notifications and campaign, closures, payroll close, roles and reception, life events and desk thread). Review: https://claude.ai/artifact/V6q6qr4RukL4y4buErxPnE

Checks on every step: F found in under 30 s from the neutral screen (desk Inbox, employee Home) with no URL; A all facts in one place; M action matches the step; E employee side shows it. Score ok/issue/na; step pass/partial/fail/blocked; write seconds and clicks.
Trigger steps: read the trigger, start the stopwatch, find your way; the URL only after 30 s (F = issue).
Screenshots in docs/usability/run-3/shots/: <step>_1_arrive.png, <step>_2_before.png (just before any send/save), <step>_3_after.png, extras <step>_4_slug.png. Desk 1440x900, employee 390x844, full page.
Order: S, D, X, E, M, L on one state; H resets and moves the clock; O wipes and resets; Q last. Times shown Europe/Zurich.

## Task coverage

- D1 (Desk) "Where is my request?" by phone or email: review Partly, changed by P1 search and person page. Steps D-01, D-02, D-03, D-04, D-15
- D2 (Desk) Work the inbox: review Supported, changed by P4 tiles, due, follow-ups. Steps S-02, D-13, D-14, D-16, E-03, E-07, L-08
- D3 (Desk) Ask the employee for more: review Being built, changed by T18 request messages. Steps S-03, D-18
- D4 (Desk) Request arriving by email or on paper: review Missing, changed by P2 request for a person. Steps D-05, D-06, L-13
- D5 (Desk) Urgent temporary need, granted on a condition: review Missing, changed by P3 grant terms, temporary-medical offer. Steps D-07, D-08, D-09
- D6 (Desk) Do it for them: release, book, cancel, visitor: review Missing, changed by P2 act for. Steps D-10, D-11
- D7 (Desk) Change an existing permit: review Missing, changed by P3 grant actions, P9 suspension. Steps D-09, D-19, D-20, D-21, E-04, L-04
- D8 (Desk) Space taken, gate does not open, wrong car: review Partly, changed by P1 plate search, P8 incidents. Steps D-22, X-02
- D9 (Desk) Chase what is waiting on people: review Partly, changed by P4 waiting list and reminders. Steps D-14, D-17, L-09, L-10
- D10 (Desk) Under-used permits and no-shows: review Missing, changed by none (no usage data). Steps D-23
- D11 (Desk) Explain a refusal: review Partly, changed by P1 one-line answer. Steps D-02, D-15
- M1 (Mobility manager) Run the yearly permit campaign: review Partly, changed by P5 campaign. Steps M-01, M-02
- M2 (Mobility manager) Occupancy review and pool sizes: review Supported, changed by P6 closures in occupancy. Steps M-05
- M3 (Mobility manager) Price or rule change for next year: review Being built, changed by T7 offer versions. Steps M-04
- M4 (Mobility manager) Mobility plan and CO2 report: review Supported, changed by T10. Steps X-05, M-06
- M5 (Mobility manager) Commuter survey: review Partly, changed by none (T12 parked). Steps M-07
- M6 (Mobility manager) Answer management: "what if we lose car park B?": review Partly, changed by P6 closure impact. Steps M-08
- H1 (HR and finance) Payroll export before cut-off: review Partly, changed by P7 month view, wage codes. Steps H-01
- H2 (HR and finance) Close the month and handle corrections: review Missing, changed by P7 close. Steps H-02
- H3 (HR and finance) Feed joiners, leavers and moves: review Being built, changed by T13. Steps L-11, L-12, L-13
- H4 (HR and finance) "Why was CHF 85 deducted?": review Missing, changed by P7 statement. Steps H-03
- H5 (HR and finance) Salary certificate figures: review Partly, changed by P7 yearly totals. Steps H-04
- H6 (HR and finance) Welcome a new hire: review Missing, changed by none. Steps L-13, H-05
- H7 (HR and finance) Recharge cost centres: review Supported. Steps H-06
- C1 (Company admin) Set up the company: review Being built, changed by T16 onboarding, P8 desk users. Steps S-04, X-06, L-05, O-01, O-02
- C2 (Company admin) Define offers and rules: review Being built, changed by T7, C2. Steps L-03, O-02
- C3 (Company admin) Temporary capacity change: review Missing, changed by P6 closures. Steps L-01, L-02
- C4 (Company admin) Feed other systems: review Partly, changed by P7 payroll layouts. Steps L-04
- E1 (Employee) "Do I have a space tomorrow?": review Supported. Steps D-12, E-12
- E2 (Employee) Book or release days: review Supported, changed by T6 slots. Steps D-16, E-11, L-05, L-06
- E3 (Employee) Be told when something changes: review Missing, changed by P5 news and e-mails. Steps D-08, D-12, D-16, D-18, E-08, M-03, L-02
- E4 (Employee) Apply in the campaign, appeal: review Supported, changed by P5 result messages. Steps M-03
- E5 (Employee) Life change: move, new car, injury, carpool: review Being built, changed by T8, K2, P9 life events. Steps E-01, E-02, E-03, E-04, E-05, L-07, L-08, L-09
- E6 (Employee) "What do I pay?": review Missing, changed by P7 statement. Steps E-09, H-04
- E7 (Employee) Ask the desk something with no request: review Partly, changed by P9 desk thread. Steps E-06, E-07
- E8 (Employee) Book a visitor space: review Supported. Steps D-11, E-10
- X1 (Reception) Whose car is this?: review Missing, changed by P8 reception. Steps X-01, X-02, X-03
- X2 (Line manager) Confirm a business need: review Missing, changed by none. Steps X-04
- X3 (CSR, management) Read the numbers: review Partly, changed by P8 roles (no viewer role). Steps S-04, X-05, X-06

## Setup
Run once P9 (life events and desk thread) is merged into parking/main. One reset at S-02 carries parts D to L on the same state; part H resets and moves the clock; part O wipes the company and resets at the end.

- **S-01** [setup] · Terminal on WSL, /home/cyprien/code/pendular-next
  - Do: Stop every running dev server. git fetch origin && git checkout parking/main && git pull; pnpm install; then PARKING_LIVE_API_URL=http://127.0.0.1:8787 pnpm dev:parking with the PathWorks API running. Do not run pnpm demo:synth.
  - Expect: API :8789, desk :5177, employee :5178; GET http://localhost:8789/api/health answers. git log shows the P9 merge.
  - Check: Note the parking/main commit and whether the live API is on.
- **S-02** [D2] · Desk as Claire Dubois, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Reset demo (footer). Read the clock, the tiles and the table.
  - Expect: Clock Wed 9 Dec 2026 10:00. Tiles include Waiting on employees (0), Due within 7 days, Follow-ups (Daniel Morel call-back, due today), Threads; a Last contact column. The 9 seeded request items as in run 2.
  - Check: Write down the tile numbers: later steps compare with them.
- **S-03** [D3] · Desk, inbox, Nina Keller (bike invoice), open the request
  - Do: Setup for D9: in the request messages, "Ask for a document": "The photo of the invoice is cut at the bottom, please send the whole page." Send.
  - Expect: The request reads "waiting on the employee"; back on the inbox, Waiting on employees = 1 with Nina. (The seed has no request waiting on an employee, so this step makes one.)
- **S-04** [C1, X3] · Desk user switch (footer): Claire Dubois, Martin Steiner (HR), Paola Rossi (finance), Nadia Keller (reception)
  - Do: Open each and read the menu and the landing screen.
  - Expect: Each role sees its own menu; HR and finance read-only banners except where they write (HR on Payroll); reception lands on #/reception with nothing else in the menu.
  - Check: Note which menu entries each role has; part X and H use it.

## Part D · desk operator, starting from a call or an e-mail
Claire Dubois (desk-mobility). Start every scenario on the Inbox with no URL: read the trigger, start the stopwatch, stop it when the right person or item is on screen. The URL is only a fallback after 30 s.

### R3-01 · Camille calls: "where am I?"

- **D-01** [D1 · R3-01] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: Phone: "Bonjour, c'est Camille Rochat. I applied for 2027, where am I on the list and when will I know?"
  - Do: Find Camille from the header search. Then try the same search with her e-mail camille.rochat@demo-sa.ch, her plate VD 123 456 and her request R-01026.
  - Expect: Each search gives her result line; it opens #/people/E-0004. Found in under 30 s.
  - Check: Seconds to her page; which search words worked.
- **D-02** [D1, D11 · R3-01] · Camille's person page, http://localhost:5177/?as=desk-mobility#/people/E-0004
  - Do: Answer her from this page only: 2027 status, her 2026 waitlist place and appeal, when she will know.
  - Expect: A one-line answer at the top; she holds nothing; 2027 request waiting for the round (results planned 14 Dec); 2026 waitlist place 4 with an open appeal; her 09:12 call today (C-0002) in the history. No other employee named.
  - Check: A: could you read the answer out loud without another screen?
  - Check: D11: is the rule or tier that applies said in words she would understand?
- **D-03** [D1 · R3-01] · Same page, "See their app"
  - Do: Open the read-only view of her app; compare with the employee app as E-0004 (#/requests).
  - Expect: The same cards and sentences as in her app.
- **D-04** [D1 · R3-01] · Same page, "Log a contact"
  - Do: Log the call: phone, incoming, "Asked her 2027 place. Told: results on 14 Dec, appeal on 2026 answered by Friday." No follow-up. Save.
  - Expect: Newest first in her history, by Claire Dubois, with the time.
  - Check: Clicks from search to logged call.

### R3-02 · Anne e-mails a doctor's note

- **D-05** [D4 · R3-02] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: E-mail (already logged 08:52 as C-0001): "Knee surgery on Monday, I cannot take the train for 6 weeks. Note attached. Can I park near the entrance?" Anne Sauthier.
  - Do: Find Anne and the e-mail with its file.
  - Expect: Search "sauthier" opens #/people/E-0010; contact C-0001 with certificat_medical.pdf (covers 14 Dec to 22 Jan) in her history; the file opens.
- **D-06** [D4 · R3-02] · Anne's person page, "Do for this person", New request
  - Do: Make the request: Temporary medical parking, Mon 14 Dec 2026 to Fri 22 Jan 2027, from the e-mail C-0001 with its file. Read the checks. Screenshot, Send.
  - Expect: Checks in words: eligible, free spaces over the dates, quota not counted, and what happens to her PT subsidy over the same weeks (she holds it for 2026 and 2027). The request shows "made by Claire Dubois for Anne, from an e-mail".
  - Check: A: is the PT subsidy overlap said before sending?
- **D-07** [D5 · R3-02] · The new request (inbox or person page)
  - Do: Grant with terms: Lausanne HQ garage, a space near the entrance if the screen offers one, ends 22 Jan 2027, review on 15 Jan, condition "Original certificate by Fri 11 Dec". Read the sentence preview. Screenshot, Grant.
  - Expect: The preview is one sentence with car park, dates, review and condition with its deadline; after saving, the grant shows those terms.
  - Check: M: could you pick a space type (accessible pool is restricted to reduced mobility)? Note what you could choose.
- **D-08** [E3, D5 · R3-02] · Anne, http://localhost:5178/?as=E-0010#/home
  - Do: Read Home news, Requests, Settings. Then desk #/outbox.
  - Expect: A news card: granted from Mon 14 Dec to Fri 22 Jan, with the condition and its deadline; the request shows the end date; an e-mail to Anne listed in the desk outbox (the demo sends none).
  - Check: E: is the condition clear to her: what to send, by when, what happens if not?
- **D-09** [D5, D7 · R3-02] · Anne's person page, grant actions
  - Do: Mark the condition met (dry run first, then save).
  - Expect: The dry run says what changes; the history gains a line; Anne gets no question any more.

### R3-03 · Ines is ill this week

- **D-10** [D6 · R3-03] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: Phone: "Ines Bovet, I am sick until Friday, please free my space."
  - Do: Find Ines; Do for this person, Release: Thu 10 and Fri 11 Dec (today she already released). Read the checks, screenshot, save; log the call from the same dialog if offered.
  - Expect: Days released as done by the desk; the release credit follows the company rule (CHF 4, not tied to a rebooking); occupancy for 10 Dec counts one more released space.
  - Check: Clicks from search to saved release.
- **D-11** [D6, E8 · R3-03] · Same, Do for: visitor
  - Do: Book a visitor for Ines on Fri 11 Dec: "M. Dupont". Then look for a way to cancel a booking for her.
  - Expect: Visitor on the gate list of 11 Dec, "Visitor of Ines Bovet". Cancel on behalf: record whether it exists.
- **D-12** [E1, E3 · R3-03] · Ines, http://localhost:5178/?as=E-0001#/home
  - Do: Home, Tomorrow; news.
  - Expect: Tomorrow says released (by the desk); a news card says the desk released 10 and 11 Dec for her and booked the visitor.

### D2 · The inbox routine

- **D-13** [D2] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Marco: Proof valid. Spot checks: pick Hugo Rey and Christophe Pittet, bulk "Receipt OK" (confirm). Read the Due within 7 days list.
  - Expect: Each saves with a next-item link; tiles update; due dates in local time.
- **D-14** [D2, D9] · Inbox, Follow-ups: Daniel Morel call-back (C-0003, due today)
  - Do: Open his quota request (11 and 14 Dec): allow 11 Dec, refuse 14 Dec with reason "8 of 8 days used in December". Then close the follow-up and log the call-back.
  - Expect: Per-day used/limit and free spaces; the refusal asks a reason; the follow-up leaves the list; history shows decision and call.
  - Check: Is the follow-up linked to the request, or two separate places?

### R3-05 · Daniel asks why 14 Dec was refused

- **D-15** [D11, D1 · R3-05] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: E-mail from daniel.morel@demo-sa.ch: "Why was my 14 December refused when the garage looked empty?"
  - Do: Find the request from the e-mail address; answer in the request thread: the quota, and that he can ask for more days.
  - Expect: Search by e-mail gives Daniel; the request says quota 8 of 8 used and the reason; reply sent in the thread.
  - Check: D11: does the screen give the rule in words you can paste into the answer?
- **D-16** [E2, E3, D2 · R3-05] · Daniel, http://localhost:5178/?as=E-0019#/book
  - Do: Read the reply (Requests badge). Under the quota line, ask for 2 more days in December, reason "site audit". Back on the desk, decide the quota increase: give 1 of 2.
  - Expect: The ask lands in the inbox as a quota increase; "grant fewer" possible; Daniel sees 9 days a month for December and a news card.

### D3 and D9 · Waiting on the employee

- **D-17** [D9] · Inbox, Waiting on employees (Nina from S-03)
  - Do: Read the list; Remind; press Remind again.
  - Expect: Nina, since when, what was asked; the first reminder goes (news + outbox); the second is refused for 24 h with a reason.
  - Check: Is there a withdraw-after-deadline (acceptWithinDays)? Note it.
- **D-18** [D3, E3] · Nina, http://localhost:5178/?as=E-0007#/requests
  - Do: Answer the question with a file (any small PDF or JPG). Then back on the desk.
  - Expect: Nina sees the question and the reminder; after her answer the desk has an unread badge, the request waits on the desk again, the new file is in the proof viewer.

### D7 · Change an existing permit

- **D-19** [D7] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: E-mail from Ines: "New car from Monday 14 Dec, VD 999 001."
  - Do: Person page, grant actions, Change vehicle from Mon 14 Dec. Dry run, screenshot, save. Then Occupancy gate list for 11 and 14 Dec.
  - Expect: 11 Dec shows VD 482 117, 14 Dec shows VD 999 001.
- **D-20** [D7] · Ines, grant actions, Move
  - Do: Dry run a move to the Renens surface lot from 14 Dec; read the fee effect; cancel without saving.
  - Expect: The dry run says new car park, price difference and date; nothing saved.
- **D-21** [D7] · Marco Bianchi, http://localhost:5177/?as=desk-mobility#/people/E-0003
  - Trigger: Marco's manager: "Marco is on sabbatical from 14 Dec to 31 Jan."
  - Do: Suspend his permit 14 Dec to 31 Jan (dry run, then save). Then Occupancy 15 Dec and the gate list.
  - Expect: Suspended days not charged; his space counted in the occasional pool; the gate list skips him; Marco gets a news card.
  - Check: What happens to his 2027 request? Note it.

### D8 and D10 · At the car park

- **D-22** [D8] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Trigger: Phone 08:10 from the garage: "A car is in space 105, the gate list says it is free today."
  - Do: Search "105", then "VD 482 117". Find who holds 105 today and who booked it.
  - Expect: Space 105 is Ines's; she released today, so the plate has no right today; whoever booked the released space is shown to the desk.
  - Check: Can the desk log an incident here, or only reception (X-02)?
- **D-23** [D10] · Desk, anywhere
  - Do: Look for usage per permit holder or no-shows (who never comes on Mondays).
  - Expect: Expected missing (no gate or check-in data). Record where you looked.

## Part X · reception, line managers, readers


### R3-04 · Reception: whose car is this?

- **X-01** [X1 · R3-04] · Nadia Keller (reception), http://localhost:5177/?as=desk-reception#/reception
  - Trigger: At the gate: "A car is parked in 105 (level -2). Plate VD 482 117. Whose is it?"
  - Do: Plate lookup.
  - Expect: Ines Bovet, department, internal phone 4412, why the car may or may not park today ("no right today": released), the space. No address, commute, payroll or history.
  - Check: Seconds to the phone number.
- **X-02** [X1, D8 · R3-04] · Reception, today's list and incidents
  - Do: Read today's list for the LHQ garage. Log an incident: "VD 482 117 in 105 on a released day, holder called". Then as Claire, Ines's person page history.
  - Expect: The list shows today's holders and visitors; the incident is saved and shows in Ines's history on the desk.
- **X-03** [X1 · R3-04] · Reception, http://localhost:5177/?as=desk-reception#/people/E-0001 and #/payroll
  - Do: Open by URL.
  - Expect: Refused: not for this role.

### X2 and X3 · Occasional users

- **X-04** [X2] · Line manager (no account)
  - Do: Look for any way a manager confirms a business need (an e-mail link, a role).
  - Expect: Expected missing. Record.
- **X-05** [X3, M4] · Paola Rossi (finance), http://localhost:5177/?as=desk-finance#/modal-split
  - Do: Read Modal split, Finance; download the PDF report.
  - Expect: Read-only, everything readable; no viewer role or share link (check #/users roles).
- **X-06** [C1, X3] · Claire, http://localhost:5177/?as=desk-mobility#/users
  - Do: Read desk users and roles; give Nadia the Renens lot too; save. Then as Martin (HR) open the same page.
  - Expect: Saved; Martin sees it read-only. Roles listed with what each can do.

## Part E · employees
Employee app at 390x844. The state goes on from part D.

### R3-10 · Léa moved and changed car

- **E-01** [E5 · R3-10] · Léa Favre, http://localhost:5178/?as=E-0002#/home
  - Trigger: She moved to Chemin des Vignes 4, 1162 St-Prex, and has a new car VD 230 999.
  - Do: From Home, "Something changed?": Moving. Ask the address change. Screenshot, send.
  - Expect: Says the desk approves it and what changes after (commute, offers).
  - Check: Seconds to find where to start.
- **E-02** [E5 · R3-10] · Léa, "Something changed?": New car
  - Do: Change the plate to VD 230 999. Save.
  - Expect: Says from when the gate list shows it; the vehicle reads unchecked.
- **E-03** [E5, D2 · R3-10] · Desk, inbox, address change for Léa
  - Do: Approve. Then her person page: commute, Pareto, Paths refreshed.
  - Expect: Figures refresh (or say when they will); Léa gets a news card; the gate list from tomorrow shows VD 230 999.

### E5 · Other life events

- **E-04** [E5, D7] · Ines, http://localhost:5178/?as=E-0001#/home
  - Trigger: Parental leave 21 to 31 Dec.
  - Do: "Something changed?": Long leave. Ask to suspend 21 to 31 Dec. Then the desk decides it (inbox).
  - Expect: Desk grants it (P3 suspend); Ines sees the suspended days and the fee effect.
- **E-05** [E5] · Hugo Rey, http://localhost:5178/?as=E-0014#/home (PT subsidy holder)
  - Do: "Something changed?": Temporary need. Follow it to the end without sending.
  - Expect: Leads to the Temporary medical parking offer with a file upload; says the desk decides and what happens to his PT subsidy.

### E7 · Ask the desk with no request

- **E-06** [E7] · Léo Barbey, http://localhost:5178/?as=E-0006#/home
  - Do: "Ask the desk": "Can I park my motorbike in the garage?" Send.
  - Expect: Thread with the message and "the desk answers within … working days".
- **E-07** [E7, D2] · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Find the question (Threads tile or Léo's person page) and answer: "Yes, 10 motorbike spaces at level -1, book them as occasional days."
  - Expect: Thread tile counts it; answer saved; Léo sees it with an unread badge and a news card.

### E1 to E3, E6, E8 · Everyday

- **E-08** [E3] · Anne, http://localhost:5178/?as=E-0010#/settings
  - Do: Set e-mails to daily digest; save. Desk #/outbox.
  - Expect: Saved; the outbox shows her next mails as a 17:00 digest (offers and round results still sent at once).
- **E-09** [E6 · R3-11] · Ines, http://localhost:5178/?as=E-0001#/requests/payments
  - Trigger: Payslip day: "What did I pay this year?"
  - Do: Read each month and the year.
  - Expect: Permit fee per month, release credits (CHF 4 each), the December lines including the desk release; year totals.
  - Check: Write down the 2026 totals: H-04 compares them.
- **E-10** [E8] · Ines, http://localhost:5178/?as=E-0001#/offers/visitor
  - Do: Book a visitor for Mon 14 Dec "Mme Rossi"; look for plate, arrival time, instructions to share.
  - Expect: Booked, in Requests with Cancel. Plate and arrival: record whether asked.
- **E-11** [E2] · Sofia Martins, http://localhost:5178/?as=E-0005#/book
  - Do: Ask for Thu 10 Dec, Morning. Then desk footer "15:05". Then Sofia Home and Requests.
  - Expect: Dashed "asked" until 15:00; after the round granted or waitlisted with a sentence and a news card.
- **E-12** [E1] · Ines and Marco, http://localhost:5178/?as=E-0003#/home
  - Do: Home, Tomorrow for each.
  - Expect: Ines: released (desk). Marco: his permit, and a note about the suspension from 14 Dec.

## Part M · mobility manager
Claire Dubois. The clock is now Wed 9 Dec 15:05.

### R3-12 · Campaign: who has not asked

- **M-01** [M1 · R3-12] · Desk, http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq/campaign
  - Trigger: "How many permit holders have not asked for 2027? Remind them."
  - Do: Read the dates and the "has not asked" list; press Remind.
  - Expect: Dates: announce 1 Oct, reminders 20 and 28 Oct, results 14 Dec, appeals 28 Dec. A count and names. Requests closed on 31 Oct, so the reminder is refused with that reason (or sent): record which.
  - Check: M: if refused, does the screen say what to do instead?
- **M-02** [M1 · R3-12] · Round, Simulate, Publish…
  - Do: Simulate; read the pre-publish check; publish; read the Campaign tab.
  - Expect: Open items listed with links; after publish the results date is today, appeals close in 14 days; result messages per outcome in the outbox.
- **M-03** [E4, E3 · R3-12] · Léa, http://localhost:5178/?as=E-0002#/requests
  - Do: Read the result news and card. Appeal: "I drop my child at the crèche in Morges at 07:30", attach a file, send. Desk: reject with reason. Léa reads it.
  - Expect: Result in one sentence with tier and place; appeal sent with a date; the refusal reason shown; she keeps her place.

### R3-09 · Permit price +10 % from 2027

- **M-04** [M3 · R3-09] · Desk, http://localhost:5177/?as=desk-mobility#/finance
  - Trigger: Management approved permit prices +10 % from 1 Jan 2027.
  - Do: What if: permit +10 %. Then Offers, Yearly permit, New version from 1 Jan 2027 with the new prices. Save.
  - Expect: What-if shows fees in, net, who is affected; the new version applies to new requests and 2027 lines; 2026 lines unchanged.
  - Check: E: are current holders told? Check the outbox.

### M2, M4 to M6

- **M-05** [M2] · Desk, http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Next week by full and half day; then Parking setup, change one pool by 2 spaces and save.
  - Expect: Numbers per cell, releases reused, suspended Marco counted in the occasional pool; saved with the car park named.
- **M-06** [M4] · Desk, http://localhost:5177/?as=desk-mobility#/modal-split
  - Do: Download Scope 3 XLSX and the PDF report.
  - Expect: Both download; same headline figures as run 2 unless data changed.
- **M-07** [M5] · Desk, survey status (Modal split) and Company config
  - Do: Find response rate, a reminder, a mandatory option.
  - Expect: Expected partial (T12 parked). Record what exists.
- **M-08** [M6] · Desk, http://localhost:5177/?as=desk-mobility#/setup
  - Trigger: Management: "What if we lose the Renens surface lot from 1 March?"
  - Do: Use a draft closure of the whole lot from 1 Mar 2027 (impact, do not apply), or Finance what-if. Record which you used.
  - Expect: Who is hit and the proposed fixes; or capacity and money effect. Discard the draft.

## Part L · admin and lifecycle: closures, offers, exports, slots, carpool, leavers and joiners


### R3-08 · Renens closed for works

- **L-01** [C3 · R3-08] · Desk, http://localhost:5177/?as=desk-mobility#/setup, Renens surface lot, Closures
  - Trigger: Facility management: resurfacing row C, 14 to 18 Dec (draft CL-0001), and level -1 out from 12 to 23 Jan for works.
  - Do: Open CL-0001: impact, then apply. Then a new closure 20 spaces 12 to 23 Jan 2027: impact, apply.
  - Expect: Capacity per day, who is hit, proposed moves or occasional days and the CHF 4 credit; applied: people told (outbox), occupancy shows the drop, closed cells marked.
  - Check: 2027 permits are only just published: does the January closure find them?
- **L-02** [C3, E3 · R3-08] · An employee from the CL-0001 impact list, employee app
  - Do: Home news, Book for 14 Dec, Payments.
  - Expect: Says where to park those days, and the credit line.

### C2 and C4 · Offers and other systems

- **L-03** [C2] · Desk, http://localhost:5177/?as=desk-mobility#/offers/temporary-medical
  - Do: Read the offer: who, price, exclusivity, review, versions; follow to the company config.
  - Expect: Rules in words; versions listed; links work.
- **L-04** [C4, D7] · Desk, http://localhost:5177/?as=desk-mobility#/occupancy and http://localhost:5177/?as=desk-mobility#/payroll
  - Do: Access list XLSX for 14 Dec; payroll XLSX December with layout abacus and changes only.
  - Expect: Ines with VD 999 001 on 14 Dec, Marco absent; payroll file in the chosen layout. No schedule (record).

### Slots per company

- **L-05** [C1, E2] · Desk, http://localhost:5177/?as=desk-mobility#/company
  - Do: Read slot types.
  - Expect: Full day, Morning, Afternoon, Early shift, Late shift (Renens only), Night: times and weights.
- **L-06** [E2] · Camille, http://localhost:5178/?as=E-0004#/book and Sofia, http://localhost:5178/?as=E-0005#/book
  - Do: Compare the slot choices; as Ines release Mon 14 Dec afternoon only.
  - Expect: Camille sees Early shift; Sofia not; half-day release saved; occupancy half days count it.

### R3-13 · Carpool driver left alone

- **L-07** [E5 · R3-13] · Sofia, http://localhost:5178/?as=E-0005#/carpool
  - Do: Read her crew (forming, Léo and one more invited) and the matches; Remind.
  - Expect: Passengers by first name and initial; seats 3; remind once a day.
- **L-08** [E5, D2 · R3-13] · Léo, http://localhost:5178/?as=E-0006#/home then desk
  - Do: Léo confirms; E-0404 declines. Desk grants Sofia's carpool request R-01028.
  - Expect: Crew active; driver pays the carpool rate; passengers pay nothing.
- **L-09** [D9, E5 · R3-13] · Léo, http://localhost:5178/?as=E-0006#/carpool
  - Trigger: Léo quits the crew.
  - Do: Léo leaves. Then Sofia's carpool page and desk #/crews.
  - Expect: Sofia: carpool rate until a date 30 days on, then the standard price, with suggested partners. Desk: crew in grace with the end date. (The seed cannot give "alone for 25 days": record the date shown.)
  - Check: Can the desk find all drivers in grace in one list?
- **L-10** [D9 · R3-13] · Desk, http://localhost:5177/?as=desk-mobility#/insights
  - Do: Carpool corridors: nudge the north corridor to opt in.
  - Expect: Nudge sent, outbox lists it.

### R3-07 · Leavers and joiners

- **L-11** [H3 · R3-07] · Desk, http://localhost:5177/?as=desk-mobility#/employees
  - Do: Find the seeded leavers (E-0047 17 Dec, E-0157 18 Dec, E-0152 29 Jan) and joiners (E-0655 4 Jan, E-0612 11 Jan, E-0745 18 Jan).
  - Expect: First and last working days shown; E-0157's permit ends 18 Dec and the space goes down the waitlist; E-0152 leaves the 2027 waitlist.
- **L-12** [H3 · R3-07] · Desk, Hugo Rey's person page or Employees
  - Trigger: HR: "Hugo Rey leaves on 31 Jan."
  - Do: Set the last working day 31 Jan 2027.
  - Expect: Says which grants end and which requests close; his PT subsidy ends 31 Jan.
- **L-13** [H3, H6, D4 · R3-07] · Desk, http://localhost:5177/?as=desk-mobility#/employees
  - Trigger: HR extract: one more joiner on 4 Jan with reduced mobility.
  - Do: Upload the CSV below, mapping hired_on to hiredOn and reduced_mobility to reducedMobility (Check, then Upload). Then on the new person: make a 2027 yearly permit request with the reduced-mobility proof (Do for).
  - Expect: Added with first day 4 Jan and reduced mobility; the request sits in the reduced-mobility tier. Welcome message: expected missing.
  - CSV:
```
id;first_name;last_name;site;department;address;postcode;town;contract_pct;hired_on;reduced_mobility
E-9101;Paul;Test;lausanne-hq;R&D;Avenue de Cour 30;1007;Lausanne;100;2027-01-04;yes
```

## Part H · HR and finance, a week later
Reset, then move the clock to Thu 17 Dec 09:00 (payroll cut-off on the 18th).

### R3-06 · Payroll cut-off tomorrow

- **H-00** [setup · R3-06] · Terminal
  - Do: curl -s -X POST http://localhost:8789/api/demo/reset; curl -s -X POST http://localhost:8789/api/demo/clock -H "content-type: application/json" -d '{"now":"2026-12-17T09:00:00+01:00"}'
  - Expect: The answer lists the daily rounds that ran (10 to 17 Dec). Desk clock reads Thu 17 Dec 09:00.
- **H-01** [H1 · R3-06] · Martin Steiner (HR), http://localhost:5177/?as=desk-hr#/payroll
  - Trigger: "Payroll cut-off is tomorrow."
  - Do: Read December: changes since November with wage codes and why; corrections (Luc Perret CHF -15.20); totals. Download payroll.xlsx changes only.
  - Expect: Each change explained in one line; wage codes 5410 to 6140; the file matches the screen.
  - Check: A: can HR explain every change from this view alone?
- **H-02** [H2 · R3-06] · Same; first as Claire (mobility manager)
  - Do: Claire tries to close December (refused). Martin closes it (confirm). Then Claire ends a permit early backdated to 15 Dec (grant action). Martin reads January.
  - Expect: Only HR closes; December frozen; the late change shows as a correction in January.
- **H-03** [H4 · R3-06] · Martin, header search
  - Trigger: Ines: "Why was CHF 85 deducted?" (use whatever her December line says)
  - Do: Find Ines; Statement.
  - Expect: Each line with dates and rule; the same lines as her app now (open #/requests/payments as E-0001: the reset undid part D, so E-09 numbers differ).
- **H-04** [H5, E6 · R3-06] · Martin, http://localhost:5177/?as=desk-mobility#/payroll year 2026
  - Do: Yearly totals per person; find Ines.
  - Expect: Fees and subsidies per person for the salary certificate; Ines equals her app totals now.
- **H-05** [H6 · R3-06] · Martin, joiner E-0655 (starts 4 Jan)
  - Do: Look for a welcome or invite.
  - Expect: Expected missing. Record.
- **H-06** [H7 · R3-06] · Paola (finance), http://localhost:5177/?as=desk-finance#/finance
  - Do: Costs by cost centre; payroll XLSX cost centre sheets; visitor days.
  - Expect: Per cost centre, read-only; Paola cannot close a month.

## Part O · onboarding a company (wipes the demo)
Last, because it starts from an empty company. Reset after.

- **O-01** [C1] · Claire, http://localhost:5177/?as=desk-mobility#/onboarding
  - Do: Read every step on the current Demo SA.
  - Expect: Each step says what it holds and what to fix.
- **O-02** [C1, C2] · Same, start from an empty company
  - Do: Walk the steps: company, site, car park with pools, slot types, offers (yearly permit, occasional, PT subsidy), HR fields, staff upload (B6-02 CSV of run 2), desk users and roles, yearly round. Time the whole.
  - Expect: Each step blocks only on real gaps and says why; the review lists what is left.
  - Check: Minutes for a minimal company.
- **O-03** [setup] · Desk footer
  - Do: Reset demo.
  - Expect: Demo SA back.

## Part Q · across both apps


- **Q-01** [setup] · Every employee screen visited
  - Do: List every place another employee is named.
  - Expect: Only carpool crews, matches (first name and initial) and invitations.
- **Q-02** [setup] · Both apps
  - Do: FR then DE on: person page, Log contact, Do for dialogs, grant terms, reception, payroll, closures, campaign, Home news, Something changed, Ask the desk.
  - Expect: No raw keys or English API texts.
- **Q-03** [setup] · Both apps with ?mock=1
  - Do: Search and person page, reception plate, payroll month, closure impact, desk thread.
  - Expect: Same answers as the API.
- **Q-04** [setup] · Results
  - Do: For each of the 39 tasks, give a verdict now: supported, partly or missing, against the review's status.
  - Expect: A taskVerdicts entry per task in results.json.

## Expected gaps

- **No usage data**: No gate passages or check-ins, so no no-show or under-use view (D10). (not planned)
- **Line manager approval**: No confirm-by-link step for a business need (X2). (not planned)
- **Welcome for joiners**: No invite or welcome message on the start date (H6). (not planned)
- **Viewer role**: No read-only viewer or share link for CSR or management (X3). (not planned)
- **Survey reminders and mandatory**: T12 parked; discuss the survey first (M5). (parked)
- **P3 leftovers**: No named spaces in demo pools; no UI to edit the terms of an existing grant. (P3 open)
- **P6 leftovers**: Yearly round capacity ignores closures; daily EV spaces not reduced by closures. (P6 open)
- **Seed limits**: No crew alone for 25 days; no campaign with requests still open; payroll needs a clock move. (setup steps instead)

## results.json

{ "run":"run-3","commit","dataSource","startedAt","steps":[{"id","tasks":[],"scenario","result","F","A","M","E","seconds","clicks","note","shots":[],"vsRun2":"better|same|worse|new"}],"taskVerdicts":{"D1":{"verdict":"yes|part|no","steps":[],"note"}},"top5":[] }

Commit docs/usability/run-3/{shots,results.json} on a new branch claude/usability-run-3 from parking/main, push, give the branch name.