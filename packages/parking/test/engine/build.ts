/**
 * Small hand-built worlds for the engine tests: one site, one car park, a few pools, and
 * employees whose commute figures the test sets directly.
 */
import type { CommuteRecord } from '../../src/fixtures.js';
import { subjectFor, type ProcessContext } from '../../src/process.js';
import { defaultConfig } from '../../src/config.js';
import type {
  Booking,
  CarpoolCrew,
  Employee,
  PoolPurpose,
  ExclusivityGroup,
  Grant,
  Offer,
  ParkingRequest,
  CompanyConfig,
  Release,
  Round,
  RoundPolicy,
  SpacePool,
  Tier,
} from '../../src/types.js';

/** The configuration these tests run on (C1): tool defaults with the demo's figures, no canton holidays. */
export const CONFIG: CompanyConfig = {
  ...defaultConfig('Europe/Zurich'),
  releaseCredit: { chf: 4, onlyWhenRebooked: false },
  // A 40 min walk: homes up to about 2.5 km straight line (the walk below is homeKm x 1.3 road at 5 km/h).
  exclusionZone: { maxWalkMin: 40 },
  carpool: { ...defaultConfig().carpool, maxDetourMin: 10, maxDetourPct: 15, arrivalWindowMin: 15, crewMin: 2, crewMax: 4 },
};

export interface Person {
  id: string;
  ratio?: number;
  ptMin?: number;
  carMin?: number;
  homeKm?: number;
  /** Walk door to door; default from homeKm (x 1.3 at 5 km/h), none over 45 min. */
  walkMin?: number;
  dept?: string;
  seniority?: number;
  shift?: { start: string; firstPt: string | null };
  declared?: Employee['declared'];
  pass?: number;
  ebikeMin?: number;
  costCentre?: string;
  vehicles?: Employee['vehicles'];
  /** HR's reduced-mobility flag (a company that maps it, K1). */
  hrReducedMobility?: boolean;
}

export function employee(p: Person): Employee {
  return {
    id: p.id,
    firstName: p.id,
    lastName: 'Test',
    email: `${p.id}@example.test`,
    language: 'en',
    siteId: 'hq',
    department: p.dept ?? 'R&D',
    costCentre: p.costCentre ?? 'CC-100',
    contractPct: 100,
    workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: p.shift?.start ?? '08:00', end: '17:00', ...(p.shift ? { shiftId: 'early' } : {}) },
    home: { address: 'Rue 1', postcode: '1000', town: 'Lausanne', quality: 'exact' },
    hr: { grade: 'B', seniorityYears: p.seniority ?? 1, hiredOn: '2020-01-01', onCall: false, shiftWork: !!p.shift, companyCar: false, ...(p.hrReducedMobility !== undefined ? { reducedMobility: p.hrReducedMobility } : {}) },
    declared: p.declared ?? {},
    ...(p.vehicles ? { vehicles: p.vehicles } : {}),
  };
}

function walkOf(p: Person): ModeFiguresT | null {
  const m = p.walkMin ?? Math.round((p.homeKm ?? 10) * 1.3 * 12);
  return m <= 45 ? { minutes: m, changes: 0, km: (m / 12), yearlyChf: 0, co2KgPerYear: 0 } : null;
}
type ModeFiguresT = NonNullable<CommuteRecord['modes']['walk']>;

export function commute(p: Person): CommuteRecord {
  const car = p.carMin ?? 20;
  const pt = p.ptMin ?? Math.round(car * (p.ratio ?? 1.5));
  const fig = (minutes: number, extra: Partial<CommuteRecord['modes']['pt']> = {}) => ({ minutes, changes: 0, km: 10, yearlyChf: 1000, co2KgPerYear: 100, ...extra });
  return {
    employeeId: p.id,
    siteId: 'hq',
    arrivalWindow: { from: '07:30', to: '08:00' },
    homeKm: p.homeKm ?? 10,
    modes: { pt: fig(pt, { yearlyChf: p.pass ?? 1480, changes: 1 }), car: fig(car), bike: fig(40), ebike: fig(p.ebikeMin ?? 30), parkRail: null, walk: walkOf(p) },
    ptCarRatio: p.ratio ?? pt / car,
    segment: 'noAlternative',
    firstPtArrival: p.shift ? p.shift.firstPt : '06:00',
    bikeClimbM: 50,
    carRoute: { coordinates: [], km: 10, minutes: car },
  };
}

export const POOLS: SpacePool[] = [
  { id: 'g-yearly', carParkId: 'g', category: 'yearly', spaces: 300, namedSpaces: ['-1/001', '-1/002', '-1/003'] },
  { id: 'g-occasional', carParkId: 'g', category: 'occasional', spaces: 3 },
  { id: 'g-visitor', carParkId: 'g', category: 'visitor', spaces: 2 },
  { id: 'g-carpool', carParkId: 'g', category: 'carpool', spaces: 1 },
  { id: 'g-reduced', carParkId: 'g', category: 'reducedMobility', spaces: 2 },
  { id: 'h-yearly', carParkId: 'h', category: 'yearly', spaces: 10 },
];

/** The same pools with every yearly and carpool space held: a daily round gets no spare spaces from them (K1). */
/** Every yearly and carpool space held; visitor and reserve pools closed to the daily round (open by default since I10). */
export const POOLS_ALL_HELD: SpacePool[] = POOLS.map((p) => (p.category === 'yearly' || p.category === 'carpool' ? { ...p, spaces: 0 } : p.category === 'visitor' || p.category === 'reserve' ? { ...p, openToDaily: false } : p));

const t = (fr: string) => ({ fr, en: fr });

export const OFFERS: Offer[] = [
  {
    id: 'yearly',
    type: 'yearlyPermit',
    name: t('Yearly permit'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g', 'h'],
    eligibility: { all: [{ field: 'homeKm', op: 'gt', value: 3 }] },
    exclusivityGroupId: 'main',
    price: { unit: 'month', chf: 110, byCarPark: { g: 110, h: 80 } },
    process: 'tieredRound',
    calendar: { period: 'calendarYear' },
    documents: [],
    declaredFields: [],
    active: true,
  },
  {
    id: 'monthly',
    type: 'monthlyPermit',
    name: t('Monthly permit'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['h'],
    eligibility: null,
    exclusivityGroupId: 'month',
    price: { unit: 'month', chf: 120 },
    process: 'firstCome',
    calendar: { period: 'month' },
    documents: [],
    declaredFields: [],
    active: true,
  },
  {
    id: 'occasional',
    type: 'occasional',
    name: t('Occasional'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g'],
    eligibility: null,
    price: { unit: 'day', chf: 8 },
    process: 'tieredRound',
    calendar: { period: 'day', runsAt: '15:00' },
    quota: { perMonth: 8, byCondition: [{ when: { field: 'holdsPtSubsidy', op: 'isTrue' }, perMonth: 4 }] },
    documents: [],
    declaredFields: [],
    active: true,
  },
  {
    id: 'visitor',
    type: 'visitor',
    name: t('Visitor'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g'],
    eligibility: null,
    price: { unit: 'day', chf: 8 },
    process: 'firstCome',
    calendar: { period: 'day' },
    documents: [],
    declaredFields: [],
    active: true,
  },
  {
    id: 'carpool',
    type: 'carpool',
    name: t('Carpool'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g'],
    eligibility: { all: [{ field: 'homeKm', op: 'gt', value: 3 }, { field: 'carpoolConfirmed', op: 'isTrue' }] },
    exclusivityGroupId: 'main',
    price: { unit: 'month', chf: 55 },
    process: 'firstCome',
    calendar: { period: 'calendarYear' },
    documents: [],
    declaredFields: ['carpoolConfirmed'],
    active: true,
  },
  {
    id: 'release',
    type: 'release',
    name: t('Release'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g'],
    eligibility: { all: [{ field: 'holdsPermit', op: 'isTrue' }] },
    price: { unit: 'free', chf: 0 },
    process: 'instant',
    calendar: { period: 'day' },
    documents: [],
    declaredFields: [],
    active: true,
  },
  {
    id: 'pt-subsidy',
    type: 'ptSubsidy',
    name: t('PT subsidy'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: [],
    eligibility: null,
    exclusivityGroupId: 'main',
    subsidy: { pct: 50, capChf: 600, per: 'year' },
    process: 'instant',
    calendar: { period: 'calendarYear' },
    documents: ['ptReceipt'],
    declaredFields: [],
    active: true,
  },
  {
    id: 'bike',
    type: 'bikeSubsidy',
    name: t('Bike subsidy'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: [],
    eligibility: { all: [{ field: 'ebikeMin', op: 'lte', value: 45 }] },
    subsidy: { capChf: 600, per: 'purchase', everyYears: 3 },
    process: 'instant',
    calendar: { period: 'oneOff' },
    documents: ['bikeInvoice'],
    declaredFields: [],
    active: true,
  },
  {
    id: 'review',
    type: 'yearlyPermit',
    name: t('Exception'),
    description: t(''),
    siteIds: ['hq'],
    carParkIds: ['g'],
    eligibility: { all: [{ field: 'reducedMobility', op: 'isTrue' }] },
    process: 'deskReview',
    calendar: { period: 'calendarYear' },
    documents: ['disabilityCard'],
    declaredFields: ['reducedMobility'],
    active: true,
  },
];

export const GROUPS: ExclusivityGroup[] = [
  { id: 'main', name: t('Main commute benefit'), rule: 'oneOf', offerIds: ['yearly', 'carpool', 'pt-subsidy'] },
  { id: 'month', name: t('Monthly benefit'), rule: 'notSameMonth', offerIds: ['monthly', 'pt-subsidy'] },
];

export interface World {
  people: Person[];
  grants?: Grant[];
  bookings?: Booking[];
  releases?: Release[];
  now?: string;
  /** Carpool crews (K2). */
  crews?: CarpoolCrew[];
  /** Exclusivity groups instead of GROUPS. */
  groups?: ExclusivityGroup[];
  /** Checked declared fields per employee. */
  checked?: Record<string, Partial<Record<string, boolean>>>;
}

export function context(w: World): ProcessContext {
  const emps = new Map(w.people.map((p) => [p.id, { e: employee(p), c: commute(p) }]));
  const ctx: ProcessContext = {
    now: w.now ?? '2026-12-09T10:00:00+01:00',
    config: CONFIG,
    offers: OFFERS,
    carParks: [
      { id: 'g', siteId: 'hq', name: 'Garage', address: '', location: { lat: 46.5, lon: 6.6 }, kind: 'owned', accessHours: '24h', totalSpaces: 308, walkToSiteMin: 2 },
      { id: 'h', siteId: 'hq', name: 'Annex', address: '', location: { lat: 46.5, lon: 6.6 }, kind: 'rented', accessHours: '24h', totalSpaces: 10, walkToSiteMin: 6 },
    ],
    pools: POOLS,
    groups: w.groups ?? GROUPS,
    crews: w.crews ?? [],
    grants: w.grants ?? [],
    bookings: w.bookings ?? [],
    releases: w.releases ?? [],
    subject(id) {
      const x = emps.get(id);
      if (!x) throw new Error(id);
      return subjectFor({ employee: x.e, commute: x.c, grants: ctx.grants.filter((g) => g.employeeId === id), offers: OFFERS, config: CONFIG, checked: w.checked?.[id] ?? {} });
    },
  };
  return ctx;
}

let n = 0;
export function request(employeeId: string, offerId: string, extra: Partial<ParkingRequest> = {}): ParkingRequest {
  n++;
  return {
    id: extra.id ?? `R-${employeeId}-${offerId}-${n}`,
    employeeId,
    offerId,
    status: 'submitted',
    createdAt: '2026-10-10T09:00:00+01:00',
    declared: {},
    proofs: [],
    inbox: [],
    history: [],
    ...extra,
  };
}

export function tier(id: string, extra: Partial<Tier> = {}): Tier {
  return { id, name: { fr: id, en: id }, who: { all: [] }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }], poolIds: ['g-yearly'], ifNotGranted: 'nextTier', ...extra };
}

export function round(tiers: Tier[], extra: Partial<Round> = {}, policy: Partial<RoundPolicy> = {}): Round {
  return {
    id: 'r1',
    kind: 'yearly',
    offerId: 'yearly',
    name: { fr: 'Round', en: 'Round' },
    carParkIds: ['g'],
    opensAt: '2026-10-01T00:00:00+01:00',
    closesAt: '2026-10-31T23:59:00+01:00',
    runsAt: '2026-11-15T06:00:00+01:00',
    covers: { from: '2027-01-01', to: '2027-12-31' },
    status: 'open',
    policy: { id: 'p', name: { fr: 'p' }, tiers, waitlistRankedBy: [{ field: 'requestedAt', dir: 'asc' }], renewalTier: false, departmentFloorPct: null, lotterySeed: 7, ...policy },
    capacity: 10,
    overrides: [],
    ...extra,
  };
}

/** Cyprien, 11 Dec: a daily tier draws only from what it ticks. Test daily tiers tick every source. */
export const ALL_DAILY: PoolPurpose[] = ['occasional', 'yearly', 'carpool', 'reserve'];
