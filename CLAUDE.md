# Pendular (parking work) — agent guide

Pendular = the corporate **parking management** tool built in this repo. The rest of the repo is
the existing PathWorks products it reuses (code says "Pareto"; DB user `pendular` is incidental):

| Product | Folder | Role for parking |
|---|---|---|
| Paths | `apps/paths`, `packages/paths` | Routing: a trip for a given date/time (employee home, desk zoom on a date) |
| Pareto | `apps/api`, `apps/web(-next)`, `packages/engine` | Yearly cost per commuter (employee commute view, desk zoom on a person) |
| Prism | `apps/prisme`, `packages/reach` | Multipoint analysis: all staff vs a site, per hectare (desk insights) |
| ~~Plural~~ | `apps/analytics` | Dropped experiment. Do not use or build on it. |

## Where parking work lives

| Path | What |
|---|---|
| `packages/parking` | Domain types, contract, engine (W2), insights (W7), fixtures. See its CLAUDE.md |
| `packages/parking-ui` | Shared React: `ApiProvider`/`useRoute`, i18n, Shell, map, mock mode |
| `apps/parking-api` | Hono API on :8789 (memory store, or Postgres). See its CLAUDE.md |
| `apps/parking-desk` | Mobility desk (admin) on :5177, screens A1–A10 |
| `apps/parking-me` | Employee app on :5178, screens E1–E6 |
| `data/demo` | Demo fixtures (JSON) + `synth.ts`, `staff.ts`, `record.ts`. See `data/demo/README.md`, `RECORDING.md` |
| `scripts/dev-parking.sh` | What `pnpm dev:parking` runs |

**Source of truth: `packages/parking/src/contract/README.md`** (types, every route by screen,
demo identity, personas). Read it before anything else. Contract changes go in a small PR
titled `contract: …`, additive/optional fields preferred.

## Commands (repo root, Node 22, pnpm 10)

```sh
pnpm install
pnpm dev:parking                 # API :8789 + desk :5177 + employee :5178 (runs demo:synth if data missing)
pnpm demo:synth                  # regenerate synthetic data/demo files (skips files marked "recorded")
pnpm vitest run packages/parking apps/parking-api apps/parking-desk apps/parking-me   # parking tests (~10 s)
tsc -p packages/parking && tsc -p packages/parking-ui && tsc -p apps/parking-api \
  && pnpm --filter @pareto/parking-desk typecheck && pnpm --filter @pareto/parking-me typecheck   # parking typecheck
pnpm test / pnpm typecheck       # whole repo
```

URL flags (both sites): `?mock=1` answers every route in the browser from the fixtures, no API
(`?mock=0` off; sticks for the session). `?as=desk-mobility` (also `desk-hr`, `desk-finance`, `desk-fleet`,
read only) or `?as=E-0001` picks the demo user (sent as `X-Demo-User`; no sign-in).
Sign-in page (S1, 14 Dec): the desk's `#login` (also shown when nobody is signed in; the employee app sends
there): work e-mail (demo: no password), simulated company sign-in (SSO) and the demo company cards
(`GET /api/demo/companies`, `POST /api/demo/sign-in`). `?as=` links skip it and are kept; "Sign out" (desk top
bar, employee Me) goes back to it. The browser keeps `pendular.company`; another company's kept user is dropped.
**Production mode** (split of 14 Dec 2026, `apps/parking-api/PRODUCTION.md`): `PARKING_MODE=production` runs one real
company: session cookie (company sign-in by OpenID Connect, Infomaniak, and/or password), no demo route, real clock, blank
start + `apps/parking-api/scripts/bootstrap.mjs`, no recorded data. The apps read `GET /api/health` (`mode`) first and drop
`?as=`, `?sim=`, `?mock=`, the role switcher, demo box and clock. A desk user may have an `employeeId` (their own app;
the employee app sends `X-Pendular-App: me`). Builds with `VITE_PARKING_MOCK=0` leave mock mode out. Company module
`parking` (off = travel-only company) joins fleet, travelExpense, carpool.
**Usage statistics** (14 Dec, `apps/parking-api/STATS.md`): the apps count screens and actions in Umami when the API names a
site (`PARKING_STATS_WEBSITE`); a new write route that matters gets a name in `ACTION_EVENTS` (`packages/parking-ui/src/stats.ts`).
Never send names, e-mails, ids, dates or text. `demo_*` events = demo usage only.
`?sim=1` (sticks for the session) hides the role switchers and the desk clock control (organic simulation, S0).
Desk routes are hash routes (`#inbox`, `#rounds`, …).

Env (API): `PARKING_API_PORT`, `PARKING_API_HOST`, `PARKING_DEMO_DIR`, `PARKING_DATABASE_URL`
(Postgres store; `apps/parking-api/test/postgres.test.ts` is skipped without it),
`PARKING_LIVE_API_URL` (e.g. `http://127.0.0.1:8787`: missing Paths/Pareto/commute data is fetched
live and saved, Refresh works; without it the API runs on recorded data and says "not available offline").

**Only Cyprien's WSL machine runs MOTIS/Valhalla/keys** (`/home/cyprien/code/pendular-next`).
Cloud containers cannot reach `*.pathworkstech.ch` or record data: work from `data/demo` and `?mock=1`.

## Branches

- Default branch is `ccr-391aeaa5-xngkwf`. There is **no `main`**; never target it.
- Parking integration branch: `parking/main`. Branch from it, open the PR into it.
- Stay in the files your task owns; say in the PR if you had to touch another task's area.

## Demo data

- **Start state (W4, Cyprien 13 Dec)**: `pnpm dev:parking` starts from the world's year run, `data/demo/world/state.json.gz`
  (blank company on 5 Jan 2026, a year of use through the API, opens Wed 9 Dec 07:30; `apps/parking-world`, year mode).
  `PARKING_DEMO_STATE=classic` gives the demo as it was before (seed built from `data/demo`); tests and `?mock=1`
  always use the classic seed. Reset goes back to whichever start state the API started from.
  The run's audit trail sits beside it (`audit.json.gz`, demo-clock times, rehashed) and is loaded when the audit store is empty.

- **Other demo companies** (14 Dec): `data/demo/companies/` (README): Atelier Nord (parking, Y-Parc), Services techniques
  Broye (fleet only), Conseil Lavaux (travel only), hospital group Alpes-Léman (5 sites, all modules), day one, empty company.
  `make.ts` writes their fixtures from `profiles.ts`; the world engine runs any company (`--demo-dir`, `src/company.ts`);
  real homes and figures only on the WSL (`scripts/demo-companies.sh`). Demo SA's extras (contractors, closures, story
  people) stay gated on `shape.demoSa`.
- Every `data/demo/*.json` has a header `source: "synthetic" | "recorded"`. **Never overwrite or
  hand-edit a recorded file**; `company.json` and `seed.json` are synthetic by design (edit `synth.ts`,
  not the JSON: a test checks synthetic files match the generator).
- Demo "today" = Wed 9 Dec 2026 (`GET /api/demo/clock`). Mockups saying Tuesday are wrong.
- Times in Paths trips (`data/demo/trips/*`) are UTC (`…Z`); always show them in Europe/Zurich.
- Personas (stories in the contract README): E-0001 Ines (bad PT, permit, released today),
  E-0002 Léa (could switch, 2026 permit, below the 2027 draft cut-off, PT subsidy story), E-0003 Marco (reduced mobility),
  E-0004 Camille (early shift, appeal), E-0005 Sofia + E-0006 Léo (carpool), E-0007 Nina (cyclist).
  Recorded homes can differ from the README's towns (personas were swapped to fit their story).

## Domain rules (decided by Cyprien)

- Allocation rounds are **tiers** set by the desk: need tiers (e.g. reduced mobility) are
  guaranteed first, then an open tier ranked by alternatives / PT ratio. Weighted score only inside a tier.
- Offer → request → round → grant. Permit / PT subsidy / mobility budget are one exclusivity group.
- Carpool (redesign K0-K5): the driver holds one carpool permit at a discounted rate, no price split; passengers hold a passenger grant; granted once one passenger confirms; 30-day grace when the driver is left alone.
- Carpool permit (M2, 11 Dec): runs until the crew stops, renewed each 1 January while someone rides; after the grace period the standard price to 31 December, not renewed. Never in the yearly round. A passenger's own permit is on leave while they ride (no fee, days to the daily pool) and comes back the day after they stop; any end of a passenger grant leaves the crew.
- Publish applies the **confirmed simulation**, never touches appeals; a pre-publish check lists
  open appeals, proofs, late requests. Appeals only follow a published decision;
  upheld appeal = reserve a space, else top of the waitlist; upheld while the request's round has not
  run (refused by the desk before it) = back in that round (Cyprien 11 Dec, PR 189).
- Late requests go to the **end of the waitlist**, after everyone who asked on time; after publish a space the round left
  free goes to them at once (Cyprien 13 Dec). A yearly policy may set `lateRequests: 'desk'` (joiners, people who moved):
  inbox `lateRequest`, the desk grants a free space or waitlists at the top, ranked or at the end (`waitlistAt`).
- Process flows (Cyprien 11 Dec): the appeal window is the offer's `appeal.withinDays` (default 14), the same
  in rounds and campaign messages. A holder can appeal the desk **ending or moving** their permit; upheld = the
  change is reverted. A space the desk offers expires after `acceptWithinDays` without an answer (back to the
  desk); round results never expire. Medical parking is its own type `temporaryPermit`. A carpool offer's process is always first come.
- **Process diagrams** (`packages/parking/src/flows.ts`, desk `#processes` "How it works" + each offer's Process
  card) are drawn from the rules and the company's settings. When a rule changes, change its flow and
  `packages/parking/test/flows.test.ts`; new texts go in `apps/parking-desk/src/i18n/flows.ts` (four languages).
- **Way home (Cyprien 14 Dec)**: the commute record's `ptHome` (first PT trip leaving after the end of the day; null = none
  that evening; recorded by `record.ts pt-home` on the WSL). The shift need (`shiftGapMin`) counts both ways (the larger gap;
  no PT home = a whole day) and the PT/car ratio reads both legs once it is recorded. One typical shift per person (several
  shifts per person: later).
- Switch date (e.g. permit → PT subsidy) is any date the employee picks; the permit ends the day before.
- **Never over capacity (Cyprien 14 Dec)**, by any path, the desk included. A day the desk grants or allows over the quota,
  a reception let-in and a gate report take a free pool space or consume a release (`freeDaySpace`), else wait; a new permit
  starts after days already booked on its pool (`permitStartIn`); a "grant everyone" tier (reduced mobility) takes the free
  spaces, then leads the waitlist; a desk pin needs a space, and a desk move needs a free space in the car park it moves to
  (else the person is ranked as usual, note `moveNoSpace`). Closures: holders with the best PT alternative give way first
  (fewest days given this year; reduced mobility, shifts PT misses (way in or home), carpool drivers last), the proposal
  settles every day to zero and saving is refused while `overLeft` is not empty. The world's year run fails on any
  pool-day over capacity (`overCapacity`, `--allow-over`).
- Privacy: the desk sees everything (no min-5 aggregation). Employees never see another employee's
  name or data unless that person opted in (e.g. carpool).

## i18n

FR, EN, DE, IT, **French is the fallback** (`packages/parking-ui/src/i18n.tsx`). Every new key in
all four; the `i18n.test.ts` of each app checks completeness. Desk: `apps/parking-desk/src/i18n*`
(+ `reports/i18n.ts`); employee: `apps/parking-me/src/i18n.ts`.

## Wording rule (N12, Cyprien 10 Dec 2026)

Text on screen reads like a work tool, not a pitch. Applies to every new or changed string, in all four languages.

- **Headings and column titles are plain nouns**: Reason, Payments, Open requests, Space assignment.
  Not "Why it is here", "What I pay and receive", "Which space for whom".
- **No questions or slogans as titles** ("Something changed?" → Report a change). Questions are fine
  in survey items, confirm dialogs ("Cancel this booking?") placeholders and the decision boxes of process diagrams (`flow.*`).
- **No sentences that narrate the screen** ("What the tool wrote to employees", "Answer in one line"):
  drop the subtitle or keep only facts (counts, dates, scope).
- **Greetings only where a person would say them** (an e-mail, not a screen title).
- Dates on screen are dd.mm.yyyy or "Fri 11 Dec", times 24 h; never ISO, never a raw key or error code.
- **Words for the thing (JM wording pass, Cyprien 15 Dec 2026)**: what a person gets is a **space** (EN), **place de parc**
  (FR), **Parkplatz** (DE), **posto auto** (IT), never "permit", "abonnement de parking", "Bewilligung", "permesso".
  The desk's record is an **attribution** (menu "Attributions", decision "attributed"; FR attribution/accordée, DE
  Zuteilung/bewilligt, IT assegnazione/concessa), never "grant". The company's cars are **fleet vehicles** (véhicule de
  la flotte, Flottenfahrzeug, veicolo della flotta), never "pool car", "véhicule de service/de pool", "auto aziendale".
  Code keeps `permit`, `Grant`, `/api/grants` and `fleet*` names; `apps/parking-desk/test/grant-words.test.ts` checks the
  screen words. "Abonnement" stays for a PT pass, "auto aziendale"/"voiture de service" for a person's own company car.

## Shared UI pieces (N0, `packages/parking-ui`)

Use these instead of a screen's own look: `ScreenHead` (title, sub, actions; the screen id is only
`data-screen`), `Tabs` (the one control that switches views; links when items have `href`),
`StatTile`/`StatTiles` (one row; a tile filters, scrolls to its section or links, never just
repeats the list under it), `DataTable`/`TableBox`/`RowMenu` (scrolls inside its card, ids and
numbers on one line, row actions in a menu), `Money`/`Num` (never wrap), `DateField`/`TimeField`/
`DateTimeField` (dd.mm.yyyy and 24 h, ISO values, drop-in for `<input type="date">`),
`StickyActions` (main buttons in view: desk bottom bar, employee above the tabs).
API errors reach screens as plain sentences (`errors.ts`, `i18n-errors.ts`): show `e.message`,
add a code there when a new error needs its own sentence.

## Layout rules (layout review, Cyprien 11 Dec 2026)

Review page: https://claude.ai/artifact/1WnwtHEvMi4X3q99mCrMdn. Pieces live in `packages/parking-ui` (`Layout.tsx`, `Kit.tsx`).

- **Page order**: `ScreenHead` (`crumb` = way back on detail pages, title 24 px / 22 px phone, never a link,
  `status` chip after the title, actions on the right, at most one blue button), then `Tabs` if the screen
  has sub-pages, then the filters, then content. Nothing above the title but the crumb.
- **Pick one**: `Tabs` for places and sub-pages; `Segmented` for a few views of the same data or a field
  with few values; `FilterChips` (with counts) for filters over a list; a select past five values.
  No rows of buttons as pickers, no underline tabs.
- **Buttons**: `pd-btn` 36 px, `pd-btn-s` 28 px in rows and card heads, `pd-linkbtn` for a text action.
  "Cancel" leaves a form, "Close" closes something read only.
- **Forms (desk)**: a form about one thing opens in `Panel` (side, 480 px on the right); forms built
  around a map open `kind="wide"` (map at full height, fields beside it); `kind="dialog"` only for a short
  confirmation with a reason. Buttons in `FormActions`: Cancel, then the main button, bottom right.
- **Forms (employee)**: phone: the form's main button is full width at its end; desktop: single-column
  pages are at most 760 px wide.
- **Lists**: `ListCard` (title + count, `FilterBar`, table flush with the card), 50 rows a page (`Pager`,
  `usePaged`). Items with an id (R-, G-, E-, trips) start with the id column; the id links to the item's
  page; a person's name links to their person page. Row actions go in the row's ⋯ (`RowMenu`); no "Open"
  buttons, no "Change" links.
- **Fields**: one height (`--field-h`: 36 px desk, 40 px employee); dates `DateField`; files `FileInput`.
- **Type**: 11 (column heads), 12 (meta, help), 13 (body), 15 (card titles), 24/22 (page title).
  **Spacing**: 4, 8, 12, 16, 24 (`pd-stack`, `pd-row`). New code puts no spacing or font size in
  `style={{…}}`: `apps/parking-desk/test/layout-rules.test.ts` fails if a file gains inline styles.
- **Notes**: `Notice` (info, warn, locked) for information to read.
- **No jumps while loading** (Cyprien 11 Dec): a list with tabs or filters loads with `useRoute(key, args, { keep: true })`
  (the last rows stay, dimmed via `ListCard busy`, until the new answer); a header line that waits for data keeps its
  place (`sub` = a non-breaking space while loading).

## Commute survey (SV0-SV9, Cyprien 14 Dec 2026)

Review page https://claude.ai/artifact/D5odFc4u3jXHnncVpExbVW (Q1-Q12 decided). Module `survey` (`CompanyConfig.modules.survey`,
absent = on). Logic in `packages/parking/src/survey/` (campaign, pre-fill, answers, results, bank, news, views; API and mock
both build from it). Campaigns live in API meta `surveys` (seed `surveys`); the daily job (`surveyTick`, on each clock move)
sends the opening and reminders to people who have not answered. Employee: `#me/survey` (3 steps from the pre-fill, only the
week needed), `#me/week` (week check: the only part an offer can require, `Offer.requiresSurvey`; asked after joiner +4 weeks,
a move, a benefit start or end, a work-day change, at most once a month), a Today card. Desk: `#survey` (A21, Reports).
Views reach the desk as totals only; the contact opt-ins are named. Reward: none or a seeded prize draw (credit not built).

## Not built yet (todo)

- **Outreach campaigns from insights** (Cyprien, 10 Dec 2026): pick a finder's people and contact
  them (e.g. "could switch" → PT subsidy offer). The Insights button was removed; the API still
  saves `campaignList` (store `campaigns`), which nothing reads. Round campaigns (P5) are a separate, working feature.
- **Part-time and telework days** (Cyprien, 13 Dec 2026): the tool stores work days (`workPattern.weekdays`) but
  only shows them on the request detail and uses them for carpool matching. Todo: handle part-time days properly
  and suggest (or offer to set up) automatic releases of a permit holder's part-time and regular telework days in
  the employee app. The demo also has many part-timers (half the staff below 100 %); consider fewer.
- **Named spaces** (Cyprien, 10 Dec 2026): a list of numbered spaces per pool ("-2/105"), the rounds
  handing them out, a release passing the space to the rebooker, gate list / employee app / search
  showing them, a space map. Until then the demo names no space and the desk has no space inputs;
  the optional `space` / `namedSpaces` / `spaceId` fields stay as hooks (fleet vehicles keep their bay, e.g. F1).

## Pointers

- Spec v0.1: https://claude.ai/artifact/YCQXQ3ovo5stsGsHzi3yiL · mockups v0.2 (approved): project files `specs/mockups-v0.2/`
- Implementation plan (W0–W8): https://claude.ai/artifact/Bf9hfTEDjwcgSxsxpZdPTz
- Usability fix plan (T0–T17): https://claude.ai/artifact/GekQ8DCkPcXPKebVutRqD2, source `docs/usability/plan/` on branch `claude/project-thread-rknrto`
- Run 1 results: `docs/usability/run-1/` on branch `claude/usability-run-1`
