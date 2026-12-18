/**
 * Pocket against the real partner mocks and both Perrons, in-process (the demo story, Acts 1-3):
 * Anna and Luca sign in with SwissPass; Luca lets Anna book for him from his Pocket; Anna adds him in the shop
 * and his GA is read from SwissPass; the tickets land in both Pockets (Luca's as traveller, Anna's as purchaser);
 * mybuxi cancels Luca's ride and his Pocket hears of it live. Children: a guardian links a pass bought elsewhere.
 */
import { serve } from '@hono/node-server';
import { Lexicons } from '@atproto/lexicon';
import { NSID } from '@pareto/schemas';
import { LEXICONS } from '@pareto/schemas/lexicons';
import { pgClient, pgliteClient } from '@pareto/plaza-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configFromEnv, createPartners } from '../../partners/src/partners.js';
import { createPerron } from '../../perron/src/perron.js';
import { perronClient, perronWallet } from '../src/partners/perron.js';
import { plazaApp } from '../src/app.js';
import { eventBus } from '../src/events.js';
import { memoryMailer } from '../src/mail.js';
import { onDemandGateway, smapiGateway } from '../src/partners/osdm.js';
import { stripeGateway } from '../src/partners/stripe.js';
import { swissPass } from '../src/partners/swisspass.js';
import { pocket } from '../src/pocket/pocket.js';
import { shop } from '../src/shop.js';
import { plazaSpace } from '../src/space/space.js';
import { dbStore } from '../src/store.js';

const BASE = 19100;
const url = (n: number) => `http://127.0.0.1:${BASE + n}`;
const PLAZA = BASE + 91;
const PLAIN = BASE + 92;
const ANNA = 'sp-7d1c0a5e-anna';
const LUCA = 'sp-3f92b6c1-luca';

const day = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
const z = (hhmm: string) => `${day}T${hhmm}:00Z`;
const payload = Buffer.from(
  JSON.stringify({
    from: { name: 'Zürich HB', stop: '8503000' },
    to: { name: 'Realp' },
    departure: z('07:09'),
    arrival: z('09:24'),
    via: ['8505119'],
    travellers: [{ kind: 'adult' }, { kind: 'adult' }],
    legs: [
      { line: 'IR 26', operator: 'SBB', from: 'Zürich HB', to: 'Göschenen', fromStop: '8503000', toStop: '8505119', departure: z('07:09'), arrival: z('08:44') },
      { line: 'R', operator: 'MGB', from: 'Göschenen', to: 'Andermatt', fromStop: '8505119', toStop: '8505165', departure: z('08:52'), arrival: z('09:01') },
      { mode: 'ondemand', line: 'mybuxi Gotthard on demand', operator: 'mybuxi AG', zone: 'odv_31', from: 'Andermatt', to: 'Realp', fromStop: '8505165', fromCoord: [8.5947, 46.6366], toCoord: [8.5031, 46.5985], departure: z('09:05'), arrival: z('09:24'), window: { start: z('09:05'), end: z('09:15') } },
    ],
  }),
).toString('base64url');

const lex = new Lexicons(LEXICONS as never);

async function until<T>(fn: () => Promise<T | undefined | null | false>, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;
/**
 * A browser of its own (cookie jar), signed in as a SwissPass demo person through the real code flow: to Pocket
 * (its own client, back to Pocket's address), and to the shop too when `shop`.
 */
async function browser(sub: string, shop = false, port = PLAZA, pocketLogin = true): Promise<{ call: Call; cookie: () => string }> {
  let cookie = '';
  const keep = (res: Response) => {
    const set = res.headers.get('set-cookie');
    if (set && set.startsWith('plaza_sid')) cookie = set.split(';')[0]!;
    else if (set && !cookie) cookie = set.split(';')[0]!;
  };
  const call: Call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    keep(res);
    return { status: res.status, json: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
  };
  const signIn = async (login: string, client: string, landing: string) => {
    let start = await fetch(`http://127.0.0.1:${port}${login}`, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
    keep(start);
    // Plain dev: Pocket's login hands over to the shop's.
    if (start.headers.get('location')!.startsWith('/')) {
      start = await fetch(`http://127.0.0.1:${port}${start.headers.get('location')}`, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
      keep(start);
    }
    const authorize = new URL(start.headers.get('location')!);
    expect(authorize.searchParams.get('client_id')).toBe(client);
    const form = new URLSearchParams(Object.fromEntries(authorize.searchParams));
    form.set('persona', sub);
    const picked = await fetch(`${authorize.origin}${authorize.pathname}`, { method: 'POST', body: form, redirect: 'manual' });
    const back = await fetch(picked.headers.get('location')!, { headers: { cookie }, redirect: 'manual' });
    expect(back.headers.get('location')).toBe(landing);
  };
  if (pocketLogin) {
    if (port === PLAZA) await signIn('/api/pocket/auth/login?returnTo=/%23people', 'pocket-demo', 'http://pocket.test/#people');
    else await signIn('/api/pocket/auth/login?returnTo=/pocket/%23people', 'plaza-demo', 'http://plaza.test/pocket/#people');
  }
  if (shop) await signIn('/api/auth/login?returnTo=/', 'plaza-demo', 'http://plaza.test/');
  return { call, cookie: () => cookie };
}

/** Reads the Pocket event stream until an event named `name` comes. */
async function nextEvent(cookie: string, name: string, after: () => Promise<unknown>): Promise<string> {
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${PLAZA}/api/pocket/events`, { headers: { cookie }, signal: ac.signal });
  const reader = res.body!.getReader();
  let text = '';
  let started = false;
  const t0 = Date.now();
  try {
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), new Promise<never>((_, no) => setTimeout(() => no(new Error('no event')), 8000))]);
      if (done) throw new Error('stream ended');
      text += new TextDecoder().decode(value);
      if (!started && text.includes('event: hello')) {
        started = true;
        await after();
      }
      const m = new RegExp(`event: ${name}\\ndata: (.*)\\n`).exec(text);
      if (m) return m[1]!;
      if (Date.now() - t0 > 8000) throw new Error('no event');
    }
  } finally {
    ac.abort();
  }
}

let close: () => Promise<void>;
let demoWallet: ReturnType<typeof pocket>;
let anna: Awaited<ReturnType<typeof browser>>;
let luca: Awaited<ReturnType<typeof browser>>;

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
  const pc = {
    client: { id: 'perron', secret: 'perron-demo-secret' },
    marketplaces: [{ name: 'Plaza', key: 'plaza-test-key', webhookUrl: `http://127.0.0.1:${PLAZA}/api/webhooks/osdm` }],
    wallets: [{ name: 'Pocket', key: 'pocket-test-key', webhookUrl: `http://127.0.0.1:${PLAZA}/api/pocket/webhooks/perron`, trusted: true }],
  };
  const sbbPerron = createPerron({ ...pc, id: 'sbb', name: 'SBB', code: '1185', upstream: url(3), tokenUrl: `${url(3)}/oauth2/v2.0/token`, publicUrl: url(11) });
  const mybuxiPerron = createPerron({ ...pc, id: 'mybuxi', name: 'mybuxi', code: '9039', upstream: url(4), tokenUrl: `${url(4)}/oauth/token`, publicUrl: url(12), portal: true });
  servers.push(serve({ fetch: sbbPerron.app.fetch, port: BASE + 11, hostname: '127.0.0.1' }), serve({ fetch: mybuxiPerron.app.fetch, port: BASE + 12, hostname: '127.0.0.1' }));

  // PLAZA_TEST_DATABASE_URL: the same on a real Postgres (a schema of its own), which refuses some SQL PGlite takes.
  const pgUrl = process.env.PLAZA_TEST_DATABASE_URL;
  let db: Awaited<ReturnType<typeof pgliteClient>>;
  if (pgUrl) {
    const schema = `plaza_pocket_${Date.now()}`;
    await pgClient(pgUrl).query(`create schema ${schema}`);
    const u = new URL(pgUrl);
    u.searchParams.set('options', `-c search_path=${schema}`);
    db = pgClient(u.toString()) as unknown as typeof db;
  } else db = await pgliteClient();
  const store = await dbStore(db);
  const bus = eventBus(store);
  const creds = { clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret' };
  const smapi = smapiGateway({ base: url(11), tokenUrl: `${url(11)}/oauth2/v2.0/token`, ...creds });
  const ondemand = onDemandGateway({ base: url(12), tokenUrl: `${url(12)}/oauth/token`, ...creds });
  const perrons = { smapi: perronClient({ base: url(11), key: 'plaza-test-key' }), ondemand: perronClient({ base: url(12), key: 'plaza-test-key' }) };
  const stripe = stripeGateway({ secretKey: 'sk_test_mock_plaza', webhookSecret: 'whsec_mock_plaza', apiBase: url(2) }, bus.log);
  const swisspass = swissPass({ issuer: url(1), ...creds, redirectUri: `http://127.0.0.1:${PLAZA}/api/auth/callback` }, bus.log);
  const pocketSignIn = swissPass({ issuer: url(1), clientId: 'pocket-demo', clientSecret: 'pocket-demo-secret', redirectUri: `http://127.0.0.1:${PLAZA}/api/pocket/auth/callback` }, bus.log);
  // Plaza's own spaces (its notifications), read by Pocket like a Perron's, in-process.
  let told: (a: string[], w: string) => void = () => undefined;
  const space = plazaSpace({ db, publicUrl: `http://127.0.0.1:${PLAZA}`, wallets: [{ name: 'Pocket', key: 'pocket-test-key', trusted: true }], told: (a, w) => told(a, w) });
  await space.migrate();
  const wallet = pocket({
    db,
    perrons: [perronWallet({ id: 'sbb', name: 'SBB', base: url(11), key: 'pocket-test-key' }), perronWallet({ id: 'mybuxi', name: 'mybuxi', base: url(12), key: 'pocket-test-key' })],
    marketplaces: [perronWallet({ id: 'plaza', name: 'Plaza', base: 'http://plaza-space', prefix: '/x-plaza', key: 'pocket-test-key', fetch: (u, init) => Promise.resolve(space.app.fetch(new Request(u, init))) })],
    cards: (c) => swisspass.cards({ ...c, email: '' }),
  });
  await wallet.migrate();
  told = (a, w) => void wallet.spacesChanged('plaza', a, w);
  const s = shop({ store, bus, smapi, ondemand, stripe, mail: memoryMailer(), webUrl: 'http://plaza.test', perrons, swisspass, pocket: wallet, alerts: space });
  const findBasket = async (bookingId: string) => (await db.query<{ basket_id: string }>('select basket_id from booking where gateway_booking_id = $1 limit 1', [bookingId])).rows[0]?.basket_id ?? null;
  const app = plazaApp({ shop: s, bus, swisspass, stripe, ondemand, findBasket, resetStore: () => store.reset(), webUrl: 'http://plaza.test', partners: {}, adminToken: 'backoffice-test', pocket: wallet, pocketKey: 'pocket-test-key', pocketSignIn, pocketWebUrl: 'http://pocket.test', space });
  const plaza = serve({ fetch: app.fetch, port: PLAZA, hostname: '127.0.0.1' });
  // Plain dev: no client of Pocket's own (Pocket at /pocket/ of the shop, the shop's sign-in), new Pockets connected at once.
  const plainSp = swissPass({ issuer: url(1), ...creds, redirectUri: `http://127.0.0.1:${PLAIN}/api/auth/callback` }, bus.log);
  const plainWallet = pocket({ db, perrons: [perronWallet({ id: 'sbb', name: 'SBB', base: url(11), key: 'pocket-test-key' }), perronWallet({ id: 'mybuxi', name: 'mybuxi', base: url(12), key: 'pocket-test-key' })], autoConnect: true });
  const plainApp = plazaApp({ shop: s, bus, swisspass: plainSp, stripe, ondemand, findBasket, resetStore: async () => {
    await store.reset();
    await plainWallet.reset();
  }, seedDemo: () => plainWallet.seedDemo(), webUrl: 'http://plaza.test', partners: {}, pocket: plainWallet });
  servers.push(serve({ fetch: plainApp.fetch, port: PLAIN, hostname: '127.0.0.1' }) as never);
  // The public demo: each visitor has their own Anna and Luca (sub "<stock sub>-<tag>" at the SwissPass mock).
  demoWallet = pocket({ db, perrons: [perronWallet({ id: 'sbb', name: 'SBB', base: url(11), key: 'pocket-test-key' }), perronWallet({ id: 'mybuxi', name: 'mybuxi', base: url(12), key: 'pocket-test-key' })], cards: (c) => swisspass.cards({ ...c, email: '' }), autoConnect: true, demoPeople: true });
  await new Promise((r) => setTimeout(r, 50));
  anna = await browser(ANNA, true);
  luca = await browser(LUCA);
  close = async () => {
    plaza.close();
    for (const x of servers) x.close();
  };
});
afterAll(async () => close?.());

describe('Pocket', () => {
  let lucaAccount = '';

  it('signs in with SwissPass, connects the providers and shares Luca with Anna by an invitation link', async () => {
    const out = await fetch(`http://127.0.0.1:${PLAZA}/api/pocket/me`);
    expect(out.status).toBe(401);
    // A change nudge without the Perron's key is refused.
    expect((await fetch(`http://127.0.0.1:${PLAZA}/api/pocket/webhooks/perron`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ perron: 'mybuxi', accounts: ['acct:00000000000000000000'] }) })).status).toBe(401);
    expect((await luca.call('GET', '/api/pocket/session')).json.customer).toEqual({ firstName: 'Luca', lastName: 'Bianchi' });
    // Luca signed in to Pocket only, not to the shop.
    expect((await luca.call('GET', '/api/me')).json.customer).toBeNull();
    const me = (await luca.call('GET', '/api/pocket/me')).json;
    lucaAccount = me.account;
    expect(me.account).toMatch(/^acct:[0-9a-f]{20}$/);
    expect(me.profile).toMatchObject({ firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03' });
    expect(me.cards).toEqual([expect.objectContaining({ kind: 'ga', status: 'active' })]);
    expect(me.perrons.map((p: any) => `${p.id}:${p.kind}:${p.connected}`)).toEqual(['sbb:provider:false', 'mybuxi:provider:false', 'plaza:marketplace:false']);
    for (const who of [anna, luca]) for (const p of ['sbb', 'mybuxi', 'plaza']) expect((await who.call('POST', `/api/pocket/perrons/${p}`)).status).toBe(200);
    // Plaza's space takes only a wallet it trusts, with its key.
    expect((await fetch(`http://127.0.0.1:${PLAZA}/x-plaza/spaces/${lucaAccount}/alerts`, { headers: { 'X-Perron-Key': 'nope' } })).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${PLAZA}/x-plaza/spaces/${lucaAccount}/alerts`, { headers: { 'X-Perron-Key': 'pocket-test-key' } })).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${PLAZA}/x-plaza/spaces/acct:nobodyhere0000/alerts`, { headers: { 'X-Perron-Key': 'pocket-test-key' } })).status).toBe(403);

    // Luca lets Anna book for him: his details and passes, the tickets she buys for him. Not all his tickets.
    const inv = (await luca.call('POST', '/api/pocket/invites', { scopes: ['passes', 'tickets_cobooked', 'nonsense'] })).json;
    expect(inv.scopes).toEqual(['booking_profile', 'passes', 'tickets_cobooked']);
    expect((await anna.call('GET', `/api/pocket/invites/${inv.token}`)).json).toMatchObject({ ownerName: 'Luca Bianchi', scopes: ['booking_profile', 'passes', 'tickets_cobooked'] });
    expect((await luca.call('POST', `/api/pocket/invites/${inv.token}/accept`)).status).toBe(409);
    expect((await anna.call('POST', `/api/pocket/invites/${inv.token}/accept`)).status).toBe(200);
    expect((await anna.call('POST', `/api/pocket/invites/${inv.token}/accept`)).status).toBe(404);
    expect((await luca.call('GET', '/api/pocket/me')).json.given).toEqual([expect.objectContaining({ granteeName: 'Anna Muster', scopes: ['booking_profile', 'passes', 'tickets_cobooked'] })]);

    // Anna may now put Luca on a booking; his GA is read from SwissPass now. Luca may not put Anna on his.
    const people = (await anna.call('GET', '/api/pocket/people')).json.people;
    expect(people).toEqual([expect.objectContaining({ account: lucaAccount, via: 'companion', firstName: 'Luca', cards: [expect.objectContaining({ kind: 'ga' })] })]);
    expect((await luca.call('GET', '/api/pocket/people')).json.people).toEqual([]);

    // Paths for the two of them: the strictest of their settings.
    await luca.call('PUT', '/api/pocket/profile', { stepFree: true });
    await anna.call('PUT', '/api/pocket/profile', { walkSpeed: 'slow' });
    expect((await anna.call('PUT', '/api/pocket/profile', { walkSpeed: 'very' })).status).toBe(400);
    expect((await anna.call('GET', `/api/pocket/paths-options?with=${lucaAccount}`)).json.o).toBe('slow.stepfree.p2');
    expect((await anna.call('GET', '/api/pocket/paths-options')).json.o).toBe('slow');
    // Someone who shared nothing with Anna is left out.
    expect((await luca.call('GET', `/api/pocket/paths-options?with=${(await anna.call('GET', '/api/pocket/me')).json.account}`)).json.o).toBe('stepfree');
  });

  it('Anna books for herself and Luca from Pocket: his GA counts, both Pockets get the tickets, an operator cancel reaches his live', async () => {
    const id = (await anna.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    // What the browser sends for Luca: his name as typed and no card; Plaza fills both from his Pocket.
    const put = await anna.call('PUT', `/api/baskets/${id}/travellers`, {
      travellers: [
        { id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'none' },
        { id: '', firstName: 'L', lastName: 'B', birthDate: '2000-01-01', card: 'none', pocket: { account: lucaAccount, via: 'companion' }, cardFrom: { issuer: 'swisspass', number: 'forged' } },
      ],
      contact: { email: 'anna.muster@example.ch' },
    });
    expect(put.status).toBe(200);
    const t2 = put.json.travellers[1];
    expect(t2).toMatchObject({ firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', card: 'ga', pocket: { account: lucaAccount, via: 'companion' }, cardFrom: { issuer: 'swisspass' } });
    expect(t2.cardFrom.number).not.toBe('forged');
    expect(put.json.travellers[0]).toMatchObject({ card: 'half-fare' });
    // A Pocket person nobody shared: dropped back to a typed traveller.
    const bad = await anna.call('PUT', `/api/baskets/${id}/travellers`, { travellers: [put.json.travellers[0], { ...t2, pocket: { account: 'acct:00000000000000000000', via: 'companion' } }], contact: { email: 'anna.muster@example.ch' } });
    expect(bad.json.travellers[1].pocket).toBeUndefined();
    expect(bad.json.travellers[1].cardFrom).toBeUndefined();
    await anna.call('PUT', `/api/baskets/${id}/travellers`, { travellers: [put.json.travellers[0], t2], contact: { email: 'anna.muster@example.ch' } });

    expect((await anna.call('POST', `/api/baskets/${id}/hold`)).status).toBe(200);
    const c = await anna.call('POST', `/api/baskets/${id}/checkout`, { email: 'anna.muster@example.ch', accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    await until(async () => (await anna.call('GET', `/api/baskets/${id}`)).json.status === 'confirmed');

    // Luca's Pocket: his two tickets (train, ride), as traveller, bought by Anna.
    const lt = await until(async () => {
      const r = (await luca.call('GET', '/api/pocket/tickets')).json;
      return r.tickets.length === 2 && r;
    });
    expect(lt.errors).toEqual([]);
    expect(lt.tickets.map((k: any) => `${k.perron}:${k.role}:${k.via}`).sort()).toEqual(['mybuxi:traveller:own', 'sbb:traveller:own']);
    for (const k of lt.tickets) expect(k.value).toMatchObject({ passenger: { firstName: 'Luca' }, purchaser: { firstName: 'Anna', lastName: 'Muster' }, status: 'active' });
    // The train's legs by stop name, as SBB's answer gives them.
    expect(lt.tickets.find((k: any) => k.perron === 'sbb').value.legs[0]).toMatchObject({ from: 'Zürich HB', to: 'Göschenen', line: 'IR 26' });
    // Anna's: her own two and Luca's two as purchaser.
    const at = (await anna.call('GET', '/api/pocket/tickets')).json.tickets;
    expect(at.map((k: any) => `${k.value.passenger.firstName}:${k.role}`).sort()).toEqual(['Anna:both', 'Anna:both', 'Luca:purchaser', 'Luca:purchaser']);

    // Notifications: each from the space that keeps it. Luca: his two tickets (from SBB's and mybuxi's Perrons).
    // Anna: her own two tickets, and the paid order from Plaza (with the amount).
    const kinds = (r: any) => r.alerts.map((a: any) => `${a.source}:${a.value.kind}`).sort();
    const la = await until(async () => { const r = (await luca.call('GET', '/api/pocket/alerts')).json; return r.alerts.length === 2 && r; });
    expect(kinds(la)).toEqual(['mybuxi:ticket_issued', 'sbb:ticket_issued']);
    expect(la.unread).toBe(2);
    expect(la.alerts[0].value.text).toBe('Anna Muster bought you a ticket');
    const aa = await until(async () => { const r = (await anna.call('GET', '/api/pocket/alerts')).json; return r.alerts.length === 3 && r; });
    expect(kinds(aa)).toEqual(['mybuxi:ticket_issued', 'plaza:order_paid', 'sbb:ticket_issued']);
    const paidAlert = aa.alerts.find((a: any) => a.value.kind === 'order_paid').value;
    expect(paidAlert).toMatchObject({ publisher: { id: 'plaza' }, amount: { amount: 5030, currency: 'CHF' }, summary: expect.stringContaining('→'), url: `http://plaza.test/api/auth/login?returnTo=%2Forder%2F${id}`, subject: { order: expect.any(String) } });
    expect(paidAlert.url).not.toContain('t=');
    expect(paidAlert.url).not.toContain('token');
    for (const a of [...la.alerts, ...aa.alerts]) expect(() => lex.assertValidRecord(NSID.alert, a.value)).not.toThrow();
    // Luca looks: nothing unread.
    expect((await luca.call('POST', '/api/pocket/alerts/seen')).status).toBe(204);
    expect((await luca.call('GET', '/api/pocket/alerts')).json.unread).toBe(0);

    // mybuxi cancels Luca's ride: his Pocket hears of it on its live stream, and the ticket says so.
    const ride = lt.tickets.find((k: any) => k.perron === 'mybuxi');
    const ev = await nextEvent(luca.cookie(), 'changed', () =>
      fetch(`${url(12)}/portal/tickets/${ride.value.fulfillmentId}/cancel`, { method: 'POST', body: new URLSearchParams({ basket: id, reason: 'passenger_hotline_cancel' }), redirect: 'manual' }),
    );
    expect(JSON.parse(ev)).toMatchObject({ what: 'ticket', perron: 'mybuxi' });
    const after = (await luca.call('GET', '/api/pocket/tickets')).json.tickets.find((k: any) => k.perron === 'mybuxi');
    expect(after.value).toMatchObject({ status: 'cancelled', cancelledBy: 'operator' });
    expect((await anna.call('GET', '/api/pocket/tickets')).json.tickets.filter((k: any) => k.value.status === 'cancelled')).toHaveLength(1);

    // The cancel as notifications: Luca hears it from mybuxi; Anna hears it too, and Plaza tells her the CHF 16
    // it owes her (Luca's share of the ride), then that it paid it back once support settles it.
    const lc = await until(async () => { const r = (await luca.call('GET', '/api/pocket/alerts')).json; return r.unread === 1 && r; });
    expect(lc.alerts[0].value).toMatchObject({ kind: 'ticket_cancelled', reason: 'passenger_hotline_cancel', publisher: { id: 'mybuxi' } });
    const due = await until(async () => (await anna.call('GET', '/api/pocket/alerts')).json.alerts.find((a: any) => a.value.kind === 'refund_due'));
    expect(due.value).toMatchObject({ amount: { currency: 'CHF' }, person: { firstName: 'Luca', lastName: 'Bianchi' }, reason: 'passenger_hotline_cancel', subject: { ticket: ride.value.fulfillmentId } });
    expect(due.value.amount.amount).toBe(ride.value.price.amount);
    expect((await anna.call('GET', '/api/pocket/alerts')).json.alerts.find((a: any) => a.value.kind === 'ticket_cancelled' && a.source === 'mybuxi').value.person).toMatchObject({ firstName: 'Luca' });
    const settled = await fetch(`http://127.0.0.1:${PLAZA}/api/backoffice/baskets/${id}/tickets/${ride.value.fulfillmentId}/settle`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-backoffice-token': 'backoffice-test' }, body: JSON.stringify({ staff: 'Sara Support' }) });
    expect(settled.status).toBe(200);
    const paidBack = await until(async () => (await anna.call('GET', '/api/pocket/alerts')).json.alerts.find((a: any) => a.value.kind === 'refund_paid'));
    expect(paidBack.value).toMatchObject({ amount: due.value.amount, person: { firstName: 'Luca' }, subject: { ticket: ride.value.fulfillmentId } });
    // The order's ride line: what was given back on it, for the line's price.
    const view = (await anna.call('GET', `/api/baskets/${id}`)).json;
    expect(view.segments.find((x: any) => x.kind === 'ondemand').refundedAmount).toBe(due.value.amount.amount);

    // Luca withdraws: Anna can no longer add him, and her Pocket keeps only what she bought.
    const grant = (await luca.call('GET', '/api/pocket/me')).json.given[0];
    expect((await anna.call('DELETE', '/api/pocket/grants/nope')).status).toBe(404);
    expect((await luca.call('DELETE', `/api/pocket/grants/${grant.id}`)).status).toBe(200);
    expect((await anna.call('GET', '/api/pocket/people')).json.people).toEqual([]);
    expect((await anna.call('GET', '/api/pocket/me')).json.received).toEqual([]);
  }, 30_000);

  it('keeps a child profile: the guardian links a pass bought elsewhere, and a cancel at mybuxi shows', async () => {
    expect((await anna.call('POST', '/api/pocket/wards', { firstName: 'Old', lastName: 'Enough', birthDate: '1990-01-01' })).status).toBe(400);
    const v = (await anna.call('POST', '/api/pocket/wards', { firstName: 'Mia', lastName: 'Keller', birthDate: '2009-06-21' })).json;
    const mia = v.wards[0];
    expect(mia).toMatchObject({ firstName: 'Mia', guardian: v.account });
    expect((await anna.call('GET', '/api/pocket/people')).json.people).toEqual([expect.objectContaining({ account: mia.account, via: 'guardian' })]);
    // Luca cannot link passes for Anna's child; Anna cannot link Mia's pass as her own.
    expect((await luca.call('POST', '/api/pocket/passes', { perron: 'mybuxi', number: 'MBX-M-MIA621', for: mia.account })).status).toBe(403);
    expect((await anna.call('POST', '/api/pocket/passes', { perron: 'mybuxi', number: 'MBX-M-MIA621' })).status).toBe(409);
    const linked = await anna.call('POST', '/api/pocket/passes', { perron: 'mybuxi', number: 'MBX-M-MIA621', for: mia.account });
    expect(linked.status).toBe(200);
    expect(linked.json.me.passes).toEqual([expect.objectContaining({ perron: 'mybuxi', value: expect.objectContaining({ kind: 'mybuxi-month', status: 'active', holder: expect.objectContaining({ firstName: 'Mia' }) }) })]);
    // The shop offers her pass when Anna adds Mia to a basket.
    expect((await anna.call('GET', '/api/pocket/people')).json.people[0].passes).toEqual([expect.objectContaining({ kind: 'mybuxi-month', number: 'MBX-M-MIA621', status: 'active' })]);

    // mybuxi cancels the pass: Anna's Pocket hears of it, and shows it cancelled.
    const ev = await nextEvent(anna.cookie(), 'changed', () => fetch(`${url(12)}/portal/passes/cancel`, { method: 'POST', body: new URLSearchParams({ number: 'MBX-M-MIA621' }), redirect: 'manual' }));
    expect(JSON.parse(ev)).toMatchObject({ what: 'pass' });
    expect((await anna.call('GET', '/api/pocket/me')).json.passes[0].value).toMatchObject({ status: 'revoked', revokedReason: 'cancelled_by_issuer' });
    expect((await anna.call('GET', '/api/pocket/people')).json.people[0].passes).toBeUndefined();

    // Anna books herself and Mia; mybuxi cancels Mia's ride. Anna's list holds one card per event: the cancel
    // once (her space as purchaser, Mia's as traveller), and no "bought by Anna" for Mia's tickets.
    const id = (await anna.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    const put = await anna.call('PUT', `/api/baskets/${id}/travellers`, {
      travellers: [
        { id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'none' },
        { id: '', firstName: 'Mia', lastName: 'Keller', birthDate: '2009-06-21', card: 'none', pocket: { account: mia.account, via: 'guardian' } },
      ],
      contact: { email: 'anna.muster@example.ch' },
    });
    expect(put.json.travellers[1].pocket).toMatchObject({ account: mia.account });
    expect((await anna.call('POST', `/api/baskets/${id}/hold`)).status).toBe(200);
    const pay = await anna.call('POST', `/api/baskets/${id}/checkout`, { email: 'anna.muster@example.ch', accept: true });
    await fetch(pay.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    await until(async () => (await anna.call('GET', `/api/baskets/${id}`)).json.status === 'confirmed');
    const miaRide = await until(async () => (await anna.call('GET', '/api/pocket/tickets')).json.tickets.find((k: any) => k.perron === 'mybuxi' && k.value.passenger.firstName === 'Mia' && k.value.bookingId));
    await fetch(`${url(12)}/portal/tickets/${miaRide.value.fulfillmentId}/cancel`, { method: 'POST', body: new URLSearchParams({ basket: id, reason: 'vehicle_unavailable' }), redirect: 'manual' });
    await until(async () => (await anna.call('GET', '/api/pocket/alerts')).json.alerts.some((a: any) => a.value.kind === 'refund_due' && a.value.subject?.ticket === miaRide.value.fulfillmentId));
    const all = (await anna.call('GET', '/api/pocket/alerts')).json.alerts;
    const aboutMia = (kind: string) => all.filter((a: any) => a.value.kind === kind && a.value.subject?.ticket === miaRide.value.fulfillmentId);
    expect(aboutMia('ticket_cancelled')).toHaveLength(1);
    expect(all.filter((a: any) => a.whose === mia.account && a.value.kind === 'ticket_issued')).toHaveLength(0);
    // Mia's pass, withdrawn earlier: shown once, from her space.
    expect(all.filter((a: any) => a.value.kind === 'pass_revoked')).toEqual([expect.objectContaining({ whose: mia.account })]);
    // Seen up to the newest shown only.
    const newest = all[0].value.createdAt;
    expect((await anna.call('POST', '/api/pocket/alerts/seen', { until: newest })).status).toBe(204);
    expect((await anna.call('GET', '/api/pocket/alerts')).json).toMatchObject({ unread: 0, seenAt: newest });

    expect((await anna.call('DELETE', `/api/pocket/wards/${mia.account}`)).status).toBe(200);
    expect((await anna.call('GET', '/api/pocket/me')).json.wards).toEqual([]);
  });

  it('declines an invitation: the link is used up and the owner sees it; "tickets bought together" is always in', async () => {
    const inv = (await luca.call('POST', '/api/pocket/invites', { scopes: [] })).json;
    expect(inv.scopes).toEqual(['booking_profile', 'tickets_cobooked']);
    expect((await anna.call('POST', `/api/pocket/invites/${inv.token}/decline`)).status).toBe(204);
    expect((await anna.call('GET', `/api/pocket/invites/${inv.token}`)).status).toBe(404);
    expect((await anna.call('POST', `/api/pocket/invites/${inv.token}/accept`)).status).toBe(404);
    expect((await luca.call('GET', '/api/pocket/me')).json.declined).toEqual([expect.objectContaining({ name: 'Anna Muster' })]);
  });

  it("a companion's own mybuxi pass: listed only when they share passes, never a 10-ride card; a pass no longer shared leaves the basket", async () => {
    // Anna buys Luca a weekly pass and a 10-ride card; Luca links both in his Pocket.
    const lucaLine = { id: '', firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', card: 'none' };
    const buy = async (product: string): Promise<string> => {
      const id = (await anna.call('POST', '/api/baskets/passes', { product, lang: 'en' })).json.id as string;
      expect((await anna.call('PUT', `/api/baskets/${id}/travellers`, { travellers: [lucaLine], contact: { email: 'anna.muster@example.ch' } })).status).toBe(200);
      expect((await anna.call('POST', `/api/baskets/${id}/hold`)).status).toBe(200);
      const c = await anna.call('POST', `/api/baskets/${id}/checkout`, { email: 'anna.muster@example.ch', accept: true });
      await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
      const v = await until(async () => {
        const r = (await anna.call('GET', `/api/baskets/${id}`)).json;
        return r.status === 'confirmed' && r;
      });
      return v.segments[0].pass.number as string;
    };
    const week = await buy('MYBUXI_WEEK');
    const ten = await buy('MYBUXI_10');
    for (const number of [week, ten]) expect((await luca.call('POST', '/api/pocket/passes', { perron: 'mybuxi', number })).status).toBe(200);

    // Shared without passes: no cards, no passes.
    const share = async (scopes: string[]) => {
      const inv = (await luca.call('POST', '/api/pocket/invites', { scopes })).json;
      expect((await anna.call('POST', `/api/pocket/invites/${inv.token}/accept`)).status).toBe(200);
    };
    const unshare = async () => {
      for (const g of (await luca.call('GET', '/api/pocket/me')).json.given) expect((await luca.call('DELETE', `/api/pocket/grants/${g.id}`)).status).toBe(200);
    };
    await share(['tickets_cobooked']);
    const [p0] = (await anna.call('GET', '/api/pocket/people')).json.people;
    expect(p0).toMatchObject({ account: lucaAccount, via: 'companion' });
    expect(p0.passes).toBeUndefined();
    expect(p0.cards).toBeUndefined();
    await unshare();

    // Shared with passes: his weekly pass, not the 10-ride card (it would pay anyone's rides).
    await share(['passes']);
    const [p1] = (await anna.call('GET', '/api/pocket/people')).json.people;
    expect(p1.passes.map((x: any) => x.number)).toEqual([week]);

    // In a basket: his weekly pass is marked as his; a number typed for him that Pocket does not list is not.
    const id = (await anna.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    const me = { id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'none' };
    const put = async (pass: { kind: string; number: string; fromPocket?: boolean }) =>
      (await anna.call('PUT', `/api/baskets/${id}/travellers`, { travellers: [me, { ...lucaLine, pocket: { account: lucaAccount, via: 'companion' }, pass }], contact: { email: 'anna.muster@example.ch' } })).json;
    expect((await put({ kind: 'mybuxi-10', number: ten, fromPocket: true })).travellers[1].pass).toEqual({ kind: 'mybuxi-10', number: ten });
    expect((await put({ kind: 'mybuxi-week', number: week })).travellers[1].pass).toEqual({ kind: 'mybuxi-week', number: week, fromPocket: true });

    // Luca stops sharing: the pass from his Pocket leaves the line, even if the browser sends it again.
    await unshare();
    const after = await put({ kind: 'mybuxi-week', number: week });
    expect(after.travellers[1].pocket).toBeUndefined();
    expect(after.travellers[1].pass).toBeUndefined();
  }, 30_000);

  it('plain dev: Pocket signs in through the shop and stays signed in; a new Pocket is connected at once', async () => {
    const mia = await browser('sp-a40e77d2-mia', false, PLAIN);
    expect((await mia.call('GET', '/api/pocket/session')).json.customer).toEqual({ firstName: 'Mia', lastName: 'Keller' });
    // The first screen asks for tickets, notifications and the profile at once: every answer sees the connections.
    const [, , me] = await Promise.all([mia.call('GET', '/api/pocket/tickets'), mia.call('GET', '/api/pocket/alerts'), mia.call('GET', '/api/pocket/me')]);
    expect(me.json.perrons.map((p: any) => `${p.id}:${p.connected}:${p.passes}`)).toEqual(['sbb:true:false', 'mybuxi:true:true']);
    await mia.call('POST', '/api/pocket/auth/logout');
    expect((await mia.call('GET', '/api/pocket/session')).json.customer).toBeNull();
  });
  it("the shop's sign-in reaches only the people and Paths options, not the rest of Pocket", async () => {
    const mia = await browser('sp-a40e77d2-mia', true, PLAZA, false);
    expect((await mia.call('GET', '/api/me')).json.customer).toMatchObject({ firstName: 'Mia' });
    expect((await mia.call('GET', '/api/pocket/session')).json.customer).toBeNull();
    expect((await mia.call('GET', '/api/pocket/me')).status).toBe(401);
    expect((await mia.call('GET', '/api/pocket/tickets')).status).toBe(401);
    expect((await mia.call('GET', '/api/pocket/people')).json).toEqual({ people: [] });
    expect((await mia.call('GET', '/api/pocket/paths-options')).status).toBe(200);
  });

  it('after a full demo reset Luca already lets Anna book for him, with his GA, and both Pockets are connected', async () => {
    const r = await fetch(`http://127.0.0.1:${PLAIN}/api/demo/reset`, { method: 'POST' });
    expect(await r.json()).toMatchObject({ ok: true, scope: 'all', people: 'seeded' });
    const a = await browser(ANNA, true, PLAIN, false);
    const people = (await a.call('GET', '/api/pocket/people')).json.people;
    expect(people).toEqual([expect.objectContaining({ via: 'companion', firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', scopes: ['booking_profile', 'passes', 'tickets_cobooked'] })]);
    // The shop takes him from her Pocket as before, with his GA read from SwissPass.
    const id = (await a.call('POST', '/api/baskets/from-paths', { payload, lang: 'en' })).json.id as string;
    const put = await a.call('PUT', `/api/baskets/${id}/travellers`, {
      travellers: [
        { id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'none' },
        { id: '', firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', card: 'none', pocket: { account: people[0].account, via: 'companion' } },
      ],
      contact: { email: 'anna.muster@example.ch' },
    });
    expect(put.json.travellers[1]).toMatchObject({ card: 'ga', pocket: { account: people[0].account, via: 'companion' } });
    // Luca's Pocket: his grant to Anna is listed, and the providers are connected without a first sign-in.
    const l = await browser(LUCA, false, PLAIN);
    const me = (await l.call('GET', '/api/pocket/me')).json;
    expect(me.given).toEqual([expect.objectContaining({ granteeName: 'Anna Muster', scopes: ['booking_profile', 'passes', 'tickets_cobooked'] })]);
    expect(me.perrons.map((p: any) => `${p.id}:${p.connected}`)).toEqual(['sbb:true', 'mybuxi:true']);
  });

  it("public demo: a visitor's own Anna can book for that visitor's Luca at her first sign-in, with his GA", async () => {
    const tag = '0123456789ab';
    const annaCopy = { sub: `${ANNA}-${tag}`, firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', email: 'anna.muster@example.ch' };
    const people = await demoWallet.people(annaCopy);
    expect(people).toEqual([expect.objectContaining({ via: 'companion', firstName: 'Luca', lastName: 'Bianchi', cards: [expect.objectContaining({ kind: 'ga', status: 'active' })] })]);
    // That visitor's Luca: the same account he gets when he signs in, connected, his grant to Anna listed.
    const me = await demoWallet.view({ sub: `${LUCA}-${tag}`, firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03', email: 'luca.bianchi@example.ch' });
    expect(me.account).toBe(people[0]!.account);
    expect(me.given).toEqual([expect.objectContaining({ granteeName: 'Anna Muster' })]);
    expect(me.perrons.map((p) => `${p.id}:${p.connected}`)).toEqual(['sbb:true', 'mybuxi:true']);
    // Another visitor's Anna does not see this one's Luca; once Luca withdraws, it stays withdrawn.
    expect((await demoWallet.people({ ...annaCopy, sub: `${ANNA}-ba9876543210` })).map((p) => p.account)).not.toContain(me.account);
    await demoWallet.revoke({ sub: `${LUCA}-${tag}`, firstName: 'Luca', lastName: 'Bianchi', email: '' }, me.given[0]!.id);
    expect(await demoWallet.people(annaCopy)).toEqual([]);
  });

  it('the shop no longer offers a bought pass the operator has forgotten (the mocks restarted, as on a redeploy)', async () => {
    const id = (await anna.call('POST', '/api/baskets/passes', { product: 'MYBUXI_10', lang: 'en' })).json.id as string;
    await anna.call('PUT', `/api/baskets/${id}/travellers`, { travellers: [{ id: '', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'none' }], contact: { email: 'anna.muster@example.ch' } });
    expect((await anna.call('POST', `/api/baskets/${id}/hold`)).status).toBe(200);
    const c = await anna.call('POST', `/api/baskets/${id}/checkout`, { email: 'anna.muster@example.ch', accept: true });
    await fetch(c.json.payment.url, { method: 'POST', body: new URLSearchParams({ card: '4242 4242 4242 4242', action: 'pay' }), redirect: 'manual' });
    await until(async () => (await anna.call('GET', `/api/baskets/${id}`)).json.status === 'confirmed');
    expect((await anna.call('GET', '/api/me/passes')).json.passes).toEqual([expect.objectContaining({ product: 'MYBUXI_10', left: 10 })]);
    const r = await fetch(`${url(0)}/reset`, { method: 'POST' });
    expect(r.ok).toBe(true);
    expect((await anna.call('GET', '/api/me/passes')).json.passes).toEqual([]);
  });
});
