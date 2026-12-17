/**
 * A Perron: a light gateway in front of one provider's own ticketing system (here the SBB SMAPI and the
 * myBuxi OSDM mocks). Marketplaces (Plaza) talk OSDM to the Perron exactly as to the provider: every call is
 * passed on unchanged. On the way the Perron keeps one record per traveller's ticket in the shared schema
 * (@pareto/schemas Ticket, the provider's own barcode and status), follows the provider's changes
 * (OSDM webhooks: an operator cancels one rider) and tells the marketplaces. Tickets stay the provider's:
 * the Perron copies them as they are and the provider checks them as today.
 *
 * Its own interface, beside the OSDM one (under /x-perron, a marketplace key in X-Perron-Key):
 *   GET  /x-perron/tickets?booking=&purchaser=&passenger=&since=   records, newest revision first
 *   GET  /x-perron/tickets/:fulfillmentId[?fresh=1]                one record (fresh: read the provider again)
 *   GET  /x-perron/links/:token                                    a traveller's ticket by its link (no key)
 *   POST /x-perron/webhooks/osdm                                   the provider's OSDM webhooks
 *   POST /x-perron/reset                                           demo: forget everything (X-Demo-Admin)
 *   GET  /portal                                                   the provider's portal (myBuxi): cancel one rider
 * Records live in memory, like the mocks behind it: a reset of the demo clears both.
 */
import { createOsdmClient, OsdmError, priceValue, type smapi } from '@pareto/osdm';
import type { BookingEvent } from '@pareto/osdm/webhook';
import { NSID, rappen, type CancelReason, type Leg, type Person, type StoredRecord, type Ticket, type TicketStatus } from '@pareto/schemas';
import { Hono, type Context } from 'hono';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { portalPage, type PortalTicket } from './portal.js';

export interface Marketplace {
  name: string;
  /** Sent by the marketplace in X-Perron-Key to read records. */
  key: string;
  /** Where the provider's events are passed on (the marketplace's OSDM webhook). */
  webhookUrl?: string;
}

export interface PerronConfig {
  id: 'sbb' | 'mybuxi';
  name: string;
  /** Company code (RICS 1185, myBuxi 9039). */
  code: string;
  /** The provider's OSDM API. */
  upstream: string;
  /** The Perron's own client at the provider (it reads tickets again after a change). */
  tokenUrl: string;
  client: { id: string; secret: string };
  /** Where the Perron is reached (record addresses). */
  publicUrl: string;
  marketplaces: Marketplace[];
  /** The provider's portal (myBuxi has one; SBB's Perron is headless). */
  portal?: boolean;
  /** Bearer the provider sends with its webhooks, if any. */
  webhookToken?: string;
  /** Public demo: the portal shows only the basket asked for. */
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
}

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
  function reset() {
    rev = 0;
    bookings = new Map();
    tickets = new Map();
    links = new Map();
  }

  const name = (p?: { firstName?: string | null; lastName?: string | null } | null) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '');

  /** What a booking tells: the people (with the accounts the marketplace named), prices per passenger, the trip. */
  function learnBooking(b: smapi.Booking, basketId?: string, req?: smapi.BookingRequest): BookingInfo {
    const known = bookings.get(b.id);
    const info: BookingInfo = known ?? { id: b.id, passengers: new Map(), prices: new Map(), legs: [] };
    if (b.bookingCode) info.code = b.bookingCode;
    if (basketId) info.basketId = basketId;
    const specs = new Map((req?.passengerSpecifications ?? []).map((p) => [p.externalRef, p]));
    for (const p of b.passengers ?? []) {
      const spec = p.externalRef ? specs.get(p.externalRef) : undefined;
      const before = info.passengers.get(p.id);
      const account = (spec as WithAccount | undefined)?.['x-account'] ?? before?.account;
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
      if (basketId && !info.basketId) info.basketId = basketId;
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

  app.get('/x-perron/tickets', (c) => {
    if (!keyOf(c)) return c.json({ error: 'key' }, 401);
    const q = c.req.query();
    const since = Number(q.since ?? 0);
    const out = [...tickets.values()]
      .map((k) => k.record)
      .filter((r) => r.rev > since && (!q.booking || r.value.bookingId === q.booking) && (!q.purchaser || r.value.purchaser?.account === q.purchaser) && (!q.passenger || r.value.passenger.account === q.passenger))
      .sort((a, b) => b.rev - a.rev);
    return c.json({ rev, records: out.map((r) => ({ ...r, link: tickets.get(r.value.fulfillmentId)!.link })) });
  });

  app.get('/x-perron/tickets/:fid', async (c) => {
    if (!keyOf(c)) return c.json({ error: 'key' }, 401);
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
    passOn(raw);
    return c.body(null, 204);
  });

  app.post('/x-perron/reset', (c) => {
    if (cfg.adminToken && !isAdmin(c)) return c.json({ error: 'admin' }, 403);
    reset();
    return c.json({ ok: true });
  });

  // ── The provider's portal (myBuxi): its tickets, and "cancel for this rider" through its own back office. ──
  if (cfg.portal) {
    const shown = (c: Context) => {
      const basket = c.req.query('basket') ?? '';
      if (cfg.demoPublic && !basket) return [];
      return [...tickets.values()].filter((k) => !basket || k.basketId === basket).sort((a, b) => b.record.rev - a.record.rev).slice(0, 60);
    };
    const row = (k: Kept): PortalTicket => ({ ...k.record.value, rev: k.record.rev });
    app.get('/portal', (c) => c.html(portalPage({ name: cfg.name, tickets: shown(c).map(row), basket: c.req.query('basket') ?? '', needBasket: !!cfg.demoPublic && !c.req.query('basket'), done: c.req.query('done') ?? '' })));
    app.get('/portal/tickets.json', (c) => c.json({ rev, tickets: shown(c).map(row) }));
    app.post('/portal/tickets/:fid/cancel', async (c) => {
      const form = await c.req.parseBody();
      const basket = String(form.basket ?? '');
      const k = tickets.get(c.req.param('fid'));
      if (!k || (cfg.demoPublic && k.basketId !== basket)) return c.text('No such ticket', 404);
      const reason = String(form.reason ?? 'passenger_hotline_cancel');
      try {
        await osdm.with(k.basketId ? { 'X-Plaza-Basket': k.basketId } : {}).post(`/bookings/${encodeURIComponent(k.record.value.bookingId)}/fulfillments/${encodeURIComponent(k.record.value.fulfillmentId)}/x-operator-cancel`, { reason });
      } catch (e) {
        const why = e instanceof OsdmError ? (e.problems[0]?.title ?? `HTTP ${e.status}`) : (e as Error).message;
        return c.html(portalPage({ name: cfg.name, tickets: shown(c).map(row), basket, needBasket: false, done: '', error: `Not cancelled: ${why}` }), 409);
      }
      // The provider's webhook updates the record; read it now as well, so the portal shows it at once.
      await refresh(k.record.value.bookingId, 'cancelled in the portal').catch(() => undefined);
      return c.redirect(`${cfg.publicUrl}/portal?${new URLSearchParams({ ...(basket ? { basket } : {}), done: k.record.value.fulfillmentId })}`, 303);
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
      const tl = (l as { timedLeg?: { start?: { stopPlaceRef?: { stopPlaceName?: string; stopPlaceRef?: string }; serviceDeparture?: { timetabledTime?: string } }; end?: { stopPlaceRef?: { stopPlaceName?: string; stopPlaceRef?: string }; serviceArrival?: { timetabledTime?: string } }; service?: { publishedServiceName?: string } } }).timedLeg;
      const cl = (l as { continuousLeg?: { start?: { name?: string }; end?: { name?: string }; timeWindowStart?: string; timeWindowEnd?: string } }).continuousLeg;
      if (tl) {
        const from = tl.start?.stopPlaceRef?.stopPlaceName ?? tl.start?.stopPlaceRef?.stopPlaceRef ?? '';
        const to = tl.end?.stopPlaceRef?.stopPlaceName ?? tl.end?.stopPlaceRef?.stopPlaceRef ?? '';
        out.push({ from, to, mode: 'train', ...(tl.start?.serviceDeparture?.timetabledTime ? { departure: iso(tl.start.serviceDeparture.timetabledTime) } : {}), ...(tl.end?.serviceArrival?.timetabledTime ? { arrival: iso(tl.end.serviceArrival.timetabledTime) } : {}), ...(tl.service?.publishedServiceName ? { line: tl.service.publishedServiceName } : {}) });
      } else if (cl) {
        out.push({ from: cl.start?.name ?? '', to: cl.end?.name ?? '', mode: 'ondemand', ...(t.startTime ? { departure: iso(t.startTime) } : {}), ...(t.endTime ? { arrival: iso(t.endTime) } : {}) });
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
