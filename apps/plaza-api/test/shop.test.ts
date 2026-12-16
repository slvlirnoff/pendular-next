import { pgliteClient } from '@pareto/plaza-db';
import Stripe from 'stripe';
import { beforeEach, describe, expect, it } from 'vitest';
import { plazaApp } from '../src/app.js';
import { eventBus } from '../src/events.js';
import { memoryMailer } from '../src/mail.js';
import { onDemandGateway, smapiGateway } from '../src/partners/osdm.js';
import { stripeGateway } from '../src/partners/stripe.js';
import type { SwissPass } from '../src/partners/swisspass.js';
import { shop } from '../src/shop.js';
import { dbStore } from '../src/store.js';
import { fakeFetch, fakeState, type FakeState } from './fakes.js';

const WHSEC = 'whsec_test';

/** Zürich HB → Andermatt by train, then a myBuxi ride to Realp (the demo trip). */
const payload = Buffer.from(
  JSON.stringify({
    from: { name: 'Zürich HB', stop: '8503000' },
    to: { name: 'Realp' },
    departure: '2026-12-19T07:09:00Z',
    arrival: '2026-12-19T09:24:00Z',
    via: ['8505004'],
    legs: [
      { line: 'IR 26', operator: 'SBB', from: 'Zürich HB', to: 'Göschenen', fromStop: '8503000', toStop: '8505004', departure: '2026-12-19T07:09:00Z', arrival: '2026-12-19T08:44:00Z' },
      { line: 'R', operator: 'MGB', from: 'Göschenen', to: 'Andermatt', fromStop: '8505004', toStop: '8505100', departure: '2026-12-19T08:52:00Z', arrival: '2026-12-19T09:01:00Z' },
      { mode: 'ondemand', line: 'myBuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Realp', fromStop: '8505100', fromCoord: [8.5947, 46.6366], toCoord: [8.5031, 46.5985], departure: '2026-12-19T09:05:00Z', arrival: '2026-12-19T09:24:00Z', window: { start: '2026-12-19T09:05:00Z', end: '2026-12-19T09:15:00Z' } },
    ],
  }),
).toString('base64url');

const anna = [{ id: 'x', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', card: 'half-fare' as const }];

async function setup() {
  const st = fakeState();
  let clock = new Date('2026-12-16T15:00:00Z');
  const now = () => clock;
  const f = fakeFetch(st, now);
  const db = await pgliteClient();
  const store = await dbStore(db);
  const bus = eventBus(store);
  const mail = memoryMailer();
  const smapi = smapiGateway({ base: 'http://smapi.test', tokenUrl: 'http://smapi.test/oauth2/v2.0/token', clientId: 'c', clientSecret: 's', fetch: f });
  const ondemand = onDemandGateway({ base: 'http://ondemand.test', tokenUrl: 'http://ondemand.test/oauth/token', clientId: 'c', clientSecret: 's', fetch: f });
  const stripe = stripeGateway({ secretKey: 'sk_test_x', webhookSecret: WHSEC, apiBase: 'http://stripe.test', fetch: f }, bus.log);
  const s = shop({ store, bus, smapi, ondemand, stripe, mail, webUrl: 'http://plaza.test', now });
  const app = plazaApp({
    shop: s,
    bus,
    swisspass: {} as SwissPass,
    stripe,
    ondemand,
    findBasket: async () => null,
    resetStore: () => store.reset(),
    webUrl: 'http://plaza.test',
    partners: {},
  });
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const webhook = (type: string, object: Record<string, unknown>) => {
    const raw = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } });
    const sig = Stripe.webhooks.generateTestHeaderString({ payload: raw, secret: WHSEC });
    return call('POST', '/api/webhooks/stripe', raw, { 'stripe-signature': sig });
  };
  return { st, s, store, db, bus, mail, call, webhook, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

type T = Awaited<ReturnType<typeof setup>>;

async function paidBasket(t: T) {
  const b = (await t.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json;
  await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna });
  await t.call('POST', `/api/baskets/${b.id}/hold`);
  const pay = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
  const session = t.st.sessions.get(pay.payment.sessionId)!;
  session.payment_status = 'paid';
  return { id: b.id as string, session };
}

describe('Plaza shop', () => {
  let t: T;
  let st: FakeState;
  beforeEach(async () => {
    t = await setup();
    st = t.st;
  });

  it('turns a Paths link into a train segment and a ride segment, priced for one adult', async () => {
    const r = await t.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' });
    expect(r.status).toBe(200);
    const b = r.json;
    expect(b.segments.map((s: any) => s.kind)).toEqual(['train', 'ondemand']);
    expect(b.segments[0].rides).toHaveLength(2);
    expect(b.segments[0].offer.price.amount).toBe(6640);
    // nearest pick-up to the asked window
    expect(b.segments[1].tripId).toBe('TRIP-1');
    expect(b.segments[1].offer.price.amount).toBe(800);
    expect(b.total).toBe(7440);
    expect(b.status).toBe('open');
  });

  it('prices the party the Paths widget announces until the names are filled in', async () => {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    p.travellers = [{ kind: 'adult', card: 'half' }, { kind: 'adult' }, { kind: 'child', card: 'junior' }, { kind: 'infant' }];
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload: Buffer.from(JSON.stringify(p)).toString('base64url') })).json;
    expect(b.party).toHaveLength(4);
    expect(b.segments[0].offer.price.amount).toBe(9960);
    expect(b.segments[1].seats).toBe(4);
    expect(b.travellers).toEqual([]);
  });

  it('refuses a broken payload', async () => {
    const r = await t.call('POST', '/api/baskets/from-paths', { payload: 'nope' });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('bad_payload');
  });

  it('reprices with the travellers and their cards, holds both, pays, confirms and e-mails the tickets', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload, lang: 'de' })).json;
    const p = (await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna })).json;
    expect(p.segments[0].offer.price.amount).toBe(3320);
    expect(p.total).toBe(4120);

    const h = (await t.call('POST', `/api/baskets/${b.id}/hold`)).json;
    expect(h.status).toBe('held');
    expect(h.segments.every((s: any) => s.booking.status === 'held')).toBe(true);
    expect(h.holdUntil).toBe('2026-12-16T15:15:00.000Z');

    expect((await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: false })).status).toBe(400);
    const c = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
    expect(c.status).toBe('paying');
    expect(c.payment.url).toMatch(/^http:\/\/stripe\.test\/pay\/cs_test_/);
    expect(st.calls).toContain('stripe POST /v1/checkout/sessions 4120');

    const session = st.sessions.get(c.payment.sessionId)!;
    session.payment_status = 'paid';
    expect((await t.webhook('checkout.session.completed', session)).status).toBe(200);

    const done = (await t.call('GET', `/api/baskets/${b.id}`)).json;
    expect(done.status).toBe('confirmed');
    expect(done.orderNo).toBe('P-2026-000001');
    expect(done.segments.map((s: any) => s.tickets.map((k: any) => k.controlNumber))).toEqual([[`CN-${h.segments[0].booking.id}-T1`], [`CN-${h.segments[1].booking.id}-T1`]]);
    expect(t.mail.box).toHaveLength(1);
    expect(t.mail.box[0]!.subject).toBe('Ihre Plaza-Buchung P-2026-000001');
    expect(t.mail.box[0]!.attachments).toHaveLength(2);

    // a second delivery of the webhook changes nothing
    await t.webhook('checkout.session.completed', session);
    expect(t.mail.box).toHaveLength(1);

    const ev = (await t.call('GET', `/api/baskets/${b.id}/events`)).json.events.map((e: any) => e.type);
    for (const k of ['basket_created', 'offers_priced', 'hold_placed', 'checkout_started', 'payment_succeeded', 'booking_confirmed', 'tickets_sent']) expect(ev).toContain(k);
  });

  it('rejects a webhook with a wrong signature', async () => {
    const r = await t.call('POST', '/api/webhooks/stripe', '{"type":"checkout.session.completed"}', { 'stripe-signature': 't=1,v1=00' });
    expect(r.status).toBe(400);
  });

  it('refunds in full and releases the rest when a gateway refuses after payment', async () => {
    st.failConfirm = 'ondemand';
    const { id, session } = await paidBasket(t);
    await t.webhook('checkout.session.completed', session);
    const b = (await t.call('GET', `/api/baskets/${id}`)).json;
    expect(b.status).toBe('failed');
    expect(st.refunds).toEqual([{ payment_intent: session.payment_intent, amount: 4120 }]);
    // the confirmed train ticket was cancelled through a refund offer
    expect([...st.bookings.values()].map((x) => x.status)).toContain('REFUNDED');
    expect(t.mail.box[0]!.subject).toContain('refunded');
  });

  it('reads the booking again when the train confirmation times out', async () => {
    st.confirmTimeoutOnce = true;
    const { id, session } = await paidBasket(t);
    await t.webhook('checkout.session.completed', session);
    const b = (await t.call('GET', `/api/baskets/${id}`)).json;
    expect(b.status).toBe('confirmed');
    expect(st.refunds).toEqual([]);
  });

  it('extends a hold: SMAPI released and booked again, the ride with an on-hold offer', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna });
    const h = (await t.call('POST', `/api/baskets/${b.id}/hold`)).json;
    const firstTrain = h.segments[0].booking.id;
    t.tick(10 * 60_000);
    const e = (await t.call('POST', `/api/baskets/${b.id}/extend`)).json;
    expect(e.extended).toBe(1);
    expect(e.segments[0].booking.id).not.toBe(firstTrain);
    expect(st.bookings.get(firstTrain)!.status).toBe('RELEASED');
    expect(e.segments[1].booking.holdUntil).toBe('2026-12-16T15:40:00.000Z');
    expect(e.holdUntil).toBe('2026-12-16T15:25:00.000Z');
  });

  it('expires a lapsed hold and releases the bookings', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna });
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    t.tick(16 * 60_000);
    expect(await t.s.expireHolds()).toBe(1);
    const x = (await t.call('GET', `/api/baskets/${b.id}`)).json;
    expect(x.status).toBe('expired');
    expect([...st.bookings.values()].every((k) => k.status === 'RELEASED')).toBe(true);
  });

  it('says when the ride is full instead of holding', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    st.rideFull = true;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna });
    const h = await t.call('POST', `/api/baskets/${b.id}/hold`);
    expect(h.status).toBe(409);
    expect(h.json.message).toBe('ride full');
  });

  it('refunds one segment through its refund offer and Stripe', async () => {
    const { id, session } = await paidBasket(t);
    await t.webhook('checkout.session.completed', session);
    const o = (await t.call('POST', `/api/baskets/${id}/segments/S2/refund-offer`)).json;
    expect(o.segments[1].refund).toMatchObject({ status: 'offered', amount: { amount: 800 } });
    const r = (await t.call('POST', `/api/baskets/${id}/segments/S2/refund`)).json;
    expect(r.payment.status).toBe('partly-refunded');
    expect(st.refunds).toEqual([{ payment_intent: session.payment_intent, amount: 800 }]);
  });

  it('keeps a basket to its browser, or to the e-mail link', async () => {
    const { id } = await paidBasket(t);
    const b = await t.store.getBasket(id);
    // a fresh browser with the same store
    const res = await plazaApp({ shop: t.s, bus: t.bus, swisspass: {} as SwissPass, stripe: {} as never, ondemand: {} as never, findBasket: async () => null, resetStore: async () => {}, webUrl: '', partners: {} }).request(`/api/baskets/${id}`);
    expect(res.status).toBe(404);
    const ok = await plazaApp({ shop: t.s, bus: t.bus, swisspass: {} as SwissPass, stripe: {} as never, ondemand: {} as never, findBasket: async () => null, resetStore: async () => {}, webUrl: '', partners: {} }).request(`/api/baskets/${id}?t=${b!.token}`);
    expect(ok.status).toBe(200);
  });

  it('books for a family: each traveller priced by age and card, every one a seat on the ride, the booker as purchaser', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    const family = [
      { id: '', firstName: 'Marc', lastName: 'Rochat', birthDate: '1984-05-02', card: 'half-fare' },
      { id: '', firstName: 'Julie', lastName: 'Rochat', birthDate: '1986-11-20', card: 'none' },
      { id: '', firstName: 'Léo', lastName: 'Rochat', birthDate: '2015-02-10', card: 'junior' },
      { id: '', firstName: 'Zoé', lastName: 'Rochat', birthDate: '2022-08-30', card: 'none' },
    ];
    const p = (await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: family })).json;
    expect(p.travellers.map((x: any) => x.id)).toEqual(['T1', 'T2', 'T3', 'T4']);
    // train: 33.20 half fare + 66.40 full + Junior free + under 6 free; ride: 4 seats
    expect(p.segments[0].offer.price.amount).toBe(9960);
    expect(p.segments[1]).toMatchObject({ seats: 4, offer: { price: { amount: 3200 } } });
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    const sent = st.lastBooking as any;
    expect(sent.passengerSpecifications.map((x: any) => [x.detail.firstName, x.type, x.cards.map((c: any) => c.code).join()])).toEqual([
      ['Marc', 'PERSON', 'HALBTAX'], ['Julie', 'PERSON', ''], ['Léo', 'YOUTH', 'JUNIOR'], ['Zoé', 'FAMILY_CHILD', ''],
    ]);
    const c = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'marc@example.ch', accept: true })).json;
    expect(c.customer).toMatchObject({ firstName: 'Marc', email: 'marc@example.ch' });
    const session = st.sessions.get(c.payment.sessionId)!;
    session.payment_status = 'paid';
    await t.webhook('checkout.session.completed', session);
    const done = (await t.call('GET', `/api/baskets/${b.id}`)).json;
    expect(done.segments.map((s: any) => s.tickets.map((k: any) => k.passengerRef))).toEqual([['T1', 'T2', 'T3', 'T4'], ['T1', 'T2', 'T3', 'T4']]);
    // the admin's tables: the party and one ticket per traveller and operator
    const rows = await t.db.query<{ first_name: string; type: string; travel_card: string | null; is_booker: boolean; position: number }>('select first_name, type, travel_card, is_booker, position from traveller where basket_id = $1 order by position', [b.id]);
    expect(rows.rows.map((x) => [x.position, x.first_name, x.type, x.travel_card])).toEqual([[0, 'Marc', 'adult', 'half_fare'], [1, 'Julie', 'adult', null], [2, 'Léo', 'child', 'junior'], [3, 'Zoé', 'infant', null]]);
    const items = await t.db.query<{ travellers: { traveller_id: string; type: string }[] }>('select travellers from basket_item where basket_id = $1', [b.id]);
    expect(items.rows[0]!.travellers.map((x) => x.traveller_id)).toEqual(['T1', 'T2', 'T3', 'T4'].map((x) => `${b.id}-${x}`));
    const tickets = await t.db.query<{ n: number }>('select count(distinct traveller_id)::int as n from ticket join booking on booking.id = ticket.booking_id where booking.basket_id = $1', [b.id]);
    expect(tickets.rows[0]!.n).toBe(4);
  });

  it('books a ride from the catalogue', async () => {
    const q = (await t.call('POST', '/api/rides/search', { from: 'andermatt-station', to: 'realp', date: '2026-12-19', time: '10:05', seats: 2 })).json;
    expect(q.at).toBe('2026-12-19T09:05:00.000Z');
    expect(q.options).toHaveLength(3);
    const b = (await t.call('POST', '/api/baskets/rides', { option: q.options[1], seats: 2 })).json;
    expect(b.source).toBe('catalogue');
    expect(b.segments[0]).toMatchObject({ kind: 'ondemand', seats: 2, tripId: 'TRIP-1' });
  });
});
