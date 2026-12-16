import { describe, expect, it } from 'vitest';
import { addressOfLabel } from '../../src/contract/index.js';
import { backToRound, lastDayHeld, oneOffPeriod, routeOf } from '../../src/process.js';
import { proofTimingOf } from '../../src/config.js';
import type { Offer, ParkingRequest, Round } from '../../src/types.js';

const offer = (o: Partial<Offer>) => ({ type: 'ptSubsidy', process: 'instant', documents: [], ...o }) as Pick<Offer, 'type' | 'process' | 'documents'>;
const req = (r: Partial<ParkingRequest>) => ({ status: 'submitted', inbox: [], ...r }) as ParkingRequest;

describe('routeOf (R2)', () => {
  it('names where each offer sends a request', () => {
    expect(routeOf(offer({ type: 'bikeSubsidy', documents: ['bikeInvoice'] }))).toBe('deskChecksFirst');
    expect(routeOf(offer({ documents: ['ptReceipt'] }))).toBe('instantSpotCheck');
    expect(routeOf(offer({ type: 'mobilityBudget' }))).toBe('instant');
    expect(routeOf(offer({ type: 'carpool' }))).toBe('partners');
    expect(routeOf(offer({ type: 'yearlyPermit', process: 'tieredRound' }))).toBe('round');
    expect(routeOf(offer({ type: 'monthlyPermit', process: 'firstCome' }))).toBe('firstCome');
    expect(routeOf(offer({ process: 'deskReview' }))).toBe('deskReview');
  });
  it('follows the request once it is open', () => {
    const carpool = offer({ type: 'carpool' });
    expect(routeOf(carpool, req({ status: 'needsCheck', inbox: ['carpoolPartner'] }))).toBe('partners');
    expect(routeOf(offer({ process: 'deskReview' }), req({ status: 'needsCheck', inbox: ['manualProcess'] }))).toBe('deskReview');
    expect(routeOf(offer({ type: 'yearlyPermit', process: 'tieredRound' }), req({ late: true, status: 'waitlisted' }))).toBe('lateWaitlist');
  });
  it('X0 proofTiming wins over the default', () => {
    expect(proofTimingOf({ documents: ['ptReceipt'], proofTiming: 'before' })).toBe('before');
    expect(proofTimingOf({ documents: ['bikeInvoice'] })).toBe('before');
    expect(routeOf(offer({ type: 'bikeSubsidy', documents: ['bikeInvoice'], proofTiming: 'after' } as Partial<Offer>))).toBe('instantSpotCheck');
  });
});

describe('backToRound', () => {
  const round = { id: 'R27', kind: 'yearly', offerId: 'yearly-permit-lhq', carParkIds: ['cp'], closesAt: '2026-10-31T23:59:00+01:00', covers: { from: '2027-01-01', to: '2027-12-31' }, status: 'simulated' } as Round;
  const r = req({ offerId: 'yearly-permit-lhq', carParkId: 'cp', period: { from: '2027-01-01', to: '2027-12-31' }, createdAt: '2026-10-20T12:10:00+01:00', status: 'needsCheck' });
  it('keeps the original date: on time', () => expect(backToRound(r, [round])).toMatchObject({ roundId: 'R27', status: 'submitted', createdAt: r.createdAt }));
  it('late only when sent after the close', () => expect(backToRound({ ...r, createdAt: '2026-11-02T09:00:00+01:00' }, [round])?.late).toBe(true));
  it('a published round cannot take it', () => expect(backToRound(r, [{ ...round, status: 'published' }])).toBeNull());
});

describe('dates and addresses', () => {
  it('a withdrawal never ends before the attribution starts', () => {
    expect(lastDayHeld({ from: '2026-12-09' }, '2026-12-09')).toBe('2026-12-09');
    expect(lastDayHeld({ from: '2027-01-01' }, '2026-12-09')).toBe('2026-12-31');
    expect(lastDayHeld({ from: '2026-01-01' }, '2026-12-09', '2026-12-31')).toBe('2026-12-31');
  });
  it('a bike subsidy runs 3 years from the day it is decided', () => expect(oneOffPeriod({ subsidy: { capChf: 600, per: 'purchase', everyYears: 3 } }, '2026-12-09')).toEqual({ from: '2026-12-09', to: '2029-12-08' }));
  it('keeps the house number of a picked address', () => {
    expect(addressOfLabel('Rue de Bourg 27, 1003 Lausanne')).toEqual({ address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne' });
    expect(addressOfLabel('Lausanne')).toBeNull();
  });
});
