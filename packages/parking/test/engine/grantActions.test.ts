/** P3: what the ledger, occupancy and the words make of grant actions (suspension, plate, text). */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { applyGrantAction, contextFromFixtures, freeSpaces, grantText, ledgerForMonth, occupancy, plateOn, type ActionEnv } from '../../src/process.js';
import type { Grant } from '../../src/types.js';

const f = loadFixtures();
const base = contextFromFixtures({ company: f.company, employees: f.employees, commutes: f.commutes, seed: f.seed }, '2026-12-09T10:00:00+01:00');
const lea = base.grants.find((g) => g.id === 'G-00002')!;
const env: ActionEnv = {
  today: '2026-12-09',
  now: base.now,
  by: 'desk-mobility',
  carParks: f.company.carParks.map((c) => ({ id: c.id, name: c.name })),
  pools: f.company.pools,
  grants: base.grants,
  priceFor: () => 110,
  offerName: { fr: 'Abonnement', en: 'Yearly space' },
};
const withGrant = (g: Grant) => ({ ...base, grants: base.grants.map((x) => (x.id === g.id ? g : x)) });

describe('P3 attribution actions in the engine', () => {
  const suspended = applyGrantAction(lea, { action: 'suspend', from: '2026-12-14', to: '2026-12-31', reason: 'leave' }, env).grant;

  it('a suspension pays no fee for its days', () => {
    const fee = (g: Grant) => ledgerForMonth('2026-12', withGrant(g), f.employees.employees).find((l) => l.ref === g.id && l.kind === 'permitFee')!;
    expect(fee(lea).chf).toBe(110);
    const cut = fee(suspended);
    expect(cut.chf).toBe(46.15); // 110 × 13/31, to 5 centimes
    expect(cut.basis).toBe('13/31 days, 18 suspended');
  });

  it('a suspended space joins the occasional pool for those days', () => {
    const cell = (c: typeof base, pool: string) => occupancy('lhq-garage', '2026-12-15', '2026-12-15', c).find((x) => x.poolId === pool && x.part === 'full')!;
    const before = cell(base, 'lhq-garage-occasional');
    const after = cell(withGrant(suspended), 'lhq-garage-occasional');
    expect(after.capacity).toBe(before.capacity + 1);
    expect(cell(withGrant(suspended), 'lhq-garage-yearly').granted).toBe(cell(base, 'lhq-garage-yearly').granted - 1);
    expect(freeSpaces(['lhq-garage'], '2026-12-15', {}, withGrant(suspended))).toBe(freeSpaces(['lhq-garage'], '2026-12-15', {}, base) + 1);
    // Before the leave, nothing changes.
    expect(cell(withGrant(suspended), 'lhq-garage-occasional').date).toBe('2026-12-15');
    expect(occupancy('lhq-garage', '2026-12-11', '2026-12-11', withGrant(suspended))).toEqual(occupancy('lhq-garage', '2026-12-11', '2026-12-11', base));
  });

  it('a plate counts from its date, and every text exists in the four languages', () => {
    const a = applyGrantAction(lea, { action: 'changeVehicle', plate: 'VD 1', from: '2026-12-11' }, env).grant;
    const b = applyGrantAction(a, { action: 'changeVehicle', plate: 'VD 2', from: '2026-12-20' }, env).grant;
    expect([plateOn(b, '2026-12-10'), plateOn(b, '2026-12-11'), plateOn(b, '2026-12-19'), plateOn(b, '2026-12-20')]).toEqual([undefined, 'VD 1', 'VD 1', 'VD 2']);
    const t = grantText(b.changes!.at(-1)!.text, '2026-12-09');
    expect(Object.keys(t).sort()).toEqual(['de', 'en', 'fr', 'it']);
    expect(t.fr).toBe('Véhicule VD 2 dès le dim. 20 déc.');
  });
});
