# @pareto/plaza-db

The Plaza database, shared by the webshop (`apps/plaza-api`) and the admin (`apps/plaza-admin-api`).

- `schema.ts`: ordered SQL migrations (never edit one that shipped, add the next). Tables follow the webshop plan's
  data model: customer, basket, basket_item, orders (`order` is reserved in SQL), booking, ticket, refund, event,
  plus the admin's staff_user, audit_log and setting. Each migration runs as one SQL script in a transaction.
- Travel party (`003_travel_party`): one person often books for others (partner, children). `traveller` is a
  basket's party (position 0 = booker; names, birth date, fare type adult/child/infant, travel card, OSDM passenger
  ref; the booker may not travel); `companion` holds the people a customer saved to book for again. `basket_item.travellers` lists the
  `traveller_id`s an offer covers with fare type and card; each ticket names its `traveller_id`.
- `types.ts`: row types.
- `client.ts`: `openDb()` uses `PLAZA_DATABASE_URL` (Postgres, e.g. `postgres://plaza:plaza@localhost:5432/plaza`)
  or PGlite in process (`PLAZA_PGLITE_DIR` on disk, absent = in memory), then runs the migrations. The webshop
  and the admin may start together on one database: `migrate()` takes an advisory lock per migration.
  Importing the package sets node-postgres parsers for numeric and bigint process wide.
- `seed.ts`: `seedShop(db, { now })` fills the shop tables with about 450 demo baskets over 60 days, with travel parties (deterministic).
  Demo prices only; real prices come from the OSDM gateways.

A booking keeps its Plaza id when a SMAPI hold is extended (release and rebook); `gateway_booking_id` changes.
Events carry `basket_id` for correlation and a `direction` (outbound, inbound, webhook, internal).
