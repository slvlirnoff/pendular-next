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

  it('signs out', async () => {
    const a = await login('admin@plaza.demo', 'plaza-admin');
    expect((await a('/logout', { method: 'POST' })).status).toBe(200);
    expect((await a('/me')).status).toBe(401);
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
