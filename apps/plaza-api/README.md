# Plaza API (and web)

Plaza is the webshop of the on-demand demo: trains (SBB SMAPI) and mybuxi rides (OSDM on-demand gateway) in
one booking, paid with Stripe, signed in with SwissPass. Plaza itself is real; the four partners are mocks
(apps/partners) behind the same interfaces as the real ones. Contract: project file `plaza/partner-contract.md`.

| | Dev | |
|---|---|---|
| Plaza web (`apps/plaza`) | :5180 | `/api` proxied to the API; Pocket at `/pocket/` (second page of the build) |
| Plaza API (`apps/plaza-api`) | :8791 | Hono, database `@pareto/plaza-db` (PLAZA_DATABASE_URL, else PGlite) |
| Partners hub, SwissPass, Stripe, SMAPI, mybuxi mocks | :8800-8804 | `pnpm dev:partners` |
| SBB and mybuxi Perrons (`apps/perron`) | :8811, :8812 | started by `pnpm dev:partners`; SMAPI and mybuxi go through them |
| Mailpit | SMTP :1025, UI :8025 | the e-mails Plaza sends |

`pnpm dev:plaza` runs the API and the web. Environment: see the header of `src/server.ts`
(defaults point at the mocks; `SMTP_URL=` keeps mails in memory, `PARTNERS_HUB=` shows Plaza's own timeline
instead of the partners' panel).

## Flow

1. **Basket**: from a Paths link (`/basket/new?payload=<base64url TicketPayload>`; train rides in a row are one
   train segment, each `mode: 'ondemand'` leg a ride segment matched to the gateway's nearest pick-up), or from
   the catalogue (`/ride/gotthard`: `/trips-collection` proposes pick-ups ±15 min, `/offers` by trip id).
2. **Travellers**: name, birth date, Half Fare / GA. A customer signed in with SwissPass gets their own card
   from SwissPass (scope `travelcards`, `GET /api/travel-cards`), locked on their traveller line; it is checked
   again before the hold (client credentials, `GET /api/customers/{sub}/travel-cards`), and a card cancelled
   meanwhile reprices the basket (`card_changed`). Other travellers' cards are picked by the customer. Offers
   are asked again with the passengers (OSDM `anonymousPassengerSpecifications`, cards HALBTAX / GA_2).
3. **Hold**: provisional bookings at both gateways; the hold ends at the earliest `confirmationTimeLimit`.
   More time: SMAPI 1.1.29 has no on-hold offer, so release + book again; mybuxi sells an OSDM on-hold offer.
4. **Pay**: Stripe Checkout (`client_reference_id` = basket). The webhook (signature checked) or the return
   page confirms: `POST /bookings/{id}/fulfillments` at each gateway, then the tickets e-mail with the PDFs.
   A gateway that refuses after payment: Plaza cancels what was confirmed, releases the rest, refunds in full.
   A confirmation that times out is read again (`GET /bookings/{id}`) before giving up.
5. **After**: QR per operator, ride status (`x-ride-status`, OSDM booking webhooks to `/api/webhooks/osdm`),
   refund per ticket (OSDM refund offer, then a Stripe refund of the refundable amount), or for one traveller
   ("my son can't come": `POST /api/baskets/{id}/travellers/{T}/refund-offer`, then `/refund`): a refund offer
   over that traveller's own ticket at each operator; the others keep theirs. Guards: never more than the
   traveller's share (`perTraveller`) or what is left on the booking and order, counting Plaza Admin's refunds
   (checked in one transaction that locks the order row, like the admin); no ticket refunded twice; children
   are not left alone on a segment.

6. **Tickets per traveller**: after the fulfilments, Plaza reads each traveller's record at the provider's Perron
   (shared ticket schema, `packages/schemas`): live status and the traveller's own link (`/ticket/<link>` in the
   shop, `GET /api/tickets/:link`). Bookings carry an opaque account per person (`x-account`).
7. **Operator cancels one rider** (mybuxi portal, hotline): the provider sends `FULFILLMENT_CHANGED` for that
   fulfilment, through its Perron. Plaza marks the ticket cancelled by the operator, keeps the others, and holds
   the traveller's share as refund pending (`ticket.refund_pending_chf`, mail to the purchaser). Support pays it
   back in full from the admin (`POST /api/backoffice/baskets/:id/tickets/:fid/settle`, token = `DEMO_ADMIN_TOKEN`,
   called by plaza-admin-api), as a Stripe refund. The customer's own refund of that ticket is refused.

8. **Pocket** (`/pocket/`, the traveller's wallet; `src/pocket/`, routes under `/api/pocket`, page `apps/plaza/pocket/`):
   same SwissPass sign-in as the shop. It keeps the traveller's own records in the shared schemas (table
   `pocket_record`: profile with walking speed, step-free, bike, saved places; companion permissions), children's
   profiles kept by a guardian (`pocket_account.guardian`), and its connections to each provider's Perron. Tickets
   and passes are not copied: Pocket reads them from the traveller's space at each Perron (its own key,
   `PERRON_POCKET_KEY`). "Let someone book for me": an invitation link (`POST /invites`, once, 3 days) with scopes
   `booking_profile` and `tickets_cobooked` (always: the purchaser sees what they buy in their own space, as purchaser,
   whatever the scope says), `passes`, `tickets_all`; accepting it writes a companion record in the owner's repo,
   declining uses the link up and the owner sees it. Pocket has its own SwissPass client and session
   (`/api/pocket/auth/*`); without one (plain dev) it signs in through the shop's. On the shop's host only `/people`
   and `/paths-options` answer, on the shop's sign-in. `POCKET_AUTO_CONNECT=1` (demo) connects a new Pocket to every
   provider at its first sign-in. Demo people: on a first start (empty Pocket), after a full reset and at a public-demo
   visitor's first sign-in as Anna or Luca (each visitor has their own copies, sub `<stock sub>-<tag>`), Anna's and Luca's
   Pockets are made and Luca lets Anna book for him (`booking_profile`, `passes`, `tickets_cobooked`); `POCKET_DEMO_PEOPLE=0`
   turns that off. The shop's travellers step offers these people (`GET /api/pocket/people`): Plaza fills their name,
   birth date and SwissPass card (when `passes` is shared) on the server, never from the browser, and checks again
   before the hold. Their bookings carry their own account, so the tickets land in their space. Live: the Perrons
   nudge `/api/pocket/webhooks/perron` (their `X-Perron-Key`), Pocket tells the open pages (`GET /api/pocket/events`,
   SSE per traveller, also guardians and `tickets_all` grantees). "Plan a trip" opens Paths with the saved
   preferences (`GET /paths-options?with=`: the strictest of the group, plus its size).
9. **Notifications** (shared alert schema `ch.pathworkstech.travel.alert`): each publisher keeps them in the traveller
   space it hosts and Pocket only reads them. The Perrons write the providers' news (ticket issued or cancelled, ride
   updates, pass withdrawn); Plaza writes its own (`src/space/`, tables `plaza_alert`, `plaza_space_reader`, routes
   `/x-plaza/spaces/:account/{readers,alerts}` with the wallet's `X-Perron-Key`): order paid, booking failed, refund due
   (operator cancel) and refund paid, each with the amount and the order link. Signed-in customers only. Pocket shows
   them under the bell (`GET /api/pocket/alerts`, `POST /api/pocket/alerts/seen`; unread count since the last look,
   `pocket_account.alerts_seen_at`), live through the same SSE. Plaza appears as a third space on the profile screen. One card per event: a child's
   notification already in the guardian's own space is dropped. The order link goes through the shop's sign-in
   (`/api/auth/login?returnTo=/order/<id>`), since Pocket's session is not the shop's. Redeploy: Pockets made before
   this are not connected to Plaza's space (auto-connect is at the first sign-in): connect it on the profile screen,
   or reset the demo.

Every step and partner call is an event (table `event`, read by the admin); internal steps stream as SSE at
`/api/demo/events?basket=` in the mocks' console JSON (`partner: "plaza"`) for the Behind the scenes panel.

The shop shows no demo element. The demo lives on its own page, `/demo` (`src/pages/Demo.tsx`): what is mocked,
ways in, the consoles, a link to the admin's demo tools (`VITE_PLAZA_ADMIN_URL`, default `http://localhost:5179/`,
deploy `/admin/`), Reset, and the Behind the scenes panel following the last basket the shop opened in this browser
(localStorage `plaza.demo.basket`), so it can sit in a second window beside the shop.
`POST /api/demo/reset` empties Plaza's tables and resets the mocks through the hub.

Tests: `pnpm vitest run apps/plaza-api apps/plaza`. `test/partners.test.ts` runs Plaza against the real mocks of
`apps/partners` in-process (a family booked by someone who stays home, More time, Stripe 4242, tickets, refund);
`test/fakes.ts` are quicker stand-ins that follow the mocks' formats (pax_N passenger ids, application/pdf + downloadLink,
QR in securityFeatures, an offer books once, Stripe sessions ≥ 30 min).

The person booking (OSDM purchaser, may not travel) is asked with the travellers, before the hold. A signed-in customer's
orders: `GET /api/me/orders`, page `/account`. Basket ids are random (80 bits): in the public demo they are the only key
to a basket's view at the mocks. `DEMO_PUBLIC=1`: Reset (`POST /api/demo/reset`) puts back the fault switches of the
visitor's own baskets (hub `POST /reset?basket=`); with `X-Demo-Admin` it wipes Plaza, the mocks and Mailpit.
