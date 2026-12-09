import { describe as group, expect, it } from 'vitest';
import { promoteWaitlist, runDeskReview, runFirstCome, runInstant } from '../../src/process.js';
import type { Booking, Grant, Release } from '../../src/types.js';
import { context, request } from './build.js';

const permit = (employeeId: string, extra: Partial<Grant> = {}): Grant => ({
  id: `G-${employeeId}`,
  requestId: `R-${employeeId}`,
  employeeId,
  offerId: 'yearly',
  kind: 'permit',
  carParkId: 'g',
  poolId: 'g-yearly',
  from: '2026-01-01',
  to: '2026-12-31',
  priceChf: 110,
  ...extra,
});

group('instant', () => {
  it('PT subsidy: half the pass up to the cap, and gives up the permit in the same group', () => {
    const ctx = context({ people: [{ id: 'A', pass: 1480 }, { id: 'B', pass: 900 }], grants: [permit('A')] });
    const a = runInstant(request('A', 'pt-subsidy', { period: { from: '2026-12-15', to: '2027-12-14' }, proofs: [{ id: 'p', kind: 'ptReceipt', fileName: 'r.pdf', uploadedAt: '2026-12-09T09:00:00+01:00' }] }), ctx);
    expect(a.request.status).toBe('granted');
    expect(a.grants[0]).toMatchObject({ kind: 'subsidy', subsidyChf: 600, from: '2026-12-15' });
    expect(a.request.decision!.sentence.en).toBe('Granted: CHF 600 a year towards your pass.');
    expect(a.ended).toEqual([{ ...permit('A'), endedOn: '2026-12-14' }]);
    expect(a.request.inbox).toEqual([]);
    const b = runInstant(request('B', 'pt-subsidy'), ctx);
    expect(b.grants[0]!.subsidyChf).toBe(450);
    // No receipt yet: granted, and the desk spot-checks it.
    expect(b.request.inbox).toEqual(['spotCheck']);
  });

  it('bike subsidy: once every 3 years', () => {
    const old: Grant = { id: 'GB', requestId: 'RB', employeeId: 'A', offerId: 'bike', kind: 'subsidy', from: '2025-03-01', to: '2028-02-28', subsidyChf: 600 };
    const ctx = context({ people: [{ id: 'A', ebikeMin: 30 }, { id: 'FAR', ebikeMin: 80 }], grants: [old] });
    const out = runInstant(request('A', 'bike'), ctx);
    expect(out.request.status).toBe('refused');
    expect(out.request.decision!.sentence.en).toBe('Not eligible: already granted on 2025-03-01, again from 2028-03-01.');
    const far = runInstant(request('FAR', 'bike'), ctx);
    expect(far.request.decision!.sentence.en).toBe('Not eligible: E-bike time at most 45 min (you: 80 min).');
  });

  it('carpool waits for the partners, then grants one shared space', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }] });
    const wait = runInstant(request('S', 'carpool', { carpool: { partners: [{ employeeId: 'L', confirmed: false }] } }), ctx);
    expect(wait.request.status).toBe('needsCheck');
    expect(wait.request.inbox).toEqual(['carpoolPartner']);
    const ok = runInstant(request('S', 'carpool', { carpool: { partners: [{ employeeId: 'L', confirmed: true }] } }), ctx);
    expect(ok.grants[0]).toMatchObject({ kind: 'carpoolPermit', crew: ['L', 'S'], poolId: 'g-carpool', priceChf: 55 });
  });

  it('carpool: one space, the price split evenly, every member’s own permit ends the day before (T3)', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }, { id: 'M' }], grants: [permit('L', { to: '2027-12-31' })] });
    const partners = [{ employeeId: 'L', confirmed: true }, { employeeId: 'M', confirmed: true }];
    const ok = runInstant(request('S', 'carpool', { period: { from: '2027-01-01', to: '2027-12-31' }, carpool: { partners } }), ctx);
    expect(ok.request.status).toBe('granted');
    expect(ok.grants).toHaveLength(1);
    expect(ok.grants[0]!.crewShares).toEqual([
      { employeeId: 'L', priceShareChf: 18.35 },
      { employeeId: 'M', priceShareChf: 18.35 },
      { employeeId: 'S', priceShareChf: 18.3 },
    ]);
    expect(ok.request.decision!.sentence.en).toBe('Granted: one space shared by 3, CHF 18.35 a month each.');
    expect(ok.ended).toEqual([expect.objectContaining({ id: 'G-L', endedOn: '2026-12-31' })]);
  });

  it('carpool: only the partners confirm; a decline leaves a crew of one, which is refused', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }] });
    const out = runInstant(request('S', 'carpool', { carpool: { partners: [{ employeeId: 'L', confirmed: false, declinedAt: '2026-12-09T11:00:00+01:00' }] } }), ctx);
    expect(out.request.status).toBe('refused');
    expect(out.grants).toEqual([]);
    expect(out.request.decision!.sentence.en).toMatch(/^No carpool space: a partner declined/);
  });

  it('carpool: a declined partner of three drops out, the two others share the space', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }, { id: 'M' }] });
    const partners = [{ employeeId: 'L', confirmed: true }, { employeeId: 'M', confirmed: false, declinedAt: '2026-12-09T11:00:00+01:00' }];
    const out = runInstant(request('S', 'carpool', { carpool: { partners } }), ctx);
    expect(out.grants[0]).toMatchObject({ crew: ['L', 'S'], crewShares: [{ employeeId: 'L', priceShareChf: 27.5 }, { employeeId: 'S', priceShareChf: 27.5 }] });
  });

  it('carpool: a crew over the company maximum is refused', () => {
    const ctx = context({ people: ['S', 'A', 'B', 'C', 'D'].map((id) => ({ id })) });
    const partners = ['A', 'B', 'C', 'D'].map((employeeId) => ({ employeeId, confirmed: true }));
    const out = runInstant(request('S', 'carpool', { carpool: { partners } }), ctx);
    expect(out.request.status).toBe('refused');
    expect(out.request.decision!.sentence.en).toBe('Not eligible: a crew is 2 to 4 people, you included.');
  });

  it('release: one release per working day held, until that day’s round has run', () => {
    const ctx = context({ people: [{ id: 'H' }], grants: [permit('H')], now: '2026-12-09T16:00:00+01:00' });
    // 10 Dec: its round ran at 15:00 today. 12-13 Dec: weekend. 14 and 15 Dec: fine.
    const out = runInstant(request('H', 'release', { dates: ['2026-12-10', '2026-12-12', '2026-12-14', '2026-12-15'], part: 'full' }), ctx);
    expect(out.releases!.map((r) => r.date)).toEqual(['2026-12-14', '2026-12-15']);
    expect(out.request.decision!.sentence.en).toBe('Released: 2 days. Credit CHF 4 a day.');
    const late = runInstant(request('H', 'release', { dates: ['2026-12-10'] }), ctx);
    expect(late.request.status).toBe('refused');
    expect(late.request.decision!.sentence.en).toBe('Not eligible: the round for 2026-12-10 has already run.');
  });

  it('release: refused without a permit', () => {
    const out = runInstant(request('X', 'release', { dates: ['2026-12-14'] }), context({ people: [{ id: 'X' }] }));
    expect(out.request.status).toBe('refused');
  });
});

group('first come, first served', () => {
  it('monthly permit until the pool is full, then waitlist', () => {
    const full = Array.from({ length: 10 }, (_, i) => permit(`F${i}`, { carParkId: 'h', poolId: 'h-yearly', from: '2026-12-01', to: '2026-12-31' }));
    const ctx = context({ people: [{ id: 'A' }], grants: full.slice(0, 9) });
    const one = runFirstCome(request('A', 'monthly', { period: { from: '2026-12-01', to: '2026-12-31' } }), ctx);
    expect(one.grants[0]).toMatchObject({ kind: 'permit', poolId: 'h-yearly', priceChf: 120 });
    const none = runFirstCome(request('A', 'monthly', { period: { from: '2026-12-01', to: '2026-12-31' } }), { ...ctx, grants: full });
    expect(none.request.status).toBe('waitlisted');
    expect(none.request.decision!.sentence.en).toBe('Full: you are on the waitlist.');
  });

  it('occasional: waits for the 15:00 round, then leftovers until 09:00, released spaces last', () => {
    const rel: Release = { id: 'L1', grantId: 'G-H', employeeId: 'H', carParkId: 'g', date: '2026-12-10', part: 'full', createdAt: '2026-12-08T18:00:00+01:00' };
    const people = [{ id: 'A' }, { id: 'H' }];
    const before = runFirstCome(request('A', 'occasional', { dates: ['2026-12-10'] }), context({ people, now: '2026-12-09T10:00:00+01:00' }));
    expect(before.request.status).toBe('submitted');
    const ctx = context({ people, grants: [permit('H')], releases: [rel], now: '2026-12-09T16:00:00+01:00' });
    // The occasional pool has room: the release stays untouched.
    const pooled = runFirstCome(request('A', 'occasional', { id: 'RA', dates: ['2026-12-10'] }), ctx);
    expect(pooled.bookings).toEqual([expect.objectContaining({ status: 'granted', poolId: 'g-occasional', date: '2026-12-10' })]);
    expect(pooled.bookings[0]!.releaseId).toBeUndefined();
    expect(pooled.releases).toEqual([]);
    // The pool is full: the released space is used.
    const full: Booking[] = Array.from({ length: 3 }, (_, i) => ({ id: `B${i}`, employeeId: `O${i}`, carParkId: 'g', poolId: 'g-occasional', date: '2026-12-10', part: 'full', status: 'granted', createdAt: '2026-12-09T15:10:00+01:00' }));
    const after = runFirstCome(request('A', 'occasional', { id: 'RA', dates: ['2026-12-10'] }), { ...ctx, bookings: full });
    expect(after.bookings).toEqual([expect.objectContaining({ status: 'granted', releaseId: 'L1', date: '2026-12-10' })]);
    expect(after.releases).toEqual([{ ...rel, rebookedBy: 'B-RA-2026-12-10' }]);
    const tooLate = runFirstCome(request('A', 'occasional', { dates: ['2026-12-10'] }), { ...ctx, now: '2026-12-10T09:30:00+01:00' });
    expect(tooLate.request.status).toBe('refused');
  });

  it('occasional: the pool fills, then the day is waitlisted', () => {
    const taken: Booking[] = Array.from({ length: 3 }, (_, i) => ({ id: `B${i}`, employeeId: `O${i}`, carParkId: 'g', poolId: 'g-occasional', date: '2026-12-14', part: 'full', status: 'granted', createdAt: '2026-12-11T15:10:00+01:00' }));
    const ctx = context({ people: [{ id: 'A' }], bookings: taken.slice(0, 2), now: '2026-12-11T16:00:00+01:00' });
    expect(runFirstCome(request('A', 'occasional', { dates: ['2026-12-14'], part: 'am' }), ctx).bookings[0]!.status).toBe('granted');
    const out = runFirstCome(request('A', 'occasional', { dates: ['2026-12-14'] }), { ...ctx, bookings: taken });
    expect(out.request.status).toBe('waitlisted');
    expect(out.bookings[0]!.status).toBe('waitlisted');
  });

  it('occasional: a lower monthly quota for PT subsidy holders', () => {
    const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'A', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: 600 };
    const used: Booking[] = Array.from({ length: 4 }, (_, i) => ({ id: `B${i}`, employeeId: 'A', carParkId: 'g', poolId: 'g-occasional', date: `2026-12-0${i + 1}`, part: 'full', status: 'granted', createdAt: '2026-11-30T16:00:00+01:00' }));
    const ctx = context({ people: [{ id: 'A' }], grants: [sub], bookings: used, now: '2026-12-11T16:00:00+01:00' });
    const out = runFirstCome(request('A', 'occasional', { dates: ['2026-12-14'] }), ctx);
    expect(out.request.status).toBe('refused');
    expect(out.request.decision!.sentence.en).toContain('quota of 4 days a month reached');
  });

  it('visitor spaces on the host', () => {
    const out = runFirstCome(request('A', 'visitor', { dates: ['2026-12-14'] }), context({ people: [{ id: 'A' }] }));
    expect(out.bookings[0]).toMatchObject({ status: 'granted', poolId: 'g-visitor' });
  });
});

group('desk review', () => {
  it('puts the request in the inbox with its reasons and a due date five working days out', () => {
    const ctx = context({ people: [{ id: 'M', declared: { reducedMobility: true } }] });
    const r = request('M', 'review', { declared: { reducedMobility: true }, proofs: [{ id: 'p', kind: 'disabilityCard', fileName: 'card.jpg', uploadedAt: '2026-12-01T11:05:00+01:00' }] });
    const out = runDeskReview(r, ctx);
    expect(out.request.status).toBe('needsCheck');
    expect(out.request.inbox).toEqual(['manualProcess', 'proofToCheck']);
    expect(out.request.dueOn).toBe('2026-12-16');
    expect(out.request.decision!.sentence.en).toBe('The mobility desk reviews your request by 2026-12-16.');
  });
});

group('waitlist promotion', () => {
  it('a returned permit goes to the first on the round’s waitlist', () => {
    const ctx = context({ people: [{ id: 'A' }, { id: 'B' }] });
    const wl = (id: string, rank: number) =>
      request(id, 'yearly', { status: 'waitlisted', period: { from: '2026-01-01', to: '2026-12-31' }, placement: { employeeId: id, requestId: `R-${id}`, tierId: null, rank, key: '', granted: false, sentence: { fr: '' } } });
    const out = promoteWaitlist({ carParkId: 'g' }, [wl('B', 2), wl('A', 1)], ctx)!;
    expect(out.request.employeeId).toBe('A');
    expect(out.grants[0]).toMatchObject({ kind: 'permit', from: '2026-12-09', to: '2026-12-31', poolId: 'g-yearly', priceChf: 110 });
  });

  it('a released day goes to the first waitlisted request for that day whose half days fit', () => {
    const ctx = context({ people: [{ id: 'A' }, { id: 'B' }] });
    const full = request('A', 'occasional', { status: 'waitlisted', dates: ['2026-12-14'], part: 'full', createdAt: '2026-12-10T08:00:00+01:00' });
    const am = request('B', 'occasional', { status: 'waitlisted', dates: ['2026-12-14'], part: 'am', createdAt: '2026-12-10T09:00:00+01:00' });
    const out = promoteWaitlist({ carParkId: 'g', date: '2026-12-14', part: 'am' }, [full, am], ctx)!;
    expect(out.request.employeeId).toBe('B');
    expect(out.bookings[0]).toMatchObject({ date: '2026-12-14', part: 'am', status: 'granted' });
    expect(promoteWaitlist({ carParkId: 'g', date: '2026-12-15' }, [full, am], ctx)).toBeNull();
  });
});
