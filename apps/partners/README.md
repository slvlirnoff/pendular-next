# Plaza demo partners (`@pareto/partners`)

Mocks of the four outside services Plaza talks to, each with a console, plus a hub that serves the
"Behind the scenes" panel. Everything else in Plaza is real; swapping a base URL (and credentials) moves
Plaza to the real partner. Every page a mock shows says it is a mock, and none uses a partner's logo.

```sh
pnpm dev:partners          # hub + 4 mocks, and Mailpit if a binary or Docker is there
pnpm vitest run apps/partners packages/osdm
```

| Port | Mock | Imitates | Console |
|---|---|---|---|
| 8800 | hub | Behind the scenes panel (`/panel.js`), `/events`, `/state`, `/reset`, `/faults` | `/` |
| 8801 | SwissPass | SwissPass login, OpenID Connect (code + PKCE S256, RS256 ID token) | `/console` |
| 8802 | Stripe | Checkout Sessions, Payment Intents, Refunds, signed webhooks (works with `stripe` SDK) | `/console` |
| 8803 | SBB SMAPI | Swiss Mobility API, Ticketing OSDM 1.1.29 (`packages/osdm/spec`), Azure AD client credentials | `/console` |
| 8804 | mybuxi | mybuxi Gotthard through OSDM 3.12: on-demand rides sold as trips | `/console` |
| 1025 / 8025 | Mailpit | the e-mails Plaza sends (SMTP / inbox) | `/` |

Interfaces Plaza relies on are in the project file `plaza/partner-contract.md`. Shared OSDM types and a client
are in `packages/osdm`.

## Credentials (demo)

- SwissPass: client `plaza-demo` / `plaza-demo-secret`, redirect URIs on `localhost:`, `127.0.0.1:` or
  `https://paths-demo.pwt.ch/` (`SWISSPASS_CLIENTS` = JSON list to change). Personas: Anna Muster (adult),
  Luca Bianchi (adult), Mia Keller (teenager), or a new one ("Register now"). The log-in page asks e-mail, then password;
  every demo account's password is `demo`. Profile: name, birth date, e-mail, phone. Travel cards
  with the scope `travelcards`: Anna holds a Half Fare travelcard, Luca a GA travelcard 2nd class
  (`GET /api/travel-cards` with the access token; `GET /api/customers/{sub}/travel-cards` with the client's
  Basic auth, for the live check before a hold). Fault `card_cancelled` shows every card as cancelled.
- Stripe: any `sk_test_…` key; webhooks to `STRIPE_WEBHOOK_URL` (default `http://localhost:8791/api/webhooks/stripe`)
  signed with `STRIPE_WEBHOOK_SECRET` (default `whsec_mock_plaza`). Test cards on the pay page: 4242 succeeds,
  9995 is declined, 3155 asks for 3-D Secure; the card form takes only these (expiry MM/YY, any CVC), any
  other number is turned away. Password and CVC never reach the event log.
- Demo helper (`src/shared/demoHelper.ts`): on the SwissPass log-in and Stripe payment pages only, a purple panel that
  types a demo person or a test card into the form. Closed by default ("Demo helper" button, bottom right), ✕ or Esc
  closes it; it submits only if its box is ticked. Scripts and tests can still POST `persona=<sub>&action=pick` to
  `/authorize`, and `card=<number>&action=pay` to `/pay/:id`.
- SMAPI: token at `{SMAPI}/oauth2/v2.0/token` (or `/{tenant}/oauth2/v2.0/token`), client `plaza-demo` / `plaza-demo-secret`
  (Paths, which shows the price of its trains from here with `FARES_OSDM`: client `paths` / `paths-demo-secret`).
  A trip is priced as one ticket: the tariff km of all its train legs added up.
- mybuxi: token at `{ONDEMAND}/oauth/token`, same client (Paths, which asks the seats at the pick-ups it plans:
  client `paths` / `paths-demo-secret`, header `Requestor: paths`); webhooks (OSDM BookingEvent) to `ONDEMAND_WEBHOOK_URL`
  (default `http://localhost:8812/x-perron/webhooks/osdm`, mybuxi's Perron, which passes them on to Plaza), bearer
  `ONDEMAND_WEBHOOK_TOKEN` if set.
- Perrons (apps/perron): client `perron` / `perron-demo-secret` at SMAPI and mybuxi, for live checks and the portal.

## Operator cancels one rider (mybuxi)

`POST /bookings/{id}/fulfillments/{fid}/x-operator-cancel` `{ reason }` (Perron client, or the console's
"Cancel for this rider"): reasons `passenger_hotline_cancel`, `service_disruption`, `vehicle_unavailable`. The
fulfilment goes to `CANCELLED` with `x-cancellation` (by, reason, at); the others stay. The webhook is
`FULFILLMENT_CHANGED` with `fulfillmentIds` and `passengerIds`; when the last rider goes, the booking is cancelled.
A refund offer over a cancelled fulfilment is refused (409 `CANCELLED_BY_OPERATOR`): the marketplace pays back.

Many at once (not OSDM, the Perron portal): `POST /x-operator-cancel` `{ reason, fulfillments?: [{bookingId,
fulfillmentId}], runs?: [poolId], basketId? }` cancels the tickets named and every confirmed ticket on the runs named,
one `FULFILLMENT_CHANGED` per booking; seeded rides of others on those runs are taken off (not with `basketId`, which
limits it to that basket's bookings). Answer `{ cancelled, dropped, skipped, refused }`.
`GET /x-operations?from=&to=` (not OSDM): the vans and the runs (a run = a van trip pooling rides; each ride with its
booking, ride status, seats, and riders with fulfilment, ticket status and the mybuxi pass or card they showed).
These back-office routes (and the per-fulfilment `x-operator-cancel`, `x-passes/:number/x-cancel`) answer only the
Perron's client (`ONDEMAND_PERRON_CLIENT_ID`, default `perron`); any other token gets 403, and Caddy does not publish them.

Send `X-Plaza-Basket: B-…` on every call: the panel and consoles group what happens by basket.

## Several travellers in one booking

One person books for others (e.g. a parent for their partner and children). The OSDM mocks price and ticket
each traveller on their own and keep the purchaser apart:

- SMAPI: one admission part per passenger, priced by age and cards: under 6 free, 6-15 half fare (free with a
  Junior card when someone 16+ travels too), Half Fare halves, GA covers its class (GA 2nd: 1st class = the
  difference). One ticket (fulfillment, PDF + QR) per passenger.
- mybuxi: one seat per traveller, small children included; CHF 8 adult, 4 for 6-15, 0 under 6. A van seats 7:
  more gives 422 `PARTY_TOO_LARGE`. The seat count comes from `parameters.numberOfPassengers`, else
  `anonymousPassengerSpecifications`, else `passengers`. Each trip has `x-seatsAvailable` (seats left after the party).
  A booking may name the pick-up window the shop showed (`x-pickupWindow` {start, end} on the offer it books): kept
  when it holds the pick-up and lies within 15 min of it, so the booking, the portal and Pocket show it; narrowing
  stays inside it.
- Bookings refuse an offer for a passenger it was not priced for (400 `PASSENGER_NOT_IN_OFFER`) and duplicate
  `externalRef`s. Consoles and the panel show the purchaser and every traveller with year of birth, cards and price.

- Refunds go by `fulfillmentIds`: a ticket already refunded is left out of "refund all" and refused when named
  (409 `ALREADY_REFUNDED`), and the fee covers only the tickets refunded. A mybuxi rider's refund frees their seat.
- Tickets go only to travellers the booked offers cover: `passengerSpecifications` may list the whole family
  while only two of them take the shuttle.

## Public demo and privacy

`DEMO_PUBLIC=1` (set in `deploy/plaza/compose.yml`): visitors see only their own basket (`?basket=B-…` on
`/state`, `/events`, `/mail/messages`, consoles); the view of every basket, global fault switches and a full
reset need `X-Demo-Admin` = `DEMO_ADMIN_TOKEN` (no token = nobody). Fault switches with a basket apply to that
basket's requests only; Reset with a basket puts its switches back. Mailpit is not published in that setup.
Recorded bodies mask `client_secret`, `code_verifier` and the `Authorization` value.

## Fault switches

Set in the panel footer or the consoles (`POST /console/faults?basket=…`; without a basket = for everyone, admin):
SwissPass `sign_in_cancelled`, `token_error`; Stripe `decline_all`, `webhook_delay_s`, `webhook_duplicate`,
`webhook_drop`; SMAPI `confirm_timeout`, `offers_unavailable`, `accept_on_hold`; mybuxi `shuttle_full`,
`auto_play`, `webhook_drop`, `webhook_delay_s`. Reset (hub `POST /reset`, at most every `DEMO_RESET_EVERY_S`)
clears all mocks and Mailpit.

## Errors Plaza should expect

The mocks answer OSDM problems (`{ problems: [...] }`). Some statuses go beyond SMAPI 1.1.29's list, e.g. 409 on
POST /bookings (`OFFER_ALREADY_BOOKED`, `NO_AVAILABILITY`), on fulfillments (`BOOKING_NOT_CONFIRMABLE`) and on
refunds: handle any 4xx by its problem code. Holds last 15 min (SMAPI and mybuxi); a Stripe Checkout
Session lasts at least 30 min, so Plaza must check the holds (or extend them) when payment completes.

## mybuxi model

Zone `odv_31` of the national GTFS-Flex feed (j27, `data/mybuxi-gotthard.json`): hours Sun-Thu 06:00-01:00,
Fri/Sat to 02:00, book 30 min to 14 days ahead. Four vans, pooling within 10 min and 1.5 km / 2.5 km, a
pickup window of ±`ONDEMAND_WINDOW_MIN` (15) narrowed when the ride is confirmed. Ride status in
`GET /bookings/{id}/x-ride-status` and webhooks (`BOOKING_TRIP_CHANGED`, `BOOKING_CONFIRMED`,
`FULFILLMENT_AVAILABLE`); Play / Next in the console move a ride along. Drive times are straight-line × 1.4
at 45 km/h (no road network). Airolo is outside the zone.

## Env

`PARTNERS_HOST` (127.0.0.1), `PARTNERS_HUB_PORT`, `SWISSPASS_PORT`, `STRIPE_MOCK_PORT`, `SMAPI_PORT`, `ONDEMAND_PORT`,
`PARTNERS_PUBLIC_BASE` (e.g. `https://paths-demo.pwt.ch/partners`, or one `*_PUBLIC_URL` per mock),
`MAILPIT_API` (http://localhost:8025), `MAILPIT_PUBLIC_URL`, `DEMO_PUBLIC`, `DEMO_ADMIN_TOKEN`, `DEMO_RESET_EVERY_S`, plus the
webhook and client variables above. Deploy: `deploy/plaza` (the whole demo on one host; the mocks under `/partners/<name>/`).

## mybuxi passes and cards (tariff.ts)

Tariff of mybuxi Gotthardregion (mybuxi.ch, read 16.12.2026), one fare zone in the demo: single ride CHF 8,
children under 12 free with an adult, 12-15 half; Half Fare and GA not accepted.

- Sell: `POST /offers` with `nonTripSearchCriteria.validFrom` and `offerSearchCriteria.productTags`
  (`MYBUXI_WEEK` CHF 60, `MYBUXI_MONTH` CHF 90, `MYBUXI_10` CHF 55), one passenger; book and fulfil as usual.
  The fulfillment's `controlNumber` is the pass number (`MBX-W-…`, `MBX-M-…`, `MBX-10-…`).
- Show on a ride: a `CardReference` with `issuer: '9039'` in the passenger's `cards`: `TRAVEL_PASS`
  (weekly/monthly, personal: date of birth checked on the offer, name on the booking), `MULTI_RIDE`
  (10-ride card, transferable, one field per rider taken on prebooking, given back on release or refund),
  `LOYALTY_CARD` `GOTTHARD_MEMBER` / `ANDERMATT_GUEST` (10 % off single rides, any card number).
- The offer part says what was applied (`appliedReductions`, `summary`), or why not (`x-cardRefused`, full fare).
- Seeded pass bought outside Plaza: `MBX-M-MIA621`, monthly, Mia Keller (2009-06-21), valid from 5 days before the
  last reset; Pocket links it to a child profile by its number.
- `GET /x-passes/:number` (not OSDM): validity, fields left and the holder (name, birth date: the Perron's holder
  check). `POST /x-passes/:number/x-cancel` (authed, the provider cancels a pass: status `cancelled`; used by the
  mybuxi Perron portal). A pass is refunded in full before its first day,
  a 10-ride card only while unused.
