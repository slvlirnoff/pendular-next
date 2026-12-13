---
title: Mobility manager guide
role: Mobility manager
lead: For the mobility desk, who decides requests, runs the rounds and looks after the car parks.
---

## The desk

The desk opens on the **Dashboard**. The menu on the left has the Dashboard, the **Requests** and **Grants** registers, and five groups: **Parking**, **Business travel**, **People**, **Reports** and **Settings**. Groups stay open or closed as you left them.

The search box at the top finds a person by name, e-mail, employee id, plate or request number, and finds screens by name (Ctrl K). The clock at the top is the demo clock; in a live company it is the real date.

Some actions ask for a reason. The reason is shown to the person where it concerns them, and kept in the audit log.


## Dashboard

The top row shows each site today: occupancy, the gate list, the next daily round (asks and spaces) and the yearly round's state.

**To do** lists everything that needs the desk, oldest due first: documents to check, spot checks, appeals, extra-day asks, moves, addresses to check, calls to return, messages, conditions and review dates, incidents, pool vehicle tasks. Chips filter it by kind. **Waiting on employee** lists requests where the person has to act; you can remind them once every 24 hours.

Each row has the person, the subject, the reason and the due date. **Open** takes you to the request or the person.

**Address to check** rows only appear for people whose home address decides something now: an address the employee reported (from their app or an appeal), or a doubtful home (street only, town only, not found, not in the building register, PO box, abroad, on a company site) of someone with a request that reads the commute. Hundreds of doubtful homes of people who ask for nothing stay in **People** › **Employees** › **Addresses to check**. The row says what waits on the address (yearly round, a desk decision, the waitlist) and by when.

### Address panel

Every way to check or set a home address opens the same panel (dashboard row, request page, person page **Check address**, Addresses to check):

- What the employee wrote, the address on record and its level, and the matching entries of the official building register (**Use** takes one).
- A swisstopo map with house numbers, and an **Aerial** view. The grey pin is the address on record; drag the blue one or click the map.
- **See what changes** shows which rules, tiers and requests the new address would change. **Set address** saves it (it approves the employee's report when there is one). **Keep as is** refuses the report with a reason the employee reads.
- **Ask the employee** sends them a request to check their address; their answer never marks the address as checked. **Ask HR** sends HR a question; any HR user answers it in the same panel.

Employees cannot change their own address on record. Moves keep their own process (new address and date, approved by the desk). Subsidies do not change by themselves after an address is set.

## A person

Click any name to open the person page. It answers "where does this person stand": what they hold, what they asked for, their waitlist place, their commute, their payments, and their history with the desk.

- **Do for …** (with the person's name) acts on their behalf: a new request (the offer's rules apply), a booking, a release, a visitor.
- **Log a contact** notes a call or an e-mail, with files, and can turn it into a request or a call-back.
- **⋯** on a grant row (the same actions sit in the header of the grant page): change vehicle, suspend for a leave, end early, edit the terms (end, review date, condition), and move to another car park when the grant's site has another car park of its own (Renens: the surface lot and Park and Rail; Lausanne HQ has only its garage, so a Lausanne grant shows no Move).
- **Open their app** shows the employee app as they see it, read only.
- **Statement** lists what was paid and deducted, month by month.


## Deciding a request

Open a request from the Dashboard, the Requests register or the person page. The page shows the person, the offer's rules in sentences, what was checked, the documents inline, and the commute figures the rules use.

1. Check the documents. **Proof valid**, **Proof not valid** or **Ask for a document**.
2. Decide with the buttons the request offers: grant, refuse, waitlist, allow or refuse extra days, uphold or reject an appeal.
3. Write the reason the person reads. The confirmation shows exactly what they will see.

After saving, the next item of the Dashboard opens.

**Appeals.** Upholding gives a reserve space if one is free, otherwise the first place on the waitlist (or what the offer gives, for example a subsidy). Rejecting keeps the decision.

**Messages.** On a request, **Messages** writes to the person: a question, a document to send, or an offer of another space with dates, which they accept or decline in the app. The space can be at another site, for day requests, temporary medical parking and yearly permits not yet granted; it is priced at that car park. The request then waits on the employee; a declined offer comes back to the Dashboard.


## Rounds

**Parking** › **Allocation rounds** lists yearly, monthly and daily rounds per site.

A yearly round:

1. Check the round dates (requests open, close, run, period). They follow the offer's dates; change them on the round if needed.
2. Read the tiers and the counts per tier. **Edit tiers** changes the tier policy (who comes first, in plain sentences).
3. **Simulate** ranks every request. The table shows tier, rank, score, notes (lottery ties, EV wishes, fields still to check) and the cut-off line. You can place a person by hand; the override is kept across simulations and logged.
4. **Publish…** shows the pre-publish check: open appeals, documents to check, late requests, leavers, doubtful home addresses. Clear them or publish anyway. Publishing applies the simulation on screen and tells everyone. It cannot be undone.

Daily rounds run on their own at the company's time; the page shows what they would give now, and why any space stays unused. Requests made after a round closes go to the end of the waitlist.

Publishing never touches open items: a request with a document still to check stays out of the result and is decided later, and a request you already granted outside the round stays granted. If the results date passes and the round is still a draft, the Dashboard says so. Until a late round is published, last year's holders keep their permit and fee day by day; permits published late start on the publish day.

**Campaign** on a yearly round sets the announce and reminder dates and texts, and shows who has not asked yet.


## Occupancy and closures

**Parking** › **Occupancy** shows each car park and pool per day: used, released and rebooked, free, by slot (full day, half days, shifts). **Gate list** exports the plates allowed today for the access system.

To close spaces for works: **Settings** › **Car parks**, open the car park, **Close spaces…**, set dates and spaces, then **See who is hit**. Pick a fix per person (another space, compensation, nothing), then apply. Each person is told in their language.


## Carpool

**Parking** › **Carpool** lists crews: forming, active, in grace period (driver alone), with spaces freed. A crew's permit is renewed each year while someone rides; a passenger's own permit is on leave while they ride. You can invite a group of people to opt in to carpooling; nobody sees who else was asked.


## Offers

**Settings** › **Offers** holds what employees can ask for: price, eligibility rules, documents, how it is decided, quotas, dates. Changing the price or rules of an offer in use makes a new version for new requests; current holders keep their version unless you also apply the new price to them from a date, with notice.

Rules saved from **Insights** ("Save as a rule") can be added to an offer's eligibility or a tier.


## People and e-mails

**People** › **Employees** lists the staff, their addresses and commutes, and the addresses to check. The staff upload is described in the setup guide. **People** › **E-mails** shows every e-mail sent to employees, in their language.


## Business travel

**Business travel** › **Fleet calendar**, **Business trips** and **Travel policy**: the mobility manager reads trips and claims; HR decides them. The fleet is described in the fleet manager guide.

## Reports

**Reports**: Insights, Climate report, Fleet and travel report, Finance. See the reports guide.
