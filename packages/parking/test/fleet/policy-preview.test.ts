import { describe, expect, it } from 'vitest';
import { companyConfigProblems, companyConfigOf, TRAVEL_DEFAULTS, travelPolicyProblems } from '../../src/config.js';
import { policyPreview, sampleTrips } from '../../src/contract/index.js';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { apiFetch, apiHandler, type ApiHandler } from '../../../../apps/parking-api/test/support/handler.js';

const fx = loadFixtures();
const trips = fx.fleet!.trips;
const store = (travel?: typeof TRAVEL_DEFAULTS) => ({
  trips: () => trips,
  employee: (id: string) => {
    const e = fx.employees.employees.find((x) => x.id === id);
    return e && { ...e, ptPass: fx.fleet!.passes?.[id] };
  },
  config: () => ({ ...companyConfigOf(fx.company.company), ...(travel ? { travel } : {}) }),
});

describe('F9 travel policy', () => {
  it('checks a policy', () => {
    expect(travelPolicyProblems(TRAVEL_DEFAULTS)).toEqual([]);
    expect(travelPolicyProblems({ ...TRAVEL_DEFAULTS, ownCar: { kmAllowanceChf: -1, allowed: 'always' } })).toHaveLength(1);
    expect(travelPolicyProblems({ ...TRAVEL_DEFAULTS, modeOrder: ['pt', 'pt'] })).toHaveLength(1);
    const c = companyConfigOf(fx.company.company);
    expect(companyConfigProblems({ ...c, travel: { ...TRAVEL_DEFAULTS, claims: { autoApproveWithinPct: 200, withinDays: 30 } } })).toContain('travel.claims needs autoApproveWithinPct (0-100) and withinDays (1 or more)');
  });

  it('demo trips keep the facts their search knew; samples start with Ines', () => {
    const s = sampleTrips(trips);
    expect(s.length).toBeGreaterThanOrEqual(4);
    expect(s[0]!.employeeId).toBe('E-0001');
    expect(new Set(s.map((t) => t.to.label)).size).toBe(s.length);
  });

  it('the saved policy gives the options the trip stored', () => {
    const p = policyPreview({ policy: TRAVEL_DEFAULTS }, store());
    const trip = trips.find((t) => t.id === p.tripId)!;
    expect(p.changed).toEqual([]);
    expect(p.options.map((o) => [o.id, o.verdict.level, o.costChf])).toEqual(trip.options.map((o) => [o.id, o.verdict.level, o.costChf]));
  });

  it('a stricter policy changes verdicts and costs and says which', () => {
    const strict = { ...TRAVEL_DEFAULTS, fleetCar: { minSavedMin: 600, minPtDeparturesPerHour: 0, withReason: false }, ptRefund: { basis: 'fullFare' as const, firstClassAboveMin: null } };
    const p = policyPreview({ policy: strict }, store());
    const car = p.options.find((o) => o.mode === 'fleetCar' && o.verdict.level !== 'notOffered');
    if (car) expect(car.verdict.level).toBe('approval');
    expect(p.changed.length).toBeGreaterThan(0);
    const pt = p.options.find((o) => o.id === 'pt')!;
    const ptBefore = p.before!.find((o) => o.id === 'pt')!;
    if (ptBefore.costChf > 0) expect(pt.costChf).toBeGreaterThan(ptBefore.costChf);
  });

  it('the API answers the preview, desk only', async () => {
    const api = apiHandler(fx);
    const body = { policy: { ...TRAVEL_DEFAULTS, fleetBike: { maxKm: 1 } } };
    const r = await api.handle({ method: 'POST', url: '/api/travel/policy/preview', headers: { 'X-Demo-User': 'desk-mobility' }, body });
    expect(r.status).toBe(200);
    const e = await api.handle({ method: 'POST', url: '/api/travel/policy/preview', headers: { 'X-Demo-User': 'E-0001' }, body });
    expect(e.status).toBeGreaterThanOrEqual(400);
  });
});
