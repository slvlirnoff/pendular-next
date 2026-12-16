# Plaza Admin

Back office for the Plaza demo webshop: staff sign-in, basket statistics, orders with the partner timeline, refunds,
customers, on-demand rides, event log, reports and exports. Proposal: https://claude.ai/artifact/9xrzUqSDgUwZ1GFsKFBThe

```sh
pnpm dev:plaza-admin-api   # API on :8792 (/admin/api), PGlite in memory with demo data
pnpm dev:plaza-admin       # web on :5179, proxies /admin/api
```

Demo accounts (login page, demo mode): admin@plaza.demo / plaza-admin, support@plaza.demo / plaza-support,
ops@mybuxi.demo / plaza-mybuxi, ops@sbb.demo / plaza-sbb.

- **Roles**: admin (everything, settings), support (refunds up to CHF 200, cancel, resend), operator (only its own
  bookings, revenue and shuttle rides).
- **Data**: `@pareto/plaza-db`, shared with the webshop. `PLAZA_DATABASE_URL` for Postgres, else PGlite
  (`PLAZA_PGLITE_DIR` keeps it on disk). An empty shop is seeded unless `PLAZA_ADMIN_SEED=0`.
- **Exports**: every list exports what is filtered (CSV UTF-8 with semicolons, Excel, JSON); reports also as PDF.
  Column titles follow the screen language. Every export and action goes to the audit log.
- **Demo tools** (`#/demo`, linked from the shop's demo dashboard `/demo`, not from the admin's screens): the demo
  staff accounts (one click signs in) and the partner fault switches (admin role). `VITE_PLAZA_SHOP_URL` (default
  `http://localhost:5180/`, deploy `/`) for the link back. The login page and Settings show neither.
- **Partner faults** (demo tools): with `PARTNERS_HUB_URL` and `DEMO_ADMIN_TOKEN` set, switches are sent to each mock's
  `POST /console/faults` (`*_MOCK_URL`, default ports 8801-8804); without them they are only saved.
- **Webhook replay** (Event log): with `PLAZA_API_URL` set, a webhook event is posted again to the shop API.
- Other env: `PLAZA_ADMIN_SECRET` (32+ characters; random per start otherwise), `PLAZA_ADMIN_DEMO=0` hides the demo
  accounts, `PLAZA_ADMIN_SECURE=1` for a secure cookie, `PLAZA_ADMIN_PORT`, `PLAZA_ADMIN_HOST`.
- Dates dd.mm.yyyy and 24 h in Europe/Zurich; EN, DE, FR (English fallback, `test/i18n.test.ts` checks keys).
