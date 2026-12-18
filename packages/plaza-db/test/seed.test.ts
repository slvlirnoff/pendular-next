import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { migrate, pgliteClient, seedShop, MIGRATIONS, type SqlClient } from '../src/index.js';

const NOW = new Date('2026-12-16T15:00:00Z');
const count = async (db: SqlClient, sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0]!.n);
const TABLES: [string, string][] = [
  ['customer', 'id'], ['companion', 'id'], ['basket', 'id'], ['traveller', 'id'], ['basket_item', 'id'], ['orders', 'id'],
  ['booking', 'id'], ['ticket', 'id'], ['refund', 'id'], ['event', 'ts, type, basket_id, payload::text'],
];
async function digest(db: SqlClient): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [t, order] of TABLES) {
    const cols = t === 'event' ? 'basket_id, order_id, source, direction, type, status, duration_ms, payload, ts' : '*';
    const rows = (await db.query(`select ${cols} from ${t} order by ${order}`)).rows;
    out[t] = `${rows.length}:${createHash('sha256').update(JSON.stringify(rows)).digest('hex')}`;
  }
  return out;
}

describe('plaza-db', () => {
  it('migrates once when two apps start together', async () => {
    const db = await pgliteClient();
    await Promise.all([migrate(db), migrate(db)]);
    await migrate(db); // idempotent
    expect(await count(db, 'select count(*)::int n from plaza_migrations')).toBe(MIGRATIONS.length);
    await db.close();
  });

  it('seeds a consistent demo shop with travel parties, the same data each time', async () => {
    const db = await pgliteClient();
    await migrate(db);
    const a = await seedShop(db, { now: NOW });
    expect(a.baskets).toBeGreaterThan(350);
    expect(a.orders).toBeGreaterThan(120);
    // No namesake of the SwissPass demo people: the Anna who signs in is the only Anna Muster in the admin.
    const people = ['Anna', 'Luca', 'Mia', 'Muster', 'Bianchi', 'Keller'];
    const names = `array[${people.map((p) => `'${p}'`).join(',')}]`;
    expect(await count(db, `select count(*)::int n from (select name from customer union all select first_name || ' ' || last_name from companion union all select first_name || ' ' || last_name from traveller) x where string_to_array(name, ' ') && ${names}`)).toBe(0);
    const n = (sql: string) => count(db, sql);
    expect(await n(`select count(*)::int n from orders o where o.total_chf <> (select sum(price_chf) from basket_item i where i.basket_id = o.basket_id)`)).toBe(0);
    expect(await n(`select count(*)::int n from orders o where not exists (select 1 from booking b where b.order_id = o.id)`)).toBe(0);
    expect(await n(`select count(*)::int n from basket where created_at > '2026-12-16T15:00:00Z'`)).toBe(0);
    expect(await n(`select count(*)::int n from event where status = 'no_offer'`)).toBeGreaterThan(20);
    // Travel parties: families book with saved companions, children and infants; sometimes the booker stays home.
    expect(await n(`select count(*)::int n from basket b where not exists (select 1 from traveller t where t.basket_id = b.id)`)).toBe(0);
    expect(await n(`select count(*)::int n from basket b where not exists (select 1 from traveller t where t.basket_id = b.id and t.is_booker)`)).toBeGreaterThan(0);
    expect(await n(`select count(*)::int n from (select basket_id from traveller group by basket_id having count(*) >= 3) x`)).toBeGreaterThan(30);
    expect(await n(`select count(*)::int n from traveller where companion_id is not null`)).toBeGreaterThan(30);
    expect(await n(`select count(*)::int n from traveller where type = 'child'`)).toBeGreaterThan(20);
    expect(await n(`select count(*)::int n from traveller where type = 'infant'`)).toBeGreaterThan(5);
    // Each item covers the whole party; each booking has one ticket per traveller, linked to them.
    expect(await n(`select count(*)::int n from basket_item i where jsonb_array_length(i.travellers) <> (select count(*) from traveller t where t.basket_id = i.basket_id)`)).toBe(0);
    expect(await n(`select count(*)::int n from booking b where (select count(*) from ticket k where k.booking_id = b.id) <> (select count(*) from traveller t where t.basket_id = b.basket_id)`)).toBe(0);
    expect(await n(`select count(*)::int n from ticket where traveller_id is null`)).toBe(0);
    // Per-traveller shares add up to the item price.
    expect(await n(`select count(*)::int n from basket_item i where abs(i.price_chf - (select coalesce(sum((t->>'price_chf')::numeric), 0) from jsonb_array_elements(i.travellers) t)) > 0.001`)).toBe(0);
    // A refunded booking's tickets are cancelled, the others valid.
    expect(await n(`select count(*)::int n from ticket k join booking b on b.id = k.booking_id where (b.status = 'cancelled') <> (k.status = 'cancelled')`)).toBe(0);
    // tickets_sent counts this order's tickets.
    expect(await n(`select count(*)::int n from event e where e.type = 'tickets_sent' and (e.payload->>'count')::int <> (select count(*) from ticket k join booking b on b.id = k.booking_id where b.order_id = e.order_id)`)).toBe(0);
    // A refund and its event share one time, never after now.
    expect(await n(`select count(*)::int n from refund f where f.created_at > '2026-12-16T15:00:00Z' or not exists (select 1 from event e where e.order_id = f.order_id and e.type = 'refunded' and e.ts = f.created_at)`)).toBe(0);
    const first = await digest(db);
    const b = await seedShop(db, { now: NOW });
    expect(b).toEqual(a);
    expect(await digest(db)).toEqual(first);
    await db.close();
  });
});
