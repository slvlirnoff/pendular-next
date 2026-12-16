# @pareto/plaza-db

The Plaza database, shared by the webshop (`apps/plaza-api`) and the admin (`apps/plaza-admin-api`).

- `schema.ts`: ordered SQL migrations (never edit one that shipped, add the next). Tables follow the webshop plan's
  data model: customer, basket, basket_item, orders (`order` is reserved in SQL), booking, ticket, refund, event,
  plus the admin's staff_user, audit_log and setting.
- `types.ts`: row types.
- `client.ts`: `openDb()` uses `PLAZA_DATABASE_URL` (Postgres, e.g. `postgres://plaza:plaza@localhost:5432/plaza`)
  or PGlite in process (`PLAZA_PGLITE_DIR` on disk, absent = in memory), then runs the migrations.
- `seed.ts`: `seedShop(db, { now })` fills the shop tables with about 500 demo baskets over 60 days (deterministic).
  Demo prices only; real prices come from the OSDM gateways.

A booking keeps its Plaza id when a SMAPI hold is extended (release and rebook); `gateway_booking_id` changes.
Events carry `basket_id` for correlation and a `direction` (outbound, inbound, webhook, internal).
