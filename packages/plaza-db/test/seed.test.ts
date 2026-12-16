import { describe, expect, it } from 'vitest';
import { migrate, pgliteClient, seedShop } from '../src/index.js';

describe('plaza-db', () => {
  it('migrates and seeds a consistent demo shop', async () => {
    const db = await pgliteClient();
    await migrate(db);
    await migrate(db); // idempotent
    const now = new Date('2026-12-16T15:00:00Z');
    const a = await seedShop(db, { now });
    expect(a.baskets).toBeGreaterThan(350);
    expect(a.orders).toBeGreaterThan(120);
    const count = async (sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0]!.n);
    expect(await count(`select count(*)::int n from orders o where o.total_chf <> (select sum(price_chf) from basket_item i where i.basket_id = o.basket_id)`)).toBe(0);
    expect(await count(`select count(*)::int n from orders o where not exists (select 1 from booking b where b.order_id = o.id)`)).toBe(0);
    expect(await count(`select count(*)::int n from basket where created_at > '2026-12-16T15:00:00Z'`)).toBe(0);
    expect(await count(`select count(*)::int n from event where status = 'no_offer'`)).toBeGreaterThan(20);
    // Same seed, same data.
    const b = await seedShop(db, { now });
    expect(b).toEqual(a);
    await db.close();
  });
});
