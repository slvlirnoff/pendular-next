/**
 * Plaza API routes (Hono), all under /api. The web app (apps/plaza) is served beside it.
 * A browser owns the baskets it created (session cookie); the e-mail link carries the basket's token.
 */
import { connectZones } from '@pareto/osdm/zoneGraph';
import { errorText, requestLang } from './errorText.js';
import { OsdmError } from '@pareto/osdm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { DEFAULT_FROM, DEFAULT_PASS_ZONES, DEFAULT_TO, DISCOUNT_CARDS, FARE_ZONES, PASSES, PLACES, RIDE_FARE, SBB_PRODUCTS, SUMMER_SEASON, ZONES } from './catalogue.js';
import type { Basket, Customer, Lang, Place, Traveller } from './domain/types.js';
import { consoleEvent, type EventBus } from './events.js';
import type { PendingSignIn, SwissPass } from './partners/swisspass.js';
import type { OnDemandGateway, RideOption } from './partners/osdm.js';
import { problemText } from './partners/osdm.js';
import type { StripeGateway } from './partners/stripe.js';
import { BadPayload } from './paths.js';
import { catchesTransit, customerStatus, plannedWindow, ShopError, toTransitWindow, type Shop } from './shop.js';
import { fromZurich } from './time.js';
import type { Pocket } from './pocket/pocket.js';
import { pocketRoutes } from './pocket/routes.js';

export interface AppDeps {
  shop: Shop;
  bus: EventBus;
  swisspass: SwissPass;
  stripe: StripeGateway;
  ondemand: OnDemandGateway;
  /** Basket id for a gateway booking id (OSDM webhooks). */
  findBasket: (gatewayBookingId: string) => Promise<string | null>;
  resetStore: () => Promise<void>;
  webUrl: string;
  /** Shown to the web app: where the partners' hub and consoles are. */
  partners: { hub?: string; swisspass?: string; stripe?: string; smapi?: string; ondemand?: string; mail?: string; mybuxiPortal?: string };
  /** Resets the mocks and Mailpit too (hub POST /reset). */
  resetPartners?: () => Promise<void>;
  /** After a full reset (Plaza, then the mocks and Perrons): put the demo's people back (Pocket.seedDemo). */
  seedDemo?: () => Promise<unknown>;
  /** Hub POST /reset?basket=: that basket's fault switches back to normal. */
  resetBasket?: (basketId: string) => Promise<void>;
  /** DEMO_PUBLIC=1: Reset only touches the visitor's own baskets unless X-Demo-Admin is sent. */
  publicDemo?: boolean;
  adminToken?: string;
  secureCookies?: boolean;
  /** Pocket, the traveller's wallet, on the same sign-in (routes under /api/pocket). */
  pocket?: Pocket;
  /** Pocket's key at the Perrons: their change nudges carry it. */
  pocketKey?: string;
  /**
   * Pocket's own SwissPass client and address (its own host in the demo: pocket-demo). Without them Pocket signs
   * in with the shop's client and lives at <webUrl>/pocket/.
   */
  pocketSignIn?: SwissPass;
  pocketWebUrl?: string;
  /** Plaza's own traveller spaces (its notifications), under /x-plaza: read by wallets with their key. */
  space?: { app: Hono };
}

interface Session {
  customer?: Customer;
  /** Signed in to Pocket (its own client); on its own host the shop's customer is never set. */
  pocketCustomer?: Customer;
  baskets: Set<string>;
  pending: Map<string, PendingSignIn>;
  at: number;
}

const LANGS: Lang[] = ['en', 'de', 'fr', 'it'];
const lang = (v: unknown): Lang => (LANGS.includes(v as Lang) ? (v as Lang) : 'en');

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** What the web app gets: the basket without its token unless the caller owns it. */
function view(b: Basket, total: number) {
  return { ...b, total };
}

export function plazaApp(d: AppDeps) {
  const app = new Hono();
  const sessions = new Map<string, Session>();

  function session(c: Context, create = true): Session | null {
    let sid = getCookie(c, 'plaza_sid');
    let s = sid ? sessions.get(sid) : undefined;
    if (!s && create) {
      sid = randomBytes(24).toString('base64url');
      s = { baskets: new Set(), pending: new Map(), at: Date.now() };
      sessions.set(sid, s);
      setCookie(c, 'plaza_sid', sid, { httpOnly: true, sameSite: 'Lax', path: '/', secure: !!d.secureCookies, maxAge: 60 * 60 * 24 * 7 });
    }
    if (s) s.at = Date.now();
    return s ?? null;
  }

  async function owned(c: Context): Promise<Basket> {
    const id = c.req.param('id')!;
    const b = await d.shop.load(id);
    const s = session(c, false);
    const token = c.req.header('x-plaza-token') ?? c.req.query('t');
    const ok = s?.baskets.has(id) || (token && same(token, b.token)) || (b.customer?.sub && s?.customer?.sub === b.customer.sub);
    if (!ok) throw new ShopError('not_found', 'basket not found', 404);
    session(c)!.baskets.add(id);
    return b;
  }

  const send = async (c: Context, b: Basket) => c.json(view(await d.shop.present(b), d.shop.total(b)));

  app.onError((e, c) => {
    if (e instanceof ShopError) return c.json({ error: e.code, message: errorText(requestLang(c.req.header('x-plaza-lang')), e.message, e.text) }, e.status as 400);
    if (e instanceof BadPayload) return c.json({ error: 'bad_payload', message: e.message }, 400);
    // The operator said no (a pass already started, a seat gone): a refusal for the customer, not a broken partner.
    if (e instanceof OsdmError && [400, 409, 422].includes(e.status)) return c.json({ error: 'refused', message: problemText(e) }, 409);
    console.error(e);
    return c.json({ error: 'partner', message: problemText(e) }, 502);
  });

  app.get('/api/health', (c) => c.json({ ok: true, service: 'plaza-api' }));
  if (d.space) app.route('/', d.space.app);
  if (d.pocket) {
    // Pocket's sign-in: its own SwissPass client, back to its own address. The session is this host's.
    // Without a client of its own (plain dev), Pocket signs in through the shop's and shares its session.
    const own = !!d.pocketSignIn;
    const sp = d.pocketSignIn ?? d.swisspass;
    const pocketWeb = d.pocketWebUrl ?? d.webUrl;
    const pocketMe = (c: Context) => {
      const s = session(c, false);
      return s?.pocketCustomer ?? (own ? undefined : s?.customer);
    };
    const back = (returnTo: string) => (returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
    app.get('/api/pocket/auth/login', async (c) => {
      if (!own) return c.redirect(`/api/auth/login?${new URLSearchParams({ returnTo: back(c.req.query('returnTo') ?? '/'), lang: lang(c.req.query('lang')) })}`);
      const s = session(c)!;
      const { url, pending } = await sp.start(back(c.req.query('returnTo') ?? '/'), undefined, lang(c.req.query('lang')));
      s.pending.set(pending.state, pending);
      return c.redirect(url);
    });
    app.get('/api/pocket/auth/callback', async (c) => {
      const s = session(c, false);
      const pending = s?.pending.get(c.req.query('state') ?? '');
      if (!s || !pending) return c.redirect(`${pocketWeb}/?signin=failed`);
      s.pending.delete(pending.state);
      const code = c.req.query('code');
      if (code) s.pocketCustomer = await sp.finish(code, pending);
      return c.redirect(`${pocketWeb}${pending.returnTo}`);
    });
    app.post('/api/pocket/auth/logout', async (c) => {
      const s = session(c, false);
      if (s) delete s.pocketCustomer;
      if (s && !own) delete s.customer;
      return c.json({ logoutUrl: await sp.logoutUrl(pocketWeb).catch(() => null) });
    });
    app.get('/api/pocket/session', (c) => {
      const cu = pocketMe(c);
      return c.json({ customer: cu?.sub ? { firstName: cu.firstName, lastName: cu.lastName } : null });
    });
    // Pocket's routes take Pocket's sign-in; the shop's "+ From Pocket" (on the shop's host) the shop's.
    app.route('/api/pocket', pocketRoutes(d.pocket, pocketMe, d.pocketKey, (c) => session(c, false)?.customer ?? pocketMe(c)));
  }
  app.get('/api/config', (c) => c.json({ demo: true, publicDemo: !!d.publicDemo, partners: d.partners, plazaEvents: '/api/demo/events' }));

  // --- Sign-in (SwissPass OIDC) ---
  app.get('/api/me', (c) => c.json({ customer: session(c, false)?.customer ?? null }));
  /** The signed-in customer's orders (account page). */
  app.get('/api/me/orders', async (c) => {
    const cu = session(c, false)?.customer;
    if (!cu) return c.json({ orders: [] });
    const orders = await d.shop.ordersOf(cu);
    return c.json({
      orders: orders.map((b) => ({
        id: b.id, orderNo: b.orderNo, status: customerStatus(b), total: d.shop.total(b), paid: b.payment?.amount.amount ?? 0, refunded: b.payment?.refunded ?? 0,
        travellers: b.travellers.length, departure: b.segments[0]?.departure, from: b.segments[0]?.from.name, to: b.segments.at(-1)?.to.name,
        segments: b.segments.map((s) => s.kind),
      })),
    });
  });
  /** The signed-in customer's valid passes, to show when booking a ride. */
  app.get('/api/me/passes', async (c) => {
    const cu = session(c, false)?.customer;
    return c.json({ passes: cu ? await d.shop.passesOf(cu) : [] });
  });
  /** People the signed-in customer booked for before (partner, children). */
  app.get('/api/companions', async (c) => {
    const cu = session(c, false)?.customer;
    return c.json({ companions: cu ? await d.shop.companions(cu) : [] });
  });
  app.get('/api/auth/login', async (c) => {
    const s = session(c)!;
    const returnTo = c.req.query('returnTo') ?? '/';
    const basket = c.req.query('basket');
    const safe = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';
    const { url, pending } = await d.swisspass.start(safe, basket && s.baskets.has(basket) ? basket : undefined, lang(c.req.query('lang')));
    s.pending.set(pending.state, pending);
    return c.redirect(url);
  });
  app.get('/api/auth/callback', async (c) => {
    const s = session(c, false);
    const state = c.req.query('state') ?? '';
    const pending = s?.pending.get(state);
    if (!s || !pending) return c.redirect(`${d.webUrl}/?signin=failed`);
    s.pending.delete(state);
    const code = c.req.query('code');
    if (!code) return c.redirect(`${d.webUrl}${pending.returnTo}`);
    const customer = await d.swisspass.finish(code, pending);
    s.customer = customer;
    if (pending.basketId) await d.shop.signedIn(pending.basketId, customer);
    return c.redirect(`${d.webUrl}${pending.returnTo}`);
  });
  app.post('/api/auth/logout', async (c) => {
    const s = session(c, false);
    if (s) delete s.customer;
    const url = await d.swisspass.logoutUrl(d.webUrl).catch(() => null);
    return c.json({ logoutUrl: url });
  });

  // --- Catalogue ---
  app.get('/api/catalogue', async (c) => {
    let gatewayZones: string[] = [];
    try {
      gatewayZones = (await d.ondemand.zones()).map((z) => z.id);
    } catch {
      /* gateway down: show the zones, booking is refused later */
    }
    return c.json({
      zones: ZONES.map((z) => ({ ...z, live: z.gatewayZone ? gatewayZones.includes(z.gatewayZone) : false })),
      places: PLACES,
      defaults: { from: DEFAULT_FROM, to: DEFAULT_TO },
      fareZones: FARE_ZONES,
      summerSeason: SUMMER_SEASON,
      passes: PASSES,
      sbbProducts: SBB_PRODUCTS,
      cards: DISCOUNT_CARDS,
      fare: RIDE_FARE,
    });
  });

  /** Catalogue: buy a pass (a basket of its own; the holder is filled in on the basket page). */
  app.post('/api/baskets/passes', async (c) => {
    const q = await c.req.json<{ product?: string; validFrom?: string; date?: string; zones?: unknown; lang?: string }>();
    const s = session(c)!;
    const product = PASSES.find((p) => p.product === q.product)?.product;
    if (!product) throw new ShopError('pass', 'pick a pass');
    if (q.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new ShopError('date', 'pick the first day of the pass');
    // The fare zones of a weekly or monthly pass (none: the operator's default zone).
    if (q.zones !== undefined && (!Array.isArray(q.zones) || q.zones.length > FARE_ZONES.length || q.zones.some((z) => !FARE_ZONES.some((f) => f.id === z)))) throw new ShopError('zones', 'pick the zones of the pass');
    // The zones between those picked are added (a pass is one stretch of road); none picked = the default zone.
    const byZone = PASSES.find((p) => p.product === product)?.furtherZone !== undefined;
    const zones = byZone ? (Array.isArray(q.zones) && q.zones.length ? connectZones(q.zones as string[], FARE_ZONES) : [...DEFAULT_PASS_ZONES]) : undefined;
    const b = await d.shop.buyPass({ product, ...(q.date ? { validFrom: fromZurich(q.date, '00:00') } : {}), ...(zones ? { zones } : {}), lang: lang(q.lang), ...(s.customer ? { customer: s.customer } : {}) });
    s.baskets.add(b.id);
    return send(c, b);
  });

  /** Catalogue: an SBB product for the party (Day Pass, Saver Day Pass, Swiss Travel Pass); travellers on the basket page. */
  app.post('/api/baskets/products', async (c) => {
    const q = await c.req.json<{ product?: string; date?: string; travelClass?: number; lang?: string }>();
    const s = session(c)!;
    const product = SBB_PRODUCTS.find((p) => p.product === q.product)?.product;
    if (!product) throw new ShopError('product', 'pick a product');
    if (!q.date || !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new ShopError('date', 'pick the first day');
    const b = await d.shop.buyProduct({ product, validFrom: fromZurich(q.date, '00:00'), travelClass: q.travelClass === 1 ? 1 : 2, lang: lang(q.lang), ...(s.customer ? { customer: s.customer } : {}) });
    s.baskets.add(b.id);
    return send(c, b);
  });

  app.post('/api/rides/search', async (c) => {
    const q = await c.req.json<{ from: string; to: string; date: string; time: string; seats?: number; basketId?: string; fromPlace?: unknown; toPlace?: unknown }>();
    // "picked": a place picked on the map in Paths, with the name Paths gave it.
    const from = q.from === 'picked' ? pickedPlace(q.fromPlace) : PLACES.find((p) => p.id === q.from);
    const to = q.to === 'picked' ? pickedPlace(q.toPlace) : PLACES.find((p) => p.id === q.to);
    if (!from || !to) throw new ShopError('place', 'pick a place from the list');
    if (q.from === q.to) throw new ShopError('place', 'from and to are the same');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date) || !/^\d{2}:\d{2}$/.test(q.time)) throw new ShopError('time', 'pick a date and a time');
    const at = fromZurich(q.date, q.time);
    const options = await d.shop.rides(q.basketId, from, to, at, Math.max(1, Math.min(8, q.seats ?? 1)));
    return c.json({ at, options });
  });

  // --- Baskets ---
  app.post('/api/baskets/from-paths', async (c) => {
    const q = await c.req.json<{ payload: string; lang?: string }>();
    const s = session(c)!;
    const b = await d.shop.fromPaths(q.payload, lang(q.lang), s.customer);
    s.baskets.add(b.id);
    return send(c, b);
  });
  app.post('/api/baskets/rides', async (c) => {
    const q = await c.req.json<{ basketId?: string; option: RideOption; seats?: number; extras?: string[]; zone?: string; lang?: string }>();
    const s = session(c)!;
    if (q.basketId && !s.baskets.has(q.basketId)) throw new ShopError('not_found', 'basket not found', 404);
    // The option comes back from the browser: its place names are kept short and plain, as in rides/search.
    const plain = (p: Place | undefined) => (p && typeof p.name === 'string' ? { ...p, name: cleanName(p.name) } : p);
    const option = q.option ? { ...q.option, from: plain(q.option.from)!, to: plain(q.option.to)! } : q.option;
    const b = await d.shop.addRide({ ...(q.basketId ? { basketId: q.basketId } : {}), option, seats: Math.max(1, Math.min(8, q.seats ?? 1)), ...(q.extras ? { extras: q.extras } : {}), zone: q.zone ?? 'odv_31', lang: lang(q.lang), ...(s.customer ? { customer: s.customer } : {}) });
    s.baskets.add(b.id);
    return send(c, b);
  });
  app.get('/api/baskets/:id', async (c) => send(c, await owned(c)));
  app.get('/api/baskets/:id/events', async (c) => {
    const b = await owned(c);
    await d.bus.flush();
    return c.json({ events: (await d.shop.events(b.id)).map(consoleEvent) });
  });
  app.delete('/api/baskets/:id/segments/:seg', async (c) => send(c, await d.shop.removeSegment((await owned(c)).id, c.req.param('seg'))));
  app.get('/api/baskets/:id/segments/:seg/rides', async (c) => {
    const b = await owned(c);
    const s = b.segments.find((x) => x.id === c.req.param('seg') && x.kind === 'ondemand');
    if (!s) throw new ShopError('not_found', 'no such ride', 404);
    const at = s.requested ?? s.departure;
    const options = await d.shop.rides(b.id, s.from, s.to, at, b.travellers.length ? b.travellers : s.seats ?? 1);
    const win = (o: RideOption) => (s.toTransit ? toTransitWindow(o.window, o.departure) : s.plannedWindowMin ? plannedWindow(o.window, o.departure, s.plannedWindowMin) : o.window);
    // Before a train: a later pick-up that misses it is shown, as not possible.
    return c.json({ at, options: options.map((o) => ({ ...o, window: win(o), fits: o.fits && catchesTransit(s, o) })) });
  });
  app.post('/api/baskets/:id/segments/:seg/ride', async (c) => {
    const b = await owned(c);
    const q = await c.req.json<{ option: RideOption }>();
    return send(c, await d.shop.changeRide(b.id, c.req.param('seg'), q.option));
  });
  app.put('/api/baskets/:id/travellers', async (c) => {
    const b = await owned(c);
    const q = await c.req.json<{ travellers: Traveller[]; contact?: { firstName?: string; lastName?: string; email?: string; phone?: string } }>();
    const k = q.contact;
    const contact = k && k.email !== undefined ? { email: String(k.email), ...(k.firstName ? { firstName: String(k.firstName) } : {}), ...(k.lastName ? { lastName: String(k.lastName) } : {}), ...(k.phone ? { phone: String(k.phone) } : {}) } : undefined;
    return send(c, await d.shop.setTravellers(b.id, q.travellers ?? [], contact));
  });
  app.post('/api/baskets/:id/hold', async (c) => send(c, await d.shop.hold((await owned(c)).id)));
  app.post('/api/baskets/:id/extend', async (c) => send(c, await d.shop.extendHold((await owned(c)).id)));
  app.post('/api/baskets/:id/checkout', async (c) => {
    const b = await owned(c);
    const q = await c.req.json<{ email: string; phone?: string; accept: boolean }>();
    return send(c, await d.shop.checkout(b.id, { email: String(q.email ?? '').trim(), ...(q.phone ? { phone: String(q.phone) } : {}), accept: !!q.accept, ...(c.req.header('x-plaza-lang') ? { lang: requestLang(c.req.header('x-plaza-lang')) } : {}) }));
  });
  app.post('/api/baskets/:id/return', async (c) => {
    const b = await owned(c);
    const q = await c.req.json<{ sessionId: string }>();
    return send(c, await d.shop.returned(b.id, q.sessionId));
  });
  app.post('/api/baskets/:id/cancel', async (c) => send(c, await d.shop.cancel((await owned(c)).id)));
  app.post('/api/baskets/:id/segments/:seg/refund-offer', async (c) => send(c, await d.shop.refundOffer((await owned(c)).id, c.req.param('seg'))));
  app.post('/api/baskets/:id/segments/:seg/refund', async (c) => send(c, await d.shop.acceptRefund((await owned(c)).id, c.req.param('seg'))));
  // One traveller of the order is not travelling: a refund offer for their tickets, then the refund.
  app.post('/api/baskets/:id/travellers/:tid/refund-offer', async (c) => send(c, await d.shop.travellerRefundOffer((await owned(c)).id, c.req.param('tid'))));
  app.post('/api/baskets/:id/travellers/:tid/refund', async (c) => send(c, await d.shop.acceptTravellerRefund((await owned(c)).id, c.req.param('tid'))));
  app.delete('/api/baskets/:id/refund-offer', async (c) => send(c, await d.shop.dropTravellerRefund((await owned(c)).id)));
  app.post('/api/baskets/:id/ride-status', async (c) => send(c, await d.shop.refreshRide((await owned(c)).id)));
  app.get('/api/baskets/:id/segments/:seg/tickets/:n/ticket.pdf', async (c) => {
    const b = await owned(c);
    const seg = c.req.param('seg');
    const n = Number(c.req.param('n'));
    const pdf = await d.shop.ticketPdf(b, seg, n);
    if (!pdf) throw new ShopError('not_found', 'no PDF for this ticket', 404);
    return c.body(new Uint8Array(pdf), 200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="plaza-${b.orderNo ?? b.id}-${seg}-${n + 1}.pdf"`, 'cache-control': 'private, max-age=600' });
  });

  // --- Webhooks ---
  app.post('/api/webhooks/stripe', async (c) => {
    const raw = await c.req.text();
    let ev;
    try {
      ev = d.stripe.event(raw, c.req.header('stripe-signature') ?? '');
    } catch {
      return c.json({ error: 'signature' }, 400);
    }
    await d.shop.stripeEvent(ev as never);
    return c.json({ received: true });
  });
  app.post('/api/webhooks/osdm', async (c) => {
    const ev = await c.req.json<{ eventType: string; bookingId: string; fulfillmentIds?: string[] }>();
    if (!ev?.eventType || !ev.bookingId) return c.json({ error: 'event' }, 400);
    await d.shop.osdmEvent(ev, d.findBasket);
    return c.body(null, 204);
  });

  // --- A traveller's own ticket, by the link the purchaser passed on (the provider's Perron keeps it) ---
  app.get('/api/tickets/:link', async (c) => {
    const link = c.req.param('link');
    if (!/^(sbb|mybuxi)\.[A-Za-z0-9_-]{16,64}$/.test(link)) throw new ShopError('not_found', 'no such ticket', 404);
    const r = await d.shop.ticketByLink(link);
    if (!r) throw new ShopError('not_found', 'no such ticket', 404);
    // The traveller's view: no accounts, no purchaser, no document address. A cancelled or refunded ticket
    // shows its status, not its barcode.
    const { purchaser: _p, documentUrl: _d, ...v } = r.value;
    const { account: _a, ...passenger } = v.passenger;
    const shown = { ...v, passenger };
    return c.json({ ticket: v.status === 'active' ? shown : { ...shown, barcode: undefined, controlNumber: undefined }, rev: r.rev, ...(r.linkUntil ? { linkUntil: r.linkUntil } : {}) });
  });

  // --- Back office (Plaza Admin's API, with the token it holds): pay back a ticket the operator cancelled ---
  app.post('/api/backoffice/baskets/:id/tickets/:fid/settle', async (c) => {
    if (!d.adminToken || !same(c.req.header('x-backoffice-token') ?? '', d.adminToken)) return c.json({ error: 'forbidden', message: 'back office only' }, 403);
    const body = (await c.req.json().catch(() => ({}))) as { staff?: string };
    const b = await d.shop.settleOperatorCancel(c.req.param('id'), c.req.param('fid'), String(body.staff ?? 'support').slice(0, 120));
    return c.json({ ok: true, orderNo: b.orderNo, refunded: b.payment?.refunded ?? 0 });
  });

  // --- Demo ---
  app.get('/api/demo/events', (c) => {
    const basket = c.req.query('basket');
    // Public demo: every basket's stream would show other visitors' basket ids (the only key to them).
    if (d.publicDemo && !basket && !(d.adminToken && same(c.req.header('x-demo-admin') ?? '', d.adminToken))) {
      return c.json({ error: 'forbidden', message: 'Name a basket.' }, 403);
    }
    return streamSSE(c, async (stream) => {
      const queue: string[] = [];
      let wake: (() => void) | null = null;
      const off = d.bus.on((e) => {
        if (basket && e.basketId !== basket) return;
        if (e.direction !== 'internal' && e.source !== 'mail') return; // the mocks show their side of each call
        queue.push(JSON.stringify(consoleEvent(e)));
        wake?.();
      });
      stream.onAbort(() => {
        off();
        wake?.();
      });
      if (basket) {
        await d.bus.flush();
        for (const e of await d.shop.events(basket)) if (e.direction === 'internal') await stream.writeSSE({ data: JSON.stringify(consoleEvent(e)), id: e.id });
      }
      while (!stream.aborted) {
        if (!queue.length) await Promise.race([new Promise<void>((r) => (wake = r)), stream.sleep(15000)]);
        wake = null;
        if (!queue.length) {
          await stream.writeSSE({ event: 'ping', data: '' });
          continue;
        }
        while (queue.length) await stream.writeSSE({ data: queue.shift()! });
      }
      off();
    });
  });
  app.post('/api/demo/reset', async (c) => {
    // Public demo: a visitor's Reset puts back the fault switches of their own baskets and starts them afresh;
    // wiping everything (Plaza's data, the mocks, Mailpit) needs X-Demo-Admin.
    const admin = !!d.adminToken && same(c.req.header('x-demo-admin') ?? '', d.adminToken);
    if (d.publicDemo && !admin) {
      const s = session(c, false);
      const baskets = [...(s?.baskets ?? [])];
      let partners = 'not configured';
      if (d.resetBasket) {
        try {
          for (const id of baskets) await d.resetBasket(id);
          partners = 'reset';
        } catch (e) {
          partners = `failed: ${problemText(e)}`;
        }
      }
      s?.baskets.clear();
      return c.json({ ok: true, scope: 'mine', baskets: baskets.length, partners });
    }
    await d.bus.flush();
    await d.resetStore();
    sessions.clear();
    deleteCookie(c, 'plaza_sid', { path: '/' });
    let partners = 'not configured';
    if (d.resetPartners) {
      try {
        await d.resetPartners();
        partners = 'reset';
      } catch (e) {
        partners = `failed: ${problemText(e)}`;
      }
    }
    let people = 'not configured';
    if (d.seedDemo) {
      try {
        await d.seedDemo();
        people = 'seeded';
      } catch (e) {
        people = `failed: ${problemText(e)}`;
      }
    }
    return c.json({ ok: true, scope: 'all', partners, people });
  });

  return app;
}

const cleanName = (n: string) => n.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);

/** A place picked on the map in Paths: a name and a position in Switzerland, nothing else. */
export function pickedPlace(x: unknown): Place | undefined {
  const p = x as { name?: unknown; coord?: unknown } | null;
  if (!p || typeof p.name !== 'string' || !Array.isArray(p.coord) || p.coord.length !== 2) return undefined;
  const [lon, lat] = p.coord as unknown[];
  const name = cleanName(p.name);
  if (!name || typeof lon !== 'number' || typeof lat !== 'number' || !(lon > 5.9 && lon < 10.5 && lat > 45.8 && lat < 47.9)) return undefined;
  return { name, coord: [lon, lat] };
}
