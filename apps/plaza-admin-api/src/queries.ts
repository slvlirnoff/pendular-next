/**
 * The admin's reads. Every query takes a Scope: an operator sees only its own bookings, items and
 * revenue. Date ranges are whole days in Europe/Zurich, `from` and `to` included.
 */
import type { Queryable } from '@pareto/plaza-db';
import { passValid, type Pass } from '@pareto/schemas';

export interface Scope { operator: string | null }
export interface Range { from: string; to: string }

const TZ = `'Europe/Zurich'`;
/** `col` within [from, to] (dates, Zurich days). Pushes two params. */
function inRange(col: string, r: Range, p: unknown[]): string {
  p.push(r.from, r.to);
  return `${col} >= ($${p.length - 1}::date)::timestamp at time zone ${TZ} and ${col} < ($${p.length}::date + 1)::timestamp at time zone ${TZ}`;
}
const day = (col: string) => `to_char(${col} at time zone ${TZ}, 'YYYY-MM-DD')`;
const num = (v: unknown) => (v == null ? 0 : Number(v));

/**
 * An operator sees a customer by name only (rule of the PR 244 review): no e-mail, phone, SwissPass id
 * or cards, in lists, details and exports, and it cannot search or filter by them either.
 */
const NAME_ONLY = { email: null, phone: null, swisspass_uid: null, travel_cards: [] } as const;
const nameOnly = <T extends object>(s: Scope, row: T): T => (s.operator ? { ...row, ...NAME_ONLY } : row);

/** Pass kinds (shared pass schema) to the admin's card codes; other kinds keep their own name. */
const CARD_CODE: Record<string, string> = { ga: 'GA', 'half-fare': 'half_fare', junior: 'junior' };
/**
 * customer.travel_cards holds plain codes (seed, older rows: "GA", "half_fare") or, since the shop reads
 * cards from SwissPass, pass records ({ kind, status, ... }). The admin gets codes only, and only passes valid
 * at `at` (active and within their dates: the column is rewritten only at the next SwissPass sign-in).
 */
export function cardCodes(raw: unknown, at: Date = new Date()): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const c of raw) {
    if (typeof c === 'string') out.push(c);
    else if (c && typeof c === 'object' && typeof (c as { kind?: unknown }).kind === 'string') {
      const p = c as Pass;
      if (!passValid(p, at)) continue;
      out.push(CARD_CODE[p.kind] ?? p.kind);
    }
  }
  return [...new Set(out)];
}
const withCards = <T extends { travel_cards?: unknown }>(c: T): T => ({ ...c, travel_cards: cardCodes(c.travel_cards) });

/** Items the scope sees (all, or its operator's). */
function itemScope(s: Scope, p: unknown[], alias = 'i'): string {
  if (!s.operator) return 'true';
  p.push(s.operator);
  return `${alias}.operator = $${p.length}`;
}

export async function overview(q: Queryable, s: Scope, r: Range) {
  const p: unknown[] = [];
  const paid = await q.query<{ revenue: number; orders: number; items: number }>(
    `select coalesce(sum(i.price_chf),0) revenue, count(distinct b.id)::int orders, count(i.id)::int items
     from basket b join basket_item i on i.basket_id = b.id
     where b.status = 'paid' and ${inRange('b.paid_at', r, p)} and ${itemScope(s, p)}`, p);
  const p2: unknown[] = [];
  const created = await q.query<{ n: number }>(
    `select count(distinct b.id)::int n from basket b join basket_item i on i.basket_id = b.id where ${inRange('b.created_at', r, p2)} and ${itemScope(s, p2)}`, p2);
  const p3: unknown[] = [];
  const opJoin = s.operator ? 'join booking bk on bk.id = rf.booking_id' : '';
  const refunds = await q.query<{ amount: number; n: number }>(
    `select coalesce(sum(rf.amount_chf),0) amount, count(*)::int n from refund rf ${opJoin} where ${inRange('rf.created_at', r, p3)}${s.operator ? ` and bk.operator = $${p3.push(s.operator)}` : ''}`, p3);
  const p4: unknown[] = [];
  const byDay = await q.query<{ day: string; kind: string; revenue: number }>(
    `select ${day('b.paid_at')} as day, i.kind, sum(i.price_chf) revenue
     from basket b join basket_item i on i.basket_id = b.id
     where b.status = 'paid' and ${inRange('b.paid_at', r, p4)} and ${itemScope(s, p4)}
     group by 1, 2 order by 1`, p4);
  const days = new Map<string, { day: string; train: number; ondemand: number; pass: number }>();
  for (let d = new Date(`${r.from}T12:00:00Z`); d <= new Date(`${r.to}T12:00:00Z`); d = new Date(d.getTime() + 86400_000)) {
    const k = d.toISOString().slice(0, 10);
    days.set(k, { day: k, train: 0, ondemand: 0, pass: 0 });
  }
  for (const row of byDay.rows) {
    const d = days.get(row.day);
    if (d) d[row.kind as 'train'] = num(row.revenue);
  }
  const a = paid.rows[0]!;
  const createdN = created.rows[0]!.n;
  return {
    kpis: {
      revenue: num(a.revenue),
      paidOrders: a.orders,
      conversion: createdN ? a.orders / createdN : 0,
      avgBasket: a.orders ? num(a.revenue) / a.orders : 0,
      refunds: num(refunds.rows[0]!.amount),
      refundCount: refunds.rows[0]!.n,
      baskets: createdN,
    },
    revenueByDay: [...days.values()],
    feed: await events(q, s, { page: 1, pageSize: 20 }).then((x) => x.rows),
  };
}

export async function basketStats(q: Queryable, s: Scope, r: Range) {
  const p: unknown[] = [];
  const scoped = s.operator ? `and exists (select 1 from basket_item i where i.basket_id = b.id and ${itemScope(s, p)})` : '';
  const where = `${inRange('b.created_at', r, p)} ${scoped}`;
  const base = await q.query<{ source: string; status: string; checkout: boolean; extended: boolean; n: number }>(
    `select b.source, b.status, (b.checkout_at is not null or b.status in ('checkout','paid')) checkout, b.extended_count > 0 extended, count(*)::int n
     from basket b where ${where} group by 1,2,3,4`, p);
  const funnel = { created: 0, checkout: 0, paid: 0, abandoned: 0, expired: 0, open: 0, extended: 0 };
  const bySource = new Map<string, { source: string; created: number; checkout: number; paid: number }>();
  for (const x of base.rows) {
    funnel.created += x.n;
    if (x.checkout) funnel.checkout += x.n;
    if (x.extended) funnel.extended += x.n;
    if (x.status === 'paid') funnel.paid += x.n;
    if (x.status === 'abandoned') funnel.abandoned += x.n;
    if (x.status === 'expired') funnel.expired += x.n;
    if (x.status === 'open' || x.status === 'checkout') funnel.open += x.n;
    const src = bySource.get(x.source) ?? { source: x.source, created: 0, checkout: 0, paid: 0 };
    src.created += x.n;
    if (x.checkout) src.checkout += x.n;
    if (x.status === 'paid') src.paid += x.n;
    bySource.set(x.source, src);
  }
  const mix = await q.query<{ mix: string; n: number }>(
    `select case when bool_or(i.kind = 'train') and bool_or(i.kind = 'ondemand') then 'combined'
                 when bool_or(i.kind = 'train') then 'train' when bool_or(i.kind = 'pass') then 'pass' else 'ondemand' end mix, count(*)::int n
     from (select b.id from basket b where ${where}) b join basket_item i on i.basket_id = b.id group by b.id`, p);
  const mixCount = new Map<string, number>();
  for (const m of mix.rows) mixCount.set(m.mix, (mixCount.get(m.mix) ?? 0) + 1);
  const p2: unknown[] = [];
  const val = await q.query<{ avg_value: number; avg_items: number }>(
    `select avg(t.v) avg_value, avg(t.n) avg_items from (select b.id, sum(i.price_chf) v, count(*) n from basket b join basket_item i on i.basket_id = b.id
     where ${inRange('b.created_at', r, p2)} and ${itemScope(s, p2)} group by b.id) t`, p2);
  const p3: unknown[] = [];
  const routes = await q.query<{ from_name: string; to_name: string; kind: string; n: number; paid: number }>(
    `select i.from_name, i.to_name, i.kind, count(*)::int n, count(*) filter (where b.status = 'paid')::int paid
     from basket b join basket_item i on i.basket_id = b.id
     where ${inRange('b.created_at', r, p3)} and ${itemScope(s, p3)} and i.kind <> 'pass'
     group by 1,2,3 order by n desc limit 8`, p3);
  return {
    funnel,
    bySource: [...bySource.values()].sort((a, b) => b.created - a.created),
    mix: ['combined', 'train', 'ondemand', 'pass'].map((m) => ({ mix: m, n: mixCount.get(m) ?? 0 })),
    avgValue: num(val.rows[0]?.avg_value),
    avgItems: num(val.rows[0]?.avg_items),
    topRoutes: routes.rows,
  };
}

export interface ListArgs { page?: number; pageSize?: number; q?: string; status?: string; source?: string; operator?: string; kind?: string; range?: Range; customerId?: string }
const page = (a: ListArgs) => {
  const size = Math.min(Math.max(a.pageSize ?? 50, 1), 10_000);
  return { size, offset: (Math.max(a.page ?? 1, 1) - 1) * size };
};

export async function baskets(q: Queryable, s: Scope, a: ListArgs) {
  const p: unknown[] = [];
  const w: string[] = [];
  if (a.range) w.push(inRange('b.created_at', a.range, p));
  if (a.status) w.push(`b.status = $${p.push(a.status)}`);
  if (a.source) w.push(`b.source = $${p.push(a.source)}`);
  if (s.operator) w.push(`exists (select 1 from basket_item i where i.basket_id = b.id and i.operator = $${p.push(s.operator)})`);
  if (a.q) w.push(`(b.id ilike $${p.push(`%${a.q}%`)} or c.name ilike $${p.length}${s.operator ? '' : ` or c.email ilike $${p.length}`})`);
  const { size, offset } = page(a);
  const sql = `from basket b left join customer c on c.id = b.customer_id ${w.length ? `where ${w.join(' and ')}` : ''}`;
  const total = (await q.query<{ n: number }>(`select count(*)::int n ${sql}`, p)).rows[0]!.n;
  const rows = await q.query(
    `select b.id, b.created_at, b.status, b.source, b.partner_site, b.extended_count, b.hold_expires_at, b.checkout_at, b.paid_at, c.name customer, c.id customer_id,
      (select coalesce(sum(price_chf),0) from basket_item i where i.basket_id = b.id ${s.operator ? `and i.operator = $${p.push(s.operator)}` : ''}) value,
      (select string_agg(distinct kind, ', ') from basket_item i where i.basket_id = b.id) kinds,
      (select case when e.type = 'call' and e.payload->>'summary' <> '' then e.payload->>'summary' else e.type end from event e where e.basket_id = b.id order by ts desc, id desc limit 1) last_step,
      (select o.id from orders o where o.basket_id = b.id) order_id
     ${sql} order by b.created_at desc limit ${size} offset ${offset}`, p);
  return { total, rows: rows.rows };
}

export async function basketDetail(q: Queryable, s: Scope, id: string) {
  // Explicit columns: the shop's working copy (basket.state, both operators' offers) never leaves the API.
  const b = (await q.query(
    `select b.id, b.customer_id, b.source, b.partner_site, b.paths_payload, b.status, b.checkout_at, b.paid_at, b.hold_expires_at, b.extended_count, b.created_at, b.updated_at, c.name customer
     from basket b left join customer c on c.id = b.customer_id where b.id = $1`, [id])).rows[0];
  if (!b) return null;
  const items = (await q.query(`select * from basket_item where basket_id = $1 order by id`, [id])).rows as { operator: string }[];
  if (s.operator && !items.some((i) => i.operator === s.operator)) return null;
  const ev = (await q.query(`select * from event where basket_id = $1 order by ts, id`, [id])).rows as { source: string }[];
  const order = (await q.query(`select id, number from orders where basket_id = $1`, [id])).rows[0] ?? null;
  // An operator sees its own gateway's events and not the Paths trip (which shows the other operator's legs).
  return {
    basket: s.operator ? { ...b, paths_payload: null } : b,
    events: visibleEvents(s, ev as { source: string }[]),
    order,
    travellers: await party(q, id), items: s.operator ? items.filter((i) => i.operator === s.operator) : items,
  };
}

/** The other operator's gateway, whose events an operator does not see. */
export const hiddenSource = (s: Scope) => (s.operator === 'mybuxi' ? 'osdm_smapi' : s.operator === 'SBB' ? 'osdm_ondemand' : null);
/** Sources an operator never sees: the other gateway, and SwissPass, Stripe and staff actions (customer and payment ids). */
export const operatorHiddenSources = (s: Scope): string[] => (s.operator ? [hiddenSource(s)!, 'swisspass', 'stripe', 'admin'] : []);
/** Payment ids that shop events carry (refund_failed: paymentIntent), blanked anywhere in a payload for operators. */
const PAYMENT_KEYS = new Set(['paymentIntent', 'payment_intent', 'stripe_payment_intent_id', 'stripe_checkout_session_id', 'sessionId', 'checkoutSession']);
function scrubPayment(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrubPayment);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, PAYMENT_KEYS.has(k) ? null : scrubPayment(x)]));
  return v;
}
/** Events as the scope may see them: for an operator, none of the hidden sources and no payment ids. */
export function visibleEvents<T extends { source: string; payload?: unknown }>(s: Scope, rows: T[]): T[] {
  if (!s.operator) return rows;
  const hide = operatorHiddenSources(s);
  return rows.filter((e) => !hide.includes(e.source)).map((e) => ({ ...e, payload: scrubPayment(e.payload) }));
}

/** A basket's travel party, in the order the customer entered it. */
export async function party(q: Queryable, basketId: string) {
  return (await q.query(`select * from traveller where basket_id = $1 order by position`, [basketId])).rows;
}

export async function orders(q: Queryable, s: Scope, a: ListArgs) {
  const p: unknown[] = [];
  const w: string[] = [];
  if (a.range) w.push(inRange('o.created_at', a.range, p));
  // "refund_pending": an operator cancelled a ticket and the money has not gone back yet.
  if (a.status === 'refund_pending') w.push(`exists (select 1 from ticket k join booking bk on bk.id = k.booking_id where bk.order_id = o.id and k.refund_pending_chf > 0)`);
  else if (a.status) w.push(`o.status = $${p.push(a.status)}`);
  const op = s.operator ?? a.operator;
  if (op) w.push(`exists (select 1 from booking bk where bk.order_id = o.id and bk.operator = $${p.push(op)})`);
  if (a.kind) w.push(`exists (select 1 from basket_item i where i.basket_id = o.basket_id and i.kind = $${p.push(a.kind)})`);
  if (a.source) w.push(`b.source = $${p.push(a.source)}`);
  if (a.customerId) w.push(`o.customer_id = $${p.push(a.customerId)}`);
  // Support also finds an order by any traveller's name (a parent booked; the child calls).
  if (a.q) w.push(`(o.number ilike $${p.push(`%${a.q}%`)} or o.id ilike $${p.length} or c.name ilike $${p.length}
    ${s.operator ? '' : `or c.email ilike $${p.length} or o.stripe_payment_intent_id ilike $${p.length}`}
    or exists (select 1 from traveller t where t.basket_id = o.basket_id and concat_ws(' ', t.first_name, t.last_name) ilike $${p.length}))`);
  const { size, offset } = page(a);
  const sql = `from orders o join basket b on b.id = o.basket_id left join customer c on c.id = o.customer_id ${w.length ? `where ${w.join(' and ')}` : ''}`;
  const total = (await q.query<{ n: number }>(`select count(*)::int n ${sql}`, p)).rows[0]!.n;
  const opP = s.operator ? `and bk.operator = $${p.push(s.operator)}` : '';
  const rows = await q.query(
    `select o.id, o.number, o.created_at, o.status, b.source, c.name customer, c.id customer_id, ${s.operator ? 'null' : 'c.email'} email,
       (select coalesce(sum(bk.amount_chf),0) from booking bk where bk.order_id = o.id ${opP}) total_chf,
       (select count(*)::int from traveller t where t.basket_id = o.basket_id) travellers,
       (select coalesce(sum(k.refund_pending_chf),0) from ticket k join booking bk on bk.id = k.booking_id where bk.order_id = o.id ${opP}) refund_pending_chf,
       (select string_agg(i.kind, ', ' order by i.id) from basket_item i where i.basket_id = o.basket_id ${s.operator ? `and i.operator = $${p.length}` : ''}) items,
       (select json_agg(json_build_object('operator', bk.operator, 'status', case when bk.status <> 'cancelled' and exists (select 1 from ticket k where k.booking_id = bk.id) and not exists (select 1 from ticket k where k.booking_id = bk.id and (k.status <> 'cancelled' or k.cancelled_by is distinct from 'operator')) then 'cancelled' else bk.status end) order by bk.operator) from booking bk where bk.order_id = o.id ${s.operator ? `and bk.operator = $${p.length}` : ''}) bookings
     ${sql} order by o.created_at desc limit ${size} offset ${offset}`, p);
  return { total, rows: rows.rows };
}

export async function orderDetail(q: Queryable, s: Scope, id: string) {
  const o = (await q.query(`select o.*, b.source, b.partner_site, b.created_at basket_created_at, b.extended_count from orders o join basket b on b.id = o.basket_id where o.id = $1 or o.number = $1`, [id])).rows[0] as { id: string; basket_id: string; customer_id: string | null } | undefined;
  if (!o) return null;
  const bookings = (await q.query(`select * from booking where order_id = $1 order by operator`, [o.id])).rows as { id: string; operator: string }[];
  if (s.operator && !bookings.some((b) => b.operator === s.operator)) return null;
  const mine = s.operator ? bookings.filter((b) => b.operator === s.operator) : bookings;
  const ids = mine.map((b) => b.id);
  const customer = o.customer_id ? (await q.query(`select * from customer where id = $1`, [o.customer_id])).rows[0] : null;
  const items = (await q.query(`select * from basket_item where basket_id = $1 ${s.operator ? 'and operator = $2' : ''} order by id`, s.operator ? [o.basket_id, s.operator] : [o.basket_id])).rows;
  const tickets = ids.length ? (await q.query(`select * from ticket where booking_id = any($1) order by booking_id, id`, [ids])).rows : [];
  const refunds = (await q.query(`select * from refund where order_id = $1 order by created_at`, [o.id])).rows as { booking_id: string | null }[];
  const ev = (await q.query(`select * from event where basket_id = $1 or order_id = $2 order by ts, id`, [o.basket_id, o.id])).rows as { source: string }[];
  // An operator sees its own share of the order, no payment ids, and the customer's name only.
  const own = Math.round(mine.reduce((t, b) => t + Number((b as unknown as { amount_chf: number }).amount_chf), 0) * 100) / 100;
  const c = customer as { id: string; name: string | null } | null;
  return {
    order: s.operator ? { ...o, total_chf: own, stripe_payment_intent_id: null, stripe_checkout_session_id: null } : o,
    customer: s.operator && c ? { id: c.id, name: c.name, email: null, phone: null, swisspass_uid: null, travel_cards: [], anonymised_at: null, created_at: null } : customer && withCards(customer),
    travellers: await party(q, o.basket_id),
    items,
    bookings: mine,
    tickets,
    refunds: s.operator ? refunds.filter((r) => r.booking_id && ids.includes(r.booking_id)) : refunds,
    events: visibleEvents(s, ev),
  };
}

export async function customers(q: Queryable, s: Scope, a: ListArgs) {
  const p: unknown[] = [];
  const w: string[] = [];
  if (a.q) w.push(`(c.name ilike $${p.push(`%${a.q}%`)} or c.id ilike $${p.length}
    ${s.operator ? '' : `or c.email ilike $${p.length} or c.swisspass_uid ilike $${p.length}`}
    ${s.operator ? '' : `or exists (select 1 from companion cp where cp.customer_id = c.id and concat_ws(' ', cp.first_name, cp.last_name) ilike $${p.length})`})`);
  if (a.status === 'swisspass' && !s.operator) w.push('c.swisspass_uid is not null');
  if (a.status === 'guest' && !s.operator) w.push('c.swisspass_uid is null');
  if (s.operator) w.push(`exists (select 1 from orders o join booking bk on bk.order_id = o.id where o.customer_id = c.id and bk.operator = $${p.push(s.operator)})`);
  const { size, offset } = page(a);
  const sql = `from customer c ${w.length ? `where ${w.join(' and ')}` : ''}`;
  const total = (await q.query<{ n: number }>(`select count(*)::int n ${sql}`, p)).rows[0]!.n;
  const opP = s.operator ? `and bk.operator = $${p.push(s.operator)}` : '';
  const rows = await q.query(
    `select c.id, c.name, c.email, c.swisspass_uid, c.travel_cards, c.anonymised_at, c.created_at, t.orders, t.spent, t.last_order
     from (select c.* ${sql}) c
     left join lateral (select count(distinct o.id)::int orders, coalesce(sum(bk.amount_chf),0) spent, max(o.created_at) last_order
       from orders o join booking bk on bk.order_id = o.id where o.customer_id = c.id ${opP}) t on true
     order by t.last_order desc nulls last, c.created_at desc limit ${size} offset ${offset}`, p);
  return { total, rows: rows.rows.map((r) => nameOnly(s, withCards(r))) };
}

export async function customerDetail(q: Queryable, s: Scope, id: string) {
  const c = (await q.query(`select * from customer where id = $1`, [id])).rows[0];
  if (!c) return null;
  const rows = (await orders(q, s, { customerId: id, pageSize: 10_000 })).rows;
  if (s.operator && !rows.length) return null;
  // Saved companions are the customer's own data: not shown to operators.
  const companions = s.operator ? [] : (await q.query(`select * from companion where customer_id = $1 order by created_at, id`, [id])).rows;
  return { customer: nameOnly(s, withCards(c)), companions, orders: rows };
}

export async function rides(q: Queryable, s: Scope, r: Range) {
  if (s.operator && s.operator !== 'mybuxi') return { byHour: [], zones: [], noOffer: { total: 0, byReason: [] }, avgShiftMin: 0, shifted: 0, rides: 0, list: [] };
  const p: unknown[] = [];
  const base = `from basket_item i join basket b on b.id = i.basket_id where i.kind = 'ondemand' and b.status = 'paid' and ${inRange('i.departure', r, p)}`;
  const byHour = await q.query<{ dow: number; hour: number; n: number }>(
    `select extract(isodow from i.departure at time zone ${TZ})::int as dow, extract(hour from i.departure at time zone ${TZ})::int as hour, count(*)::int n ${base} group by 1,2`, p);
  // The shop writes the gateway's zone id (odv_31), older rows the service name: one line per zone, by its name.
  const zones = await q.query<{ zone: string; n: number; revenue: number }>(
    `select case when i.zone in ('odv_31', 'myBuxi-Gotthard') then 'mybuxi Gotthard' else coalesce(i.zone, '') end zone, count(*)::int n, sum(i.price_chf) revenue ${base} group by 1 order by 2 desc`, p);
  const shift = await q.query<{ avg: number; n: number; total: number }>(
    `select avg(abs(extract(epoch from (i.proposed_time - i.requested_time)) / 60)) filter (where i.proposed_time is not null) avg, count(*) filter (where i.proposed_time is not null)::int n, count(*)::int total ${base}`, p);
  const list = await q.query(
    `select i.id, i.basket_id, i.from_name, i.to_name, i.requested_time, i.proposed_time, i.departure, i.price_chf, jsonb_array_length(i.travellers) travellers, o.id order_id, o.number
     ${base.replace('where', 'left join orders o on o.basket_id = b.id where')} order by i.departure desc limit 50`, p);
  const p2: unknown[] = [];
  const noOffer = await q.query<{ reason: string; n: number }>(
    `select coalesce(payload->>'reason','unknown') reason, count(*)::int n from event where source = 'osdm_ondemand' and status = 'no_offer' and ${inRange('ts', r, p2)} group by 1 order by 2 desc`, p2);
  return {
    byHour: byHour.rows,
    zones: zones.rows,
    noOffer: { total: noOffer.rows.reduce((t, x) => t + x.n, 0), byReason: noOffer.rows },
    avgShiftMin: num(shift.rows[0]?.avg),
    shifted: shift.rows[0]?.n ?? 0,
    rides: shift.rows[0]?.total ?? 0,
    list: list.rows,
  };
}

export async function events(q: Queryable, s: Scope, a: ListArgs) {
  const p: unknown[] = [];
  const w: string[] = [];
  if (a.range) w.push(inRange('e.ts', a.range, p));
  if (a.source) w.push(`e.source = $${p.push(a.source)}`);
  if (a.status === 'failed') w.push(`e.status <> 'ok'`);
  else if (a.status) w.push(`e.status = $${p.push(a.status)}`);
  if (a.q) w.push(`(e.type ilike $${p.push(`%${a.q}%`)} or e.basket_id ilike $${p.length} or e.order_id ilike $${p.length})`);
  if (s.operator) {
    w.push(`e.source not in (${operatorHiddenSources(s).map((x) => `'${x}'`).join(',')})`);
    w.push(`(e.basket_id is null and e.source = '${s.operator === 'mybuxi' ? 'osdm_ondemand' : 'osdm_smapi'}' or exists (select 1 from basket_item i where i.basket_id = e.basket_id and i.operator = $${p.push(s.operator)}))`);
  }
  const { size, offset } = page(a);
  const sql = `from event e ${w.length ? `where ${w.join(' and ')}` : ''}`;
  const total = (await q.query<{ n: number }>(`select count(*)::int n ${sql}`, p)).rows[0]!.n;
  const rows = await q.query(`select e.*, (select o.number from orders o where o.id = e.order_id or o.basket_id = e.basket_id limit 1) order_number ${sql} order by e.ts desc, e.id desc limit ${size} offset ${offset}`, p);
  return { total, rows: visibleEvents(s, rows.rows as { source: string }[]) };
}

/** Reports: each is one or more tables. */
export async function report(q: Queryable, s: Scope, name: string, r: Range) {
  if (name === 'daily-sales') {
    const p: unknown[] = [];
    const rows = await q.query(
      `select ${day('b.paid_at')} as day, i.kind, b.source, count(distinct b.id)::int orders, sum(i.price_chf) revenue
       from basket b join basket_item i on i.basket_id = b.id where b.status = 'paid' and ${inRange('b.paid_at', r, p)} and ${itemScope(s, p)}
       group by 1,2,3 order by 1,2,3`, p);
    const p2: unknown[] = [];
    const refunds = await q.query<{ day: string; amount: number }>(
      `select ${day('rf.created_at')} as day, sum(rf.amount_chf) amount from refund rf left join booking bk on bk.id = rf.booking_id where ${inRange('rf.created_at', r, p2)} ${s.operator ? `and bk.operator = $${p2.push(s.operator)}` : ''} group by 1`, p2);
    const rf = new Map(refunds.rows.map((x) => [x.day, num(x.amount)]));
    return { rows: rows.rows, refundsByDay: [...rf.entries()].map(([d, amount]) => ({ day: d, amount })) };
  }
  if (name === 'settlement') {
    // Bookings count in the month the order was placed, refunds in the month they were made (a
    // per-traveller refund carries its booking too). Both are summed apart and joined: a month with only
    // refunds still shows, and no subquery reads an ungrouped outer column, which Postgres refuses
    // ("subquery uses ungrouped column o.created_at"; PGlite let it through, so the tests missed it).
    const p: unknown[] = [];
    const op = (col: string) => (s.operator ? `and ${col} = $${p.push(s.operator)}` : '');
    const month = (col: string) => `to_char(${col} at time zone ${TZ}, 'YYYY-MM')`;
    const rows = await q.query<{ month: string; operator: string; bookings: number; gross: unknown; refunds: unknown }>(
      `with g as (
         select ${month('o.created_at')} as month, bk.operator, count(*)::int bookings, sum(bk.amount_chf) gross
         from booking bk join orders o on o.id = bk.order_id where ${inRange('o.created_at', r, p)} ${op('bk.operator')} group by 1,2),
       rf as (
         select ${month('rf.created_at')} as month, bk.operator, sum(rf.amount_chf) refunds
         from refund rf join booking bk on bk.id = rf.booking_id where ${inRange('rf.created_at', r, p)} ${op('bk.operator')} group by 1,2)
       select coalesce(g.month, rf.month) as month, coalesce(g.operator, rf.operator) as operator,
         coalesce(g.bookings, 0)::int bookings, coalesce(g.gross, 0) gross, coalesce(rf.refunds, 0) refunds
       from g full join rf on rf.month = g.month and rf.operator = g.operator
       order by 1,2`, p);
    return { rows: rows.rows.map((x) => ({ ...x, gross: num(x.gross), refunds: num(x.refunds), due: num(x.gross) - num(x.refunds) })) };
  }
  if (name === 'funnel') {
    const p: unknown[] = [];
    const scoped = s.operator ? `and exists (select 1 from basket_item i where i.basket_id = b.id and i.operator = $${p.push(s.operator)})` : '';
    const rows = await q.query(
      `select to_char(date_trunc('week', b.created_at at time zone ${TZ}), 'YYYY-MM-DD') as week, b.source, count(*)::int created,
         count(*) filter (where b.checkout_at is not null or b.status in ('checkout','paid'))::int checkout,
         count(*) filter (where b.status = 'paid')::int paid, count(*) filter (where b.status = 'abandoned')::int abandoned,
         count(*) filter (where b.status = 'expired')::int expired, count(*) filter (where b.extended_count > 0)::int extended
       from basket b where ${inRange('b.created_at', r, p)} ${scoped} group by 1,2 order by 1,2`, p);
    return { rows: rows.rows.map((x) => ({ ...x, conversion: (x as { created: number }).created ? (x as { paid: number }).paid / (x as { created: number }).created : 0 })) };
  }
  if (name === 'utilisation') {
    const d = await rides(q, s, r);
    return { rows: d.byHour.map((x) => ({ ...x })), zones: d.zones, noOffer: d.noOffer.byReason };
  }
  return null;
}
export const REPORTS = ['daily-sales', 'settlement', 'funnel', 'utilisation'] as const;
