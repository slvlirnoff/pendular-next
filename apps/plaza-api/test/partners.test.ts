/**
 * Plaza against the real partner mocks (apps/partners), in-process: the hub and four mocks on ports, Plaza's
 * API on a port too, so Stripe and mybuxi webhooks reach it. The fakes in test/fakes.ts share Plaza's own
 * assumptions; this test does not (review of PR 242, round 1).
 * Flow: a family of four from a Paths link (train Zürich HB → Andermatt + mybuxi to Realp), booked by someone
 * who stays home, hold, "More time", Stripe Checkout with the 4242 test card, webhook, tickets, ride status, refund.
 * Plaza's OSDM calls go through the providers' Perrons (apps/perron), as in the demo; mybuxi's webhooks reach Plaza
 * through its Perron.
 */
import { serve } from '@hono/node-server';
import { pgClient, pgliteClient } from '@pareto/plaza-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configFromEnv, createPartners } from '../../partners/src/partners.js';
import { createPerron } from '../../perron/src/perron.js';
import { perronClient } from '../src/partners/perron.js';
import { plazaApp } from '../src/app.js';
import { eventBus } from '../src/events.js';
import { memoryMailer } from '../src/mail.js';
import { onDemandGateway, smapiGateway } from '../src/partners/osdm.js';
import { stripeGateway } from '../src/partners/stripe.js';
import type { SwissPass } from '../src/partners/swisspass.js';
import { shop } from '../src/shop.js';
import { dbStore } from '../src/store.js';

const BASE = 18700;
const url = (n: number) => `http://127.0.0.1:${BASE + n}`;
const PLAZA = BASE + 91;

/** Two days ahead, 08:09 Zurich (07:09Z in winter): inside mybuxi's hours and booking horizon. */
const day = (() => {
  const d = new Date(Date.now() + 2 * 86400_000);
  return d.toISOString().slice(0, 10);
})();
const z = (hhmm: string) => `${day}T${hhmm}:00Z`;
const payload = Buffer.from(
  JSON.stringify({
    from: { name: 'Zürich HB', stop: '8503000' },
    to: { name: 'Realp' },
    departure: z('07:09'),
    arrival: z('09:24'),
    via: ['8505119'],
    travellers: [{ kind: 'adult', card: 'half' }, { kind: 'adult', card: 'ga' }, { kind: 'child', age: 13, card: 'junior' }, { kind: 'child', age: 4 }],
    legs: [
      { line: 'IR 26', operator: 'SBB', from: 'Zürich HB', to: 'Göschenen', fromStop: '8503000', toStop: '8505119', departure: z('07:09'), arrival: z('08:44') },
      { line: 'R', operator: 'MGB', from: 'Göschenen', to: 'Andermatt', fromStop: '8505119', toStop: '8505165', departure: z('08:52'), arrival: z('09:01') },
      { mode: 'ondemand', line: 'mybuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Realp', fromStop: '8505165', fromCoord: [8.5947, 46.6366], toCoord: [8.5031, 46.5985], departure: z('09:05'), arrival: z('09:24'), window: { start: z('09:05'), end: z('09:15') } },
    ],
  }),
).toString('base64url');

const year = Number(day.slice(0, 4));
const family = [
  { id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'half-fare' },
  { id: '', firstName: 'Marco', lastName: 'Muster', birthDate: '1986-11-02', card: 'ga' },
  { id: '', firstName: 'Lea', lastName: 'Muster', birthDate: `${year - 13}-03-01`, card: 'junior' },
  { id: '', firstName: 'Nino', lastName: 'Muster', birthDate: `${year - 4}-06-01`, card: 'none' },
];
/** The grandmother books and pays; she does not travel. */
const booker = { firstName: 'Rosa', lastName: 'Muster', email: 'rosa.muster@example.ch', phone: '+41 79 555 01 12' };

async function until<T>(fn: () => Promise<T | undefined | null | false>, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

let close: () => Promise<void>;
let call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any; res: Response }>;
let mail: ReturnType<typeof memoryMailer>;
let db: Awaited<ReturnType<typeof pgliteClient>>;
let stripeDown = false;

beforeAll(async () => {
  process.env.STRIPE_WEBHOOK_URL = `http://127.0.0.1:${PLAZA}/api/webhooks/stripe`;
  process.env.ONDEMAND_WEBHOOK_URL = `${url(12)}/x-perron/webhooks/osdm`;
  const cfg = configFromEnv({
    PARTNERS_HUB_PORT: String(BASE), SWISSPASS_PORT: String(BASE + 1), STRIPE_MOCK_PORT: String(BASE + 2), SMAPI_PORT: String(BASE + 3), ONDEMAND_PORT: String(BASE + 4),
    PARTNERS_HUB_PUBLIC_URL: url(0), SWISSPASS_PUBLIC_URL: url(1), STRIPE_MOCK_PUBLIC_URL: url(2), SMAPI_PUBLIC_URL: url(3), ONDEMAND_PUBLIC_URL: url(4),
    MAILPIT_API: 'http://127.0.0.1:9', DEMO_RESET_EVERY_S: '0',
  });
  const partners = createPartners(cfg);
  const servers = [serve({ fetch: partners.hub.app.fetch, port: BASE, hostname: '127.0.0.1' }), ...partners.mocks.map((m) => serve({ fetch: m.app.fetch, port: m.info.port, hostname: '127.0.0.1' }))];

  // The providers' Perrons in front of the SMAPI and mybuxi mocks.
  const pc = { client: { id: 'perron', secret: 'perron-demo-secret' }, marketplaces: [{ name: 'Plaza', key: 'plaza-test-key', webhookUrl: `http://127.0.0.1:${PLAZA}/api/webhooks/osdm` }] };
  const sbbPerron = createPerron({ ...pc, id: 'sbb', name: 'SBB', code: '1185', upstream: url(3), tokenUrl: `${url(3)}/oauth2/v2.0/token`, publicUrl: url(11) });
  const mybuxiPerron = createPerron({ ...pc, id: 'mybuxi', name: 'mybuxi', code: '9039', upstream: url(4), tokenUrl: `${url(4)}/oauth/token`, publicUrl: url(12), portal: true });
  servers.push(serve({ fetch: sbbPerron.app.fetch, port: BASE + 11, hostname: '127.0.0.1' }), serve({ fetch: mybuxiPerron.app.fetch, port: BASE + 12, hostname: '127.0.0.1' }));

  // PLAZA_TEST_DATABASE_URL: the same on a real Postgres (in a schema of its own), which refuses some SQL PGlite takes.
  const pgUrl = process.env.PLAZA_TEST_DATABASE_URL;
  if (pgUrl) {
    const schema = `plaza_partners_${Date.now()}`;
    await pgClient(pgUrl).query(`create schema ${schema}`);
    const u = new URL(pgUrl);
    u.searchParams.set('options', `-c search_path=${schema}`);
    db = pgClient(u.toString()) as unknown as typeof db;
  } else db = await pgliteClient();
  const store = await dbStore(db);
  const bus = eventBus(store);
  mail = memoryMailer();
  const creds = { clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret' };
  const smapi = smapiGateway({ base: url(11), tokenUrl: `${url(11)}/oauth2/v2.0/token`, ...creds });
  const ondemand = onDemandGateway({ base: url(12), tokenUrl: `${url(12)}/oauth/token`, ...creds });
  const perrons = { smapi: perronClient({ base: url(11), key: 'plaza-test-key' }), ondemand: perronClient({ base: url(12), key: 'plaza-test-key' }) };
  const stripe = stripeGateway({ secretKey: 'sk_test_mock_plaza', webhookSecret: 'whsec_mock_plaza', apiBase: url(2) }, bus.log);
  // Stripe refunds can be made to fail (review of PR 246: a failed card refund must not read as a success).
  const flaky: typeof stripe = { ...stripe, refund: (...a) => (stripeDown ? Promise.reject(new Error('Stripe is not answering')) : stripe.refund(...a)) };
  const s = shop({ store, bus, smapi, ondemand, stripe: flaky, mail, webUrl: 'http://plaza.test', perrons });
  const findBasket = async (bookingId: string) => (await db.query<{ basket_id: string }>('select basket_id from booking where gateway_booking_id = $1 limit 1', [bookingId])).rows[0]?.basket_id ?? null;
  const app = plazaApp({ shop: s, bus, swisspass: {} as SwissPass, stripe, ondemand, findBasket, resetStore: () => store.reset(), webUrl: 'http://plaza.test', partners: {}, adminToken: 'backoffice-test' });
  const plaza = serve({ fetch: app.fetch, port: PLAZA, hostname: '127.0.0.1' });
  await new Promise((r) => setTimeout(r, 50));

  let cookie = '';
  call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${PLAZA}${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
    return { status: res.status, json, res };
  };
  close = async () => {
    plaza.close();
    for (const x of servers) x.close();
  };
});
afterAll(async () => close?.());

describe('Plaza with the partner mocks', () => {
  it('books a family from a Paths link: purchaser who stays home, More time, Stripe, a ticket and QR per traveller, refund', async () => {
    // Basket from Paths: the party is priced before the names are in.
    const b0 = await call('POST', '/api/baskets/from-paths', { payload, lang: 'en' });
    expect(b0.status).toBe(200);
    const id = b0.json.id as string;
    expect(id).toMatch(/^B-[0-9A-F]{20}$/);
    expect(b0.json.segments.map((s: any) => s.problem ?? 'ok')).toEqual(['ok', 'ok']);

    // Names, cards and the person booking.
    const p = await call('PUT', `/api/baskets/${id}/travellers`, { travellers: family, contact: booker });
    expect(p.status).toBe(200);
    const [train, ride] = p.json.segments;
    // mybuxi, Andermatt to Realp, two zones (CHF 8 + 5): 13 + 13 + 6.50 (12-15) + 0 (under 12)
    expect(ride.offer.price.amount).toBe(3250);
    expect(train.offer.price.amount).toBeGreaterThan(0);
    // GA and the under 6 travel free on the train; the Junior card too, with an adult along
    expect(train.offer.perTraveller).toMatchObject({ T2: 0, T3: 0, T4: 0 });

    // Hold: the mocks record Rosa as the purchaser and the four Musters as passengers.
    const h = await call('POST', `/api/baskets/${id}/hold`);
    expect(h.status).toBe(200);
    expect(h.json.status).toBe('held');
    const state = await (await fetch(`${url(0)}/state?basket=${id}`)).json();
    for (const k of ['smapi', 'ondemand']) {
      expect(state[k].bookings[0]).toMatchObject({ purchaser: 'Rosa Muster', status: 'PREBOOKED' });
      expect(state[k].bookings[0].passengers.map((x: { name: string }) => x.name)).toEqual(['Anna Muster', 'Marco Muster', 'Lea Muster', 'Nino Muster']);
    }
    // The pick-up window the basket shows (10 min, as Paths showed it) is the one mybuxi books: its portal, the
    // booking Perron and Pocket read show the same, not mybuxi's own ±15 min.
    const shown = h.json.segments[1].window;
    expect(Date.parse(shown.end) - Date.parse(shown.start)).toBe(10 * 60_000);
    const booked = state.ondemand.rides.find((r: { bookingId: string }) => r.bookingId === h.json.segments[1].booking.id);
    expect([booked.windowStart, booked.windowEnd]).toEqual([shown.start, shown.end]);

    // More time: the hold never gets shorter; SMAPI books a fresh offer, mybuxi extends with an on-hold offer.
    const e = await call('POST', `/api/baskets/${id}/extend`);
    expect(e.status).toBe(200);
    expect(Date.parse(e.json.holdUntil)).toBeGreaterThanOrEqual(Date.parse(h.json.holdUntil));
    expect(Date.parse(e.json.segments[1].booking.holdUntil)).toBeGreaterThan(Date.parse(h.json.segments[1].booking.holdUntil));
    expect(e.json.segments[0].booking.id).not.toBe(h.json.segments[0].booking.id);
    expect(e.json.segments[0].offer.offerId).not.toBe(h.json.segments[0].offer.offerId);

    // Stripe Checkout (≥ 30 min session) and the 4242 test card on the mock's page.
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: booker.email, accept: true });
    expect(c.status).toBe(200);
    expect(c.json.status).toBe('paying');
    const pay = await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    expect(pay.headers.get('location')).toContain(`/order/${id}`);

    // The webhook confirms both bookings: one ticket per traveller and operator, each tied to its traveller.
    const done = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return ['confirmed', 'failed'].includes(r.json.status) && r.json;
    });
    expect(done.status).toBe('confirmed');
    expect(done.segments.map((s: any) => s.tickets.map((k: any) => k.passengerRef))).toEqual([['T1', 'T2', 'T3', 'T4'], ['T1', 'T2', 'T3', 'T4']]);
    for (const s of done.segments) for (const k of s.tickets) expect(k.barcode).toMatch(/^DEMO\|/);
    expect(done.segments[0].tickets[2].barcode).toContain('Lea Muster');

    // PDFs come by the gateways' download links, served under Plaza's link and attached to the e-mail.
    const pdf = await call('GET', `/api/baskets/${id}/segments/S1/tickets/0/ticket.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdf.res.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    await until(async () => mail.box.length > 0);
    expect(mail.box.map((m) => m.to)).toEqual([booker.email]);
    expect(mail.box[0]!.attachments).toHaveLength(8);

    // The admin's tables: one ticket per traveller per operator, a traveller on each.
    const tickets = await db.query<{ n: number; nulls: number }>(
      `select count(*)::int as n, count(*) filter (where traveller_id is null)::int as nulls from ticket join booking on booking.id = ticket.booking_id where booking.basket_id = $1`,
      [id],
    );
    expect(tickets.rows[0]).toEqual({ n: 8, nulls: 0 });
    const booker0 = await db.query<{ n: number }>('select count(*)::int as n from traveller where basket_id = $1 and is_booker', [id]);
    expect(booker0.rows[0]!.n).toBe(0);

    // Ride status from mybuxi, then a refund of the ride.
    const rs = await call('POST', `/api/baskets/${id}/ride-status`);
    expect(rs.json.segments[1].rideStatus?.status).toBeDefined();
    const ro = await call('POST', `/api/baskets/${id}/segments/S2/refund-offer`);
    expect(ro.status).toBe(200);
    const rf = await call('POST', `/api/baskets/${id}/segments/S2/refund`);
    expect(rf.status).toBe(200);
    expect(rf.json.payment.status).toBe('partly-refunded');
    expect(rf.json.segments[1].booking.status).toBe('refunded');
  }, 30_000);

  it('refunds one traveller of a family ("my son can\'t come") with refund offers at both operators, guarded against over-refunds', async () => {
    const id = (await call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    await call('PUT', `/api/baskets/${id}/travellers`, { travellers: family, contact: booker });
    await call('POST', `/api/baskets/${id}/hold`);
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: booker.email, accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    const b = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return r.json.status === 'confirmed' && r.json;
    });
    const pi = b.payment.paymentIntent as string;
    const order = `O-${id}`;
    const stripeRefunds = async () => ((await (await fetch(`${url(0)}/state?basket=${id}`)).json()).stripe.refunds as { amount: number; payment_intent: string }[]).filter((r) => r.payment_intent === pi).map((r) => r.amount);
    const ticketStatus = async () =>
      Object.fromEntries((await db.query<{ id: string; status: string; traveller_id: string; operator: string }>(
        'select k.id, k.status, k.traveller_id, bk.operator from ticket k join booking bk on bk.id = k.booking_id where bk.basket_id = $1 order by k.id', [id])).rows.map((r) => [`${r.operator}:${r.traveller_id.slice(-2)}`, r.status]));
    const fid = (seg: number, who: string) => b.segments[seg].tickets.find((k: any) => k.passengerRef === who).fulfillmentId as string;

    // 1. Lea's refund is offered, then Plaza support refunds her in the admin before the customer confirms.
    const lea = await call('POST', `/api/baskets/${id}/travellers/T3/refund-offer`);
    expect(lea.status).toBe(200);
    const leaOffer = lea.json.travellerRefunds.find((r: any) => r.status === 'offered');
    expect(leaOffer.parts.map((p: any) => p.segId)).toEqual(['S1', 'S2']);
    expect(leaOffer.amount.amount).toBe(650); // free on the train (Junior card), CHF 6.50 on the ride (two zones, half)
    await db.query(`insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, created_by) values ('R-ADM1', $1, $2, $3, 6.5, 'phoned support', 'admin@plaza.demo')`, [order, `BK-${id}-S2`, `T-${fid(1, 'T3')}`]);
    await db.query(`update ticket set status = 'cancelled' where id = $1`, [`T-${fid(1, 'T3')}`]);
    const twice = await call('POST', `/api/baskets/${id}/travellers/T3/refund`);
    expect(twice.status).toBe(409);
    expect(twice.json.error).toBe('already_refunded');
    expect(await stripeRefunds()).toEqual([]);
    // The customer sees Lea's ride ticket as refunded by support.
    const seen = (await call('GET', `/api/baskets/${id}`)).json;
    expect(seen.segments[1].tickets.find((k: any) => k.passengerRef === 'T3').refunded).toMatchObject({ by: 'support', amount: { amount: 650 } });

    // 2. Marco (GA) is not coming: CHF 0 on the train, CHF 13 on the ride. Support has meanwhile refunded CHF 20 of the ride by hand:
    // only CHF 6 is left on that booking (32.50 − 6.50 − 20), so Plaza refuses rather than pay back too much.
    const m1 = await call('POST', `/api/baskets/${id}/travellers/T2/refund-offer`);
    expect(m1.json.travellerRefunds.find((r: any) => r.status === 'offered').amount.amount).toBe(1300);
    await db.query(`insert into refund (id, order_id, booking_id, amount_chf, reason, created_by) values ('R-ADM2', $1, $2, 20, 'goodwill', 'admin@plaza.demo')`, [order, `BK-${id}-S2`]);
    const over = await call('POST', `/api/baskets/${id}/travellers/T2/refund`);
    expect(over.status).toBe(409);
    expect(over.json.error).toBe('over_refund');
    expect(await stripeRefunds()).toEqual([]);
    expect((await ticketStatus())['mybuxi:T2']).toBe('valid');
    await db.query(`delete from refund where id = 'R-ADM2'`);

    // 3. Asked again and confirmed twice at once (double click): it goes through once, at both gateways and Stripe;
    // the others keep their tickets.
    await call('POST', `/api/baskets/${id}/travellers/T2/refund-offer`);
    const both = await Promise.all([call('POST', `/api/baskets/${id}/travellers/T2/refund`), call('POST', `/api/baskets/${id}/travellers/T2/refund`)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const m2 = both.find((r) => r.status === 200)!;
    expect(m2.json.status).toBe('confirmed');
    expect(m2.json.payment).toMatchObject({ status: 'partly-refunded', refunded: 1300 });
    expect(m2.json.segments.map((s: any) => s.booking.status)).toEqual(['confirmed', 'confirmed']);
    expect(m2.json.segments[1].seats).toBe(3);
    expect(m2.json.segments.map((s: any) => s.tickets.find((k: any) => k.passengerRef === 'T2').refunded?.by)).toEqual(['customer', 'customer']);
    expect(await stripeRefunds()).toEqual([1300]);
    expect(await ticketStatus()).toMatchObject({ 'SBB:T1': 'valid', 'SBB:T2': 'cancelled', 'SBB:T3': 'valid', 'SBB:T4': 'valid', 'mybuxi:T1': 'valid', 'mybuxi:T2': 'cancelled', 'mybuxi:T3': 'cancelled', 'mybuxi:T4': 'valid' });
    const rows = (await db.query<{ amount_chf: number; ticket_id: string; created_by: string; stripe_refund_id: string | null }>(`select amount_chf, ticket_id, created_by, stripe_refund_id from refund where order_id = $1 and created_by = 'customer' order by amount_chf`, [order])).rows;
    expect(rows.map((r) => [Number(r.amount_chf), r.ticket_id])).toEqual([[0, `T-${fid(0, 'T2')}`], [13, `T-${fid(1, 'T2')}`]]);
    expect(rows.every((r) => r.stripe_refund_id?.startsWith('re_'))).toBe(true);
    const state = await (await fetch(`${url(0)}/state?basket=${id}`)).json();
    expect(state.ondemand.bookings[0].status).toBe('FULFILLED');
    expect(mail.box.at(-1)!.subject).toContain('refund CHF 13.00');

    // 4. Marco again: nothing left. Anna: only the children would be left on the train.
    expect((await call('POST', `/api/baskets/${id}/travellers/T2/refund-offer`)).json.error).toBe('not_refundable');
    const anna = await call('POST', `/api/baskets/${id}/travellers/T1/refund-offer`);
    expect(anna.status).toBe(409);
    expect(anna.json.error).toBe('child_alone');

    // 5. The whole train after all: only the tickets still valid go to SBB's refund offer.
    const t = await call('POST', `/api/baskets/${id}/segments/S1/refund-offer`);
    expect(t.status).toBe(200);
    expect(t.json.segments[0].refund.fulfillmentIds).toEqual([fid(0, 'T1'), fid(0, 'T3'), fid(0, 'T4')]);
    const tr = await call('POST', `/api/baskets/${id}/segments/S1/refund`);
    expect(tr.status).toBe(200);
    expect(tr.json.segments[0].booking.status).toBe('refunded');
    const total = (await db.query<{ t: number; paid: number }>('select (select sum(amount_chf) from refund where order_id = $1) t, total_chf paid from orders where id = $1', [order])).rows[0]!;
    expect(Number(total.t)).toBeLessThanOrEqual(Number(total.paid));

    // 6. The demo's full reset empties the shop, refunds that name a ticket included.
    const all = await call('POST', '/api/demo/reset');
    expect(all.json).toMatchObject({ ok: true, scope: 'all' });
    for (const t of ['refund', 'ticket', 'booking', 'orders', 'basket']) expect((await db.query<{ n: number }>(`select count(*)::int n from ${t}`)).rows[0]!.n).toBe(0);
  }, 30_000);

  it('says when the card refund fails, lets the customer try again, cancels free tickets without a refund and caps at what is left', async () => {
    const id = (await call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    await call('PUT', `/api/baskets/${id}/travellers`, { travellers: family, contact: booker });
    await call('POST', `/api/baskets/${id}/hold`);
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: booker.email, accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    const b = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return r.json.status === 'confirmed' && r.json;
    });
    const pi = b.payment.paymentIntent as string;
    const order = `O-${id}`;
    const stripeRefunds = async () => ((await (await fetch(`${url(0)}/state?basket=${id}`)).json()).stripe.refunds as { amount: number; payment_intent: string }[]).filter((r) => r.payment_intent === pi).map((r) => r.amount);
    const mails = () => mail.box.filter((m) => m.subject.includes(b.orderNo));

    // Nino (4) travels free: his tickets are cancelled, no Stripe call, and the e-mail says nothing is paid back.
    await call('POST', `/api/baskets/${id}/travellers/T4/refund-offer`);
    const n = await call('POST', `/api/baskets/${id}/travellers/T4/refund`);
    expect(n.status).toBe(200);
    expect(await stripeRefunds()).toEqual([]);
    expect(mails().at(-1)!.subject).toContain('tickets cancelled');
    expect(mails().at(-1)!.text).toContain('nothing to pay back');
    expect(mails().at(-1)!.text).toContain('The other tickets stay valid');
    // A refunded ticket no longer carries its QR content or documents.
    const nino = n.json.segments.map((s: any) => s.tickets.find((k: any) => k.passengerRef === 'T4'));
    for (const k of nino) expect([k.barcode, k.controlNumber, k.documents.length]).toEqual([undefined, undefined, 0]);
    const pdfIndex = b.segments[0].tickets.findIndex((k: any) => k.passengerRef === 'T4');
    expect((await call('GET', `/api/baskets/${id}/segments/S1/tickets/${pdfIndex}/ticket.pdf`)).status).toBe(404);

    // Marco: the gateways confirm, Stripe fails. An error, no "we refunded" e-mail, and the payment shows refund-failed.
    stripeDown = true;
    const before = mails().length;
    await call('POST', `/api/baskets/${id}/travellers/T2/refund-offer`);
    const fail = await call('POST', `/api/baskets/${id}/travellers/T2/refund`);
    stripeDown = false;
    expect(fail.status).toBe(502);
    expect(fail.json.error).toBe('refund_pending');
    expect(mails().length).toBe(before);
    const after = (await call('GET', `/api/baskets/${id}`)).json;
    expect(after.payment.status).toBe('refund-failed');
    expect(after.travellerRefunds.find((r: any) => r.travellerId === 'T2')).toMatchObject({ status: 'confirmed', amount: { amount: 1300 } });
    expect(after.travellerRefunds.find((r: any) => r.travellerId === 'T2').stripeRefundId).toBeUndefined();
    const row = (await db.query<{ stripe_refund_id: string | null }>(`select stripe_refund_id from refund where order_id = $1 and amount_chf > 0 and created_by = 'customer'`, [order])).rows;
    expect(row).toEqual([{ stripe_refund_id: null }]);

    // Try again: paid once, the payment settles, the e-mail goes.
    const retry = await call('POST', `/api/baskets/${id}/travellers/T2/refund`);
    expect(retry.status).toBe(200);
    expect(retry.json.payment).toMatchObject({ status: 'partly-refunded', refunded: 1300 });
    expect(await stripeRefunds()).toEqual([1300]);
    expect(mails().at(-1)!.subject).toContain('refund CHF 13.00');
    expect((await db.query<{ stripe_refund_id: string | null }>(`select stripe_refund_id from refund where order_id = $1 and amount_chf > 0`, [order])).rows[0]!.stripe_refund_id).toMatch(/^re_/);
    expect((await call('POST', `/api/baskets/${id}/travellers/T2/refund`)).status).toBe(409);

    // Support gave CHF 5 back on the ride by hand: the whole ride (Anna 13 + Lea 6.50 at the gateway) pays back what is left, CHF 14.50.
    await db.query(`insert into refund (id, order_id, booking_id, amount_chf, reason, created_by) values ('R-ADM3', $1, $2, 5, 'goodwill', 'admin@plaza.demo')`, [order, `BK-${id}-S2`]);
    const ro = await call('POST', `/api/baskets/${id}/segments/S2/refund-offer`);
    expect(ro.json.segments[1].refund.amount.amount).toBe(1450);
    const rf = await call('POST', `/api/baskets/${id}/segments/S2/refund`);
    expect(rf.status).toBe(200);
    expect((await stripeRefunds()).sort()).toEqual([1300, 1450]);
    const total = (await db.query<{ t: number; paid: number }>('select (select sum(amount_chf) from refund where order_id = $1 and booking_id = $2) t, (select amount_chf from booking where id = $2) paid', [order, `BK-${id}-S2`])).rows[0]!;
    expect(Number(total.t)).toBe(Number(total.paid));
  }, 30_000);
  it('sells a mybuxi weekly pass, then the holder shows it when booking a ride and rides free', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    const anna = family[0]!;
    // Buy: a basket of its own, priced by the operator, the holder is the one traveller. For the two zones of the
    // family's ride (Andermatt / Hospental, Realp / Zumdorf): CHF 60 + 35.
    const b0 = await call('POST', '/api/baskets/passes', { product: 'MYBUXI_WEEK', date: today, zones: ['andermatt-hospental', 'realp-zumdorf'], lang: 'en' });
    expect(b0.status).toBe(200);
    const id = b0.json.id as string;
    expect(b0.json.segments[0]).toMatchObject({ kind: 'pass', offer: { price: { amount: 9500 } }, pass: { product: 'MYBUXI_WEEK', zones: ['andermatt-hospental', 'realp-zumdorf'] }, to: { name: 'mybuxi Andermatt / Hospental + Realp / Zumdorf' } });
    expect((await call('PUT', `/api/baskets/${id}/travellers`, { travellers: family.slice(0, 2), contact: booker })).json.error).toBe('pass_holder');
    expect((await call('PUT', `/api/baskets/${id}/travellers`, { travellers: [anna], contact: booker })).status).toBe(200);
    await call('POST', `/api/baskets/${id}/hold`);
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: booker.email, accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    const done = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return r.json.status === 'confirmed' && r.json;
    });
    const number = done.segments[0].pass.number as string;
    expect(number).toMatch(/^MBX-W-/);
    expect(done.segments[0].tickets[0].controlNumber).toBe(number);
    expect(Date.parse(done.segments[0].pass.validUntil) - Date.parse(done.segments[0].pass.validFrom)).toBe(7 * 86400_000);
    // The e-mail names the pass and its number.
    await until(async () => mail.box.some((m) => m.text?.includes(number)));

    // A ride for the family: Anna shows the pass (free), Marco a Gotthard Member Club card (10 % off).
    const r = (await call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    const withPasses = [{ ...anna, pass: { kind: 'mybuxi-week', number } }, { ...family[1]!, pass: { kind: 'gotthard-member', number: 'GMC-4471' } }, ...family.slice(2)];
    const p = await call('PUT', `/api/baskets/${r}/travellers`, { travellers: withPasses, contact: booker });
    const ride = p.json.segments[1];
    expect(ride.offer.perTraveller).toMatchObject({ T1: 0, T2: 1170, T3: 650, T4: 0 });
    expect(ride.offer.applied.T1).toContain(number);
    // The train is not touched by mybuxi passes.
    expect(p.json.segments[0].offer.applied).toBeUndefined();
    // Someone else's pass: the full fare and the reason, nothing booked with it.
    const wrong = await call('PUT', `/api/baskets/${r}/travellers`, { travellers: [anna, { ...family[1]!, pass: { kind: 'mybuxi-week', number } }, ...family.slice(2)], contact: booker });
    expect(wrong.json.segments[1].offer.perTraveller.T2).toBe(1300);
    expect(wrong.json.segments[1].offer.refused.T2).toMatch(/someone else/);
    // The signed-out shop lists no passes; the admin's item shows the pass each traveller showed.
    expect((await call('GET', '/api/me/passes')).json.passes).toEqual([]);
    await call('PUT', `/api/baskets/${r}/travellers`, { travellers: withPasses, contact: booker });
    const items = await db.query<{ travellers: { pass?: { kind: string; number: string } }[] }>(`select travellers from basket_item where basket_id = $1 and kind = 'ondemand'`, [r]);
    expect(items.rows[0]!.travellers[0]!.pass).toEqual({ kind: 'mybuxi-week', number });

    // A ride the pass covers in full: nothing to pay, so no Stripe page; the booking is confirmed at checkout.
    const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(Date.now() + 86400_000));
    const q = (await call('POST', '/api/rides/search', { from: 'andermatt-bahnhofplatz-gleis-0-sportgeschaeft', to: 'realp-bahnhof-mgb-autoverlad', date: tomorrow, time: '10:05', seats: 1 })).json;
    const free = (await call('POST', '/api/baskets/rides', { option: q.options.find((o: { fits: boolean }) => o.fits), seats: 1 })).json.id as string;
    const fp = await call('PUT', `/api/baskets/${free}/travellers`, { travellers: [{ ...anna, pass: { kind: 'mybuxi-week', number } }], contact: booker });
    expect(fp.json.total).toBe(0);
    await call('POST', `/api/baskets/${free}/hold`);
    const fc = await call('POST', `/api/baskets/${free}/checkout`, { email: booker.email, accept: true });
    expect(fc.status).toBe(200);
    expect(fc.json.status).toBe('confirmed');
    expect(fc.json.payment.url).toBeUndefined();
    expect(fc.json.segments[0].tickets).toHaveLength(1);
    expect(fc.json.orderNo).toBeTruthy();
    // ...and it can be cancelled: nothing to pay back, the seat goes back to mybuxi.
    const fo = await call('POST', `/api/baskets/${free}/segments/S1/refund-offer`);
    expect(fo.status).toBe(200);
    const fr = await call('POST', `/api/baskets/${free}/segments/S1/refund`);
    expect(fr.status).toBe(200);
    expect(fr.json.segments[0].booking.status).toBe('refunded');
    expect(fr.json.refundedTotal).toBe(0);
  }, 30_000);
  it('sells SBB day passes and the Swiss Travel Pass to a family: priced per traveller, More time, paid, one ticket each, one refunded', async () => {
    const zday = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(Date.now() + n * 86400_000));
    const tomorrow = zday(1);
    // Day Pass for Half Fare holders, tomorrow: priced for one adult with a Half Fare card until the travellers are known.
    const b0 = await call('POST', '/api/baskets/products', { product: 'SBB_DAY_PASS', date: tomorrow, travelClass: 2, lang: 'en' });
    expect(b0.status).toBe(200);
    const id = b0.json.id as string;
    expect(b0.json.segments[0]).toMatchObject({ kind: 'pass', gateway: 'smapi', product: { code: 'SBB_DAY_PASS', travelClass: 2 }, offer: { price: { amount: 8100 } } });
    expect(b0.json.party).toEqual([{ kind: 'adult', card: 'half-fare' }]);
    // Someone over 16 without a Half Fare travelcard cannot have one: SBB says so, by name.
    const none = await call('PUT', `/api/baskets/${id}/travellers`, { travellers: [{ ...family[0]!, card: 'none' }], contact: booker });
    expect(none.json.segments[0].offer).toBeUndefined();
    expect(none.json.segments[0].problem).toMatch(/Anna.*Half Fare/);
    // The family: Anna Half Fare CHF 81, Marco GA nothing to pay, Lea Junior card with her parents free, Nino under 6 free.
    const p = await call('PUT', `/api/baskets/${id}/travellers`, { travellers: family, contact: booker });
    expect(p.json.segments[0].offer.perTraveller).toEqual({ T1: 8100, T2: 0, T3: 0, T4: 0 });
    expect(p.json.total).toBe(8100);
    // Valid on the day until 05:00 the next morning.
    const seg = p.json.segments[0];
    expect(Date.parse(seg.product.validUntil) - Date.parse(seg.product.validFrom)).toBe(29 * 3600_000);
    expect((await call('POST', `/api/baskets/${id}/hold`)).json.status).toBe('held');
    const more = await call('POST', `/api/baskets/${id}/extend`);
    expect(more.status).toBe(200);
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: booker.email, accept: true });
    expect(c.status).toBe(200);
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    const done = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return r.json.status === 'confirmed' && r.json;
    });
    expect(done.segments[0].tickets.map((k: { passengerRef: string }) => k.passengerRef)).toEqual(['T1', 'T2', 'T3', 'T4']);
    await until(async () => mail.box.some((m) => m.subject?.includes(done.orderNo) && m.text?.includes('Day Pass')));
    // The admin's item keeps each traveller's card and share.
    const items = await db.query<{ kind: string; gateway: string; travellers: { reduction: string | null; price_chf?: number }[] }>(`select kind, gateway, travellers from basket_item where basket_id = $1`, [id]);
    expect(items.rows[0]).toMatchObject({ kind: 'pass', gateway: 'smapi' });
    expect(items.rows[0]!.travellers[0]).toMatchObject({ reduction: 'half_fare', price_chf: 81 });
    // Anna cannot come: refunded in full (CHF 81) before the first day; Marco stays with the children.
    const ro = await call('POST', `/api/baskets/${id}/travellers/T1/refund-offer`);
    expect(ro.status).toBe(200);
    expect(ro.json.travellerRefunds.at(-1).amount.amount).toBe(8100);
    expect((await call('POST', `/api/baskets/${id}/travellers/T1/refund`)).status).toBe(200);

    // Saver Day Pass: not for today.
    const today = await call('POST', '/api/baskets/products', { product: 'SBB_SAVER_DAY_PASS', date: zday(0), travelClass: 2, lang: 'en' });
    expect(today.json.segments[0].problem).toMatch(/at least one day ahead/);
    const saver = await call('POST', '/api/baskets/products', { product: 'SBB_SAVER_DAY_PASS', date: zday(3), travelClass: 2, lang: 'en' });
    const sp = await call('PUT', `/api/baskets/${saver.json.id}/travellers`, { travellers: [family[0], { ...family[1]!, card: 'none' }, { ...family[2]!, card: 'none' }], contact: booker });
    expect(sp.json.segments[0].offer.perTraveller).toEqual({ T1: 2900, T2: 5200, T3: 1900 });

    // Swiss Travel Pass, 3 days, 1st class: adults pay, children travel free with their parents (Swiss Family Card).
    const stp = await call('POST', '/api/baskets/products', { product: 'SWISS_TRAVEL_PASS_3', date: zday(2), travelClass: 1, lang: 'en' });
    const tp = await call('PUT', `/api/baskets/${stp.json.id}/travellers`, { travellers: family, contact: booker });
    expect(tp.json.segments[0].offer.perTraveller).toEqual({ T1: 40500, T2: 40500, T3: 0, T4: 0 });
    expect(Date.parse(tp.json.segments[0].product.validUntil) - Date.parse(tp.json.segments[0].product.validFrom)).toBe((3 * 24 + 5) * 3600_000);
  }, 30_000);
  it('mybuxi cancels one rider through its Perron: the ticket shows cancelled, refund pending, then support pays it back', async () => {
    // Anna books for herself and Luca (the demo story); the train and the ride, one ticket each per operator.
    const two = [family[0]!, { id: '', firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', card: 'ga' }];
    const id = (await call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    await call('PUT', `/api/baskets/${id}/travellers`, { travellers: two, contact: { email: 'anna.muster@example.ch' } });
    expect((await call('POST', `/api/baskets/${id}/hold`)).status).toBe(200);
    const c = await call('POST', `/api/baskets/${id}/checkout`, { email: 'anna.muster@example.ch', accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    const done = await until(async () => {
      const r = await call('GET', `/api/baskets/${id}`);
      return r.json.status === 'confirmed' && r.json;
    });
    // Every ticket has its record at the provider's Perron: live status, the provider's barcode, a link of its own.
    for (const s of done.segments) for (const k of s.tickets) expect(k).toMatchObject({ status: 'active', link: expect.stringMatching(/^(sbb|mybuxi)\./) });
    const ride = done.segments[1];
    const luca = ride.tickets.find((k: any) => k.passengerRef === 'T2');
    const anna = ride.tickets.find((k: any) => k.passengerRef === 'T1');
    // Luca's own link: his ticket, the provider's barcode, without the order.
    const own = await call('GET', `/api/tickets/${luca.link}`);
    expect(own.status).toBe(200);
    expect(own.json.ticket).toMatchObject({ $type: 'ch.pathworkstech.travel.ticket', fulfillmentId: luca.fulfillmentId, status: 'active', passenger: { firstName: 'Luca', lastName: 'Bianchi' }, provider: { id: 'mybuxi' } });
    expect(own.json.ticket.barcode.data).toBe(luca.barcode);
    expect(own.json.ticket.purchaser).toBeUndefined();
    expect(own.json.ticket.documentUrl).toBeUndefined();
    expect(own.json.ticket.passenger.account).toBeUndefined();
    expect((await call('GET', '/api/tickets/mybuxi.nonexistentnonexistent')).status).toBe(404);

    // mybuxi cancels Luca's ride in its Perron portal (he rang the hotline).
    mail.box.length = 0;
    const r = await fetch(`${url(12)}/portal/tickets/${luca.fulfillmentId}/cancel`, { method: 'POST', body: new URLSearchParams({ basket: id, reason: 'passenger_hotline_cancel' }), redirect: 'manual' });
    expect(r.status).toBe(303);
    const after = await until(async () => {
      const x = await call('GET', `/api/baskets/${id}`);
      return x.json.segments[1].tickets.find((k: any) => k.passengerRef === 'T2').status === 'cancelled' && x.json;
    });
    const gone = after.segments[1].tickets.find((k: any) => k.passengerRef === 'T2');
    expect(gone).toMatchObject({ cancelledBy: 'operator', cancelReason: 'passenger_hotline_cancel', refundPending: { amount: 1300, currency: 'CHF' } });
    expect(gone.barcode).toBeUndefined();
    expect(after.segments[1].tickets.find((k: any) => k.passengerRef === 'T1')).toMatchObject({ status: 'active' });
    expect(after.segments[1].tickets.find((k: any) => k.passengerRef === 'T1').barcode).toBe(anna.barcode);
    expect(after.segments[0].tickets.every((k: any) => k.status === 'active')).toBe(true);
    // The admin's tables: cancelled by the operator, CHF 13 pending; the purchaser is told.
    const row = (await db.query<{ status: string; cancelled_by: string; cancel_reason: string; refund_pending_chf: string }>('select status, cancelled_by, cancel_reason, refund_pending_chf from ticket where id = $1', [`T-${luca.fulfillmentId}`])).rows[0]!;
    expect(row).toMatchObject({ status: 'cancelled', cancelled_by: 'operator', cancel_reason: 'passenger_hotline_cancel' });
    expect(Number(row.refund_pending_chf)).toBe(13);
    const cancelMail = await until(async () => mail.box.find((m) => m.subject.includes('ride was cancelled')));
    expect(cancelMail.subject).toContain("Luca Bianchi's ride was cancelled");
    expect(mail.box.filter((m) => m.subject.includes('cancelled'))).toHaveLength(1);
    expect(cancelMail.text).toContain('CHF 13.00');
    // His link now says cancelled, with no barcode to show.
    const own2 = await call('GET', `/api/tickets/${luca.link}`);
    expect(own2.json.ticket).toMatchObject({ status: 'cancelled', cancelledBy: 'operator', price: { amount: 1300 } });
    expect(own2.json.ticket.barcode).toBeUndefined();
    // The customer cannot refund it themselves (the operator owes it in full); Luca's train ticket still can be.
    const self = await call('POST', `/api/baskets/${id}/travellers/T2/refund-offer`);
    expect(self.status).toBe(200);
    expect(self.json.travellerRefunds.at(-1).parts.map((p: any) => p.segId)).toEqual(['S1']);
    await call('DELETE', `/api/baskets/${id}/refund-offer`);

    // Plaza support pays it back (the admin's API calls this with its token): CHF 13 to Anna's card.
    const deny = await call('POST', `/api/baskets/${id}/tickets/${luca.fulfillmentId}/settle`);
    expect(deny.status).toBe(404);
    const settle = await fetch(`http://127.0.0.1:${PLAZA}/api/backoffice/baskets/${id}/tickets/${luca.fulfillmentId}/settle`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-backoffice-token': 'backoffice-test' }, body: JSON.stringify({ staff: 'Sara Support' }) });
    expect(settle.status).toBe(200);
    expect((await settle.json()).refunded).toBe(1300);
    const again = await fetch(`http://127.0.0.1:${PLAZA}/api/backoffice/baskets/${id}/tickets/${luca.fulfillmentId}/settle`, { method: 'POST', headers: { 'x-backoffice-token': 'backoffice-test' } });
    expect(again.status).toBe(409);
    expect((await fetch(`http://127.0.0.1:${PLAZA}/api/backoffice/baskets/${id}/tickets/${luca.fulfillmentId}/settle`, { method: 'POST' })).status).toBe(403);
    const paid = (await call('GET', `/api/baskets/${id}`)).json;
    const settled = paid.segments[1].tickets.find((k: any) => k.passengerRef === 'T2');
    expect(settled.refundPending).toBeUndefined();
    expect(settled).toMatchObject({ status: 'cancelled', cancelledBy: 'operator', refunded: { amount: { amount: 1300 } } });
    expect(paid.payment).toMatchObject({ status: 'partly-refunded', refunded: 1300 });
    const rows = (await db.query<{ amount_chf: string; created_by: string; stripe_refund_id: string | null; reason: string }>('select amount_chf, created_by, stripe_refund_id, reason from refund where ticket_id = $1', [`T-${luca.fulfillmentId}`])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ created_by: 'Sara Support', reason: 'operator cancel: passenger hotline cancel' });
    expect(rows[0]!.stripe_refund_id).toMatch(/^re_/);
    expect(Number((await db.query<{ p: string }>('select refund_pending_chf p from ticket where id = $1', [`T-${luca.fulfillmentId}`])).rows[0]!.p)).toBe(0);
  }, 30_000);
});
