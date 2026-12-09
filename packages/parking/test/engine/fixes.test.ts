/**
 * Cases from the first review of the engine (PR 8): half-day releases, quotas, pins in crews and
 * outside tiers, requested car parks, exclusivity on publish, prices per unit, calendar years.
 */
import { describe as group, expect, it } from 'vitest';
import { DESK_TIER_ID, finalPlacements, ledgerForMonth, NOTE, promoteWaitlist, publishRound, runDailyRound, runFirstCome, runInstant, runTieredRound } from '../../src/process.js';
import { defaultPeriod, subjectWith } from '../../src/engine/common.js';
import type { Booking, Grant, Offer, Release } from '../../src/types.js';
import { context, employee, OFFERS, POOLS_ALL_HELD, request, round, tier } from './build.js';

const offer = (id: string) => OFFERS.find((o) => o.id === id)!;
const permit = (employeeId: string, extra: Partial<Grant> = {}): Grant => ({ id: `G-${employeeId}`, requestId: `R-${employeeId}`, employeeId, offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 110, ...extra });
const fullRelease: Release = { id: 'L1', grantId: 'G-H', employeeId: 'H', carParkId: 'g', date: '2026-12-14', part: 'full', createdAt: '2026-12-10T18:00:00+01:00' };

group('rules and periods', () => {
  it('a disability card the desk checked on the request counts', () => {
    const ctx = context({ people: [{ id: 'M', declared: { reducedMobility: true } }] });
    const r = request('M', 'review', { proofs: [{ id: 'p', kind: 'disabilityCard', fileName: 'c.jpg', uploadedAt: '2026-12-01T10:00:00+01:00', checkedAt: '2026-12-02T10:00:00+01:00', ok: true }] });
    expect(subjectWith(ctx, r).checked.reducedMobility).toBe(true);
    const refused = context({ people: [{ id: 'M', declared: { reducedMobility: true } }], checked: { M: { reducedMobility: false } } });
    expect(subjectWith(refused, r).checked.reducedMobility).toBe(false);
  });

  it('anniversary periods run a year; one-off periods use calendar years', () => {
    const anniv: Offer = { ...offer('yearly'), calendar: { period: 'anniversary' } };
    expect(defaultPeriod(anniv, '2026-12-09')).toEqual({ from: '2026-12-09', to: '2027-12-08' });
    expect(defaultPeriod(offer('bike'), '2025-03-01')).toEqual({ from: '2025-03-01', to: '2028-02-29' });
  });
});

group('exclusivity', () => {
  it('"not in the same month" refuses instead of ending the other benefit', () => {
    const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'A', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: 600 };
    const out = runFirstCome(request('A', 'monthly', { period: { from: '2026-12-01', to: '2026-12-31' } }), context({ people: [{ id: 'A' }], grants: [sub] }));
    expect(out.request.status).toBe('refused');
    expect(out.request.decision!.sentence.en).toBe('Not eligible: Not in the same month as PT subsidy (2026-12).');
    expect(out.ended).toBeUndefined();
  });

  it('a replaced grant that has not started yet never runs', () => {
    const next = permit('A', { from: '2027-01-01', to: '2027-12-31' });
    const out = runInstant(request('A', 'pt-subsidy', { period: { from: '2026-12-15', to: '2027-12-14' } }), context({ people: [{ id: 'A' }], grants: [next] }));
    expect(out.ended![0]!.endedOn).toBe('2026-12-14');
    const ledger = ledgerForMonth('2027-01', context({ people: [{ id: 'A' }], grants: out.ended! }), [employee({ id: 'A' })]);
    expect(ledger.filter((l) => l.kind === 'permitFee')).toEqual([]);
  });

  it('publishing a yearly permit ends the PT subsidy the person held', () => {
    const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'A', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2027-06-30', subsidyChf: 600 };
    const out = publishRound(round([tier('t1')]), [request('A', 'yearly')], context({ people: [{ id: 'A' }], grants: [sub] }));
    expect(out[0]!.ended).toEqual([{ ...sub, endedOn: '2026-12-31' }]);
  });
});

group('releases by the half day', () => {
  const people = [{ id: 'H' }, { id: 'A' }, { id: 'B' }];
  const full: Booking[] = Array.from({ length: 3 }, (_, i) => ({ id: `O${i}`, employeeId: `O${i}`, carParkId: 'g', poolId: 'g-occasional', date: '2026-12-14', part: 'full', status: 'granted', createdAt: '2026-12-11T15:10:00+01:00' }));

  it('first come: an AM booking reuses half a full-day release and leaves the PM half free', () => {
    const ctx = context({ people, grants: [permit('H')], releases: [fullRelease], bookings: full, now: '2026-12-11T16:00:00+01:00' });
    const am = runFirstCome(request('A', 'occasional', { id: 'RA', dates: ['2026-12-14'], part: 'am' }), ctx);
    expect(am.releases).toEqual([
      { ...fullRelease, part: 'am', rebookedBy: 'B-RA-2026-12-14' },
      { ...fullRelease, id: 'L1-pm', part: 'pm' },
    ]);
    const pm = runFirstCome(request('B', 'occasional', { id: 'RB', dates: ['2026-12-14'], part: 'pm' }), { ...ctx, releases: am.releases!, bookings: [...full, ...am.bookings] });
    expect(pm.bookings[0]).toMatchObject({ status: 'granted', releaseId: 'L1-pm' });
  });

  it('the credit pays the whole released day, even if only half of it was rebooked', () => {
    const half: Booking = { id: 'B1', employeeId: 'A', carParkId: 'g', date: '2026-12-14', part: 'am', status: 'granted', releaseId: 'L1', createdAt: '2026-12-11T16:00:00+01:00' };
    const lines = ledgerForMonth('2026-12', context({ people, releases: [{ ...fullRelease, rebookedBy: 'B1' }], bookings: [half] }), people.map(employee));
    expect(lines.filter((l) => l.kind === 'releaseCredit').map((l) => l.chf)).toEqual([-4]);
  });

  it('when the company pays only rebooked days, the credit pays only the half day that was rebooked', () => {
    const half: Booking = { id: 'B1', employeeId: 'A', carParkId: 'g', date: '2026-12-14', part: 'am', status: 'granted', releaseId: 'L1', createdAt: '2026-12-11T16:00:00+01:00' };
    const ctx = context({ people, releases: [{ ...fullRelease, rebookedBy: 'B1' }], bookings: [half] });
    const lines = ledgerForMonth('2026-12', { ...ctx, config: { ...ctx.config, releaseCredit: { ...ctx.config.releaseCredit, onlyWhenRebooked: true } } }, people.map(employee));
    expect(lines.filter((l) => l.kind === 'releaseCredit').map((l) => l.chf)).toEqual([-2]);
  });

  it('daily round: AM and PM bookings each link their half of one full release', () => {
    const r = round([tier('d', { poolIds: ['g-occasional'], ifNotGranted: 'waitlist' })], { id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 0, closesAt: '2026-12-11T15:00:00+01:00', covers: { from: '2026-12-14', to: '2026-12-14' } });
    const reqs = [request('A', 'occasional', { dates: ['2026-12-14'], part: 'am', createdAt: '2026-12-10T10:00:00+01:00' }), request('B', 'occasional', { dates: ['2026-12-14'], part: 'pm', createdAt: '2026-12-10T10:00:00+01:00' })];
    const ctx = { ...context({ people, grants: [permit('H')], releases: [fullRelease], now: '2026-12-11T15:00:00+01:00' }), pools: POOLS_ALL_HELD };
    const out = publishRound({ ...r, result: runDailyRound('2026-12-14', r, reqs, ctx) }, reqs, ctx);
    expect(out.flatMap((x) => x.bookings).map((b) => [b.employeeId, b.releaseId])).toEqual([
      ['A', 'L1'],
      ['B', 'L1-pm'],
    ]);
  });

  it('a crew shares one space: once one member released a day, the other cannot release it again', () => {
    const crew = (e: string) => permit(e, { id: `G-${e}`, kind: 'carpoolPermit', crew: ['L', 'S'], poolId: 'g-carpool' });
    const rel: Release = { id: 'LS', grantId: 'G-S', employeeId: 'S', carParkId: 'g', date: '2026-12-14', part: 'full', createdAt: '2026-12-09T09:00:00+01:00' };
    const out = runInstant(request('L', 'release', { dates: ['2026-12-14'] }), context({ people: [{ id: 'S' }, { id: 'L' }], grants: [crew('S'), crew('L')], releases: [rel] }));
    expect(out.request.status).toBe('refused');
    expect(out.releases).toEqual([]);
  });
});

group('quotas', () => {
  const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'A', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: 600 };
  const used = (n: number, extra: Partial<Booking> = {}): Booking[] =>
    Array.from({ length: n }, (_, i) => ({ id: `U${i}`, employeeId: 'A', carParkId: 'g', poolId: 'g-occasional', date: `2026-12-0${i + 1}`, part: 'full', status: 'granted', createdAt: '2026-11-30T16:00:00+01:00', ...extra }));

  it('visitor days the person hosts do not count', () => {
    const ctx = context({ people: [{ id: 'A' }], grants: [sub], bookings: used(4, { poolId: 'g-visitor', visitor: 'Guest' }), now: '2026-12-11T16:00:00+01:00' });
    expect(runFirstCome(request('A', 'occasional', { dates: ['2026-12-14'] }), ctx).request.status).toBe('granted');
  });

  it('the daily round skips people over their quota and publishing says why', () => {
    const r = round([tier('d', { poolIds: ['g-occasional'], ifNotGranted: 'waitlist' })], { id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 5, closesAt: '2026-12-11T15:00:00+01:00', covers: { from: '2026-12-14', to: '2026-12-14' } });
    const ctx = context({ people: [{ id: 'A' }], grants: [sub], bookings: used(4), now: '2026-12-11T15:00:00+01:00' });
    const reqs = [request('A', 'occasional', { dates: ['2026-12-14'], createdAt: '2026-12-10T10:00:00+01:00' })];
    const res = runDailyRound('2026-12-14', r, reqs, ctx);
    expect(finalPlacements(res).size).toBe(0);
    const out = publishRound({ ...r, result: res }, reqs, ctx);
    expect(out[0]!.request.decision!.sentence.en).toBe('Refused: quota of 4 days a month reached.');
  });

  it('waitlist promotion respects the quota, and links the released day', () => {
    const wl = request('A', 'occasional', { id: 'RW', status: 'waitlisted', dates: ['2026-12-14'] });
    const over = context({ people: [{ id: 'A' }, { id: 'H' }], grants: [sub, permit('H')], bookings: used(4), releases: [fullRelease] });
    expect(promoteWaitlist({ carParkId: 'g', date: '2026-12-14' }, [wl], over)).toBeNull();
    const ok = context({ people: [{ id: 'A' }, { id: 'H' }], grants: [sub, permit('H')], releases: [fullRelease] });
    const out = promoteWaitlist({ carParkId: 'g', date: '2026-12-14' }, [wl], ok)!;
    expect(out.bookings[0]).toMatchObject({ releaseId: 'L1' });
    expect(out.releases).toEqual([{ ...fullRelease, rebookedBy: 'B-RW-2026-12-14' }]);
  });

  it('daily requests made after the round closed are left for first come, not refused', () => {
    const r = round([tier('d', { poolIds: ['g-occasional'] })], { id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 5, closesAt: '2026-12-11T15:00:00+01:00', covers: { from: '2026-12-14', to: '2026-12-14' } });
    const late = request('A', 'occasional', { dates: ['2026-12-14'], createdAt: '2026-12-11T15:30:00+01:00' });
    expect(publishRound(r, [late], context({ people: [{ id: 'A' }] }))).toEqual([]);
  });
});

group('monthly permits', () => {
  it('a pool is full only when it is full on some day of the period', () => {
    const grants = [
      ...Array.from({ length: 9 }, (_, i) => permit(`F${i}`, { carParkId: 'h', poolId: 'h-yearly', from: '2026-12-01', to: '2026-12-31' })),
      permit('X', { carParkId: 'h', poolId: 'h-yearly', from: '2026-12-01', to: '2026-12-15' }),
      permit('Y', { carParkId: 'h', poolId: 'h-yearly', from: '2026-12-16', to: '2026-12-31' }),
    ];
    const ctx = context({ people: [{ id: 'A' }], grants: grants.slice(0, 10) });
    expect(runFirstCome(request('A', 'monthly', { period: { from: '2026-12-16', to: '2026-12-31' } }), ctx).request.status).toBe('granted');
    expect(runFirstCome(request('A', 'monthly', { period: { from: '2026-12-01', to: '2026-12-31' } }), { ...ctx, grants }).request.status).toBe('waitlisted');
  });
});

group('rounds: pins, car parks, crews', () => {
  const by = { reason: 'test', by: 'desk-mobility', at: '2026-11-14T10:00:00+01:00' };

  it('a crew with one pinned member takes one space, reserved before the tiers', () => {
    const people = [{ id: 'S', ratio: 1 }, { id: 'L', ratio: 1 }, { id: 'X', ratio: 3 }];
    const crew = (a: string, b: string) => request(a, 'yearly', { carpool: { partners: [{ employeeId: b, confirmed: true }] } });
    const r = round([tier('t1')], { capacity: 2, overrides: [{ employeeId: 'S', action: 'pinIn', ...by }] });
    const res = runTieredRound(r, [crew('S', 'L'), crew('L', 'S'), request('X', 'yearly')], context({ people }));
    const f = finalPlacements(res);
    expect([f.get('S')!.granted, f.get('L')!.granted, f.get('X')!.granted]).toEqual([true, true, true]);
    expect(f.get('L')!.note).toContain(NOTE.pinnedIn);
  });

  it('pinned or moved people in no tier are granted, listed apart', () => {
    const people = [{ id: 'A', ratio: 1 }, { id: 'B', ratio: 3 }];
    const r = round([tier('t1', { who: { field: 'ptCarRatio', op: 'gte', value: 2 } })], { capacity: 1, overrides: [{ employeeId: 'A', action: 'pinIn', ...by }] });
    const res = runTieredRound(r, people.map((p) => request(p.id, 'yearly')), context({ people }));
    const a = finalPlacements(res).get('A')!;
    expect(a).toMatchObject({ tierId: DESK_TIER_ID, granted: true, poolId: 'g-yearly' });
    expect(a.sentence.en).toBe('Granted: granted by the mobility desk.');
    // The pin took the only space.
    expect(finalPlacements(res).get('B')!.granted).toBe(false);
    expect(publishRound({ ...r, result: res }, people.map((p) => request(p.id, 'yearly')), context({ people })).find((x) => x.request.employeeId === 'A')!.grants).toHaveLength(1);
  });

  it('takes the pool in the car park the person asked for', () => {
    const people = [{ id: 'A', ratio: 3 }];
    const r = round([tier('t1', { poolIds: ['g-yearly', 'h-yearly'] })], { carParkIds: ['g', 'h'] });
    const res = runTieredRound(r, [request('A', 'yearly', { carParkId: 'h' })], context({ people }));
    expect(finalPlacements(res).get('A')).toMatchObject({ poolId: 'h-yearly', carParkId: 'h' });
  });

  it('partners the round did not group get their own space at the normal price', () => {
    const people = [{ id: 'S', ratio: 3, dept: 'X' }, { id: 'L', ratio: 2.5 }];
    const crew = (a: string, b: string) => request(a, 'yearly', { carpool: { partners: [{ employeeId: b, confirmed: true }] } });
    const tiers = [tier('t1', { who: { field: 'department', op: 'eq', value: 'X' } }), tier('t2')];
    const out = publishRound(round(tiers), [crew('S', 'L'), crew('L', 'S')], context({ people }));
    expect(out.flatMap((x) => x.grants).map((g) => [g.employeeId, g.kind, g.space, g.priceChf])).toEqual([
      ['S', 'permit', '-1/001', 110],
      ['L', 'permit', '-1/002', 110],
    ]);
  });

  it('the department floor keeps tier totals right when a swap crosses tiers', () => {
    const people = [{ id: 'A1', ratio: 3, dept: 'Sales' }, { id: 'A2', ratio: 2.9, dept: 'Sales' }, { id: 'B1', ratio: 1.5, dept: 'IT' }];
    const tiers = [tier('t1', { who: { field: 'ptCarRatio', op: 'gte', value: 2 } }), tier('t2')];
    const res = runTieredRound(round(tiers, { capacity: 2 }, { departmentFloorPct: 50 }), people.map((p) => request(p.id, 'yearly')), context({ people }));
    expect(res.tiers.map((t) => t.granted)).toEqual([1, 1]);
    expect(res.tiers.map((t) => t.placements.filter((p) => p.granted).length)).toEqual([1, 1]);
  });
});

group('ledger prices per unit', () => {
  it('a yearly permit price is charged in twelfths; a half-day price per half day', () => {
    const yearlyOffer: Offer = { ...offer('yearly'), price: { unit: 'year', chf: 1320 } };
    const halfOffer: Offer = { ...offer('occasional'), price: { unit: 'halfDay', chf: 4 } };
    const ctx = context({ people: [{ id: 'A' }], grants: [permit('A', { priceChf: 1320 })], bookings: [{ id: 'B', employeeId: 'A', carParkId: 'g', poolId: 'g-occasional', date: '2026-12-10', part: 'am', status: 'granted', createdAt: '2026-12-09T15:00:00+01:00' }] });
    const lines = ledgerForMonth('2026-12', { ...ctx, offers: ctx.offers.map((o) => (o.id === 'yearly' ? yearlyOffer : o.id === 'occasional' ? halfOffer : o)) }, [employee({ id: 'A' })]);
    expect(lines.map((l) => [l.kind, l.chf])).toEqual([
      ['permitFee', 110],
      ['occasionalFee', 4],
    ]);
  });
});
