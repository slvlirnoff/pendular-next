# Perron

A Perron is a provider's gateway into the open ticketing ecosystem. It sits in front of the provider's
existing sales interface (OSDM, SMAPI, NOVA or something of its own), passes the marketplace's calls through
unchanged, and keeps one record per traveller's ticket in the shared ticket schema (`packages/schemas`,
`ch.pathworkstech.travel.ticket`). Marketplaces and wallets read those records; the provider's own events
(a cancelled ride, a changed fulfilment) reach them through the Perron.

This demo runs two Perrons in one process (`src/server.ts`):

| Perron | Port | In front of | Portal |
| --- | --- | --- | --- |
| SBB | 8811 | the SMAPI mock (8803) | none (headless) |
| mybuxi | 8812 | the mybuxi OSDM mock (8804) | `/portal` |

`pnpm dev:partners` starts them with the mocks. Plaza's `SMAPI_BASE` and `ONDEMAND_BASE` point at the Perrons.

## What a Perron does

- **Pass-through.** Every OSDM call goes to the provider as it came (the marketplace's own client and token).
  The Perron reads the answers: bookings, passengers, prices per passenger, fulfilments.
- **Records.** One ticket record per fulfilment, so per traveller: provider, booking, passenger (name, birth date,
  opaque account from `x-account`), legs, validity, price in Rappen, the provider's own barcode and control number,
  status (`active`, `cancelled`, `refunded`, `used`), who cancelled it and why. Each change bumps a revision counter.
  Records live in memory; a reset clears them with the mocks, and a restart of the Perron loses them (the
  ticket links then answer 404 while Plaza still shows them). A real Perron keeps them in a store.
- **Live check.** `GET /x-perron/tickets/:fid?fresh=1` reads the booking at the provider again before answering.
- **Events.** The provider's webhook goes to the Perron (`/x-perron/webhooks/osdm`). It refreshes the records
  named in the event, then passes the event on to each marketplace, with retries.
- **Ticket links.** Each record has a link token (`<perron>.<random>`): whoever holds it reads that one ticket
  (`GET /x-perron/links/:token`), until 48 hours after the ticket's validity ends. The purchaser passes it on to the
  traveller. A cancelled ticket shows its status, not its barcode.
- **Provider portal (mybuxi).** A page for the provider's staff. The day's board from mybuxi's own dispatch
  (`GET /x-operations` on the mock: vans, runs that pool rides, seats used of 7, ride status), each booking with its
  riders (name, child age, SwissPass number, mybuxi pass, fare, ticket status), passes sold, and the tickets that are
  on no run of the day. A search over riders: words match name, purchaser, SwissPass number (with or without dashes),
  booking code or id, pass number, places and van; a time (from, to) limits it to the pick-ups of the day shown;
  status active or cancelled. Cancellations, each with a reason, through the provider's own system
  (`POST /x-operator-cancel` on the mock): one rider, a whole booking, a van run (every booking on it, seeded rides
  of others taken off), or a van out of service (its runs left that day). The provider sends one
  `FULFILLMENT_CHANGED` per booking, as for a hotline cancel. The SwissPass number comes from the marketplace
  (`x-swisspass` on the passenger specification, Plaza sends it to the on-demand operator when it read the card
  from SwissPass); the Perron keeps it for the portal only, not in the ticket records.

- **Traveller spaces (wallets).** Each traveller account has a space at the Perron: the tickets where that account
  travels or is the purchaser, and the passes linked to it. A wallet (`X-Perron-Key` of a wallet, e.g. Pocket) reads
  a space only after it was connected, with an ownership check: a trusted wallet's word for its signed-in user
  (`proof.kind: trusted_wallet`, Pocket on the SwissPass sign-in), or the link of a ticket of that space
  (`ticket_link`, any other wallet). A second wallet can be connected to the same space. A pass bought anywhere is
  linked by its number after a holder check (name and birth date at the provider). When a space changes (new
  ticket, operator cancel, pass cancelled), the wallet's webhook gets a nudge (`{ perron, accounts, rev, what }`,
  no record in it, `X-Perron-Key` = the wallet's key); the wallet reads the space again with its own key.

No extra trust layer: the barcode is the provider's own and the provider checks it with its own systems.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `*` (anything else) | marketplace | passed through to the provider |
| `GET /x-perron/tickets?booking=&purchaser=&passenger=&since=` | marketplace (`X-Perron-Key`) | records, newest revision last |
| `GET /x-perron/tickets/:fid[?fresh=1]` | marketplace | one record |
| `GET /x-perron/links/:token` | anyone with the link | one record |
| `POST /x-perron/webhooks/osdm` | provider | events in, passed on |
| `POST /x-perron/spaces/:account/readers` `{proof, holder}`, `DELETE …` | wallet | connect (after the ownership check), leave |
| `GET /x-perron/spaces/:account/tickets?since=` | connected wallet | the space's tickets, each with `role` (traveller, purchaser, both) and link |
| `POST /x-perron/spaces/:account/passes` `{number}`, `GET …[?fresh=1]`, `DELETE …/:number` | connected wallet | passes linked by number (holder checked) |
| `GET /x-perron/spaces/:account/alerts?since=` | connected wallet | the traveller's notifications (shared alert schema), newest first: `ticket_issued` (to the traveller, `by` = the purchaser), `ticket_cancelled` (traveller and purchaser), `ticket_refunded`, `trip_changed` (mybuxi pick-up window, time, van on its way), `pass_revoked`. Kept in memory, last 100 per space |
| `POST /portal/passes/cancel` | provider staff | cancel a pass at mybuxi (demo); linked spaces and their wallets are told |
| `GET /portal?basket=&day=&q=&from=&to=&status=` | provider staff | the portal (mybuxi): board of the day, search |
| `POST /portal/cancel` `{scope: rider\|booking\|run\|van, id, reason, basket, back}` | provider staff | cancel through mybuxi's back office |
| `POST /portal/tickets/:fid/cancel` | provider staff | one rider (older form, kept) |
| `POST /x-perron/reset` | demo (`X-Demo-Admin`) | clear the records |
| `GET /x-perron/health` | anyone | status and record count |

In the public demo (`DEMO_PUBLIC=1`) the portal names one basket's riders (`?basket=`; it opens on the day of
that basket's next ride). Other visitors' bookings on the board show as seats only, the search covers the basket,
and a run or a van can be cancelled only when every booking on it is the basket's. Only the portal,
the links and health are published by Caddy (`deploy/plaza/Caddyfile`), each Perron on its own host
(smapi.perron-demo, mybuxi.perron-demo).

## Env

See the header of `src/server.ts`: `PERRON_HOST`, `PERRON_SBB_PORT`, `PERRON_MYBUXI_PORT`, the upstreams, the public
URLs, `PERRON_CLIENT_ID`/`PERRON_CLIENT_SECRET` (the Perron's own client at the providers, for live checks and
portal cancels), `PERRON_PLAZA_KEY`, `PERRON_PLAZA_WEBHOOK`, `PERRON_POCKET_KEY`, `PERRON_POCKET_WEBHOOK`, `DEMO_PUBLIC`, `DEMO_ADMIN_TOKEN`.

## Schema names

The record types are `ch.pathworkstech.travel.*` for now, after the demo's host. They move to the namespace of
whoever ends up keeping the shared vocabulary.
