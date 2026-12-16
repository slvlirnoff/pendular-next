/**
 * Plaza's store on the shared Plaza database (@pareto/plaza-db). The basket's full working copy is
 * kept in basket.state (migration 003); every save also writes the rows the admin reads: customer,
 * basket, basket_item, orders, booking, ticket, refund. Events go to the event table.
 */
import { migrate, type Queryable, type SqlClient } from '@pareto/plaza-db';
import type { Basket, BasketStatus, Customer, PlazaEvent, Segment } from './domain/types.js';

export const SHOP_MIGRATION = {
  id: '003_shop_state',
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
  const travellers = b.travellers.map((t) => ({
    type: ageOn(t.birthDate, b.segments[0]?.departure ?? b.createdAt) < 16 ? 'child' : 'adult',
    reduction: t.card === 'none' ? null : t.card === 'ga' ? 'GA' : t.card === 'junior' ? 'junior' : 'half_fare',
  }));
  for (const s of b.segments) {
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
    const st = s.booking.status === 'held' ? 'provisional' : s.booking.status === 'confirmed' ? (s.ticket ? 'fulfilled' : 'confirmed') : 'cancelled';
    await q.query(
      `insert into booking (id, order_id, basket_id, operator, gateway, gateway_booking_id, prebooking_expires_at, status, amount_chf, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (id) do update set gateway_booking_id = excluded.gateway_booking_id, prebooking_expires_at = excluded.prebooking_expires_at, status = excluded.status`,
      [bookingId, orderId, b.id, operatorOf(s), s.gateway, s.booking.id, s.booking.holdUntil ?? null, st, chf(s.offer?.price.amount ?? 0), b.updatedAt],
    );
    if (s.ticket) {
      const qr = s.ticket.documents.find((d) => d.medium !== 'PDF' && d.format !== 'PDF')?.content ?? s.ticket.controlNumber ?? s.ticket.fulfillmentId;
      const pdf = s.ticket.documents.find((d) => d.format === 'PDF')?.downloadLink ?? null;
      const names = b.travellers.map((t) => `${t.firstName} ${t.lastName}`).join(', ');
      await q.query(
        `insert into ticket (id, booking_id, traveller, qr_payload, pdf_url, issued_at) values ($1,$2,$3,$4,$5,$6)
         on conflict (id) do nothing`,
        [`T-${s.ticket.fulfillmentId}`, bookingId, names, qr, pdf, b.updatedAt],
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
    async reset() {
      for (const t of ['ticket', 'refund', 'booking', 'orders', 'basket_item', 'event', 'basket', 'customer']) await db.query(`delete from ${t}`);
    },
  };
}
