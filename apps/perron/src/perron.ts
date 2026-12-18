/**
 * A Perron: a light gateway in front of one provider's own ticketing system (here the SBB SMAPI and the
 * mybuxi OSDM mocks). Marketplaces (Plaza) talk OSDM to the Perron exactly as to the provider: every call is
 * passed on unchanged. On the way the Perron keeps one record per traveller's ticket in the shared schema
 * (@pareto/schemas Ticket, the provider's own barcode and status), follows the provider's changes
 * (OSDM webhooks: an operator cancels one rider) and tells the marketplaces. Tickets stay the provider's:
 * the Perron copies them as they are and the provider checks them as today.
 *
 * Its own interface, beside the OSDM one (under /x-perron, a marketplace key in X-Perron-Key):
 *   GET  /x-perron/tickets?booking=&purchaser=&passenger=&since=   records, newest revision first
 *   GET  /x-perron/tickets/:fulfillmentId[?fresh=1]                one record (fresh: read the provider again)
 *   GET  /x-perron/links/:token                                    a traveller's ticket by its link (no key)
 *   /x-perron/spaces/:account/{readers,tickets,passes,alerts}      a traveller's own space, for wallets (key of the wallet)
 *   POST /x-perron/webhooks/osdm                                   the provider's OSDM webhooks
 *   POST /x-perron/reset                                           demo: forget everything (X-Demo-Admin)
 *   GET  /portal                                                   the provider's portal (mybuxi): vans, runs, search, cancellations
 * Records live in memory, like the mocks behind it: a reset of the demo clears both.
 */
import { createOsdmClient, OsdmError, priceValue, type smapi } from '@pareto/osdm';
import type { BookingEvent } from '@pareto/osdm/webhook';
import { NSID, rappen, type Alert, type CancelReason, type Leg, type Pass, type PassKind, type Person, type StoredRecord, type Ticket, type TicketStatus } from '@pareto/schemas';
import { Hono, type Context } from 'hono';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { bookingPage, portalPage, type BoardVan, type Connection, type OpsRide, type OpsRun, type OpsVan, type PortalRider, type PortalTicket } from './portal.js';

export interface Marketplace {
  name: string;
  /** Sent by the marketplace in X-Perron-Key to read records. */
  key: string;
  /** Where the provider's events are passed on (the marketplace's OSDM webhook). */
  webhookUrl?: string;
}

export interface Wallet {
  name: string;
  /** Sent by the wallet in X-Perron-Key. */
  key: string;
  /** Where the Perron says that a space changed (the wallet then reads it again). */
  webhookUrl?: string;
  /**
   * A wallet the provider trusts to vouch for its own users (the demo's Pocket, signed in with SwissPass):
   * it connects a space without a further check. Any other wallet shows a ticket link of the space.
   */
  trusted?: boolean;
}

export interface PerronConfig {
  id: 'sbb' | 'mybuxi';
  name: string;
  /** Company code (RICS 1185, mybuxi 9039). */
  code: string;
  /** The provider's OSDM API. */
  upstream: string;
  /** The Perron's own client at the provider (it reads tickets again after a change). */
  tokenUrl: string;
  client: { id: string; secret: string };
  /** Where the Perron is reached (record addresses). */
  publicUrl: string;
  marketplaces: Marketplace[];
  /** Wallets (Pocket) that read a traveller's own space once they are connected to it. */
  wallets?: Wallet[];
  /** The provider's portal (mybuxi has one; SBB's Perron is headless). */
  portal?: boolean;
  /** Bearer the provider sends with its webhooks, if any. */
  webhookToken?: string;
  /** Public demo (DEMO_PUBLIC=1): kept for the deploy's settings; the portal shows every booking either way (Cyprien 18.12). */
  demoPublic?: boolean;
  adminToken?: string;
  /** How long a traveller's link works after the ticket's last day (default 48 h). */
  linkHours?: number;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

interface BookingInfo {
  id: string;
  code?: string;
  basketId?: string;
  purchaser?: Person;
  /** By the provider's passenger id (pax_1). */
  passengers: Map<string, Person>;
  /** Price per provider passenger id, in Rappen. */
  prices: Map<string, number>;
  legs: Leg[];
  validFrom?: string;
  validUntil?: string;
  kind?: Ticket['kind'];
  /** SwissPass card number per provider passenger id (x-swisspass from the marketplace): for the portal's search only, not in the records. */
  swisspass?: Map<string, string>;
  /** The marketplace that booked it (its calls carry the basket), for the portal's connected spaces. */
  soldBy?: string;
  /** When each marketplace last read this booking's records. */
  readBy?: Map<string, string>;
  /** The provider's events about this booking, as passed on to the marketplaces (newest last, the last 20). */
  events?: { type: string; at: string }[];
}

interface Space {
  /** Wallet names. */
  readers: Set<string>;
  /** Passes linked by number, as the provider says now. */
  passes: Map<string, StoredRecord<Pass>>;
  /** Passes the traveller removed from their wallet: a pass bought through a marketplace is not linked again. */
  removed: Set<string>;
  /** Who the wallet said the account is (to check a pass's holder). */
  holder: { firstName?: string; lastName?: string; birthDate?: string };
  /** Notifications for this traveller (shared alert schema), newest last; the last ALERTS_KEPT. */
  alerts: StoredRecord<Alert>[];
  /** Per wallet: how it connected, when, and when it last read the tickets (for the portal). */
  seen?: Map<string, { via: string; at: string; read?: string }>;
}

const ALERTS_KEPT = 100;
/** Ride steps a traveller hears of (picked up and dropped off they see for themselves). */
const RIDE_ALERTS = new Set(['WINDOW_NARROWED', 'TIME_CONFIRMED', 'VEHICLE_ON_ITS_WAY']);

interface Kept {
  record: StoredRecord<Ticket>;
  basketId?: string;
  link: string;
  linkUntil?: number;
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const STATUS: Record<string, TicketStatus> = { FULFILLED: 'active', CONFIRMED: 'active', CHECKEDIN: 'used', REFUNDED: 'refunded', CANCELLED: 'cancelled', EXCHANGED: 'cancelled', EXPIRED: 'used' };
const REASONS: CancelReason[] = ['passenger_hotline_cancel', 'service_disruption', 'vehicle_unavailable', 'purchaser_request'];

/** The extension a marketplace adds to purchaser and passenger specifications: the person's traveller account. */
type WithAccount = { 'x-account'?: string };

export function createPerron(cfg: PerronConfig) {
  const f = cfg.fetch ?? fetch;
  const log = cfg.log ?? (() => undefined);
  const provider = { id: cfg.id, name: cfg.name, code: cfg.code };
  const osdm = createOsdmClient({ base: cfg.upstream, tokenUrl: cfg.tokenUrl, clientId: cfg.client.id, clientSecret: cfg.client.secret, requestor: `perron-${cfg.id}`, fetch: f });

  let rev = 0;
  let bookings = new Map<string, BookingInfo>();
  let tickets = new Map<string, Kept>();
  let links = new Map<string, string>();
  /** A space per traveller account: the wallets that read it, and the passes linked to it (by number). */
  let spaces = new Map<string, Space>();
  function reset() {
    rev = 0;
    bookings = new Map();
    tickets = new Map();
    links = new Map();
    spaces = new Map();
    rideSaid.clear();
  }
  const spaceOf = (account: string) => {
    let sp = spaces.get(account);
    if (!sp) spaces.set(account, (sp = { readers: new Set(), passes: new Map(), removed: new Set(), holder: {}, alerts: [] }));
    return sp;
  };

  /** Tell the wallets reading these accounts' spaces that something changed (once per turn). */
  let pending = new Map<string, Set<string>>();
  let flushing = false;
  function touched(accounts: (string | undefined)[], what: string) {
    for (const a of accounts) {
      if (!a) continue;
      for (const w of spaces.get(a)?.readers ?? []) {
        if (!pending.has(w)) pending.set(w, new Set());
        pending.get(w)!.add(a);
      }
    }
    if (flushing || !pending.size) return;
    flushing = true;
    queueMicrotask(() => {
      const batch = pending;
      pending = new Map();
      flushing = false;
      for (const [name, accounts] of batch) {
        const w = (cfg.wallets ?? []).find((x) => x.name === name);
        if (!w?.webhookUrl) continue;
        const body = JSON.stringify({ perron: cfg.id, accounts: [...accounts], rev, what });
        void f(w.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-perron': cfg.id, 'x-perron-key': w.key }, body, signal: AbortSignal.timeout(10_000) }).catch(() => log(`${cfg.id}: ${w.name} not told of a change`));
      }
    });
  }

  const name = (p?: { firstName?: string | null; lastName?: string | null } | null) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '');

  /**
   * A notification in a traveller's space (the provider's own news: a ticket, a cancellation, the ride, a pass).
   * Kept here, where the space is hosted; the wallets connected to it hear that it changed and read it.
   */
  let alertSeq = 0;
  function alert(account: string | undefined, a: Omit<Alert, '$type' | 'publisher' | 'createdAt'>) {
    if (!account) return;
    const sp = spaceOf(account);
    rev += 1;
    const rkey = `${Date.now().toString(36)}${(alertSeq++ % 1296).toString(36).padStart(2, '0')}`;
    sp.alerts.push({ uri: `${cfg.publicUrl}/x-perron/spaces/${encodeURIComponent(account)}/alerts/${rkey}`, rev, value: { $type: NSID.alert, ...a, publisher: provider, createdAt: new Date().toISOString() } });
    if (sp.alerts.length > ALERTS_KEPT) sp.alerts.splice(0, sp.alerts.length - ALERTS_KEPT);
    touched([account], 'alert');
  }
  /** The person an alert is about, for someone else's space (no account). */
  const about = (p: Person) => ({ ...(p.firstName ? { firstName: p.firstName } : {}), ...(p.lastName ? { lastName: p.lastName } : {}) });
  /** A ticket's news: the traveller always hears; the purchaser (another account) hears of a cancellation. */
  function ticketAlerts(v: Ticket, before: TicketStatus | undefined, why: string) {
    const subject = { ticket: v.fulfillmentId, booking: v.bookingId };
    const base = { summary: v.summary, ...(v.legs?.[0]?.departure ? { departure: v.legs[0].departure } : v.validFrom ? { departure: v.validFrom } : {}), subject };
    const traveller = v.passenger.account;
    const buyer = v.purchaser?.account && v.purchaser.account !== traveller ? v.purchaser.account : undefined;
    // A pass sold as a ticket: the traveller hears of the pass (number in the subject), not of a ticket.
    const pass = v.kind === 'pass' && v.controlNumber ? { ...base, summary: v.summary.includes(v.controlNumber) ? v.summary : `${v.summary} ${v.controlNumber}`, subject: { ...subject, pass: v.controlNumber } } : null;
    if (!before) {
      // A new ticket as it is issued (not one read again after a restart of the Perron).
      if (why === 'issued' && v.status === 'active') {
        const by = v.purchaser && buyer ? { by: about(v.purchaser) } : {};
        if (pass) alert(traveller, { kind: 'pass_issued', ...pass, ...by, text: buyer ? `${name(v.purchaser) || 'Someone'} bought you a pass` : `Your ${cfg.name} pass` });
        else alert(traveller, { kind: 'ticket_issued', ...base, ...by, ...(buyer ? { text: `${name(v.purchaser) || 'Someone'} bought you a ticket` } : {}) });
      }
      return;
    }
    if (before === v.status) return;
    if (v.status === 'cancelled' && pass) {
      const a = { kind: 'pass_revoked', ...pass, reason: 'cancelled_by_issuer', text: `${cfg.name} withdrew the pass` };
      alert(traveller, a);
      alert(buyer, { ...a, person: about(v.passenger) });
    } else if (v.status === 'cancelled') {
      const a = { kind: 'ticket_cancelled', ...base, ...(v.cancelReason ? { reason: v.cancelReason } : {}), text: `${cfg.name} cancelled the ticket` };
      alert(traveller, a);
      alert(buyer, { ...a, person: about(v.passenger) });
    } else if (v.status === 'refunded' && buyer) {
      alert(traveller, { kind: 'ticket_refunded', ...base, reason: 'purchaser_request', ...(v.purchaser ? { by: about(v.purchaser) } : {}), text: `${name(v.purchaser) || 'The purchaser'} gave the ticket back` });
    }
  }

  /** What a booking tells: the people (with the accounts the marketplace named), prices per passenger, the trip. */
  function learnBooking(b: smapi.Booking, basketId?: string, req?: smapi.BookingRequest): BookingInfo {
    const known = bookings.get(b.id);
    const info: BookingInfo = known ?? { id: b.id, passengers: new Map(), prices: new Map(), legs: [] };
    if (b.bookingCode) info.code = b.bookingCode;
    if (basketId) {
      info.basketId = basketId;
      info.soldBy ??= cfg.marketplaces[0]?.name;
    }
    const specs = new Map((req?.passengerSpecifications ?? []).map((p) => [p.externalRef, p]));
    for (const p of b.passengers ?? []) {
      const spec = p.externalRef ? specs.get(p.externalRef) : undefined;
      const before = info.passengers.get(p.id);
      const account = (spec as WithAccount | undefined)?.['x-account'] ?? before?.account;
      const sp = (spec as { 'x-swisspass'?: string } | undefined)?.['x-swisspass'];
      if (sp) (info.swisspass ??= new Map()).set(p.id, String(sp).slice(0, 24));
      info.passengers.set(p.id, {
        ...(p.externalRef ? { ref: p.externalRef } : {}),
        ...(account ? { account } : {}),
        ...(p.detail?.firstName ? { firstName: p.detail.firstName } : {}),
        ...(p.detail?.lastName ? { lastName: p.detail.lastName } : {}),
        ...(p.dateOfBirth ? { birthDate: p.dateOfBirth.slice(0, 10) } : {}),
      });
    }
    const pur = req?.purchaser ?? b.purchaser;
    if (pur) {
      const account = (pur as WithAccount)['x-account'] ?? info.purchaser?.account;
      info.purchaser = { ...(pur.externalRef ? { ref: pur.externalRef } : {}), ...(account ? { account } : {}), ...(pur.detail?.firstName ? { firstName: pur.detail.firstName } : {}), ...(pur.detail?.lastName ? { lastName: pur.detail.lastName } : {}) };
    }
    // Prices from this read of the booking alone: a booking read again must not add its admissions twice.
    const prices = new Map<string, number>();
    for (const bo of b.bookedOffers ?? []) {
      for (const a of bo.admissions ?? []) {
        const each = Math.round(rappen(priceValue(a.price)) / Math.max(1, a.passengerIds.length));
        for (const pid of a.passengerIds) prices.set(pid, (prices.get(pid) ?? 0) + each);
        const v = a as { validFrom?: string; validUntil?: string };
        if (v.validFrom) info.validFrom = v.validFrom;
        if (v.validUntil) info.validUntil = v.validUntil;
      }
    }
    if (prices.size) info.prices = prices;
    const legs = legsOf(b);
    if (legs.length) info.legs = legs;
    info.kind = info.legs.some((l) => l.mode === 'ondemand') ? 'ride' : info.legs.length ? 'train' : cfg.id === 'mybuxi' ? 'pass' : 'product';
    bookings.set(b.id, info);
    return info;
  }

  /** One record per fulfillment: the provider's barcode, documents and status as they are. */
  function upsert(info: BookingInfo, fl: smapi.Fulfillment, why: string): Kept {
    const pax = fl.fulfillmentParts?.find((p) => p.passengerRef)?.passengerRef;
    const status = STATUS[fl.status] ?? 'active';
    const cancel = (fl as { 'x-cancellation'?: { by: 'operator'; reason: string; at: string } })['x-cancellation'];
    const feature = (fl.fulfillmentParts ?? []).flatMap((p) => (p as { securityFeatures?: { type?: string; data?: string }[] }).securityFeatures ?? []).find((x) => x.data);
    const pdf = (fl.fulfillmentDocuments ?? []).find((d) => /pdf/i.test(d.format) && d.downloadLink)?.downloadLink;
    const old = tickets.get(fl.id);
    const now = new Date().toISOString();
    const value: Ticket = {
      $type: NSID.ticket,
      fulfillmentId: fl.id,
      provider,
      bookingId: info.id,
      ...(info.code ? { bookingCode: info.code } : {}),
      passenger: (pax && info.passengers.get(pax)) || { ...(pax ? { ref: pax } : {}) },
      ...(info.purchaser ? { purchaser: info.purchaser } : {}),
      ...(info.kind ? { kind: info.kind } : {}),
      summary: fl.summary ?? old?.record.value.summary ?? cfg.name,
      ...(info.legs.length ? { legs: info.legs } : {}),
      ...(info.validFrom ? { validFrom: info.validFrom } : {}),
      ...(info.validUntil ? { validUntil: info.validUntil } : {}),
      ...(pax && info.prices.has(pax) ? { price: { amount: info.prices.get(pax)!, currency: 'CHF' } } : {}),
      ...(feature?.data ? { barcode: { format: /aztec/i.test(feature.type ?? '') ? 'aztec' : 'qr', data: feature.data } } : {}),
      ...(fl.controlNumber ? { controlNumber: fl.controlNumber } : {}),
      ...(pdf ? { documentUrl: pdf } : {}),
      status,
      ...(status === 'cancelled' && cancel ? { cancelledBy: 'operator' as const, ...(REASONS.includes(cancel.reason as CancelReason) ? { cancelReason: cancel.reason as CancelReason } : {}) } : {}),
      ...(status === 'refunded' ? { cancelledBy: 'purchaser' as const, cancelReason: 'purchaser_request' as const } : {}),
      issuedAt: old?.record.value.issuedAt ?? fl.createdOn ?? now,
      statusChangedAt: old && old.record.value.status === status ? old.record.value.statusChangedAt : status === 'cancelled' && cancel?.at ? cancel.at : now,
    };
    const changed = !old || JSON.stringify({ ...old.record.value, statusChangedAt: '' }) !== JSON.stringify({ ...value, statusChangedAt: '' });
    if (!changed) return old!;
    rev += 1;
    const until = value.validUntil ?? value.legs?.at(-1)?.arrival;
    const kept: Kept = {
      record: { uri: `${cfg.publicUrl}/x-perron/tickets/${encodeURIComponent(fl.id)}`, rev, value },
      ...(info.basketId ? { basketId: info.basketId } : {}),
      link: old?.link ?? `${cfg.id}.${randomBytes(18).toString('base64url')}`,
      ...(until ? { linkUntil: Date.parse(until) + (cfg.linkHours ?? 48) * 3600_000 } : {}),
    };
    tickets.set(fl.id, kept);
    links.set(kept.link, fl.id);
    touched([value.passenger.account, value.purchaser?.account], 'ticket');
    ticketAlerts(value, old?.record.value.status, why);
    if (value.kind === 'pass' && value.controlNumber) void passTicket(value, old?.record.value.status);
    log(`${cfg.id}: ticket ${fl.id} of ${name(value.passenger) || value.passenger.ref} ${old ? `now ${status}` : 'kept'} (${why})`);
    return kept;
  }

  const fulfillmentsOf = (b: smapi.Booking) => (b.fulfillments ?? []).filter((x) => x.status !== 'AVAILABLE' && x.status !== 'ON_HOLD');

  /** Reads the provider again with the Perron's own client: the booking, its tickets. */
  async function refresh(bookingId: string, why: string): Promise<Kept[]> {
    const r = await osdm.get<smapi.BookingResponse>(`/bookings/${encodeURIComponent(bookingId)}`);
    if (!r.booking) return [];
    const info = learnBooking(r.booking);
    return fulfillmentsOf(r.booking).map((x) => upsert(info, x, why));
  }

  /** After a call the marketplace made: what it says about bookings and tickets. */
  function observe(method: string, path: string, basketId: string | undefined, reqBody: unknown, res: unknown) {
    const body = res as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return;
    let m: RegExpExecArray | null;
    if (method === 'POST' && path === '/bookings' && (body as smapi.BookingResponse).booking) {
      learnBooking((body as smapi.BookingResponse).booking!, basketId, reqBody as smapi.BookingRequest);
    } else if (method === 'GET' && (m = /^\/bookings\/([^/]+)$/.exec(path)) && (body as smapi.BookingResponse).booking) {
      const b = (body as smapi.BookingResponse).booking!;
      const info = learnBooking(b, basketId);
      for (const x of fulfillmentsOf(b)) upsert(info, x, 'booking read');
    } else if (method === 'POST' && (m = /^\/bookings\/([^/]+)\/fulfillments$/.exec(path))) {
      const info: BookingInfo = bookings.get(decodeURIComponent(m[1]!)) ?? { id: decodeURIComponent(m[1]!), passengers: new Map(), prices: new Map(), legs: [] };
      if (basketId && !info.basketId) {
        info.basketId = basketId;
        info.soldBy ??= cfg.marketplaces[0]?.name;
      }
      for (const x of ((body as smapi.FulfillmentCollectionResponse).fulfillments ?? [])) upsert(info, x, 'issued');
    } else if (method === 'PATCH' && (m = /^\/bookings\/([^/]+)\/refund-offers\/[^/]+$/.exec(path))) {
      const ro = (body as smapi.RefundOfferResponse).refundOffer;
      const info = bookings.get(decodeURIComponent(m[1]!));
      if (ro?.status === 'CONFIRMED' && info) for (const x of ro.fulfillments ?? []) upsert(info, { ...x, status: 'REFUNDED' }, 'refunded by the purchaser');
    }
  }

  function keyOf(c: Context): Marketplace | null {
    const k = c.req.header('x-perron-key') ?? '';
    return cfg.marketplaces.find((x) => k && same(k, x.key)) ?? null;
  }
  const isAdmin = (c: Context) => !!cfg.adminToken && same(c.req.header('x-demo-admin') ?? '', cfg.adminToken);

  /** The provider's event goes on to each marketplace, as it came (a few tries, in the background). */
  function passOn(raw: string) {
    for (const mk of cfg.marketplaces) {
      if (!mk.webhookUrl) continue;
      void (async () => {
        for (let i = 0; i < 3; i++) {
          try {
            const r = await f(mk.webhookUrl!, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': `perron-${cfg.id}` }, body: raw, signal: AbortSignal.timeout(10_000) });
            if (r.ok) return;
          } catch {
            /* try again */
          }
          await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
        }
        log(`${cfg.id}: event not delivered to ${mk.name}`);
      })();
    }
  }

  const app = new Hono();

  app.get('/x-perron/health', (c) => c.json({ ok: true, perron: cfg.id, records: tickets.size, rev }));

  /** A marketplace read these bookings' records (the portal shows when). */
  const readBy = (mk: Marketplace, bookingIds: Iterable<string>) => {
    const at = new Date().toISOString();
    for (const id of new Set(bookingIds)) {
      const info = bookings.get(id);
      if (info) (info.readBy ??= new Map()).set(mk.name, at);
    }
  };
  app.get('/x-perron/tickets', (c) => {
    const mk = keyOf(c);
    if (!mk) return c.json({ error: 'key' }, 401);
    const q = c.req.query();
    const since = Number(q.since ?? 0);
    const out = [...tickets.values()]
      .map((k) => k.record)
      .filter((r) => r.rev > since && (!q.booking || r.value.bookingId === q.booking) && (!q.purchaser || r.value.purchaser?.account === q.purchaser) && (!q.passenger || r.value.passenger.account === q.passenger))
      .sort((a, b) => b.rev - a.rev);
    readBy(mk, out.map((r) => r.value.bookingId));
    return c.json({ rev, records: out.map((r) => ({ ...r, link: tickets.get(r.value.fulfillmentId)!.link })) });
  });

  app.get('/x-perron/tickets/:fid', async (c) => {
    const mk = keyOf(c);
    if (!mk) return c.json({ error: 'key' }, 401);
    const fid = c.req.param('fid');
    let k = tickets.get(fid);
    if (k && c.req.query('fresh') === '1') {
      try {
        await refresh(k.record.value.bookingId, 'read again');
        k = tickets.get(fid);
      } catch (e) {
        log(`${cfg.id}: provider not reached (${(e as Error).message}), the record as kept`);
      }
    }
    if (!k) return c.json({ error: 'not_found' }, 404);
    readBy(mk, [k.record.value.bookingId]);
    return c.json({ ...k.record, link: k.link });
  });

  /** A traveller's ticket by the link the purchaser passed on: no account needed, the link is the key. */
  app.get('/x-perron/links/:token', (c) => {
    const fid = links.get(c.req.param('token'));
    const k = fid ? tickets.get(fid) : undefined;
    if (!k || (k.linkUntil && k.linkUntil < Date.now())) return c.json({ error: 'not_found' }, 404);
    return c.json({ ...k.record, ...(k.linkUntil ? { linkUntil: new Date(k.linkUntil).toISOString() } : {}) });
  });

  app.post('/x-perron/webhooks/osdm', async (c) => {
    if (cfg.webhookToken && !same(c.req.header('authorization') ?? '', `Bearer ${cfg.webhookToken}`)) return c.json({ error: 'token' }, 401);
    const raw = await c.req.text();
    let ev: BookingEvent;
    try {
      ev = JSON.parse(raw) as BookingEvent;
    } catch {
      return c.json({ error: 'event' }, 400);
    }
    if (!ev?.eventType || !ev.bookingId) return c.json({ error: 'event' }, 400);
    // Tickets changed (one rider cancelled, tickets issued): read them again before the marketplace hears of it.
    if (ev.eventType.startsWith('FULFILLMENT_') || ev.eventType === 'BOOKING_CANCELLED') {
      try {
        await refresh(ev.bookingId, ev.eventType.toLowerCase());
      } catch (e) {
        log(`${cfg.id}: could not read booking ${ev.bookingId} again (${e instanceof OsdmError ? e.status : (e as Error).message})`);
      }
    }
    const evInfo = bookings.get(ev.bookingId);
    if (evInfo) {
      (evInfo.events ??= []).push({ type: ev.eventType, at: new Date().toISOString() });
      if (evInfo.events.length > 20) evInfo.events.splice(0, evInfo.events.length - 20);
    }
    if (ev.eventType === 'BOOKING_TRIP_CHANGED' || ev.eventType === 'BOOKING_TRIP_CONFIRMED' || ev.eventType === 'BOOKING_REAL_TIME_EVENT_OCCURRED') await rideNews(ev.bookingId, ev.summary);
    passOn(raw);
    return c.body(null, 204);
  });

  /** The ride's own news (mybuxi): the pick-up window, the confirmed time, the van on its way, to everyone on it. */
  const rideSaid = new Map<string, string>();
  async function rideNews(bookingId: string, summary?: string) {
    const info = bookings.get(bookingId);
    if (!info || cfg.id !== 'mybuxi') return;
    let r: { status: string; window?: { start?: string; end?: string }; vehicle?: { name?: string } } | null = null;
    try {
      r = await osdm.get(`/bookings/${encodeURIComponent(bookingId)}/x-ride-status`);
    } catch (e) {
      log(`${cfg.id}: ride status of ${bookingId} not read (${(e as Error).message})`);
      return;
    }
    if (!r || !RIDE_ALERTS.has(r.status)) return;
    const key = `${r.status}|${r.window?.start}|${r.window?.end}`;
    if (rideSaid.get(bookingId) === key) return;
    rideSaid.set(bookingId, key);
    const ride: NonNullable<Alert['ride']> = { status: r.status as NonNullable<Alert['ride']>['status'], ...(r.window?.start ? { windowStart: iso(r.window.start) } : {}), ...(r.window?.end ? { windowEnd: iso(r.window.end) } : {}), ...(r.vehicle?.name ? { vehicle: r.vehicle.name } : {}) };
    const summaryOf = [...tickets.values()].find((k) => k.record.value.bookingId === bookingId)?.record.value.summary;
    const base = { kind: 'trip_changed', ride, subject: { booking: bookingId }, ...(summaryOf ? { summary: summaryOf } : {}), ...(summary ? { text: summary } : {}) };
    // Only people still on the ride: a rider whose ticket was cancelled or given back hears no more of it.
    const theirs = [...tickets.values()].map((k) => k.record.value).filter((v) => v.bookingId === bookingId);
    const riding = (p: Person) => !theirs.some((v) => v.passenger.account === p.account) || theirs.some((v) => v.passenger.account === p.account && v.status === 'active');
    const active = [...info.passengers.values()].filter(riding);
    if (!active.length) return;
    const told = new Set<string>();
    for (const p of active) {
      if (!p.account || told.has(p.account)) continue;
      told.add(p.account);
      alert(p.account, base);
    }
    // The purchaser who does not ride: hears it for the people on the ride.
    const buyer = info.purchaser?.account;
    if (buyer && !told.has(buyer)) alert(buyer, { ...base, ...(active.length === 1 ? { person: about(active[0]!) } : {}) });
  }

  // ── Wallets: a traveller's own space (their tickets as traveller and as purchaser, their linked passes). ──
  const walletOf = (c: Context): Wallet | null => {
    const k = c.req.header('x-perron-key') ?? '';
    return (cfg.wallets ?? []).find((x) => k && same(k, x.key)) ?? null;
  };
  const ACCOUNT = /^acct:[a-z0-9]{8,64}$/;
  /** A wallet may read a space it was connected to. */
  const reader = (c: Context): { w: Wallet; account: string; sp: Space } | Response => {
    const w = walletOf(c);
    if (!w) return c.json({ error: 'key', message: 'not a known wallet' }, 401);
    const account = c.req.param('account') ?? '';
    if (!ACCOUNT.test(account)) return c.json({ error: 'account' }, 400);
    const sp = spaces.get(account);
    if (!sp?.readers.has(w.name)) return c.json({ error: 'not_connected', message: 'connect this space first' }, 403);
    return { w, account, sp };
  };
  const role = (r: StoredRecord<Ticket>, account: string) => (r.value.passenger.account === account ? (r.value.purchaser?.account === account ? 'both' : 'traveller') : 'purchaser');

  /**
   * Connect a wallet to a traveller's space, after an ownership check: a trusted wallet vouches for its user;
   * any other wallet shows the link of a ticket of that space (what the traveller holds).
   */
  app.post('/x-perron/spaces/:account/readers', async (c) => {
    const w = walletOf(c);
    if (!w) return c.json({ error: 'key', message: 'not a known wallet' }, 401);
    const account = c.req.param('account');
    if (!ACCOUNT.test(account)) return c.json({ error: 'account' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { proof?: { kind?: string; link?: string }; holder?: Space['holder'] };
    const kind = body.proof?.kind;
    if (kind === 'trusted_wallet') {
      if (!w.trusted) return c.json({ error: 'not_trusted', message: `${cfg.name} does not take this wallet's word: show a ticket link` }, 403);
    } else if (kind === 'ticket_link') {
      const fid = links.get(body.proof?.link ?? '');
      const k = fid ? tickets.get(fid) : undefined;
      if (!k || (k.record.value.passenger.account !== account && k.record.value.purchaser?.account !== account)) return c.json({ error: 'proof', message: 'this link is not a ticket of this traveller' }, 403);
    } else return c.json({ error: 'proof', message: 'proof.kind: trusted_wallet or ticket_link' }, 400);
    const sp = spaceOf(account);
    sp.readers.add(w.name);
    (sp.seen ??= new Map()).set(w.name, { via: kind === 'trusted_wallet' ? `${w.name} vouched for its user` : 'shown a ticket link', at: new Date().toISOString() });
    if (body.holder) sp.holder = { ...sp.holder, ...body.holder };
    log(`${cfg.id}: ${w.name} connected to space ${account} (${kind})`);
    return c.json({ account, readers: [...sp.readers], rev });
  });
  app.delete('/x-perron/spaces/:account/readers', (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    r.sp.readers.delete(r.w.name);
    r.sp.seen?.delete(r.w.name);
    log(`${cfg.id}: ${r.w.name} left space ${r.account}`);
    return c.json({ account: r.account, readers: [...r.sp.readers] });
  });
  app.get('/x-perron/spaces/:account/tickets', (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    const since = Number(c.req.query('since') ?? 0);
    const out = [...tickets.values()]
      .filter((k) => k.record.rev > since && (k.record.value.passenger.account === r.account || k.record.value.purchaser?.account === r.account))
      .sort((a, b) => b.record.rev - a.record.rev)
      .map((k) => ({ ...k.record, link: k.link, role: role(k.record, r.account) }));
    const seen = r.sp.seen?.get(r.w.name);
    if (seen) seen.read = new Date().toISOString();
    return c.json({ rev, records: out });
  });

  /** A pass as the provider says now (mybuxi's pass interface). */
  async function readPass(number: string): Promise<{ number: string; product: string; name: string; status: string; validFrom: string; validUntil: string; left?: number; holderFirstName?: string; holderLastName?: string; holderDateOfBirth?: string } | null> {
    try {
      return await osdm.get(`/x-passes/${encodeURIComponent(number)}`);
    } catch (e) {
      if (e instanceof OsdmError && e.status === 404) return null;
      throw e;
    }
  }
  const PASS_KIND: Record<string, PassKind> = { MYBUXI_WEEK: 'mybuxi-week', MYBUXI_MONTH: 'mybuxi-month', MYBUXI_10: 'mybuxi-10' };
  function passRecord(sp: Space, p: NonNullable<Awaited<ReturnType<typeof readPass>>>): StoredRecord<Pass> {
    const old = sp.passes.get(p.number);
    const status: Pass['status'] = p.status === 'valid' ? (Date.parse(p.validUntil) < Date.now() ? 'expired' : 'active') : 'revoked';
    const value: Pass = {
      $type: NSID.pass,
      issuer: provider,
      kind: PASS_KIND[p.product] ?? (p.product.toLowerCase() as PassKind),
      name: p.name,
      number: p.number,
      holder: { ...(p.holderFirstName ? { firstName: p.holderFirstName } : {}), ...(p.holderLastName ? { lastName: p.holderLastName } : {}), ...(p.holderDateOfBirth ? { birthDate: p.holderDateOfBirth } : {}) },
      validFrom: p.validFrom,
      validUntil: p.validUntil,
      ...(p.left !== undefined ? { ridesLeft: p.left } : {}),
      status,
      ...(status === 'revoked' ? { revokedReason: p.status === 'refunded' ? 'cancelled_by_holder' as const : 'cancelled_by_issuer' as const } : {}),
      statusChangedAt: old && old.value.status === status ? old.value.statusChangedAt : new Date().toISOString(),
    };
    if (old && JSON.stringify({ ...old.value, statusChangedAt: '' }) === JSON.stringify({ ...value, statusChangedAt: '' })) return old;
    rev += 1;
    return { uri: `${cfg.publicUrl}/x-perron/passes/${encodeURIComponent(p.number)}`, rev, value };
  }
  const norm = (x?: string) => (x ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  /** The provider changed a pass: every space it is linked to reads it again, and their wallets hear of it. */
  async function passChanged(n: string) {
    const p = await readPass(n).catch(() => null);
    if (!p) return;
    // People who already heard of it through the pass's own ticket (cancelled or given back): no second alert.
    const told = new Set([...tickets.values()].map((k) => k.record.value).filter((v) => v.kind === 'pass' && v.controlNumber === n && v.status !== 'active').flatMap((v) => [v.passenger.account, v.purchaser?.account]));
    for (const [account, sp] of spaces) {
      if (!sp.passes.has(n)) continue;
      const before = sp.passes.get(n)!.value.status;
      const rec = passRecord(sp, p);
      sp.passes.set(n, rec);
      touched([account], 'pass');
      if (before !== 'revoked' && rec.value.status === 'revoked' && !told.has(account)) alert(account, { kind: 'pass_revoked', summary: [rec.value.name, rec.value.number].filter(Boolean).join(' ') || 'Pass', subject: { pass: n }, ...(rec.value.revokedReason ? { reason: rec.value.revokedReason } : {}), text: `${cfg.name} withdrew the pass` });
    }
  }

  /**
   * A pass bought through a marketplace is a ticket of kind pass (its number in controlNumber). Once issued it is
   * linked in the holder's space, as if they had linked it by number, so a wallet shows it with the passes; when
   * the ticket is cancelled or given back, every space it is linked to reads the pass again.
   */
  async function passTicket(v: Ticket, before: TicketStatus | undefined) {
    const n = v.controlNumber!.toUpperCase();
    const holder = v.passenger.account;
    try {
      if (v.status === 'active' && holder && !spaceOf(holder).passes.has(n) && !spaceOf(holder).removed.has(n)) {
        const p = await readPass(n);
        if (!p) return;
        const sp = spaceOf(holder);
        sp.passes.set(n, passRecord(sp, p));
        touched([holder], 'pass');
        log(`${cfg.id}: pass ${n} linked to space ${holder} (bought through a marketplace)`);
      } else if (before && before !== v.status) await passChanged(n);
    } catch (e) {
      log(`${cfg.id}: pass ${n} not read (${(e as Error).message})`);
    }
  }

  /** Link a pass bought anywhere (mybuxi app, a shop) by its number: the provider's holder must be this traveller. */
  app.post('/x-perron/spaces/:account/passes', async (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    const { number } = (await c.req.json().catch(() => ({}))) as { number?: string };
    const n = (number ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,24}$/.test(n)) return c.json({ error: 'number', message: 'enter the pass number' }, 400);
    const p = await readPass(n);
    if (!p) return c.json({ error: 'not_found', message: `${cfg.name} knows no pass ${n}` }, 404);
    const h = r.sp.holder;
    if (p.holderLastName && (norm(p.holderLastName) !== norm(h.lastName) || norm(p.holderFirstName) !== norm(h.firstName) || (p.holderDateOfBirth && h.birthDate && p.holderDateOfBirth !== h.birthDate))) {
      return c.json({ error: 'holder', message: `this pass belongs to someone else` }, 403);
    }
    const rec = passRecord(r.sp, p);
    r.sp.passes.set(n, rec);
    r.sp.removed.delete(n);
    log(`${cfg.id}: pass ${n} linked to space ${r.account}`);
    return c.json(rec);
  });
  /** The linked passes; fresh=1 asks the provider again (a live check at use). */
  app.get('/x-perron/spaces/:account/passes', async (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    if (c.req.query('fresh') === '1') {
      for (const n of [...r.sp.passes.keys()]) {
        try {
          const p = await readPass(n);
          if (p) r.sp.passes.set(n, passRecord(r.sp, p));
        } catch (e) {
          log(`${cfg.id}: pass ${n} not read again (${(e as Error).message})`);
        }
      }
    }
    return c.json({ rev, records: [...r.sp.passes.values()] });
  });
  /** The traveller's notifications, newest first; since=<rev> for what is new. */
  app.get('/x-perron/spaces/:account/alerts', (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    const since = Number(c.req.query('since') ?? 0);
    return c.json({ rev, records: r.sp.alerts.filter((a) => a.rev > since).reverse() });
  });
  app.delete('/x-perron/spaces/:account/passes/:number', (c) => {
    const r = reader(c);
    if (r instanceof Response) return r;
    const n = c.req.param('number').toUpperCase();
    r.sp.passes.delete(n);
    r.sp.removed.add(n);
    return c.json({ ok: true });
  });

  app.post('/x-perron/reset', (c) => {
    if (cfg.adminToken && !isAdmin(c)) return c.json({ error: 'admin' }, 403);
    reset();
    return c.json({ ok: true });
  });

  // ── The provider's portal (mybuxi): its vans and runs, a search over its tickets, cancellations through its own back office. ──
  if (cfg.portal) {
    const zurichDay = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
    /** A Zurich wall time (yyyy-mm-dd, hh:mm) as a UTC instant. */
    const zurichAt = (ymd: string, hhmm = '00:00') => {
      const guess = Date.parse(`${ymd}T${hhmm}:00Z`);
      const local = Date.parse(`${new Date(guess).toLocaleString('sv-SE', { timeZone: 'Europe/Zurich' }).replace(' ', 'T')}Z`);
      return guess - (local - guess);
    };
    const ymdOk = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) ? s : undefined);
    const hmOk = (s?: string) => (s && /^\d{2}:\d{2}$/.test(s) ? s : '');
    /**
     * The portal is mybuxi's own: it names and cancels every current booking, the public demo included (Cyprien
     * 18.12). A basket in the link only picks the day the page opens on. The page shows what the board needs; the
     * full records (barcodes, documents, accounts) stay behind the keys of /x-perron.
     */
    const ageOn = (birth: string | undefined, on: string | undefined) => {
      if (!birth) return undefined;
      const d = new Date(on ?? Date.now());
      const b = new Date(birth);
      const age = d.getUTCFullYear() - b.getUTCFullYear() - (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate()) ? 1 : 0);
      return age < 6 ? 'under 6' : age < 16 ? `child ${age}` : undefined;
    };
    type Ops = { vehicles: OpsVan[]; runs: OpsRun[] };
    /** One rider for the portal: the record, the SwissPass number the marketplace passed on, the pass from dispatch. */
    const riderOf = (k: Kept, ride?: OpsRide, van?: string): PortalRider => {
      const v = k.record.value;
      const info = bookings.get(v.bookingId);
      const pid = [...(info?.passengers ?? [])].find(([, p]) => p === v.passenger || (p.ref && p.ref === v.passenger.ref))?.[0];
      const op = ride?.riders?.find((r) => r.fulfillmentId === v.fulfillmentId);
      const leg = v.legs?.find((l) => l.mode === 'ondemand') ?? v.legs?.[0];
      const sp = pid ? info?.swisspass?.get(pid) : undefined;
      const pass = op?.pass ?? op?.cardNumber ?? (v.kind === 'pass' ? v.controlNumber : undefined);
      const age = ageOn(v.passenger.birthDate, leg?.departure ?? v.validFrom);
      return {
        fulfillmentId: v.fulfillmentId, bookingId: v.bookingId, ...(v.bookingCode ? { bookingCode: v.bookingCode } : {}),
        name: name(v.passenger) || v.passenger.ref || 'Rider', ...(age ? { age } : {}), ...(sp ? { swisspass: sp } : {}), ...(pass ? { pass } : {}),
        ...(v.kind ? { kind: v.kind } : {}), status: v.status, ...(v.cancelledBy ? { cancelledBy: v.cancelledBy } : {}), ...(v.cancelReason ? { cancelReason: v.cancelReason } : {}),
        ...(leg ? { from: leg.from, to: leg.to, ...(leg.departure ? { departure: leg.departure } : {}) } : {}),
        ...(ride ? { window: { start: ride.windowStart, end: ride.windowEnd } } : {}), ...(van ? { van } : {}),
        ...(v.price ? { price: v.price.amount } : {}), ...(v.purchaser && name(v.purchaser) ? { purchaser: name(v.purchaser) } : {}),
      };
    };
    const readOps = async (day: string): Promise<Ops> => {
      const from = new Date(zurichAt(day)).toISOString();
      const to = new Date(zurichAt(day) + 86400_000).toISOString();
      return osdm.get<Ops>(`/x-operations?${new URLSearchParams({ from, to })}`);
    };
    const why = (e: unknown) => (e instanceof OsdmError ? (e.problems[0]?.title ?? `HTTP ${e.status}`) : (e as Error).message);

    /** The page; params stand in for the query after a form post (basket and the board's day and search). */
    async function view(c: Context, extra: { error?: string; flash?: string; params?: URLSearchParams } = {}) {
      const qp = (k: string) => (extra.params ? (extra.params.get(k) ?? undefined) : c.req.query(k));
      if (qp('booking')) return bookingView(qp, extra);
      const basket = qp('basket') ?? '';
      const today = zurichDay();
      // Opened from a basket without a day: the day of its next ride, so the visitor lands on their van.
      const next = basket && !qp('day')
        ? [...tickets.values()].filter((k) => k.basketId === basket && k.record.value.kind === 'ride' && k.record.value.status === 'active').map((k) => Date.parse(k.record.value.legs?.[0]?.departure ?? '')).filter((t) => t > Date.now() - 3600_000).sort((a, b) => a - b)[0]
        : undefined;
      const day = ymdOk(qp('day')) ?? (next ? zurichDay(next) : today);
      const query = { q: (qp('q') ?? '').trim().slice(0, 80), day: qp('day') && day !== today ? day : '', from: hmOk(qp('from')), to: hmOk(qp('to')), status: ['active', 'cancelled'].includes(qp('status') ?? '') ? qp('status')! : '' };
      let ops: Ops = { vehicles: [], runs: [] };
      let opsError: string | undefined;
      try {
        ops = await readOps(day);
      } catch (e) {
        opsError = `${cfg.name}'s dispatch did not answer (${why(e)}).`;
      }
      const vans = new Map(ops.vehicles.map((v) => [v.id, v]));
      const byBooking = new Map<string, Kept[]>();
      for (const k of tickets.values()) (byBooking.get(k.record.value.bookingId) ?? byBooking.set(k.record.value.bookingId, []).get(k.record.value.bookingId)!).push(k);
      const onBoard = new Set<string>();
      const now = Date.now();
      const board: BoardVan[] = ops.vehicles.map((van) => ({
        van,
        runs: ops.runs.filter((r) => r.vehicleId === van.id).map((run) => {
          const rides = run.rides.map((ride) => {
            const ks = ride.bookingId ? (byBooking.get(ride.bookingId) ?? []) : [];
            const mine = ks.length > 0;
            for (const k of ks) onBoard.add(k.record.value.fulfillmentId);
            return { ride, shown: mine, riders: mine ? ks.map((k) => riderOf(k, ride, van.name)) : [] };
          });
          const past = Date.parse(run.end) < now;
          // Every run may be cancelled whole (seeded rides are no one's: they are taken off).
          const cancellable = true;
          return { run, rides, past, cancellable };
        }),
      }));
      const ridesOf = (k: Kept) => {
        for (const run of ops.runs) for (const ride of run.rides) if (ride.bookingId === k.record.value.bookingId) return { ride, van: vans.get(run.vehicleId)?.name };
        return undefined;
      };
      const visible = [...tickets.values()];
      const asRider = (k: Kept) => {
        const r = ridesOf(k);
        return riderOf(k, r?.ride, r?.van);
      };
      // The search: words over name, purchaser, SwissPass, booking, pass and places; the day and times on the pick-up.
      const searching = !!(query.q || query.from || query.to || query.status);
      let results: PortalRider[] | null = null;
      if (searching) {
        const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
        // A time limits the search to that day (the board's); words alone search every day.
        const lo = query.from ? zurichAt(day, query.from) : query.to ? zurichAt(day) : -Infinity;
        const hi = query.to ? zurichAt(day, query.to) + 59_999 : query.from ? zurichAt(day) + 86400_000 : Infinity;
        results = visible
          .map(asRider)
          .filter((r) => {
            if (query.status === 'active' && r.status !== 'active') return false;
            if (query.status === 'cancelled' && r.status !== 'cancelled' && r.status !== 'refunded') return false;
            const t = Date.parse(r.window?.start ?? r.departure ?? '');
            if ((lo !== -Infinity || hi !== Infinity) && r.kind !== 'pass' && !(t >= lo && t <= hi)) return false;
            if ((lo !== -Infinity || hi !== Infinity) && r.kind === 'pass') return false;
            const hay = [r.name, r.purchaser, r.swisspass, r.swisspass?.replace(/\D/g, ''), r.bookingCode, r.bookingId, r.fulfillmentId, r.pass, r.from, r.to, r.van].filter(Boolean).join(' ').toLowerCase();
            return words.every((w) => hay.includes(w));
          })
          .sort((a, b) => Date.parse(a.window?.start ?? a.departure ?? '') - Date.parse(b.window?.start ?? b.departure ?? '') || a.name.localeCompare(b.name))
          .slice(0, 100);
      }
      const dayRuns = ops.runs.filter((r) => zurichDay(Date.parse(r.start)) === day);
      const dayTickets = [...tickets.values()].filter((k) => k.record.value.kind === 'ride' && zurichDay(Date.parse(k.record.value.legs?.[0]?.departure ?? '')) === day);
      const stats = {
        runs: dayRuns.length,
        riders: dayRuns.reduce((s, r) => s + r.rides.reduce((t, x) => t + (x.riders?.filter((p) => p.ticketStatus === 'FULFILLED' || p.ticketStatus === 'CHECKEDIN').length ?? x.seats), 0), 0),
        seatsBooked: dayRuns.reduce((s, r) => s + r.seats, 0),
        seatsOffered: dayRuns.reduce((s, r) => s + (vans.get(r.vehicleId)?.seats ?? 0), 0),
        cancelled: dayTickets.filter((k) => k.record.value.status === 'cancelled' || k.record.value.status === 'refunded').length,
        vansOut: board.filter((b) => !b.runs.length).length,
      };
      const passes = visible.filter((k) => k.record.value.kind === 'pass').sort((a, b) => b.record.rev - a.record.rev).slice(0, 40).map(asRider);
      // Tickets of the visible scope that are on no run of the day (cancelled rides, other days), newest first.
      const recent = visible.filter((k) => k.record.value.kind === 'ride' && !onBoard.has(k.record.value.fulfillmentId)).sort((a, b) => b.record.rev - a.record.rev).slice(0, 40).map(asRider);
      const n = Number(qp('cancelled') ?? NaN);
      const pass = qp('pass');
      return portalPage({
        name: cfg.name, basket, day, today, query, results, board, ...(opsError ? { opsError } : {}), stats, passes, recent,
        ...(extra.error ? { error: extra.error } : {}),
        ...(extra.flash ? { flash: extra.flash } : Number.isFinite(n) ? { flash: n ? `${n} ticket${n === 1 ? '' : 's'} cancelled. The riders and the marketplace are told.` : 'Nothing to cancel.' } : pass ? { flash: `Pass ${pass} cancelled.` } : {}),
        done: qp('done') ?? '',
      });
    }

    const at = (iso?: string) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) : '');
    const origin = (u?: string) => {
      try {
        return u ? new URL(u).host : '';
      } catch {
        return '';
      }
    };
    /** One booking: its riders, and where its tickets go (the marketplace, travellers' spaces and their wallets, links). */
    async function bookingView(qp: (k: string) => string | undefined, extra: { error?: string; flash?: string }) {
      const id = qp('booking')!.slice(0, 80);
      const basket = qp('basket') ?? '';
      const info = bookings.get(id);
      const ks = [...tickets.values()].filter((k) => k.record.value.bookingId === id);
      const first = ks[0]?.record.value;
      const dep = first?.legs?.find((l) => l.mode === 'ondemand')?.departure ?? first?.legs?.[0]?.departure;
      // The ride's own day first (a link from a search or another day carries the board's day).
      const day = dep ? zurichDay(Date.parse(dep)) : (ymdOk(qp('day')) ?? zurichDay());
      let found: { ride: OpsRide; van?: string } | undefined;
      try {
        const ops = await readOps(day);
        for (const run of ops.runs) for (const ride of run.rides) if (ride.bookingId === id) found = { ride, van: ops.vehicles.find((x) => x.id === run.vehicleId)?.name };
      } catch {
        /* the board says so; the records are enough here */
      }
      const riders = ks.sort((a, b) => a.record.value.fulfillmentId.localeCompare(b.record.value.fulfillmentId)).map((k) => riderOf(k, found?.ride, found?.van));
      const connections: Connection[] = [];
      // The marketplace that sold it, and any other that read its records.
      const mks = new Set([...(info?.soldBy ? [info.soldBy] : []), ...(info?.readBy?.keys() ?? [])]);
      for (const n of mks) {
        const mk = cfg.marketplaces.find((x) => x.name === n);
        const lines: string[] = [];
        if (info?.soldBy === n) lines.push(`Sold the booking${info.basketId ? ` (basket ${info.basketId})` : ''}.`);
        if (mk?.webhookUrl) lines.push(`Gets ${cfg.name}'s events on this booking by webhook (${origin(mk.webhookUrl)}).`);
        const read = info?.readBy?.get(n);
        lines.push(read ? `Last read the tickets ${at(read)}.` : 'Has not read the tickets yet.');
        const evs = (info?.events ?? []).slice(-5);
        if (evs.length) lines.push(`Events passed on: ${evs.map((e) => `${e.type.toLowerCase().replace(/_/g, ' ')} (${at(e.at)})`).join(', ')}.`);
        connections.push({ kind: 'marketplace', title: n, lines });
      }
      // Each traveller account named on the tickets has its own space here; wallets connected to it read it.
      const accounts = new Map<string, { names: Set<string>; roles: Set<string> }>();
      const add = (acct: string | undefined, who: string, roleName: string) => {
        if (!acct) return;
        const a = accounts.get(acct) ?? accounts.set(acct, { names: new Set(), roles: new Set() }).get(acct)!;
        if (who) a.names.add(who);
        a.roles.add(roleName);
      };
      for (const k of ks) {
        add(k.record.value.passenger.account, name(k.record.value.passenger), 'traveller');
        add(k.record.value.purchaser?.account, name(k.record.value.purchaser), 'purchaser');
      }
      for (const [acct, a] of accounts) {
        const sp = spaces.get(acct);
        const roles = [...a.roles].join(' and ');
        const lines: string[] = [`${roles[0]!.toUpperCase()}${roles.slice(1)} · space ${cfg.publicUrl.replace(/\/$/, '')}/x-perron/spaces/${acct}`];
        const readers = [...(sp?.readers ?? [])];
        if (!readers.length) lines.push('No wallet connected: the tickets wait in the space, nobody is nudged.');
        for (const w of readers) {
          const s = sp?.seen?.get(w);
          lines.push(`${w} reads it and is nudged on each change${s ? ` (connected ${at(s.at)}, ${s.via}${s.read ? `; last read ${at(s.read)}` : ''})` : ''}.`);
        }
        const about = (sp?.alerts ?? []).filter((x) => x.value.subject?.booking === id);
        if (about.length) lines.push(`${about.length} notification${about.length > 1 ? 's' : ''} about this booking, last: ${about.at(-1)!.value.text ?? about.at(-1)!.value.kind.replace(/_/g, ' ')} (${at(about.at(-1)!.value.createdAt)}).`);
        connections.push({ kind: 'space', title: [...a.names].join(', ') || acct, lines });
      }
      const loose = ks.filter((k) => !k.record.value.passenger.account).map((k) => name(k.record.value.passenger) || 'Rider');
      if (loose.length && accounts.size) connections.push({ kind: 'space', title: loose.join(', '), lines: ['No traveller account of their own: their ticket is in the purchaser\'s space and behind its link.'] });
      if (ks.length && !accounts.size) connections.push({ kind: 'space', title: 'None', lines: ['The marketplace named no traveller account: no wallet can connect, only the marketplace and the ticket links.'] });
      // The link of each ticket (what a purchaser passes on): whoever holds it reads that one ticket.
      for (const k of ks) {
        const until = k.linkUntil ? new Date(k.linkUntil).toISOString() : undefined;
        const st = k.record.value.status;
        const state = until && Date.parse(until) < Date.now() ? 'expired' : `works${until ? ` until ${at(until)}` : ''}`;
        const shows = st === 'active' ? 'anyone holding it reads this ticket' : `anyone holding it sees the ticket ${st === 'cancelled' ? 'cancelled' : st}`;
        connections.push({ kind: 'link', title: `${name(k.record.value.passenger) || 'Rider'}'s ticket`, lines: [`${k.link.slice(0, cfg.id.length + 5)}… · ${state} · ${shows}.`] });
      }
      const purchaser = first?.purchaser ? name(first.purchaser) : info?.purchaser ? name(info.purchaser) : '';
      const n = Number(qp('cancelled') ?? NaN);
      return bookingPage({
        name: cfg.name, basket, day, id, ...((first?.bookingCode ?? info?.code ?? found?.ride.bookingCode) ? { code: first?.bookingCode ?? info?.code ?? found?.ride.bookingCode } : {}),
        ...(!ks.length ? { unknown: true } : {}), ...(first?.summary ? { summary: first.summary } : {}), ...(purchaser ? { purchaser } : {}),
        ...(found ? { ride: { from: found.ride.from, to: found.ride.to, window: { start: found.ride.windowStart, end: found.ride.windowEnd }, ...(found.van ? { van: found.van } : {}), ...(found.ride.status ? { status: found.ride.status } : {}) } } : {}),
        riders, connections,
        ...(extra.error ? { error: extra.error } : {}),
        ...(extra.flash ? { flash: extra.flash } : Number.isFinite(n) ? { flash: n ? `${n} ticket${n === 1 ? '' : 's'} cancelled. The riders and the marketplace are told.` : 'Nothing to cancel.' } : {}),
        ...(qp('done') ? { done: qp('done')! } : {}),
      });
    }

    app.get('/portal', async (c) => c.html(await view(c)));
    // The records as JSON were the portal's once; never public (barcodes, documents, birth dates, accounts).
    app.get('/portal/tickets.json', (c) => c.json({ error: 'not_found' }, 404));
    /** mybuxi withdraws a pass (through its own system); every space it is linked to shows it revoked. */
    app.post('/portal/passes/cancel', async (c) => {
      const form = await c.req.parseBody();
      const basket = String(form.basket ?? '');
      const n = String(form.number ?? '').trim().toUpperCase();
      const fail = async (error: string, status: 404 | 409) => {
        const html = await view(c, { error, params: formParams(basket, '') });
        return c.html(html, status);
      };
      if (!/^[A-Z0-9-]{4,24}$/.test(n)) return fail('Enter a pass number.', 409);
      try {
        await osdm.post(`/x-passes/${encodeURIComponent(n)}/x-cancel`, {});
      } catch (e) {
        return fail(`Not cancelled: ${why(e)}`, e instanceof OsdmError && e.status === 404 ? 404 : 409);
      }
      // The pass's own ticket, if a marketplace sold it: read again now (the provider's event follows), so the
      // record, the seller and the holder's wallet change at once.
      const sold = [...tickets.values()].find((k) => k.record.value.kind === 'pass' && k.record.value.controlNumber === n);
      if (sold) await refresh(sold.record.value.bookingId, 'pass cancelled').catch((e) => log(`${cfg.id}: booking ${sold.record.value.bookingId} not read again (${why(e)})`));
      await passChanged(n);
      return c.redirect(`${cfg.publicUrl}/portal?${new URLSearchParams({ ...(basket ? { basket } : {}), pass: n })}`, 303);
    });

    /**
     * Cancel through mybuxi's own back office: one rider (scope rider, id = fulfilment), every rider of a booking
     * (booking), every booking on a van run (run, id = run), or every run of a van from now to the end of the day
     * (van, id = vehicle, day = the board's day). The provider sends FULFILLMENT_CHANGED per booking; the records
     * are read again at once so the portal shows them.
     */
    async function cancel(o: { scope: string; id: string; reason: string; basket: string; day?: string }): Promise<{ ok: true; n: number; fid?: string } | { ok: false; status: 400 | 404 | 409; error: string }> {
      const reason = REASONS.includes(o.reason as CancelReason) && o.reason !== 'purchaser_request' ? o.reason : '';
      if (!reason) return { ok: false, status: 400, error: 'Pick a reason.' };
      const scoped = (k?: Kept) => !!k;
      const body: { reason: string; fulfillments?: { bookingId: string; fulfillmentId: string }[]; runs?: string[] } = { reason };
      let fid: string | undefined;
      if (o.scope === 'rider') {
        const k = tickets.get(o.id);
        if (!scoped(k)) return { ok: false, status: 404, error: 'No such ticket.' };
        fid = o.id;
        body.fulfillments = [{ bookingId: k!.record.value.bookingId, fulfillmentId: o.id }];
      } else if (o.scope === 'booking') {
        const ks = [...tickets.values()].filter((k) => k.record.value.bookingId === o.id && k.record.value.status === 'active');
        if (!ks.length || !ks.every(scoped)) return { ok: false, status: 404, error: 'No active tickets on this booking.' };
        body.fulfillments = ks.map((k) => ({ bookingId: o.id, fulfillmentId: k.record.value.fulfillmentId }));
      } else if (o.scope === 'run' || o.scope === 'van') {
        let ops: Ops;
        try {
          ops = await readOps(ymdOk(o.day) ?? zurichDay());
        } catch (e) {
          return { ok: false, status: 409, error: `Not cancelled: ${why(e)}` };
        }
        const runs = o.scope === 'run' ? ops.runs.filter((r) => r.id === o.id) : ops.runs.filter((r) => r.vehicleId === o.id && Date.parse(r.end) >= Date.now());
        if (!runs.length) return { ok: false, status: 404, error: o.scope === 'run' ? 'No such run.' : 'This van has no runs left that day.' };
        body.runs = runs.map((r) => r.id);
      } else return { ok: false, status: 400, error: 'Unknown cancellation.' };
      let r: { cancelled: { bookingId: string; fulfillmentIds: string[] }[]; refused: { detail: string }[] };
      try {
        r = await osdm.with(o.basket ? { 'X-Plaza-Basket': o.basket } : {}).post('/x-operator-cancel', body);
      } catch (e) {
        return { ok: false, status: 409, error: `Not cancelled: ${why(e)}` };
      }
      for (const b of r.cancelled) await refresh(b.bookingId, 'cancelled in the portal').catch(() => undefined);
      const n = r.cancelled.reduce((s, x) => s + x.fulfillmentIds.length, 0);
      if (!n && r.refused.length) return { ok: false, status: 409, error: `Not cancelled: ${r.refused[0]!.detail}` };
      return { ok: true, n, ...(fid ? { fid } : {}) };
    }
    /** What a form brought back: the basket and the board's day and search. */
    function formParams(basket: string, back: string) {
      const q = new URLSearchParams();
      const was = new URLSearchParams(back);
      for (const k of ['day', 'q', 'from', 'to', 'status', 'booking']) if (was.get(k)) q.set(k, was.get(k)!.slice(0, 80));
      if (basket) q.set('basket', basket);
      return q;
    }
    const backTo = (back: string, basket: string, extra: Record<string, string>) => {
      const q = new URLSearchParams();
      const was = new URLSearchParams(back);
      for (const k of ['day', 'q', 'from', 'to', 'status', 'booking']) if (was.get(k)) q.set(k, was.get(k)!.slice(0, 80));
      if (basket) q.set('basket', basket);
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      return `${cfg.publicUrl}/portal?${q}`;
    };
    app.post('/portal/cancel', async (c) => {
      const form = await c.req.parseBody();
      const s = (k: string) => String(form[k] ?? '');
      const basket = s('basket');
      const back = s('back');
      const r = await cancel({ scope: s('scope'), id: s('id'), reason: s('reason'), basket, day: new URLSearchParams(back).get('day') ?? undefined });
      if (!r.ok) {
        return c.html(await view(c, { error: r.error, params: formParams(basket, back) }), r.status);
      }
      return c.redirect(backTo(back, basket, { cancelled: String(r.n), ...(r.fid ? { done: r.fid } : {}) }), 303);
    });
    /** One rider (the portal's first form, kept for links and tests). */
    app.post('/portal/tickets/:fid/cancel', async (c) => {
      const form = await c.req.parseBody();
      const basket = String(form.basket ?? '');
      const r = await cancel({ scope: 'rider', id: c.req.param('fid'), reason: String(form.reason ?? 'passenger_hotline_cancel'), basket });
      if (!r.ok) return r.status === 404 ? c.text('No such ticket', 404) : c.html(await view(c, { error: r.error, params: formParams(basket, '') }), r.status);
      return c.redirect(`${cfg.publicUrl}/portal?${new URLSearchParams({ ...(basket ? { basket } : {}), done: c.req.param('fid') })}`, 303);
    });
  }

  // ── Everything else is the provider's OSDM interface: passed on as it is. ──
  app.all('*', async (c) => {
    const url = new URL(c.req.url);
    const path = url.pathname;
    const method = c.req.method;
    const headers = new Headers(c.req.raw.headers);
    for (const h of ['host', 'content-length', 'connection', 'accept-encoding']) headers.delete(h);
    const body = method === 'GET' || method === 'HEAD' ? undefined : await c.req.arrayBuffer();
    let res: Response;
    try {
      res = await f(`${cfg.upstream}${path}${url.search}`, { method, headers, ...(body ? { body } : {}), signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      return c.json({ problems: [{ code: 'PROVIDER_UNREACHABLE', title: `${cfg.name} did not answer`, detail: (e as Error).message }] }, 502);
    }
    const buf = await res.arrayBuffer();
    const type = res.headers.get('content-type') ?? '';
    if (res.ok && type.includes('json')) {
      try {
        const reqJson = body && body.byteLength ? JSON.parse(Buffer.from(body).toString('utf8')) : undefined;
        observe(method, path, c.req.header('x-plaza-basket') ?? undefined, reqJson, JSON.parse(Buffer.from(buf).toString('utf8')));
      } catch (e) {
        log(`${cfg.id}: could not read ${method} ${path} (${(e as Error).message})`);
      }
    }
    const out = new Headers();
    res.headers.forEach((v, k) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) out.set(k, v);
    });
    return new Response(res.status === 204 || res.status === 304 ? null : buf, { status: res.status, headers: out });
  });

  return { app, reset, tickets: () => [...tickets.values()].map((k) => k.record), config: cfg };
}
export type Perron = ReturnType<typeof createPerron>;

/** The trip of a booking, for the record: train legs (timed) and on-demand legs (continuous). */
function legsOf(b: smapi.Booking): Leg[] {
  const out: Leg[] = [];
  for (const t of b.trips ?? []) {
    for (const l of t.legs ?? []) {
      type End = { stopPlaceName?: string; stopPlaceRef?: string | { stopPlaceRef?: string; stopPlaceName?: string } };
      const tl = (l as { timedLeg?: { start?: End & { serviceDeparture?: { timetabledTime?: string } }; end?: End & { serviceArrival?: { timetabledTime?: string } }; service?: { publishedServiceName?: string } } }).timedLeg;
      // OSDM: the name sits beside the stop's reference (an object, or its id as text in older answers).
      const name = (e?: End) => e?.stopPlaceName ?? (typeof e?.stopPlaceRef === 'object' ? (e.stopPlaceRef.stopPlaceName ?? e.stopPlaceRef.stopPlaceRef) : e?.stopPlaceRef) ?? '';
      const cl = (l as { continuousLeg?: { start?: { name?: string }; end?: { name?: string }; timeWindowStart?: string; timeWindowEnd?: string } }).continuousLeg;
      if (tl) {
        const from = name(tl.start);
        const to = name(tl.end);
        out.push({ from, to, mode: 'train', ...(tl.start?.serviceDeparture?.timetabledTime ? { departure: iso(tl.start.serviceDeparture.timetabledTime) } : {}), ...(tl.end?.serviceArrival?.timetabledTime ? { arrival: iso(tl.end.serviceArrival.timetabledTime) } : {}), ...(tl.service?.publishedServiceName ? { line: tl.service.publishedServiceName } : {}) });
      } else if (cl) {
        out.push({ from: cl.start?.name ?? '', to: cl.end?.name ?? '', mode: 'ondemand', ...(t.startTime ? { departure: iso(t.startTime) } : {}), ...(t.endTime ? { arrival: iso(t.endTime) } : {}), ...(cl.timeWindowStart ? { windowStart: iso(cl.timeWindowStart) } : {}), ...(cl.timeWindowEnd ? { windowEnd: iso(cl.timeWindowEnd) } : {}) });
      }
    }
  }
  return out.filter((l) => l.from || l.to);
}

/** Lexicon datetimes: a full ISO string with a zone. */
const iso = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : s;
};
