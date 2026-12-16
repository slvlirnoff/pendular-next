/**
 * Review of PR 231: a read whose fetch started before a write removed a document must not bring that
 * document back when the fetch lands after the write's commit.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { backedStore } from '../src/store/backing.js';

describe('a fetch on its way and a write (review of PR 231)', () => {
  it('a document removed while it was being fetched stays removed', async () => {
    const store = backedStore();
    const { service: svc } = await openApp(loadFixtures(), { store });
    const id = await svc.withData(() => svc.db.range('bookings', '2026-12-01', '2026-12-31')[0]!.id);
    svc.db.evict();
    // What the store answers for the month, read before the write.
    const need = { coll: 'bookings' as const, range: { from: '2026-12-01', to: '2026-12-31' } };
    const stale = store.source.sync!.range('bookings', '2026-12-01', '2026-12-31');
    expect(stale.some((b) => (b as { id: string }).id === id)).toBe(true);
    const since = svc.db.fetchStart(need);
    // The write: read the booking, remove it, commit (the store gets it).
    svc.db.getMany('bookings', [id]);
    svc.db.remove('bookings', id);
    await store.apply(svc.db.pendingChanges());
    svc.db.commit();
    // The fetch lands now, with the copy from before.
    svc.db.load(need, stale, since);
    svc.db.fetchEnd();
    expect(await svc.withData(() => svc.db.range('bookings', '2026-12-01', '2026-12-31').some((b) => b.id === id))).toBe(false);
    expect(await svc.withData(() => svc.db.get('bookings', id))).toBeUndefined();
  });
});
