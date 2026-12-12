# Organic usage simulation

Review and decisions: https://claude.ai/artifact/AEdtGBGqzM5GnYbhM2kth1

Actors are bare `claude -p` runs (no repo, no CLAUDE.md, no project settings) whose only tool is
`browser` (browser-mcp.mjs → browser-server.mjs). The director moves the demo clock to the next
expected action, wakes actors, routes their calls and e-mails to each other, and saves a snapshot
at the end of every demo day.

```sh
pnpm dev:parking                                             # API :8789, desk :5177, employee :5178
SIM_OUT=docs/usability/sim/pilot-out node docs/usability/sim/browser-server.mjs &
node docs/usability/sim/director.mjs docs/usability/sim/pilot.json --dry   # wakes only, no claude
node docs/usability/sim/director.mjs docs/usability/sim/pilot.json         # the pilot
node docs/usability/sim/director.mjs docs/usability/sim/pilot.json --resume  # after a crash: last day's snapshot
```

Other ports: `api` in pilot.json, and `SIM_API`, `SIM_DESK`, `SIM_ME` for the browser server.
Output in `pilot-out/`: `world.log`, `turns.jsonl` (wake note, end block, cost, time per turn),
`diaries/`, `actions.jsonl` (every browser action), `shots/`.
