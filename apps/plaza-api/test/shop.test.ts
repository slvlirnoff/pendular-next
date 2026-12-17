import { pgliteClient } from '@pareto/plaza-db';
import Stripe from 'stripe';
import { beforeEach, describe, expect, it } from 'vitest';
import { plazaApp } from '../src/app.js';
import { eventBus } from '../src/events.js';
import { memoryMailer } from '../src/mail.js';
import { onDemandGateway, smapiGateway } from '../src/partners/osdm.js';
import { stripeGateway } from '../src/partners/stripe.js';
import type { SwissPass } from '../src/partners/swisspass.js';
import { plannedWindow, shop } from '../src/shop.js';
import { dbStore } from '../src/store.js';
import { fakeFetch, fakeState, type FakeState } from './fakes.js';

const WHSEC = 'whsec_test';

/** Zürich HB → Andermatt by train, then a mybuxi ride to Realp (the demo trip). */
const payload = Buffer.from(
  JSON.stringify({
    from: { name: 'Zürich HB', stop: '8503000' },
    to: { name: 'Realp' },
    departure: '2026-12-19T07:09:00Z',
    arrival: '2026-12-19T09:24:00Z',
    via: ['8505119'],
    legs: [
      { line: 'IR 26', operator: 'SBB', from: 'Zürich HB', to: 'Göschenen', fromStop: '8503000', toStop: '8505119', departure: '2026-12-19T07:09:00Z', arrival: '2026-12-19T08:44:00Z' },
      { line: 'R', operator: 'MGB', from: 'Göschenen', to: 'Andermatt', fromStop: '8505119', toStop: '8505165', departure: '2026-12-19T08:52:00Z', arrival: '2026-12-19T09:01:00Z' },
      { mode: 'ondemand', line: 'mybuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Realp', fromStop: '8505165', fromCoord: [8.5947, 46.6366], toCoord: [8.5031, 46.5985], departure: '2026-12-19T09:05:00Z', arrival: '2026-12-19T09:24:00Z', window: { start: '2026-12-19T09:05:00Z', end: '2026-12-19T09:15:00Z' } },
    ],
  }),
).toString('base64url');

const annaContact = { firstName: 'Anna', lastName: 'Muster', email: 'anna@example.ch' };
const anna = [{ id: 'x', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', card: 'half-fare' as const }];

async function setup(o: { swisspass?: Parameters<typeof shop>[0]['swisspass'] } = {}) {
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
  const s = shop({ store, bus, smapi, ondemand, stripe, mail, webUrl: 'http://plaza.test', now, ...(o.swisspass ? { swisspass: o.swisspass } : {}) });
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
  await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
  await t.call('POST', `/api/baskets/${b.id}/hold`);
  const pay = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
  const session = t.st.sessions.get(pay.payment.sessionId)!;
  session.payment_status = 'paid';
  return { id: b.id as string, session };
}

describe('plannedWindow', () => {
  it('keeps the window Paths showed after a train: Göschenen 09:52-10:02, not the operator\'s 09:52-10:07', () => {
    expect(plannedWindow({ start: '2026-12-17T08:52:00Z', end: '2026-12-17T09:07:00Z' }, '2026-12-17T08:52:00Z', 10)).toEqual({ start: '2026-12-17T08:52:00.000Z', end: '2026-12-17T09:02:00.000Z' });
    // A pick-up the operator moved later: the window follows it, still inside the operator's.
    expect(plannedWindow({ start: '2026-12-17T08:52:00Z', end: '2026-12-17T09:07:00Z' }, '2026-12-17T09:00:00Z', 10)).toEqual({ start: '2026-12-17T09:00:00.000Z', end: '2026-12-17T09:07:00.000Z' });
  });
});

describe('Plaza shop', () => {
  let t: T;
  let st: FakeState;
  beforeEach(async () => {
    t = await setup();
    st = t.st;
  });

  it('turns a Paths link into a train segment and a ride segment, priced for one adult with Half Fare as Paths shows', async () => {
    const r = await t.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' });
    expect(r.status).toBe(200);
    const b = r.json;
    expect(b.segments.map((s: any) => s.kind)).toEqual(['train', 'ondemand']);
    expect(b.segments[0].rides).toHaveLength(2);
    expect(b.party).toEqual([{ kind: 'adult', card: 'half-fare' }]);
    expect(b.segments[0].offer.price.amount).toBe(3320);
    // nearest pick-up to the asked window
    expect(b.segments[1].tripId).toBe('TRIP-1');
    expect(b.segments[1].offer.price.amount).toBe(800);
    // After the train: the window Paths showed (10 min from the pick-up), not the operator's longer one.
    const w = b.segments[1].window;
    expect(w.start).toBe(b.segments[1].departure);
    expect((Date.parse(w.end) - Date.parse(w.start)) / 60_000).toBeLessThanOrEqual(10);
    expect(b.total).toBe(4120);
    expect(b.status).toBe('open');
  });

  it('keeps the window of a ride to a train ending at its planned pick-up', async () => {
    // Andermatt 07:53 by mybuxi to Göschenen 07:59, IR 08:09: Paths planned 10 min of margin.
    t.st.runs = { full: [], driveMin: 6 };
    const first = Buffer.from(
      JSON.stringify({
        from: { name: 'Andermatt' },
        to: { name: 'Zürich HB', stop: '8503000' },
        departure: '2026-12-19T06:53:00Z',
        arrival: '2026-12-19T08:55:00Z',
        legs: [
          { mode: 'ondemand', line: 'mybuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Göschenen', fromCoord: [8.5947, 46.6366], toStop: '8505119', departure: '2026-12-19T06:53:00Z', arrival: '2026-12-19T06:59:00Z', window: { start: '2026-12-19T06:43:00Z', end: '2026-12-19T06:53:00Z' } },
          { line: 'IR 26', operator: 'SBB', from: 'Göschenen', to: 'Zürich HB', fromStop: '8505119', toStop: '8503000', departure: '2026-12-19T07:09:00Z', arrival: '2026-12-19T08:55:00Z' },
        ],
      }),
    ).toString('base64url');
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload: first, lang: 'en' })).json;
    expect(b.segments.map((s: any) => s.kind)).toEqual(['ondemand', 'train']);
    const ride = b.segments[0];
    expect(ride.toTransit).toBe(true);
    // The run at the planned pick-up, not one whose window opens nearer to 06:43.
    expect(ride.departure).toBe('2026-12-19T06:53:00.000Z');
    // The operator's window runs past the pick-up (06:53-07:03): the van would miss the train.
    expect(ride.window).toEqual({ start: '2026-12-19T06:43:00.000Z', end: '2026-12-19T06:53:00.000Z' });
    const opts = (await t.call('GET', `/api/baskets/${b.id}/segments/${ride.id}/rides`)).json.options;
    for (const o of opts) expect(Date.parse(o.window.end)).toBeLessThanOrEqual(Date.parse(o.departure));
  });

  describe('a full van', () => {
    // Andermatt 07:53 by mybuxi to Göschenen 07:59 (Paths: 6 min, 10 min before the IR 08:09).
    const toTrain = Buffer.from(
      JSON.stringify({
        from: { name: 'Andermatt' },
        to: { name: 'Zürich HB', stop: '8503000' },
        departure: '2026-12-19T06:53:00Z',
        arrival: '2026-12-19T08:55:00Z',
        legs: [
          { mode: 'ondemand', line: 'mybuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Göschenen', fromCoord: [8.5947, 46.6366], toStop: '8505119', departure: '2026-12-19T06:53:00Z', arrival: '2026-12-19T06:59:00Z', window: { start: '2026-12-19T06:43:00Z', end: '2026-12-19T06:53:00Z' } },
          { line: 'IR 26', operator: 'SBB', from: 'Göschenen', to: 'Zürich HB', fromStop: '8505119', toStop: '8503000', departure: '2026-12-19T07:09:00Z', arrival: '2026-12-19T08:55:00Z' },
        ],
      }),
    ).toString('base64url');

    it('before a train: picks the traveller up earlier, so they still catch it', async () => {
      t.st.runs = { full: ['2026-12-19T06:53'], driveMin: 6 };
      const b = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json;
      const ride = b.segments[0];
      // 07:05 would arrive 07:11, after the IR: the run before, at 07:41, is asked for.
      expect(ride.departure).toBe('2026-12-19T06:41:00.000Z');
      expect(ride.seatNote).toEqual({ kind: 'earlier', asked: '2026-12-19T06:53:00Z' });
      expect(ride.catchBy).toBe('2026-12-19T07:09:00Z');
      expect(ride.offer).toBeTruthy();
      expect(ride.problem).toBeUndefined();
      // Changing to a run that misses the train is refused, and the list shows it as not possible.
      const opts = (await t.call('GET', `/api/baskets/${b.id}/segments/${ride.id}/rides`)).json.options;
      const late = opts.find((o: any) => o.departure === '2026-12-19T07:05:00.000Z');
      expect(late?.fits).toBe(false);
      expect((await t.call('POST', `/api/baskets/${b.id}/segments/${ride.id}/ride`, { option: late })).status).toBe(409);
    });

    it('before a train: refuses the ride when no pick-up catches it', async () => {
      t.st.runs = { full: ['2026-12-19T06:29', '2026-12-19T06:41', '2026-12-19T06:53'], driveMin: 6 };
      const b = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json;
      const ride = b.segments[0];
      expect(ride.offer).toBeUndefined();
      expect(ride.seatNote).toEqual({ kind: 'full', asked: '2026-12-19T06:53:00Z', next: '2026-12-19T07:05:00.000Z' });
      expect(ride.problem).toMatch(/van full at 07:53/);
      expect((await t.call('POST', `/api/baskets/${b.id}/hold`)).status).toBeGreaterThanOrEqual(400);
    });

    it('before a train: no run proposed at all (too late, outside hours) is not a full van', async () => {
      t.st.runs = { full: ['2026-12-19T06:53', '2026-12-19T07:05', '2026-12-19T07:17', '2026-12-19T07:29', '2026-12-19T07:41', '2026-12-19T07:53', '2026-12-19T06:29', '2026-12-19T06:41', '2026-12-19T06:05', '2026-12-19T06:17'], driveMin: 6 };
      const ride = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json.segments[0];
      expect(ride.offer).toBeUndefined();
      expect(ride.seatNote).toBeUndefined();
      expect(ride.problem).toBe('no pick-up');
    });

    it('after a train: the next free run, and the basket says so', async () => {
      t.st.runs = { full: ['2026-12-19T09:05'], driveMin: 19 };
      const b = (await t.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json;
      const ride = b.segments[1];
      expect(ride.departure).toBe('2026-12-19T09:17:00.000Z');
      expect(ride.seatNote).toEqual({ kind: 'later', asked: '2026-12-19T09:05:00Z' });
      expect(ride.offer).toBeTruthy();
    });

    it('before a train: an operator that drives longer than Paths planned gets the earlier run, not a missed train', async () => {
      // Free at 07:53, but 15 minutes to Göschenen: 08:08, one minute before the IR 08:09.
      t.st.runs = { full: [], driveMin: 15 };
      const ride = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json.segments[0];
      expect(ride.departure).toBe('2026-12-19T06:41:00.000Z');
      expect(ride.seatNote).toEqual({ kind: 'slower', asked: '2026-12-19T06:53:00Z' });
      expect(ride.offer).toBeTruthy();
    });

    it('before a train: the operator may drop off up to 2 minutes after Paths planned, not more', async () => {
      // Paths: drop-off 07:59, walk, 5 minutes at the platform. 08:01 still leaves 3; 08:02 does not.
      t.st.runs = { full: [], driveMin: 8 };
      let ride = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json.segments[0];
      expect(ride.departure).toBe('2026-12-19T06:53:00.000Z');
      expect(ride.latestDropoff).toBe('2026-12-19T07:01:00.000Z');
      expect(ride.seatNote).toBeUndefined();
      t.st.runs = { full: [], driveMin: 9 };
      ride = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json.segments[0];
      expect(ride.departure).toBe('2026-12-19T06:41:00.000Z');
      expect(ride.seatNote?.kind).toBe('slower');
    });

    it('a free van at the planned time: no note', async () => {
      t.st.runs = { full: [], driveMin: 6 };
      const ride = (await t.call('POST', '/api/baskets/from-paths', { payload: toTrain, lang: 'en' })).json.segments[0];
      expect(ride.departure).toBe('2026-12-19T06:53:00.000Z');
      expect(ride.seatNote).toBeUndefined();
    });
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
    const p = (await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact })).json;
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
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
    const h = (await t.call('POST', `/api/baskets/${b.id}/hold`)).json;
    const firstTrain = h.segments[0].booking.id;
    t.tick(10 * 60_000);
    const e = (await t.call('POST', `/api/baskets/${b.id}/extend`)).json;
    expect(e.extended).toBe(1);
    expect(e.segments[0].booking.id).not.toBe(firstTrain);
    expect(st.bookings.get(firstTrain)!.status).toBe('RELEASED');
    // the ride's hold is the booking's new time limit (15:15 + 15 min), not the on-hold offer's validUntil (15:15)
    expect(e.segments[1].booking.holdUntil).toBe('2026-12-16T15:30:00.000Z');
    expect(e.holdUntil).toBe('2026-12-16T15:25:00.000Z');
    // the new train booking came from a fresh offer and can be confirmed after payment
    expect(e.segments[0].offer.offerId).not.toBe(h.segments[0].offer.offerId);
    const c = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
    const session = st.sessions.get(c.payment.sessionId)!;
    session.payment_status = 'paid';
    await t.webhook('checkout.session.completed', session);
    expect((await t.call('GET', `/api/baskets/${b.id}`)).json.status).toBe('confirmed');
    expect(st.refunds).toEqual([]);
  });

  it('never moves the hold earlier, and a second "More time" books the train again with a new key', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    const e1 = (await t.call('POST', `/api/baskets/${b.id}/extend`)).json;
    const e2 = (await t.call('POST', `/api/baskets/${b.id}/extend`)).json;
    expect(e2.extended).toBe(2);
    expect(e2.segments[0].booking.id).not.toBe(e1.segments[0].booking.id);
    expect(Date.parse(e2.holdUntil)).toBeGreaterThanOrEqual(Date.parse(e1.holdUntil));
  });

  it('closes the payment page on "More time" and refunds a payment made on it afterwards', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    const c1 = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
    await t.call('POST', `/api/baskets/${b.id}/extend`);
    const c2 = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
    expect(c2.payment.sessionId).not.toBe(c1.payment.sessionId);
    const old = st.sessions.get(c1.payment.sessionId)!;
    old.payment_status = 'paid';
    expect((await t.webhook('checkout.session.completed', old)).status).toBe(200);
    expect(st.refunds).toEqual([{ payment_intent: old.payment_intent, amount: 4120 }]);
    expect((await t.call('GET', `/api/baskets/${b.id}`)).json.status).toBe('paying');
  });

  it('refunds a payment that completes after the hold ran out', async () => {
    const { id, session } = await paidBasket(t);
    t.tick(16 * 60_000);
    await t.s.expireHolds();
    expect((await t.webhook('checkout.session.completed', session)).status).toBe(200);
    const b = (await t.call('GET', `/api/baskets/${id}`)).json;
    expect(b.status).toBe('failed');
    expect(b.payment.status).toBe('refunded');
    expect(st.refunds).toEqual([{ payment_intent: session.payment_intent, amount: 4120 }]);
  });

  it('saves a failed order before refunding, and marks a refund that fails for support', async () => {
    st.failConfirm = 'ondemand';
    st.failRefund = true;
    const { id, session } = await paidBasket(t);
    expect((await t.webhook('checkout.session.completed', session)).status).toBe(200);
    const b = (await t.call('GET', `/api/baskets/${id}`)).json;
    expect(b.status).toBe('failed');
    expect(b.payment.status).toBe('refund-failed');
    const ev = (await t.call('GET', `/api/baskets/${id}/events`)).json.events.map((e: any) => e.type);
    expect(ev).toContain('refund_failed');
    // a retried webhook does not confirm again
    st.failConfirm = undefined;
    await t.webhook('checkout.session.completed', session);
    expect((await t.call('GET', `/api/baskets/${id}`)).json.status).toBe('failed');
  });

  it('shows a cancelled ride as cancelled and stops asking for refunded rides', async () => {
    const { id, session } = await paidBasket(t);
    await t.webhook('checkout.session.completed', session);
    st.rideStatus = 'CANCELLED';
    const r = (await t.call('POST', `/api/baskets/${id}/ride-status`)).json;
    expect(r.segments[1].rideStatus.status).toBe('CANCELLED');
    await t.call('POST', `/api/baskets/${id}/segments/S2/refund-offer`);
    await t.call('POST', `/api/baskets/${id}/segments/S2/refund`);
    const n = st.calls.filter((c) => c.includes('x-ride-status')).length;
    await t.call('POST', `/api/baskets/${id}/ride-status`);
    expect(st.calls.filter((c) => c.includes('x-ride-status')).length).toBe(n);
  });

  it('lists a signed-in customer\'s orders', async () => {
    expect((await t.call('GET', '/api/me/orders')).json.orders).toEqual([]);
    const anna1 = { sub: 'sp-anna', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', email: 'anna@example.ch' };
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.s.signedIn(b.id, anna1);
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    const c = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'anna@example.ch', accept: true })).json;
    const session = st.sessions.get(c.payment.sessionId)!;
    session.payment_status = 'paid';
    await t.webhook('checkout.session.completed', session);
    const orders = await t.s.ordersOf(anna1);
    expect(orders.map((o) => [o.id, o.status])).toEqual([[b.id, 'confirmed']]);
  });

  it('takes the Half Fare from SwissPass, and reprices when SwissPass shows it cancelled before the hold', async () => {
    const halfFare = (status: 'active' | 'revoked') => ({
      $type: 'ch.pathworkstech.travel.pass' as const, issuer: { id: 'swisspass', name: 'SwissPass' }, kind: 'half-fare' as const, number: '508-114-772',
      holder: { firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14' }, validFrom: '2026-03-01', validUntil: '2027-02-28', status, statusChangedAt: '2026-12-16T15:00:00Z',
    });
    let now = halfFare('active');
    const own = await setup({ swisspass: { cards: async () => [now] } });
    const anna1 = { sub: 'sp-anna', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', email: 'anna@example.ch', cards: [halfFare('active')] };
    const b = (await own.call('POST', '/api/baskets/from-paths', { payload })).json;
    const signed = await own.s.signedIn(b.id, anna1);
    expect(signed.travellers[0]).toMatchObject({ card: 'half-fare', cardFrom: { issuer: 'swisspass', number: '508-114-772' } });
    const before = signed.segments[0]!.offer!.price.amount;
    // Typing another card does not change the one SwissPass holds.
    const typed = await own.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: [{ ...signed.travellers[0], card: 'none' }], contact: annaContact });
    expect(typed.json.travellers[0].card).toBe('half-fare');
    // Anna cancels her Half Fare at SwissPass: the hold is refused once, with the new prices.
    now = halfFare('revoked');
    const h = await own.call('POST', `/api/baskets/${b.id}/hold`);
    expect(h.status).toBe(409);
    expect(h.json.error).toBe('card_changed');
    const after = (await own.call('GET', `/api/baskets/${b.id}`)).json;
    expect(after.travellers[0].card).toBe('none');
    expect(after.travellers[0].cardFrom).toBeUndefined();
    expect(after.segments[0].offer.price.amount).toBe(before * 2);
    expect(after.status).toBe('open');
    expect((await own.call('POST', `/api/baskets/${b.id}/hold`)).status).toBe(200);
  });

  it('checks Junior travelcards on the server', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    const old = await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: [{ id: '', firstName: 'Mia', lastName: 'Keller', birthDate: '2008-01-01', card: 'junior' }], contact: annaContact });
    expect(old.json.error).toBe('junior_age');
    const alone = await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: [{ id: '', firstName: 'Léo', lastName: 'Rochat', birthDate: '2015-02-10', card: 'junior' }], contact: annaContact });
    expect(alone.json.error).toBe('junior_alone');
  });

  it('asks for the contact of the person booking before holding', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna });
    const h = await t.call('POST', `/api/baskets/${b.id}/hold`);
    expect(h.status).toBe(409);
    expect(h.json.error).toBe('contact');
    expect((await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: { ...annaContact, email: 'nope' } })).json.error).toBe('email');
  });

  it('holds with only an e-mail and phone: the first adult traveller stands in as the OSDM purchaser name', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    const kids = [
      { id: '', firstName: 'Léo', lastName: 'Rochat', birthDate: '2015-02-10', card: 'none' },
      { id: '', firstName: 'Marc', lastName: 'Rochat', birthDate: '1984-05-02', card: 'none' },
    ];
    const p = await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: kids, contact: { email: 'rochat@example.ch', phone: '+41 79 000 00 00' } });
    expect(p.status).toBe(200);
    const h = await t.call('POST', `/api/baskets/${b.id}/hold`);
    expect(h.status).toBe(200);
    expect((st.lastBooking as any).purchaser).toMatchObject({ detail: { firstName: 'Marc', lastName: 'Rochat', email: 'rochat@example.ch', phoneNumber: '+41 79 000 00 00' } });
    // The customer row takes the same stand-in name, never the e-mail (operators see the name in the admin).
    const rows = await t.db.query<{ name: string | null; email: string }>('select c.name, c.email from customer c join basket b on b.customer_id = c.id where b.id = $1', [b.id]);
    expect(rows.rows[0]).toEqual({ name: 'Marc Rochat', email: 'rochat@example.ch' });
  });

  it('expires a lapsed hold and releases the bookings', async () => {
    const b = (await t.call('POST', '/api/baskets/from-paths', { payload })).json;
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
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
    await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: anna, contact: annaContact });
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
    // A guest books for the family and stays home herself: she is the OSDM purchaser, not a passenger.
    const p = (await t.call('PUT', `/api/baskets/${b.id}/travellers`, { travellers: family, contact: { firstName: 'Claire', lastName: 'Rochat', email: 'claire@example.ch', phone: '+41 79 000 00 00' } })).json;
    expect(p.travellers.map((x: any) => x.id)).toEqual(['T1', 'T2', 'T3', 'T4']);
    // train: 33.20 half fare + 66.40 full + Junior free + under 6 free; ride: 4 seats
    expect(p.segments[0].offer.price.amount).toBe(9960);
    expect(p.segments[1]).toMatchObject({ seats: 4, offer: { price: { amount: 3200 } } });
    await t.call('POST', `/api/baskets/${b.id}/hold`);
    const sent = st.lastBooking as any;
    const train = st.bookingsBy!.smapi as any;
    expect(train.passengerSpecifications.map((x: any) => [x.detail.firstName, x.type, x.cards.map((c: any) => c.code).join()])).toEqual([
      ['Marc', 'PERSON', 'HALBTAX'], ['Julie', 'PERSON', ''], ['Léo', 'YOUTH', 'JUNIOR'], ['Zoé', 'FAMILY_CHILD', ''],
    ]);
    // mybuxi takes no SBB card: the ride gets none (only the operator's own passes and cards).
    expect(sent.passengerSpecifications.every((x: any) => x.cards.length === 0)).toBe(true);
    expect(sent.purchaser).toMatchObject({ detail: { firstName: 'Claire', lastName: 'Rochat', email: 'claire@example.ch' } });
    const c = (await t.call('POST', `/api/baskets/${b.id}/checkout`, { email: 'claire@example.ch', accept: true })).json;
    expect(c.customer).toMatchObject({ firstName: 'Claire', email: 'claire@example.ch' });
    const session = st.sessions.get(c.payment.sessionId)!;
    session.payment_status = 'paid';
    await t.webhook('checkout.session.completed', session);
    const done = (await t.call('GET', `/api/baskets/${b.id}`)).json;
    // the gateways' pax_1… mapped back to Plaza's travellers; the QR from securityFeatures; the PDF by its link
    expect(done.segments.map((s: any) => s.tickets.map((k: any) => k.passengerRef))).toEqual([['T1', 'T2', 'T3', 'T4'], ['T1', 'T2', 'T3', 'T4']]);
    expect(done.segments[0].tickets[2].barcode).toMatch(/^QR-.*-T3$/);
    const pdf = await t.call('GET', `/api/baskets/${b.id}/segments/S1/tickets/2/ticket.pdf`);
    expect(pdf.status).toBe(200);
    expect(t.mail.box[0]!.attachments).toHaveLength(8);
    // the admin's tables: the party and one ticket per traveller and operator
    const rows = await t.db.query<{ first_name: string; type: string; travel_card: string | null; is_booker: boolean; position: number }>('select first_name, type, travel_card, is_booker, position from traveller where basket_id = $1 order by position', [b.id]);
    expect(rows.rows.map((x) => [x.position, x.first_name, x.type, x.travel_card])).toEqual([[0, 'Marc', 'adult', 'half_fare'], [1, 'Julie', 'adult', null], [2, 'Léo', 'child', 'junior'], [3, 'Zoé', 'infant', null]]);
    expect(rows.rows.some((x) => x.is_booker)).toBe(false);
    const items = await t.db.query<{ travellers: { traveller_id: string; type: string }[] }>('select travellers from basket_item where basket_id = $1', [b.id]);
    expect(items.rows[0]!.travellers.map((x) => x.traveller_id)).toEqual(['T1', 'T2', 'T3', 'T4'].map((x) => `${b.id}-${x}`));
    const tickets = await t.db.query<{ n: number }>('select count(distinct traveller_id)::int as n from ticket join booking on booking.id = ticket.booking_id where booking.basket_id = $1', [b.id]);
    expect(tickets.rows[0]!.n).toBe(4);
  });

  it('public demo: a visitor\'s Reset touches only their baskets; everything needs the admin token', async () => {
    const reset: string[] = [];
    let wiped = 0;
    const app = plazaApp({ shop: t.s, bus: t.bus, swisspass: {} as SwissPass, stripe: {} as never, ondemand: {} as never, findBasket: async () => null, resetStore: async () => void wiped++, webUrl: '', partners: {}, publicDemo: true, adminToken: 'adm', resetBasket: async (id) => void reset.push(id), resetPartners: async () => {} });
    const b = await app.request('/api/baskets/from-paths', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payload }) });
    const cookie = b.headers.get('set-cookie')!.split(';')[0]!;
    const id = ((await b.json()) as { id: string }).id;
    const mine = await (await app.request('/api/demo/reset', { method: 'POST', headers: { cookie } })).json();
    expect(mine).toMatchObject({ scope: 'mine', baskets: 1 });
    expect(reset).toEqual([id]);
    expect(wiped).toBe(0);
    const all = await (await app.request('/api/demo/reset', { method: 'POST', headers: { 'x-demo-admin': 'adm' } })).json();
    expect(all).toMatchObject({ scope: 'all' });
    expect(wiped).toBe(1);
    // Every basket's event stream would show other visitors' basket ids: only with the admin token.
    expect((await app.request('/api/demo/events')).status).toBe(403);
    expect((await app.request('/api/demo/events', { headers: { 'x-demo-admin': 'nope' } })).status).toBe(403);
    const ac = new AbortController();
    const own = await app.request(`/api/demo/events?basket=${id}`, { signal: ac.signal });
    expect(own.status).toBe(200);
    ac.abort();
    const ac2 = new AbortController();
    const adm = await app.request('/api/demo/events', { headers: { 'x-demo-admin': 'adm' }, signal: ac2.signal });
    expect(adm.status).toBe(200);
    ac2.abort();
  });

  it('books a ride from the catalogue', async () => {
    const q = (await t.call('POST', '/api/rides/search', { from: 'andermatt-bahnhofplatz-gleis-0-sportgeschaeft', to: 'realp-bahnhof-mgb-autoverlad', date: '2026-12-19', time: '10:05', seats: 2 })).json;
    expect(q.at).toBe('2026-12-19T09:05:00.000Z');
    expect(q.options).toHaveLength(3);
    const b = (await t.call('POST', '/api/baskets/rides', { option: q.options[1], seats: 2 })).json;
    expect(b.source).toBe('catalogue');
    expect(b.segments[0]).toMatchObject({ kind: 'ondemand', seats: 2, tripId: 'TRIP-1' });
    // Two seats before anyone is named: two adults for the preview price and the traveller lines.
    expect(b.party).toEqual([{ kind: 'adult', card: 'none' }, { kind: 'adult', card: 'none' }]);
  });

  it('starts a signed-in catalogue basket with one line per seat, the customer first, priced for every seat', async () => {
    const q = (await t.call('POST', '/api/rides/search', { from: 'andermatt-bahnhofplatz-gleis-0-sportgeschaeft', to: 'realp-bahnhof-mgb-autoverlad', date: '2026-12-19', time: '10:05', seats: 3 })).json;
    const anna1 = { sub: 'sp-anna', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', email: 'anna@example.ch' };
    const three = await t.s.addRide({ option: q.options[1], seats: 3, lang: 'en', customer: anna1 });
    expect(three.travellers).toEqual([]);
    expect(three.party).toHaveLength(3);
    expect(t.s.total(three)).toBe(3 * 800);
    // One seat: the customer is the traveller.
    const one = await t.s.addRide({ option: q.options[1], seats: 1, lang: 'en', customer: anna1 });
    expect(one.travellers.map((x) => x.firstName)).toEqual(['Anna']);
  });

  it('books a ride from a place picked on the map in Paths, under the name Paths gave it', async () => {
    const fromPlace = { name: 'Walchwilerhus, Hospental', coord: [8.5712, 46.6203] };
    const q = (await t.call('POST', '/api/rides/search', { from: 'picked', fromPlace, to: 'andermatt-bahnhofplatz-gleis-0-sportgeschaeft', date: '2026-12-19', time: '10:05', seats: 1 })).json;
    expect(q.options.length).toBeGreaterThan(0);
    expect(q.options[0].from).toMatchObject({ name: 'Walchwilerhus, Hospental', coord: [8.5712, 46.6203] });
    const b = (await t.call('POST', '/api/baskets/rides', { option: q.options[0], seats: 1 })).json;
    expect(b.segments[0].from.name).toBe('Walchwilerhus, Hospental');
    // Only a name and a position in Switzerland.
    const bad = await t.call('POST', '/api/rides/search', { from: 'picked', fromPlace: { name: 'x', coord: [2.35, 48.85] }, to: 'realp-bahnhof-mgb-autoverlad', date: '2026-12-19', time: '10:05' });
    expect(bad.status).toBe(400);
  });
});
