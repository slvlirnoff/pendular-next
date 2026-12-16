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
}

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
const customerId = (c: Customer) => (c.sub ? `C-sp-${c.sub}` : `C-mail-${c.email.toLowerCase()}`);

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
    await q.query(
      `insert into customer (id, swisspass_uid, name, email, phone) values ($1,$2,$3,$4,$5)
       on conflict (id) do update set name = excluded.name, email = excluded.email, phone = excluded.phone`,
      [cust, b.customer.sub ?? null, `${b.customer.firstName} ${b.customer.lastName}`.trim(), b.customer.email, b.customer.phone ?? null],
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
    const travellers = b.travellers.map((t) => ({ traveller_id: tid(t), type: travellerType(t, on), reduction: cardCode(t.card), ...(share && share[t.id] !== undefined ? { price_chf: chf(share[t.id]!) } : {}) }));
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
  const orderId = `O-${b.id}`;
  await q.query(
    `insert into orders (id, number, basket_id, customer_id, stripe_checkout_session_id, stripe_payment_intent_id, total_chf, status, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (id) do update set stripe_payment_intent_id = excluded.stripe_payment_intent_id, status = excluded.status`,
    [orderId, b.orderNo, b.id, cust, b.payment.sessionId, b.payment.paymentIntent ?? null, chf(b.payment.amount.amount), orderStatus(b), b.updatedAt],
  );
  for (const s of b.segments) {
    if (!s.booking) continue;
    const bookingId = `BK-${b.id}-${s.id}`;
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
      await q.query(
        `insert into ticket (id, booking_id, traveller_id, traveller, qr_payload, pdf_url, issued_at) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (id) do nothing`,
        [`T-${k.fulfillmentId}`, bookingId, who ? tid(who) : null, names, qr, pdf, b.updatedAt],
      );
    }
    if (s.refund?.status === 'confirmed') {
      await q.query(
        `insert into refund (id, order_id, booking_id, amount_chf, reason, osdm_refund_offer_id, stripe_refund_id, created_by, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing`,
        [`RF-${s.refund.offerId}`, orderId, bookingId, chf(s.refund.amount.amount), 'customer', s.refund.offerId, s.refund.stripeRefundId ?? null, 'customer', b.updatedAt],
      );
    }
  }
}

/** The admin's card codes (plaza-db 8f7506ad): GA, half_fare, junior. */
const cardCode = (c: Traveller['card']) => (c === 'none' ? null : c === 'ga' ? 'GA' : c === 'junior' ? 'junior' : 'half_fare');
const travellerType = (t: Traveller, on: string) => {
  const a = ageOn(t.birthDate, on);
  return a < 6 ? 'infant' : a < 16 ? 'child' : 'adult';
};
const same = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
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
      const r = await db.query<{ n: number }>(`select count(*)::int as n from orders where number like $1`, [`P-${year}-%`]);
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
        'select id, first_name, last_name, birth_date, travel_card from companion where customer_id = $1 and anonymised_at is null order by created_at',
        [customerId(c)],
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
        `select b.state from basket b join orders o on o.basket_id = b.id where b.customer_id = $1 and b.state is not null order by o.created_at desc limit 50`,
        [customerId(c)],
      );
      return r.rows.map((x) => (typeof x.state === 'string' ? (JSON.parse(x.state) as Basket) : x.state));
    },
    async reset() {
      for (const t of ['ticket', 'refund', 'booking', 'orders', 'basket_item', 'traveller', 'event', 'basket', 'companion', 'customer']) await db.query(`delete from ${t}`);
    },
  };
}
