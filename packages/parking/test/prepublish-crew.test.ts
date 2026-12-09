/**
 * Wave C review: the pre-publish check reads a K2 crew request's crew, not the old T3 partner list.
 */
import { describe, expect, it } from 'vitest';
import { isCarpoolPending, prepublishCheck } from '../src/contract/prepublish.js';
import { askedOf } from '../src/contract/deskTask.js';
import type { CarpoolCrew, Offer, ParkingRequest, Round } from '../src/types.js';

const round = { id: 'RD-1', kind: 'yearly', closesAt: '2026-12-31T00:00:00Z', carParkIds: ['g'], covers: { from: '2027-01-01', to: '2027-12-31' } } as unknown as Round;
const driver = (extra: Partial<ParkingRequest> = {}): ParkingRequest =>
  ({ id: 'R-1', employeeId: 'E-1', roundId: 'RD-1', status: 'submitted', inbox: [], createdAt: '2026-12-01T00:00:00Z', carParkId: 'g', period: { from: '2027-01-01', to: '2027-12-31' }, declared: {}, proofs: [], crewId: 'CREW-1', ...extra }) as unknown as ParkingRequest;
const crew = (states: CarpoolCrew['passengers'][number]['state'][]): Pick<CarpoolCrew, 'id' | 'passengers'> => ({
  id: 'CREW-1',
  passengers: states.map((state, i) => ({ employeeId: `E-${i + 2}`, state, invitedAt: '2026-12-01T00:00:00Z', invitedVia: 'match' })),
});
// An old T3 partner list that still says "not confirmed".
const stale = { carpool: { partners: [{ employeeId: 'E-9', confirmed: false }] } } as unknown as Partial<ParkingRequest>;

describe('pre-publish check with K2 crews', () => {
  it('a crew with a confirmed passenger is not pending, whatever the old partner list says', () => {
    const r = driver(stale);
    expect(isCarpoolPending(r, crew(['confirmed', 'invited']))).toBe(false);
    const check = prepublishCheck(round, [r], (id) => id, undefined, [crew(['confirmed', 'invited'])]);
    expect(check.counts.carpoolPending).toBe(0);
  });

  it('a crew whose passengers are all still invited is pending', () => {
    const check = prepublishCheck(round, [driver({ inbox: ['carpoolPartner'] })], (id) => id, undefined, [crew(['invited', 'invited'])]);
    expect(check.counts.carpoolPending).toBe(1);
  });

  it('a request with no crew still reads its partners (older data)', () => {
    expect(isCarpoolPending(driver({ ...stale, crewId: undefined }))).toBe(true);
  });

  it('asked lists the crew passengers', () => {
    const offer = { type: 'carpool', carParkIds: ['g'] } as unknown as Offer;
    const a = askedOf(driver(stale), offer, (id) => id, undefined, crew(['confirmed', 'invited', 'left']));
    expect(a.partners).toEqual([
      { employeeId: 'E-2', name: 'E-2', confirmed: true, declined: false },
      { employeeId: 'E-3', name: 'E-3', confirmed: false, declined: false },
    ]);
  });
});
