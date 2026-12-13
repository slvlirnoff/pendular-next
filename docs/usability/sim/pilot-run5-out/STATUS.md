Run 5 started 2026-12-13 ~10:45 CET on claude/project-thread-c96y7w at 9aeb1547 (Pendular support answered by an Opus `claude -p` session in the repository; the clock waits; fixes are real).

Finished 2026-12-13 ~13:10 CET. Director: "Done: 161 turns, $45.20." It stopped because the clock reached the end (Fri 18 Dec 18:00), not the budget.

Three starts, read this first:
1. **First start (aborted, Fri 11 Dec 08:00 → 15:45, $8.92).** The first support ticket (T-001 from Marc, who made two Zoe bookings) was fixed (ab4da718). The fix restarted the API, and the API keeps its state in memory. The restore after the fix failed: `POST /api/demo/restore: 400 name: lower-case letters, digits and hyphens`, because the snapshot was named `support-T-001`. The snapshot before the ticket had failed in the same way, but the error was swallowed. The world fell back to the seed. The clock went back and the tool ran the 10 and 11 Dec daily rounds again. I stopped the run, made the snapshot name lower case and logged a failed snapshot (50458ae5, harness only), and started again from scratch. ab4da718 stayed in the code, so the second start began with that fix in. Its director log and support line are in `logs/aborted-start-*`.
2. **Second start (Fri 11 08:00 → Fri 18 08:45, $40.46).** It was stopped by the 2-hour limit of my background shell, not by the director.
3. **Resume (`--resume`, Fri 18 08:45 → 18:00).** The director restored the end-of-Thursday snapshot (`pilot-run5-2026-12-17`) and went on from turn 141. Friday's three morning turns (Nadia 07:30, Marc 08:15, everyone else 08:30) only looked; nobody saved anything. So nothing the actors did was lost, but Marc's 08:15 phone call to Renault Prilly is in calls.jsonl and is not in the API state. The resume overwrote api.log, desk.log, me.log and browser.log. director.log was appended to, so it covers the second start and the resume.

- Demo time: Fri 11 Dec 08:00 → Fri 18 Dec 18:00. The last turn was Fri 18 Dec 18:00, so the clock reached the end.
- Config: `config.json` (= pilot-run5.json): budget $50, Claire and Marc on Opus, everyone else on Sonnet, support on Opus (maxTurns 80, 40 min), and a training morning for claire, martin, marc and nadia (20 actions each).
- Preflight: the coherence check passed, and the dry run passed preflight for all 8 actors (296/87/250/143/34/32/27/37 refs, 55 wakes).
- Turns: 157 actor turns + 4 training turns (turns.jsonl has 165 lines, n 0..161) · 18 live calls (calls.jsonl) · 12 support tickets (support.jsonl) · 676 browser actions.
- Cost (second start + resume): **$45.20** = $28.16 in turns + $1.44 in calls + **$15.59 in support**. With the aborted first start: about **$54.10** in all.

| actor | model | turns | training | steps | cost |
|---|---|---|---|---|---|
| claire | opus-5-5 | 49 | 1 | 354 | $18.14 |
| marc | opus-5-5 | 28 | 1 | 148 | $6.99 |
| others | sonnet-5-5 | 38 | 0 | 73 | $1.60 |
| martin | sonnet-5-5 | 17 | 1 | 54 | $0.67 |
| nadia | sonnet-5-5 | 15 | 1 | 36 | $0.55 |
| daniel | sonnet-5-5 | 4 | 0 | 9 | $0.07 |
| camille | sonnet-5-5 | 4 | 0 | 7 | $0.05 |
| sofia | sonnet-5-5 | 3 | 0 | 8 | $0.05 |
| ines | sonnet-5-5 | 3 | 0 | 8 | $0.05 |
| support (12 tickets) | opus-5-5 | – | – | – | $15.59 |
| live calls (18) | – | – | – | – | $1.44 |

Felt scores: 6 × 2, 84 × 3, 33 × 4 (38 turns by "everyone else" have no score).

## What broke (harness)

- **Restore after a support fix (fixed, 50458ae5).** See "first start" above. After the fix, all 12 snapshots `support-t-001` … `support-t-012` were written, and no restore failed. The clock went on from the ticket's time every time, and no past round ran again.
- **Support replies are cut at 1,500 characters of the raw output, internal report included.** `director.mjs` FIELDS has no `REPLY` or `FIXED`, so `parseEnd` never finds them. The actor gets the first 1,500 characters of the support session's whole output: its report to "us" (commit ids, "not pushed", test notes), and the actual reply cut short. This is why `fixed` is "none" in every support.jsonl line although 8 tickets have commits. It cost two follow-up tickets: T-009 and T-010 are Claire asking for the rest of a cut-off answer. The support session found the cause itself in T-010. Fix: add `REPLY` and `FIXED` to FIELDS (or parse them in supportTicket).
- **Nadia's training did nothing.** "The browser tool wasn't available in this session, so every call failed" (2 steps, $0.01). Her MEMORY says she learned from the guide only. The other three trained normally.
- **Failed browser steps are still not logged** in actions.jsonl. Support could not see why Nadia's plate box "would not take typing" on Mon 14 (T-004, not reproduced; probably a ref from an earlier page load).
- **The automated browser reads about 0.4 s after a click.** Any screen that shows its result only after a background reload looks stale to the actors. This led to T-001 (decision "Enregistré" with status still "À vérifier"), T-005 (unsaved bar) and part of T-007 ("Enregistrement…" read as stuck). Support fixed the first two in the product.
- **Demo/start-state coherence:** the open-round-2027 start state plans the last reminder for 10 Dec, but runs start on 11 Dec, so it always goes out "late" (T-005). The synthetic daily bookings stop on 10 Dec, so every daily round from 11 Dec on has 0 requests and Claire thought the tool was broken (T-005). The seeded pool-car bookings are dated before their own trips, 448 of them (fixed by T-003). Seeded bookings have no activity-log line, so "who made it" cannot be answered (T-012).
- The pool cars have bays ("F2" for the Zoe, in fleet.json `space`). Actors use it ("place F2"). That is a fleet bay, not an employee parking space. Say if this should go too, given the "no place numbers" rule.

## Support tickets

All the tickets in the second start were Claire's, except that Marc raised the aborted start's T-001. Each ticket's snapshot restore after a fix worked (lower-case names); the aborted start's T-001 restore did not.

| ticket | demo time | from | question (short) | answer (short) | fix commit (c96y7w → 97voev) | cost | time | restore |
|---|---|---|---|---|---|---|---|---|
| T-001 (aborted start) | Fri 11 15:30 | marc | Who made two "Confirmée" Zoe bookings nobody claims (E-0185 Olivier Duc vs E-0656)? | Made from the people's own accounts through "Trip for work". It is E-0185, not E-0656. The booking panel now shows who booked and when. | ab4da718 → 769a573b | $1.22 | 222 s | **failed** (upper-case name; world back to the seed) |
| T-001 | Fri 11 13:30 | claire | Decisions show "Enregistré" but the status stays "À vérifier" (R-01146 Daniel, R-01026 Camille). Saved? Is Camille's permit there? | Both are saved and the permit exists. The page showed the old status until its reload finished. Now it shows the saved request right away. | 93d63df1 → 5c01b2d6 | $1.03 | 160 s | OK |
| T-002 | Fri 11 13:45 | claire | When will 93d63df1 be live? | Already live; her last reload picked it up. | – | $0.34 | 33 s | – |
| T-003 | Fri 11 17:30 | claire | Creation record of the 9 Dec Zoe booking (E-0185 says it wasn't him; a damage report depends on it). | His own booking from his trip BT-00424. The 02.12 creation date was a fault in the demo data: bookings were dated before their trips. **Later shown to be an overclaim (T-012).** | 1410464d → 8fcafef6 (demo data: booking dated when the car was chosen) | $1.59 | 1436 s | OK |
| T-004 | Mon 14 07:45 | claire | Nadia's plate box won't take typing; the Fri VD 512 330 incident is gone from the gate list. | The incident was never lost: the gate screen showed only today's incidents. Now it shows open ones from earlier days too. The typing problem did not reproduce. | f48badb9 → e43407be | $1.06 | 177 s | OK |
| T-005 | Mon 14 16:00 | claire | Daily rounds 14–16 Dec have 0 requests. "Modifications non enregistrées" after "Relancer 36 maintenant". Why did the 10 Dec reminder go out on 11 Dec? | Daily: nothing broken, the demo's synthetic bookings stop on 10 Dec. The unsaved bar was a bug (copy compared with reloaded data), fixed. The reminder went out late because of the start state's date. | 9e4435d8 → 8d7abb2f | $2.20 | 646 s | OK |
| T-006 | Mon 14 16:30 | claire | The reason typed with "Justificatif valable" on Nina Keller's bike subsidy doesn't reach her. | Bug: the reason went only to the history. It is now the decision's reason, for new decisions. R-01029 needs "Corriger le motif". | 1e8ec58a → cf3ce4fd | $0.57 | 297 s | OK |
| T-007 | Tue 15 08:30 | claire | Valérie Girard's address save stuck on "Enregistrement…". Is Marta Pereira R-01027 ranked in 2027 HQ? | Address saved; the commute takes ~3 s to recalculate. Marta is granted, tier 5, rank 38/201. "Waiting for her reply" stayed after she answered by e-mail. Saving the address she waited on now closes the desk's question. | 26051acd → 268176da | $2.15 | 368 s | OK |
| T-008 | Tue 15 13:30 | claire | TP spot checks: the tool computes CHF 600/600/445 but the person reads "CHF 365" and "Aucun motif". Which goes to payroll? | Bug: instant TP subsidies are sized from the estimated fare. A passed spot check now sets the subsidy from the receipt, with her reason. The three closed before the fix still hold 365. | 837638c4 → 79bd84f3 | $2.77 | 1404 s | OK |
| T-009 | Tue 15 13:45 | claire | Please correct R-01030/31/32 yourselves; when is the fix live; resend the cut-off reply. | Support doesn't change customer records; there is no way to change a granted subsidy's amount (logged as a request). The fix is live. Cut off again (harness). | – | $0.82 | 89 s | – |
| T-010 | Tue 15 14:00 | claire | Cut off again: a date for the correction feature, and which amount payroll will carry. | No date. Payroll pays CHF 30.45/month each instead of 50.00/50.00/37.10, so HR has to correct by hand. Support found the harness cause (FIELDS lacks REPLY). | – | $0.70 | 72 s | – |
| T-011 | Fri 18 15:30 | claire | HR sees no January 2027 line for the three TP subsidies in Payroll › Fixed amounts. | They are paid (January total CHF 91.35 = 3 × 30.45). The tab lists only changes from the month before, and the renewals carry on at the same amount. It's a twelfth a month, so keying 600/600/445 into January would overpay. | – | $0.65 | 70 s | – |
| T-012 | Fri 18 18:00 | claire | T-003 follow-up: full creation record (device, session, IP). Why does a past booking nobody took still read "Réservé"? | Seeded bookings have no log line, so there is no record. **The T-003 answer overclaimed; it apologises.** Nothing ever closed an untaken booking: it now becomes "Pas retiré"/"non prise" when the clock passes its end. | 87616541 → 1aac715b | $1.71 | 1089 s | OK |

Support cost $15.59 over 12 tickets (plus $1.22 in the aborted start). 8 fixes in the second start and 1 in the aborted start. The longest ticket was T-003 at 24 min (the clock waited).

Requests support logged but did not build: a creation log for bookings (account/channel); no-shows shown on the vehicle and person pages; correcting the amount of a granted subsidy (blocks R-01030/31/32); a search in a round's ranking (201 rows); a never-taken trip still reads "Effectué" with its estimated cost; the Fixed amounts hint says "new and ended grants" but leaves out same-amount renewals; and no screen says a yearly subsidy is paid a twelfth each month.

## Commits

On claude/project-thread-97voev, cherry-picked with `-x` in order, with no conflicts. Typecheck after the picks: packages/parking, apps/parking-api, parking-desk and parking-me all pass. I did not run the tests there.

- ab4da718 → 769a573b fleet booking panel says who made the booking and when (T-001, aborted start)
- 93d63df1 → 5c01b2d6 request page shows the saved status right after a decision (T-001)
- 1410464d → 8fcafef6 a pool-car booking made from a trip is dated when the car was chosen (T-003)
- f48badb9 → e43407be gate screen keeps incidents still open from earlier days (T-004)
- 9e4435d8 → 8d7abb2f campaign tab shows no unsaved bar after "Remind now" (T-005)
- 1e8ec58a → cf3ce4fd a reason typed with "Proof valid" on a subsidy is the decision's reason the employee reads (T-006)
- 26051acd → 268176da saving the address a request waited on answers the desk's question on it (T-007)
- 837638c4 → 79bd84f3 a passed TP spot check sets the subsidy from the checked receipt (T-008)
- 87616541 → 1aac715b a pool-car booking nobody took out closes as "Not picked up" after its end (T-012)

The one harness commit did not apply here, because 97voev does not have the support harness (80767574..9aeb1547). It sits on the local claude/project-thread-c96y7w in ~/code/pendular-sim and is **not pushed**:

```
50458ae5 sim: support snapshot name in lower case (T-001 restore failed, the restarted API fell back to the seed)
--- a/docs/usability/sim/director.mjs
+++ b/docs/usability/sim/director.mjs
@@ -618,8 +618,8 @@ async function supportTicket(item, t) {
-  const snap = `support-${id}`;
-  await api('POST', '/api/demo/snapshot', { name: snap }).catch(() => {});
+  const snap = `support-${id}`.toLowerCase(); // snapshot names: lower-case letters, digits and hyphens
+  await api('POST', '/api/demo/snapshot', { name: snap }).catch((e) => world(`  (snapshot before support failed: ${e.message})`));
```

ab4da718 … 87616541 are on that local c96y7w branch too (also not pushed).

## Files

`turns.jsonl`, `diaries/`, `memory/`, `state.json`, `calls.jsonl`, `support.jsonl`, `world.log`, `config.json` (director output); `actions.jsonl` and `shots/` (browser, second start + resume); `logs/` (director.log for the second start + resume; api/desk/me/browser logs for the resume only; `aborted-start-director.log` and `aborted-start-support.jsonl` for the first start).
