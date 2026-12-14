import { describe, expect, it } from 'vitest';
import type { CommuteRecord, ModeFigures } from '../src/fixtures.js';
import {
  carpoolCrewList,
  DEFAULT_INSIGHTS_OPTIONS,
  FACTORS_VERSION,
  insightsView,
  modalSplit,
  runFinder,
  scope3,
  scope3Csv,
  shuttleCandidates,
  type InsightsInput,
} from '../src/insights/index.js';
import { loadFixtures } from '../src/node/loadFixtures.js';
import { companyConfigOf, defaultConfig } from '../src/config.js';
import type { CompanyConfig, Employee, Grant, Site, SurveyAnswer } from '../src/types.js';

// --- Hand-written cases -------------------------------------------------------------------------

const SITE = { lat: 46.5186, lon: 6.6297 };

/** The configuration the hand-written cases run on (C1). */
const config: CompanyConfig = {
  ...defaultConfig('Europe/Zurich'),
  releaseCredit: { chf: 4, onlyWhenRebooked: false },
  exclusionZone: { maxWalkMin: 30 },
  privacyThreshold: 2,
  carpool: { ...defaultConfig().carpool, maxDetourMin: 10, maxDetourPct: 15, arrivalWindowMin: 15, crewMin: 2, crewMax: 4 },
  shuttle: { minPeople: 3, windowMin: 30, vehicleHourChf: 100 },
};

const sites: Site[] = [
  {
    id: 'hq',
    name: 'HQ',
    address: '',
    location: SITE,
    openingHours: { from: '05:00', to: '22:00' },
    arrivalWindow: { from: '07:30', to: '08:00' },
    shifts: [{ id: 'early', name: { fr: 'Tôt' }, start: '05:00', end: '13:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] }],
  },
];

function emp(id: string, home: { lat: number; lon: number }, extra: Partial<Employee> = {}): Employee {
  return {
    id,
    firstName: id,
    lastName: 'Test',
    email: `${id}@x.ch`,
    language: 'fr',
    siteId: 'hq',
    department: 'R&D',
    costCentre: 'CC',
    contractPct: 100,
    workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:00', end: '17:00' },
    home: { address: '', postcode: '', town: `Town ${id}`, location: home, quality: 'exact' },
    hr: { grade: 'G5', seniorityYears: 1, hiredOn: '2020-01-01', onCall: false, shiftWork: false, companyCar: false },
    declared: {},
    ...extra,
  };
}

const fig = (minutes: number, km: number): ModeFigures => ({ minutes, changes: 0, km, yearlyChf: 0, co2KgPerYear: 0 });

function rec(employeeId: string, home: { lat: number; lon: number }, o: { pt: number; car: number; km: number; bikeClimb?: number; firstPt?: string | null; segment?: CommuteRecord['segment']; parkRail?: { driveMin: number; minutes: number } }): CommuteRecord {
  return {
    employeeId,
    siteId: 'hq',
    arrivalWindow: { from: '07:30', to: '08:00' },
    homeKm: o.km / 1.3,
    modes: {
      pt: fig(o.pt, o.km),
      car: fig(o.car, o.km),
      bike: o.km <= 25 ? fig(Math.round(o.km * 4), o.km) : null,
      ebike: o.km <= 35 ? fig(Math.round(o.km * 3), o.km) : null,
      parkRail: o.parkRail ? fig(o.parkRail.minutes, o.km) : null,
      walk: null,
    },
    ptCarRatio: Math.round((o.pt / o.car) * 100) / 100,
    segment: o.segment ?? 'noAlternative',
    firstPtArrival: o.firstPt === undefined ? '06:00' : o.firstPt,
    bikeClimbM: o.bikeClimb ?? 100,
    parkRail: o.parkRail ? { station: 'Gare', driveMin: o.parkRail.driveMin, location: home } : null,
    carRoute: { coordinates: [[home.lon, home.lat], [SITE.lon, SITE.lat]], km: o.km, minutes: o.car - 4 },
  };
}

const permit = (employeeId: string): Grant => ({ id: `G-${employeeId}`, requestId: 'R', employeeId, offerId: 'yearly-permit-lhq', kind: 'permit', from: '2026-01-01', to: '2026-12-31' });

function input(employees: Employee[], commutes: CommuteRecord[], grants: Grant[] = [], survey: SurveyAnswer[] = []): InsightsInput {
  return { config, employees, commutes, grants, survey, sites, today: '2026-12-09' };
}

// A point due north of the site, d km away.
const north = (d: number) => ({ lat: SITE.lat + d / 111.2, lon: SITE.lon });

describe('finders', () => {
  const a = emp('A', north(15));
  const b = emp('B', north(10));
  const c = emp('C', north(5), { workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '05:00', end: '13:00', shiftId: 'early' } });
  const d = emp('D', north(3));
  const records = [
    rec('A', a.home.location!, { pt: 70, car: 25, km: 20, bikeClimb: 400, parkRail: { driveMin: 10, minutes: 50 } }),
    rec('B', b.home.location!, { pt: 30, car: 25, km: 13 }),
    rec('C', c.home.location!, { pt: 35, car: 20, km: 7, firstPt: '05:40' }),
    rec('D', d.home.location!, { pt: 20, car: 12, km: 4, bikeClimb: 50 }),
  ];
  const inp = input([a, b, c, d], records, [permit('A'), permit('B')]);

  it('bad PT: ratio at least 2, or PT over 60 min, or PT after the start', () => {
    const r = runFinder('badPt', inp);
    expect(r.employeeIds.sort()).toEqual(['A', 'C']);
    expect(r.count).toBe(2);
  });

  it('could switch: holds a permit and ratio at most 1.3', () => {
    const r = runFinder('couldSwitch', inp);
    expect(r.count).toBe(1);
    expect(r.employeeIds).toEqual(['B']); // the desk sees everyone
    expect(runFinder('couldSwitch', { ...inp, audience: 'shared' }).employeeIds).toEqual([]);
  });

  it('shift gap uses the shift start, not the usual arrival', () => {
    expect(runFinder('shiftGap', inp).employeeIds).toEqual(['C']);
  });

  it('bike potential: within the e-bike distance and under the climb limit', () => {
    expect(runFinder('bikePotential', inp).employeeIds.sort()).toEqual(['B', 'C', 'D']);
  });

  it('park and rail: short drive and the train beats PT by 5 min', () => {
    const r = runFinder('parkRail', inp);
    expect(r.count).toBe(1);
    expect(r.condition).toMatchObject({ field: 'parkRailExists', op: 'isTrue' });
  });

  it('finder conditions are saveable rules with the option thresholds', () => {
    const r = runFinder('badPt', { ...inp, options: { badPt: { ptCarRatio: 3, ptMin: 90, minConnections: 2 } } });
    expect(r.condition).toEqual({
      all: [
        { not: { field: 'walkMin', op: 'lte', value: 20 } },
        {
          any: [
            { all: [{ field: 'ptCarRatio', op: 'gte', value: 3 }, { not: { field: 'ptMin', op: 'lte', value: 30 } }] },
            { field: 'ptMin', op: 'gt', value: 90 },
            { field: 'shiftGapMin', op: 'gt', value: 0 },
            { field: 'ptConnections', op: 'lt', value: 2 },
          ],
        },
      ],
    });
    expect(r.employeeIds).toEqual(['C']);
  });

  it('bad PT and shift gap leave out people who walk to work, and short PT trips with a high ratio', () => {
    // W lives next to the site: no PT trip (the router walks), so the ratio is the 9.99 placeholder and no PT arrives.
    const w = emp('W', north(0.3));
    const wRec = rec('W', w.home.location!, { pt: 10, car: 4, km: 0.4, firstPt: null });
    wRec.modes = { ...wRec.modes, pt: null, walk: fig(6, 0.4) };
    wRec.ptCarRatio = 9.99;
    // S: 15 min by PT against 6 by car; the ratio is 2.5 but 15 min is no bad PT.
    const s = emp('S', north(2));
    const sRec = rec('S', s.home.location!, { pt: 15, car: 6, km: 2.5 });
    // N: far, no PT at all and no walk: still bad PT.
    const n = emp('N', north(25));
    const nRec = rec('N', n.home.location!, { pt: 10, car: 30, km: 30, firstPt: null });
    nRec.modes = { ...nRec.modes, pt: null };
    nRec.ptCarRatio = 9.99;
    // L: a 30 min walk is past the walk limit, so the walk does not excuse a 70 min PT trip.
    const l = emp('L', north(2.2));
    const lRec = rec('L', l.home.location!, { pt: 70, car: 8, km: 2.4 });
    lRec.modes = { ...lRec.modes, walk: fig(30, 2.4) };
    const more = input([w, s, n, l], [wRec, sRec, nRec, lRec]);
    expect(runFinder('badPt', more).employeeIds.sort()).toEqual(['L', 'N']);
    expect(runFinder('shiftGap', more).employeeIds).toEqual(['N']);
  });

  it('hides ids when the caller may not see them, and small groups when shared', () => {
    expect(runFinder('badPt', inp, { withIds: false }).employeeIds).toEqual([]);
    const shared = runFinder('badPt', { ...inp, audience: 'shared', config: { ...config, privacyThreshold: 3 } });
    expect(shared).toMatchObject({ count: 2, employeeIds: [] });
  });
});

describe('carpool', () => {
  // Three drivers on one road north of the site, one off to the east, one starting much later.
  const people = [emp('F', north(20)), emp('M', north(12)), emp('N', north(6)), emp('E', { lat: SITE.lat + 0.05, lon: SITE.lon + 0.15 }), emp('L', north(11), { workPattern: { weekdays: ['mon'], start: '10:00', end: '18:00' } })];
  const recs = people.map((p) => rec(p.id, p.home.location!, { pt: 80, car: 30, km: Math.round(Math.hypot((p.home.location!.lat - SITE.lat) * 111, (p.home.location!.lon - SITE.lon) * 76) * 1.3) }));
  const inp = input(people, recs, people.map((p) => permit(p.id)));

  it('picks up colleagues on the way, in route order, within the window', () => {
    const crews = carpoolCrewList(inp);
    expect(crews).toHaveLength(1);
    expect(crews[0]!.members).toEqual(['F', 'M', 'N']);
  });

  it('respects the crew size', () => {
    const crews = carpoolCrewList({ ...inp, config: { ...config, carpool: { ...config.carpool, crewMax: 2 } } });
    expect(crews.map((c) => c.members)).toEqual([['F', 'M']]);
  });

  it('keeps declared partners together', () => {
    const withPartners = people.map((p) => (p.id === 'M' || p.id === 'N' ? { ...p, declared: { carpoolPartnerIds: [p.id === 'M' ? 'N' : 'M'] } } : p));
    const crews = carpoolCrewList({ ...inp, employees: withPartners });
    expect(crews.map((c) => c.members)).toEqual([['M', 'N']]);
  });

  it('keeps a one-sided declaration together too', () => {
    const one = people.map((p) => (p.id === 'M' ? { ...p, declared: { carpoolPartnerIds: ['N'] } } : p));
    expect(carpoolCrewList({ ...inp, employees: one }).map((c) => c.members)).toEqual([['M', 'N']]);
  });

  it('hides crew members from a caller without ids, or under the threshold, and keeps the counts', () => {
    const hidden = insightsView('hq', inp, { withIds: false }).carpool[0]!;
    expect(hidden).toMatchObject({ people: 3, crews: [[]], spacesFreed: 2 });
    expect(insightsView('hq', { ...inp, config: { ...config, privacyThreshold: 4 } }).carpool[0]!.crews).toEqual([['F', 'M', 'N']]); // desk
    const small = insightsView('hq', { ...inp, audience: 'shared', config: { ...config, privacyThreshold: 4 } }).carpool[0]!;
    expect(small.crews).toEqual([[]]);
  });

  it('leaves out people living inside the exclusion zone: they cannot park anyway', () => {
    const near = emp('Z', north(1));
    const all = [...people, near];
    const zRec = rec('Z', near.home.location!, { pt: 15, car: 6, km: 2 });
    // No minimum rider share here: Z lives 2 km out, far less than a third of the drivers' way.
    const withNear = { ...input(all, [...recs, { ...zRec, modes: { ...zRec.modes, walk: fig(25, 2) } }], all.map((p) => permit(p.id))), options: { carpoolRiderShare: 0 } };
    // Without a zone Z rides along (on the way, last pick-up); with the 30 min walk zone Z (25 min) does not.
    expect(carpoolCrewList({ ...withNear, config: { ...config, exclusionZone: { maxWalkMin: 0 } } }).flatMap((c) => c.members)).toContain('Z');
    const crews = carpoolCrewList({ ...withNear, config: { ...config, exclusionZone: { maxWalkMin: 30 } } });
    expect(crews.flatMap((c) => c.members)).not.toContain('Z');
  });

  it('groups crews by corridor with the spaces they free', () => {
    const v = insightsView('hq', inp);
    expect(v.carpool).toEqual([{ id: 'hq-north', name: 'North: Town F, Town M, Town N to HQ', nameParts: { direction: 'north', towns: ['Town F', 'Town M', 'Town N'], more: 0, site: 'HQ' }, people: 3, crews: [['F', 'M', 'N']], spacesFreed: 2, optedIn: 0 }]);
    expect(v.finders.find((f) => f.id === 'carpoolPotential')!.count).toBe(3);
  });
});

describe('shuttles', () => {
  // Feeders are off since I6 (last mile only); these tests keep them on to check the feeder rules.
  const sc = (i: Parameters<typeof shuttleCandidates>[0]) => shuttleCandidates({ ...i, options: { ...i.options, shuttleFeeder: true } });
  // Four bad-PT homes close together, 8 km out; arrive 07:30 to 08:00.
  const people = [0, 1, 2, 3].map((i) => emp(`S${i}`, { lat: north(8).lat + i * 0.005, lon: SITE.lon + i * 0.003 }, { workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '07:45', end: '17:00' } }));
  const recs = people.map((p) => ({ ...rec(p.id, p.home.location!, { pt: 60, car: 20, km: 11 }), ptLastLeg: { from: 'Gare', mode: 'walk' as const, minutes: 14 } }));

  it('finds a feeder and a last-mile line with cost and spaces freed', () => {
    const out = sc(input(people, recs, [permit('S0'), permit('S1')]));
    const feeder = out.find((s) => s.kind === 'feeder')!;
    // No Park and Rail station among them: picked up in their main town.
    expect(feeder).toMatchObject({ people: 4, window: { from: '07:30', to: '08:00' }, runs: 1, spacesFreed: 2, from: 'Town S0', name: 'Town S0 → HQ' });
    expect(feeder.belowMin).toBeUndefined();
    // One vehicle, four legs of (20 + 10) min a day, 220 days, CHF 100 an hour.
    expect(feeder.yearlyCostChf).toBe(44000);
    const last = out.find((s) => s.kind === 'lastMile')!;
    expect(last).toMatchObject({ people: 4, from: 'Gare', name: 'Gare → HQ', window: { from: '07:30', to: '08:00' }, runs: 1 });
  });

  it('picks a feeder up at the Park and Rail station nearest the group', () => {
    const withStation = recs.map((r, i) => ({ ...r, parkRail: { station: i < 2 ? 'Far Halt' : 'Near Halt', driveMin: 5, location: i < 2 ? north(20) : north(8.2) } }));
    const feeder = sc(input(people, withStation)).find((s) => s.kind === 'feeder')!;
    expect(feeder).toMatchObject({ from: 'Near Halt', name: 'Near Halt → HQ' });
  });

  it('keeps groups from half the minimum as near misses, smaller ones not at all', () => {
    const out = sc({ ...input(people, recs), config: { ...config, shuttle: { ...config.shuttle!, minPeople: 5 } } });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((s) => s.belowMin)).toBe(true);
    expect(sc({ ...input(people, recs), config: { ...config, shuttle: { ...config.shuttle!, minPeople: 9 } } })).toEqual([]);
    // A minimum of 1 keeps groups of 1; shared, near misses stay at the privacy group size or more.
    const one = sc({ ...input(people.slice(0, 1), recs.slice(0, 1)), config: { ...config, shuttle: { ...config.shuttle!, minPeople: 1 } } });
    expect(one.map((s) => [s.kind, s.people, s.belowMin]).sort()).toEqual([['feeder', 1, undefined], ['lastMile', 1, undefined]]);
    const shared = { ...input(people, recs), audience: 'shared' as const, config: { ...config, privacyThreshold: 5, shuttle: { ...config.shuttle!, minPeople: 6 } } };
    expect(sc(shared)).toEqual([]);
  });

  it('gives two groups with the same pick-up different ids', () => {
    const twin = [0, 1, 2, 3].map((i) => emp(`T${i}`, { lat: north(8).lat + i * 0.005, lon: SITE.lon + 0.2 + i * 0.003 }, { workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '07:45', end: '17:00' } }));
    const twinRecs = twin.map((p) => ({ ...rec(p.id, p.home.location!, { pt: 60, car: 20, km: 11 }), ptLastLeg: null }));
    const all = [...people.map((p) => ({ ...p, home: { ...p.home, town: 'Same' } })), ...twin.map((p) => ({ ...p, home: { ...p.home, town: 'Same' } }))];
    const feeders = sc(input(all, [...recs, ...twinRecs])).filter((s) => s.kind === 'feeder');
    expect(feeders).toHaveLength(2);
    expect(new Set(feeders.map((s) => s.id)).size).toBe(2);
  });

  it('leaves out homes near the site and people who walk there', () => {
    // The same four homes 2 km out: no feeder (too near the site for one), the last mile stays.
    const close = [0, 1, 2, 3].map((i) => emp(`K${i}`, { lat: north(2).lat + i * 0.002, lon: SITE.lon }, { workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '07:45', end: '17:00' } }));
    const closeRecs = close.map((p) => ({ ...rec(p.id, p.home.location!, { pt: 70, car: 8, km: 2.6 }), ptLastLeg: { from: 'Gare', mode: 'walk' as const, minutes: 14 } }));
    expect(sc(input(close, closeRecs)).map((s) => s.kind)).toEqual(['lastMile']);
    const walkers = closeRecs.map((r) => ({ ...r, modes: { ...r.modes, walk: fig(15, 1.2) } }));
    expect(sc(input(close, walkers))).toEqual([]);
  });

  it('runs a last mile once per arrival window with people, first to last', () => {
    const spread = people.map((p, i) => ({ ...p, workPattern: { ...p.workPattern, start: i < 2 ? '07:10' : '08:10' } }));
    const last = sc(input(spread, recs)).find((s) => s.kind === 'lastMile')!;
    expect(last).toMatchObject({ people: 4, runs: 2, window: { from: '07:00', to: '08:30' } });
  });

  it('I6: last mile only by default; drivers moved by acceptance, space value, pays', () => {
    const out = shuttleCandidates(input(people, recs, [permit('S0'), permit('S1')]));
    expect(out.map((s) => s.kind)).toEqual(['lastMile']);
    const last = out[0]!;
    // PT 60 min less a 14 min walk plus a 7 min ride and 5 min wait = 58 min against 20 by car: +38 min, 10 % accept.
    // Four drivers (two permits, two with no alternative): 0.4 moved.
    expect(last.driversMoved).toBe(0.4);
    expect(last.spaceValueChf).toBe(Math.round(0.4 * 2100));
    expect(last.pays).toBe(false);
    const rich = shuttleCandidates({ ...input(people, recs, [permit('S0'), permit('S1')]), config: { ...config, spaceYearlyChf: 1_000_000 } })[0]!;
    expect(rich.pays).toBe(true);
  });
});

describe('aggregates', () => {
  it('shares within 30, 45 and 60 min; every hectare for the desk, small ones merged or hidden when shared', () => {
    const people = [emp('A', north(1)), emp('B', north(1)), emp('C', north(9))];
    const recs = [
      { ...rec('A', north(1), { pt: 25, car: 10, km: 2, segment: 'goodPt' }), hectare: 2538011600 },
      { ...rec('B', north(1), { pt: 50, car: 10, km: 2, segment: 'goodPt' }), hectare: 2538011600 },
      { ...rec('C', north(9), { pt: 70, car: 20, km: 12 }), hectare: 2538511700 },
    ];
    expect(insightsView('hq', input(people, recs)).cells.map((c) => [c.people, c.sizeM])).toEqual([[2, 100], [1, 100]]);
    const v = insightsView('hq', { ...input(people, recs), audience: 'shared' });
    expect(v.within.pt).toEqual({ m30: 33.3, m45: 33.3, m60: 66.7 });
    expect(v.cells).toHaveLength(1);
    // A: 25 min by PT against 10 by car is a high ratio on a short trip, not bad PT; B: 50 against 10 is.
    expect(v.cells[0]).toMatchObject({ people: 2, bySegment: { goodPt: 2, cycling: 0, noAlternative: 0 }, sizeM: 100, byFinder: expect.objectContaining({ badPt: 1 }), e: 2538050, n: 1160050 });
  });
});

describe('modal split', () => {
  const people = ['A', 'B', 'C', 'D'].map((id, i) => emp(id, north(2 + i * 4)));
  const recs = [
    rec('A', north(2), { pt: 20, car: 18, km: 3, segment: 'goodPt' }),
    rec('B', north(6), { pt: 30, car: 25, km: 8, segment: 'goodPt' }),
    rec('C', north(10), { pt: 75, car: 25, km: 13 }),
    rec('D', north(14), { pt: 80, car: 25, km: 18 }),
  ];
  const week = (m: SurveyAnswer['week']['mon'] & object, n = 5): SurveyAnswer['week'] =>
    Object.fromEntries((['mon', 'tue', 'wed', 'thu', 'fri'] as const).map((d, i) => [d, i < n ? m : { main: 'telework' }]));
  const ans = (employeeId: string, w: SurveyAnswer['week'], lever: 'yes' | 'maybe' | 'no' = 'no'): SurveyAnswer => ({
    employeeId,
    year: 2026,
    submittedAt: '2026-11-10T12:00:00+01:00',
    week: w,
    satisfaction: 3,
    willingness: [{ alternative: 'pt', lever: 'ptSubsidy75', answer: lever }],
  });
  const survey = [ans('A', week({ main: 'carAlone' }), 'yes'), ans('B', week({ main: 'pt' }, 4)), ans('C', week({ main: 'carAlone' }), 'maybe')];
  const inp = input(people, recs, [permit('A'), permit('C')], survey);

  it('shows allocated, modelled and declared side by side', () => {
    const m = modalSplit(inp);
    expect(m.allocated).toEqual([{ label: 'permit', count: 2, pct: 50 }, { label: 'none', count: 2, pct: 50 }]);
    expect(m.modelled).toEqual([{ label: 'carAlone', count: 2, pct: 50 }, { label: 'pt', count: 2, pct: 50 }]);
    // People, not person-days: B's week is 4 PT days and a telework day, 0.8 and 0.2 of a person.
    expect(m.declared).toEqual([{ label: 'carAlone', count: 2, pct: 66.7 }, { label: 'pt', count: 0.8, pct: 26.7 }, { label: 'telework', count: 0.2, pct: 6.7 }]);
    expect(m.survey).toMatchObject({ responded: 3, staff: 4 });
    expect(m.provisional).toBe(false);
  });

  it('lists the modelled-vs-declared gap', () => {
    const m = modalSplit({ ...inp, config: { ...config, privacyThreshold: 1 } });
    expect(m.gap.count).toBe(1);
    expect(m.gap.employeeIds).toEqual(['A']);
    expect(m.gap.sentence.en).toBe('1 people could take PT in under 1.3× their car time but declare driving');
  });

  it('counts realistic potential: yes or maybe, and the alternative within thresholds', () => {
    const w = modalSplit(inp).willingness.find((x) => x.lever === 'ptSubsidy75')!;
    expect(w).toEqual({ lever: 'ptSubsidy75', yes: 1, maybe: 1, realistic: 1 }); // C's PT is 3x the car
  });

  it('extrapolates to people who did not answer, from similar people', () => {
    const m = modalSplit({ ...inp, config: { ...config, privacyThreshold: 1 } });
    // D (no permit, noAlternative) takes the shares of B, the only non-permit answer at the site... after the segment stratum (none) fails.
    expect(m.coverage).toEqual({ surveyedPct: 75, benefitPct: 0, extrapolatedPct: 25, modelledPct: 0 });
    expect(m.declaredExtrapolated.find((p) => p.label === 'pt')!.count).toBe(1.6);
    // Surveyed and extrapolated people add up to the staff.
    expect(m.declaredExtrapolated.reduce((a, p) => a + p.count, 0)).toBeCloseTo(4, 5);
  });

  it('falls back to the modelled mode when nobody answered, whatever the threshold', () => {
    // Without benefits either: everyone from the modelled mode.
    const m = modalSplit({ ...inp, survey: [], grants: [], config: { ...config, privacyThreshold: 0 } });
    expect(m.coverage).toEqual({ surveyedPct: 0, benefitPct: 0, extrapolatedPct: 0, modelledPct: 100 });
    // A benefit held stands in for the missing answer (Cyprien, 10 Dec): the permit holders here.
    const withGrants = modalSplit({ ...inp, survey: [], config: { ...config, privacyThreshold: 0 } });
    expect(withGrants.coverage).toEqual({ surveyedPct: 0, benefitPct: 50, extrapolatedPct: 0, modelledPct: 50 });
  });

  it('counts only the latest answer per person and year, and only this year for coverage', () => {
    const fix = { ...survey[0]!, submittedAt: '2026-11-20T12:00:00+01:00', week: week({ main: 'pt' }) };
    const old = { ...ans('D', week({ main: 'pt' })), year: 2025 };
    const m = modalSplit({ ...inp, survey: [...survey, fix, old] });
    expect(m.trend.find((t) => t.year === 2026)!.carSharePct).toBe(33.3); // C's 5 car days of 15 (A corrected to PT)
    expect(m.survey.responded).toBe(3);
    expect(m.coverage!.surveyedPct).toBe(75);
  });

  it('observed: a half-day release keeps the holder in, and each person counts once', () => {
    const one = [emp('A', north(5))];
    const r = [rec('A', north(5), { pt: 20, car: 18, km: 3 })];
    const base = { ...input(one, r, [permit('A')]), bookings: [{ id: 'B1', employeeId: 'A', carParkId: 'p', date: '2026-12-07', part: 'am' as const, status: 'granted' as const, createdAt: '' }] };
    const rel = (part: 'am' | 'pm' | 'full', id = part) => ({ id, grantId: 'G-A', employeeId: 'A', carParkId: 'p', date: '2026-12-07', part, createdAt: '' });
    expect(modalSplit(base).observed!.carSharePct).toBe(100);
    expect(modalSplit({ ...base, bookings: base.bookings.map((b) => ({ ...b, status: 'cancelled' as const })), releases: [rel('am')] }).observed!.carSharePct).toBe(100);
    expect(modalSplit({ ...base, bookings: base.bookings.map((b) => ({ ...b, status: 'cancelled' as const })), releases: [rel('am'), rel('pm')] }).observed!.carSharePct).toBe(0);
  });

  it('filters by department', () => {
    expect(modalSplit(inp, { department: 'Sales' }).survey.staff).toBe(0);
  });
});

describe('scope 3 category 7', () => {
  const a = emp('A', north(10));
  const b = emp('B', north(10), { workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu'], start: '08:00', end: '17:00' }, contractPct: 80 });
  const recs = [rec('A', north(10), { pt: 40, car: 20, km: 10 }), rec('B', north(10), { pt: 40, car: 20, km: 10 })];
  const survey: SurveyAnswer[] = [
    { employeeId: 'A', year: 2026, submittedAt: '2026-11-01T00:00:00Z', week: { mon: { main: 'carAlone' }, tue: { main: 'carAlone' }, wed: { main: 'pt' }, thu: { main: 'pt' }, fri: { main: 'telework' } }, car: { fuel: 'petrol', occupants: 1 }, satisfaction: 3, willingness: [] },
  ];

  it('one-way km x 2 x days x mobitool factor, per site and mode', () => {
    const rows = scope3({ ...input([a], recs, [], survey) }, 2026);
    const car = rows.find((r) => r.mode === 'car')!;
    // 10 km x 2 x (2 days x 44 weeks) = 1,760 pkm at 298.284 g = 0.52 t
    expect(car).toMatchObject({ siteId: 'hq', personKm: 1760, days: 88, tCo2e: 0.52, method: 'distance-based' });
    expect(car.factor).toEqual({ key: 'car', gPerPkm: 298.28, version: FACTORS_VERSION });
    expect(car.coverage).toEqual({ surveyedPct: 100, benefitPct: 0, modelledPct: 0, extrapolatedPct: 0 });
    const pt = rows.find((r) => r.mode === 'pt')!;
    expect(pt.personKm).toBe(1760);
    expect(pt.factor.key).toBe('rail_regional 80% + bus_city 20%');
    expect(rows.find((r) => r.mode === 'telework')).toMatchObject({ personKm: 0, days: 44, tCo2e: 0 });
  });

  it('falls back to the modelled mode on the work pattern', () => {
    const rows = scope3(input([b], recs), 2026);
    expect(rows).toHaveLength(1);
    // B: no answer, noAlternative: car on 4 days x 44 weeks.
    expect(rows[0]).toMatchObject({ mode: 'car', days: 176, personKm: 3520, coverage: { modelledPct: 100 } });
  });

  it('divides the car factor by occupants for carpool and uses the electric factor', () => {
    const s: SurveyAnswer[] = [{ ...survey[0]!, week: { mon: { main: 'carpool' } }, car: { fuel: 'electric', occupants: 3 } }];
    const row = scope3(input([a], recs, [], s), 2026).find((r) => r.mode === 'carpool')!;
    expect(row.factor.gPerPkm).toBeCloseTo(143.665 / 3, 1);
  });

  it('writes CSV with the method and factor version', () => {
    const csv = scope3Csv(input([a], recs, [], survey), 2026);
    expect(csv.split('\n')[0]).toContain('Scope 3 category 7');
    expect(csv).toContain(FACTORS_VERSION);
    expect(csv).toContain('hq;car;1760;88;0.52;distance-based;100;0;0;car;298.28;');
  });

  it('defaults are settings, not constants', () => {
    expect(DEFAULT_INSIGHTS_OPTIONS.workingWeeksPerYear * 5).toBe(220);
  });
});

// --- Demo SA synthetic data ---------------------------------------------------------------------

describe('Demo SA', () => {
  const fx = loadFixtures();
  const demo: InsightsInput = {
    config: companyConfigOf(fx.company.company),
    employees: fx.employees.employees,
    commutes: fx.commutes.records,
    grants: fx.seed.grants,
    survey: fx.seed.survey,
    sites: fx.company.sites,
    offers: fx.company.offers,
    bookings: fx.seed.bookings,
    releases: fx.seed.releases,
    today: fx.company.demoToday,
  };
  const P = fx.employees.personas;
  const all = { ...demo, config: { ...demo.config, privacyThreshold: 0 } };

  it('puts each persona in the finder their story needs', () => {
    expect(runFinder('badPt', all).employeeIds).toContain(P.badPt);
    expect(runFinder('couldSwitch', all).employeeIds).toContain(P.couldSwitch);
    expect(runFinder('shiftGap', all).employeeIds).toContain(P.earlyShift);
    expect(runFinder('bikePotential', all).employeeIds).toContain(P.cyclist);
    expect(runFinder('parkRail', all).employeeIds).toContain(P.badPt);
  });

  it('keeps the carpool pair in one crew', () => {
    const crew = carpoolCrewList(demo).find((c) => c.members.includes(P.carpool))!;
    expect(crew.members).toContain('E-0006');
  });

});
