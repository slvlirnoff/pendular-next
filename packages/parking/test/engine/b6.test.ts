/** B6 (Y3, Y8, QW5): temporary stays and what yearly amounts pay for the days held. */
import { describe, expect, it } from 'vitest';
import { certificateCover, endRemindersDue, extendedGrant, gapBefore, payslipFor, ptSubsidyAmount, stayProblem, subsidyPayOf, yearlyAmountFor } from '../../src/index.js';
import type { Grant } from '../../src/types.js';

const subsidy = (from: string, to: string, more: Partial<Grant> = {}): Grant => ({ id: 'G-1', requestId: 'R-1', employeeId: 'E-1', offerId: 'pt', kind: 'subsidy', from, to, subsidyChf: 600, ...more });
const PT = { subsidy: { pct: 50, capChf: 600, per: 'year' as const } };

describe('B6 subsidy pay (Y8, QW5)', () => {
  it('a whole year pays the yearly amount in twelfths, not prorated', () => {
    const p = subsidyPayOf(subsidy('2027-01-01', '2027-12-31'), PT, '2026-12-10')!;
    expect(p).toMatchObject({ per: 'year', rateChf: 600, monthlyChf: 50, heldChf: 600, prorated: false, firstPay: { month: '2027-01', payOn: '2027-01-25' } });
  });
  it('a switch from 1 Feb pays eleven twelfths; a leaver on 31 Jan one twelfth (Q6)', () => {
    expect(yearlyAmountFor(600, '2027-02-01', '2027-12-31', '2026-12-10')).toMatchObject({ heldChf: 550, prorated: true });
    expect(subsidyPayOf(subsidy('2027-01-01', '2027-12-31', { endedOn: '2027-01-31' }), PT, '2026-12-10')).toMatchObject({ heldChf: 50, prorated: true, lastDay: '2027-01-31' });
    // Mid-month: by day (16 of 31 days of March).
    expect(yearlyAmountFor(600, '2027-03-16', '2027-03-31', '2026-12-10')!.heldChf).toBe(25.85); // M1: rounded up to 5 rappen
  });
  it('suspended days pay nothing', () => {
    const p = subsidyPayOf(subsidy('2027-01-01', '2027-12-31', { suspensions: [{ from: '2027-02-01', to: '2027-02-28', reason: 'leave' } as never] }), PT, '2026-12-10')!;
    expect(p.heldChf).toBe(550);
    expect(p.suspendedDays).toBe(28);
    expect(p.prorated).toBe(true);
  });
  it('a bike purchase has no monthly pay', () => {
    expect(subsidyPayOf(subsidy('2026-05-01', '2029-04-30'), { subsidy: { per: 'purchase' } }, '2026-12-10')).toBeUndefined();
  });
  it('the first payslip is the start month unless its cut-off passed or it is closed', () => {
    expect(payslipFor('2026-12', '2026-12-10')).toEqual({ month: '2026-12', payOn: '2026-12-25' });
    expect(payslipFor('2026-12', '2026-12-19')).toEqual({ month: '2027-01', payOn: '2027-01-25' });
    expect(payslipFor('2026-11', '2026-12-10')).toEqual({ month: '2026-12', payOn: '2026-12-25' });
    expect(payslipFor('2026-12', '2026-12-10', { months: [{ month: '2026-12', status: 'closed', cutOffOn: '2026-12-18', payOn: '2026-12-25' }] })).toEqual({ month: '2027-01', payOn: '2027-01-25' });
    expect(payslipFor('2027-03', '2026-12-10', { payDay: 27 })).toEqual({ month: '2027-03', payOn: '2027-03-27' });
  });
  it('days with nothing before a start: a permit ending 31 Dec and a subsidy from 1 Feb leave January', () => {
    const permit: Grant = { id: 'G-P', requestId: 'R-P', employeeId: 'E-1', offerId: 'permit', kind: 'permit', from: '2026-01-01', to: '2026-12-31' };
    const type = (id: string) => (id === 'permit' ? ('yearlyPermit' as const) : ('ptSubsidy' as const));
    expect(gapBefore('2027-02-01', [permit], type, '2026-12-10')).toEqual({ from: '2027-01-01', to: '2027-01-31', endedOfferId: 'permit' });
    expect(gapBefore('2027-01-01', [permit], type, '2026-12-10')).toBeNull();
    // A permit running past the start is given up the day before: no gap.
    expect(gapBefore('2026-12-15', [permit], type, '2026-12-10')).toBeNull();
    // Long ended: nothing to warn about.
    expect(gapBefore('2027-02-01', [{ ...permit, to: '2025-12-31' }], type, '2026-12-10')).toBeNull();
  });
  it('the PT subsidy a year: share of the pass up to the cap, or the fixed amount', () => {
    expect(ptSubsidyAmount(PT, 1460)).toBe(600);
    expect(ptSubsidyAmount(PT, 900)).toBe(450);
    expect(ptSubsidyAmount({ subsidy: { fixedChf: 365, per: 'year' } }, undefined)).toBe(365);
    expect(ptSubsidyAmount(PT, undefined)).toBeUndefined();
  });
});

describe('B6 temporary stays (Y3)', () => {
  const offer = { maxStayDays: 90 };
  it('From and Until, from today, at most the longest stay', () => {
    expect(stayProblem(offer, { from: '2026-12-14', to: '2027-03-13' }, '2026-12-10')).toBeNull();
    expect(stayProblem(offer, { from: '2026-12-14', to: '2027-03-14' }, '2026-12-10')).toBe('tooLong');
    expect(stayProblem(offer, { from: '2026-12-09', to: '2027-01-10' }, '2026-12-10')).toBe('startPast');
    expect(stayProblem(offer, { from: '2026-12-14', to: '2026-12-13' }, '2026-12-10')).toBe('untilBeforeFrom');
    expect(stayProblem(offer, undefined, '2026-12-10')).toBe('noDates');
  });
  it('the certificate covers the stay, or names the days it leaves out', () => {
    const c = (from: string, to: string) => [{ kind: 'medicalCertificate' as const, coversPeriod: { from, to } }];
    expect(certificateCover([], { from: '2026-12-14', to: '2027-01-22' }).state).toBe('none');
    expect(certificateCover([{ kind: 'medicalCertificate' }], { from: '2026-12-14', to: '2027-01-22' }).state).toBe('unknown');
    expect(certificateCover(c('2026-12-14', '2027-01-22'), { from: '2026-12-14', to: '2027-01-22' }).state).toBe('covers');
    expect(certificateCover(c('2026-12-14', '2027-01-15'), { from: '2026-12-14', to: '2027-01-22' })).toMatchObject({ state: 'partial', uncovered: [{ from: '2027-01-16', to: '2027-01-22' }] });
  });
  it('reminds five days before the end, once; an extension moves the end and clears the reminder', () => {
    const g: Grant = { id: 'G-M', requestId: 'R-M', employeeId: 'E-1', offerId: 'med', kind: 'permit', from: '2026-12-14', to: '2027-01-22' };
    const offers = [{ id: 'med', maxStayDays: 90 }];
    expect(endRemindersDue([g], offers, '2027-01-16')).toHaveLength(0);
    expect(endRemindersDue([g], offers, '2027-01-17')).toHaveLength(1);
    expect(endRemindersDue([{ ...g, endReminderAt: '2027-01-17T07:00:00+01:00' }], offers, '2027-01-18')).toHaveLength(0);
    const e = extendedGrant({ ...g, endReminderAt: 'x' }, { id: 'R-X', period: { from: '2027-01-23', to: '2027-02-20' } }, '2027-01-18T09:00:00+01:00', 'desk');
    expect(e).toMatchObject({ id: 'G-M', to: '2027-02-20' });
    expect(e.endReminderAt).toBeUndefined();
    expect(e.changes?.[0]).toMatchObject({ action: 'terms', from: '2027-01-23', before: { to: '2027-01-22' } });
  });
});

describe('B6 PT subsidy sentence (Y8)', () => {
  it('a start during the year says the prorated amount; a whole year keeps the yearly words', () => {
    expect(subsidyPayOf(subsidy('2026-12-15', '2027-12-14'), PT, '2026-12-10')!.prorated).toBe(false);
    expect(yearlyAmountFor(600, '2027-02-01', '2027-12-31', '2026-12-10')!.prorated).toBe(true);
  });
});
