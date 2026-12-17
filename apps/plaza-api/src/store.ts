/**
 * Plaza's store on the shared Plaza database (@pareto/plaza-db). The basket's full working copy is
 * kept in basket.state (migration 004); every save also writes the rows the admin reads: customer,
 * basket, basket_item, orders, booking, ticket, refund. Events go to the event table.
 */
import { createHash } from 'node:crypto';
import { migrate, type Queryable, type SqlClient } from '@pareto/plaza-db';
import type { Basket, BasketStatus, Customer, PlazaEvent, Segment, Traveller } from './domain/types.js';
import { isPdf } from './partners/pdf.js';

export const SHOP_MIGRATION = {
  id: '004_shop_state',
  sql: `alter table basket add column if not exists state jsonb`,
};

export interface Store {
  getBasket(id: string): Promise<Basket | null>;
  saveBasket(b: Basket): Promise<void>;
  /** Held or paying baskets whose hold ends before `before`. */
  heldUntilBefore(before: string): Promise<Basket[]>;
  nextOrderNo(year: number): Promise<string>;
  addEvent(e: PlazaEvent): Promise<void>;
  events(basketId: string): Promise<PlazaEvent[]>;
  reset(): Promise<void>;
  /** People a signed-in customer booked for before (partner, children), to pick again. */
  companions(customer: Customer): Promise<Companion[]>;
  /** After a paid order: keep the other travellers as companions of a signed-in customer. */
  saveCompanions(b: Basket): Promise<void>;
  /** A signed-in customer's orders, newest first (account page). */
  ordersOf(customer: Customer): Promise<Basket[]>;
  /** What was refunded on the order so far, by the shop and by Plaza Admin, from the tables (amounts in centimes). */
  ledger(basketId: string): Promise<Ledger | null>;
  /**
   * Reserves refunds before any money moves: in one transaction that locks the order row (as Plaza Admin does),
   * checks that every ticket is still valid and that no booking nor the order is refunded beyond what was paid,
   * then records the refund rows and cancels the tickets. Throws RefundRefused otherwise.
   */
  claimRefunds(basketId: string, claims: RefundClaim[]): Promise<void>;
  /** Undoes claims whose refund the gateway did not confirm. */
  dropClaims(basketId: string, claims: RefundClaim[]): Promise<void>;
  /**
   * Reserves the refund of a ticket the operator cancelled (support pays it back), in one transaction that locks
   * the order row: the ticket must be cancelled by the operator, not refunded yet, and the amount within what is
   * left on the booking and the order. Throws RefundRefused otherwise.
   */
  claimOperatorRefund(basketId: string, c: { id: string; segId: string; fulfillmentId: string; amount: number; staff: string; reason: string }): Promise<void>;
}

/** A refund about to be made: one OSDM refund offer over some tickets of one segment. */
export interface RefundClaim {
  /** Refund row id (RF-<refund offer id>). */
  id: string;
  segId: string;
  fulfillmentIds: string[];
  /** Centimes. */
  amount: number;
  /** The most this refund may be, in centimes (the traveller's share, or the segment's price). */
  max: number;
  reason: string;
}

export interface Ledger {
  /** Order total and everything refunded on it (shop and admin), in centimes. */
  total: number;
  refunded: number;
  /** Refunded per segment (booking), in centimes. */
  bySegment: Record<string, number>;
  /** Tickets cancelled in the tables (by a refund here, by Plaza Admin, or by the operator), by fulfillment id. */
  cancelled: Record<string, { by: 'customer' | 'support' | 'operator'; amount?: number; pending?: number }>;
}

export class RefundRefused extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export const orderRowId = (basketId: string) => `O-${basketId}`;
export const bookingRowId = (basketId: string, segId: string) => `BK-${basketId}-${segId}`;
export const ticketRowId = (fulfillmentId: string) => `T-${fulfillmentId}`;

export interface Companion {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  card: Traveller['card'];
}

const chf = (centimes: number) => Math.round(centimes) / 100;

function dbStatus(s: BasketStatus): 'open' | 'checkout' | 'paid' | 'abandoned' | 'expired' {
  if (s === 'open' || s === 'held') return 'open';
  if (s === 'paying') return 'checkout';
  if (s === 'expired') return 'expired';
  if (s === 'cancelled') return 'abandoned';
  return 'paid';
}

function orderStatus(b: Basket): 'paid' | 'partially_refunded' | 'refunded' | 'failed' {
  if (b.status === 'failed') return 'failed';
  if (b.status === 'refunded' || b.payment?.status === 'refunded') return 'refunded';
  if (b.payment?.status === 'partly-refunded') return 'partially_refunded';
  return 'paid';
}

const operatorOf = (s: Segment) => (s.gateway === 'smapi' ? 'SBB' : 'mybuxi');
/**
 * A customer's row id: short and opaque (the admin shows it and puts it in links), the same for the same
 * SwissPass account or e-mail address, so the row is found again. Before 17.12.2026 it was the raw key.
 */
/**
 * The customer's traveller account as the providers' Perrons see it: opaque, the same for the same SwissPass
 * account, and not the SwissPass id itself (that stays between SwissPass and Plaza).
 */
export const accountOf = (c: Customer) => (c.sub ? `acct:${createHash('sha256').update(`plaza-account|sp:${c.sub}`).digest('hex').slice(0, 20)}` : undefined);
const customerId = (c: Customer) => `C-${createHash('sha256').update(c.sub ? `sp:${c.sub}` : `mail:${c.email.toLowerCase()}`).digest('hex').slice(0, 10).toUpperCase()}`;
/** The id the same customer had before (kept rows of a running demo). */
const oldCustomerId = (c: Customer) => (c.sub ? `C-sp-${c.sub}` : `C-mail-${c.email.toLowerCase()}`);

const SOURCE: Record<PlazaEvent['source'], string> = {
  plaza: 'shop',
  swisspass: 'swisspass',
  stripe: 'stripe',
  smapi: 'osdm_smapi',
  ondemand: 'osdm_ondemand',
  mail: 'shop',
};
const BACK: Record<string, PlazaEvent['source']> = { shop: 'plaza', swisspass: 'swisspass', stripe: 'stripe', osdm_smapi: 'smapi', osdm_ondemand: 'ondemand' };

const amount = (b: Basket) => b.segments.reduce((n, s) => n + (s.offer?.price.amount ?? 0), 0);

async function writeRows(q: Queryable, b: Basket): Promise<void> {
  let cust: string | null = null;
  if (b.customer?.email) {
    cust = customerId(b.customer);
    // travel_cards: what SwissPass says the customer holds (shared pass schema), kept when this basket read none.
    await q.query(
      `insert into customer (id, swisspass_uid, name, email, phone, travel_cards) values ($1,$2,$3,$4,$5,$6)
       on conflict (id) do update set name = excluded.name, email = excluded.email, phone = excluded.phone,
         travel_cards = case when $7 then excluded.travel_cards else customer.travel_cards end`,
      [cust, b.customer.sub ?? null, nameOf(purchaser(b)), b.customer.email, b.customer.phone ?? null, JSON.stringify(b.customer.cards ?? []), !!b.customer.cards],
    );
  }
  const paidAt = b.status === 'confirmed' || b.status === 'refunded' || b.status === 'failed' ? b.updatedAt : null;
  await q.query(
    `insert into basket (id, customer_id, source, paths_payload, status, checkout_at, paid_at, hold_expires_at, extended_count, created_at, updated_at, state)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     on conflict (id) do update set customer_id = excluded.customer_id, status = excluded.status,
       checkout_at = coalesce(basket.checkout_at, excluded.checkout_at), paid_at = coalesce(basket.paid_at, excluded.paid_at),
       hold_expires_at = excluded.hold_expires_at, extended_count = excluded.extended_count, updated_at = excluded.updated_at, state = excluded.state`,
    [
      b.id,
      cust,
      b.source === 'paths' ? 'paths_deeplink' : 'catalogue',
      b.pathsPayload ? JSON.stringify({ payload: b.pathsPayload }) : null,
      dbStatus(b.status),
      b.payment ? b.updatedAt : null,
      paidAt,
      b.holdUntil ?? null,
      b.extended ?? 0,
      b.createdAt,
      b.updatedAt,
      JSON.stringify(b),
    ],
  );
  await q.query('delete from basket_item where basket_id = $1', [b.id]);
  // The travel party: one row per traveller (the booker may not travel; then no row is the booker).
  const on = b.segments[0]?.departure ?? b.createdAt;
  const tid = (t: Traveller) => `${b.id}-${t.id}`;
  for (const [i, t] of b.travellers.entries()) {
    await q.query(
      `insert into traveller (id, basket_id, position, is_booker, companion_id, first_name, last_name, birth_date, type, travel_card, osdm_passenger_ref)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (id) do update set position = excluded.position, is_booker = excluded.is_booker, companion_id = excluded.companion_id,
         first_name = excluded.first_name, last_name = excluded.last_name, birth_date = excluded.birth_date, type = excluded.type, travel_card = excluded.travel_card`,
      [tid(t), b.id, i + 1000, isBooker(b, t), t.companionId ?? null, t.firstName, t.lastName, t.birthDate, travellerType(t, on), cardCode(t.card), t.id],
    );
  }
  // positions are unique per basket: park them high, then number from 0
  for (const [i, t] of b.travellers.entries()) await q.query('update traveller set position = $1 where id = $2', [i, tid(t)]);
  await q.query(`delete from traveller where basket_id = $1 and not (id = any($2)) and id not in (select traveller_id from ticket where traveller_id is not null)`, [b.id, b.travellers.map(tid)]);
  for (const s of b.segments) {
    // price_chf: the traveller's share of this item, from the offer's admission parts (the admin refunds one traveller with it).
    const share = s.offer?.perTraveller;
    // reduction: what the gateway applies (SBB cards on trains; on rides only the operator's pass or card, shown with its number).
    const od = s.kind === 'ondemand';
    const travellers = b.travellers.map((t) => ({ traveller_id: tid(t), type: travellerType(t, on), reduction: od ? (t.pass?.kind ?? null) : s.kind === 'pass' && !s.product ? null : cardCode(t.card), ...(od && t.pass ? { pass: t.pass } : {}), ...(share && share[t.id] !== undefined ? { price_chf: chf(share[t.id]!) } : {}) }));
    await q.query(
      `insert into basket_item (id, basket_id, kind, operator, gateway, offer_id, offer_expires_at, zone, from_name, to_name, departure, requested_time, proposed_time, travellers, price_chf)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        `${b.id}-${s.id}`,
        b.id,
        s.kind,
        operatorOf(s),
        s.gateway,
        s.offer?.offerId ?? null,
        s.offer?.until ?? null,
        s.zone ?? null,
        s.from.name,
        s.to.name,
        s.departure,
        s.kind === 'ondemand' ? s.requested ?? s.departure : null,
        s.window?.start ?? null,
        JSON.stringify(travellers),
        chf(s.offer?.price.amount ?? 0),
      ],
    );
  }
  if (!b.orderNo || !b.payment) return;
  const orderId = orderRowId(b.id);
  await q.query(
    `insert into orders (id, number, basket_id, customer_id, stripe_checkout_session_id, stripe_payment_intent_id, total_chf, status, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (id) do update set stripe_payment_intent_id = excluded.stripe_payment_intent_id, status = excluded.status`,
    [orderId, b.orderNo, b.id, cust, b.payment.sessionId, b.payment.paymentIntent ?? null, chf(b.payment.amount.amount), orderStatus(b), b.updatedAt],
  );
  for (const s of b.segments) {
    if (!s.booking) continue;
    const bookingId = bookingRowId(b.id, s.id);
    const st = s.booking.status === 'held' ? 'provisional' : s.booking.status === 'confirmed' ? (s.tickets?.length ? 'fulfilled' : 'confirmed') : 'cancelled';
    await q.query(
      `insert into booking (id, order_id, basket_id, operator, gateway, gateway_booking_id, prebooking_expires_at, status, amount_chf, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (id) do update set gateway_booking_id = excluded.gateway_booking_id, prebooking_expires_at = excluded.prebooking_expires_at, status = excluded.status`,
      [bookingId, orderId, b.id, operatorOf(s), s.gateway, s.booking.id, s.booking.holdUntil ?? null, st, chf(s.offer?.price.amount ?? 0), b.updatedAt],
    );
    for (const [n, k] of (s.tickets ?? []).entries()) {
      // One ticket per traveller; a ticket without passengerRef covers everyone.
      const who = k.passengerRef ? b.travellers.find((t) => t.id === k.passengerRef) : undefined;
      const qr = k.barcode ?? k.documents.find((d) => !isPdf(d.format) && d.content && !/^image\//.test(d.format))?.content ?? k.controlNumber ?? k.fulfillmentId;
      const pdf = k.documents.find((d) => isPdf(d.format) && (d.content || d.downloadLink)) ? `/api/baskets/${b.id}/segments/${s.id}/tickets/${n}/ticket.pdf` : null;
      const names = (who ? [who] : b.travellers).map((t) => `${t.firstName} ${t.lastName}`).join(', ');
      // An operator cancel (from the provider's Perron) is kept with its reason and what is owed until support pays it back.
      const op = k.status === 'cancelled' && k.cancelledBy === 'operator';
      await q.query(
        `insert into ticket (id, booking_id, traveller_id, traveller, qr_payload, pdf_url, issued_at, status, cancelled_by, cancel_reason, cancelled_at, refund_pending_chf)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         on conflict (id) do update set status = case when excluded.status = 'cancelled' then 'cancelled' else ticket.status end,
           cancelled_by = coalesce(ticket.cancelled_by, excluded.cancelled_by), cancel_reason = coalesce(ticket.cancel_reason, excluded.cancel_reason),
           cancelled_at = coalesce(ticket.cancelled_at, excluded.cancelled_at),
           refund_pending_chf = case when exists (select 1 from refund r where r.ticket_id = ticket.id) then 0 else excluded.refund_pending_chf end`,
        [ticketRowId(k.fulfillmentId), bookingId, who ? tid(who) : null, names, qr, pdf, b.updatedAt, k.refunded || op || s.booking.status === 'refunded' ? 'cancelled' : 'valid', op ? 'operator' : null, op ? (k.cancelReason ?? null) : null, op ? (k.statusAt ?? b.updatedAt) : null, op && k.refundPending ? chf(k.refundPending.amount) : 0],
      );
    }
    // Refund rows were reserved by claimRefunds; the confirmed amount and Stripe's refund id are written here.
    const rows: { id: string; offerId: string; amount: number; stripe?: string; ticket: string | null }[] = [];
    if (s.refund?.status === 'confirmed') rows.push({ id: `RF-${s.refund.offerId}`, offerId: s.refund.offerId, amount: s.refund.amount.amount, ...(s.refund.stripeRefundId ? { stripe: s.refund.stripeRefundId } : {}), ticket: null });
    for (const r of b.travellerRefunds ?? []) {
      if (r.status !== 'confirmed') continue;
      for (const p of r.parts) if (p.segId === s.id && p.accepted) rows.push({ id: `RF-${p.offerId}`, offerId: p.offerId, amount: p.accepted.amount, ...(r.stripeRefundId ? { stripe: r.stripeRefundId } : {}), ticket: ticketRowId(p.fulfillmentId) });
    }
    // Paid back after an operator cancel: the row claimOperatorRefund reserved gets Stripe's refund id.
    for (const r of b.operatorRefunds ?? []) {
      if (r.segId !== s.id || !r.stripeRefundId) continue;
      await q.query('update refund set stripe_refund_id = $1 where id = $2 and stripe_refund_id is null', [r.stripeRefundId, `RF-OP-${r.fulfillmentId}`]);
    }
    for (const r of rows) {
      await q.query(
        `insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, osdm_refund_offer_id, stripe_refund_id, created_by, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         on conflict (id) do update set amount_chf = excluded.amount_chf, stripe_refund_id = coalesce(excluded.stripe_refund_id, refund.stripe_refund_id)`,
        [r.id, orderId, bookingId, r.ticket, chf(r.amount), r.ticket ? 'customer: traveller not travelling' : 'customer', r.offerId, r.stripe ?? null, 'customer', b.updatedAt],
      );
    }
  }
}

const cents = (x: number | string) => Math.round(Number(x) * 100);

/** The admin's card codes (plaza-db 8f7506ad): GA, half_fare, junior. */
const cardCode = (c: Traveller['card']) => (c === 'none' ? null : c === 'ga' ? 'GA' : c === 'junior' ? 'junior' : 'half_fare');
const travellerType = (t: Traveller, on: string) => {
  const a = ageOn(t.birthDate, on);
  return a < 6 ? 'infant' : a < 16 ? 'child' : 'adult';
};
const same = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
/**
 * The OSDM purchaser. Its name is required there, but a guest gives only e-mail and phone:
 * then the first adult traveller (else the first traveller) stands in for the name.
 * The customer row takes the same name, never the e-mail (operators see names, not contacts).
 */
export function purchaser(b: Basket): Partial<Customer> {
  const c = b.customer ?? ({} as Partial<Customer>);
  if (c.firstName && c.lastName) return c;
  const day = b.segments[0]?.departure ?? new Date().toISOString();
  const who = b.travellers.find((t) => ageOn(t.birthDate, day) >= 16) ?? b.travellers[0];
  return who ? { ...c, firstName: who.firstName, lastName: who.lastName } : c;
}
const nameOf = (c: Partial<Customer>) => `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || null;

function isBooker(b: Basket, t: Traveller): boolean {
  const c = b.customer;
  return !!c && same(c.firstName, t.firstName) && same(c.lastName, t.lastName) && (!c.birthDate || c.birthDate === t.birthDate);
}

export function ageOn(birth: string, on: string): number {
  const b = new Date(`${birth}T00:00:00Z`);
  const d = new Date(on);
  let age = d.getUTCFullYear() - b.getUTCFullYear();
  const m = d.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && d.getUTCDate() < b.getUTCDate())) age -= 1;
  return age;
}

async function readLedger(q: Queryable, basketId: string, o: { id: string; total_chf: number }): Promise<Ledger> {
  const refunds = (await q.query<{ booking_id: string | null; ticket_id: string | null; amount_chf: number; created_by: string | null }>(
    'select booking_id, ticket_id, amount_chf, created_by from refund where order_id = $1', [o.id])).rows;
  const tickets = (await q.query<{ id: string; booking_id: string; status: string; cancelled_by: string | null; refund_pending_chf: number | string | null }>(
    `select k.id, k.booking_id, k.status, k.cancelled_by, k.refund_pending_chf from ticket k join booking b on b.id = k.booking_id where b.order_id = $1`, [o.id])).rows;
  const prefix = `BK-${basketId}-`;
  const bySegment: Record<string, number> = {};
  for (const r of refunds) if (r.booking_id?.startsWith(prefix)) bySegment[r.booking_id.slice(prefix.length)] = (bySegment[r.booking_id.slice(prefix.length)] ?? 0) + cents(r.amount_chf);
  const cancelled: Ledger['cancelled'] = {};
  for (const k of tickets) {
    if (k.status !== 'cancelled') continue;
    // The ticket's own refund rows, else the booking's (a whole booking refunded or cancelled in the admin).
    const own = refunds.filter((r) => r.ticket_id === k.id);
    const rows = own.length ? own : refunds.filter((r) => r.booking_id === k.booking_id && !r.ticket_id);
    const by = k.cancelled_by === 'operator' ? 'operator' : rows.length && rows.every((r) => r.created_by === 'customer') ? 'customer' : 'support';
    const pending = cents(k.refund_pending_chf ?? 0);
    cancelled[k.id.replace(/^T-/, '')] = { by, ...(own.length ? { amount: own.reduce((t, r) => t + cents(r.amount_chf), 0) } : {}), ...(pending > 0 ? { pending } : {}) };
  }
  return { total: cents(o.total_chf), refunded: refunds.reduce((t, r) => t + cents(r.amount_chf), 0), bySegment, cancelled };
}

export async function dbStore(db: SqlClient): Promise<Store> {
  await migrate(db);
  await db.query(SHOP_MIGRATION.sql);
  return {
    async getBasket(id) {
      const r = await db.query<{ state: Basket | string | null }>('select state from basket where id = $1', [id]);
      const s = r.rows[0]?.state;
      if (!s) return null;
      return typeof s === 'string' ? (JSON.parse(s) as Basket) : s;
    },
    saveBasket: (b) => db.tx((q) => writeRows(q, b)),
    async heldUntilBefore(before) {
      const r = await db.query<{ state: Basket | string }>(
        `select state from basket where state is not null and status in ('open','checkout') and hold_expires_at is not null and hold_expires_at < $1`,
        [before],
      );
      return r.rows.map((x) => (typeof x.state === 'string' ? JSON.parse(x.state) : x.state) as Basket);
    },
    async nextOrderNo(year) {
      // The highest number so far, not a count: seeded or deleted orders leave no gap to reuse.
      const r = await db.query<{ n: number }>(`select coalesce(max(split_part(number, '-', 3)::int), 0)::int as n from orders where number ~ $1`, [`^P-${year}-[0-9]+$`]);
      return `P-${year}-${String((r.rows[0]?.n ?? 0) + 1).padStart(6, '0')}`;
    },
    async addEvent(e) {
      await db.query(
        `insert into event (basket_id, order_id, source, direction, type, status, duration_ms, payload, ts) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          e.basketId ?? null,
          null,
          SOURCE[e.source],
          e.direction,
          e.type,
          e.outcome ?? (e.status && e.status >= 400 ? 'error' : 'ok'),
          e.ms ?? null,
          JSON.stringify({ id: e.id, summary: e.summary, method: e.method, path: e.path, http: e.status, source: e.source, body: e.payload }),
          e.ts,
        ],
      );
    },
    async events(basketId) {
      const r = await db.query<{ source: string; direction: string; type: string; duration_ms: number | null; payload: Record<string, unknown>; ts: Date }>(
        'select source, direction, type, duration_ms, payload, ts from event where basket_id = $1 order by id',
        [basketId],
      );
      return r.rows.map((x) => {
        const p = (typeof x.payload === 'string' ? JSON.parse(x.payload) : x.payload) as Record<string, unknown>;
        return {
          id: String(p.id ?? ''),
          ts: new Date(x.ts).toISOString(),
          basketId,
          source: (p.source as PlazaEvent['source']) ?? BACK[x.source] ?? 'plaza',
          type: x.type,
          direction: x.direction as PlazaEvent['direction'],
          summary: String(p.summary ?? x.type),
          ...(p.method ? { method: String(p.method) } : {}),
          ...(p.path ? { path: String(p.path) } : {}),
          ...(typeof p.http === 'number' ? { status: p.http } : {}),
          ...(x.duration_ms != null ? { ms: x.duration_ms } : {}),
        };
      });
    },
    async companions(c) {
      if (!c.sub) return [];
      const r = await db.query<{ id: string; first_name: string; last_name: string; birth_date: Date | string; travel_card: string | null }>(
        'select id, first_name, last_name, birth_date, travel_card from companion where customer_id = any($1) and anonymised_at is null order by created_at',
        [[customerId(c), oldCustomerId(c)]],
      );
      return r.rows.map((x) => ({
        id: x.id,
        firstName: x.first_name,
        lastName: x.last_name,
        birthDate: typeof x.birth_date === 'string' ? x.birth_date.slice(0, 10) : new Date(x.birth_date).toISOString().slice(0, 10),
        card: x.travel_card === 'GA' ? 'ga' : x.travel_card === 'junior' ? 'junior' : x.travel_card === 'half_fare' ? 'half-fare' : 'none',
      }));
    },
    async saveCompanions(b) {
      if (!b.customer?.sub) return;
      const cust = customerId(b.customer);
      for (const t of b.travellers) {
        if (isBooker(b, t)) continue;
        const id = t.companionId ?? `CP-${createHash('sha1').update(`${cust}|${t.firstName.toLowerCase()}|${t.lastName.toLowerCase()}|${t.birthDate}`).digest('hex').slice(0, 12)}`;
        await db.query(
          `insert into companion (id, customer_id, first_name, last_name, birth_date, travel_card) values ($1,$2,$3,$4,$5,$6)
           on conflict (id) do update set travel_card = excluded.travel_card`,
          [id, cust, t.firstName, t.lastName, t.birthDate, cardCode(t.card)],
        );
        await db.query('update traveller set companion_id = $1 where id = $2', [id, `${b.id}-${t.id}`]);
        t.companionId = id;
      }
    },
    async ordersOf(c) {
      if (!c.sub) return [];
      const r = await db.query<{ state: Basket | string }>(
        `select b.state from basket b join orders o on o.basket_id = b.id where b.customer_id = any($1) and b.state is not null order by o.created_at desc limit 50`,
        [[customerId(c), oldCustomerId(c)]],
      );
      return r.rows.map((x) => (typeof x.state === 'string' ? (JSON.parse(x.state) as Basket) : x.state));
    },
    async ledger(basketId) {
      const o = (await db.query<{ id: string; total_chf: number }>('select id, total_chf from orders where basket_id = $1', [basketId])).rows[0];
      if (!o) return null;
      return readLedger(db, basketId, o);
    },
    async claimRefunds(basketId, claims) {
      await db.tx(async (q) => {
        const o = (await q.query<{ id: string; total_chf: number }>('select id, total_chf from orders where basket_id = $1 for update', [basketId])).rows[0];
        if (!o) throw new RefundRefused('no_order', 'there is no paid order to refund');
        const l = await readLedger(q, basketId, o);
        let sum = 0;
        const taken: Record<string, number> = {};
        for (const c of claims) {
          if (c.amount < 0) throw new RefundRefused('bad_amount', 'a refund cannot be negative');
          if (c.amount > c.max) throw new RefundRefused('over_refund', `the refund (CHF ${chf(c.amount).toFixed(2)}) is more than was paid for it (CHF ${chf(c.max).toFixed(2)})`);
          const gone = c.fulfillmentIds.find((f) => l.cancelled[f]);
          if (gone) {
            const by = l.cancelled[gone]!.by;
            throw new RefundRefused(by === 'operator' ? 'cancelled_by_operator' : 'already_refunded', by === 'operator' ? 'the operator cancelled this ticket: Plaza support pays it back in full' : by === 'support' ? 'Plaza support already refunded this ticket' : 'this ticket was already refunded');
          }
          const bk = (await q.query<{ amount_chf: number }>('select amount_chf from booking where id = $1', [bookingRowId(basketId, c.segId)])).rows[0];
          if (!bk) throw new RefundRefused('no_booking', 'no such booking on this order');
          const left = cents(bk.amount_chf) - (l.bySegment[c.segId] ?? 0) - (taken[c.segId] ?? 0);
          if (c.amount > left) throw new RefundRefused('over_refund', `only CHF ${chf(Math.max(0, left)).toFixed(2)} is left to refund on this booking`);
          taken[c.segId] = (taken[c.segId] ?? 0) + c.amount;
          sum += c.amount;
        }
        if (l.refunded + sum > l.total) throw new RefundRefused('over_refund', `only CHF ${chf(Math.max(0, l.total - l.refunded)).toFixed(2)} is left to refund on this order`);
        for (const c of claims) {
          const one = c.fulfillmentIds.length === 1 ? ticketRowId(c.fulfillmentIds[0]!) : null;
          await q.query(
            `insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, osdm_refund_offer_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,'customer')`,
            [c.id, o.id, bookingRowId(basketId, c.segId), one, chf(c.amount), c.reason, c.id.replace(/^RF-/, '')],
          );
          for (const f of c.fulfillmentIds) await q.query(`update ticket set status = 'cancelled' where id = $1`, [ticketRowId(f)]);
        }
      });
    },
    async dropClaims(_basketId, claims) {
      if (!claims.length) return;
      await db.tx(async (q) => {
        for (const c of claims) {
          await q.query('delete from refund where id = $1 and stripe_refund_id is null', [c.id]);
          for (const f of c.fulfillmentIds) await q.query(`update ticket set status = 'valid' where id = $1 and not exists (select 1 from refund where ticket_id = $1)`, [ticketRowId(f)]);
        }
      });
    },
    async claimOperatorRefund(basketId, c) {
      await db.tx(async (q) => {
        const o = (await q.query<{ id: string; total_chf: number }>('select id, total_chf from orders where basket_id = $1 for update', [basketId])).rows[0];
        if (!o) throw new RefundRefused('no_order', 'there is no paid order to refund');
        const k = (await q.query<{ cancelled_by: string | null; status: string }>('select cancelled_by, status from ticket where id = $1', [ticketRowId(c.fulfillmentId)])).rows[0];
        if (!k || k.status !== 'cancelled' || k.cancelled_by !== 'operator') throw new RefundRefused('not_pending', 'this ticket was not cancelled by the operator');
        if ((await q.query('select 1 from refund where ticket_id = $1', [ticketRowId(c.fulfillmentId)])).rows.length) throw new RefundRefused('already_refunded', 'this ticket was already paid back');
        const l = await readLedger(q, basketId, o);
        const bk = (await q.query<{ amount_chf: number }>('select amount_chf from booking where id = $1', [bookingRowId(basketId, c.segId)])).rows[0];
        if (!bk) throw new RefundRefused('no_booking', 'no such booking on this order');
        const left = cents(bk.amount_chf) - (l.bySegment[c.segId] ?? 0);
        if (c.amount > left) throw new RefundRefused('over_refund', `only CHF ${chf(Math.max(0, left)).toFixed(2)} is left to refund on this booking`);
        if (l.refunded + c.amount > l.total) throw new RefundRefused('over_refund', `only CHF ${chf(Math.max(0, l.total - l.refunded)).toFixed(2)} is left to refund on this order`);
        await q.query(
          `insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
          [c.id, o.id, bookingRowId(basketId, c.segId), ticketRowId(c.fulfillmentId), chf(c.amount), c.reason, c.staff],
        );
        await q.query('update ticket set refund_pending_chf = 0 where id = $1', [ticketRowId(c.fulfillmentId)]);
        const tot = (await q.query<{ t: number }>('select coalesce(sum(amount_chf),0) t from refund where order_id = $1', [o.id])).rows[0]!.t;
        await q.query('update orders set status = $1 where id = $2', [Number(tot) >= Number(o.total_chf) - 0.001 ? 'refunded' : 'partially_refunded', o.id]);
      });
    },
    async reset() {
      // Children before parents: a refund can name a ticket (005_ticket_refunds), a ticket its traveller.
      // One transaction, so a failure leaves the shop as it was rather than half emptied.
      await db.tx(async (q) => {
        for (const t of ['refund', 'ticket', 'booking', 'orders', 'basket_item', 'traveller', 'event', 'basket', 'companion', 'customer']) await q.query(`delete from ${t}`);
      });
    },
  };
}
