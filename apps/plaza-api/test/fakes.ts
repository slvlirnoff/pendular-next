/**
 * Small in-process stand-ins for the partners, enough for Plaza's own tests. The real mocks
 * (apps/partners) are richer; these only answer the calls Plaza makes, in the partners' JSON.
 */
import { Hono } from 'hono';

export interface FakeState {
  calls: string[];
  /** Faults: refuse the next confirmation of this gateway; no ride left. */
  failConfirm?: 'smapi' | 'ondemand';
  confirmTimeoutOnce?: boolean;
  rideFull?: boolean;
  bookings: Map<string, { status: string; offerId: string; fulfilled?: boolean; pax: string[] }>;
  refunds: { payment_intent: string; amount: number }[];
  sessions: Map<string, Record<string, unknown>>;
  lastBooking?: { passengerSpecifications: unknown[]; purchaser?: unknown };
}

export function fakeState(): FakeState {
  return { calls: [], bookings: new Map(), refunds: [], sessions: new Map() };
}

const HOLD_MIN = 15;

function osdm(name: 'smapi' | 'ondemand', st: FakeState, now: () => Date) {
  const app = new Hono();
  let n = 0;
  app.use(async (c, next) => {
    st.calls.push(`${name} ${c.req.method} ${new URL(c.req.url).pathname}`);
    await next();
  });
  app.post('/oauth2/v2.0/token', (c) => c.json({ access_token: `${name}-token`, expires_in: 3600 }));
  app.post('/oauth/token', (c) => c.json({ access_token: `${name}-token`, expires_in: 3600 }));
  app.get('/zones', (c) => c.json({ zones: [{ id: 'odv_31', name: 'Gotthard', carrier: { ref: 'mybuxi' }, polygon: { type: 'Polygon', coordinates: [] } }] }));
  app.post('/trips-collection', async (c) => {
    const q = await c.req.json<{ departureTime: string }>();
    const at = Date.parse(q.departureTime);
    const trips = [-15, 0, 15].map((m, i) => {
      const start = new Date(at + m * 60_000).toISOString();
      const end = new Date(at + (m + 10) * 60_000).toISOString();
      return {
        id: `TRIP-${i}`,
        duration: 'PT9M',
        direction: 'OUT_BOUND',
        startTime: start,
        endTime: new Date(at + (m + 19) * 60_000).toISOString(),
        transfers: 0,
        legs: [{ id: 'L1', continuousLeg: { start: { id: 'urn:uic:stn:8505100' }, end: { id: 'geo:46.5985,8.5031' }, service: { continuousMode: 'DEMAND_RESPONSIVE', mode: 'BUS', publishedServiceName: 'myBuxi Gotthard', operatingDayRef: null, journeyRef: null, originText: '', destinationText: '' }, timeWindowStart: start, timeWindowEnd: end } }],
        ...(i === 0 ? { 'x-seatsAvailable': -1 } : { 'x-seatsAvailable': 3 }),
      };
    });
    return c.json({ trips });
  });
  app.post('/offers', async (c) => {
    const q = await c.req.json<{ anonymousPassengerSpecifications: { externalRef: string; type?: string; cards?: { code: string }[] }[]; tripIds?: string[] }>();
    if (name === 'ondemand' && st.rideFull) return c.json({ offers: [], problems: [{ code: 'NO_SEATS', title: 'Ride full', detail: 'no seat left on this ride' }] });
    const pax = q.anonymousPassengerSpecifications;
    const each = (p: { type?: string; cards?: { code: string }[] }) => {
      if (name === 'ondemand') return 800; // every traveller takes a seat
      if (p.type === 'FAMILY_CHILD' || p.cards?.some((x) => x.code === 'JUNIOR' || x.code.startsWith('GA'))) return 0;
      const full = p.type === 'YOUTH' ? 3320 : 6640;
      return p.cards?.some((x) => x.code === 'HALBTAX') ? full / 2 : full;
    };
    const amount = pax.reduce((s, p) => s + each(p), 0);
    return c.json({
      offers: [
        { offerId: `${name}-O${++n}`, summary: name === 'smapi' ? '2nd class' : 'Single ride', createdOn: now().toISOString(), preBookableUntil: new Date(now().getTime() + 3600_000).toISOString(), passengerRefs: pax.map((p) => p.externalRef), admissionOfferParts: [{ id: 'A1', price: { amount, currency: 'CHF', scale: 2 } }] },
      ],
    });
  });
  app.post('/bookings', async (c) => {
    const q = await c.req.json<{ offers: { offerId: string }[]; passengerSpecifications: unknown[]; purchaser?: unknown }>();
    st.lastBooking = q;
    const id = `${name}-BK${++n}`;
    st.bookings.set(id, { status: 'PREBOOKED', offerId: q.offers[0]!.offerId, pax: (q.passengerSpecifications as { externalRef: string }[]).map((p) => p.externalRef) });
    return c.json({ booking: { id, bookingCode: id.toUpperCase(), createdOn: now().toISOString(), passengers: [], confirmationTimeLimit: new Date(now().getTime() + HOLD_MIN * 60_000).toISOString() } });
  });
  // One ticket per traveller, as the mocks issue them.
  const fulfillments = (id: string) => st.bookings.get(id)!.pax.map((ref) => fulfillment(id, ref));
  const fulfillment = (id: string, ref: string) => ({ id: `F-${id}-${ref}`, status: 'FULFILLED', bookingRef: id, createdOn: now().toISOString(), controlNumber: `CN-${id}-${ref}`, fulfillmentParts: [{ passengerRef: ref, isMandatory: null, securePaperOnly: null }], fulfillmentDocuments: [{ format: 'PDF', medium: 'PDF', type: 'TICKET', content: Buffer.from('%PDF-1.4 demo').toString('base64') }, { format: 'AZTEC', medium: 'BARCODE', type: 'TICKET', content: `QR-${id}-${ref}` }] });
  app.post('/bookings/:id/fulfillments', (c) => {
    const id = c.req.param('id');
    const b = st.bookings.get(id);
    if (!b) return c.json({ problems: [{ title: 'unknown booking' }] }, 404);
    if (st.failConfirm === name) return c.json({ problems: [{ code: 'CONFIRM', title: 'Confirmation refused', detail: 'seat no longer available' }] }, 409);
    b.status = 'FULFILLED';
    b.fulfilled = true;
    if (st.confirmTimeoutOnce && name === 'smapi') {
      st.confirmTimeoutOnce = false;
      return c.json({ problems: [{ title: 'timeout' }] }, 504);
    }
    return c.json({ fulfillments: fulfillments(id) });
  });
  app.get('/bookings/:id', (c) => {
    const id = c.req.param('id');
    const b = st.bookings.get(id);
    if (!b) return c.json({ problems: [{ title: 'unknown' }] }, 404);
    return c.json({ booking: { id, createdOn: now().toISOString(), passengers: [], fulfillments: b.fulfilled ? fulfillments(id) : [] } });
  });
  app.delete('/bookings/:id', (c) => {
    const b = st.bookings.get(c.req.param('id'));
    if (b) b.status = 'RELEASED';
    return c.body(null, 204);
  });
  app.post('/bookings/:id/on-hold-offer', (c) =>
    c.json({ onHoldOffer: { id: 'OH1', summary: '', createdOn: now().toISOString(), validFrom: now().toISOString(), validUntil: new Date(now().getTime() + 30 * 60_000).toISOString(), onHoldFee: { id: 'F', price: { amount: 0, currency: 'CHF' }, isProviderFee: true }, deposit: { amount: 0, currency: 'CHF' }, increasedTTL: 'PT30M' } }),
  );
  app.patch('/bookings/:id/on-hold-offer/:oh', (c) => c.json({}));
  app.post('/bookings/:id/refund-offers', (c) => {
    const id = c.req.param('id');
    return c.json({ refundOffers: [{ id: `RO-${id}`, status: 'PROPOSED', createdOn: now().toISOString(), validFrom: now().toISOString(), validUntil: now().toISOString(), fulfillments: [], refundFee: { amount: 200, currency: 'CHF', scale: 2 }, refundableAmount: { amount: name === 'smapi' ? 3120 : 800, currency: 'CHF', scale: 2 } }] });
  });
  app.patch('/bookings/:id/refund-offers/:ro', (c) => {
    const id = c.req.param('id');
    st.bookings.get(id)!.status = 'REFUNDED';
    return c.json({ refundOffer: { id: c.req.param('ro'), status: 'CONFIRMED', refundableAmount: { amount: name === 'smapi' ? 3120 : 800, currency: 'CHF', scale: 2 }, refundFee: { amount: 200, currency: 'CHF', scale: 2 } } });
  });
  app.get('/bookings/:id/x-ride-status', (c) =>
    c.json({ bookingId: c.req.param('id'), status: 'TIME_CONFIRMED', window: { start: '2026-12-19T09:07:00.000Z', end: '2026-12-19T09:09:00.000Z' }, coRiders: 1, updatedAt: now().toISOString() }),
  );
  return app;
}

function stripe(st: FakeState) {
  const app = new Hono();
  let n = 0;
  app.post('/v1/checkout/sessions', async (c) => {
    const f = new URLSearchParams(await c.req.text());
    const id = `cs_test_${++n}`;
    let amount = 0;
    for (const [k, v] of f) if (k.endsWith('[unit_amount]')) amount += Number(v);
    const s = { id, object: 'checkout.session', url: `http://stripe.test/pay/${id}`, client_reference_id: f.get('client_reference_id'), metadata: { basket_id: f.get('metadata[basket_id]') }, amount_total: amount, payment_status: 'unpaid', status: 'open', payment_intent: `pi_${n}` };
    st.sessions.set(id, s);
    st.calls.push(`stripe POST /v1/checkout/sessions ${amount}`);
    return c.json(s);
  });
  app.get('/v1/checkout/sessions/:id', (c) => c.json(st.sessions.get(c.req.param('id'))));
  app.post('/v1/checkout/sessions/:id/expire', (c) => {
    const s = st.sessions.get(c.req.param('id'))!;
    s.status = 'expired';
    return c.json(s);
  });
  app.post('/v1/refunds', async (c) => {
    const f = new URLSearchParams(await c.req.text());
    st.refunds.push({ payment_intent: f.get('payment_intent')!, amount: Number(f.get('amount')) });
    return c.json({ id: `re_${st.refunds.length}`, object: 'refund', amount: Number(f.get('amount')), status: 'succeeded' });
  });
  return app;
}

export const fakeApps = (st: FakeState, now: () => Date) => ({ smapi: osdm('smapi', st, now), ondemand: osdm('ondemand', st, now), stripe: stripe(st) });

/** A fetch that routes by host to the fakes. */
export function fakeFetch(st: FakeState, now: () => Date): typeof fetch {
  const a = fakeApps(st, now);
  const apps: Record<string, Hono> = { 'smapi.test': a.smapi, 'ondemand.test': a.ondemand, 'stripe.test': a.stripe };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const app = apps[new URL(req.url).hostname];
    if (!app) throw new Error(`no fake for ${req.url}`);
    return app.fetch(req);
  }) as typeof fetch;
}
