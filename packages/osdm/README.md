# @pareto/osdm

OSDM types and a small client, shared by Plaza (`apps/plaza-api`) and the two OSDM mocks in `apps/partners`.

- `smapi`: SBB Swiss Mobility API, Ticketing OSDM 1.1.29. `src/smapi.gen.ts` is generated from
  `spec/smapi-ticketing-osdm-1.1.29.yaml` (`pnpm --filter @pareto/osdm gen`); do not edit it by hand.
- `ondemand`: OSDM 3.12 for a pooled shuttle sold as a trip (ContinuousLeg, DEMAND_RESPONSIVE, pickup window),
  trip search, on-hold offers, zones, and the `x-ride-status` extension. Shared schemas come from `smapi`.
- `webhook`: OSDM webhook 3.8 `BookingEvent`.
- `client`: `createOsdmClient({ base, tokenUrl, clientId, clientSecret, requestor })`, client-credentials token cache,
  OSDM headers, `OsdmError` with the Problems.
