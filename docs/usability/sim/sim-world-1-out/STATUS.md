Run sim-world-1 started 2026-12-14 ~01:25 CET in ~/code/pendular-sim on branch sim-world-1 = claude/project-thread-c96y7w at 95c96e87. It is the first run from the world state: the API starts from data/demo/world/state.json.gz, the year run with the coherence fixes of e8f9b268. Pendular support was answered by an Opus `claude -p` session in the repository; the clock waits during a ticket, and the fixes are real.

It finished 2026-12-14 ~02:40 CET in one start, with no crash and no resume. Director: "Done: 184 turns, $33.71." It stopped because the clock reached the end (Fri 18 Dec 18:00), not the budget.

Before the start: an orphaned run-5 `browser-server.mjs` (12 h old) still held port 8799, so I stopped it. I moved the run-5 `pilot-out/` aside to `pilot-out.run5-leftover-20261214/`, untracked in ~/code/pendular-sim.

- Demo time: Wed 9 Dec 08:00 → Fri 18 Dec 18:00. The last turn was Claire at Fri 18 Dec 16:30.
- Config: `config.json` (= sim-world-1.json): budget $50, maxTurns 320, parallel 4, Claire and Marc on Opus, everyone else on Sonnet, support on Opus (maxTurns 80, 40 min), and a training morning for claire, martin, marc and nadia (20 actions each).
- Cast: 4 desk staff (Claire mobility, Martin HR, Marc fleet, Nadia reception). There are 5 employees taken from the year run's people (`actors-world/`): Ines E-0001, Léa E-0002, Camille E-0004, Sofia E-0005, and Thomas E-0697, who books facilities contractors. "Everyone else" plays the rest of the company.
- Preflight: "Cards, events and directory agree with the demo data." An end-of-day snapshot was taken every day from `sim-world-1-2026-12-09` to `-12-17`.
- Turns: 180 actor turns + 4 training turns (turns.jsonl has 188 lines) · 16 live calls (calls.jsonl) · 6 support tickets (support.jsonl) · 718 browser actions (actions.jsonl).
- Cost: **$33.71** = $27.41 in turns + $0.57 in calls + **$5.72 in support**. Pace: $15.6 by Thu 10 Dec 10:30 (43 turns), $18.1 by Fri 11 16:30, $24.9 by Wed 16 13:30.

| actor | model | turns | training | steps | cost |
|---|---|---|---|---|---|
| claire | opus-5-5 | 52 | 1 | 339 | $17.05 |
| marc | opus-5-5 | 30 | 1 | 152 | $6.31 |
| others | sonnet-5-5 | 41 | 0 | 54 | $1.55 |
| thomas | sonnet-5-5 | 21 | 0 | 82 | $0.84 |
| martin | sonnet-5-5 | 13 | 1 | 54 | $0.70 |
| nadia | sonnet-5-5 | 17 | 1 | 44 | $0.65 |
| camille | sonnet-5-5 | 3 | 0 | 10 | $0.13 |
| lea | sonnet-5-5 | 3 | 0 | 10 | $0.09 |
| ines | sonnet-5-5 | 2 | 0 | 8 | $0.06 |
| sofia | sonnet-5-5 | 2 | 0 | 3 | $0.02 |
| support (6 tickets) | opus-5-5 | – | – | – | $5.72 |
| live calls (16) | – | – | – | – | $0.57 |

Felt scores: 2 × 2, 95 × 3, 45 × 4, 1 × 5. 45 turns have no score, mostly "everyone else".

## The points from the 13 Dec review, as this run saw them

- **"Tie at cut-off" alerts:** no actor raised one, and no ticket was about ties. Claire's only remark was on the 2026 round page, where the tie line says "graine 2027" (see T-006 below).
- **Over capacity:** still seen. On Thu 10 Dec Claire wrote that "the HQ 'Occasionnel' spaces show 12 out of 10 used (+2) every day Mon–Thu this week"; she let it go ("I'll look at it if someone complains"). Either the start state still holds over-capacity occasional grants for 7–10 Dec, or the dashboard counts something else (reserve or carpool) against the 10. **This needs checking in the world state.**
- **Requests booked ahead / additional days:** none of the 4 employees booked a day ahead. Léa had 15 e-mails, "mostly waitlist or granted notices for single parking days" (position 14). Ines released her place on Mon 14 when her car broke down ("it said I get CHF 4"). The cards have no day-booking routine, so the run cannot show whether people plan their car days a week ahead.
- **Appeals with reasons:** none were made in the run. Léa, on the waiting list at position 74, read "Appeals are open until 31 Dec" and chose the public-transport subsidy route instead.
- **Daily round shift tier:** nobody looked at it.

## Support tickets

| ticket | demo time | from | question (short) | answer / fix (short) | fix commit (c96y7w → 97voev) | cost | time |
|---|---|---|---|---|---|---|---|
| T-001 | Wed 9 08:15 | marc | The ID.3 VD 512 344 shows "Service dans -10'767 km" after a service in Sept. | The counter is "next service km − odometer". The garage's km was never entered. The screens now say "overdue by N km". | b9cdf49d → 37db2438 | $0.79 | 135 s |
| T-002 | Wed 9 08:30 | claire | Uploaded proofs give "Le fichier ne s'ouvre pas (410)" (R-W28669, R-W28728). | The world state keeps file records but not their bytes, so **every** proof from the year run gave 410. They now open as the sample PDF. | a0b25dc0 → **not picked** (needs the world start-state code, which 97voev lacks) | $0.77 | 127 s |
| T-003 | Wed 9 14:00 | marc | The Zoe "Mettre hors service" form is already open, set to today, every time he comes back. | The form's address (/off) stayed in the URL, so each reload reopened it. It is now cleared once the form opens. | d9c63229 → d85d3153 | $0.56 | 104 s |
| T-004 | Wed 9 14:15 | marc | A draft off-service row only has "Annuler"; he had to type it again to apply it. | Draft rows now have "Modifier", which reopens the form filled in, to change or apply the draft. | d26bdc24 → b0307867 | $1.00 | 174 s |
| T-005 | Mon 14 16:00 | claire | After "Relancer 3 maintenant" the 1 Oct opening announcement shows as sent to 921 people on the closing day. | **Yes, it went out.** In the world year run the 2027 rounds kept the default campaign, and their 1 Oct announcement never went out while the page showed it as "Prévu". The reminder then sent it. A first save or reminder no longer sends a past announcement that never went out. Still open: saving the Campagne page sends any due step without warning. | 4039bb32 → c397070f | $1.23 | 754 s |
| T-006 | Wed 16 13:30 | claire | The published 2026 HQ round says 226 requests, but its tiers count 206. Where are the other 20? Also, the 2026 round has a 2027 address and "graine 2027". | The 20 were requests made after publication, counted but listed nowhere. The header now names them and links to them. The 2026 rounds keep the 2027 id and draw seed because the year setup re-dated a round first made for 2027. **Fix that in the year data.** | f21b823a → 9cff773c | $1.38 | 633 s |

## Top product problems seen (tool)

1. **The world year run's campaign never sent the 2027 opening announcement** (T-005). 921 HQ people would have had the announcement only on the closing day. In the real data, no one was ever told the round opened.
2. **The world state's proofs don't open** (T-002, all of them). The fix is in the sim branch only.
3. **The occasional-space dashboard shows HQ over capacity (12/10)** on Mon–Thu 7–10 Dec. Same symptom as the 13 Dec review.
4. **Year data: the 2026 rounds carry 2027 ids and "graine 2027"** (T-006 notes). A published round's waiting list also shows the list as it was at publication (36), while 48 people now wait.
5. **Results date:** Claire's dashboard and the employee pages promised 2027 results "on 15 Dec" (the run day), while the desk publishes on Thu 17 Dec. Camille and Ines checked on the 15th and 16th and saw only "En attente", then "results are late". Claire: "the dashboard keeps telling me results were promised for the 15th, and I can't change that."
6. **Incidents:** "Clore" closes an incident in one click with no reason and no confirmation (Claire, Fri 11).
7. **Fleet:** the tool can't say whether a pool car or its key is physically back (Marc ×3, Nadia ×3: "the tool doesn't cover pool cars"). The odometer and the garage's readings disagree by 13,000 km, and a done service stays "due" until a new one is entered by hand.
8. **Visitor bookings (Thomas):** the "Demander" menu link wouldn't open once, and the home "Réserver" link leads to his own parking. A booking can't be cancelled, the form resets after each booking (so a 2-day booking means typing everything twice), and nothing shows whether a contractor's van arrived.
9. **Addresses:** the waiting tab and the to-do list show different due dates for the same address check. One address save added 15 to-do rows. A dashboard row disappeared while the address was still unverified.
10. **Payroll:** "Close" is disabled with no reason given (Martin, Fri 18).
11. The gate list can't filter people with no plate, and searching an unknown plate leads nowhere (Claire, Thu 10, about the unknown Peugeot).

## Sim problems (harness and cast)

- **The employees were barely in the run:** 10 turns from 4 employees ($0.30). They have no routine and wake only on their own events and planned checks. "Everyone else" did nothing in 35 of 41 turns; when they did act, they often lacked ids or addresses ("the phone book didn't give me the ids"). The cast cannot yet show booking ahead, swaps, appeals or reserve use. Give the employee cards a weekly planning routine (book next week's car days on Sunday or Monday) and some recurring life events, and seed "others" with concrete ids.
- **Martin's 09:30 turn on Wed 9 had no browser** ("The browser tool wasn't available", 2 steps). It worked again at 10:00. 4 actors were woken in parallel at 09:30; probably the same flake as Nadia's training in run 5.
- **Claire costs half the run** (52 turns, $17.05 on Opus), and many of her turns are "nothing to do" checks at $0.13–0.17. Her routine has 3 looks a day.
- **The world state lacks proof bytes, campaign sends and correct 2026 round ids.** These are data-coherence gaps in the year run (T-002, T-005 and T-006 above). They come from the start state, not from the actors.
- The support reply parsing looked complete this time: no "cut off" follow-ups, and `fixed` is filled in support.jsonl.

## Commits

On claude/project-thread-97voev, cherry-picked with `-x` in order:

- b9cdf49d → 37db2438 a service past its km reads "overdue by N km" (T-001)
- d9c63229 → d85d3153 a vehicle form opened from a link no longer reopens on every reload (T-003)
- d26bdc24 → b0307867 a draft off-service row has Change (T-004)
- 4039bb32 → c397070f a reminder or first save no longer sends a past, never-sent announcement (T-005)
- f21b823a → 9cff773c a published round's header names the requests made after publication (T-006)

a0b25dc0 (T-002) conflicts in apps/parking-api/src/service.ts: it builds on the world start-state loader (STARTS, `opts.startState`), which 97voev does not have. I skipped it. It is on the local sim-world-1 branch in ~/code/pendular-sim (not pushed).

After the picks, typecheck passes for packages/parking, apps/parking-api, parking-desk and parking-me. The tests the picks touched pass: after-publish, fleet-desk-f5 and notify-p5 (32 tests), and the 3 parking-desk sim-world-1 tests (6 tests). I did not run the full suite.

## Files

`turns.jsonl`, `diaries/`, `memory/`, `state.json`, `calls.jsonl`, `support.jsonl`, `world.log` and `config.json` are the director output. `actions.jsonl` and `shots/` come from the browser. `logs/` holds the director, api, desk, me and browser logs. The `*.log` files were added with `-f`, because `.gitignore` has `*.log`.
