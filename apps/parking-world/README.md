# Pendular world (W0-W3)

A small world of Demo SA that lives day by day and uses the parking tool through its own API
(in process, no HTTP), with rules and seeded random draws, no LLM. Proposal and phases:
https://claude.ai/artifact/Y5sPNqK65CyLrxaWWdK9T9

```sh
pnpm world:run -- --from 2026-12-09 --to 2027-01-31 --scenario open-round-2027 --seed 7 --out out/world
```

Writes `days.jsonl` (one line a day: who came and how, cars per car park, the day's bookings,
what each agent did) and `log.json` (writes by route and status, refusals kept as examples).
About one second a simulated working day.

| File | What |
|---|---|
| `src/rng.ts` | Named random streams: a draw depends on (seed, person, day, what), not on call order |
| `src/model.ts` | W0 facts the tool does not hold: real address (HR file may lack the number), household, car, habit, home office, days off, customers with contact, visitors and hosts |
| `src/api.ts` | `Tool`: the parking API in process; every write logged; reads of the db for the world's own decisions |
| `src/run.ts` | The day: 07:30 arrive, 08:00 pool cars out, 08:30 desk, 08:45 travel desk, 09:00 trips and visitors, 10:00 releases and day requests, 11:00 yearly requests and appeals, 17:30 cars back and claims; the tool runs its own rounds as the clock passes |
| `src/agents/commuters.ts` | W1 presence, mode, releases (holidays in one go), day requests, arrivals |
| `src/agents/desk.ts` | W2 the desk's to-do list by rules; items there at start (demo stories) are left to people; publishes a yearly round after it runs |
| `src/agents/requests.ts` | W1/W2 yearly requests before the round closes, appeals after it |
| `src/agents/trips.ts` | W3 business trips to customers (search, choose, pool car out/back, damage, claims), visitor bookings by hosts, travel desk (approvals, claims) |

Not yet: W4 demo data from the world, W5 hybrid run (LLM actors on top), W6 customer scenarios.

## Year mode

`pnpm world:run -- --year --from 2026-01-05 --to 2026-12-09 --out out/2026` starts from a blank company on
5 Jan 2026: an onboarding month with day requests only (no monthly quota) while the first yearly round
collects (12-31 Jan, run 9 Feb, permits from 1 Mar), PT and bike subsidies from day one. HQ is sized to
170 yearly and 10 day spaces (override with `--pool id=n`). About 25 minutes for the year.
Month table: `npx tsx src/report.ts out/2026`.
