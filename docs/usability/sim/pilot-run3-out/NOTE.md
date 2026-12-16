# Pilot run 3 (12–13 Dec 2026, 23:09–00:05 UTC): round 2 harness (training, everyone else, live calls, tool e-mails)

229 turns + 27 live calls, **$40.32** (the `budgetUsd` cap of $40 stopped the run), ~55 min of wall time, no failed
turns, no harness crash. Demo clock Wed 9 Dec 10:00 → Mon 14 Dec 17:30 (the round runs on Tue 15 Dec 06:00, so the
results day was not reached). Training morning before: Claire, Martin, Marc, Nadia ($3.27), state restored, memory/*.md kept.

What used the budget: Claire (Opus) 52 turns, $18.74; Marc (Opus) 44, $11.21; everyone else (Sonnet) 64, $3.49;
Martin 16, $2.56; Nadia 41, $1.79; calls $2.08; employees (Ines 4, Daniel 7, Sofia 3, Camille 2) $0.45.
Claire's evening turns are mostly reading support e-mails (1 step, ~$0.05); her expensive turns are the address
fights (16–18 steps, $0.6–0.7). Nadia still loops on "I keep putting off the walk to the space" (~10 near-identical
turns on Fri) even with the re-check cap.
FRICTION: missing feature 88, had to call 45, none 41, confusing words 30, wrong result 22, told nobody 21, broken 15.
FELT: 2 ×25, 3 ×118, 4 ×22.

Calls (calls.jsonl): 27, most 2–3 lines (Marc↔Nadia, Claire↔Nadia, Marc→Renault Prilly, Claire→Daniel); 3 went to
voicemail. The first one is the best: Claire calls Daniel with the wrong reason ("audit", "EV charger"), he corrects
her, and the wrong "audit" wording in the tool's e-mail then drives a day of Daniel/Claire/support turns.

Everyone else highlights: Sofia's carpool invitation e-mail reached everyone else, who opened Léo Barbey's (E-0006)
app, confirmed the invitation, and Sofia saw it confirmed (the full loop). Opened Marta Pereira's (E-0020) app to
look for the address field (none found). Checked three "Inès Mottier"s to find the one with the Zoe booking.
As Valérie Girard (E-0408) found that "Faire ma demande" offers no 2027 annual permit; Claire then saw the zeros in the
round table. Mass mailings capped as designed (121 and 127 daily-round e-mails not passed on).

Harness problems to fix before run 4 (none stopped the run):
- **Everyone else plays supplier support and IT with powers they don't have.** "Pendular support" repeatedly wrote
  "we fixed it on our side" (car type, Gratta-Paille 23, Marta's address) while nothing changed in the data, so Claire
  spent Thu–Mon distrusting her screen. The IT helpdesk invented an audit log and a sign-in "from an unknown device"
  on Jonas Weber's account, turning the seeded Corolla off-service entry into a security incident for Marc.
  others.md should say: support only acknowledges, logs and explains what the tool does; it never changes data,
  never invents logs or incidents.
- A CONTACT line with quoted text was parsed as a callee name (12-11 10:00, "Rue seulement", …).
- "tool e-mails to E-0639, E-0639": the same recipient listed twice.
- Nadia's self-planned re-checks still too frequent when the task is off-tool (walk to a space).

Tool findings worth a look (from DIARY/FELT; some may stem from the support fiction above):
- A decision's reason can't be edited after saving (the wrong word stays in the employee's e-mail).
- Address search ignores the typed house number and pre-selects another; Gratta-Paille offers only 1–8; save buttons
  in "Vérifier l'adresse" go grey after picking the right address; a page still says "À vérifier" after a decision.
- The address deadline the tool sets falls after the round it is for.
- Employees apparently can't submit a 2027 permit request from "Faire ma demande" (Valérie Girard), and the
  pre-publish check says "nothing to fix" while one request is left out of the round.
- Request close date does not save the first time, with no warning.
- Vehicle type locked after creation in the employee app (Daniel), then the dropdown worked later.
- Fleet: no "created by" on off-service/repair entries; trip lists don't say which homonym (two Jonas Weber);
  "Réserver pour quelqu'un" books one day at a time and can't pin a car (3-day trip = 3 bookings).
- Carpool: the driver can't see whether the partner received the invitation; "Relancer" shows no confirmation.
- Reception: the tool doesn't show who is in which space; nothing on a visitor typed at the gate by someone else.
- HR Salaires: a figure in brackets in "Motif" is a day count read as CHF.
