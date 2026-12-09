// Pendular usability scenario: data for the page and the markdown copy.
const D = (h = 'inbox', as = 'desk-mobility') => `http://localhost:5177/?as=${as}#/${h}`;
const E = (id, h = 'home') => `http://localhost:5178/?as=${id}#/${h}`;

export const parts = [
  {
    id: 'S', title: 'Setup, before every part',
    intro: 'Run once before part A, and the reset again before parts B and C. Parts build on each other only inside a part.',
    steps: [
      { id: 'S-01', who: 'Terminal on WSL, /home/cyprien/code/pendular-next', act: 'git fetch && git checkout parking/main && git pull; pnpm install; pnpm dev:parking. Do not run pnpm demo:synth: it would replace the recorded data of PR 12.', exp: 'API on :8789, desk on :5177, employee app on :5178. GET http://localhost:8789/api/health answers with the store and data source.', chk: ['Note the commit hash and the data source the health route reports, in the report header.'] },
      { id: 'S-02', who: `Desk, ${D()}`, act: 'In the left menu footer press Reset demo. Read the clock line.', exp: 'Clock shows Wed 9 Dec 2026, morning. Inbox lists 10 items: Marco (proof), Camille (appeal), Jonas (address), Sofia (partner), Nina (proof), Daniel (quota), Anne, and two more PT spot checks.', chk: ['D: is the demo date obvious on both apps? The employee app has no clock: note it.', 'Record the inbox count and each row, so later parts can tell what changed.'] },
      { id: 'S-03', who: 'Both apps', act: 'Open the employee app as E-0001 with the URL, then switch person with the persona menu. In the desk, switch to desk-hr and back.', exp: 'The ?as= value wins on load; the menu switches without reload; desk-hr and desk-finance are read only.', chk: ['F: can a tester tell who they are on each screen?'] },
      { id: 'S-04', who: 'Both apps', act: 'Time check, keep it in mind for every step: recorded Paths and Pareto times are stored in UTC (Z). In December Lausanne is UTC+1.', exp: 'Every time on screen is local: a leg stored 06:12Z shows 07:12. Shift and round times (06:00, 15:00) are local.', chk: ['Flag any time that is one hour off, with the screen and the stored value if you can see it in the network tab.'] },
    ],
  },
  {
    id: 'A', title: 'Part A · each request type, end to end',
    intro: 'Employee asks, waits, the desk decides or a round runs, the employee reads the outcome, appeals, the desk reviews the appeal. Alternate the two apps as written.',
    groups: [
      { title: 'A1 · Yearly permit: late request, round, appeal', steps: [
        { id: 'A1-01', who: `Any employee whose Offers list shows Yearly permit as Eligible, e.g. one of the 12 non-persona names in the menu. ${E('E-0009', 'offers')}`, act: 'Open Offers, then Yearly permit. Read the whole card.', exp: 'Description, price per car park, "requests close 31 Oct, the round runs 15 Nov", the exclusivity note (one of permit, PT subsidy, budget).', chk: ['D: does the card say the window is closed and that asking now puts you at the end of the waitlist?', 'I: is "Allocation round" explained in words a commuter understands?'] },
        { id: 'A1-02', who: 'Same employee', act: 'Ask for it: car park, plate VD 123456, 1 dependant, tick "I understand". Screenshot the filled form, then Send.', exp: 'Confirmation; the request is waitlisted at once with "The round has run: you are number N on the waitlist."', chk: ['B: does the send button say what will happen?', 'D: is the rank shown on the confirmation, or only later?'] },
        { id: 'A1-03', who: `Same employee, ${E('E-0009', 'requests')}`, act: 'Open Requests.', exp: 'Card: Waitlist, the sentence with the rank, "Other ways that work for you" chips, Appeal and Cancel buttons.', chk: ['I: is it clear what happens next and when (a permit coming back)?', 'F: do the chips lead to the right offer pages?'] },
        { id: 'A1-04', who: `Desk, ${D('rounds/round-yearly-2027-lhq')}`, act: 'Open the yearly 2027 round. Look for the request made in A1-02.', exp: 'The round is "Draft, not published" with tiers, cut-offs and a waitlist.', chk: ['D: can the desk see the late request anywhere (waitlist end, a "late" list)? If not, note it.'] },
        { id: 'A1-05', who: 'Desk, same round', act: 'Simulate with the capacity shown, then Publish results, screenshot the confirmation line, then "Yes, publish".', exp: '"Publish N permits and send the decisions?" then status Published; the Inbox yearly tile shows granted and waitlisted counts.', chk: ['B: does Publish say who gets told, and that it cannot be undone?', 'D: are the numbers on the confirmation the same as in the tier table?'] },
        { id: 'A1-06', who: `Léa Favre, ${E('E-0002', 'requests')}`, act: 'Read the 2027 permit card.', exp: 'Waitlisted with her rank, the tier sentence, score parts if any, next best options (PT subsidy should be one: she can switch).', chk: ['I: would Léa understand why she was not granted and what she can do?', 'Privacy: no other employee is named.'] },
        { id: 'A1-07', who: 'Léa', act: 'Appeal: type "I now drop my child at the crèche in Morges at 07:30 and PT takes 70 min." Screenshot, then Send the appeal.', exp: 'Banner "Appeal sent … the desk answers within 5 working days"; status Desk check; no second Appeal button.', chk: ['I: is the appeal box explained (what helps, attach a proof)? There is no file upload on the appeal form: note it.'] },
        { id: 'A1-08', who: `Desk, ${D()}`, act: 'Find Léa in the inbox (Appeals filter), press Review.', exp: 'A2 page: appeal text, commute evidence, Pareto, Paths, placement (tier, rank, cut-off), history.', chk: ['D: does the page say what is being decided (an appeal against rank N in tier X) and how many permits are left?', 'B: what does Grant do here: a permit over capacity, from which pool? Is that shown before pressing?', 'B: the Waitlist button when she is already waitlisted: does it mean "keep"?'] },
        { id: 'A1-09', who: 'Desk', act: 'Keep her on the waitlist with a reason ("No change in tier: crèche drop-off counts in 2028 rules"). Screenshot, press Waitlist.', exp: '"Saved: waitlisted." Inbox no longer lists her.', chk: ['B: was a reason required? (only Refuse needs one)', 'Then as Léa: the reason is shown on her card.'] },
      ] },
      { title: 'A2 · Reduced mobility: proof inside a round (seeded, Marco)', steps: [
        { id: 'A2-01', who: `Marco Bianchi, ${E('E-0003', 'requests')}`, act: 'Read the 2027 permit card.', exp: 'Desk check, "the desk checks it within 5 working days".', chk: ['D: does he see which document is being checked and that his card was received?'] },
        { id: 'A2-02', who: `Desk, inbox, Marco, Review`, act: 'Read the page as an agent who must check a disability card.', exp: 'Expected design: open the card, mark it valid, the request stays in the round in tier 1 (reduced mobility).', chk: ['D: can the card be opened? (Only the file name is stored.)', 'B: there is no "Proof valid" action: Grant gives a permit now, outside the round. Is that what an agent would expect?', 'D: does the placement card say he would be in tier 1 once the proof is valid?'] },
        { id: 'A2-03', who: 'Desk', act: 'Press Grant (screenshot before). Then open the yearly round again.', exp: 'Marco granted at Lausanne HQ garage, reduced-mobility pool.', chk: ['D: did the round counts or capacity change? Note any mismatch between round and grant.'] },
      ] },
      { title: 'A3 · Early shift appeal (seeded, Camille)', steps: [
        { id: 'A3-01', who: `Desk, inbox, Camille Rochat, Review`, act: 'Read the appeal, the evidence table and the Paths card. Change the Paths date to another recorded date.', exp: 'Shift at 06:00, first PT arrival 06:41 highlighted; Paths trips listed with "too late" tags; Open in Paths link.', chk: ['Time: are Paths times local? 06:41 must not show 05:41 or 07:41.', 'D: is "arrive by" 05:45 or 06:00, and does it match her appeal text?', 'F: is the date picker clear about which dates have recorded trips?'] },
        { id: 'A3-02', who: 'Desk', act: 'Write "Granted on appeal: no PT reaches the site before your 06:00 shift." Screenshot, press "Grant, Lausanne HQ garage".', exp: 'Saved: granted; link back to the inbox.', chk: ['B: the button names the car park: is that the right one for her?'] },
        { id: 'A3-03', who: `Camille, ${E('E-0004', 'requests')}`, act: 'Read the 2027 permit card (Home only shows today and tomorrow, so the permit starting 1 Jan does not show there yet).', exp: '"Granted: Granted on appeal: …" (the sentence may read twice "Granted").', chk: ['I: the sentence reads well to her?'] },
      ] },
      { title: 'A4 · Occasional day, half day, the 15:00 round', steps: [
        { id: 'A4-01', who: `Sofia Martins, ${E('E-0005', 'book')}`, act: 'Book a day: look at Thu 10 Dec (already asked in the seed) and Fri 11 Dec.', exp: '10 Dec shows as asked or waitlist; 11 Dec bookable with spaces left; price per day; quota line.', chk: ['D: is "asked, waiting for the 15:00 round" visible on the day?', 'D: are price and quota left shown before choosing?'] },
        { id: 'A4-02', who: 'Sofia', act: 'Pick Fri 11 Dec, choose Morning. Screenshot, Save.', exp: '"Asked. The 15:00 round decides; granted days show here."', chk: ['F: is there a Shift choice? (Only Full, Morning, Afternoon exist: note it.)', 'D: half-day price shown?'] },
        { id: 'A4-03', who: `Sofia, ${E('E-0005')}`, act: 'Home: today and tomorrow cards.', exp: 'Tomorrow: no space yet, trip by bus and train, actions Book.', chk: ['D: does Home show that a request for tomorrow is pending? (known contract gap: no "requested" state)'] },
        { id: 'A4-04', who: `Desk, ${D()}`, act: 'Inbox tile "Open daily round (15:00)". Read the round, Simulate with one space fewer.', exp: 'Daily round for 10 Dec: requests vs spaces, need tiers then an open tier ranked by PT, released spaces counted.', chk: ['D: does it say which day it covers and how many spaces come from releases?', 'B: should the desk publish a daily round by hand? Note what the screen suggests.'] },
        { id: 'A4-05', who: 'Desk, nav footer', act: 'Press "Run today’s round".', exp: 'Clock 15:05, "1 round(s) ran".', chk: ['F: is it clear the button moves the clock?'] },
        { id: 'A4-06', who: `Sofia, Requests and Home`, act: 'Read the 10 Dec request.', exp: 'Granted with a space, or waitlisted with a rank and a sentence.', chk: ['I: the sentence explains the rank (tier, PT time)?', 'Home tomorrow switches to the car trip when granted.'] },
        { id: 'A4-07', who: 'Desk footer', act: 'Next working day (10 Dec 07:30), then Run today’s round.', exp: 'The 11 Dec round ran; Sofia’s morning decided.', chk: ['As Sofia: is the half day shown as morning only?'] },
        { id: 'A4-08', who: 'Sofia, Book', act: 'Cancel the granted 11 Dec morning. Screenshot before.', exp: 'Booking cancelled; next waitlisted person promoted.', chk: ['B: is cancel reachable from Home too, and does it ask for confirmation?'] },
      ] },
      { title: 'A5 · Over the monthly quota', steps: [
        { id: 'A5-01', who: `Daniel Morel, ${E('E-0019', 'book')}`, act: 'Book more days than "days left this month". Screenshot the warning, Save.', exp: '"That is more than your days left this month." Days over quota go to the desk (Quota).', chk: ['I: does he understand that the desk decides, and by when?'] },
        { id: 'A5-02', who: `Desk, inbox, Daniel (seeded, 10–12 Dec), Review`, act: 'Decide as an agent.', exp: 'Expected: the page shows his quota (used / limit) and the occupancy of those days.', chk: ['D: quota and free spaces per day shown? (not on A2 today)', 'Data: 12 Dec is a Saturday in the seed: note it.', 'B: Grant gives days over capacity: is that said?'] },
      ] },
      { title: 'A6 · Release a day', steps: [
        { id: 'A6-01', who: `Ines Bovet, ${E('E-0001')}`, act: 'Home. Today is released (seed). Tomorrow: press "Release Thu 10 Dec". Screenshot before.', exp: 'Tomorrow card: Released, "it goes to a colleague in the round", the credit (CHF 4 when rebooked).', chk: ['D: credit rule shown at the moment of releasing?'] },
        { id: 'A6-02', who: `Ines, ${E('E-0001', 'book/release')}`, act: 'Release mode: pick three days next week, then tap one again to take it back. Save.', exp: 'Count "n days released in December"; take back works before the round.', chk: ['F: half-day release is not offered (API supports it): note it.'] },
        { id: 'A6-03', who: 'Desk footer', act: 'Reset not needed. Run today’s round (if not run yet in this part).', exp: 'The 10 Dec space goes to a waiting colleague.', chk: [] },
        { id: 'A6-04', who: 'Ines, Home', act: 'Read the 10 Dec card.', exp: '"Take my space back" is gone once rebooked.', chk: ['Privacy: the colleague who took it is not named anywhere (a mockup showed a name).'] },
        { id: 'A6-05', who: `Desk, ${D('occupancy')}`, act: 'Read 10 Dec for the LHQ garage.', exp: 'Released and rebooked counts up; Inbox occupancy tile "n released and rebooked".', chk: [] },
      ] },
      { title: 'A7 · Carpool, including the partner', steps: [
        { id: 'A7-01', who: `Sofia, ${E('E-0005', 'requests')}`, act: 'Read the carpool request (seed).', exp: '"Waiting for Léo Barbey to confirm."', chk: ['D: does she know how Léo is told, and can she remind him?'] },
        { id: 'A7-02', who: `Léo Barbey, ${E('E-0006')}`, act: 'Look for the invitation on Home, Offers (Carpool space), Requests. Screenshot each.', exp: 'Expected by the spec: an invitation "Sofia asked you to carpool" with Confirm and Decline.', chk: ['Known gap: no screen and no list route for "requests where I am a partner"; only POST confirm-carpool exists. Record where Léo looked first.'] },
        { id: 'A7-03', who: 'Terminal (workaround, to test what follows)', act: 'curl -X POST -H "X-Demo-User: E-0006" http://localhost:8789/api/me/requests/R-01031/confirm-carpool', exp: 'All partners confirmed: the carpool permit is granted at once (instant process).', chk: ['As Sofia: "Léo confirmed" and the permit shows on Home and Requests.', 'As Léo: does he hold anything now? Should he?'] },
        { id: 'A7-04', who: `Luc Favre, ${E('E-0008', 'offers/carpool')}`, act: 'New carpool request: add a partner from the picker, plate, tick. Screenshot, Send.', exp: 'Waiting for the partner; desk inbox gets a Partner row.', chk: ['Privacy: the picker lists every colleague by name and department: acceptable for an opt-in feature?', 'I: "gives up" warning if Luc holds a permit.'] },
        { id: 'A7-05', who: 'Desk, inbox, Luc (Partner), Review', act: 'Decide as an agent.', exp: 'Expected: wait or remind the partner, not grant.', chk: ['B: Grant here marks the partners as confirmed for them (code): flag it.', 'D: partner status shown with ✓ / not confirmed.'] },
      ] },
      { title: 'A8 · PT subsidy, giving up the permit', steps: [
        { id: 'A8-01', who: `Léa, ${E('E-0002', 'commute')}`, act: 'My commute: compare by time, cost, CO2; read the PT subsidy line.', exp: '"With the PT subsidy your pass costs CHF X a year instead of Y"; link to the offer.', chk: ['D: numbers match Pareto? Hours per year shown?'] },
        { id: 'A8-02', who: `Léa, ${E('E-0002', 'offers/pt-subsidy')}`, act: 'Read "Before you ask". Add a receipt file, tick. Screenshot, Send.', exp: 'Gives-up list names her yearly permit (and the 2027 waitlist place); "granted at once, may be checked later".', chk: ['I: is the loss stated in plain words with dates (permit ends when)?'] },
        { id: 'A8-03', who: 'Léa, Home, Book, Requests', act: 'Check what changed.', exp: 'Tomorrow shows PT pass, not her space; calendar no longer "my space"; the 2027 request ended or cancelled.', chk: ['Note anything that still shows the permit.'] },
        { id: 'A8-04', who: `Desk, inbox, Spot-check filter (Anne Sauthier and two more)`, act: 'Review one spot check.', exp: 'Expected action: receipt valid (keep) or not valid (take back).', chk: ['B: the main button says Grant on an already granted subsidy: does that read as "receipt OK"?', 'D: can the receipt be opened? amount and period shown?'] },
        { id: 'A8-05', who: 'Desk, inbox', act: 'Pick the remaining spot checks, bulk Grant. Screenshot the bulk bar.', exp: '"n request(s): granted."', chk: ['B: bulk offers the same four actions whatever the reasons picked.'] },
      ] },
      { title: 'A9 · Bike subsidy', steps: [
        { id: 'A9-01', who: `Nina Keller, ${E('E-0007', 'requests')}`, act: 'Read the bike subsidy card (seed).', exp: 'Desk check.', chk: [] },
        { id: 'A9-02', who: `Camille, ${E('E-0004', 'offers/bike-subsidy')}`, act: 'Ask: add an invoice, Send.', exp: 'Instant or desk check; record which and the sentence.', chk: ['D: cap and "once every N years" shown before asking.'] },
        { id: 'A9-03', who: 'Desk, inbox, Nina, Review', act: 'Decide as an agent checking an invoice.', exp: 'Expected: invoice amount, date, bike or e-bike, amount to pay (capped).', chk: ['D: none of these fields exist on A2, only the file name: note what the agent would need.', 'I: the commute evidence table dominates a subsidy page: relevant?'] },
        { id: 'A9-04', who: 'Desk', act: 'Refuse without a reason, then with one.', exp: 'Refuse is disabled until a reason is written ("Write the reason first").', chk: [] },
      ] },
      { title: 'A10 · Visitor', steps: [
        { id: 'A10-01', who: `Ines, ${E('E-0001', 'offers/visitor')}`, act: 'Name "M. Dupont", day Thu 10 Dec, car park. Screenshot, "Book for the visitor".', exp: '"Space asked for M. Dupont on Thu 10 Dec."', chk: ['F: where can Ines see or cancel it afterwards? (Calendar hides visitor bookings.)'] },
        { id: 'A10-02', who: `Desk, ${D('occupancy')}`, act: 'Gate list for 10 Dec; search "Dupont"; export access CSV.', exp: '"M. Dupont · visitor of Ines Bovet" with space; CSV row.', chk: ['D: plate or arrival time asked anywhere? Reception would need them.'] },
      ] },
      { title: 'A11 · Mobility budget, monthly permit, cancel, survey', steps: [
        { id: 'A11-01', who: `Any non-holder, Offers, Mobility budget`, act: 'Read and ask.', exp: 'Instant grant; exclusivity with permit and PT subsidy stated.', chk: [] },
        { id: 'A11-02', who: 'Any employee, Offers, Monthly permit', act: 'Read the calendar line (opens on the 15th).', exp: 'Clear that requests open 15 Dec for January.', chk: ['B: is the Ask button disabled before the 15th?'] },
        { id: 'A11-03', who: 'Employee from A1-02, Requests', act: 'Cancel the waitlisted request. Screenshot before.', exp: 'Status Cancelled, no confirm step.', chk: ['B: no confirmation before cancelling: note it.'] },
        { id: 'A11-04', who: `Ines, Home, survey tile`, act: 'Answer the 4 steps, Send.', exp: 'Thanks page; desk Modal split survey coverage goes up by one.', chk: ['I: "Would you go by … if …" questions make sense for her?'] },
      ] },
    ],
  },
  {
    id: 'B', title: 'Part B · every desk action',
    intro: 'Reset first. Signed in as Claire Dubois (desk-mobility) unless stated.',
    groups: [
      { title: 'B1 · Inbox triage', steps: [
        { id: 'B1-01', who: D(), act: 'Read the four tiles and the table. Use each filter chip.', exp: 'Occupancy %, open requests (need a check, waiting for a round), next daily round, yearly round tile; chips with counts.', chk: ['D: the Request column shows only the offer name: are dates, period, car park, amount needed to triage?', 'D: "Why" and "Standing" are English-only from the API: switch to FR and check.', 'I: sort by due date clear? overdue highlighted?'] },
        { id: 'B1-02', who: D(), act: 'Tick two rows of different reasons; open each bulk action without applying.', exp: 'Bulk bar Grant, Refuse, Ask for a document, Waitlist; reason field; document select.', chk: ['B: the same actions for any mix of reasons: which make sense?'] },
      ] },
      { title: 'B2 · Request detail, one per reason', intro: 'For each row: open Review, screenshot the whole page, then answer the table on what the agent must do versus what the page offers.', steps: [
        { id: 'B2-01', who: 'Proof to check: Marco (disability card)', act: 'Read, do not decide.', exp: 'Agent task: open the card, mark valid or ask again.', chk: ['Offered: Grant, Refuse, Waitlist, Ask for a document. Is there a way to say "proof OK" without granting?'] },
        { id: 'B2-02', who: 'Appeal: Camille', act: 'Read, do not decide.', exp: 'Agent task: uphold or reject with a reason.', chk: ['Is "Uphold" = Grant obvious? Capacity left shown?'] },
        { id: 'B2-03', who: 'Address: Jonas Weber (E-0018)', act: 'Read, then look for a way to fix the address.', exp: 'Agent task: fix the address in Employees, then the request goes on.', chk: ['F: no link to the address fix; Jonas is not in "Addresses to fix" (his data quality is exact while the why text says locality).', 'B: Grant here makes no sense.'] },
        { id: 'B2-04', who: 'Partner: Sofia', act: 'Read.', exp: 'Agent task: wait or remind.', chk: ['B: Grant confirms the partner for him.'] },
        { id: 'B2-05', who: 'Quota: Daniel', act: 'Read.', exp: 'Agent task: allow the extra days or refuse.', chk: ['D: quota and occupancy missing.'] },
        { id: 'B2-06', who: 'Spot check: Anne Sauthier (E-0010)', act: 'Read.', exp: 'Agent task: receipt valid or take the subsidy back.', chk: ['B: Grant label.'] },
        { id: 'B2-07', who: 'Any of the above', act: 'Scroll to History and "Other requests".', exp: 'Other requests: offer name, status, date, links.', chk: ['D: the other requests do not show what was asked (dates, period, outcome sentence): is it enough?'] },
        { id: 'B2-08', who: `Same page as desk-hr, then desk-finance`, act: 'Switch user in the footer.', exp: 'Buttons disabled; note "You are signed in read only".', chk: [] },
      ] },
      { title: 'B3 · Rounds, tiers, simulate, publish, pin', steps: [
        { id: 'B3-01', who: D('rounds'), act: 'Read the round list.', exp: 'Yearly 2027 LHQ (draft) and daily rounds with status, runs, covers, spaces, requests, granted, waitlisted.', chk: [] },
        { id: 'B3-02', who: D('rounds/round-yearly-2027-lhq'), act: 'Capacity "20% fewer", Simulate; then Compare.', exp: '"Simulation shown, not saved"; diff of who gains or loses.', chk: ['D: is the diff readable (names, tier moves)?'] },
        { id: 'B3-03', who: 'Same round', act: 'Click each tier on the left; read the ranked list, cut-off, "fell from" notes, the waitlist.', exp: 'Need tiers grant all; open tier ranked by PT time / ratio.', chk: ['I: does a manager understand why rank 31 is out?'] },
        { id: 'B3-04', who: 'Same round', act: 'Edit tiers: add a tier "Night shift" (who: shift work = yes), rank by home km, cap 5 spaces, move it to second. Screenshot, "Simulate with these tiers", then Save tiers.', exp: 'Rules builder with live "n pass" count; simulation reflects the new tier.', chk: ['F: up/down, remove, cap and pools easy to find?', 'D: the pass count per rule visible.'] },
        { id: 'B3-05', who: 'Same round', act: 'On a non-granted row: Override… Pin in, reason; on a granted row: Pin out; on another: Move car park. Then remove one.', exp: 'Desk overrides list with reasons, kept across simulations.', chk: ['B: is the override menu discoverable on the row?'] },
        { id: 'B3-06', who: 'Same round', act: 'Publish (screenshot the confirmation), then try Edit tiers again.', exp: 'Published; changes refused ("A published round cannot change").', chk: ['B: is the refusal shown as a clear message?'] },
        { id: 'B3-07', who: 'Daily round from the Inbox tile', act: 'Simulate, read; leave publishing to the clock.', exp: 'Same screen for a daily round.', chk: ['D: day covered and released spaces shown?'] },
      ] },
      { title: 'B4 · Parking setup', steps: [
        { id: 'B4-01', who: D('setup'), act: 'Read the four car parks and pool colours.', exp: '2 sites, 4 car parks, 470 spaces; pool bars; hours, walk minutes.', chk: ['D: "Pools add up to a, the car park has b" warnings?'] },
        { id: 'B4-02', who: D('setup'), act: 'Edit LHQ garage: occasional pool +5, reserve −5, closes 21:00. Screenshot, Save.', exp: 'Saved; header and Occupancy reflect it.', chk: [] },
        { id: 'B4-03', who: D('setup'), act: 'Add car park: name, site Renens, address search, kind Rented, 20 spaces, one yearly pool.', exp: 'New card; it can be added to an offer in B5.', chk: ['F: if the swisstopo search is unreachable, is the fallback (drag the pin) clear?'] },
      ] },
      { title: 'B5 · Offers and eligibility', steps: [
        { id: 'B5-01', who: D('offers/yearly-permit'), act: 'Read every section.', exp: 'Kind, process, sites, car parks, eligibility with "n employees · e eligible", form fields, documents, price and calendar, exclusivity, texts FR/EN/DE/IT.', chk: ['I: "The tiers of this offer are edited on its round": link present?'] },
        { id: 'B5-02', who: D('offers/occasional'), act: 'Change the day price to 9, quota to 6 days. Save.', exp: 'Employee Book screen shows CHF 9 and the new quota.', chk: [] },
        { id: 'B5-03', who: D('offers'), act: 'New offer: "Night shift parking", desk review, LHQ garage, eligibility shift work = yes, document shift schedule. Save, open to employees.', exp: 'Visible as eligible to shift workers only; a request lands in the inbox as Desk review.', chk: ['D: eligible count updates as rules change.'] },
        { id: 'B5-04', who: D('offers/visitor'), act: 'Switch "Open to employees" off, Save; check the employee app; switch it back on.', exp: 'Offer disappears then returns.', chk: [] },
      ] },
      { title: 'B6 · Employees: upload and address fixing', steps: [
        { id: 'B6-01', who: D('employees'), act: 'Read steps, geocoding quality, segments, staff table; search "Favre"; filter by site and quality; page.', exp: 'Counts per quality and segment; table with PT/car ratio and holdings.', chk: ['F: can the desk open one employee (grants, requests)? Note if no detail exists.'] },
        { id: 'B6-02', who: D('employees'), act: 'Upload new list: paste the sample CSV below, check the guessed mapping, Check only, then Upload and geocode.', exp: 'Line errors, then "3 rows · n added · n updated"; the bad address goes to Addresses to fix.', chk: ['I: mapping understandable? saved for next time?'], csv: 'id;first_name;last_name;site;department;address;postcode;town;contract_pct\nE-9001;Paul;Test;lausanne-hq;R&D;Avenue de la Gare 10;1003;Lausanne;100\nE-9002;Rita;Test;renens;Sales;Rue du Simplon 5;1020;Renens;80\nE-9003;Hugo;Test;lausanne-hq;IT;Chemin inconnu 99;1099;Nulle-Part;100' },
        { id: 'B6-03', who: D('employees'), act: 'Addresses to fix: Fix on map for one row; search, drag the pin, Save location.', exp: 'Row leaves the list; "the commute is computed again".', chk: ['D: does the new commute show (PT/car ratio) right after?'] },
      ] },
      { title: 'B7–B11 · Occupancy, finance, insights, modal split, exports', steps: [
        { id: 'B7-01', who: D('occupancy'), act: 'Per pool and day or half day grid; change week; today’s gate list; search by plate; export access CSV.', exp: 'Granted, booked, released, free per cell; gate list with why (reduced mobility, visitor, booking, carpool, permit).', chk: ['D: CSV columns, accents, times local.'] },
        { id: 'B8-01', who: D('finance'), act: 'Read revenue and cost by month and cost centre; open What if: 20 fewer spaces, price +10, subsidy 60%; payroll CSV for December.', exp: 'What-if shows the change in CHF and who is affected.', chk: ['I: is the what-if result clearly a simulation?'] },
        { id: 'B9-01', who: D('insights'), act: 'Lausanne HQ then Renens; switch layers; open each finder (bad PT, carpool crews, shuttle); Save one finder as a tier rule.', exp: 'Map cells, reach shares, finders with counts; saved rule appears in the tier editor and offer rules.', chk: ['F: where does the saved finder show up?'] },
        { id: 'B10-01', who: D('modal-split'), act: 'Read allocated vs modelled vs declared, gap, survey coverage; export Scope 3 CSV for 2026.', exp: 'Labels translated (not raw keys); CSV rows per mode with km and CO2.', chk: ['Known: XLSX export not built yet.'] },
        { id: 'B11-01', who: 'All CSVs from B7, B8, B10', act: 'Open each in a spreadsheet.', exp: 'Separator, UTF-8 accents (é, ü), dates ISO, times local.', chk: [] },
      ] },
    ],
  },
  {
    id: 'C', title: 'Part C · across both apps',
    steps: [
      { id: 'C-01', who: 'Every employee screen', act: 'List every place another employee is named.', exp: 'Only carpool partners the person chose. No names on waitlists, releases, gate info.', chk: ['Privacy rule from Cyprien: employees never see other employees unless opted in.'] },
      { id: 'C-02', who: 'Both apps', act: 'Switch language to FR, DE, IT on Home, Offers, Inbox, A2, Rounds.', exp: 'No raw keys (d.xxx, m.xxx); API sentences translated.', chk: ['Inbox why/standing and decision sentences come from the API in English or French only.'] },
      { id: 'C-03', who: 'Employee app at 390 × 844, desk at 1280 and 1024', act: 'Resize and redo Home, Book, Inbox, A2.', exp: 'Nothing cut; tables scroll; buttons reachable.', chk: [] },
      { id: 'C-04', who: 'Both apps with ?mock=1', act: 'Open Inbox and Home in mock mode.', exp: 'Mock banner; same screens with fixture data.', chk: ['Note any screen that breaks only in mock.'] },
    ],
  },
];

export const gaps = [
  ['Carpool partner cannot confirm', 'No screen shows a partner the requests that name them, and no route lists them; only POST /api/me/requests/:id/confirm-carpool exists, called by nothing in the employee app.', 'apps/parking-api/src/routes/me.ts:300, apps/parking-me/src/screens/'],
  ['The decision card ignores the step', 'A2 shows Grant, Refuse, Waitlist, Ask for a document for every inbox reason. Proof inside a round: Grant gives a permit outside the round. Spot check: Grant on an already granted subsidy means "receipt OK". Address: nothing to grant, the fix is elsewhere. Partner: Grant marks the partners confirmed for them.', 'apps/parking-desk/src/screens/RequestDetail.tsx DecisionCard; apps/parking-api/src/routes/desk.ts deskGrant'],
  ['Proofs cannot be opened', 'Only file names are stored ("the demo store keeps no files"); the desk sees a name and a "to check" pill.', 'apps/parking-me/src/lib/offers.ts RequestForm.proofs'],
  ['Waitlisting marks proofs as valid', 'Any decision other than refuse sets ok on unchecked proofs, Waitlist included.', 'apps/parking-api/src/routes/desk.ts decide'],
  ['The request itself is hard to see on A2', 'Days, part and period sit inside the Employee card; no quota used/limit, no occupancy of the days, no subsidy amount; the commute table leads even for a bike invoice.', 'RequestDetail.tsx'],
  ['"Other requests" is a bare list', 'Offer name, status and date only, no dates asked, outcome sentence or reason.', 'RequestDetail.tsx History'],
  ['Inbox texts are not translated', '"Why" and "Standing" are English strings built by the API.', 'apps/parking-api/src/routes/desk.ts why(), standing()'],
  ['Address item that cannot be fixed', 'Seed request R-01030 (Jonas, E-0018) says "matched only to the locality" but his address quality is exact, so he is not in "Addresses to fix"; A2 has no link to the fix.', 'data/demo/seed.json; routes/employees.ts geocode/queue'],
  ['Seed quota request on a Saturday', 'R-01033 asks for 10, 11 and 12 Dec; 12 Dec 2026 is a Saturday.', 'data/demo/seed.json'],
  ['No shift booking, no half-day release in the UI', 'Book offers Full, Morning, Afternoon; releases are always sent as full days. The API supports shift and half-day releases.', 'apps/parking-me/src/screens/Book.tsx:98, :115'],
  ['Pending day not shown on Home', 'Home has no "requested" state for a day waiting for the round.', 'contract CalendarDay / HomeDay'],
  ['Visitor bookings vanish for the host', 'The calendar filters visitor bookings out; no other place lists them for the employee.', 'routes/me.ts calendar (mine filter)'],
  ['Appeal has no attachment and no confirm', 'The appeal form sends text only (API takes proofs); Cancel has no confirmation step.', 'apps/parking-me/src/screens/Requests.tsx'],
  ['Late yearly requests', 'Asked after the window, they join the waitlist with no tier; check whether the round screen shows them.', 'routes/me.ts createRequest'],
  ['Persona stories out of date', 'README towns differ from recorded data (Ines St-Légier, Sofia Poliez-Pittet, Marco Chavannes, Nina Renens).', 'packages/parking/src/contract/README.md'],
  ['Demo controls only on the desk', 'Clock and reset live in the desk menu; the employee app has none. Scope 3 export is CSV only.', 'apps/parking-desk/src/App.tsx Clock'],
];
