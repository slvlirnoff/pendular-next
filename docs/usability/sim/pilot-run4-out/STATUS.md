Run 4 started 2026-12-13T03:56Z on claude/project-thread-c96y7w at 34fd92ad (run 3 fixes + cloud fixes + training-note filter).
Finished 2026-12-13 (~1 h 45 wall clock). Director: "Done: 175 turns, $31.53." It stopped because the clock reached the end, not the budget.

- Demo time: Fri 11 Dec 08:00 → Fri 18 Dec 18:00 (last turn Fri 18 Dec 18:00, so the clock reached the end)
- Config: `config.json` (copy of pilot.json): start/end moved, budgetUsd 40, Claire and Marc on Opus, everyone else on Sonnet (Martin moved from Opus to Sonnet), training morning for claire, martin, marc, nadia (20 actions each)
- Events: the 11 events dated before Fri 08:00 could not fire. Six that still made sense were moved to Friday: Costa resignation (Martin 09:00), Zoe scratch (Marc 08:30), Bern pool car (Marc 10:30), Romont visit (Daniel 12:15), Peugeot in the garage (Nadia 08:00), Léo's text (Sofia 19:45). These were dropped: Claire's 9 and 10 Dec items, Ines's day off, Camille's "tomorrow 06:00", and Nadia's Skoda visitor.
- Preflight: coherence check passed; dry run passed preflight for all 8 actors (296/87/250/143/34/32/27/37 refs)
- Turns: 175 actor turns + 4 training turns (turns.jsonl has 179 lines) · 17 live calls (calls.jsonl)
- Cost: $31.53 in total ($30.32 in turns, about $1.21 in calls)

| actor | model | turns | training | steps | cost |
|---|---|---|---|---|---|
| nadia | sonnet-5-5 | 12 | 1 | 30 | $0.44 |
| martin | sonnet-5-5 | 19 | 1 | 75 | $0.95 |
| marc | opus-5-5 | 27 | 1 | 108 | $5.17 |
| claire | opus-5-5 | 47 | 1 | 402 | $20.47 |
| others | sonnet-5-5 | 56 | 0 | 101 | $3.05 |
| daniel | sonnet-5-5 | 4 | 0 | 8 | $0.06 |
| sofia | sonnet-5-5 | 3 | 0 | 7 | $0.04 |
| camille | sonnet-5-5 | 3 | 0 | 8 | $0.05 |
| ines | sonnet-5-5 | 4 | 0 | 10 | $0.08 |


Felt scores: 14 × 2, 77 × 3, 28 × 4.

What broke (harness):
- Nothing crashed. The browser server and API ran the whole run. The api.log SIGTERM is the normal teardown at the end.
- Nadia's plate search "timed out twice" on Mon 14 Dec 07:30, and Claire once had a click on a person's name time out. Failed browser commands are not logged in actions.jsonl, so I cannot tell a slow tool from a stale ref.
- "Everyone else", playing Pendular support, kept Claire in a ticket loop from Thu 17 to Fri 18 Dec. It acknowledged, asked for screenshots and gave no date, so about 15 of Claire's turns ($6–7) went on that.
- Demo data contradiction: seed.ts (T8 story, AC-0001) has Ines (E-0001) asking to move to Rue de Bourg 27 effective Mon 14 Dec, but her actor card knows nothing of a move. Claire accepted it, Ines's 2027 permit was refused, and Ines then said "I never moved". check-coherence.mjs does not catch this.
- The Zoe trip log stops at 8 Dec (the demo fleet trips end before the run's dates), so the damage reports were tied to Jonas Weber's 8 Dec trip.
