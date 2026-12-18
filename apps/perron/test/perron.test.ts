/**
 * mybuxi's Perron in front of the mybuxi mock (both in-process): a booking made through the Perron leaves one
 * record per rider in the shared ticket schema; the provider cancels one rider in the Perron's portal, its
 * webhook reaches the Perron, the record turns cancelled by the operator, and the event goes on to Plaza.
 */
import { createServer, type Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { Lexicons } from '@atproto/lexicon';
import { LEXICONS } from '@pareto/schemas/lexicons';
import { NSID, type Alert, type Pass, type Ticket } from '@pareto/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configFromEnv, createPartners } from '../../partners/src/partners.js';
import { createPerron, type Perron } from '../src/perron.js';

const BASE = 18950;
const url = (n: number) => `http://127.0.0.1:${BASE + n}`;
const lex = new Lexicons(LEXICONS as never);

let perron: Perron;
let close: () => void;
const received: { body: string }[] = [];

beforeAll(async () => {
  const plaza: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => { received.push({ body }); res.writeHead(204).end(); });
  });
  await new Promise<void>((r) => plaza.listen(BASE + 91, '127.0.0.1', r));
  process.env.ONDEMAND_WEBHOOK_URL = `${url(12)}/x-perron/webhooks/osdm`;
  const cfg = configFromEnv({ PARTNERS_HUB_PORT: String(BASE), SWISSPASS_PORT: String(BASE + 1), STRIPE_MOCK_PORT: String(BASE + 2), SMAPI_PORT: String(BASE + 3), ONDEMAND_PORT: String(BASE + 4), ONDEMAND_PUBLIC_URL: url(4), MAILPIT_API: 'http://127.0.0.1:9', DEMO_RESET_EVERY_S: '0' });
  const p = createPartners(cfg);
  const mock = serve({ fetch: p.byName.ondemand.app.fetch, port: BASE + 4, hostname: '127.0.0.1' });
  perron = createPerron({ id: 'mybuxi', name: 'mybuxi', code: '9039', upstream: url(4), tokenUrl: `${url(4)}/oauth/token`, client: { id: 'perron', secret: 'perron-demo-secret' }, publicUrl: url(12), portal: true, marketplaces: [{ name: 'Plaza', key: 'k', webhookUrl: `${url(91)}/api/webhooks/osdm` }], wallets: [{ name: 'Pocket', key: 'wk', webhookUrl: `${url(91)}/api/pocket/webhooks/perron`, trusted: true }, { name: 'Other', key: 'ok' }] });
  const gw = serve({ fetch: perron.app.fetch, port: BASE + 12, hostname: '127.0.0.1' });
  close = () => { mock.close(); gw.close(); plaza.close(); };
});
afterAll(() => close());

const until = async <T>(fn: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms = 6000): Promise<T> => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 30));
  }
};
const key = { 'X-Perron-Key': 'k' };

describe('mybuxi Perron', () => {
  it('keeps a ticket per rider, and an operator cancel of one rider reaches the record and the marketplace', async () => {
    // Plaza's own client, through the Perron (base and token address are the Perron's).
    const od = createOsdmClient({ base: url(12), tokenUrl: `${url(12)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-PERRON' } });
    const at = new Date(Date.now() + 2 * 86400_000);
    at.setUTCHours(9, 0, 0, 0);
    const riders = [
      { externalRef: 'T1', type: 'PERSON', dateOfBirth: '1988-04-12' },
      { externalRef: 'T2', type: 'PERSON', dateOfBirth: '1995-09-03' },
    ];
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at.toISOString(), parameters: { numberOfPassengers: 2 } });
    const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: riders });
    const b = await od.post<BookingResponse>('/bookings', {
      offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['T1', 'T2'] }],
      passengerSpecifications: [
        { ...riders[0], detail: { firstName: 'Anna', lastName: 'Muster' }, 'x-account': 'acct:anna' },
        { ...riders[1], detail: { firstName: 'Luca', lastName: 'Bianchi' } },
      ],
      purchaser: { externalRef: 'purchaser', detail: { firstName: 'Anna', lastName: 'Muster', email: 'anna@example.ch' }, 'x-account': 'acct:anna' },
    });
    const ff = await od.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    expect(ff.fulfillments).toHaveLength(2);

    const list = (await (await fetch(`${url(12)}/x-perron/tickets?booking=${b.booking!.id}`, { headers: key })).json()) as { records: { value: Ticket; link: string }[] };
    expect(list.records).toHaveLength(2);
    for (const r of list.records) expect(() => lex.assertValidRecord(NSID.ticket, r.value)).not.toThrow();
    const luca = list.records.find((r) => r.value.passenger.firstName === 'Luca')!;
    expect(luca.value).toMatchObject({ status: 'active', kind: 'ride', provider: { id: 'mybuxi' }, purchaser: { account: 'acct:anna' }, price: { amount: 1300, currency: 'CHF' } });
    expect(luca.value.barcode?.data).toContain(luca.value.fulfillmentId);
    expect(list.records.find((r) => r.value.passenger.firstName === 'Anna')!.value.passenger.account).toBe('acct:anna');
    // Only the purchaser's tickets, by account; no key, no records.
    const mine = (await (await fetch(`${url(12)}/x-perron/tickets?passenger=acct:anna`, { headers: key })).json()) as { records: unknown[] };
    expect(mine.records).toHaveLength(1);
    expect((await fetch(`${url(12)}/x-perron/tickets`)).status).toBe(401);
    // The traveller's link works without a key.
    const link = (await (await fetch(`${url(12)}/x-perron/links/${luca.link}`)).json()) as { value: Ticket };
    expect(link.value.fulfillmentId).toBe(luca.value.fulfillmentId);

    // Reading the booking again (twice, and a fresh check) keeps each rider's price.
    await od.get(`/bookings/${b.booking!.id}`);
    await od.get(`/bookings/${b.booking!.id}`);
    const fresh = (await (await fetch(`${url(12)}/x-perron/tickets/${luca.value.fulfillmentId}?fresh=1`, { headers: key })).json()) as { value: Ticket };
    expect(fresh.value.price).toEqual({ amount: 1300, currency: 'CHF' });

    // mybuxi cancels Luca's ride in its portal.
    const page = await (await fetch(`${url(12)}/portal?basket=B-PERRON`)).text();
    expect(page).toContain('Luca Bianchi');
    const r = await fetch(`${url(12)}/portal/tickets/${luca.value.fulfillmentId}/cancel`, { method: 'POST', body: new URLSearchParams({ basket: 'B-PERRON', reason: 'passenger_hotline_cancel' }), redirect: 'manual' });
    expect(r.status).toBe(303);
    const after = (await (await fetch(`${url(12)}/x-perron/tickets/${luca.value.fulfillmentId}`, { headers: key })).json()) as { value: Ticket; rev: number };
    expect(after.value).toMatchObject({ status: 'cancelled', cancelledBy: 'operator', cancelReason: 'passenger_hotline_cancel', price: { amount: 1300, currency: 'CHF' } });
    expect(after.value.barcode).toBeTruthy();
    // Anna's ticket stays.
    const anna = (await (await fetch(`${url(12)}/x-perron/tickets?passenger=acct:anna`, { headers: key })).json()) as { records: { value: Ticket }[] };
    expect(anna.records[0]!.value.status).toBe('active');
    // The provider's webhook reached the Perron and went on to Plaza, naming the one ticket.
    const ev = await until(() => received.map((x) => JSON.parse(x.body)).find((e) => e.eventType === 'FULFILLMENT_CHANGED'));
    expect(ev.fulfillmentIds).toEqual([luca.value.fulfillmentId]);
    // A refund offer over a ticket the operator cancelled is refused at the provider.
    const refused = await od.post(`/bookings/${b.booking!.id}/refund-offers`, { fulfillmentIds: [luca.value.fulfillmentId] }).catch((e: { status: number }) => e);
    expect((refused as { status: number }).status).toBe(409);
    // Changes since a revision: the cancelled ticket only.
    const since = (await (await fetch(`${url(12)}/x-perron/tickets?since=${after.rev - 1}`, { headers: key })).json()) as { records: { value: Ticket }[] };
    expect(since.records.map((x) => x.value.fulfillmentId)).toEqual([luca.value.fulfillmentId]);
  });
});

describe('wallet spaces', () => {
  const pocket = { 'X-Perron-Key': 'wk', 'content-type': 'application/json' };
  const other = { 'X-Perron-Key': 'ok', 'content-type': 'application/json' };
  const ANNA = 'acct:annamuster01';
  const LUCA = 'acct:lucabianchi1';
  const MIA = 'acct:miakeller001';
  const sp = (a: string, rest = '') => `${url(12)}/x-perron/spaces/${a}${rest}`;
  const walletEvents = () => received.map((x) => JSON.parse(x.body) as { accounts?: string[]; what?: string }).filter((e) => e.accounts);

  it('connects a trusted wallet, shows tickets by role, and tells the wallet of a new booking', async () => {
    // Only a trusted wallet's word is enough; another wallet has to show a ticket link.
    expect((await fetch(sp(ANNA, '/readers'), { method: 'POST', headers: other, body: JSON.stringify({ proof: { kind: 'trusted_wallet' } }) })).status).toBe(403);
    for (const a of [ANNA, LUCA]) expect((await fetch(sp(a, '/readers'), { method: 'POST', headers: pocket, body: JSON.stringify({ proof: { kind: 'trusted_wallet' } }) })).status).toBe(200);
    expect((await fetch(sp(ANNA, '/tickets'), { headers: { 'X-Perron-Key': 'nope' } })).status).toBe(401);

    const od = createOsdmClient({ base: url(12), tokenUrl: `${url(12)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-WALLET' } });
    const at = new Date(Date.now() + 3 * 86400_000);
    at.setUTCHours(9, 0, 0, 0);
    const riders = [
      { externalRef: 'T1', type: 'PERSON', dateOfBirth: '1988-04-12' },
      { externalRef: 'T2', type: 'PERSON', dateOfBirth: '1995-09-03' },
    ];
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at.toISOString(), parameters: { numberOfPassengers: 2 } });
    const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: riders });
    const b = await od.post<BookingResponse>('/bookings', {
      offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['T1', 'T2'] }],
      passengerSpecifications: [
        { ...riders[0], detail: { firstName: 'Anna', lastName: 'Muster' }, 'x-account': ANNA },
        { ...riders[1], detail: { firstName: 'Luca', lastName: 'Bianchi' }, 'x-account': LUCA },
      ],
      purchaser: { externalRef: 'purchaser', detail: { firstName: 'Anna', lastName: 'Muster', email: 'anna@example.ch' }, 'x-account': ANNA },
    });
    await od.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});

    // Anna sees both tickets (hers, and Luca's as purchaser); Luca only his own.
    const annas = (await (await fetch(sp(ANNA, '/tickets'), { headers: pocket })).json()) as { records: { value: Ticket; role: string; link: string }[] };
    expect(annas.records.map((r) => `${r.value.passenger.firstName}:${r.role}`).sort()).toEqual(['Anna:both', 'Luca:purchaser']);
    const lucas = (await (await fetch(sp(LUCA, '/tickets'), { headers: pocket })).json()) as { records: { value: Ticket; role: string; link: string }[] };
    expect(lucas.records.map((r) => `${r.value.passenger.firstName}:${r.role}`)).toEqual(['Luca:traveller']);
    // The wallet heard of both spaces (one call, a nudge only: no ticket in it).
    const ev = await until(() => walletEvents().find((e) => e.accounts!.includes(LUCA)));
    expect(ev.accounts!.sort()).toEqual([ANNA, LUCA].sort());
    expect(JSON.stringify(ev)).not.toContain('Bianchi');

    // Another wallet: not connected, until it shows the link of one of Luca's tickets.
    expect((await fetch(sp(LUCA, '/tickets'), { headers: other })).status).toBe(403);
    expect((await fetch(sp(LUCA, '/readers'), { method: 'POST', headers: other, body: JSON.stringify({ proof: { kind: 'ticket_link', link: annas.records.find((r) => r.value.passenger.firstName === 'Anna')!.link } }) })).status).toBe(403);
    expect((await fetch(sp(LUCA, '/readers'), { method: 'POST', headers: other, body: JSON.stringify({ proof: { kind: 'ticket_link', link: lucas.records[0]!.link } }) })).status).toBe(200);
    expect((await fetch(sp(LUCA, '/tickets'), { headers: other })).status).toBe(200);

    // Notifications in each space: a ticket for each traveller (Luca hears who bought it).
    const alerts = async (a: string) => ((await (await fetch(sp(a, '/alerts'), { headers: pocket })).json()) as { records: { value: Alert }[] }).records.map((r) => r.value);
    const lucaSaw = await alerts(LUCA);
    expect(lucaSaw.map((x) => x.kind)).toEqual(['ticket_issued']);
    expect(lucaSaw[0]).toMatchObject({ publisher: { id: 'mybuxi' }, summary: expect.any(String), by: { firstName: 'Anna', lastName: 'Muster' }, text: 'Anna Muster bought you a ticket', subject: { booking: b.booking!.id } });
    for (const x of lucaSaw) expect(() => lex.assertValidRecord(NSID.alert, x)).not.toThrow();
    expect((await alerts(ANNA)).map((x) => x.kind)).toEqual(['ticket_issued']);

    // mybuxi cancels Luca's ride: Luca hears it, and so does Anna (she bought it), naming Luca.
    const lucaTicket = lucas.records[0]!.value;
    await fetch(`${url(12)}/portal/tickets/${lucaTicket.fulfillmentId}/cancel`, { method: 'POST', body: new URLSearchParams({ basket: 'B-WALLET', reason: 'vehicle_unavailable' }), redirect: 'manual' });
    await until(async () => (await alerts(LUCA)).some((x) => x.kind === 'ticket_cancelled'));
    expect((await alerts(LUCA))[0]).toMatchObject({ kind: 'ticket_cancelled', reason: 'vehicle_unavailable', subject: { ticket: lucaTicket.fulfillmentId } });
    expect((await alerts(ANNA))[0]).toMatchObject({ kind: 'ticket_cancelled', person: { firstName: 'Luca', lastName: 'Bianchi' } });
    expect((await alerts(ANNA))[0]!.person).not.toHaveProperty('account');
    // Read twice (webhook, then the portal's own read): one notification, not two.
    expect((await alerts(LUCA)).filter((x) => x.kind === 'ticket_cancelled')).toHaveLength(1);

    // The ride moves on (mybuxi's dispatcher): Anna, still on it, hears of the pick-up window.
    expect((await fetch(`${url(4)}/console/rides/${b.booking!.id}/advance`, { method: 'POST' })).status).toBe(200);
    const trip = await until(async () => (await alerts(ANNA)).find((x) => x.kind === 'trip_changed'));
    expect(trip).toMatchObject({ ride: { status: 'WINDOW_NARROWED', windowStart: expect.any(String), windowEnd: expect.any(String) }, subject: { booking: b.booking!.id } });
    expect(() => lex.assertValidRecord(NSID.alert, trip)).not.toThrow();
    // Luca is no longer on the ride: he hears nothing of it.
    expect((await alerts(LUCA)).some((x) => x.kind === 'trip_changed')).toBe(false);
    // since=<rev>: only what is new.
    const all = (await (await fetch(sp(ANNA, '/alerts'), { headers: pocket })).json()) as { rev: number; records: { rev: number }[] };
    expect(((await (await fetch(sp(ANNA, `/alerts?since=${all.records[0]!.rev}`), { headers: pocket })).json()) as { records: unknown[] }).records).toHaveLength(0);
    // The portal's booking page: the riders, and every place the tickets go (Plaza, each traveller's space and
    // the wallets reading it, the ticket links), reached from the board.
    await fetch(`${url(12)}/x-perron/tickets?booking=${b.booking!.id}`, { headers: key });
    const board = await (await fetch(`${url(12)}/portal?day=${at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' })}`)).text();
    expect(board).toContain(`portal?booking=${encodeURIComponent(b.booking!.id)}`);
    const detail = await (await fetch(`${url(12)}/portal?booking=${encodeURIComponent(b.booking!.id)}`)).text();
    expect(detail).toContain('Connected spaces');
    expect(detail).toContain('Anna Muster');
    expect(detail).toContain('Luca Bianchi');
    expect(detail).toMatch(/Marketplace<\/span> <b>Plaza<\/b>/);
    expect(detail).toContain('Sold the booking (basket B-WALLET)');
    expect(detail).toContain('Last read the tickets');
    expect(detail).toContain(`/x-perron/spaces/${ANNA}`);
    expect(detail).toContain('Pocket reads it and is nudged on each change');
    expect(detail).toContain('Other reads it');
    expect(detail).toContain('connected');
    expect(detail).toContain('shown a ticket link');
    expect(detail).toContain('notification');
    expect(detail).toMatch(/Ticket link<\/span> <b>Luca Bianchi&#39;s ticket/);
    // Luca's ticket was cancelled: its link says so.
    expect(detail).toContain('anyone holding it sees the ticket cancelled');
    // Opened with another day (a search result, the board of today): the ride's own day, with its van.
    const elsewhere = await (await fetch(`${url(12)}/portal?booking=${encodeURIComponent(b.booking!.id)}&day=2020-01-01`)).text();
    expect(elsewhere).toMatch(/pick-up <span class="tab">/);
    expect(elsewhere).toContain(`day=${at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' })}`);
    // The records stay behind the keys: no JSON of them on the portal.
    expect((await fetch(`${url(12)}/portal/tickets.json`)).status).toBe(404);
    // A link is a key: the page shows only its start.
    expect(detail).not.toContain(lucas.records[0]!.link);
    // A rider cancelled from the booking page comes back to it.
    const annaFid = annas.records.find((r) => r.value.passenger.firstName === 'Anna')!.value.fulfillmentId;
    const back = await fetch(`${url(12)}/portal/cancel`, { method: 'POST', body: new URLSearchParams({ scope: 'rider', id: annaFid, reason: 'service_disruption', back: `booking=${b.booking!.id}` }), redirect: 'manual' });
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toContain(`booking=${encodeURIComponent(b.booking!.id)}`);
    // Not connected: no notifications either.
    expect((await fetch(sp('acct:somebodyelse1', '/alerts'), { headers: pocket })).status).toBe(403);
  });

  it('links a pass bought elsewhere after a holder check, and a cancel at the provider reaches the wallet', async () => {
    const connect = (a: string, holder: object) => fetch(sp(a, '/readers'), { method: 'POST', headers: pocket, body: JSON.stringify({ proof: { kind: 'trusted_wallet' }, holder }) });
    await connect(LUCA, { firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03' });
    await connect(MIA, { firstName: 'Mia', lastName: 'Keller', birthDate: '2009-06-21' });
    // Mia's monthly pass, bought in the mybuxi app: not Luca's.
    const no = await fetch(sp(LUCA, '/passes'), { method: 'POST', headers: pocket, body: JSON.stringify({ number: 'MBX-M-MIA621' }) });
    expect(no.status).toBe(403);
    expect((await fetch(sp(MIA, '/passes'), { method: 'POST', headers: pocket, body: JSON.stringify({ number: 'MBX-X-NONE' }) })).status).toBe(404);
    const yes = (await (await fetch(sp(MIA, '/passes'), { method: 'POST', headers: pocket, body: JSON.stringify({ number: 'mbx-m-mia621' }) })).json()) as { value: Pass };
    expect(() => lex.assertValidRecord(NSID.pass, yes.value)).not.toThrow();
    expect(yes.value).toMatchObject({ kind: 'mybuxi-month', status: 'active', holder: { firstName: 'Mia', lastName: 'Keller' } });

    // mybuxi cancels the pass in its portal: the space reads it again and the wallet is told.
    const r = await fetch(`${url(12)}/portal/passes/cancel`, { method: 'POST', body: new URLSearchParams({ number: 'MBX-M-MIA621' }), redirect: 'manual' });
    expect(r.status).toBe(303);
    await until(() => walletEvents().find((e) => e.what === 'pass' && e.accounts!.includes(MIA)));
    const list = (await (await fetch(sp(MIA, '/passes'), { headers: pocket })).json()) as { records: { value: Pass }[] };
    expect(list.records[0]!.value).toMatchObject({ status: 'revoked', revokedReason: 'cancelled_by_issuer' });
    const miaSaw = ((await (await fetch(sp(MIA, '/alerts'), { headers: pocket })).json()) as { records: { value: Alert }[] }).records.map((r) => r.value);
    expect(miaSaw[0]).toMatchObject({ kind: 'pass_revoked', reason: 'cancelled_by_issuer', subject: { pass: 'MBX-M-MIA621' } });
    // Cancelled twice: the provider refuses.
    expect((await fetch(`${url(12)}/portal/passes/cancel`, { method: 'POST', body: new URLSearchParams({ number: 'MBX-M-MIA621' }), redirect: 'manual' })).status).toBe(409);
  });

  it('links a pass bought through a marketplace to its holder, and a cancel at the provider cancels its ticket too', async () => {
    const od = createOsdmClient({ base: url(12), tokenUrl: `${url(12)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-PASS' } });
    const luca = { externalRef: 'T1', type: 'PERSON', dateOfBirth: '1995-09-03' };
    const o = await od.post<OfferCollectionResponse>('/offers', { nonTripSearchCriteria: { validFrom: new Date().toISOString() }, offerSearchCriteria: { productTags: ['MYBUXI_WEEK'] }, anonymousPassengerSpecifications: [luca] });
    // Anna buys Luca a weekly pass (Luca's space is connected: earlier test).
    const b = await od.post<BookingResponse>('/bookings', {
      offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['T1'] }],
      passengerSpecifications: [{ ...luca, detail: { firstName: 'Luca', lastName: 'Bianchi' }, 'x-account': LUCA }],
      purchaser: { externalRef: 'purchaser', detail: { firstName: 'Anna', lastName: 'Muster', email: 'anna@example.ch' }, 'x-account': ANNA },
    });
    const ff = await od.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    const number = ff.fulfillments![0]!.controlNumber!;
    const passes = async (a: string) => ((await (await fetch(sp(a, '/passes'), { headers: pocket })).json()) as { records: { value: Pass }[] }).records.map((r) => r.value);
    const alerts = async (a: string) => ((await (await fetch(sp(a, '/alerts'), { headers: pocket })).json()) as { records: { value: Alert }[] }).records.map((r) => r.value);
    // Linked in Luca's space as a pass, and Luca hears of a new pass (not a new ticket).
    const linked = await until(async () => (await passes(LUCA)).find((p) => p.number === number));
    expect(linked).toMatchObject({ kind: 'mybuxi-week', status: 'active', holder: { firstName: 'Luca', lastName: 'Bianchi' } });
    expect(() => lex.assertValidRecord(NSID.pass, linked)).not.toThrow();
    const issued = (await alerts(LUCA)).find((a) => a.subject?.pass === number)!;
    expect(issued).toMatchObject({ kind: 'pass_issued', by: { firstName: 'Anna' }, text: 'Anna Muster bought you a pass' });
    expect(() => lex.assertValidRecord(NSID.alert, issued)).not.toThrow();

    // mybuxi cancels it in its portal: the pass's ticket is cancelled by the operator (the marketplace is told),
    // the linked pass shows revoked, and Luca and Anna hear of it once.
    const r = await fetch(`${url(12)}/portal/passes/cancel`, { method: 'POST', body: new URLSearchParams({ number }), redirect: 'manual' });
    expect(r.status).toBe(303);
    const rec = (await (await fetch(`${url(12)}/x-perron/tickets?booking=${b.booking!.id}`, { headers: key })).json()) as { records: { value: Ticket }[] };
    expect(rec.records[0]!.value).toMatchObject({ kind: 'pass', status: 'cancelled', cancelledBy: 'operator', controlNumber: number });
    // A withdrawal names no reason: the shop, the admin and Pocket all say "cancelled by mybuxi".
    expect(rec.records[0]!.value.cancelReason).toBeUndefined();
    expect((await passes(LUCA)).find((p) => p.number === number)).toMatchObject({ status: 'revoked', revokedReason: 'cancelled_by_issuer' });
    await until(() => received.some((x) => x.body.includes('FULFILLMENT_CHANGED') && x.body.includes(b.booking!.id)));
    await new Promise((ok) => setTimeout(ok, 300));
    const lucaSaw = (await alerts(LUCA)).filter((a) => a.subject?.pass === number && a.kind !== 'pass_issued');
    expect(lucaSaw).toEqual([expect.objectContaining({ kind: 'pass_revoked', reason: 'cancelled_by_issuer' })]);
    expect((await alerts(ANNA)).filter((a) => a.subject?.pass === number)).toEqual([expect.objectContaining({ kind: 'pass_revoked', summary: expect.stringContaining(number), person: { firstName: 'Luca', lastName: 'Bianchi' } })]);

    // Removed from the wallet: a read of the booking does not link it again.
    expect((await fetch(sp(LUCA, `/passes/${number}`), { method: 'DELETE', headers: pocket })).status).toBe(200);
    await od.get(`/bookings/${b.booking!.id}`);
    await new Promise((ok) => setTimeout(ok, 200));
    expect((await passes(LUCA)).some((p) => p.number === number)).toBe(false);
  });
});
