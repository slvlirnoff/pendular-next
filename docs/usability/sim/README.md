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

## Round 2 additions (after pilot run 1)

- **Everyone else** (`others.md`, `cfg.others`): one Sonnet player for every person outside the cast. A CONTACT
  line that names no cast member goes to it, with phone-book candidates from `data/demo/employees.json`.
  It answers (REPLIES with a delay in hours), acts in the employee app as that person (`as E-0044`; never
  as a cast member, `SIM_FORBID`), and keeps promises in LATER (queued) and NOTES (its diary).
- **Job cards and directory**: each card has the person's job; `company.md` is the shared who-is-who.
  End blocks are in English; actors browse in their language.
- **Training morning** (`cfg.training`, `cfg.guides`): the listed actors read their role guide (`guides/`, copied
  from the user guides without pictures) and practise; the state is restored after, they keep `memory/<id>.md`.
- **PDFs as text**: a PDF in a preview frame or opened in a tab is read with `pdftext.mjs` and shown after the tree.
- **Fewer empty turns**: a wake with only messages may skip the tool; an employee plans at most one
  check of their own a day. The run stops at `cfg.budgetUsd` (and `maxTurns`).
- **Live phone calls** (`cfg.liveCalls`, default on; `cfg.callLines`, default 8): a CONTACT "… by phone" runs at once
  at the same demo time. The one called answers line by line (they may look in the tool meanwhile), the caller
  answers without the tool, either hangs up. Not reachable (1 in 6 at work, 1 in 3 when off) = voicemail.
  Both diaries get the transcript (`calls.jsonl`); the one called then gets a turn to do what was agreed.
- **The tool's e-mails** to staff outside the cast (a carpool invitation to Léo, a desk question) go to
  everyone else after each clock move and each round of turns, who decides whether that person acts. A mass
  mailing (more than `mailCap`, 8) is cut to the people already in the story plus `crowdSample` (3) drawn at random.

## Coherence and loops (after run 3)

- `check-coherence.mjs` runs before every run (`--force` skips it): plates, employee ids, names, home towns and
  days off in cards and events must match `data/demo`, and nothing may speak of numbered or personal spaces
  (the demo has none). Events fixed: the Zoe timeline follows the bookings, no "car in Ines's space".
- Actors may state only what they saw, read, were told or wrote down; after two checks with no change they wait.
- A person who does three turns in a day on the same open point with nothing done loses their own re-checks
  for that day (messages and events still wake them). A request number an actor wrote that the tool does not
  have is logged (`unknownIds` in turns.jsonl, "which the tool does not have" in world.log).
## Round 3 additions (after pilot run 3)

- **Stick to what you know** (`actor-rules.md`): no guessed plates, numbers, logs or who-did-what; believe
  the screen over hearsay; the car parks have no numbered spaces. Off-screen tasks (walk to the garage) are
  done in the same turn, not re-planned; no NEXT just to see whether someone answered.
- **Everyone else** answers only from what that person saw or was told, skips thank-yous and repeats.
- **Loop guard** (`director.mjs`): two idle self-planned turns in a row (≤3 actions, nobody contacted) stop
  self-planned wakes for the rest of the day; a desk re-check is at least 2 h after the turn that plans it;
  an employee's self-planned look is not re-planned the same day.
- Cards and events checked against the demo data (Daniel's EV and audit days, Camille's 2 Dec appeal, the
  Zoe's front-left scratch, Emily Smith with the Zoe on 11 Dec, Léo's pending invitation, Anne at 80 %).

## Pendular support (after run 4)

A CONTACT line to "Pendular support" (or support, supplier) no longer goes to "everyone else". It opens a
ticket for a real developer session: Opus with the repository (`claude -p` in the repo root, rules in
`support.md`, tools Read/Grep/Glob/Edit/Write/Bash, `cfg.support` sets model, maxTurns, timeoutMin).

- The clock waits while a ticket is open; tickets due at the same time are answered one after another.
- The session checks the running stack (`SIM_API`), the actors' diaries and `actions.jsonl`, and the code.
  A how-to question gets an explanation; a small, clear bug gets a real fix with a test, committed locally
  as `sim support: …` (never pushed); a bigger change or a product decision gets a workaround and a note.
- Before the ticket the director saves snapshot `support-T-nnn`. If the session committed, the API
  restarts (tsx watch), so the director waits for it and restores that snapshot.
- The reply reaches the sender 15 minutes later by e-mail, or at once for a phone call.
- Every ticket is logged in `<out>/support.jsonl` (question, reply, fix, notes, commits, seconds, cost);
  its cost counts toward `budgetUsd`.
- After the run, push the `sim support:` commits (or list them in the report) so they can be reviewed.
