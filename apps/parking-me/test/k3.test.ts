import { describe, expect, it } from 'vitest';
import type { CarpoolMatch, MyCrew, MyOffer } from '@pareto/parking/contract';
import { vehiclesAfter } from '@pareto/parking/contract';
import type { Employee, Offer } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { matchAction, profileBody, profileDraft, profileMissing, shownAs, sortMatches } from '../src/lib/carpool.js';
import { loosesCheck, rowsOf, vehiclesBody, vehiclesMissing } from '../src/lib/vehicles.js';
import { emptyForm, firstPlate, moveCarPark, ranksCarParks, requestBody, showsEvWish } from '../src/lib/offers.js';

const fx = loadFixtures();
const offer = (id: string) => fx.company.offers.find((o) => o.id === id)! as Offer;
const my = (o: Offer): MyOffer => ({ offer: o, status: 'eligible', reasons: [], givesUp: [] });
const car = { plate: 'VD 771 204', kind: 'car' as const, seats: 5 };

describe('K3 vehicles', () => {
  it('checks plates, duplicates and seats, and writes plates one way', () => {
    expect(vehiclesMissing([{ plate: 'VD 1', kind: 'car', seats: '', checked: false }])).toEqual([]);
    expect(vehiclesMissing([{ plate: 'x', kind: 'car', seats: '12', checked: false }]).sort()).toEqual(['m.veh.miss.plate', 'm.veh.miss.seats']);
    expect(vehiclesMissing([{ plate: 'vd 1', kind: 'car', seats: '', checked: false }, { plate: 'VD1', kind: 'ev', seats: '', checked: false }])).toEqual(['m.veh.miss.twice']);
    expect(vehiclesBody([{ plate: ' vd  482117', kind: 'ev', seats: '', checked: false }])).toEqual({ vehicles: [{ plate: 'VD 482117', kind: 'ev' }] });
  });
  it('keeps the desk check while plate and kind stay', () => {
    const e = { vehicles: [{ plate: 'VD 1', kind: 'car', checkedAt: '2026-11-01T10:00:00Z' }] } as Employee;
    expect(vehiclesAfter(e, { vehicles: [{ plate: 'vd 1', kind: 'car' }] })[0]!.checkedAt).toBe('2026-11-01T10:00:00Z');
    expect(vehiclesAfter(e, { vehicles: [{ plate: 'VD 1', kind: 'ev' }] })[0]!.checkedAt).toBeUndefined();
    expect(loosesCheck({ ...rowsOf(e.vehicles!)[0]!, kind: 'ev' }, e.vehicles!)).toBe(true);
  });
});

describe('K3 carpool profile', () => {
  it('starts off, Monday to Friday, from the commute window, leaving 9 hours later', () => {
    const d = profileDraft(null, [car], { from: '07:40', to: '08:00' });
    expect(d).toMatchObject({ optedIn: false, role: 'either', plate: 'VD 771 204', seatsOffered: 3, days: ['mon', 'tue', 'wed', 'thu', 'fri'], departFrom: '16:40', departTo: '17:00', pickUp: 'home' });
    expect(profileMissing(d, [car])).toEqual([]);
  });
  it('asks a driver for a car and a station for its place; opting out always saves', () => {
    const d = { ...profileDraft(null, [], undefined), optedIn: true, role: 'driver' as const, pickUp: 'station' as const, days: [] };
    expect(profileMissing(d, []).sort()).toEqual(['m.cpp.miss.car', 'm.cpp.miss.days', 'm.cpp.miss.pickUp']);
    expect(profileMissing({ ...d, optedIn: false }, [])).toEqual([]);
  });
  it('sends no car for a passenger and caps seats at the car', () => {
    const d = { ...profileDraft(null, [car]), optedIn: true, seatsOffered: 9 };
    expect(profileBody({ ...d, role: 'passenger' }, [car])).not.toHaveProperty('plate');
    expect(profileBody({ ...d, role: 'driver' }, [car])).toMatchObject({ plate: 'VD 771 204', seatsOffered: 4, pickUp: { kind: 'home' } });
  });
  it('shows colleagues first name and initial only', () => {
    expect(shownAs('Sofia', 'martins')).toBe('Sofia M.');
  });
});

describe('K3 matches', () => {
  const m = (x: Partial<CarpoolMatch>): CarpoolMatch => ({ matchId: 'm1', displayName: 'Léo B.', area: 'Poliez-le-Grand', role: 'passenger', detourMin: 8, detourPct: 21, arriveGapMin: 0, departGapMin: 0, fit: 'ok', daysInCommon: ['mon'], ...x });
  const crew = (seatsLeft: number, me: MyCrew['me'] = 'driver'): MyCrew => ({ crew: { id: 'C', status: 'forming', seats: 3, permitRequestId: 'R' }, me, driver: { name: 'Sofia Martins' }, passengers: [], seatsLeft });
  it('offers an invite only to a driver with a seat left', () => {
    expect(matchAction(m({}), crew(1))).toBe('invite');
    expect(matchAction(m({}), crew(0))).toBe('full');
    expect(matchAction(m({}), null)).toBe('askPermitFirst');
    expect(matchAction(m({ state: 'invited' }), crew(1))).toBe('invited');
    // 10 Dec "Ask to ride": a passenger asks a driver on their way, unless already in a crew.
    expect(matchAction(m({ role: 'driver' }), null)).toBe('askRide');
    expect(matchAction(m({ role: 'driver', state: 'asked' }), null)).toBe('asked');
    expect(matchAction(m({ role: 'driver' }), crew(0, 'passenger'))).toBe('waitForDriver');
  });
  it('lists good fits first, then the smaller detour', () => {
    expect(sortMatches([m({ matchId: 'a', detourMin: 1 }), m({ matchId: 'b', fit: 'good', detourMin: 5 }), m({ matchId: 'c', fit: 'good', detourMin: 2 })]).map((x) => x.matchId)).toEqual(['c', 'b', 'a']);
  });
});

describe('K3 request wishes', () => {
  // Sites (10 Dec): Renens has two car parks for the yearly permit; Lausanne HQ one.
  const yearly = offer('yearly-permit-renens');
  it('ranks car parks for a permit with several, and asks for the first', () => {
    expect(ranksCarParks(yearly)).toBe(true);
    expect(ranksCarParks(offer('yearly-permit-lhq'))).toBe(false);
    expect(ranksCarParks(offer('pt-subsidy'))).toBe(false);
    const prefs = moveCarPark(yearly.carParkIds, 'prail-renens', -1);
    expect(prefs[0]).toBe('prail-renens');
    expect(moveCarPark(prefs, 'prail-renens', -1)).toEqual(prefs);
    const f = { ...emptyForm(yearly, '2026-12-09'), carParkPrefs: prefs, carParkId: prefs[0]!, plate: 'VD 196 481', ev: true, understood: true };
    const body = requestBody(my(yearly), f, '2026-12-09');
    expect(body.carParkId).toBe('prail-renens');
    expect(body.wishes).toEqual({ ev: true, carParkPrefs: prefs });
  });
  it('shows the EV wish only with an EV or plug-in hybrid', () => {
    expect(showsEvWish(yearly, [{ kind: 'car' }])).toBe(false);
    expect(showsEvWish(yearly, [{ kind: 'car' }, { kind: 'phev' }])).toBe(true);
    expect(showsEvWish(offer('pt-subsidy'), [{ kind: 'ev' }])).toBe(false);
  });
  it('fills the plate from the first car', () => {
    expect(firstPlate([{ plate: 'VD 1', kind: 'motorbike' }, { plate: 'VD 2', kind: 'ev' }])).toBe('VD 2');
    expect(firstPlate([])).toBe('');
  });
});
