# Pendular usability scenarios (90 steps)

Checks on every step: D data shown, F findable, I intuitive, B button matches the step. Score ok/issue/na; step pass/partial/fail/blocked.
Screenshots in ~/pendular-usability/run-1/shots/: <step>_1_arrive.png, <step>_2_before.png (just before any send/save), <step>_3_after.png, extras <step>_4_slug.png. Desk 1440x900, employee 390x844, full page.
Order: S, then A in order; reset before B and before C. Times: stored UTC, shown Europe/Zurich (UTC+1).

## Setup, before every part
Run once before part A, and the reset again before parts B and C. Parts build on each other only inside a part.

- **S-01** · Terminal on WSL, /home/cyprien/code/pendular-next
  - Do: git fetch && git checkout parking/main && git pull; pnpm install; pnpm dev:parking. Do not run pnpm demo:synth: it would replace the recorded data of PR 12.
  - Expect: API on :8789, desk on :5177, employee app on :5178. GET http://localhost:8789/api/health answers with the store and data source.
  - Check: Note the commit hash and the data source the health route reports, in the report header.
- **S-02** · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: In the left menu footer press Reset demo. Read the clock line.
  - Expect: Clock shows Wed 9 Dec 2026, morning. Inbox lists 10 items: Marco (proof), Camille (appeal), Jonas (address), Sofia (partner), Nina (proof), Daniel (quota), Anne, and two more PT spot checks.
  - Check: D: is the demo date obvious on both apps? The employee app has no clock: note it.
  - Check: Record the inbox count and each row, so later parts can tell what changed.
- **S-03** · Both apps
  - Do: Open the employee app as E-0001 with the URL, then switch person with the persona menu. In the desk, switch to desk-hr and back.
  - Expect: The ?as= value wins on load; the menu switches without reload; desk-hr and desk-finance are read only.
  - Check: F: can a tester tell who they are on each screen?
- **S-04** · Both apps
  - Do: Time check, keep it in mind for every step: recorded Paths and Pareto times are stored in UTC (Z). In December Lausanne is UTC+1.
  - Expect: Every time on screen is local: a leg stored 06:12Z shows 07:12. Shift and round times (06:00, 15:00) are local.
  - Check: Flag any time that is one hour off, with the screen and the stored value if you can see it in the network tab.

## Part A · each request type, end to end
Employee asks, waits, the desk decides or a round runs, the employee reads the outcome, appeals, the desk reviews the appeal. Alternate the two apps as written.

### A1 · Yearly permit: late request, round, appeal


- **A1-01** · Any employee whose Offers list shows Yearly permit as Eligible, e.g. one of the 12 non-persona names in the menu. http://localhost:5178/?as=E-0009#/offers
  - Do: Open Offers, then Yearly permit. Read the whole card.
  - Expect: Description, price per car park, "requests close 31 Oct, the round runs 15 Nov", the exclusivity note (one of permit, PT subsidy, budget).
  - Check: D: does the card say the window is closed and that asking now puts you at the end of the waitlist?
  - Check: I: is "Allocation round" explained in words a commuter understands?
- **A1-02** · Same employee
  - Do: Ask for it: car park, plate VD 123456, 1 dependant, tick "I understand". Screenshot the filled form, then Send.
  - Expect: Confirmation; the request is waitlisted at once with "The round has run: you are number N on the waitlist."
  - Check: B: does the send button say what will happen?
  - Check: D: is the rank shown on the confirmation, or only later?
- **A1-03** · Same employee, http://localhost:5178/?as=E-0009#/requests
  - Do: Open Requests.
  - Expect: Card: Waitlist, the sentence with the rank, "Other ways that work for you" chips, Appeal and Cancel buttons.
  - Check: I: is it clear what happens next and when (a permit coming back)?
  - Check: F: do the chips lead to the right offer pages?
- **A1-04** · Desk, http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq
  - Do: Open the yearly 2027 round. Look for the request made in A1-02.
  - Expect: The round is "Draft, not published" with tiers, cut-offs and a waitlist.
  - Check: D: can the desk see the late request anywhere (waitlist end, a "late" list)? If not, note it.
- **A1-05** · Desk, same round
  - Do: Simulate with the capacity shown, then Publish results, screenshot the confirmation line, then "Yes, publish".
  - Expect: "Publish N permits and send the decisions?" then status Published; the Inbox yearly tile shows granted and waitlisted counts.
  - Check: B: does Publish say who gets told, and that it cannot be undone?
  - Check: D: are the numbers on the confirmation the same as in the tier table?
- **A1-06** · Léa Favre, http://localhost:5178/?as=E-0002#/requests
  - Do: Read the 2027 permit card.
  - Expect: Waitlisted with her rank, the tier sentence, score parts if any, next best options (PT subsidy should be one: she can switch).
  - Check: I: would Léa understand why she was not granted and what she can do?
  - Check: Privacy: no other employee is named.
- **A1-07** · Léa
  - Do: Appeal: type "I now drop my child at the crèche in Morges at 07:30 and PT takes 70 min." Screenshot, then Send the appeal.
  - Expect: Banner "Appeal sent … the desk answers within 5 working days"; status Desk check; no second Appeal button.
  - Check: I: is the appeal box explained (what helps, attach a proof)? There is no file upload on the appeal form: note it.
- **A1-08** · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Find Léa in the inbox (Appeals filter), press Review.
  - Expect: A2 page: appeal text, commute evidence, Pareto, Paths, placement (tier, rank, cut-off), history.
  - Check: D: does the page say what is being decided (an appeal against rank N in tier X) and how many permits are left?
  - Check: B: what does Grant do here: a permit over capacity, from which pool? Is that shown before pressing?
  - Check: B: the Waitlist button when she is already waitlisted: does it mean "keep"?
- **A1-09** · Desk
  - Do: Keep her on the waitlist with a reason ("No change in tier: crèche drop-off counts in 2028 rules"). Screenshot, press Waitlist.
  - Expect: "Saved: waitlisted." Inbox no longer lists her.
  - Check: B: was a reason required? (only Refuse needs one)
  - Check: Then as Léa: the reason is shown on her card.

### A2 · Reduced mobility: proof inside a round (seeded, Marco)


- **A2-01** · Marco Bianchi, http://localhost:5178/?as=E-0003#/requests
  - Do: Read the 2027 permit card.
  - Expect: Desk check, "the desk checks it within 5 working days".
  - Check: D: does he see which document is being checked and that his card was received?
- **A2-02** · Desk, inbox, Marco, Review
  - Do: Read the page as an agent who must check a disability card.
  - Expect: Expected design: open the card, mark it valid, the request stays in the round in tier 1 (reduced mobility).
  - Check: D: can the card be opened? (Only the file name is stored.)
  - Check: B: there is no "Proof valid" action: Grant gives a permit now, outside the round. Is that what an agent would expect?
  - Check: D: does the placement card say he would be in tier 1 once the proof is valid?
- **A2-03** · Desk
  - Do: Press Grant (screenshot before). Then open the yearly round again.
  - Expect: Marco granted at Lausanne HQ garage, reduced-mobility pool.
  - Check: D: did the round counts or capacity change? Note any mismatch between round and grant.

### A3 · Early shift appeal (seeded, Camille)


- **A3-01** · Desk, inbox, Camille Rochat, Review
  - Do: Read the appeal, the evidence table and the Paths card. Change the Paths date to another recorded date.
  - Expect: Shift at 06:00, first PT arrival 06:41 highlighted; Paths trips listed with "too late" tags; Open in Paths link.
  - Check: Time: are Paths times local? 06:41 must not show 05:41 or 07:41.
  - Check: D: is "arrive by" 05:45 or 06:00, and does it match her appeal text?
  - Check: F: is the date picker clear about which dates have recorded trips?
- **A3-02** · Desk
  - Do: Write "Granted on appeal: no PT reaches the site before your 06:00 shift." Screenshot, press "Grant, Lausanne HQ garage".
  - Expect: Saved: granted; link back to the inbox.
  - Check: B: the button names the car park: is that the right one for her?
- **A3-03** · Camille, http://localhost:5178/?as=E-0004#/requests
  - Do: Read the 2027 permit card (Home only shows today and tomorrow, so the permit starting 1 Jan does not show there yet).
  - Expect: "Granted: Granted on appeal: …" (the sentence may read twice "Granted").
  - Check: I: the sentence reads well to her?

### A4 · Occasional day, half day, the 15:00 round


- **A4-01** · Sofia Martins, http://localhost:5178/?as=E-0005#/book
  - Do: Book a day: look at Thu 10 Dec (already asked in the seed) and Fri 11 Dec.
  - Expect: 10 Dec shows as asked or waitlist; 11 Dec bookable with spaces left; price per day; quota line.
  - Check: D: is "asked, waiting for the 15:00 round" visible on the day?
  - Check: D: are price and quota left shown before choosing?
- **A4-02** · Sofia
  - Do: Pick Fri 11 Dec, choose Morning. Screenshot, Save.
  - Expect: "Asked. The 15:00 round decides; granted days show here."
  - Check: F: is there a Shift choice? (Only Full, Morning, Afternoon exist: note it.)
  - Check: D: half-day price shown?
- **A4-03** · Sofia, http://localhost:5178/?as=E-0005#/home
  - Do: Home: today and tomorrow cards.
  - Expect: Tomorrow: no space yet, trip by bus and train, actions Book.
  - Check: D: does Home show that a request for tomorrow is pending? (known contract gap: no "requested" state)
- **A4-04** · Desk, http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Inbox tile "Open daily round (15:00)". Read the round, Simulate with one space fewer.
  - Expect: Daily round for 10 Dec: requests vs spaces, need tiers then an open tier ranked by PT, released spaces counted.
  - Check: D: does it say which day it covers and how many spaces come from releases?
  - Check: B: should the desk publish a daily round by hand? Note what the screen suggests.
- **A4-05** · Desk, nav footer
  - Do: Press "Run today’s round".
  - Expect: Clock 15:05, "1 round(s) ran".
  - Check: F: is it clear the button moves the clock?
- **A4-06** · Sofia, Requests and Home
  - Do: Read the 10 Dec request.
  - Expect: Granted with a space, or waitlisted with a rank and a sentence.
  - Check: I: the sentence explains the rank (tier, PT time)?
  - Check: Home tomorrow switches to the car trip when granted.
- **A4-07** · Desk footer
  - Do: Next working day (10 Dec 07:30), then Run today’s round.
  - Expect: The 11 Dec round ran; Sofia’s morning decided.
  - Check: As Sofia: is the half day shown as morning only?
- **A4-08** · Sofia, Book
  - Do: Cancel the granted 11 Dec morning. Screenshot before.
  - Expect: Booking cancelled; next waitlisted person promoted.
  - Check: B: is cancel reachable from Home too, and does it ask for confirmation?

### A5 · Over the monthly quota


- **A5-01** · Daniel Morel, http://localhost:5178/?as=E-0019#/book
  - Do: Book more days than "days left this month". Screenshot the warning, Save.
  - Expect: "That is more than your days left this month." Days over quota go to the desk (Quota).
  - Check: I: does he understand that the desk decides, and by when?
- **A5-02** · Desk, inbox, Daniel (seeded, 10–12 Dec), Review
  - Do: Decide as an agent.
  - Expect: Expected: the page shows his quota (used / limit) and the occupancy of those days.
  - Check: D: quota and free spaces per day shown? (not on A2 today)
  - Check: Data: 12 Dec is a Saturday in the seed: note it.
  - Check: B: Grant gives days over capacity: is that said?

### A6 · Release a day


- **A6-01** · Ines Bovet, http://localhost:5178/?as=E-0001#/home
  - Do: Home. Today is released (seed). Tomorrow: press "Release Thu 10 Dec". Screenshot before.
  - Expect: Tomorrow card: Released, "it goes to a colleague in the round", the credit (CHF 4 when rebooked).
  - Check: D: credit rule shown at the moment of releasing?
- **A6-02** · Ines, http://localhost:5178/?as=E-0001#/book/release
  - Do: Release mode: pick three days next week, then tap one again to take it back. Save.
  - Expect: Count "n days released in December"; take back works before the round.
  - Check: F: half-day release is not offered (API supports it): note it.
- **A6-03** · Desk footer
  - Do: Reset not needed. Run today’s round (if not run yet in this part).
  - Expect: The 10 Dec space goes to a waiting colleague.
- **A6-04** · Ines, Home
  - Do: Read the 10 Dec card.
  - Expect: "Take my space back" is gone once rebooked.
  - Check: Privacy: the colleague who took it is not named anywhere (a mockup showed a name).
- **A6-05** · Desk, http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Read 10 Dec for the LHQ garage.
  - Expect: Released and rebooked counts up; Inbox occupancy tile "n released and rebooked".

### A7 · Carpool, including the partner


- **A7-01** · Sofia, http://localhost:5178/?as=E-0005#/requests
  - Do: Read the carpool request (seed).
  - Expect: "Waiting for Léo Barbey to confirm."
  - Check: D: does she know how Léo is told, and can she remind him?
- **A7-02** · Léo Barbey, http://localhost:5178/?as=E-0006#/home
  - Do: Look for the invitation on Home, Offers (Carpool space), Requests. Screenshot each.
  - Expect: Expected by the spec: an invitation "Sofia asked you to carpool" with Confirm and Decline.
  - Check: Known gap: no screen and no list route for "requests where I am a partner"; only POST confirm-carpool exists. Record where Léo looked first.
- **A7-03** · Terminal (workaround, to test what follows)
  - Do: curl -X POST -H "X-Demo-User: E-0006" http://localhost:8789/api/me/requests/R-01031/confirm-carpool
  - Expect: All partners confirmed: the carpool permit is granted at once (instant process).
  - Check: As Sofia: "Léo confirmed" and the permit shows on Home and Requests.
  - Check: As Léo: does he hold anything now? Should he?
- **A7-04** · Luc Favre, http://localhost:5178/?as=E-0008#/offers/carpool
  - Do: New carpool request: add a partner from the picker, plate, tick. Screenshot, Send.
  - Expect: Waiting for the partner; desk inbox gets a Partner row.
  - Check: Privacy: the picker lists every colleague by name and department: acceptable for an opt-in feature?
  - Check: I: "gives up" warning if Luc holds a permit.
- **A7-05** · Desk, inbox, Luc (Partner), Review
  - Do: Decide as an agent.
  - Expect: Expected: wait or remind the partner, not grant.
  - Check: B: Grant here marks the partners as confirmed for them (code): flag it.
  - Check: D: partner status shown with ✓ / not confirmed.

### A8 · PT subsidy, giving up the permit


- **A8-01** · Léa, http://localhost:5178/?as=E-0002#/commute
  - Do: My commute: compare by time, cost, CO2; read the PT subsidy line.
  - Expect: "With the PT subsidy your pass costs CHF X a year instead of Y"; link to the offer.
  - Check: D: numbers match Pareto? Hours per year shown?
- **A8-02** · Léa, http://localhost:5178/?as=E-0002#/offers/pt-subsidy
  - Do: Read "Before you ask". Add a receipt file, tick. Screenshot, Send.
  - Expect: Gives-up list names her yearly permit (and the 2027 waitlist place); "granted at once, may be checked later".
  - Check: I: is the loss stated in plain words with dates (permit ends when)?
- **A8-03** · Léa, Home, Book, Requests
  - Do: Check what changed.
  - Expect: Tomorrow shows PT pass, not her space; calendar no longer "my space"; the 2027 request ended or cancelled.
  - Check: Note anything that still shows the permit.
- **A8-04** · Desk, inbox, Spot-check filter (Anne Sauthier and two more)
  - Do: Review one spot check.
  - Expect: Expected action: receipt valid (keep) or not valid (take back).
  - Check: B: the main button says Grant on an already granted subsidy: does that read as "receipt OK"?
  - Check: D: can the receipt be opened? amount and period shown?
- **A8-05** · Desk, inbox
  - Do: Pick the remaining spot checks, bulk Grant. Screenshot the bulk bar.
  - Expect: "n request(s): granted."
  - Check: B: bulk offers the same four actions whatever the reasons picked.

### A9 · Bike subsidy


- **A9-01** · Nina Keller, http://localhost:5178/?as=E-0007#/requests
  - Do: Read the bike subsidy card (seed).
  - Expect: Desk check.
- **A9-02** · Camille, http://localhost:5178/?as=E-0004#/offers/bike-subsidy
  - Do: Ask: add an invoice, Send.
  - Expect: Instant or desk check; record which and the sentence.
  - Check: D: cap and "once every N years" shown before asking.
- **A9-03** · Desk, inbox, Nina, Review
  - Do: Decide as an agent checking an invoice.
  - Expect: Expected: invoice amount, date, bike or e-bike, amount to pay (capped).
  - Check: D: none of these fields exist on A2, only the file name: note what the agent would need.
  - Check: I: the commute evidence table dominates a subsidy page: relevant?
- **A9-04** · Desk
  - Do: Refuse without a reason, then with one.
  - Expect: Refuse is disabled until a reason is written ("Write the reason first").

### A10 · Visitor


- **A10-01** · Ines, http://localhost:5178/?as=E-0001#/offers/visitor
  - Do: Name "M. Dupont", day Thu 10 Dec, car park. Screenshot, "Book for the visitor".
  - Expect: "Space asked for M. Dupont on Thu 10 Dec."
  - Check: F: where can Ines see or cancel it afterwards? (Calendar hides visitor bookings.)
- **A10-02** · Desk, http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Gate list for 10 Dec; search "Dupont"; export access CSV.
  - Expect: "M. Dupont · visitor of Ines Bovet" with space; CSV row.
  - Check: D: plate or arrival time asked anywhere? Reception would need them.

### A11 · Mobility budget, monthly permit, cancel, survey


- **A11-01** · Any non-holder, Offers, Mobility budget
  - Do: Read and ask.
  - Expect: Instant grant; exclusivity with permit and PT subsidy stated.
- **A11-02** · Any employee, Offers, Monthly permit
  - Do: Read the calendar line (opens on the 15th).
  - Expect: Clear that requests open 15 Dec for January.
  - Check: B: is the Ask button disabled before the 15th?
- **A11-03** · Employee from A1-02, Requests
  - Do: Cancel the waitlisted request. Screenshot before.
  - Expect: Status Cancelled, no confirm step.
  - Check: B: no confirmation before cancelling: note it.
- **A11-04** · Ines, Home, survey tile
  - Do: Answer the 4 steps, Send.
  - Expect: Thanks page; desk Modal split survey coverage goes up by one.
  - Check: I: "Would you go by … if …" questions make sense for her?

## Part B · every desk action
Reset first. Signed in as Claire Dubois (desk-mobility) unless stated.

### B1 · Inbox triage


- **B1-01** · http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Read the four tiles and the table. Use each filter chip.
  - Expect: Occupancy %, open requests (need a check, waiting for a round), next daily round, yearly round tile; chips with counts.
  - Check: D: the Request column shows only the offer name: are dates, period, car park, amount needed to triage?
  - Check: D: "Why" and "Standing" are English-only from the API: switch to FR and check.
  - Check: I: sort by due date clear? overdue highlighted?
- **B1-02** · http://localhost:5177/?as=desk-mobility#/inbox
  - Do: Tick two rows of different reasons; open each bulk action without applying.
  - Expect: Bulk bar Grant, Refuse, Ask for a document, Waitlist; reason field; document select.
  - Check: B: the same actions for any mix of reasons: which make sense?

### B2 · Request detail, one per reason
For each row: open Review, screenshot the whole page, then answer the table on what the agent must do versus what the page offers.

- **B2-01** · Proof to check: Marco (disability card)
  - Do: Read, do not decide.
  - Expect: Agent task: open the card, mark valid or ask again.
  - Check: Offered: Grant, Refuse, Waitlist, Ask for a document. Is there a way to say "proof OK" without granting?
- **B2-02** · Appeal: Camille
  - Do: Read, do not decide.
  - Expect: Agent task: uphold or reject with a reason.
  - Check: Is "Uphold" = Grant obvious? Capacity left shown?
- **B2-03** · Address: Jonas Weber (E-0018)
  - Do: Read, then look for a way to fix the address.
  - Expect: Agent task: fix the address in Employees, then the request goes on.
  - Check: F: no link to the address fix; Jonas is not in "Addresses to fix" (his data quality is exact while the why text says locality).
  - Check: B: Grant here makes no sense.
- **B2-04** · Partner: Sofia
  - Do: Read.
  - Expect: Agent task: wait or remind.
  - Check: B: Grant confirms the partner for him.
- **B2-05** · Quota: Daniel
  - Do: Read.
  - Expect: Agent task: allow the extra days or refuse.
  - Check: D: quota and occupancy missing.
- **B2-06** · Spot check: Anne Sauthier (E-0010)
  - Do: Read.
  - Expect: Agent task: receipt valid or take the subsidy back.
  - Check: B: Grant label.
- **B2-07** · Any of the above
  - Do: Scroll to History and "Other requests".
  - Expect: Other requests: offer name, status, date, links.
  - Check: D: the other requests do not show what was asked (dates, period, outcome sentence): is it enough?
- **B2-08** · Same page as desk-hr, then desk-finance
  - Do: Switch user in the footer.
  - Expect: Buttons disabled; note "You are signed in read only".

### B3 · Rounds, tiers, simulate, publish, pin


- **B3-01** · http://localhost:5177/?as=desk-mobility#/rounds
  - Do: Read the round list.
  - Expect: Yearly 2027 LHQ (draft) and daily rounds with status, runs, covers, spaces, requests, granted, waitlisted.
- **B3-02** · http://localhost:5177/?as=desk-mobility#/rounds/round-yearly-2027-lhq
  - Do: Capacity "20% fewer", Simulate; then Compare.
  - Expect: "Simulation shown, not saved"; diff of who gains or loses.
  - Check: D: is the diff readable (names, tier moves)?
- **B3-03** · Same round
  - Do: Click each tier on the left; read the ranked list, cut-off, "fell from" notes, the waitlist.
  - Expect: Need tiers grant all; open tier ranked by PT time / ratio.
  - Check: I: does a manager understand why rank 31 is out?
- **B3-04** · Same round
  - Do: Edit tiers: add a tier "Night shift" (who: shift work = yes), rank by home km, cap 5 spaces, move it to second. Screenshot, "Simulate with these tiers", then Save tiers.
  - Expect: Rules builder with live "n pass" count; simulation reflects the new tier.
  - Check: F: up/down, remove, cap and pools easy to find?
  - Check: D: the pass count per rule visible.
- **B3-05** · Same round
  - Do: On a non-granted row: Override… Pin in, reason; on a granted row: Pin out; on another: Move car park. Then remove one.
  - Expect: Desk overrides list with reasons, kept across simulations.
  - Check: B: is the override menu discoverable on the row?
- **B3-06** · Same round
  - Do: Publish (screenshot the confirmation), then try Edit tiers again.
  - Expect: Published; changes refused ("A published round cannot change").
  - Check: B: is the refusal shown as a clear message?
- **B3-07** · Daily round from the Inbox tile
  - Do: Simulate, read; leave publishing to the clock.
  - Expect: Same screen for a daily round.
  - Check: D: day covered and released spaces shown?

### B4 · Parking setup


- **B4-01** · http://localhost:5177/?as=desk-mobility#/setup
  - Do: Read the four car parks and pool colours.
  - Expect: 2 sites, 4 car parks, 470 spaces; pool bars; hours, walk minutes.
  - Check: D: "Pools add up to a, the car park has b" warnings?
- **B4-02** · http://localhost:5177/?as=desk-mobility#/setup
  - Do: Edit LHQ garage: occasional pool +5, reserve −5, closes 21:00. Screenshot, Save.
  - Expect: Saved; header and Occupancy reflect it.
- **B4-03** · http://localhost:5177/?as=desk-mobility#/setup
  - Do: Add car park: name, site Renens, address search, kind Rented, 20 spaces, one yearly pool.
  - Expect: New card; it can be added to an offer in B5.
  - Check: F: if the swisstopo search is unreachable, is the fallback (drag the pin) clear?

### B5 · Offers and eligibility


- **B5-01** · http://localhost:5177/?as=desk-mobility#/offers/yearly-permit
  - Do: Read every section.
  - Expect: Kind, process, sites, car parks, eligibility with "n employees · e eligible", form fields, documents, price and calendar, exclusivity, texts FR/EN/DE/IT.
  - Check: I: "The tiers of this offer are edited on its round": link present?
- **B5-02** · http://localhost:5177/?as=desk-mobility#/offers/occasional
  - Do: Change the day price to 9, quota to 6 days. Save.
  - Expect: Employee Book screen shows CHF 9 and the new quota.
- **B5-03** · http://localhost:5177/?as=desk-mobility#/offers
  - Do: New offer: "Night shift parking", desk review, LHQ garage, eligibility shift work = yes, document shift schedule. Save, open to employees.
  - Expect: Visible as eligible to shift workers only; a request lands in the inbox as Desk review.
  - Check: D: eligible count updates as rules change.
- **B5-04** · http://localhost:5177/?as=desk-mobility#/offers/visitor
  - Do: Switch "Open to employees" off, Save; check the employee app; switch it back on.
  - Expect: Offer disappears then returns.

### B6 · Employees: upload and address fixing


- **B6-01** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Read steps, geocoding quality, segments, staff table; search "Favre"; filter by site and quality; page.
  - Expect: Counts per quality and segment; table with PT/car ratio and holdings.
  - Check: F: can the desk open one employee (grants, requests)? Note if no detail exists.
- **B6-02** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Upload new list: paste the sample CSV below, check the guessed mapping, Check only, then Upload and geocode.
  - Expect: Line errors, then "3 rows · n added · n updated"; the bad address goes to Addresses to fix.
  - Check: I: mapping understandable? saved for next time?
  - CSV:
```
id;first_name;last_name;site;department;address;postcode;town;contract_pct
E-9001;Paul;Test;lausanne-hq;R&D;Avenue de la Gare 10;1003;Lausanne;100
E-9002;Rita;Test;renens;Sales;Rue du Simplon 5;1020;Renens;80
E-9003;Hugo;Test;lausanne-hq;IT;Chemin inconnu 99;1099;Nulle-Part;100
```
- **B6-03** · http://localhost:5177/?as=desk-mobility#/employees
  - Do: Addresses to fix: Fix on map for one row; search, drag the pin, Save location.
  - Expect: Row leaves the list; "the commute is computed again".
  - Check: D: does the new commute show (PT/car ratio) right after?

### B7–B11 · Occupancy, finance, insights, modal split, exports


- **B7-01** · http://localhost:5177/?as=desk-mobility#/occupancy
  - Do: Per pool and day or half day grid; change week; today’s gate list; search by plate; export access CSV.
  - Expect: Granted, booked, released, free per cell; gate list with why (reduced mobility, visitor, booking, carpool, permit).
  - Check: D: CSV columns, accents, times local.
- **B8-01** · http://localhost:5177/?as=desk-mobility#/finance
  - Do: Read revenue and cost by month and cost centre; open What if: 20 fewer spaces, price +10, subsidy 60%; payroll CSV for December.
  - Expect: What-if shows the change in CHF and who is affected.
  - Check: I: is the what-if result clearly a simulation?
- **B9-01** · http://localhost:5177/?as=desk-mobility#/insights
  - Do: Lausanne HQ then Renens; switch layers; open each finder (bad PT, carpool crews, shuttle); Save one finder as a tier rule.
  - Expect: Map cells, reach shares, finders with counts; saved rule appears in the tier editor and offer rules.
  - Check: F: where does the saved finder show up?
- **B10-01** · http://localhost:5177/?as=desk-mobility#/modal-split
  - Do: Read allocated vs modelled vs declared, gap, survey coverage; export Scope 3 CSV for 2026.
  - Expect: Labels translated (not raw keys); CSV rows per mode with km and CO2.
  - Check: Known: XLSX export not built yet.
- **B11-01** · All CSVs from B7, B8, B10
  - Do: Open each in a spreadsheet.
  - Expect: Separator, UTF-8 accents (é, ü), dates ISO, times local.

## Part C · across both apps


- **C-01** · Every employee screen
  - Do: List every place another employee is named.
  - Expect: Only carpool partners the person chose. No names on waitlists, releases, gate info.
  - Check: Privacy rule from Cyprien: employees never see other employees unless opted in.
- **C-02** · Both apps
  - Do: Switch language to FR, DE, IT on Home, Offers, Inbox, A2, Rounds.
  - Expect: No raw keys (d.xxx, m.xxx); API sentences translated.
  - Check: Inbox why/standing and decision sentences come from the API in English or French only.
- **C-03** · Employee app at 390 × 844, desk at 1280 and 1024
  - Do: Resize and redo Home, Book, Inbox, A2.
  - Expect: Nothing cut; tables scroll; buttons reachable.
- **C-04** · Both apps with ?mock=1
  - Do: Open Inbox and Home in mock mode.
  - Expect: Mock banner; same screens with fixture data.
  - Check: Note any screen that breaks only in mock.

## Known gaps from the code

- **Carpool partner cannot confirm**: No screen shows a partner the requests that name them, and no route lists them; only POST /api/me/requests/:id/confirm-carpool exists, called by nothing in the employee app. (apps/parking-api/src/routes/me.ts:300, apps/parking-me/src/screens/)
- **The decision card ignores the step**: A2 shows Grant, Refuse, Waitlist, Ask for a document for every inbox reason. Proof inside a round: Grant gives a permit outside the round. Spot check: Grant on an already granted subsidy means "receipt OK". Address: nothing to grant, the fix is elsewhere. Partner: Grant marks the partners confirmed for them. (apps/parking-desk/src/screens/RequestDetail.tsx DecisionCard; apps/parking-api/src/routes/desk.ts deskGrant)
- **Proofs cannot be opened**: Only file names are stored ("the demo store keeps no files"); the desk sees a name and a "to check" pill. (apps/parking-me/src/lib/offers.ts RequestForm.proofs)
- **Waitlisting marks proofs as valid**: Any decision other than refuse sets ok on unchecked proofs, Waitlist included. (apps/parking-api/src/routes/desk.ts decide)
- **The request itself is hard to see on A2**: Days, part and period sit inside the Employee card; no quota used/limit, no occupancy of the days, no subsidy amount; the commute table leads even for a bike invoice. (RequestDetail.tsx)
- **"Other requests" is a bare list**: Offer name, status and date only, no dates asked, outcome sentence or reason. (RequestDetail.tsx History)
- **Inbox texts are not translated**: "Why" and "Standing" are English strings built by the API. (apps/parking-api/src/routes/desk.ts why(), standing())
- **Address item that cannot be fixed**: Seed request R-01030 (Jonas, E-0018) says "matched only to the locality" but his address quality is exact, so he is not in "Addresses to fix"; A2 has no link to the fix. (data/demo/seed.json; routes/employees.ts geocode/queue)
- **Seed quota request on a Saturday**: R-01033 asks for 10, 11 and 12 Dec; 12 Dec 2026 is a Saturday. (data/demo/seed.json)
- **No shift booking, no half-day release in the UI**: Book offers Full, Morning, Afternoon; releases are always sent as full days. The API supports shift and half-day releases. (apps/parking-me/src/screens/Book.tsx:98, :115)
- **Pending day not shown on Home**: Home has no "requested" state for a day waiting for the round. (contract CalendarDay / HomeDay)
- **Visitor bookings vanish for the host**: The calendar filters visitor bookings out; no other place lists them for the employee. (routes/me.ts calendar (mine filter))
- **Appeal has no attachment and no confirm**: The appeal form sends text only (API takes proofs); Cancel has no confirmation step. (apps/parking-me/src/screens/Requests.tsx)
- **Late yearly requests**: Asked after the window, they join the waitlist with no tier; check whether the round screen shows them. (routes/me.ts createRequest)
- **Persona stories out of date**: README towns differ from recorded data (Ines St-Légier, Sofia Poliez-Pittet, Marco Chavannes, Nina Renens). (packages/parking/src/contract/README.md)
- **Demo controls only on the desk**: Clock and reset live in the desk menu; the employee app has none. Scope 3 export is CSV only. (apps/parking-desk/src/App.tsx Clock)

## results.json

{ "run","commit","dataSource","startedAt","steps":[{"id","result","D","F","I","B","note","shots":[]}],"top5":[] }