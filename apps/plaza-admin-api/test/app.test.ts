import { beforeAll, describe, expect, it } from 'vitest';
import { migrate, pgliteClient, seedShop, type SqlClient } from '@pareto/plaza-db';
import { createApp, seedStaff } from '../src/app.js';

const NOW = new Date('2026-12-16T15:00:00Z');
let db: SqlClient;
let app: ReturnType<typeof createApp>;

async function login(email: string, password: string) {
  const r = await app.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email, password }), headers: { 'Content-Type': 'application/json' } });
  expect(r.status).toBe(200);
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
  return (path: string, init: RequestInit = {}) => app.request(`/admin/api${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), Cookie: cookie, 'Content-Type': 'application/json' } });
}

beforeAll(async () => {
  db = await pgliteClient();
  await migrate(db);
  await seedShop(db, { now: NOW });
  await seedStaff(db);
  app = createApp({ db, secret: 'x'.repeat(40), demo: true, now: () => NOW });
}, 60_000);

describe('plaza admin api', () => {
  it('refuses without a session and with a wrong password', async () => {
    expect((await app.request('/admin/api/overview')).status).toBe(401);
    const r = await app.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email: 'admin@plaza.demo', password: 'nope' }), headers: { 'Content-Type': 'application/json' } });
    expect(r.status).toBe(401);
  });

  it('overview and basket stats add up', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const range = '?from=2026-10-18&to=2026-12-16';
    const o = (await (await a(`/overview${range}`)).json()) as { kpis: { revenue: number; paidOrders: number; baskets: number }; revenueByDay: { train: number; ondemand: number; pass: number }[]; feed: unknown[] };
    expect(o.kpis.paidOrders).toBeGreaterThan(100);
    const byDay = o.revenueByDay.reduce((t, d) => t + d.train + d.ondemand + d.pass, 0);
    expect(Math.abs(byDay - o.kpis.revenue)).toBeLessThan(0.01);
    expect(o.revenueByDay).toHaveLength(60);
    expect(o.feed).toHaveLength(20);
    const s = (await (await a(`/baskets/stats${range}`)).json()) as { funnel: { created: number; checkout: number; paid: number; abandoned: number; expired: number; open: number } };
    const f = s.funnel;
    expect(f.paid + f.abandoned + f.expired + f.open).toBe(f.created);
    expect(f.checkout).toBeGreaterThanOrEqual(f.paid);
    expect(f.paid).toBe(o.kpis.paidOrders);
  });

  it('an operator sees only its own bookings', async () => {
    const m = await login('ops@mybuxi.demo', 'plaza-mybuxi');
    const list = (await (await m('/orders?pageSize=500')).json()) as { rows: { id: string; bookings: { operator: string }[] }[] };
    expect(list.rows.length).toBeGreaterThan(0);
    for (const r of list.rows) expect(r.bookings.every((b) => b.operator === 'mybuxi')).toBe(true);
    const d = (await (await m(`/orders/${list.rows[0]!.id}`)).json()) as { bookings: { operator: string }[]; events: { source: string }[] };
    expect(d.bookings.every((b) => b.operator === 'mybuxi')).toBe(true);
    expect(d.events.some((e) => e.source === 'osdm_smapi')).toBe(false);
    expect((await m('/settings/staff')).status).toBe(403);
    const sbbOnly = (await (await (await login('admin@plaza.demo', 'plaza-admin'))('/orders?pageSize=500&kind=train')).json()) as { rows: { id: string; bookings: { operator: string }[] }[] };
    const trainOnly = sbbOnly.rows.find((r) => r.bookings.every((b) => b.operator === 'SBB'))!;
    expect((await m(`/orders/${trainOnly.id}`)).status).toBe(404);
  });

  it('refunds with role limits, and the order status follows', async () => {
    const sup = await login('support@plaza.demo', 'plaza-support');
    const list = (await (await sup('/orders?status=paid&pageSize=500')).json()) as { rows: { id: string; total_chf: number }[] };
    const big = list.rows.find((r) => r.total_chf > 200);
    if (big) expect((await sup(`/orders/${big.id}/refund`, { method: 'POST', body: JSON.stringify({ reason: 'test' }) })).status).toBe(403);
    const small = list.rows.find((r) => r.total_chf > 10 && r.total_chf < 200)!;
    expect((await sup(`/orders/${small.id}/refund`, { method: 'POST', body: JSON.stringify({ amount: 5 }) })).status).toBe(400);
    const part = await sup(`/orders/${small.id}/refund`, { method: 'POST', body: JSON.stringify({ amount: 5, reason: 'Goodwill' }) });
    expect(part.status).toBe(200);
    expect(((await part.json()) as { order: { status: string } }).order.status).toBe('partially_refunded');
    const rest = await sup(`/orders/${small.id}/refund`, { method: 'POST', body: JSON.stringify({ reason: 'Trip cancelled' }) });
    const d = (await rest.json()) as { order: { status: string }; bookings: { status: string }[]; events: { type: string }[] };
    expect(d.order.status).toBe('refunded');
    expect(d.bookings.every((b) => b.status === 'cancelled')).toBe(true);
    expect(d.events.filter((e) => e.type === 'refund_issued').length).toBeGreaterThan(0);
    expect((await sup(`/orders/${small.id}/refund`, { method: 'POST', body: JSON.stringify({ reason: 'again' }) })).status).toBe(400);
  });

  it('exports csv, xlsx and pdf, and logs them', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const csv = await a('/orders?format=csv&from=2026-12-01&to=2026-12-16');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('Order;Created;')).toBe(true);
    expect(text).toMatch(/\d{2}\.\d{2}\.2026 \d{2}:\d{2}/);
    const de = await (await a('/orders?format=csv&lang=de&from=2026-12-01&to=2026-12-16')).text();
    expect(de.startsWith('Bestellung;Erstellt;')).toBe(true);
    const xlsx = new Uint8Array(await (await a('/reports/settlement?format=xlsx&from=2026-11-01&to=2026-11-30')).arrayBuffer());
    expect([xlsx[0], xlsx[1]]).toEqual([0x50, 0x4b]);
    const pdf = new Uint8Array(await (await a('/reports/daily-sales?format=pdf&from=2026-12-10&to=2026-12-16')).arrayBuffer());
    expect(String.fromCharCode(...pdf.slice(0, 4))).toBe('%PDF');
    const settle = (await (await a('/reports/settlement?from=2026-11-01&to=2026-11-30')).json()) as { rows: { operator: string; gross: number; refunds: number; due: number }[] };
    expect(settle.rows.map((r) => r.operator).sort()).toEqual(['SBB', 'mybuxi']);
    for (const r of settle.rows) expect(Math.abs(r.due - (r.gross - r.refunds))).toBeLessThan(0.01);
    const log = (await (await a('/settings/audit')).json()) as { action: string }[];
    expect(log.filter((x) => x.action === 'export').length).toBeGreaterThanOrEqual(4);
  });

  it('rides count shuttle searches with no offer', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const r = (await (await a('/rides?from=2026-10-18&to=2026-12-16')).json()) as { noOffer: { total: number }; rides: number; byHour: unknown[] };
    expect(r.noOffer.total).toBeGreaterThan(10);
    expect(r.rides).toBeGreaterThan(10);
    const sbb = await login('ops@sbb.demo', 'plaza-sbb');
    expect(((await (await sbb('/rides')).json()) as { rides: number }).rides).toBe(0);
  });

  it('stores partner faults without a hub', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const r = await a('/settings/faults', { method: 'PUT', body: JSON.stringify({ 'ondemand.shuttle_full': true, 'stripe.webhook_delay_s': 500 }) });
    const j = (await r.json()) as { pushed: string; faults: Record<string, unknown> };
    expect(j.pushed).toBe('not connected');
    expect(j.faults).toMatchObject({ 'ondemand.shuttle_full': true, 'stripe.webhook_delay_s': 120 });
  });

  it('pushes fault switches to the real mocks under their own names', async () => {
    const { startPartners } = await import('../../partners/test/helpers.js');
    const p = await startPartners(19400);
    try {
      const own = createApp({ db, secret: 'x'.repeat(40), demo: true, partners: { hub: p.url(0), token: 'unused', mocks: { ondemand: p.url(4), smapi: p.url(3), stripe: p.url(2) } } });
      const r0 = await own.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email: 'admin@plaza.demo', password: 'plaza-admin' }), headers: { 'Content-Type': 'application/json' } });
      const cookie = r0.headers.get('set-cookie')!.split(';')[0]!;
      const put = (body: unknown) => own.request('/admin/api/settings/faults', { method: 'PUT', body: JSON.stringify(body), headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
      const state = async (n: number) => Object.fromEntries(((await (await fetch(`${p.url(n)}/console/faults`)).json()) as { name: string; value: unknown }[]).map((f) => [f.name, f.value]));
      const j = (await (await put({ 'ondemand.shuttle_full': true, 'smapi.confirm_timeout': true, 'stripe.webhook_delay_s': 20 })).json()) as { pushed: string };
      expect(j.pushed).toBe('ondemand 200, smapi 200, stripe 200');
      expect((await state(4)).shuttle_full).toBe(true);
      expect((await state(3)).confirm_timeout).toBe(true);
      expect((await state(2)).webhook_delay_s).toBe(20);
      await put({ 'ondemand.shuttle_full': false, 'smapi.confirm_timeout': false, 'stripe.webhook_delay_s': 0 });
      expect((await state(4)).shuttle_full).toBe(false);
    } finally {
      await p.close();
    }
  });

  it('signs out', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    expect((await a('/logout', { method: 'POST' })).status).toBe(200);
    expect((await a('/me')).status).toBe(401);
  });

  it('keeps other operators data out of basket and order detail', async () => {
    const both = (await db.query<{ basket_id: string; order_id: string }>(
      `select o.basket_id, o.id order_id from orders o where (select count(distinct operator) from booking b where b.order_id = o.id) = 2 order by o.id limit 1`)).rows[0]!;
    const mb = await login('ops@mybuxi.demo', 'plaza-mybuxi');
    const bd = (await (await mb(`/baskets/${both.basket_id}`)).json()) as { basket: { paths_payload: unknown }; events: { source: string }[] };
    expect(bd.basket.paths_payload).toBeNull();
    expect(bd.events.some((e) => e.source === 'osdm_smapi')).toBe(false);
    // The shop's working copy (plaza-api adds basket.state) stays out of every answer.
    await db.query('alter table basket add column if not exists state jsonb');
    await db.query(`update basket set state = '{"offers":"SBB secret"}' where id = $1`, [both.basket_id]);
    for (const who of [mb, await login('admin@plaza.demo', 'plaza-admin')]) {
      const raw = await (await who(`/baskets/${both.basket_id}`)).text();
      expect(raw).not.toContain('SBB secret');
      expect(JSON.parse(raw).basket).not.toHaveProperty('state');
    }
    const od = (await (await mb(`/orders/${both.order_id}`)).json()) as { order: { total_chf: number; stripe_payment_intent_id: string | null }; bookings: { amount_chf: number }[]; customer: { email: string | null } | null };
    expect(od.order.total_chf).toBeCloseTo(od.bookings.reduce((t, b) => t + Number(b.amount_chf), 0), 2);
    expect(od.order.stripe_payment_intent_id).toBeNull();
    if (od.customer) expect(od.customer.email).toBeNull();
  });

  it('lists all of a customer\'s orders, old ones too', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const old = (await db.query<{ customer_id: string; n: number }>(
      `select customer_id, count(*)::int n from orders where customer_id is not null and created_at < (select created_at from orders order by created_at desc offset 200 limit 1)
       group by 1 order by 1 limit 1`)).rows[0]!;
    const all = (await db.query<{ n: number }>('select count(*)::int n from orders where customer_id = $1', [old.customer_id])).rows[0]!.n;
    const d = (await (await a(`/customers/${old.customer_id}`)).json()) as { orders: unknown[] };
    expect(d.orders.length).toBe(all);
  });

  it('refunds one traveller of a family (2 adults, 2 children) and keeps the others valid', async () => {
    const fam = (await db.query<{ id: string; basket_id: string }>(
      `select o.id, o.basket_id from orders o where o.status = 'paid'
         and (select count(*) from traveller t where t.basket_id = o.basket_id and t.type = 'adult') = 2
         and (select count(*) from traveller t where t.basket_id = o.basket_id and t.type = 'child') = 2
         and (select count(*) from traveller t where t.basket_id = o.basket_id) = 4
         and exists (select 1 from basket_item i, jsonb_array_elements(i.travellers) x, traveller t
                     where i.basket_id = o.basket_id and t.id = x->>'traveller_id' and t.type = 'child' and t.position = (select min(position) from traveller c where c.basket_id = o.basket_id and c.type = 'child') and (x->>'price_chf')::numeric > 0)
         order by o.id limit 1`)).rows[0]!;
    expect(fam).toBeTruthy();
    const child = (await db.query<{ id: string }>(`select id from traveller where basket_id = $1 and type = 'child' order by position limit 1`, [fam.basket_id])).rows[0]!;
    const share = (await db.query<{ s: number }>(`select sum((t->>'price_chf')::numeric) s from basket_item i, jsonb_array_elements(i.travellers) t where i.basket_id = $1 and t->>'traveller_id' = $2`, [fam.basket_id, child.id])).rows[0]!.s;
    const s = await login('support@plaza.demo', 'plaza-support');
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const refunded = async () => ((await (await a('/reports/settlement?from=2026-01-01&to=2027-12-31')).json()) as { rows: { refunds: number }[] }).rows.reduce((t, x) => t + x.refunds, 0);
    const before = await refunded();
    const r = await s(`/orders/${fam.id}/refund`, { method: 'POST', body: JSON.stringify({ travellerId: child.id, reason: 'My son cannot come' }) });
    expect(r.status).toBe(200);
    const d = (await r.json()) as { order: { status: string }; refunds: { amount_chf: number; ticket_id: string | null }[]; tickets: { traveller_id: string; status: string }[] };
    expect(d.order.status).toBe('partially_refunded');
    expect(d.refunds.reduce((t, x) => t + Number(x.amount_chf), 0)).toBeCloseTo(Number(share), 2);
    expect(d.refunds.every((x) => x.ticket_id)).toBe(true);
    for (const k of d.tickets) expect(k.status).toBe(k.traveller_id === child.id ? 'cancelled' : 'valid');
    // The settlement report counts the one traveller's refund against the operator.
    expect((await refunded()) - before).toBeCloseTo(Number(share), 2);
    // Same traveller again: nothing left to refund.
    expect((await s(`/orders/${fam.id}/refund`, { method: 'POST', body: JSON.stringify({ travellerId: child.id, reason: 'again' }) })).status).toBe(404);
  });

  it('cancels the ticket of a traveller who rode free, with no money back', async () => {
    const row = (await db.query<{ order_id: string; basket_id: string; traveller_id: string }>(
      `select o.id order_id, o.basket_id, x->>'traveller_id' traveller_id from orders o join basket_item i on i.basket_id = o.basket_id, jsonb_array_elements(i.travellers) x
        where o.status = 'paid' and i.kind = 'ondemand' and (x->>'price_chf')::numeric = 0
          and (select count(*) from basket_item j where j.basket_id = o.basket_id) = 1
          and exists (select 1 from ticket k join booking b on b.id = k.booking_id where b.order_id = o.id and k.traveller_id = x->>'traveller_id' and k.status = 'valid')
        order by o.id limit 1`)).rows[0]!;
    expect(row).toBeTruthy();
    const before = Number((await db.query<{ n: number }>('select count(*)::int n from refund where order_id = $1', [row.order_id])).rows[0]!.n);
    const s = await login('support@plaza.demo', 'plaza-support');
    const r = await s(`/orders/${row.order_id}/refund`, { method: 'POST', body: JSON.stringify({ travellerId: row.traveller_id, reason: 'Stays at the hotel' }) });
    expect(r.status).toBe(200);
    const d = (await r.json()) as { tickets: { traveller_id: string; status: string }[] };
    expect(d.tickets.find((k) => k.traveller_id === row.traveller_id)!.status).toBe('cancelled');
    expect(d.tickets.some((k) => k.traveller_id !== row.traveller_id && k.status === 'valid')).toBe(true);
    const after = Number((await db.query<{ n: number }>('select count(*)::int n from refund where order_id = $1', [row.order_id])).rows[0]!.n);
    expect(after).toBe(before);
  });

  it('never over-refunds when two refunds arrive at once', async () => {
    const o = (await db.query<{ id: string; total_chf: number }>(`select id, total_chf from orders where status = 'paid' and total_chf < 150 order by id desc limit 1`)).rows[0]!;
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const send = () => a(`/orders/${o.id}/refund`, { method: 'POST', body: JSON.stringify({ reason: 'Duplicate purchase' }) });
    const [x, y] = await Promise.all([send(), send()]);
    expect([x.status, y.status].sort()).toEqual([200, 400]);
    const tot = (await db.query<{ t: number }>('select coalesce(sum(amount_chf),0) t from refund where order_id = $1', [o.id])).rows[0]!.t;
    expect(Number(tot)).toBeCloseTo(Number(o.total_chf), 2);
  });

  it('shows travel parties, finds orders by traveller name and anonymises the whole party', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const fam = (await db.query<{ id: string; customer_id: string; basket_id: string; first_name: string; last_name: string }>(
      `select o.id, o.customer_id, o.basket_id, t.first_name, t.last_name from orders o join traveller t on t.basket_id = o.basket_id
       where t.companion_id is not null and o.customer_id is not null order by o.id limit 1`)).rows[0]!;
    const d = (await (await a(`/orders/${fam.id}`)).json()) as { travellers: { id: string }[]; tickets: { traveller_id: string }[] };
    expect(d.travellers.length).toBeGreaterThan(1);
    for (const tk of d.tickets) expect(d.travellers.map((t) => t.id)).toContain(tk.traveller_id);
    const found = (await (await a(`/orders?from=2026-10-01&to=2026-12-16&q=${encodeURIComponent(`${fam.first_name} ${fam.last_name}`)}`)).json()) as { rows: { id: string; travellers: number }[] };
    expect(found.rows.map((r) => r.id)).toContain(fam.id);
    const cu = (await (await a(`/customers/${fam.customer_id}`)).json()) as { companions: unknown[] };
    expect(cu.companions.length).toBeGreaterThan(0);
    const sbb = await login('ops@sbb.demo', 'plaza-sbb');
    const op = await sbb(`/customers/${fam.customer_id}`);
    if (op.status === 200) expect(((await op.json()) as { companions: unknown[] }).companions).toEqual([]);
    expect((await a(`/customers/${fam.customer_id}/anonymise`, { method: 'POST' })).status).toBe(200);
    const left = await db.query(`select 1 from traveller t join basket b on b.id = t.basket_id where b.customer_id = $1 and t.first_name is not null
      union all select 1 from companion where customer_id = $1 and first_name is not null`, [fam.customer_id]);
    expect(left.rows.length).toBe(0);
  });
});

describe('operator privacy', () => {
  it('an operator sees customers by name only, in lists, details, search and exports', async () => {
    const sbb = await login('ops@sbb.demo', 'plaza-sbb');
    const list = (await (await sbb('/customers?pageSize=500')).json()) as { rows: Record<string, unknown>[] };
    expect(list.rows.length).toBeGreaterThan(0);
    for (const r of list.rows) {
      expect(r.name).toBeTruthy();
      expect([r.email, r.phone, r.swisspass_uid]).toEqual([null, null, null]);
      expect(r.travel_cards).toEqual([]);
    }
    const id = list.rows[0]!.id as string;
    const d = (await (await sbb(`/customers/${id}`)).json()) as { customer: Record<string, unknown> };
    expect([d.customer.email, d.customer.phone, d.customer.swisspass_uid, d.customer.travel_cards]).toEqual([null, null, null, []]);
    // Not by search either: an e-mail the admin finds gives the operator nothing.
    const real = (await db.query<{ email: string }>(`select email from customer where id = $1`, [id])).rows[0]!.email;
    const a = await login('admin@plaza.demo', 'plaza-admin');
    expect(((await (await a(`/customers?q=${encodeURIComponent(real)}`)).json()) as { total: number }).total).toBeGreaterThan(0);
    expect(((await (await sbb(`/customers?q=${encodeURIComponent(real)}`)).json()) as { total: number }).total).toBe(0);
    expect(((await (await sbb(`/orders?q=${encodeURIComponent(real)}`)).json()) as { total: number }).total).toBe(0);
    const orders = (await (await sbb('/orders?pageSize=50')).json()) as { rows: { email: unknown }[] };
    for (const o of orders.rows) expect(o.email).toBeNull();
    const csv = await (await sbb('/customers?format=csv')).text();
    expect(csv).not.toContain('@');
    expect(csv.split('\n')[0]).not.toMatch(/mail|SwissPass/i);
    const adminCsv = await (await a('/customers?format=csv')).text();
    expect(adminCsv).toContain('@');
  });

  it('an operator gets no SwissPass, Stripe or staff events and no payment ids on order and basket pages', async () => {
    const sbb = await login('ops@sbb.demo', 'plaza-sbb');
    const list = (await (await sbb('/orders?pageSize=30')).json()) as { rows: { id: string }[] };
    expect(list.rows.length).toBeGreaterThan(0);
    // A shop event of the kind the live shop writes when a refund fails: its body names the payment intent.
    const first = (await db.query<{ id: string; basket_id: string }>(`select id, basket_id from orders where id = $1`, [list.rows[0]!.id])).rows[0]!;
    await db.query(`insert into event (basket_id, order_id, source, direction, type, status, payload) values ($1, $2, 'shop', 'internal', 'refund_failed', 'error', $3)`,
      [first.basket_id, first.id, JSON.stringify({ summary: 'refund failed', body: { amount: 10, paymentIntent: 'pi_probe_secret' } })]);
    for (const { id } of list.rows) {
      const o = (await db.query<{ basket_id: string; stripe_payment_intent_id: string | null; stripe_checkout_session_id: string | null; swisspass_uid: string | null }>(
        `select o.basket_id, o.stripe_payment_intent_id, o.stripe_checkout_session_id, c.swisspass_uid from orders o left join customer c on c.id = o.customer_id where o.id = $1`, [id])).rows[0]!;
      const secrets = [o.stripe_payment_intent_id, o.stripe_checkout_session_id, o.swisspass_uid, 'pi_probe_secret'].filter((x): x is string => !!x);
      for (const path of [`/orders/${id}`, `/baskets/${o.basket_id}`]) {
        const r = await sbb(path);
        if (r.status !== 200) continue;
        const body = await r.text();
        const d = JSON.parse(body) as { events: { source: string }[] };
        for (const e of d.events) expect(['swisspass', 'stripe', 'admin', 'osdm_ondemand']).not.toContain(e.source);
        for (const x of secrets) expect(body).not.toContain(x);
      }
    }
    for (const path of ['/events?pageSize=500', '/events?format=csv', '/overview?from=2026-10-01&to=2026-12-31']) {
      expect(await (await sbb(path)).text()).not.toContain('pi_probe_secret');
    }
    // Staff still see it.
    const a = await login('admin@plaza.demo', 'plaza-admin');
    expect(await (await a(`/orders/${first.id}`)).text()).toContain('pi_probe_secret');
  });
});

describe('travel cards', () => {
  it('shows SwissPass pass records as card codes, valid passes only', async () => {
    const pass = (kind: string, status = 'active', dates: { validFrom?: string; validUntil?: string } = {}) => ({ $type: 'ch.pathworkstech.travel.pass', issuer: { id: 'swisspass' }, kind, holder: { firstName: 'Anna', lastName: 'Muster' }, status, statusChangedAt: NOW.toISOString(), ...dates });
    await db.query(`insert into customer (id, name, email, travel_cards) values ('C-CARDS', 'Anna Muster', 'anna.cards@example.ch', $1)`,
      [JSON.stringify([pass('half-fare'), pass('mybuxi-week'), pass('ga', 'revoked'), pass('mybuxi-month', 'active', { validUntil: '2026-01-31T23:59:59Z' }), pass('junior', 'active', { validFrom: '2099-01-01T00:00:00Z' })])]);
    const a = await login('admin@plaza.demo', 'plaza-admin');
    const list = (await (await a('/customers?q=C-CARDS')).json()) as { rows: { id: string; travel_cards: unknown[] }[] };
    expect(list.rows.find((r) => r.id === 'C-CARDS')!.travel_cards).toEqual(['half_fare', 'mybuxi-week']);
    const d = (await (await a('/customers/C-CARDS')).json()) as { customer: { travel_cards: unknown[] } };
    expect(d.customer.travel_cards).toEqual(['half_fare', 'mybuxi-week']);
    const seeded = (await (await a('/customers?pageSize=50')).json()) as { rows: { travel_cards: unknown[] }[] };
    for (const r of seeded.rows) for (const c of r.travel_cards) expect(typeof c).toBe('string');
    // An SBB order, lent to this customer for the check and given back after.
    const sbbOrder = (await db.query<{ id: string; customer_id: string | null }>(
      `select o.id, o.customer_id from orders o where exists (select 1 from booking bk where bk.order_id = o.id and bk.operator = 'SBB') order by o.id limit 1`)).rows[0]!;
    await db.query(`update orders set customer_id = 'C-CARDS' where id = $1`, [sbbOrder.id]);
    const o = (await (await a(`/orders/${sbbOrder.id}`)).json()) as { customer: { travel_cards: unknown[] } };
    expect(o.customer.travel_cards).toEqual(['half_fare', 'mybuxi-week']);
    const op = (await (await (await login('ops@sbb.demo', 'plaza-sbb'))(`/orders/${sbbOrder.id}`)).json()) as { customer: { travel_cards: unknown[] } };
    expect(op.customer.travel_cards).toEqual([]);
    await db.query(`update orders set customer_id = $2 where id = $1`, [sbbOrder.id, sbbOrder.customer_id]);
  });
});

describe('demo tools: full reset', () => {
  it('asks the shop API with the token held here, then seeds the demo orders again; admin only', async () => {
    const own = await pgliteClient();
    await migrate(own);
    await seedShop(own, { now: NOW });
    await seedStaff(own);
    const seen: { url: string; token: string | null }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      seen.push({ url: String(url), token: new Headers(init?.headers).get('x-demo-admin') });
      // What the shop API's full reset does to the tables.
      for (const t of ['refund', 'ticket', 'booking', 'orders', 'basket_item', 'traveller', 'event', 'basket', 'companion', 'customer']) await own.query(`delete from ${t}`);
      return new Response(JSON.stringify({ ok: true, scope: 'all', partners: 'reset' }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const resetApp = createApp({ db: own, secret: 'x'.repeat(40), demo: true, plazaApi: 'http://shop.test', demoToken: 'tok', reseed: true, now: () => NOW });
      const as = async (email: string, password: string) => {
        const r = await resetApp.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email, password }), headers: { 'Content-Type': 'application/json' } });
        const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
        return (path: string) => resetApp.request(`/admin/api${path}`, { method: 'POST', headers: { Cookie: cookie } });
      };
      expect((await (await as('support@plaza.demo', 'plaza-support'))('/demo/reset')).status).toBe(403);
      const admin = await as('admin@plaza.demo', 'plaza-admin');
      const before = (await own.query<{ n: number }>('select count(*)::int n from orders')).rows[0]!.n;
      // Two at once: the second is refused while the first runs.
      const [r, r2] = await Promise.all([admin('/demo/reset'), admin('/demo/reset')]);
      expect(r2.status).toBe(409);
      expect(((await r2.json()) as { error: string }).error).toBe('in_progress');
      expect(r.status).toBe(200);
      const j = (await r.json()) as { partners: string; seeded: { orders: number } };
      expect(j.partners).toBe('reset');
      expect(seen).toEqual([{ url: 'http://shop.test/api/demo/reset', token: 'tok' }]);
      expect(before).toBeGreaterThan(100);
      expect(j.seeded.orders).toBeGreaterThan(100);
      expect((await own.query<{ n: number }>('select count(*)::int n from orders')).rows[0]!.n).toBe(j.seeded.orders);
      expect((await own.query<{ n: number }>("select count(*)::int n from audit_log where action = 'demo_reset'")).rows[0]!.n).toBe(1);
    } finally {
      globalThis.fetch = real;
    }
  }, 60_000);

  it('is off without the shop API or the token', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    expect((await a('/demo/reset', { method: 'POST' })).status).toBe(409);
  });
});

describe('operator cancel: refund pending', () => {
  it('lists the order as refund pending; support pays it back through the shop API', async () => {
    const own = await pgliteClient();
    await migrate(own);
    await seedShop(own, { now: NOW });
    await seedStaff(own);
    const k = (await own.query<{ id: string; order_id: string; basket_id: string }>(
      `select k.id, b.order_id, b.basket_id from ticket k join booking b on b.id = k.booking_id where b.operator = 'mybuxi' and k.status = 'valid' and b.order_id is not null order by k.id limit 1`)).rows[0]!;
    await own.query(`update ticket set status = 'cancelled', cancelled_by = 'operator', cancel_reason = 'passenger_hotline_cancel', cancelled_at = now(), refund_pending_chf = 8 where id = $1`, [k.id]);
    const seen: { url: string; token: string | null; staff: string }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      seen.push({ url: String(url), token: new Headers(init?.headers).get('x-backoffice-token'), staff: JSON.parse(String(init?.body)).staff });
      // What the shop API does: refund row, nothing pending.
      await own.query(`insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, stripe_refund_id, created_by) select 'RF-OP-x', b.order_id, b.id, k.id, 8, 'operator cancel', 're_x', 'support' from ticket k join booking b on b.id = k.booking_id where k.id = $1`, [k.id]);
      await own.query('update ticket set refund_pending_chf = 0 where id = $1', [k.id]);
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const a2 = createApp({ db: own, secret: 'x'.repeat(40), demo: true, plazaApi: 'http://shop.test', demoToken: 'tok', now: () => NOW });
      const as = async (email: string, password: string) => {
        const r = await a2.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email, password }), headers: { 'Content-Type': 'application/json' } });
        const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
        return (path: string, init: RequestInit = {}) => a2.request(`/admin/api${path}`, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
      };
      const sup = await as('support@plaza.demo', 'plaza-support');
      const list = (await (await sup('/orders?status=refund_pending')).json()) as { total: number; rows: { id: string; refund_pending_chf: number }[] };
      expect(list.total).toBe(1);
      expect(list.rows[0]!.id).toBe(k.order_id);
      expect(Number(list.rows[0]!.refund_pending_chf)).toBe(8);
      const ops = await as('ops@mybuxi.demo', 'plaza-mybuxi');
      expect((await ops(`/tickets/${k.id}/settle`, { method: 'POST' })).status).toBe(403);
      const r = await sup(`/tickets/${k.id}/settle`, { method: 'POST' });
      expect(r.status).toBe(200);
      const d = (await r.json()) as { tickets: { id: string; cancelled_by: string; refund_pending_chf: number }[] };
      const t = d.tickets.find((x) => x.id === k.id)!;
      expect(t.cancelled_by).toBe('operator');
      expect(Number(t.refund_pending_chf)).toBe(0);
      expect(seen).toEqual([{ url: `http://shop.test/api/backoffice/baskets/${encodeURIComponent(k.basket_id)}/tickets/${encodeURIComponent(k.id.replace(/^T-/, ''))}/settle`, token: 'tok', staff: expect.any(String) }]);
      expect((await sup(`/tickets/${k.id}/settle`, { method: 'POST' })).status).toBe(409);
      expect((await (await sup('/orders?status=refund_pending')).json() as { total: number }).total).toBe(0);
    } finally {
      globalThis.fetch = real;
    }
  }, 60_000);

  it('shows a booking the operator withdrew whole as cancelled, and keeps it out of a refund of the order', async () => {
    const own = await pgliteClient();
    await migrate(own);
    await seedShop(own, { now: NOW });
    await seedStaff(own);
    // A mybuxi booking whose tickets mybuxi all cancelled (a pass withdrawn in its portal).
    const b = (await own.query<{ id: string; order_id: string }>(
      `select b.id, b.order_id from booking b where b.operator = 'mybuxi' and b.status = 'fulfilled' and b.order_id is not null
         and not exists (select 1 from refund r where r.order_id = b.order_id) order by b.id limit 1`)).rows[0]!;
    await own.query(`update ticket set status = 'cancelled', cancelled_by = 'operator', cancelled_at = now(), refund_pending_chf = 1 where booking_id = $1`, [b.id]);
    const a2 = createApp({ db: own, secret: 'x'.repeat(40), demo: true, now: () => NOW });
    const r0 = await a2.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email: 'admin@plaza.demo', password: 'plaza-admin' }), headers: { 'Content-Type': 'application/json' } });
    const cookie = r0.headers.get('set-cookie')!.split(';')[0]!;
    const adm = (path: string, init: RequestInit = {}) => a2.request(`/admin/api${path}`, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
    const list = (await (await adm('/orders?status=refund_pending&pageSize=500')).json()) as { rows: { id: string; bookings: { operator: string; status: string }[] }[] };
    expect(list.rows.find((x) => x.id === b.order_id)!.bookings.find((x) => x.operator === 'mybuxi')!.status).toBe('cancelled');
    const r = await adm(`/orders/${b.order_id}/refund`, { method: 'POST', body: JSON.stringify({ bookingId: b.id, reason: 'test' }) });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toBe('operator_cancelled');
    expect((await own.query<{ n: number }>('select count(*)::int n from refund where booking_id = $1', [b.id])).rows[0]!.n).toBe(0);
  }, 60_000);

  it('a whole refund leaves out the share of a traveller the operator cancelled, owed or already paid back', async () => {
    const own = await pgliteClient();
    await migrate(own);
    await seedShop(own, { now: NOW });
    await seedStaff(own);
    // Two mybuxi family rides with three valid tickets or more and no refund yet.
    const rides = (await own.query<{ id: string; order_id: string; amount_chf: string }>(
      `select b.id, b.order_id, b.amount_chf from booking b where b.operator = 'mybuxi' and b.status = 'fulfilled' and b.order_id is not null and b.amount_chf > 10
         and (select count(*) from ticket k where k.booking_id = b.id and k.status = 'valid') >= 2
         and not exists (select 1 from refund r where r.order_id = b.order_id) order by b.id limit 2`)).rows;
    expect(rides.length).toBe(2);
    const [owed, paid] = rides as [typeof rides[0], typeof rides[0]];
    const first = async (b: string) => (await own.query<{ id: string }>('select id from ticket where booking_id = $1 order by id limit 1', [b])).rows[0]!.id;
    // One traveller cancelled by mybuxi: still owed on the first ride, paid back on the second.
    await own.query(`update ticket set status = 'cancelled', cancelled_by = 'operator', cancelled_at = now(), refund_pending_chf = 5 where id = $1`, [await first(owed.id)]);
    const k2 = await first(paid.id);
    await own.query(`update ticket set status = 'cancelled', cancelled_by = 'operator', cancelled_at = now(), refund_pending_chf = 0 where id = $1`, [k2]);
    await own.query(`insert into refund (id, order_id, booking_id, ticket_id, amount_chf, reason, stripe_refund_id, created_by) values ('RF-OP-t', $1, $2, $3, 5, 'operator cancel', 're_t', 'support')`, [paid.order_id, paid.id, k2]);
    const a2 = createApp({ db: own, secret: 'x'.repeat(40), demo: true, now: () => NOW });
    const r0 = await a2.request('/admin/api/login', { method: 'POST', body: JSON.stringify({ email: 'admin@plaza.demo', password: 'plaza-admin' }), headers: { 'Content-Type': 'application/json' } });
    const cookie = r0.headers.get('set-cookie')!.split(';')[0]!;
    const adm = (path: string, init: RequestInit = {}) => a2.request(`/admin/api${path}`, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
    for (const b of [owed, paid]) {
      const r = await adm(`/orders/${b.order_id}/refund`, { method: 'POST', body: JSON.stringify({ bookingId: b.id, reason: 'test' }) });
      expect(r.status).toBe(200);
      const total = (await own.query<{ t: string }>('select coalesce(sum(amount_chf),0) t from refund where booking_id = $1', [b.id])).rows[0]!.t;
      // Never more than the booking: the cancelled traveller's CHF 5 is not paid a second time.
      expect(Number(total)).toBeCloseTo(b === owed ? Number(b.amount_chf) - 5 : Number(b.amount_chf), 2);
    }
    // The owed CHF 5 is still there for "Pay back".
    expect(Number((await own.query<{ p: string }>('select refund_pending_chf p from ticket where booking_id = $1 and cancelled_by = $2', [owed.id, 'operator'])).rows[0]!.p)).toBe(5);
  }, 60_000);
});
