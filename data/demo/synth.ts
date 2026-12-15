/**
 * Synthetic demo data for Pendular: writes every file of data/demo/ in the shapes of
 * packages/parking/src/fixtures.ts, deterministically (same seed, same files).
 *
 *   pnpm tsx data/demo/synth.ts            # all files, 1,200 employees
 *   pnpm tsx data/demo/synth.ts --check    # generate in memory, compare with the files on disk
 *
 * Homes are sampled on the hectares where people working in Lausanne and Renens live (BFS
 * commuter flows, packages/reach/data/commuters.json). Every commute figure is a model of
 * straight-line distance and plausible speeds, not routing: the environment thread (W1)
 * replaces the files with recordings of the same shape. Six personas have hand-set homes and
 * figures that match the mockups.
 */
import { makeFleet } from './fleet.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARETO_RULES } from '../../packages/engine/src/rules.js';
import type { CommuteOption, CompareResult, Itinerary, Leg, LegMode, OptionKind } from '../../packages/engine/src/types.js';
import type { Trip, TripLeg, TripsAnswer } from '../../packages/paths/src/types.js';
import { createCommuting, type CommuterFile } from '../../packages/reach/src/commuters.js';
import { lv95ToWgs84, wgs84ToLv95 } from '../../packages/reach/src/geo.js';
import { loadGrid, type Grid } from '../../packages/reach/src/grid.js';
import type {
  CommuteMode,
  CommuteRecord,
  CommutesFile,
  CompanyFile,
  EmployeesFile,
  FixtureHeader,
  HectaresFile,
  ModeFigures,
  ParetoFile,
  SeedFile,
  TripFile,
} from '../../packages/parking/src/fixtures.js';
import { DEMO_DATES, PERSONAS, withProfiles, type ProfilesFile } from '../../packages/parking/src/fixtures.js';
import { applyLeavers, employmentPlan } from './employment.js';
import { leaverEffects } from '../../packages/parking/src/engine/employment.js';
import type { EmploymentFile } from '../../packages/parking/src/fixtures.js';
import { carpoolPlan, declaredProfiles } from './profiles.js';
import { contextFromFixtures, crewGrants, evaluate, liftCarpoolLeave, featuredFree, passengerSeatsOf, publishRound, runDailyRound, runTieredRound, seedForRound, slotIdOf, spareFree, subjectFor } from '../../packages/parking/src/process.js';
import { DEFAULT_SLOT_TYPES, withPlaceSlots } from '../../packages/parking/src/config.js';
import { toMin } from '../../packages/parking/src/engine/dates.js';
import { campaignNews } from '../../packages/parking/src/contract/campaign.js';
import { waitsForProof } from '../../packages/parking/src/contract/prepublish.js';
import { notify } from '../../packages/parking/src/contract/notify.js';
import { SURVEY_BANK } from '../../packages/parking/src/survey/bank.js';
import { addressChecks } from '../../packages/parking/src/contract/addressCheck.js';
import type {
  Booking,
  CarpoolCrew,
  Closure,
  CompanyConfig,
  SlotType,
  CrewPassenger,
  EmployeeId,
  Condition,
  Employee,
  Grant,
  LatLon,
  Lang,
  Localized,
  Notification,
  OutboxEmail,
  Offer,
  ParkingRequest,
  PayrollMonth,
  PersonaId,
  Placement,
  Release,
  Round,
  PoolPurpose,
  RoundPolicy,
  SpacePool,
  SurveyAnswer,
  SurveyCampaign,
  SurveyQuestion,
  MainMode,
  TierResult,
  Weekday,
  Contact,
} from '../../packages/parking/src/types.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = 'data/demo/synth.ts v1';
/** Fixed, so the files do not change from one run to the next. */
const GENERATED_AT = '2026-12-09T09:00:00+01:00';
const TODAY = '2026-12-09';

/**
 * B8 (Y12): visitors as hosts book them (name and company, the car's plate when they know it).
 * Invented names and plates; none is an employee's plate or the form's placeholder (VD 000 000).
 */
const VISITORS: { name: string; plate?: string }[] = [
  { name: 'Marc Dupont, Romande Énergie', plate: 'VD 514 220' },
  { name: 'Julia Brunner, Swisscom', plate: 'BE 330 871' },
  { name: 'Paolo Ferretti, Ticino Logistica', plate: 'TI 218 604' },
  { name: 'Hélène Morand', plate: 'VS 77 412' },
  { name: 'Stefan Wyss, SBB Infrastruktur', plate: 'ZH 904 113' },
  { name: 'Claire Junod, Groupe Mutuel' },
  { name: 'Yann Perrin, Bureau d’études Perrin', plate: 'FR 155 960' },
  { name: 'Anna Lehmann, Kanton Waadt', plate: 'VD 403 518' },
  { name: 'Nicolas Rey, auditeur', plate: 'GE 612 077' },
  { name: 'Lucia Bernasconi', plate: 'TI 61 305' },
  { name: 'Thomas Keller, Elektro Keller AG', plate: 'AG 278 446' },
  { name: 'Sophie Gay, candidate' },
  { name: 'Martin Vogt, Hilti', plate: 'SG 190 733' },
  { name: 'Isabelle Chappuis, notaire', plate: 'NE 88 241' },
  { name: 'David Meier, ETH Lausanne', plate: 'VD 622 905' },
  { name: 'Céline Aebischer, fiduciaire', plate: 'FR 207 318' },
];
const VISITOR_TIMES = ['08:30', '09:00', '09:30', '10:00', '10:30', '13:30', '14:00', '15:00'];
const header = (notes?: string): FixtureHeader => ({ source: 'synthetic', generatedAt: GENERATED_AT, generator: VERSION, ...(notes ? { notes } : {}) });

// ---------------------------------------------------------------------------------------------
// Random numbers, small helpers
// ---------------------------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable number in [0, 1) for a string (FNV-1a). */
function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const hhmm = (min: number) => `${pad(Math.floor((((min % 1440) + 1440) % 1440) / 60))}:${pad(Math.round(((min % 60) + 60) % 60) % 60)}`;
const eid = (i: number) => `E-${pad(i, 4)}`;

function km(a: LatLon, b: LatLon): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function pick<T>(rnd: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)]!;
}

/** Working days (Mon to Fri) between two dates, inclusive. */
/** The date `n` days after `d` (before, when negative). */
const addDay = (d: string, n = 1): string => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function workingDays(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d <= end) {
    const wd = d.getUTCDay();
    if (wd >= 1 && wd <= 5) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The company: Demo SA (spec "Suggested demo scope", mockups v0.2)
// ---------------------------------------------------------------------------------------------

const SITES = {
  'lausanne-hq': { lat: 46.5186, lon: 6.6297, elev: 455, egressMin: 6 },
  renens: { lat: 46.5372, lon: 6.5803, elev: 410, egressMin: 6 },
} as const;
type SiteKey = keyof typeof SITES;
/** The shifts each site runs (same as the sites in company.json). */
const SITE_SHIFTS: Record<SiteKey, string[]> = { 'lausanne-hq': ['early'], renens: ['night', 'early', 'late'] };

const WEEK: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

/**
 * The demo company's configuration (C1): every company rule in one place, the only copy. Offers
 * carry their own price and subsidy; texts below are written from these values. Guesses, as in
 * the spec and mockups v0.2.
 */
/**
 * Who holds or asks for a permit in the demo story: homes over 3 km, or over 25 min by PT. Kept
 * apart from the configured zone (a walk limit since 10 Dec) so the seeded requests stay the same;
 * a few askers inside the walk zone are refused, as in real life.
 */
const SEED_ASK = { km: 3, ptMin: 25 };

/**
 * Slots per car park (T6, moved to the car park 10 Dec). Shift slots follow the site's shift hours;
 * the late and night shifts only run at Renens. A slot costs the day price times its weight.
 */
const SHIFT_SLOT = {
  early: { id: 'early', from: '06:00', to: '14:30', weight: 1, shiftId: 'early', label: { fr: 'Horaire tôt', en: 'Early shift', de: 'Frühschicht', it: 'Turno del mattino' } },
  late: { id: 'late', from: '14:00', to: '22:30', weight: 1, shiftId: 'late', label: { fr: 'Horaire tard', en: 'Late shift', de: 'Spätschicht', it: 'Turno pomeridiano' } },
  night: { id: 'night', from: '04:30', to: '13:00', weight: 1, shiftId: 'night', label: { fr: 'Horaire de nuit', en: 'Night shift', de: 'Nachtschicht', it: 'Turno di notte' } },
} satisfies Record<string, SlotType>;
const HQ_SLOTS: SlotType[] = [...DEFAULT_SLOT_TYPES, SHIFT_SLOT.early];
const RENENS_SLOTS: SlotType[] = [...DEFAULT_SLOT_TYPES, SHIFT_SLOT.early, SHIFT_SLOT.late, SHIFT_SLOT.night];

/** Occasional days a month for PT subsidy holders and for carpool passengers (quota rules on the occasional offer). */
const PT_HOLDER_DAYS = 4;
const PASSENGER_DAYS = 6;

export const DEMO_CONFIG: CompanyConfig = {
  // Cyprien, 10 Dec: a computed walk, not a straight line; 30 min is about the 2 km used before.
  exclusionZone: { maxWalkMin: 30 },
  reducedMobility: { source: 'declaredProof' },
  hrFields: {
    department: { source: 'upload', column: 'Department' },
    costCentre: { source: 'upload', column: 'Cost centre' },
    contractPct: { source: 'upload', column: 'Contract %' },
    grade: { source: 'upload', column: 'Grade' },
    hiredOn: { source: 'upload', column: 'Hired on' },
    workPattern: { source: 'upload', column: 'Shift' },
    seniorityYears: { source: 'hrExport', column: 'Hired on' },
    onCall: { source: 'hrExport', column: 'On call' },
    shiftWork: { source: 'hrExport', column: 'Shift work' },
    companyCar: { source: 'hrExport', column: 'Company car' },
  },
  // Cyprien 10 Dec: slots belong to each car park (CarPark.slots), release rules to the release offer.
  // The company list stays the tool default; the engine reads the merged list (withPlaceSlots).
  slotTypes: DEFAULT_SLOT_TYPES,
  visitor: { billing: 'hostCostCentre' },
  releaseCredit: { chf: 4, onlyWhenRebooked: false },
  // P6: people who lose their space to a closure and cannot be moved get CHF 4 a day.
  closureCompensation: { kind: 'credit', chfPerDay: 4 },
  // P9: "Ask the desk" says the desk answers within 2 working days (one e-mail per piece of news, as before).
  notifications: { defaultEmail: 'each', deskAnswerWorkingDays: 2 },
  carpool: { crewMin: 2, discountPct: 50, graceDays: 30, maxDetourMin: 10, maxDetourPct: 15, arrivalWindowMin: 15, departureWindowMin: 15 },
  tieBreak: 'lottery',
  dailyRoundAt: '15:00',
  leftoversUntil: '09:00',
  acceptWithinDays: 7,
  deskReviewWorkingDays: 5,
  // Holidays per site canton (Cyprien, Q8): both demo sites are in Vaud.
  holidayCalendar: { canton: 'VD', bySite: { 'lausanne-hq': 'VD', renens: 'VD' } },
  workdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  timezone: 'Europe/Zurich',
  workingWeeksPerYear: 44,
  surveyRequired: false,
  shiftArrivalBufferMin: 15,
  trustedDeclarations: ['dependants', 'hasPlate', 'businessCarUse'],
  badPt: { minDeparturesInWindow: 2, noUsablePtRatio: 5 },
  // Site access in the climate report (Prism's pages): staff with a permit park in the company car park, 3 min to the door.
  siteAccess: { maxMin: 45, goodPtMaxChanges: 1, goodPtPerHour: 2, walkMin: 15, bikeMin: 20, ebikeMin: 30, bikeCounts: false, ebikeCounts: false, parkMin: 3 },
  quotaGroups: [],
  privacyThreshold: 5,
  shuttle: { minPeople: 15, windowMin: 30, vehicleHourChf: 95 },
  // I6 (14 Dec): yearly cost of one space (about CHF 175 a month).
  spaceYearlyChf: 2100,
  defaultSiteId: 'lausanne-hq',
  mainCarParkId: 'lhq-garage',
  // P7: the payroll system's wage types (Abacus-style numbers, invented), cut-off and pay day.
  payroll: {
    wageCodes: {
      permitFee: { code: '5410', label: 'Parking space' },
      occasionalFee: { code: '5420', label: 'Occasional parking days' },
      releaseCredit: { code: '6110', label: 'Parking release credit' },
      closureCredit: { code: '6115', label: 'Parking closure credit' },
      ptSubsidy: { code: '6120', label: 'PT subsidy' },
      bikeSubsidy: { code: '6130', label: 'Bike subsidy' },
      mobilityBudget: { code: '6140', label: 'Mobility budget' },
      travelRefund: { code: '6150', label: 'Business travel refund' },
    },
    cutOffDay: 18,
    payDay: 25,
    layout: 'abacus',
  },
};

function companyFile(): CompanyFile {
  const C = DEMO_CONFIG;
  const z = C.exclusionZone;
  const pools: SpacePool[] = [];
  const pool = (carParkId: string, category: SpacePool['category'], spaces: number) => pools.push({ id: `${carParkId}-${category}`, carParkId, category, spaces });
  // 10 Dec (Cyprien): no reduced-mobility or EV pools; their spaces are accessible and EV spaces
  // inside the yearly, occasional and visitor pools. The garage keeps its 366 spaces.
  pool('lhq-garage', 'yearly', 258);
  pool('lhq-garage', 'occasional', 51);
  pool('lhq-garage', 'visitor', 21);
  pool('lhq-garage', 'carpool', 16);
  pool('lhq-garage', 'motorbike', 10);
  pool('lhq-garage', 'reserve', 4);
  pool('renens-lot', 'yearly', 41);
  pool('renens-lot', 'occasional', 19);
  pool('renens-lot', 'visitor', 6);
  pool('renens-lot', 'reserve', 4);
  // F1: pool cars and vans hold their own spaces (F1-F6 in the garage, R7-R10 on the Renens lot).
  pool('lhq-garage', 'fleet', 6);
  pool('renens-lot', 'fleet', 4);
  pool('prail-renens', 'yearly', 20);
  // K5: what the spaces are (features) apart from who they are for (purpose). Counts may overlap
  // inside a pool (an accessible space with a charger counts in both).
  const feat = (id: string, extra: Partial<SpacePool>) => Object.assign(pools.find((p) => p.id === id)!, extra);
  const levels = (prefix: string, from: number, n: number) => Array.from({ length: n }, (_, i) => `${prefix}/${pad(from + i, 3)}`);
  // Yearly: 6 accessible spaces kept free for reduced mobility (two with a charger), 14 EV spaces
  // that are ordinary spaces when no EV wish takes them (the default).
  feat('lhq-garage-yearly', {
    purpose: 'yearly',
    features: [
      { feature: 'covered', spaces: 258 },
      { feature: 'accessible', spaces: 6, namedSpaces: levels('-1', 1, 6) },
      { feature: 'ev', spaces: 14, kw: 11, namedSpaces: [...levels('-1', 5, 2), ...levels('-2', 1, 12)] },
      { feature: 'wide', spaces: 6, namedSpaces: levels('-1', 40, 6) },
    ],
    unusedGoesTo: { accessible: 'keep' },
  });
  feat('lhq-garage-occasional', {
    purpose: 'occasional',
    features: [{ feature: 'covered', spaces: 51 }, { feature: 'accessible', spaces: 1, namedSpaces: ['-1/007'] }, { feature: 'ev', spaces: 4, kw: 22, namedSpaces: levels('-1', 60, 4) }],
    unusedGoesTo: { accessible: 'keep' },
  });
  feat('lhq-garage-visitor', {
    purpose: 'visitor',
    features: [{ feature: 'covered', spaces: 21 }, { feature: 'accessible', spaces: 1, namedSpaces: ['-1/008'] }, { feature: 'ev', spaces: 2, kw: 22, namedSpaces: levels('-1', 90, 2) }],
    unusedGoesTo: { accessible: 'keep' },
  });
  feat('lhq-garage-carpool', { purpose: 'carpool', features: [{ feature: 'covered', spaces: 16 }] });
  feat('lhq-garage-motorbike', { purpose: 'yearly', features: [{ feature: 'motorbike', spaces: 10 }, { feature: 'covered', spaces: 10 }], unusedGoesTo: { motorbike: 'keep' } });
  feat('lhq-garage-reserve', { purpose: 'reserve', features: [{ feature: 'covered', spaces: 4 }] });
  feat('renens-lot-yearly', { purpose: 'yearly', features: [{ feature: 'accessible', spaces: 1 }, { feature: 'ev', spaces: 4, kw: 11 }, { feature: 'wide', spaces: 2 }], unusedGoesTo: { accessible: 'keep' } });
  feat('renens-lot-occasional', { purpose: 'occasional', features: [{ feature: 'accessible', spaces: 1 }], unusedGoesTo: { accessible: 'keep' } });
  feat('renens-lot-visitor', { purpose: 'visitor', features: [{ feature: 'ev', spaces: 1, kw: 22 }] });
  feat('renens-lot-reserve', { purpose: 'reserve' });
  feat('lhq-garage-fleet', { purpose: 'fleet', namedSpaces: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'], features: [{ feature: 'covered', spaces: 6 }, { feature: 'ev', spaces: 5, kw: 11, namedSpaces: ['F1', 'F2', 'F3', 'F4', 'F6'] }] });
  feat('renens-lot-fleet', { purpose: 'fleet', namedSpaces: ['R7', 'R8', 'R9', 'R10'], features: [{ feature: 'ev', spaces: 3, kw: 11, namedSpaces: ['R7', 'R9', 'R10'] }] });
  feat('prail-renens-yearly', { purpose: 'yearly', features: [{ feature: 'ev', spaces: 2, kw: 22 }] });

  const permitGroup = 'main-commute-benefit';
  const sites = ['lausanne-hq', 'renens'];
  const offer = (o: Omit<Offer, 'siteIds' | 'active' | 'documents' | 'declaredFields'> & Partial<Pick<Offer, 'documents' | 'declaredFields' | 'siteIds'>>): Offer => ({
    siteIds: sites,
    active: true,
    documents: [],
    declaredFields: [],
    ...o,
  });
  // Open qualification (Cyprien, 9 Dec): anyone outside the exclusion zone may ask; the tiers make
  // sure people who need a space get one, and rank everyone else by their alternatives.
  const permitEligibility: Condition = {
    all: [
      // C1: the zone itself lives in the configuration (exclusionZone), not in the rule.
      { any: [{ field: 'outsideExclusionZone', op: 'isTrue' }, { field: 'reducedMobility', op: 'isTrue' }] },
      { field: 'contractPct', op: 'gte', value: 40 },
      { field: 'companyCar', op: 'isFalse' },
    ],
  };
  const offers: Offer[] = [
    // Sites (Cyprien, 10 Dec): one yearly round per site, so one yearly permit offer per site, with
    // that site's car parks. Staff of one site never park at the other.
    offer({
      id: 'yearly-permit-lhq',
      type: 'yearlyPermit',
      siteIds: ['lausanne-hq'],
      name: { fr: 'Place de parc annuelle, Lausanne HQ', en: 'Yearly parking space, Lausanne HQ', de: 'Jahresparkplatz, Lausanne HQ', it: 'Posto auto annuale, Lausanne HQ' },
      description: {
        fr: `Une place au garage de Lausanne HQ pour 2027. Ouvert à tous hors de la zone d'exclusion (domicile à ${z.maxWalkMin} min à pied ou moins). Les personnes qui ont besoin d'une place passent d'abord (mobilité réduite, horaires avant le premier TP, covoiturage, pas d'alternative TP) ; les autres sont classées selon leurs alternatives. Libérez-la les jours où vous n'en avez pas besoin et recevez CHF ${C.releaseCredit.chf} par jour libéré.`,
        en: `A space in the Lausanne HQ garage for 2027. Open to everyone outside the exclusion zone (homes within a ${z.maxWalkMin} min walk). People who need a space come first (reduced mobility, shifts before the first train, carpools, no real PT alternative); everyone else is ranked by their alternatives. Release it on days you don't need it and get CHF ${C.releaseCredit.chf} back per day released.`,
        de: `Ein Platz in der Garage Lausanne HQ für 2027. Offen für alle ausserhalb der Ausschlusszone (Wohnort höchstens ${z.maxWalkMin} Min. zu Fuss). Wer einen Platz braucht, kommt zuerst (eingeschränkte Mobilität, Schichtbeginn vor dem ersten Zug, Fahrgemeinschaften, keine echte ÖV-Alternative); alle anderen werden nach ihren Alternativen gereiht. Geben Sie ihn an Tagen frei, an denen Sie ihn nicht brauchen, und erhalten Sie CHF ${C.releaseCredit.chf} pro freigegebenen Tag.`,
        it: `Un posto nel garage di Lausanne HQ per il 2027. Aperto a tutti fuori dalla zona di esclusione (domicilio a ${z.maxWalkMin} min a piedi o meno). Chi ha bisogno di un posto passa prima (mobilità ridotta, turni prima del primo treno, car pooling, nessuna vera alternativa TP); gli altri sono classificati secondo le loro alternative. Lo liberi nei giorni in cui non le serve e riceva CHF ${C.releaseCredit.chf} per ogni giorno liberato.`,
      },
      carParkIds: ['lhq-garage'],
      eligibility: permitEligibility,
      exclusivityGroupId: permitGroup,
      price: { unit: 'month', chf: 110 },
      process: 'tieredRound',
      calendar: { period: 'calendarYear', opensOn: '2026-10-01', closesOn: '2026-10-31', runsOn: '2026-11-15' },
      declaredFields: ['hasPlate', 'dependants', 'reducedMobility'],
      roundPolicyId: 'policy-yearly-lhq',
    }),
    offer({
      id: 'yearly-permit-renens',
      type: 'yearlyPermit',
      siteIds: ['renens'],
      name: { fr: 'Place de parc annuelle, Renens', en: 'Yearly parking space, Renens', de: 'Jahresparkplatz, Renens', it: 'Posto auto annuale, Renens' },
      description: {
        fr: `Une place à Renens pour 2027 : parking de surface (CHF 80) ou P+Rail de la gare (CHF 95). Ouvert à tous hors de la zone d'exclusion (domicile à ${z.maxWalkMin} min à pied ou moins). Les personnes qui ont besoin d'une place passent d'abord (mobilité réduite, horaires avant le premier TP, pas d'alternative TP) ; les autres sont classées selon leurs alternatives. Libérez-la les jours où vous n'en avez pas besoin et recevez CHF ${C.releaseCredit.chf} par jour libéré.`,
        en: `A space at Renens for 2027: the surface lot (CHF 80) or the station's P+Rail (CHF 95). Open to everyone outside the exclusion zone (homes within a ${z.maxWalkMin} min walk). People who need a space come first (reduced mobility, shifts before the first train, no real PT alternative); everyone else is ranked by their alternatives. Release it on days you don't need it and get CHF ${C.releaseCredit.chf} back per day released.`,
        de: `Ein Platz in Renens für 2027: Aussenparkplatz (CHF 80) oder P+Rail am Bahnhof (CHF 95). Offen für alle ausserhalb der Ausschlusszone (Wohnort höchstens ${z.maxWalkMin} Min. zu Fuss). Wer einen Platz braucht, kommt zuerst (eingeschränkte Mobilität, Schichtbeginn vor dem ersten Zug, keine echte ÖV-Alternative); alle anderen werden nach ihren Alternativen gereiht. Geben Sie ihn an Tagen frei, an denen Sie ihn nicht brauchen, und erhalten Sie CHF ${C.releaseCredit.chf} pro freigegebenen Tag.`,
        it: `Un posto a Renens per il 2027: parcheggio di superficie (CHF 80) o P+Rail della stazione (CHF 95). Aperto a tutti fuori dalla zona di esclusione (domicilio a ${z.maxWalkMin} min a piedi o meno). Chi ha bisogno di un posto passa prima (mobilità ridotta, turni prima del primo treno, nessuna vera alternativa TP); gli altri sono classificati secondo le loro alternative. Lo liberi nei giorni in cui non le serve e riceva CHF ${C.releaseCredit.chf} per ogni giorno liberato.`,
      },
      carParkIds: ['renens-lot', 'prail-renens'],
      eligibility: permitEligibility,
      exclusivityGroupId: permitGroup,
      price: { unit: 'month', chf: 80, byCarPark: { 'renens-lot': 80, 'prail-renens': 95 } },
      process: 'tieredRound',
      calendar: { period: 'calendarYear', opensOn: '2026-10-01', closesOn: '2026-10-31', runsOn: '2026-11-15' },
      declaredFields: ['hasPlate', 'dependants', 'reducedMobility'],
      roundPolicyId: 'policy-yearly-renens',
    }),
    // Cyprien 10 Dec: the monthly parking permit is dropped from the demo (nobody used it); the type stays. Temporary medical parking has its own kind (Q6, 11 Dec).
    offer({
      id: 'occasional',
      type: 'occasional',
      name: { fr: 'Parking occasionnel', en: 'Occasional parking', de: 'Gelegentliches Parkieren', it: 'Parcheggio occasionale' },
      description: { fr: `Un jour ou une demi-journée. Tour de ${C.dailyRoundAt.replace(':00', ' h')} la veille, puis premier arrivé premier servi.`, en: `A day or half a day. Round at ${C.dailyRoundAt} the day before, then first come first served.`, de: `Ein Tag oder ein halber Tag. Tagesrunde um ${C.dailyRoundAt} am Vortag, danach nach Eingang.`, it: `Un giorno o mezza giornata. Turno giornaliero alle ${C.dailyRoundAt} del giorno prima, poi in ordine di arrivo.` },
      carParkIds: ['lhq-garage', 'renens-lot'],
      // Cyprien 10 Dec: occasional days are for people without a parking space of their own.
      eligibility: { all: [{ field: 'holdsPermit', op: 'isFalse' }] },
      price: { unit: 'day', chf: 8, note: { fr: 'CHF 4 la demi-journée', en: 'CHF 4 a half day', de: 'CHF 4 pro halben Tag', it: 'CHF 4 per mezza giornata' } },
      process: 'tieredRound',
      // The round time is the configuration's dailyRoundAt (C1); offersWithConfig shows it on the offer.
      calendar: { period: 'day' },
      // Cyprien 10 Dec: other quotas by condition on the offer (they replace the company-wide "days for subsidy holders").
      quota: {
        perMonth: 8,
        byCondition: [
          { when: { field: 'holdsPtSubsidy', op: 'isTrue' }, perMonth: PT_HOLDER_DAYS },
          { when: { field: 'isCarpoolPassenger', op: 'isTrue' }, perMonth: PASSENGER_DAYS },
        ],
      },
      declaredFields: ['hasPlate'],
      roundPolicyId: 'policy-daily',
    }),
    offer({
      id: 'carpool',
      type: 'carpool',
      name: { fr: 'Place covoiturage', en: 'Carpool space', de: 'Fahrgemeinschaftsplatz', it: 'Posto car pooling' },
      description: {
        fr: 'Pour la personne qui conduit : une place au tarif covoiturage (la moitié du prix). Invitez des collègues ouverts au covoiturage sur votre trajet ; la place est accordée dès qu’une personne confirme. Les passagers ne paient rien et gardent 6 jours occasionnels par mois.',
        en: 'For the driver: a space at the carpool rate (half price). Invite colleagues open to carpooling along your way; the space is attributed as soon as one confirms. Passengers pay nothing and keep 6 occasional days a month.',
        de: 'Für die fahrende Person: ein Platz zum Fahrgemeinschaftstarif (halber Preis). Laden Sie Kolleginnen und Kollegen auf Ihrem Weg ein; bewilligt wird, sobald eine Person bestätigt. Mitfahrende zahlen nichts und behalten 6 gelegentliche Tage pro Monat.',
        it: 'Per chi guida: un posto alla tariffa car pooling (metà prezzo). Inviti colleghi aperti al car pooling sul suo tragitto; il posto è concesso appena uno conferma. I passeggeri non pagano e mantengono 6 giorni occasionali al mese.',
      },
      // Only the Lausanne HQ garage has a carpool pool (sites, 10 Dec).
      siteIds: ['lausanne-hq'],
      carParkIds: ['lhq-garage'],
      // The driver needs a space like any permit holder: outside the exclusion zone (K2).
      eligibility: permitEligibility,
      exclusivityGroupId: permitGroup,
      price: { unit: 'month', chf: 55, note: { fr: 'Payé par la personne qui conduit, pas de partage', en: 'Paid by the driver, no split', de: 'Von der fahrenden Person bezahlt, keine Aufteilung', it: 'Pagato da chi guida, nessuna ripartizione' } },
      // First come while the carpool pool (then the yearly pool) has a space, else the waitlist (K2).
      process: 'firstCome',
      calendar: { period: 'calendarYear' },
      declaredFields: ['carpoolConfirmed', 'hasPlate'],
    }),
    offer({
      id: 'visitor',
      type: 'visitor',
      name: { fr: 'Place visiteur', en: 'Visitor space', de: 'Besucherplatz', it: 'Posto visitatori' },
      description: { fr: "Réservée par l'hôte, facturée à son centre de coûts.", en: "Booked by the host, charged to the host's cost centre.", de: "Von der gastgebenden Person gebucht, ihrer Kostenstelle belastet.", it: "Prenotato da chi ospita, addebitato al suo centro di costo." },
      carParkIds: ['lhq-garage', 'renens-lot'],
      eligibility: null,
      price: { unit: 'day', chf: 8, note: { fr: "Centre de coûts de l'hôte", en: "Host's cost centre", de: "Kostenstelle der gastgebenden Person", it: "Centro di costo di chi ospita" } },
      process: 'firstCome',
      calendar: { period: 'day' },
    }),
    // Motorbikes (Cyprien, 10 Dec): no yearly round for the 10 covered motorbike spaces of the HQ
    // garage, one day ticket instead, first come; the form asks for the motorbike plate.
    offer({
      id: 'motorbike-day',
      type: 'motorbike',
      siteIds: ['lausanne-hq'],
      name: { fr: 'Ticket du jour moto', en: 'Motorbike day ticket', de: 'Motorrad-Tagesticket', it: 'Biglietto giornaliero moto' },
      description: {
        fr: 'Une place moto couverte au garage de Lausanne HQ pour la journée. Premier arrivé, premier servi. Vous indiquez la plaque de votre moto en la demandant.',
        en: 'A covered motorbike space in the Lausanne HQ garage for the day. First come, first served. You give your motorbike plate when you ask.',
        de: 'Ein gedeckter Motorradplatz in der Garage Lausanne HQ für den Tag. Wer zuerst kommt. Sie geben beim Beantragen das Kennzeichen Ihres Motorrads an.',
        it: 'Un posto moto coperto nel garage di Lausanne HQ per la giornata. Primo arrivato, primo servito. Indica la targa della moto quando la chiede.',
      },
      carParkIds: ['lhq-garage'],
      eligibility: null,
      price: { unit: 'day', chf: 2 },
      process: 'firstCome',
      calendar: { period: 'day' },
    }),
    offer({
      id: 'release',
      type: 'release',
      name: { fr: 'Libérer ma place', en: 'Release my space', de: 'Meinen Platz freigeben', it: 'Liberare il mio posto' },
      description: { fr: `Libérez votre place des jours choisis. CHF ${C.releaseCredit.chf} par jour libéré.`, en: `Release your space on chosen days. CHF ${C.releaseCredit.chf} for each day released.`, de: `Geben Sie Ihren Platz an gewählten Tagen frei. CHF ${C.releaseCredit.chf} pro freigegebenen Tag.`, it: `Liberi il suo posto nei giorni scelti. CHF ${C.releaseCredit.chf} per ogni giorno liberato.` },
      carParkIds: ['lhq-garage', 'renens-lot'],
      eligibility: { all: [{ field: 'holdsPermit', op: 'isTrue' }] },
      // The credit is the configuration's releaseCredit (C1), not stored here.
      price: { unit: 'free', chf: 0 },
      // Cyprien 10 Dec: how releasing works sits on the release offer (was CompanyConfig.release).
      releaseRules: { partial: true, splitOnRebook: true },
      process: 'instant',
      calendar: { period: 'day' },
    }),
    offer({
      id: 'pt-subsidy',
      type: 'ptSubsidy',
      name: { fr: 'Subvention abonnement TP', en: 'PT subscription subsidy', de: 'ÖV-Abo-Beitrag', it: 'Sussidio abbonamento TP' },
      description: { fr: "50 % de l'abonnement annuel calculé pour votre trajet, jusqu'à CHF 600 par an. Accordée de suite ; sur contrôle, la quittance doit montrer un abonnement au moins aussi cher.", en: '50% of the yearly pass priced for your commute, up to CHF 600 a year. Attributed at once; if checked, the receipt must show a pass that costs at least as much.', de: '50 % des für Ihren Arbeitsweg berechneten Jahresabos, bis CHF 600 pro Jahr. Sofort bewilligt; bei einer Kontrolle muss die Quittung ein mindestens so teures Abo zeigen.', it: '50 % dell’abbonamento annuale calcolato per il suo tragitto, fino a CHF 600 all’anno. Concesso subito; in caso di controllo, la ricevuta deve mostrare un abbonamento che costa almeno altrettanto.' },
      carParkIds: [],
      eligibility: null,
      exclusivityGroupId: permitGroup,
      subsidy: { pct: 50, capChf: 600, per: 'year' },
      process: 'instant',
      calendar: { period: 'calendarYear' },
      documents: ['ptReceipt'],
    }),
    offer({
      id: 'bike-subsidy',
      type: 'bikeSubsidy',
      name: { fr: 'Subvention vélo ou vélo électrique', en: 'Bike or e-bike subsidy', de: 'Beitrag für Velo oder E-Bike', it: 'Sussidio bici o e-bike' },
      description: { fr: "CHF 300 pour un vélo, 600 pour un vélo électrique, une fois tous les 3 ans.", en: 'CHF 300 for a bike, 600 for an e-bike, once every 3 years.', de: 'CHF 300 für ein Velo, 600 für ein E-Bike, einmal alle 3 Jahre.', it: 'CHF 300 per una bici, 600 per una e-bike, una volta ogni 3 anni.' },
      carParkIds: [],
      eligibility: { all: [{ field: 'ebikeMin', op: 'lte', value: 45 }] },
      subsidy: { capChf: 600, per: 'purchase', everyYears: 3, itemCaps: { bike: 300 } },
      process: 'instant',
      calendar: { period: 'oneOff' },
      documents: ['bikeInvoice'],
    }),
    // Cyprien 10 Dec: no mobility budget in the demo (it competes with the PT subsidy and nobody needs it); the type stays.
    // P2 (Cyprien, 9 Dec): temporary medical parking is an offer the company configures, not a desk-only
    // grant, so its price, exclusivity and payroll follow the usual rules. No exclusivity group: it runs
    // alongside a PT subsidy. The desk decides, with the doctor's note.
    offer({
      id: 'temporary-medical',
      // Q6 (process flows, 11 Dec): its own kind, not a monthly permit.
      type: 'temporaryPermit',
      name: { fr: 'Parking temporaire (médical)', en: 'Temporary parking (medical)', de: 'Befristetes Parkieren (medizinisch)', it: 'Parcheggio temporaneo (medico)' },
      description: {
        fr: "Une place pour quelques semaines quand un certificat médical vous empêche de prendre les transports publics ou le vélo. Gratuite. Une subvention TP éventuelle continue. Le bureau de la mobilité décide sur la base du certificat.",
        en: 'A space for a few weeks when a medical certificate keeps you off public transport or the bike. Free. A PT subsidy, if you have one, carries on. The mobility desk decides from the certificate.',
        de: 'Ein Platz für einige Wochen, wenn Sie laut Arztzeugnis weder ÖV noch Velo nutzen können. Gratis. Ein allfälliger ÖV-Beitrag läuft weiter. Das Mobilitätsbüro entscheidet anhand des Zeugnisses.',
        it: 'Un posto per alcune settimane quando un certificato medico le impedisce di usare i mezzi pubblici o la bici. Gratuito. Un eventuale contributo TP continua. Decide l’ufficio mobilità sulla base del certificato.',
      },
      carParkIds: ['lhq-garage', 'renens-lot'],
      eligibility: null,
      price: { unit: 'free', chf: 0, note: { fr: 'Médical', en: 'Medical', de: 'Medizinisch', it: 'Medico' } },
      process: 'deskReview',
      calendar: { period: 'oneOff' },
      // B6 (Y3, Cyprien Q4): From and Until, up to 90 days; the desk checks the certificate covers them.
      maxStayDays: 90,
      documents: ['medicalCertificate'],
    }),
    // JM task 2 (Cyprien 15 Dec): business and operations request types. A work day is a day of the car park's day
    // offer, paid by a cost centre and outside the monthly days; the others go to the desk (reception books taxis).
    offer({
      id: 'work-day',
      type: 'workDay',
      name: { fr: 'Place pour un jour de travail', en: 'Space for a work day', de: 'Parkplatz für einen Arbeitstag', it: 'Posto auto per una giornata di lavoro' },
      description: { fr: 'Pour un rendez-vous ou une réunion sur un site : une place ce jour-là, payée par le centre de coûts, hors de vos jours du mois. Indiquez le motif ou le déplacement.', en: 'For a meeting or an appointment at a site: a space that day, paid by the cost centre, outside your monthly days. Give the reason or the trip.', de: 'Für einen Termin oder eine Sitzung an einem Standort: ein Parkplatz an diesem Tag, bezahlt von der Kostenstelle, ausserhalb Ihrer Monatstage. Geben Sie den Grund oder die Reise an.', it: 'Per un appuntamento o una riunione in una sede: un posto auto quel giorno, pagato dal centro di costo, fuori dai suoi giorni del mese. Indichi il motivo o la trasferta.' },
      carParkIds: ['lhq-garage', 'renens-lot'],
      eligibility: null,
      price: { unit: 'day', chf: 0, note: { fr: 'Centre de coûts', en: 'Cost centre', de: 'Kostenstelle', it: 'Centro di costo' } },
      process: 'firstCome',
      calendar: { period: 'day' },
      declaredFields: ['hasPlate'],
    }),
    offer({
      id: 'new-place',
      type: 'placeRequest',
      name: { fr: 'Nouveau lieu (client, fournisseur)', en: 'New place (customer, supplier)', de: 'Neuer Ort (Kunde, Lieferant)', it: 'Nuovo luogo (cliente, fornitore)' },
      description: { fr: "Un lieu qui manque dans la liste des lieux de l'entreprise, avec son centre de coûts. Le bureau de la mobilité l'ajoute.", en: 'A place missing from the company places, with its cost centre. The mobility desk adds it.', de: 'Ein Ort, der in der Liste der Firmenorte fehlt, mit seiner Kostenstelle. Das Mobilitätsbüro fügt ihn hinzu.', it: "Un luogo che manca nell'elenco dei luoghi dell'azienda, con il suo centro di costo. L'ufficio mobilità lo aggiunge." },
      carParkIds: [],
      eligibility: null,
      price: { unit: 'free', chf: 0 },
      process: 'deskReview',
      calendar: { period: 'oneOff' },
    }),
    offer({
      id: 'taxi',
      type: 'taxi',
      name: { fr: 'Taxi pour un visiteur', en: 'Taxi for a visitor', de: 'Taxi für einen Besuch', it: 'Taxi per un visitatore' },
      description: { fr: 'La réception réserve le taxi et saisit le prix après la course, sur votre centre de coûts.', en: 'Reception books the taxi and enters the fare after the ride, on your cost centre.', de: 'Der Empfang bestellt das Taxi und erfasst den Preis nach der Fahrt, auf Ihre Kostenstelle.', it: 'La reception prenota il taxi e inserisce il prezzo dopo la corsa, sul suo centro di costo.' },
      carParkIds: [],
      eligibility: null,
      price: { unit: 'free', chf: 0, note: { fr: 'Centre de coûts', en: 'Cost centre', de: 'Kostenstelle', it: 'Centro di costo' } },
      process: 'deskReview',
      calendar: { period: 'oneOff' },
    }),
    offer({
      id: 'other-business',
      type: 'genericRequest',
      category: 'business',
      name: { fr: 'Autre demande professionnelle', en: 'Other work request', de: 'Andere geschäftliche Anfrage', it: 'Altra richiesta di lavoro' },
      description: { fr: 'Une réservation ou une dépense pour le travail qui ne rentre dans aucun autre type : dates, lieu, coût estimé et centre de coûts.', en: 'A booking or an expense for work that fits no other type: dates, place, estimated cost and cost centre.', de: 'Eine Buchung oder Ausgabe für die Arbeit, die zu keinem anderen Typ passt: Daten, Ort, geschätzte Kosten und Kostenstelle.', it: 'Una prenotazione o una spesa di lavoro che non rientra in nessun altro tipo: date, luogo, costo stimato e centro di costo.' },
      carParkIds: [],
      eligibility: null,
      price: { unit: 'free', chf: 0 },
      process: 'deskReview',
      calendar: { period: 'oneOff' },
      requestFields: ['dates', 'place', 'estimatedCost', 'costCentre', 'note'],
    }),
  ];

  const policy: RoundPolicy = {
    id: 'policy-yearly-lhq',
    name: { fr: 'Paliers annuels, Lausanne HQ', en: 'Yearly tiers, Lausanne HQ', de: 'Jahresstufen, Lausanne HQ', it: 'Livelli annuali, Lausanne HQ' },
    tiers: [
      {
        id: 't1-reduced',
        name: { fr: 'Mobilité réduite', en: 'Reduced mobility', de: 'Eingeschränkte Mobilität', it: 'Mobilità ridotta' },
        who: { field: 'reducedMobility', op: 'isTrue' },
        rankedBy: [{ field: 'requestedAt', dir: 'asc' }],
        poolIds: ['lhq-garage-yearly'],
        ifNotGranted: 'nextTier',
        grantAll: true,
      },
      {
        id: 't2-shift',
        name: { fr: 'Horaire avant le premier TP utile', en: 'Shift before first useful PT', de: 'Schicht vor dem ersten passenden ÖV', it: 'Turno prima del primo TP utile' },
        who: { field: 'shiftGapMin', op: 'gt', value: 0 },
        rankedBy: [{ field: 'shiftGapMin', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }],
        poolIds: ['lhq-garage-yearly'],
        ifNotGranted: 'nextTier',
        // Q5 (process flows, Cyprien 11 Dec): only reduced mobility is granted past capacity; this tier is ranked and cut at the spaces left.
      },
      // Cyprien 10 Dec: no carpool tier: carpool permits are granted as crews form (first come), not in the yearly round.
      {
        id: 't4-no-pt',
        name: { fr: 'Pas de vraie alternative TP', en: 'No real PT alternative', de: 'Keine echte ÖV-Alternative', it: 'Nessuna vera alternativa TP' },
        who: { any: [{ field: 'ptCarRatio', op: 'gte', value: 2 }, { field: 'ptMin', op: 'gt', value: 60 }] },
        rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }],
        poolIds: ['lhq-garage-yearly'],
        ifNotGranted: 'nextTier',
        // Q5 (process flows, Cyprien 11 Dec): only reduced mobility is granted past capacity; this tier is ranked and cut at the spaces left.
      },
      {
        id: 't5-dependants',
        name: { fr: 'TP faibles avec enfants', en: 'Weak PT with dependants', de: 'Schwacher ÖV mit Kindern', it: 'TP deboli con figli a carico' },
        who: { all: [{ field: 'ptCarRatio', op: 'between', value: [1.5, 2] }, { field: 'dependants', op: 'gt', value: 0 }] },
        rankedBy: [{ field: 'ptMin', dir: 'desc' }],
        poolIds: ['lhq-garage-yearly'],
        ifNotGranted: 'nextTier',
        // Q5 (process flows, Cyprien 11 Dec): only reduced mobility is granted past capacity; this tier is ranked and cut at the spaces left.
      },
      {
        // Everyone else eligible, ranked by how weak their alternatives are: the longer and the
        // more broken the PT trip compared with the car, the higher. Good PT (ratio up to 1.3,
        // at most one change, under 45 min) scores low and fills what is left once the weaker
        // alternatives are served (on the demo data most of them, then good PT down to the cut-off).
        id: 't6-open',
        name: { fr: 'Autres employés', en: 'Other employees', de: 'Übrige Mitarbeitende', it: 'Altri dipendenti' },
        who: { all: [] },
        rankedBy: [{ field: 'score', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }],
        score: {
          parts: [
            // PT only: distance and e-bike time would lift people with a decent train above
            // people with a poor one (and a missing e-bike mode would score 0).
            { field: 'ptCarRatio', weight: 50, full: 2, dir: 'desc' },
            { field: 'ptMin', weight: 30, full: 60, dir: 'desc' },
            { field: 'ptChanges', weight: 20, full: 2, dir: 'desc' },
          ],
        },
        poolIds: ['lhq-garage-yearly'],
        ifNotGranted: 'waitlist',
      },
    ],
    waitlistRankedBy: [{ field: 'ptCarRatio', dir: 'desc' }],
    renewalTier: false,
    departmentFloorPct: null,
    lotterySeed: 2027,
    // 10 Dec (company configuration review): what decides the round sits on its policy.
    kind: 'yearly',
    acceptWithinDays: 7,
  };
  const DAILY_SOURCES: PoolPurpose[] = ['occasional', 'yearly', 'carpool'];
  const daily: RoundPolicy = {
    id: 'policy-daily',
    name: { fr: 'Tour quotidien', en: 'Daily round', de: 'Tagesrunde', it: 'Turno giornaliero' },
    // Cyprien, 11 Dec: the daily round takes only what its tiers tick. Every tier ticks the
    // occasional pool, then yearly and carpool spaces nobody holds that day, then released
    // spaces (given last): the same spaces as before, now chosen in the policy, not in code.
    tiers: [
      { id: 'd1-reduced', name: { fr: 'Mobilité réduite', en: 'Reduced mobility', de: 'Eingeschränkte Mobilität', it: 'Mobilità ridotta' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: DAILY_SOURCES, releasedSpaces: true, ifNotGranted: 'nextTier', grantAll: true },
      { id: 'd3-carpool', name: { fr: 'Covoiturage', en: 'Carpool', de: 'Fahrgemeinschaft', it: 'Car pooling' }, who: { field: 'carpoolConfirmed', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: DAILY_SOURCES, releasedSpaces: true, ifNotGranted: 'nextTier' },
      // Cyprien 13 Dec: as in the yearly round, a shift that starts before the first useful PT, earliest gap first.
      { id: 'd4-shift', name: { fr: 'Horaire avant le premier TP utile', en: 'Shift before first useful PT', de: 'Schicht vor dem ersten passenden ÖV', it: 'Turno prima del primo TP utile' }, who: { field: 'shiftGapMin', op: 'gt', value: 0 }, rankedBy: [{ field: 'shiftGapMin', dir: 'desc' }, { field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: DAILY_SOURCES, releasedSpaces: true, ifNotGranted: 'nextTier' },
      { id: 'd5-others', name: { fr: 'Les autres', en: 'Everyone else', de: 'Alle anderen', it: 'Tutti gli altri' }, who: { all: [] }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }, { field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: DAILY_SOURCES, releasedSpaces: true, ifNotGranted: 'waitlist' },
    ],
    waitlistRankedBy: [{ field: 'requestedAt', dir: 'asc' }],
    renewalTier: false,
    departmentFloorPct: null,
    lotterySeed: 15,
    // 10 Dec: the daily round's time and leftover deadline are the policy's (one shared policy for both sites).
    kind: 'daily',
    runsAt: '15:00',
    leftoversUntil: '09:00',
  };

  // Renens: the same tiers on its own policy (the desk can change them apart), drawing on the
  // Renens pools. No carpool pool there: the carpool tier draws on the yearly pools.
  const renensPool: Record<string, string> = { 'lhq-garage-yearly': 'renens-lot-yearly', 'lhq-garage-carpool': 'renens-lot-yearly' };
  const renensPolicy: RoundPolicy = {
    ...policy,
    id: 'policy-yearly-renens',
    name: { fr: 'Paliers annuels, Renens', en: 'Yearly tiers, Renens', de: 'Jahresstufen, Renens', it: 'Livelli annuali, Renens' },
    tiers: policy.tiers.map((t) => ({ ...t, poolIds: [...new Set(t.poolIds.map((id) => renensPool[id] ?? id))], ...(t.cap?.crews ? { cap: { crews: 5 } } : {}) })),
    lotterySeed: 2127,
  };

  return {
    ...header('Demo SA as in the spec and mockups v0.2. Prices, tiers and settings are guesses.'),
    company: {
      id: 'demo-sa',
      name: 'Demo SA',
      legalEntities: ['Demo SA', 'Demo Logistique Sàrl'],
      fiscalYearStartMonth: 1,
      currency: 'CHF',
      languages: ['fr', 'en', 'de', 'it'],
      timezone: 'Europe/Zurich',
      config: DEMO_CONFIG,
    },
    sites: [
      {
        id: 'lausanne-hq',
        name: 'Lausanne HQ',
        address: 'Avenue de la Gare 10, 1003 Lausanne',
        location: { lat: SITES['lausanne-hq'].lat, lon: SITES['lausanne-hq'].lon },
        openingHours: { from: '06:00', to: '21:00' },
        arrivalWindow: { from: '07:30', to: '08:00' },
        shifts: [
          { id: 'early', name: { fr: 'Tôt', en: 'Early', de: 'Früh', it: 'Mattino' }, start: '06:00', end: '14:30', weekdays: WEEK },
        ],
        helpLine: { phone: '021 555 44 12', hours: '07:00–19:00' },
      },
      {
        id: 'renens',
        name: 'Renens',
        address: 'Rue du Simplon 5, 1020 Renens',
        location: { lat: SITES.renens.lat, lon: SITES.renens.lon },
        openingHours: { from: '04:00', to: '23:30' },
        arrivalWindow: { from: '07:30', to: '08:00' },
        shifts: [
          { id: 'night', name: { fr: 'Nuit', en: 'Night', de: 'Nacht', it: 'Notte' }, start: '04:30', end: '13:00', weekdays: WEEK },
          { id: 'early', name: { fr: 'Tôt', en: 'Early', de: 'Früh', it: 'Mattino' }, start: '06:00', end: '14:30', weekdays: WEEK },
          { id: 'late', name: { fr: 'Tard', en: 'Late', de: 'Spät', it: 'Sera' }, start: '14:00', end: '22:30', weekdays: WEEK },
        ],
        helpLine: { phone: '021 555 61 00', hours: '24 h' },
      },
    ],
    carParks: [
      { id: 'lhq-garage', siteId: 'lausanne-hq', name: 'Lausanne HQ garage', address: 'Avenue de la Gare 10, Lausanne, levels -1 and -2', location: { lat: 46.5184, lon: 6.6293 }, kind: 'owned', accessHours: { from: '05:00', to: '23:00' }, totalSpaces: 366, walkToSiteMin: 1, slots: HQ_SLOTS, notes: 'Released yearly spaces join the occasional pool for that day. Reserve is held by the desk for new hires and emergencies. Spaces F1 to F6 hold the fleet cars and the van.' },
      { id: 'renens-lot', siteId: 'renens', name: 'Renens surface lot', address: 'Rue du Simplon 5, Renens', location: { lat: 46.5369, lon: 6.5808 }, kind: 'owned', accessHours: '24h', totalSpaces: 74, walkToSiteMin: 1, slots: RENENS_SLOTS, notes: 'Shift staff (Logistics) have priority on the daily round. Spaces R7 to R10 hold the fleet cars and the van.' },
      { id: 'prail-renens', siteId: 'renens', name: 'Park and Rail Renens', address: 'SBB car park, Renens station', location: { lat: 46.5368, lon: 6.5786 }, kind: 'rented', accessHours: '24h', totalSpaces: 20, walkToSiteMin: 4, slots: RENENS_SLOTS, notes: 'Monthly SBB spaces held by the company, re-assigned in the yearly round.' },
    ],
    pools,
    offers,
    exclusivityGroups: [
      {
        id: permitGroup,
        name: { fr: 'Avantage mobilité principal', en: 'Main commute benefit', de: 'Hauptangebot Arbeitsweg', it: 'Offerta principale per il tragitto' },
        rule: 'oneOf',
        offerIds: ['yearly-permit-lhq', 'yearly-permit-renens', 'carpool', 'pt-subsidy'],
        // G4 (process flows): say who keeps occasional days; a permit holder has none (rule "holds no permit").
        exception: { fr: `Avec la subvention TP, le parking occasionnel reste ouvert, ${PT_HOLDER_DAYS} jours par mois.`, en: `With the PT subsidy, occasional parking stays open, up to ${PT_HOLDER_DAYS} days a month.`, de: `Mit dem ÖV-Beitrag bleibt gelegentliches Parkieren offen, bis ${PT_HOLDER_DAYS} Tage pro Monat.`, it: `Con il contributo TP il parcheggio occasionale resta aperto, fino a ${PT_HOLDER_DAYS} giorni al mese.` },
      },
    ],
    roundPolicies: [policy, daily, renensPolicy],
    savedRules: [],
    deskUsers: [
      { id: 'desk-mobility', name: 'Claire Dubois', role: 'mobilityManager', readOnly: false, email: 'claire.dubois@demo-sa.ch' },
      { id: 'desk-hr', name: 'Martin Steiner', role: 'hr', readOnly: false, email: 'martin.steiner@demo-sa.ch' },
      { id: 'desk-finance', name: 'Paola Rossi', role: 'finance', readOnly: true, email: 'paola.rossi@demo-sa.ch' },
      // P8: reception at the HQ garage gate sees today's list and a plate lookup only (M9).
      { id: 'desk-reception', name: 'Nadia Keller', role: 'reception', readOnly: false, email: 'reception@demo-sa.ch', siteIds: ['lausanne-hq'], carParkIds: ['lhq-garage'] },
      // Q4: CSR and management read the reports only, with no names.
      { id: 'desk-viewer', name: 'Hélène Favre', role: 'viewer', readOnly: true, email: 'helene.favre@demo-sa.ch' },
      // Dashboard Q4 (Cyprien 10 Dec): the pool vehicles' manager, fleet only.
      { id: 'desk-fleet', name: 'Marc Jaquet', role: 'fleetManager', readOnly: false, email: 'marc.jaquet@demo-sa.ch' },
      // A0 (audit Q7): the company's data protection officer reads the audit log; decides nothing.
      { id: 'desk-audit', name: 'Sabine Mettler', role: 'auditor', readOnly: true, email: 'sabine.mettler@demo-sa.ch' },
    ],
    demoToday: TODAY,
  };
}

// ---------------------------------------------------------------------------------------------
// Names, departments, addresses
// ---------------------------------------------------------------------------------------------

export const FIRST: Record<Lang, string[]> = {
  fr: ['Camille', 'Léa', 'Chloé', 'Manon', 'Julie', 'Sarah', 'Laura', 'Emma', 'Céline', 'Aline', 'Mélanie', 'Nadia', 'Sophie', 'Valérie', 'Isabelle', 'Nathalie', 'Elodie', 'Margaux', 'Lucie', 'Inès', 'Luc', 'Thomas', 'Hugo', 'Paul', 'Nicolas', 'Julien', 'Mathieu', 'Olivier', 'Pierre', 'David', 'Daniel', 'Antoine', 'Yann', 'Romain', 'Sébastien', 'Christophe', 'Guillaume', 'Jérôme', 'Loïc', 'Maxime'],
  de: ['Nina', 'Anna', 'Lena', 'Sandra', 'Katrin', 'Petra', 'Jonas', 'Lukas', 'Martin', 'Stefan', 'Andreas', 'Reto', 'Urs', 'Beat', 'Simon', 'Fabian'],
  it: ['Marco', 'Elena', 'Giulia', 'Francesca', 'Luca', 'Matteo', 'Paola', 'Davide', 'Sara', 'Alessandro'],
  en: ['Emily', 'James', 'Olivia', 'Daniel', 'Sophie', 'Ryan', 'Hannah', 'Michael'],
};
export const LAST: Record<Lang, string[]> = {
  fr: ['Favre', 'Rochat', 'Morel', 'Girard', 'Python', 'Duc', 'Rey', 'Perret', 'Monod', 'Sauthier', 'Bovet', 'Barbey', 'Chappuis', 'Jaquier', 'Cuendet', 'Pittet', 'Gay', 'Bonvin', 'Dupuis', 'Mercier', 'Rossier', 'Blanc', 'Bolomey', 'Vuilleumier', 'Golay', 'Rapin', 'Thévenaz', 'Cornaz', 'Pasche', 'Devaud', 'Martin', 'Ducret', 'Rouge', 'Mottier', 'Gilliéron', 'Despland'],
  de: ['Keller', 'Weber', 'Meier', 'Müller', 'Schmid', 'Steiner', 'Brunner', 'Baumann', 'Fischer', 'Huber', 'Zimmermann', 'Graf'],
  it: ['Bianchi', 'Rossi', 'Costa', 'Lopes', 'Ferrari', 'Romano', 'Galli', 'Martins', 'Pereira', 'Rodrigues'],
  en: ['Smith', 'Taylor', 'Brown', 'Walker', 'Wilson', 'Clarke'],
};
export const STREETS = ['Chemin des Vergers', 'Route de Lausanne', 'Rue du Bourg', 'Avenue de la Gare', 'Chemin du Levant', 'Rue de la Poste', 'Chemin des Fleurs', 'Route de Bercher', 'Chemin de la Forêt', 'Rue Centrale', 'Avenue des Alpes', 'Chemin du Stand', 'Rue du Collège', 'Route du Jorat', 'Chemin des Pâquerettes', 'Avenue de Morges', 'Rue de Genève', 'Chemin de Bellevue', 'Rue des Moulins', 'Chemin du Crêt'];
export const POSTCODES: Record<string, string> = {
  Lausanne: '1004', 'Renens (VD)': '1020', Prilly: '1008', Pully: '1009', Morges: '1110', Ecublens: '1024', Crissier: '1023', Bussigny: '1030', Lutry: '1095', Epalinges: '1066',
  'Le Mont-sur-Lausanne': '1052', Echallens: '1040', 'Chavannes-près-Renens': '1022', Yverdon: '1400', 'Yverdon-les-Bains': '1400', Vevey: '1800', Montreux: '1820', Cossonay: '1304', Moudon: '1510', Nyon: '1260',
};
const DEPTS_HQ = ['Finance', 'HR', 'IT', 'R&D', 'Sales', 'Marketing', 'Legal', 'Operations'];
const DEPT_WEIGHTS_HQ = [0.12, 0.07, 0.16, 0.25, 0.14, 0.08, 0.04, 0.14];
const CC: Record<string, string> = { Finance: 'CC-110', HR: 'CC-120', IT: 'CC-210', 'R&D': 'CC-410', Sales: 'CC-510', Marketing: 'CC-520', Legal: 'CC-130', Operations: 'CC-610', Logistics: 'CC-710' };
const RAIL_TOWNS = new Set(['Lausanne', 'Renens (VD)', 'Prilly', 'Pully', 'Morges', 'Lutry', 'Bussigny', 'Ecublens', 'Echallens', 'Cheseaux-sur-Lausanne', 'Cossonay', 'Moudon', 'Yverdon-les-Bains', 'Vevey', 'Montreux', 'Nyon', 'Rolle', 'Puidoux', 'Palézieux', 'Chavannes-près-Renens', 'Epalinges', 'Bercher', 'Assens', 'Romanel-sur-Lausanne', 'Etagnières', 'Bretigny-sur-Morrens', 'Allaman', 'Gland', 'Aigle', 'Bex', 'Saint-Prex', 'Aubonne', 'Chexbres', 'Romont (FR)', 'Fribourg', 'Genève', 'Payerne', 'Lucens', 'Bulle', 'Villeneuve (VD)', 'Corseaux']);
const STATIONS: { name: string; lat: number; lon: number }[] = [
  { name: 'Echallens', lat: 46.6395, lon: 6.6339 },
  { name: 'Cheseaux', lat: 46.5869, lon: 6.6054 },
  { name: 'Cossonay-Penthalaz', lat: 46.6155, lon: 6.5079 },
  { name: 'Morges', lat: 46.5108, lon: 6.4946 },
  { name: 'Lutry', lat: 46.5022, lon: 6.6853 },
  { name: 'Palézieux', lat: 46.5434, lon: 6.8370 },
  { name: 'Moudon', lat: 46.6676, lon: 6.7980 },
  { name: 'Bussigny', lat: 46.5517, lon: 6.5543 },
  { name: 'Puidoux-Chexbres', lat: 46.4923, lon: 6.7698 },
  { name: 'Yverdon-les-Bains', lat: 46.7816, lon: 6.6409 },
  { name: 'Allaman', lat: 46.4720, lon: 6.4026 },
  { name: 'Vevey', lat: 46.4628, lon: 6.8434 },
];

// ---------------------------------------------------------------------------------------------
// The commute model (straight line and plausible speeds; W1 replaces it with recordings)
// ---------------------------------------------------------------------------------------------

export interface Place extends LatLon {
  town: string;
  /** Town has a rail or metro station (or a fast bus to one). */
  rail: boolean;
  /** Stable noise per place, 0..1. */
  noise: number;
}

function elevationOf(p: LatLon, noise: number): number {
  const { n, e } = wgs84ToLv95(p.lat, p.lon);
  // Lausanne rises from the lake (372 m) to the Jorat (~900 m): a rough slope to the north.
  const base = 400 + Math.max(0, n - 1151500) * 0.014 + Math.max(0, e - 2540000) * 0.002;
  return clamp(base + (noise - 0.5) * 80, 372, 950);
}

const yearlyDays = (contractPct: number) => Math.round(220 * (contractPct / 100));
const passChf = (zones: number) => Math.min(760 + (zones - 2) * 230, 2950);
const zonesFor = (d: number) => clamp(Math.ceil(d / 4.5) + 1, 2, 12);

export interface ModelOut {
  record: Omit<CommuteRecord, 'employeeId'>;
  zones: number;
  ptLegs: { mode: LegMode; min: number; from: string; to: string; line?: string }[];
}

/** A site as the straight-line commute model sees it (other demo companies bring their own). */
export interface SiteGeo {
  lat: number;
  lon: number;
  elev: number;
  egressMin: number;
  /** The station the main line ends at, and the door the last walk ends at. */
  station: string;
  door: string;
  /** Where the short bus ride ends. */
  busTo: string;
}
const SITE_GEO: Record<SiteKey, SiteGeo> = {
  'lausanne-hq': { ...SITES['lausanne-hq'], station: 'Lausanne', door: 'Lausanne HQ', busTo: 'Lausanne, gare' },
  renens: { ...SITES.renens, station: 'Renens VD', door: 'Renens site', busTo: 'Lausanne, gare' },
};

function commuteModel(home: Place, siteId: SiteKey, contractPct: number, arrival: { from: string; to: string }): ModelOut {
  return modelCommute(home, siteId, SITE_GEO[siteId], contractPct, arrival);
}

/** Straight-line commute figures for a home and a site (no routing; record.ts replaces them). */
export function modelCommute(home: Place, siteId: string, site: SiteGeo, contractPct: number, arrival: { from: string; to: string }): ModelOut {
  const d = Math.max(0.3, km(home, site));
  const days = yearlyDays(contractPct);
  const roadKm = d * 1.3 + 0.4;
  const carSpeed = d < 3 ? 20 : d < 10 ? 34 : d < 25 ? 52 : 70;
  // Getting to the car, traffic lights, the garage ramp and the walk to the door: 10 min.
  const carMin = Math.round(6 + (roadKm / carSpeed) * 60 + 4);
  const n = home.noise;

  // Public transport: a feeder (walk or bus), a main line, the walk to the door.
  const ptLegs: ModelOut['ptLegs'] = [];
  let ptMin: number;
  let changes: number;
  if (d < 2.2) {
    const bus = Math.round(5 + d * 4);
    ptMin = Math.round(6 + bus + 3 + site.egressMin * 0.5);
    changes = 0;
    ptLegs.push({ mode: 'walk', min: 6, from: 'Home', to: `${home.town}, arrêt` }, { mode: 'bus', min: bus, from: `${home.town}, arrêt`, to: site.busTo, line: String(1 + Math.floor(n * 20)) });
  } else {
    const feeder = home.rail ? Math.round(6 + n * 6) : Math.round(10 + n * 12);
    const lineSpeed = home.rail ? (d > 12 ? 62 : 42) : 26;
    const main = Math.round(((d * 1.2) / lineSpeed) * 60 + 2);
    changes = home.rail ? (d < 8 ? 0 : 1) : d < 8 ? 1 : 2;
    const wait = Math.round(4 + n * 6 + changes * 5);
    ptMin = feeder + main + wait + site.egressMin;
    if (home.rail) ptLegs.push({ mode: 'walk', min: feeder, from: 'Home', to: `${home.town}, gare` });
    else ptLegs.push({ mode: 'walk', min: 4, from: 'Home', to: `${home.town}, poste` }, { mode: 'bus', min: feeder, from: `${home.town}, poste`, to: `${nearestStation(home).name}, gare`, line: String(400 + Math.floor(n * 90)) });
    ptLegs.push({ mode: 'rail', min: main, from: home.rail ? `${home.town}, gare` : `${nearestStation(home).name}, gare`, to: site.station, line: d > 12 ? 'RE' : 'S' + (1 + Math.floor(n * 9)) });
  }
  ptLegs.push({ mode: 'walk', min: site.egressMin, from: site.station, to: site.door });
  const ptRatio = r2(ptMin / carMin);

  const bikeKm = r1(d * 1.25);
  const elevHome = elevationOf(home, n);
  const climb = Math.round(Math.max(0, site.elev - elevHome) + 15 + n * 25);
  const climbHome = Math.round(Math.max(0, elevHome - site.elev) + 15 + n * 25);
  const bikeMin = Math.round((bikeKm / 15) * 60 + 3 + climb / 25);
  const ebikeMin = Math.round((bikeKm / 21) * 60 + 3 + climb / 60);
  const walkMin = Math.round((bikeKm / 4.6) * 60);

  const zones = zonesFor(d);
  const pass = passChf(zones);
  const trips = days * 2;
  const fig = (minutes: number, ch: number, k: number, chf: number, co2: number): ModeFigures => ({ minutes, changes: ch, km: r1(k), yearlyChf: Math.round(chf), co2KgPerYear: Math.round(co2) });
  const modes: Record<CommuteMode, ModeFigures | null> = {
    pt: fig(ptMin, changes, roadKm * 1.05, pass, roadKm * 1.05 * trips * (home.rail ? 0.025 : 0.07)),
    car: fig(carMin, 0, roadKm, roadKm * trips * 0.7 + 1320, roadKm * trips * 0.298),
    bike: bikeKm <= 25 ? fig(bikeMin, 0, bikeKm, bikeKm * trips * 0.1, bikeKm * trips * 0.0056) : null,
    ebike: bikeKm <= 35 ? fig(ebikeMin, 0, bikeKm, bikeKm * trips * 0.15 + 120, bikeKm * trips * 0.0113) : null,
    parkRail: null,
    walk: walkMin <= 45 ? fig(walkMin, 0, bikeKm * 0.9, 0, 0) : null,
  };

  let parkRail: CommuteRecord['parkRail'] = null;
  const st = nearestStation(home);
  const toSt = km(home, st);
  if (!home.rail && d > 7 && toSt < 14 && toSt > 1) {
    const drive = Math.round(3 + ((toSt * 1.3) / 40) * 60);
    const rail = Math.round(((km(st, site) * 1.15) / 55) * 60 + 2);
    const total = drive + 5 + rail + 4 + site.egressMin;
    if (total < ptMin) {
      const driveKm = toSt * 1.3;
      modes.parkRail = fig(total, 0, driveKm + km(st, site) * 1.15, passChf(zonesFor(km(st, site))) + driveKm * trips * 0.7 + 600, driveKm * trips * 0.298 + km(st, site) * trips * 0.009);
      parkRail = { station: st.name, driveMin: drive, location: { lat: st.lat, lon: st.lon } };
    }
  }

  const firstPt = home.rail ? 320 + d * 0.8 + n * 20 : 345 + d * 1.6 + n * 35;
  const firstPtArrival = hhmm(Math.round(clamp(firstPt, 300, 440)));

  const segment: CommuteRecord['segment'] = ptRatio < 1.6 && ptMin <= 50 ? 'goodPt' : bikeKm <= 8 && climb < 200 ? 'cycling' : 'noAlternative';

  // Simplified car route: a gentle curve from home to site, under 12 points.
  const coords: [number, number][] = [];
  const steps = clamp(Math.round(d / 2) + 2, 3, 11);
  const bend = (n - 0.5) * 0.15;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lat = home.lat + (site.lat - home.lat) * t + Math.sin(Math.PI * t) * bend * (site.lon - home.lon);
    const lon = home.lon + (site.lon - home.lon) * t - Math.sin(Math.PI * t) * bend * (site.lat - home.lat);
    coords.push([r5(lon), r5(lat)]);
  }
  const { e, n: north } = wgs84ToLv95(home.lat, home.lon);

  return {
    zones,
    ptLegs,
    record: {
      siteId,
      arrivalWindow: arrival,
      homeKm: r1(d),
      modes,
      ptCarRatio: ptRatio,
      segment,
      firstPtArrival,
      bikeClimbM: climb,
      bikeClimbHomeM: climbHome,
      parkRail,
      carRoute: { coordinates: coords, km: r1(roadKm), minutes: carMin - 4 },
      hectare: Math.floor(e / 100) * 100000 + Math.floor(north / 100),
    },
  };
}

function nearestStation(p: LatLon): { name: string; lat: number; lon: number } {
  let best = STATIONS[0]!;
  let bd = Infinity;
  for (const s of STATIONS) {
    const dd = km(p, s);
    if (dd < bd) {
      bd = dd;
      best = s;
    }
  }
  return best;
}

/** Puts a persona's numbers on a model record (they match the mockups). */
function setFigures(rec: Omit<CommuteRecord, 'employeeId'>, f: Partial<Record<CommuteMode, Partial<ModeFigures>>>, extra: Partial<CommuteRecord> = {}): void {
  for (const [m, v] of Object.entries(f) as [CommuteMode, Partial<ModeFigures>][]) {
    const cur = rec.modes[m];
    rec.modes[m] = { minutes: 0, changes: 0, km: 0, yearlyChf: 0, co2KgPerYear: 0, ...(cur ?? {}), ...v };
  }
  rec.ptCarRatio = r2(rec.modes.pt!.minutes / rec.modes.car!.minutes);
  Object.assign(rec, extra);
}

// ---------------------------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------------------------

interface Persona {
  persona: PersonaId | null;
  first: string;
  last: string;
  lang: Lang;
  site: SiteKey;
  dept: string;
  home: { address: string; postcode: string; town: string; lat: number; lon: number; rail: boolean };
  contractPct: number;
  seniority: number;
  shift?: 'early' | 'night';
  declared: Employee['declared'];
}

const PERSONA_PEOPLE: Persona[] = [
  { persona: 'badPt', first: 'Ines', last: 'Bovet', lang: 'fr', site: 'lausanne-hq', dept: 'R&D', home: { address: 'Route de Bercher 12', postcode: '1040', town: 'Villars-le-Terroir', lat: 46.6487, lon: 6.6407, rail: false }, contractPct: 80, seniority: 6, declared: { dependants: 2, plates: ['VD 482 117'] } },
  { persona: 'couldSwitch', first: 'Léa', last: 'Favre', lang: 'fr', site: 'lausanne-hq', dept: 'HR', home: { address: 'Avenue de Marcelin 8', postcode: '1110', town: 'Morges', lat: 46.5121, lon: 6.4962, rail: true }, contractPct: 100, seniority: 9, declared: { plates: ['VD 230 541'] } },
  { persona: 'reducedMobility', first: 'Marco', last: 'Bianchi', lang: 'it', site: 'lausanne-hq', dept: 'IT', home: { address: 'Chemin de Montelly 20', postcode: '1007', town: 'Lausanne', lat: 46.5165, lon: 6.6098, rail: true }, contractPct: 100, seniority: 4, declared: { reducedMobility: true, plates: ['VD 118 902'] } },
  { persona: 'earlyShift', first: 'Camille', last: 'Rochat', lang: 'fr', site: 'lausanne-hq', dept: 'Finance', home: { address: 'Chemin des Vergers 4', postcode: '1063', town: 'Chapelle-sur-Moudon', lat: 46.6697, lon: 6.7341, rail: false }, contractPct: 100, seniority: 12, shift: 'early', declared: { plates: ['VD 123 456'] } },
  { persona: 'carpool', first: 'Sofia', last: 'Martins', lang: 'fr', site: 'lausanne-hq', dept: 'R&D', home: { address: 'Rue du Bourg 5', postcode: '1040', town: 'Echallens', lat: 46.6418, lon: 6.6325, rail: false }, contractPct: 100, seniority: 5, declared: { carpoolPartnerIds: ['E-0006'], plates: ['VD 771 204'] } },
  { persona: null, first: 'Léo', last: 'Barbey', lang: 'fr', site: 'lausanne-hq', dept: 'IT', home: { address: 'Chemin du Levant 11', postcode: '1040', town: 'Echallens', lat: 46.6372, lon: 6.6372, rail: false }, contractPct: 100, seniority: 3, declared: { carpoolPartnerIds: ['E-0005'], plates: ['VD 655 310'] } },
  { persona: 'cyclist', first: 'Nina', last: 'Keller', lang: 'de', site: 'renens', dept: 'Sales', home: { address: 'Avenue du Château 12', postcode: '1008', town: 'Prilly', lat: 46.5331, lon: 6.6043, rail: true }, contractPct: 80, seniority: 2, declared: {} },
];

/** Names of the mockups, given to the next employees so the screens read the same. */
const MOCKUP_NAMES: [string, string, Lang][] = [
  ['Luc', 'Favre', 'fr'], ['Sara', 'Lopes', 'it'], ['Anne', 'Sauthier', 'fr'], ['Thomas', 'Girard', 'fr'], ['Aline', 'Python', 'fr'], ['Mélanie', 'Duc', 'fr'],
  ['Hugo', 'Rey', 'fr'], ['Elena', 'Costa', 'it'], ['Nadia', 'Perret', 'fr'], ['Paul', 'Monod', 'fr'], ['Jonas', 'Weber', 'de'], ['Daniel', 'Morel', 'fr'], ['Marta', 'Pereira', 'it'],
];

const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

export interface Sampler {
  sample(rnd: () => number): { lat: number; lon: number; town: string; rail: boolean; noise: number };
}

export function commuterSampler(grid: Grid, file: CommuterFile, communeName: string, site: LatLon, maxKm: number): Sampler {
  const commuting = createCommuting(file, grid);
  const k = file.names.indexOf(communeName);
  if (k < 0) throw new Error(`no commune ${communeName}`);
  let cell = -1;
  for (let c = 0; c < grid.count; c++)
    if (commuting.communeOf[c] === k) {
      cell = c;
      break;
    }
  const site95 = wgs84ToLv95(site.lat, site.lon);
  const to = commuting.to(cell)!;
  const cells: number[] = [];
  const cum: number[] = [];
  let total = 0;
  for (let c = 0; c < grid.count; c++) {
    const w = to.perCell[c]!;
    if (!w) continue;
    if (Math.hypot(grid.e[c]! - site95.e, grid.n[c]! - site95.n) > maxKm * 1000) continue;
    total += w;
    cells.push(c);
    cum.push(total);
  }
  return {
    sample(rnd) {
      const x = rnd() * total;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid]! < x) lo = mid + 1;
        else hi = mid;
      }
      const c = cells[lo]!;
      const p = lv95ToWgs84(grid.e[c]! + (rnd() - 0.5) * 80, grid.n[c]! + (rnd() - 0.5) * 80);
      const ci = commuting.communeOf[c]!;
      const town = ci >= 0 ? file.names[ci]! : 'Lausanne';
      return { lat: r5(p.lat), lon: r5(p.lon), town, rail: RAIL_TOWNS.has(town) || hash01(town) < 0.08, noise: hash01(`${c}`) };
    },
  };
}

interface People {
  employees: Employee[];
  places: Map<string, Place>;
  personas: Record<PersonaId, string>;
}

function makeEmployees(count: number, seed: number, grid: Grid, commuters: CommuterFile): People {
  const rnd = mulberry32(seed);
  const samplers: Record<SiteKey, Sampler> = {
    'lausanne-hq': commuterSampler(grid, commuters, 'Lausanne', SITES['lausanne-hq'], 40),
    renens: commuterSampler(grid, commuters, 'Renens (VD)', SITES.renens, 40),
  };
  const employees: Employee[] = [];
  const places = new Map<string, Place>();
  const usedEmails = new Set<string>();
  const email = (f: string, l: string) => {
    let base = `${ascii(f)}.${ascii(l)}`;
    let e = `${base}@demo-sa.ch`;
    for (let i = 2; usedEmails.has(e); i++) e = `${base}${i}@demo-sa.ch`;
    usedEmails.add(e);
    return e;
  };
  const hired = (years: number, i: number) => `${2026 - years}-${pad(1 + (i % 12))}-01`;
  const personas = {} as Record<PersonaId, string>;

  for (let i = 1; i <= count; i++) {
    const id = eid(i);
    const pp = PERSONA_PEOPLE[i - 1];
    if (pp) {
      if (pp.persona) personas[pp.persona] = id;
      const shiftWork = !!pp.shift;
      employees.push({
        id,
        firstName: pp.first,
        lastName: pp.last,
        email: email(pp.first, pp.last),
        language: pp.lang,
        siteId: pp.site,
        department: pp.dept,
        costCentre: CC[pp.dept]!,
        contractPct: pp.contractPct,
        workPattern: { weekdays: pp.contractPct === 100 ? WEEK : ['mon', 'tue', 'thu', 'fri'], start: pp.shift === 'early' ? '06:00' : '08:00', end: pp.shift === 'early' ? '14:30' : '17:00', ...(pp.shift ? { shiftId: pp.shift } : {}) },
        home: { address: pp.home.address, postcode: pp.home.postcode, town: pp.home.town, location: { lat: pp.home.lat, lon: pp.home.lon }, quality: 'exact', geocoder: 'synthetic' },
        hr: { grade: `G${6 + (i % 4)}`, seniorityYears: pp.seniority, hiredOn: hired(pp.seniority, i), onCall: false, shiftWork, companyCar: false },
        declared: pp.declared,
        ...(pp.persona ? { persona: pp.persona } : {}),
      });
      places.set(id, { lat: pp.home.lat, lon: pp.home.lon, town: pp.home.town, rail: pp.home.rail, noise: hash01(id) });
      continue;
    }
    const site: SiteKey = rnd() < 0.79 ? 'lausanne-hq' : 'renens';
    const mock = MOCKUP_NAMES[i - PERSONA_PEOPLE.length - 1];
    let lang: Lang = rnd() < 0.76 ? 'fr' : rnd() < 0.5 ? 'de' : rnd() < 0.6 ? 'it' : 'en';
    let first = pick(rnd, FIRST[lang]);
    let last = pick(rnd, LAST[lang]);
    if (mock) [first, last, lang] = mock;
    let dept: string;
    if (site === 'renens') dept = rnd() < 0.6 ? 'Logistics' : rnd() < 0.6 ? 'Operations' : 'Sales';
    else {
      const x = rnd();
      let acc = 0;
      dept = DEPTS_HQ[DEPTS_HQ.length - 1]!;
      for (let k = 0; k < DEPTS_HQ.length; k++) {
        acc += DEPT_WEIGHTS_HQ[k]!;
        if (x < acc) {
          dept = DEPTS_HQ[k]!;
          break;
        }
      }
    }
    if (mock && first === 'Jonas') dept = 'Logistics';
    if (mock && first === 'Daniel') dept = 'Operations';
    const contractPct = pick(rnd, [100, 100, 100, 100, 100, 100, 80, 80, 80, 60, 50, 40]);
    const days: Weekday[] = contractPct >= 100 ? WEEK : contractPct >= 80 ? WEEK.filter((d) => d !== (rnd() < 0.5 ? 'wed' : 'fri')) : contractPct >= 60 ? ['mon', 'tue', 'thu'] : ['tue', 'wed'];
    const drawn: 'early' | 'late' | 'night' | undefined =
      dept === 'Logistics' ? pick(rnd, ['early', 'early', 'late', 'night'] as const) : dept === 'Operations' && rnd() < 0.3 ? 'early' : mock && first === 'Luc' ? 'night' : undefined;
    // Only shifts the site runs (HQ: early only); the draw stays the same so the rest of the staff does not move.
    const shift = drawn && !SITE_SHIFTS[site].includes(drawn) ? 'early' : drawn;
    const startOffice = pick(rnd, ['07:30', '08:00', '08:00', '08:30', '09:00']);
    const start = shift === 'early' ? '06:00' : shift === 'late' ? '14:00' : shift === 'night' ? '04:30' : startOffice;
    const end = shift === 'early' ? '14:30' : shift === 'late' ? '22:30' : shift === 'night' ? '13:00' : hhmm(toMin(startOffice) + 540);
    const seniority = Math.floor(Math.pow(rnd(), 1.6) * 30);
    const h = samplers[site].sample(rnd);
    const q = rnd();
    const quality = i === 158 || i === 890 ? 'failed' : i === 412 || i === 1103 || i === 631 ? 'locality' : q < 0.93 ? 'exact' : q < 0.985 ? 'street' : q < 0.995 ? 'locality' : 'failed';
    const town = h.town.replace(' (VD)', '');
    const number = 1 + Math.floor(rnd() * 40);
    const address = quality === 'locality' ? `${pick(rnd, STREETS)}, ${town}` : quality === 'failed' ? (rnd() < 0.5 ? `c/o ${pick(rnd, LAST.fr)}, ${pick(rnd, STREETS)} ${number}` : `${pick(rnd, STREETS)} ${number}`) : `${pick(rnd, STREETS)} ${number}`;
    const plates = rnd() < 0.72 ? [`VD ${100 + Math.floor(rnd() * 899)} ${100 + Math.floor(rnd() * 899)}`] : undefined;
    const dependants = rnd() < 0.3 ? 1 + Math.floor(rnd() * 3) : undefined;
    const reduced = rnd() < 0.008 || (mock && first === 'Anne') ? true : undefined;
    employees.push({
      id,
      firstName: first,
      lastName: last,
      email: email(first, last),
      language: lang,
      siteId: site,
      department: dept,
      costCentre: CC[dept]!,
      contractPct,
      workPattern: { weekdays: days, start, end, ...(shift ? { shiftId: shift } : {}) },
      home: {
        address,
        postcode: quality === 'failed' ? '' : (POSTCODES[h.town] ?? ''),
        town: quality === 'failed' && rnd() < 0.5 ? '' : town,
        ...(quality === 'failed' ? {} : { location: { lat: h.lat, lon: h.lon } }),
        quality,
        geocoder: 'synthetic',
      },
      hr: { grade: `G${3 + Math.floor(rnd() * 10)}`, seniorityYears: seniority, hiredOn: hired(seniority, i), onCall: dept === 'IT' && rnd() < 0.15, shiftWork: !!shift, companyCar: dept === 'Sales' && rnd() < 0.12 },
      declared: { ...(dependants ? { dependants } : {}), ...(plates ? { plates } : {}), ...(reduced ? { reducedMobility: true } : {}) },
    });
    if (quality !== 'failed') places.set(id, { lat: h.lat, lon: h.lon, town: h.town, rail: h.rail, noise: h.noise });
  }
  return { employees, places, personas };
}

// ---------------------------------------------------------------------------------------------
// Commutes, hectares, trips, comparisons
// ---------------------------------------------------------------------------------------------

export function arrivalOf(emp: Employee): { from: string; to: string } {
  const s = toMin(emp.workPattern.start);
  // Shift staff must be on site 15 minutes before the start (changing room).
  const by = emp.workPattern.shiftId ? s - 15 : s;
  return { from: hhmm(by - 30), to: hhmm(by) };
}

function makeCommutes(people: People): { records: CommuteRecord[]; models: Map<string, ModelOut> } {
  const records: CommuteRecord[] = [];
  const models = new Map<string, ModelOut>();
  for (const emp of people.employees) {
    const place = people.places.get(emp.id);
    if (!place) continue;
    const m = commuteModel(place, emp.siteId as SiteKey, emp.contractPct, arrivalOf(emp));
    const rec = m.record;
    switch (emp.persona) {
      case 'badPt':
        setFigures(rec, { pt: { minutes: 74, changes: 1, yearlyChf: 1480 }, car: { minutes: 26 }, ebike: { minutes: 58 }, parkRail: { minutes: 52 } }, { segment: 'noAlternative', bikeClimbHomeM: 340, firstPtArrival: '06:40' });
        rec.parkRail = { station: 'Echallens', driveMin: 12, location: { lat: 46.6395, lon: 6.6339 } };
        break;
      case 'couldSwitch':
        setFigures(rec, { pt: { minutes: 27, changes: 0 }, car: { minutes: 24 } }, { segment: 'goodPt', firstPtArrival: '05:31' });
        break;
      case 'earlyShift':
        setFigures(rec, { pt: { minutes: 52, changes: 2 }, car: { minutes: 28 } }, { segment: 'goodPt', firstPtArrival: '06:41' });
        break;
      case 'carpool':
        setFigures(rec, { pt: { minutes: 58, changes: 1 }, car: { minutes: 25 } }, { segment: 'noAlternative' });
        break;
      case 'cyclist':
        setFigures(rec, { bike: { minutes: 14 }, ebike: { minutes: 11 } }, { segment: 'cycling' });
        break;
    }
    records.push({ employeeId: emp.id, ...rec });
    models.set(emp.id, m);
  }
  return { records, models };
}

function makeHectares(grid: Grid, siteId: SiteKey, radiusKm: number): HectaresFile {
  const site = SITES[siteId];
  const s95 = wgs84ToLv95(site.lat, site.lon);
  const out: HectaresFile = {
    ...header('Synthetic: same commute model as commutes.json applied to each inhabited hectare. W1 replaces it with a Prism field.'),
    siteId,
    arrivalWindow: { from: '07:30', to: '08:00' },
    cellM: 100,
    radiusKm,
    e: [],
    n: [],
    residents: [],
    pt: [],
    car: [],
    bike: [],
    ebike: [],
    parkRail: [],
    zones: [],
    passChf: [],
    parks: STATIONS.filter((s) => km(s, site) < radiusKm).map((s, i) => ({ id: `prail-${ascii(s.name)}`, name: `P+Rail ${s.name}`, lat: s.lat, lon: s.lon, kind: 'parkRail' as const, spaces: 20 + ((i * 37) % 120), savesMin: 5 + ((i * 7) % 15) })),
  };
  for (let c = 0; c < grid.count; c++) {
    if (!grid.res[c]) continue;
    const de = grid.e[c]! - s95.e;
    const dn = grid.n[c]! - s95.n;
    if (de * de + dn * dn > radiusKm * radiusKm * 1e6) continue;
    const p = lv95ToWgs84(grid.e[c]!, grid.n[c]!);
    const noise = hash01(`${c}`);
    // Rail access for a hectare: near one of the stations, or in the city.
    const st = nearestStation(p);
    const rail = km(p, st) < 1.5 || Math.hypot(de, dn) < 4000 || noise < 0.15;
    const m = commuteModel({ ...p, town: '', rail, noise }, siteId, 100, { from: '07:30', to: '08:00' });
    out.e.push(Math.round(grid.e[c]!));
    out.n.push(Math.round(grid.n[c]!));
    out.residents.push(grid.res[c]!);
    out.pt.push(m.record.modes.pt!.minutes);
    out.car.push(m.record.modes.car!.minutes);
    out.bike.push(m.record.modes.bike?.minutes ?? -1);
    out.ebike.push(m.record.modes.ebike?.minutes ?? -1);
    out.parkRail.push(m.record.modes.parkRail?.minutes ?? -1);
    out.zones.push(m.zones);
    out.passChf.push(passChf(m.zones));
  }
  return out;
}

/** The model's legs scaled so they add up to exactly `minutes` (the record's figure, set by hand for personas). */
function scaleLegs(legs: ModelOut['ptLegs'], minutes: number): ModelOut['ptLegs'] {
  const total = legs.reduce((s, l) => s + l.min, 0);
  const out = legs.map((l) => ({ ...l, min: Math.max(1, Math.round((l.min * minutes) / total)) }));
  // Rounding: put the difference on the longest leg.
  const diff = minutes - out.reduce((s, l) => s + l.min, 0);
  const longest = out.reduce((a, l, i) => (l.min > out[a]!.min ? i : a), 0);
  out[longest]!.min += diff;
  return out;
}

const iso = (date: string, min: number) => `${date}T${hhmm(min)}:00+01:00`;

function tripFrom(date: string, startMin: number, legs: { mode: LegMode; min: number; from: string; to: string; line?: string }[], fromLL: LatLon, toLL: LatLon, id: string, delayMin = 0): Trip {
  let t = startMin;
  // A delay carries over to every later leg: the scheduled times stay, the expected ones move.
  let late = 0;
  const out: TripLeg[] = [];
  const n = legs.length;
  legs.forEach((l, i) => {
    const a = { lat: r5(fromLL.lat + ((toLL.lat - fromLL.lat) * i) / n), lon: r5(fromLL.lon + ((toLL.lon - fromLL.lon) * i) / n) };
    const b = { lat: r5(fromLL.lat + ((toLL.lat - fromLL.lat) * (i + 1)) / n), lon: r5(fromLL.lon + ((toLL.lon - fromLL.lon) * (i + 1)) / n) };
    const transit = l.mode !== 'walk' && l.mode !== 'car' && l.mode !== 'bike' && l.mode !== 'ebike';
    if (transit && l.mode === 'rail') late = Math.max(late, delayMin);
    const delay = late;
    out.push({
      mode: l.mode,
      from: { name: l.from, ...a, ...(transit ? { platform: l.mode === 'rail' ? String(1 + (i % 4)) : 'A' } : {}) },
      to: { name: l.to, ...b },
      departure: iso(date, t + delay),
      arrival: iso(date, t + l.min + delay),
      scheduledDeparture: iso(date, t),
      scheduledArrival: iso(date, t + l.min),
      durationMin: l.min,
      distanceM: Math.round(km(a, b) * 1000),
      realTime: transit || delay > 0,
      ...(l.line ? { line: { name: l.line, category: l.mode === 'rail' ? l.line.replace(/\d+/g, '') || 'S' : 'B', operator: l.mode === 'rail' ? 'SBB' : 'tl' } } : {}),
      ...(transit && l.mode === 'rail' ? { occupancy: 'low' as const } : {}),
      ...(l.mode === 'car' ? { geometry: [[fromLL.lon, fromLL.lat], [toLL.lon, toLL.lat]] as [number, number][] } : {}),
    });
    t += l.min;
  });
  const dur = t + late - startMin;
  return { id, departure: out[0]!.departure, arrival: out[out.length - 1]!.arrival, durationMin: dur, changes: Math.max(0, out.filter((l) => l.mode !== 'walk' && l.mode !== 'car').length - 1), legs: out };
}

function makeTrip(emp: Employee, rec: CommuteRecord, model: ModelOut, persona: PersonaId, date: string, companyFile: CompanyFile): TripFile {
  const site = companyFile.sites.find((s) => s.id === emp.siteId)!;
  const home = emp.home.location!;
  const by = toMin(rec.arrivalWindow.to);
  const legs = scaleLegs(model.ptLegs, rec.modes.pt!.minutes);
  const ptDur = legs.reduce((s, l) => s + l.min, 0);
  const trips = [0, 1, 2].map((j) => tripFrom(date, by - ptDur - 2 - (2 - j) * 30, legs, home, site.location, `${emp.id}-${date}-pt-${j}`, date === '2026-12-09' && j === 2 ? 2 : 0));
  const car = tripFrom(date, by - rec.modes.car!.minutes - 4, [{ mode: 'car', min: rec.modes.car!.minutes, from: emp.home.address, to: site.name }], home, site.location, `${emp.id}-${date}-car`);
  const answer: TripsAnswer = { now: `${date}T06:00:00+01:00`, trips, direct: [car] };
  return { ...header('Synthetic trip: model legs, not a timetable.'), persona, employeeId: emp.id, date, query: { from: home, to: site.location, time: `${date}T${rec.arrivalWindow.to}`, arriveBy: true }, answer };
}

function makePareto(emp: Employee, rec: CommuteRecord, model: ModelOut, persona: PersonaId, companyFile: CompanyFile): ParetoFile {
  const site = companyFile.sites.find((s) => s.id === emp.siteId)!;
  const home = emp.home.location!;
  const days = yearlyDays(emp.contractPct);
  const kinds: [CommuteMode, OptionKind, string][] = [
    ['pt', 'transit', `${emp.home.town} → ${site.name}`],
    ['car', 'car', `By car to ${site.name}`],
    ['parkRail', 'parkRail', `P+Rail ${rec.parkRail?.station ?? ''}`],
    ['ebike', 'ebike', 'E-bike'],
    ['bike', 'bike', 'Bike'],
    ['walk', 'walk', 'On foot'],
  ];
  const carCo2 = rec.modes.car!.co2KgPerYear;
  const options: CommuteOption[] = [];
  for (const [mode, kind, title] of kinds) {
    const f = rec.modes[mode];
    if (!f) continue;
    const by = toMin(rec.arrivalWindow.to);
    const legsIn = mode === 'pt' ? scaleLegs(model.ptLegs, f.minutes) : [{ mode: (mode === 'parkRail' ? 'car' : mode === 'ebike' ? 'ebike' : mode) as LegMode, min: f.minutes, from: emp.home.address, to: site.name }];
    const trip = tripFrom(GENERATED_AT.slice(0, 10), by - f.minutes, legsIn, home, site.location, `p-${mode}`);
    const legs: Leg[] = trip.legs.map((l) => ({ mode: l.mode, from: { name: l.from.name, lat: l.from.lat, lon: l.from.lon }, to: { name: l.to.name, lat: l.to.lat, lon: l.to.lon }, departure: l.departure, arrival: l.arrival, durationMin: l.durationMin, distanceM: l.distanceM, ...(l.line ? { line: l.line } : {}) }));
    const itinerary: Itinerary = { departure: trip.departure, arrival: trip.arrival, durationMin: f.minutes, changes: f.changes, legs };
    const isPt = mode === 'pt' || mode === 'parkRail';
    const passY = mode === 'pt' ? f.yearlyChf : mode === 'parkRail' ? passChf(zonesFor(km(rec.parkRail!.location, site.location))) : 0;
    options.push({
      id: `opt-${mode}`,
      kind,
      title,
      itinerary,
      durationMin: f.minutes,
      changes: f.changes,
      ...(isPt ? { departuresInWindow: 2 + Math.round(model.record.homeKm < 10 ? 4 : 1) } : {}),
      ticketGroup: `${kind}||`,
      kmByMode: { [mode === 'pt' ? 'rail' : mode === 'parkRail' ? 'car' : mode]: f.km },
      cost: {
        yearly: f.yearlyChf,
        products: isPt ? [{ kind: 'zonePassYearly', yearly: passY, components: [{ key: 'mobilis.annual', params: { zones: model.zones }, yearly: passY, provenance: 'estimated' }], provenance: 'estimated', network: 'Mobilis' }] : [],
        extras: f.yearlyChf - passY > 0 ? [{ key: mode === 'car' ? 'car.running' : mode === 'parkRail' ? 'parking.prail.year' : 'bike.running', yearly: Math.round(f.yearlyChf - passY), provenance: 'estimated' }] : [],
        provenance: 'estimated',
      },
      co2KgPerYear: f.co2KgPerYear,
      ...(mode !== 'car' ? { co2SavedKgPerYear: carCo2 - f.co2KgPerYear } : {}),
      hoursPerYear: Math.round((f.minutes * 2 * days) / 60),
      ...(mode === 'parkRail' && rec.parkRail ? { access: { id: `prail-${ascii(rec.parkRail.station)}`, name: rec.parkRail.station, kind: 'parkRail', ...rec.parkRail.location } } : {}),
    });
  }
  const by = (f: (o: CommuteOption) => number) => options.slice().sort((a, b) => f(a) - f(b))[0]!.id;
  const result: CompareResult = {
    options,
    leftOut: [],
    verdict: { cheapest: by((o) => o.cost.yearly), fastest: by((o) => o.durationMin), greenest: by((o) => o.co2KgPerYear), costPerHourSaved: {} },
    stamp: { generatedAt: GENERATED_AT, data: { engine: VERSION }, rules: PARETO_RULES, tripsPerYear: days * 2, workingDaysPerYear: days },
  };
  return { ...header('Synthetic comparison: model figures, not the engine.'), persona, employeeId: emp.id, result };
}

// ---------------------------------------------------------------------------------------------
// Seed: grants, the 2027 round, inbox requests, bookings, releases, survey
// ---------------------------------------------------------------------------------------------

/**
 * Sofia's crew (K5, K2's model): she drives her own car (5 seats, 3 offered) on her carpool permit
 * request. She invited Léo by work email on 5 December and a third passenger, found in her
 * matches, on 7 December; neither has answered, so the crew is still forming and the request
 * waits in the inbox. The crew is granted as soon as one of them confirms (K2), which is the demo
 * moment (A7-03).
 */
function sofiaCrewOf(request: ParkingRequest, passengers: EmployeeId[], byId: Map<EmployeeId, Employee>, config: CompanyConfig): CarpoolCrew[] {
  const sofia = byId.get(request.employeeId);
  if (!sofia) return [];
  const car = sofia.vehicles?.find((v) => v.kind !== 'motorbike');
  return [
    {
      id: 'CREW-0001',
      driverId: sofia.id,
      siteId: sofia.siteId,
      permitRequestId: request.id,
      plate: car?.plate ?? request.plate,
      // What her profile offers (seatsOffered), within the car and the company's crew size, as the engine counts it.
      seats: passengerSeatsOf(sofia, config.carpool),
      passengers: passengers.map((employeeId, i): CrewPassenger =>
        i === 0
          ? { employeeId, state: 'invited', invitedAt: '2026-12-05T08:20:00+01:00', invitedVia: 'email' }
          : { employeeId, state: 'invited', invitedAt: '2026-12-07T12:10:00+01:00', invitedVia: 'match' },
      ),
      status: 'forming',
      createdAt: request.createdAt,
    },
  ];
}

/**
 * P7: HR closed every 2026 month up to November on its cut-off day (the lines are frozen when the
 * demo loads). One decision after November closed: a PT subsidy holder's receipt was refused at a
 * spot check on 2 Dec, the subsidy ended on 15 Nov, so December pays a correction for November.
 */
function seedPayroll(grants: Grant[], requests: ParkingRequest[], P: Record<string, EmployeeId>, spotIds: Set<EmployeeId>, leavers?: EmploymentFile): PayrollMonth[] {
  const months: PayrollMonth[] = Array.from({ length: 11 }, (_, i) => {
    const m = `2026-${pad(i + 1, 2)}`;
    return { month: m, status: 'closed', cutOffOn: `${m}-18`, payOn: `${m}-25`, closedAt: `${m}-18T15:00:00Z`, closedBy: 'desk-hr' };
  });
  const personas = new Set(Object.values(P));
  const leaving = new Set((leavers?.employment ?? []).map((x) => x.employeeId));
  const asked = new Map<EmployeeId, number>();
  for (const r of requests) asked.set(r.employeeId, (asked.get(r.employeeId) ?? 0) + 1);
  const g = grants
    .filter((x) => x.offerId === 'pt-subsidy' && x.from === '2026-01-01' && !x.endedOn && !personas.has(x.employeeId) && !spotIds.has(x.employeeId) && !leaving.has(x.employeeId) && asked.get(x.employeeId) === 1 && grants.filter((y) => y.employeeId === x.employeeId).length === 1)
    .at(-1);
  if (g) {
    g.endedOn = '2026-11-15';
    g.changes = [
      {
        at: '2026-12-02T10:15:00+01:00',
        by: 'desk-mobility',
        action: 'end',
        from: '2026-11-16',
        text: { key: 'grant.change.endSpotCheck', fallback: 'Ended from 16 Nov: the PT receipt was refused at the spot check', params: { date: '2026-11-16' } },
        before: { endedOn: null },
      },
    ];
  }
  return months;
}

/** The staff with HR's first and last working days (employment.json), as the loaders merge them. */
function withEmploymentOf(employees: Employee[], plan: EmploymentFile): Employee[] {
  const by = new Map(plan.employment.map((x) => [x.employeeId, x]));
  return employees.map((e) => {
    const x = by.get(e.id);
    return x ? { ...e, employment: { ...(x.from ? { from: x.from } : {}), ...(x.to ? { to: x.to } : {}) } } : e;
  });
}

/** A daily round's name, as the API writes it: "Daily round, Thu 10 Dec" (+ the car park off the main one). */
function dailyName(date: string, carPark?: string): Localized {
  const d = new Date(`${date}T12:00:00Z`);
  const f = (loc: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, { timeZone: 'UTC', ...o }).format(d).replace(',', '');
  const tail = carPark ? ` (${carPark})` : '';
  return {
    en: `Daily round, ${f('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}${tail}`,
    fr: `Tour quotidien, ${f('fr-CH', { weekday: 'long', day: 'numeric', month: 'long' })}${tail}`,
    de: `Tägliche Runde, ${f('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })}${tail}`,
    it: `Turno giornaliero, ${f('it-CH', { weekday: 'long', day: 'numeric', month: 'long' })}${tail}`,
  };
}

/**
 * B8 (AG7): the address-correction stories, on people who are not personas (data/demo/README.md).
 * - Valérie Girard (E-0408, Rue de la Broye 3, 1530 Payerne): the HR file's geocoder put her pin in
 *   Yverdon (a street of the same name, 17 km from Payerne). She moved the pin and wrote why; the
 *   correction waits for the desk because the pin is far from where the register would put it.
 * - Anna Meier (E-0059, Préverenges): only a post box on file (town-only match); the desk asked her
 *   for her street and number on 7 Dec, open until 14 Dec.
 * - Manon Monod (E-0312): HR's file said "Rue du Lacc 103"; the desk corrected it to Rue du Lac 103
 *   on 3 Dec. Kept as the past correction (export, person history).
 * Homes over the recorded employees.json go in `homes` (the API and mock apply them).
 */
function addressStories(people: People, at: (date: string, time?: string) => string): Pick<SeedFile, 'homes' | 'addressChanges' | 'addressAsks'> {
  const byId = new Map(people.employees.map((e) => [e.id, e]));
  const homes: NonNullable<SeedFile['homes']> = {};
  const addressChanges: NonNullable<SeedFile['addressChanges']> = [];
  const addressAsks: NonNullable<SeedFile['addressAsks']> = [];
  const valerie = byId.get('E-0408');
  if (valerie?.home.location && valerie.home.town.startsWith('Payerne')) {
    const real = structuredClone(valerie.home);
    const wrong = { ...real, location: { lat: 46.77852, lon: 6.64115 }, quality: 'street' as const, geocoder: 'motis' as const, farFromTownKm: 17, doubts: ['farFromTown' as const] };
    homes[valerie.id] = wrong;
    addressChanges.push({
      id: 'AC-B8-PIN',
      employeeId: valerie.id,
      createdAt: at('2026-12-08', '19:15'),
      current: wrong,
      requested: { ...real, geocoder: 'employee' },
      effectiveOn: '2026-12-08',
      status: 'pending',
      kind: 'correction',
      origin: 'employee',
      needsDesk: ['pinMoved'],
      note: `La carte me place à Yverdon. J’habite à Payerne, ${real.address}.`,
    });
  }
  const anna = byId.get('E-0059');
  if (anna && anna.home.quality === 'locality') {
    addressAsks.push({ id: 'AA-B8-POSTBOX', employeeId: anna.id, createdAt: at('2026-12-07', '10:20'), by: 'desk-mobility', text: 'Votre adresse est une case postale : indiquez la rue et le numéro de votre domicile.', dueOn: '2026-12-14', status: 'open' });
  }
  const manon = byId.get('E-0312');
  if (manon?.home.location && manon.home.address.startsWith('Rue du Lac ')) {
    const real = structuredClone(manon.home);
    const typo = { address: real.address.replace('Rue du Lac ', 'Rue du Lacc '), postcode: real.postcode, town: real.town, location: { lat: 46.50785, lon: 6.62689 }, quality: 'street' as const, geocoder: 'motis' as const };
    const fixed = { ...real, geocoder: 'desk' as const, confirmed: { by: 'desk' as const, at: at('2026-12-03', '14:05'), userId: 'desk-mobility' } };
    homes[manon.id] = fixed;
    addressChanges.push({
      id: 'AC-B8-TYPO',
      employeeId: manon.id,
      createdAt: at('2026-12-03', '14:05'),
      current: typo,
      requested: fixed,
      effectiveOn: '2026-12-03',
      status: 'approved',
      kind: 'correction',
      origin: 'desk',
      decidedAt: at('2026-12-03', '14:05'),
      decidedBy: 'desk-mobility',
      appliedOn: '2026-12-03',
    });
  }
  return { homes, addressChanges, addressAsks };
}

/**
 * Cyprien 11 Dec: the dashboard shows at most four addresses to check, so the rest of the desk's
 * work stays in view. The desk checked the other doubtful homes of requesters before the 2027 round
 * opened (confirmed on 20 Nov). Kept open: the employee's statement (Valérie) and the first home of
 * each level (not found, town only, street only), as the address stories need them.
 */
export const DEMO_ADDRESS_CHECKS_MAX = 4;
function quietAddressChecks(people: People, ag7: Pick<SeedFile, 'homes' | 'addressChanges' | 'addressAsks'>, x: { requests: ParkingRequest[]; rounds: Round[]; company: CompanyFile; at: (date: string, time?: string) => string }): void {
  const homes = ag7.homes ?? (ag7.homes = {});
  const employees = people.employees.map((e) => (homes[e.id] ? { ...e, home: homes[e.id]! } : e));
  const offers = new Map(x.company.offers.map((o) => [o.id, o]));
  const checks = addressChecks({
    employees,
    requests: x.requests,
    offerOf: (r) => offers.get(r.offerId),
    rounds: x.rounds,
    changes: ag7.addressChanges ?? [],
    asks: ag7.addressAsks ?? [],
    nameOf: (e) => e.id,
    deskDue: (createdAt) => createdAt.slice(0, 10),
  });
  const keep = new Set(checks.filter((c) => c.source !== 'record').map((c) => c.employeeId));
  for (const level of ['notFound', 'town', 'street'] as const) {
    const c = checks.find((y) => y.source === 'record' && y.level === level && !keep.has(y.employeeId));
    if (c && keep.size < DEMO_ADDRESS_CHECKS_MAX) keep.add(c.employeeId);
  }
  const byId = new Map(employees.map((e) => [e.id, e]));
  for (const c of checks) {
    if (keep.has(c.employeeId)) continue;
    const e = byId.get(c.employeeId)!;
    // A home with no point cannot be confirmed; none of those is past the four kept (checked by the test).
    if (!e.home.location) continue;
    homes[e.id] = { ...e.home, confirmed: { by: 'desk', at: x.at('2026-11-20', '10:00'), userId: 'desk-mobility' } };
  }
}

function makeSeed(people: People, records: CommuteRecord[], company: CompanyFile, seed: number, leavers?: EmploymentFile): SeedFile {
  const rnd = mulberry32(seed + 1);
  const byId = new Map(people.employees.map((e) => [e.id, e]));
  const rec = new Map(records.map((r) => [r.employeeId, r]));
  const P = people.personas;
  const grants: Grant[] = [];
  const requests: ParkingRequest[] = [];
  let gN = 0;
  let rN = 0;
  const gid = () => `G-${pad(++gN, 5)}`;
  const rid = () => `R-${pad(++rN, 5)}`;
  // An explicit id (made after the numbered ones' order is fixed) leaves the counter as it was.
  const at = (date: string, time = '09:00') => `${date}T${time}:00+01:00`;
  const req = (r: Omit<ParkingRequest, 'id' | 'declared' | 'proofs' | 'inbox' | 'history'> & Partial<ParkingRequest>): ParkingRequest => {
    const full: ParkingRequest = { id: r.id ?? rid(), declared: {}, proofs: [], inbox: [], history: [{ at: r.createdAt, by: r.employeeId, kind: 'created', status: r.status }], ...r };
    requests.push(full);
    return full;
  };
  const shiftGap = (e: Employee, r: CommuteRecord) => (r.firstPtArrival && e.workPattern.shiftId ? toMin(r.firstPtArrival) - (toMin(e.workPattern.start) - 15) : 0);

  // 2026 holders: yearly permits by PT/car ratio per car park, then subsidies and budgets.
  const holders = new Set<string>();
  // Waiting for a Renens space all 2026 (no room left): they book days, no subsidy taken instead.
  const waiting2026 = new Set<string>();
  const permit2026 = (e: Employee, carParkId: string, poolId: string, space?: string, accessible = false) => {
    // The yearly offer of the car park's site (one per site).
    const o = company.offers.find((x) => x.type === 'yearlyPermit' && x.carParkIds.includes(carParkId))!;
    const r = req({ employeeId: e.id, offerId: o.id, status: 'granted', createdAt: at('2025-10-12'), period: { from: '2026-01-01', to: '2026-12-31' }, carParkId });
    grants.push({ id: gid(), requestId: r.id, employeeId: e.id, offerId: o.id, kind: 'permit', carParkId, poolId, ...(space ? { space } : {}), ...(accessible ? { features: ['accessible' as const] } : {}), from: '2026-01-01', to: '2026-12-31', priceChf: o.price!.byCarPark?.[carParkId] ?? o.price!.chf });
    holders.add(e.id);
  };
  const ranked = (siteId: string) =>
    people.employees
      .filter((e) => e.siteId === siteId && rec.has(e.id) && !e.hr.companyCar && e.declared.plates && rec.get(e.id)!.homeKm > SEED_ASK.km)
      .sort((a, b) => rec.get(b.id)!.ptCarRatio + shiftGap(b, rec.get(b.id)!) / 30 - (rec.get(a.id)!.ptCarRatio + shiftGap(a, rec.get(a.id)!) / 30));
  for (const id of [P.badPt, P.couldSwitch]) permit2026(byId.get(id)!, 'lhq-garage', 'lhq-garage-yearly');
  // Marco holds one of the accessible spaces of the yearly pool.
  permit2026(byId.get(P.reducedMobility)!, 'lhq-garage', 'lhq-garage-yearly', undefined, true);
  for (const e of ranked('lausanne-hq')) {
    if ([...holders].filter((h) => byId.get(h)!.siteId === 'lausanne-hq').length >= 240) break;
    if (!holders.has(e.id) && e.id !== 'E-0005' && e.id !== 'E-0006' && e.id !== P.earlyShift) permit2026(e, 'lhq-garage', 'lhq-garage-yearly', undefined, !!e.declared.reducedMobility);
  }
  // Renens: up to 40 on the surface lot, as many as its yearly pool has spaces for: the standard
  // ones, then EV drivers on the charging spaces (a permit with no feature never sits on one); the
  // rest at P+Rail while it has room.
  const lotPool = company.pools.find((p) => p.id === 'renens-lot-yearly')!;
  const lotEv = (lotPool.features ?? []).find((f) => f.feature === 'ev')?.spaces ?? 0;
  const lotStandard = lotPool.spaces - (lotPool.features ?? []).filter((f) => f.feature === 'accessible' || f.feature === 'ev').reduce((a, f) => a + f.spaces, 0);
  let ren = 0;
  let lotPlain = 0;
  let lotEvUsed = 0;
  const prailCap = company.pools.find((p) => p.id === 'prail-renens-yearly')!.spaces;
  let prailUsed = 0;
  for (const e of ranked('renens')) {
    if (ren >= 60) break;
    if (holders.has(e.id)) continue;
    const car = e.vehicles?.find((v) => v.plate === e.declared.plates?.[0]);
    const ev = car?.kind === 'ev' || car?.kind === 'phev';
    let onLot = false;
    let charging = false;
    if (ren < 40 && lotPlain < lotStandard) (onLot = true), lotPlain++;
    else if (ren < 40 && ev && lotEvUsed < lotEv) (onLot = charging = true), lotEvUsed++;
    else if (prailUsed >= prailCap) {
      // No room left: on the 2026 waitlist (the ids stay as when everyone got a space).
      const o = company.offers.find((x) => x.id === 'yearly-permit-renens')!;
      req({ employeeId: e.id, offerId: o.id, status: 'waitlisted', createdAt: at('2025-10-12'), period: { from: '2026-01-01', to: '2026-12-31' }, carParkId: 'renens-lot' });
      gid();
      waiting2026.add(e.id);
      ren++;
      continue;
    } else prailUsed++;
    permit2026(e, onLot ? 'renens-lot' : 'prail-renens', onLot ? 'renens-lot-yearly' : 'prail-renens-yearly');
    if (charging) grants[grants.length - 1]!.features = ['ev'];
    ren++;
  }
  // PT subsidies for people with good PT and no permit; budgets; bike subsidies.
  let pt = 0;
  let budget = 0;
  let bike = 0;
  for (const e of people.employees) {
    const r = rec.get(e.id);
    if (!r || holders.has(e.id) || waiting2026.has(e.id) || e.persona === 'carpool' || e.id === 'E-0006') continue;
    if (e.persona === 'cyclist') continue;
    if (r.segment === 'cycling' && bike < 150 && rnd() < 0.4) {
      const q = req({ employeeId: e.id, offerId: 'bike-subsidy', status: 'granted', createdAt: at('2025-04-02') });
      grants.push({ id: gid(), requestId: q.id, employeeId: e.id, offerId: 'bike-subsidy', kind: 'subsidy', from: '2025-04-02', to: '2028-04-01', subsidyChf: 600 });
      bike++;
      continue;
    }
    if (r.segment === 'goodPt' && pt < 210 && rnd() < 0.5) {
      const q = req({ employeeId: e.id, offerId: 'pt-subsidy', status: 'granted', createdAt: at('2025-12-04') });
      grants.push({ id: gid(), requestId: q.id, employeeId: e.id, offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: Math.min(600, Math.round((r.modes.pt?.yearlyChf ?? 1200) / 2)) });
      pt++;
    } else if (budget < 40 && rnd() < 0.08) {
      // Mobility budget dropped from the demo (Cyprien 10 Dec): the draw and the ids it used stay, so
      // every later request and grant keeps its id.
      rid();
      gid();
      budget++;
    }
  }

  // The yearly round 2027 at Lausanne HQ: requests from eligible people, a naive tier pass so the
  // screens have a result (W2 writes the real one; this is not it).
  const policy = company.roundPolicies[0]!;
  const round: Round = {
    id: 'round-yearly-2027-lhq',
    kind: 'yearly',
    offerId: 'yearly-permit-lhq',
    name: { fr: 'Places annuelles 2027, Lausanne HQ', en: 'Yearly spaces 2027, Lausanne HQ', de: 'Jahresparkplätze 2027, Lausanne HQ', it: 'Posti annuali 2027, Lausanne HQ' },
    carParkIds: ['lhq-garage'],
    siteId: 'lausanne-hq',
    opensAt: at('2026-10-01', '00:00'),
    closesAt: at('2026-10-31', '23:59'),
    runsAt: at('2026-11-15', '06:00'),
    covers: { from: '2027-01-01', to: '2027-12-31' },
    status: 'simulated',
    policy,
    capacity: company.pools.find((p) => p.id === 'lhq-garage-yearly')!.spaces,
    overrides: [],
  };
  // Inbox people decided up front, so the round leaves them out where their story says so.
  const named = (first: string, last: string) => people.employees.find((e) => e.firstName === first && e.lastName === last);
  // PT subsidy spot checks: three 2026 holders renewed for 2027 (granted at once, receipt checked
  // by sampling). They take the PT subsidy, so they are not in the permit round (one of the group).
  const spot = people.employees.filter((e) => grants.some((g) => g.employeeId === e.id && g.offerId === 'pt-subsidy')).slice(0, 3);
  const spotIds = new Set(spot.map((e) => e.id));
  // Sofia asks for a carpool space with Léo instead of a permit (one of the group).
  const carpoolCrew = new Set([P.carpool, 'E-0006']);
  // K5: she drives and has invited Léo and a third colleague (opted in, matched).
  const sofiaCrew = carpoolPlan(people.employees, records).sofiaCrew;

  // Rebuild (Cyprien, 10 Dec): four running carpool crews at HQ with their 2026 history, so the
  // carpool spaces are held by crews and solo drivers only get what the crews leave free. Drivers
  // are carpool-plan drivers who held a 2026 yearly permit: it becomes their carpool permit (the
  // driver holds the space, passengers ride). Passengers are opted-in colleagues on the driver's
  // corridor; one who joins after 1 January gives up what they held (their permit or PT subsidy).
  // Histories: a crew all year, the 7-seat car (a passenger joined in June), one with a passenger
  // who left in November, one in its grace period (alone since 25 Nov). Crew members renew the
  // carpool permit for 2027 instead of asking in the permit round. Picked here, made after the round.
  const plan = carpoolPlan(people.employees, records);
  const mainGroup = new Set(company.exclusivityGroups.find((g) => g.id === 'main-commute-benefit')!.offerIds);
  const crewTaken = new Set<string>([P.carpool, 'E-0006', ...sofiaCrew]);
  const lhqHolderGrant = (id: string) => grants.find((g) => g.employeeId === id && g.offerId === 'yearly-permit-lhq' && g.from === '2026-01-01' && g.carParkId === 'lhq-garage' && !g.space && !g.features?.length);
  const holdsMain = (id: string) => grants.some((g) => g.employeeId === id && mainGroup.has(g.offerId) && g.from <= '2026-12-31');
  const STORIES: { from: string; riders: number; joinLate?: string; leftOn?: string; grace?: boolean }[] = [
    { from: '2026-01-01', riders: 2 },
    { from: '2026-03-01', riders: 4, joinLate: '2026-06-01' },
    { from: '2026-02-01', riders: 2, leftOn: '2026-11-20' },
    { from: '2026-04-01', riders: 1, leftOn: '2026-11-25', grace: true },
  ];
  const crewDrivers = plan.drivers.filter((id) => id !== P.carpool && !!lhqHolderGrant(id) && !byId.get(id)!.persona);
  // The 7-seat car's owner tells the second story when they qualify.
  const others = crewDrivers.filter((id) => id !== plan.sevenSeater);
  const ordered = [...others.slice(0, 1), ...(crewDrivers.includes(plan.sevenSeater) ? [plan.sevenSeater] : []), ...others.slice(1)];
  const crewPlan: { story: (typeof STORIES)[number]; driverId: EmployeeId; riders: EmployeeId[]; seats: number }[] = [];
  for (const [i, driverId] of ordered.entries()) {
    const story = STORIES[crewPlan.length];
    if (!story || i >= ordered.length) break;
    const seats = passengerSeatsOf(byId.get(driverId)!, DEMO_CONFIG.carpool);
    const corridor = plan.corridorOf.get(driverId);
    const late = (k: number, n: number) => (story.joinLate && k === n - 1 ? story.joinLate : story.from);
    const fits = (id: string, joins: string) => !crewTaken.has(id) && !spotIds.has(id) && !byId.get(id)!.persona && !requests.some((r) => r.employeeId === id && r.offerId === 'carpool') && (joins > '2026-01-01' || !holdsMain(id));
    const n = Math.min(story.riders, seats);
    const riders: EmployeeId[] = [];
    for (const id of plan.passengers.filter((x) => plan.corridorOf.get(x) === corridor)) {
      if (riders.length >= n) break;
      if (fits(id, late(riders.length, n))) riders.push(id);
    }
    if (!riders.length) continue;
    [driverId, ...riders].forEach((id) => crewTaken.add(id));
    crewPlan.push({ story, driverId, riders, seats });
  }
  // The driver in the grace period asked in the round as well (in case the crew ends); the others did not.
  const crewMembers = new Set(crewPlan.flatMap((c) => [...(c.story.grace ? [] : [c.driverId]), ...c.riders]));


  // Who asks: drivers (a plate declared) at HQ outside the exclusion zone, nine in ten of them,
  // plus the personas. Only people the offer's rules let in: the API refuses the others on submit.
  const permitOffer = company.offers.find((o) => o.id === 'yearly-permit-lhq')!;
  const candidates = people.employees.filter((e) => {
    const r = rec.get(e.id);
    if (!r || e.siteId !== 'lausanne-hq' || e.hr.companyCar || spotIds.has(e.id) || carpoolCrew.has(e.id)) return false;
    if (e.persona === 'couldSwitch' || e.persona === 'reducedMobility' || e.persona === 'badPt' || e.persona === 'earlyShift') return true;
    if (!e.declared.plates || e.contractPct < 40) return false;
    return (r.homeKm > SEED_ASK.km || (r.modes.pt?.minutes ?? 120) > SEED_ASK.ptMin || !!e.declared.reducedMobility) && hash01(`ask${e.id}`) < 0.9;
  });
  const roundReqs = new Map<string, ParkingRequest>();
  // K5: needs decide who and where, wishes only which space. Most EV and plug-in hybrid drivers ask
  // for a charger; everyone at HQ names the garage (the only company car park of the site).
  const needsAndWishes = (e: Employee): Pick<ParkingRequest, 'needs' | 'wishes'> => {
    const car = e.vehicles?.find((v) => v.plate === e.declared.plates?.[0]);
    const ev = (car?.kind === 'ev' || car?.kind === 'phev') && hash01(`evwish${e.id}`) < 0.8;
    return { ...(e.declared.reducedMobility ? { needs: { reducedMobility: true } } : {}), wishes: { ...(ev ? { ev: true } : {}), carParkPrefs: ['lhq-garage'] } };
  };
  for (const e of candidates) {
    const createdAt = e.persona === 'reducedMobility' ? at('2026-10-28', '11:05') : at(`2026-10-${pad(1 + Math.floor(rnd() * 30))}`, '10:15');
    // A disability card: checked by the desk for the others, still to check for Marco (A2 card).
    const card = e.declared.reducedMobility
      ? [{ id: `P-card-${e.id}`, kind: 'disabilityCard' as const, fileName: 'carte_handicap.jpg', uploadedAt: createdAt, ...(e.persona === 'reducedMobility' ? {} : { checkedAt: at('2026-11-05', '09:30'), checkedBy: 'desk-mobility', ok: true }) }]
      : [];
    const r = req({ employeeId: e.id, offerId: 'yearly-permit-lhq', status: 'submitted', createdAt, period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: 'lhq-garage', roundId: round.id, declared: e.declared, ...(e.declared.plates ? { plate: e.declared.plates[0] } : {}), ...needsAndWishes(e) });
    r.proofs.push(...card);
    roundReqs.set(e.id, r);
  }
  // Run the round with the allocation engine, on the state before 2027 (the 2026 permits held).
  const ctx = contextFromFixtures(
    {
      company,
      employees: { ...company, companyId: company.company.id, employees: people.employees, personas: people.personas } as EmployeesFile,
      commutes: { ...company, timetableYear: 2027, referenceDate: '2027-01-19', records } as CommutesFile,
      seed: { grants, bookings: [], releases: [] },
    },
    round.runsAt,
  );
  // Same rules as a submit (A1-01): a request the offer refuses is not in the round.
  for (const [empId, r] of [...roundReqs]) {
    const ev = evaluate(permitOffer.eligibility, subjectFor({ employee: byId.get(empId)!, commute: rec.get(empId) ?? null, grants: [], request: r, offers: company.offers, config: company.company.config! }));
    if (ev.pass || ev.needsCheck.length) continue;
    roundReqs.delete(empId);
    requests.splice(requests.indexOf(r), 1);
  }
  // Sofia's invited passenger rides instead of asking for a permit. Dropped after the requests are
  // made, like the refused ones, so request ids and random draws stay as they were.
  for (const empId of sofiaCrew) {
    const r = roundReqs.get(empId);
    if (!r) continue;
    roundReqs.delete(empId);
    requests.splice(requests.indexOf(r), 1);
  }
  // Carpool crew members renew their carpool permit instead (see the crews below); same way.
  for (const empId of crewMembers) {
    const r = roundReqs.get(empId);
    if (!r) continue;
    roundReqs.delete(empId);
    requests.splice(requests.indexOf(r), 1);
  }
  // T13: the round runs on the requests as the leavers left them (closed, or cut to the last day).
  for (const x of leavers?.employment ?? []) {
    if (!x.to) continue;
    const fx = leaverEffects({ id: x.employeeId, employment: { to: x.to } }, { grants, requests, bookings: [] }, GENERATED_AT, GENERATED_AT.slice(0, 10));
    for (const r of fx.requests) {
      requests[requests.findIndex((q) => q.id === r.id)] = r;
      if (roundReqs.get(r.employeeId)?.id !== r.id) continue;
      if (r.status === 'cancelled') roundReqs.delete(r.employeeId);
      else roundReqs.set(r.employeeId, r);
    }
  }
  // Marco's card is not checked yet. R6 (run 5 N-15): the round leaves a request with a proof to
  // check out (not ranked, granted or waitlisted); once the desk marks it valid it goes in its tier.
  const marco = roundReqs.get(P.reducedMobility);
  if (marco) {
    marco.proofs = marco.proofs.map((p) => (p.kind === 'disabilityCard' ? { ...p, id: 'P-2' } : p));
    marco.status = 'needsCheck';
    marco.inbox = ['proofToCheck'];
    marco.dueOn = '2026-12-10';
  }
  round.result = runTieredRound(round, [...roundReqs.values()].filter((r) => !waitsForProof(r, round)), ctx);
  const tiers = round.result.tiers;
  // The round ran on 15 November but is not published: the result is the desk's draft, and the
  // requests stay "submitted" (no placement, no decision) until the desk publishes it.

  // Inbox: the cards of the mockup (A1), on the personas and the mockup names.
  // Camille: waitlisted in the 2026 round (day shift then); on the early shift since November, she
  // appeals that published decision. Her 2027 request waits in the 2027 round like everyone's.
  const camilleEmp = byId.get(P.earlyShift)!;
  const camilleRec = rec.get(P.earlyShift);
  {
    const createdAt = at('2025-10-14', '08:50');
    const sentence = { fr: 'Le tour a eu lieu : vous êtes numéro 4 sur la liste d’attente.', en: 'The round has run: you are number 4 on the waitlist.', de: 'Die Runde ist gelaufen: Sie sind Nummer 4 auf der Warteliste.', it: 'Il turno ha avuto luogo: lei è il numero 4 in lista d’attesa.' };
    const r = req({ employeeId: camilleEmp.id, offerId: 'yearly-permit-lhq', status: 'needsCheck', createdAt, period: { from: '2026-01-01', to: '2026-12-31' }, carParkId: 'lhq-garage', roundId: 'round-yearly-2026-lhq', declared: camilleEmp.declared, plate: camilleEmp.declared.plates?.[0] ?? 'VD 123 456', inbox: ['appeal'], dueOn: '2026-12-11' });
    r.placement = { employeeId: camilleEmp.id, requestId: r.id, tierId: null, rank: 4, key: camilleRec?.ptCarRatio ?? 0, granted: false, carParkId: 'lhq-garage', sentence };
    r.decision = { at: at('2025-11-16', '09:00'), by: 'system', outcome: 'waitlisted', sentence };
    const first = camilleRec?.firstPtArrival ?? '06:36';
    r.appeal = {
      at: at('2026-12-02', '18:40'),
      // B8 (Y12): Camille writes in French, her language.
      text: `Depuis le 1er novembre, je travaille en équipe du matin : je commence à 06:00 et je dois être au vestiaire à 05:45. Le premier transport public depuis Chapelle-sur-Moudon arrive sur le site à ${first} seulement, donc je viens en voiture tous les jours et je paie des jours occasionnels.`,
      proofs: [{ id: 'P-1', kind: 'shiftSchedule', fileName: 'planning_equipe_matin.pdf', uploadedAt: at('2026-12-02', '18:40') }],
    };
    r.proofs = [...r.appeal.proofs];
    r.history.push({ at: r.decision.at, by: 'system', kind: 'placed', status: 'waitlisted', text: sentence.en, sentence }, { at: r.appeal.at, by: camilleEmp.id, kind: 'appealed', status: 'needsCheck' });
  }
  // An address the geocoders could not place: the request waits for the desk to fix it (no
  // commute figures, so no tier yet). Someone whose recorded address really is poor.
  const poor = (e: Employee) => (e.home.quality === 'failed' || e.home.quality === 'locality') && e.siteId === 'lausanne-hq' && !e.hr.companyCar && !!e.declared.plates && !roundReqs.has(e.id);
  const addressCase = [named('Marta', 'Pereira'), ...people.employees].find((e): e is Employee => !!e && poor(e));
  if (addressCase) req({ employeeId: addressCase.id, offerId: 'yearly-permit-lhq', status: 'needsCheck', createdAt: at('2026-10-20', '12:10'), period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: 'lhq-garage', declared: addressCase.declared, plate: addressCase.declared.plates![0], inbox: ['addressFailed'], dueOn: '2026-12-11' });
  req({ employeeId: P.carpool, offerId: 'carpool', status: 'needsCheck', createdAt: at('2026-12-05', '08:20'), period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: 'lhq-garage', inbox: ['carpoolPartner'], dueOn: '2026-12-19', plate: 'VD 771 204', crewId: 'CREW-0001' });
  const crews = sofiaCrewOf(requests.find((r) => r.crewId === 'CREW-0001')!, sofiaCrew, byId, company.company.config!);
  req({ employeeId: P.cyclist, offerId: 'bike-subsidy', status: 'needsCheck', createdAt: at('2026-12-08', '19:02'), proofs: [{ id: 'P-3', kind: 'bikeInvoice', fileName: 'facture_velo.pdf', uploadedAt: at('2026-12-08', '19:02') }], inbox: ['proofToCheck'], dueOn: '2026-12-16' });
  for (const e of spot) {
    const prev = grants.find((g) => g.employeeId === e.id && g.offerId === 'pt-subsidy')!;
    const q = req({ employeeId: e.id, offerId: 'pt-subsidy', status: 'granted', createdAt: at('2026-12-06'), period: { from: '2027-01-01', to: '2027-12-31' }, proofs: [{ id: `P-${e.id}`, kind: 'ptReceipt', fileName: 'abonnement_2027.pdf', uploadedAt: at('2026-12-06') }], inbox: ['spotCheck'], dueOn: '2026-12-15' });
    q.decision = { at: q.createdAt, by: 'system', outcome: 'granted', sentence: { fr: `Accordé : CHF ${prev.subsidyChf} par an pour votre abonnement.`, en: `Attributed: CHF ${prev.subsidyChf} a year towards your pass.`, de: `Bewilligt: CHF ${prev.subsidyChf} pro Jahr an Ihr Abo.`, it: `Concesso: CHF ${prev.subsidyChf} all’anno per il suo abbonamento.` } };
    grants.push({ id: gid(), requestId: q.id, employeeId: e.id, offerId: 'pt-subsidy', kind: 'subsidy', from: '2027-01-01', to: '2027-12-31', subsidyChf: prev.subsidyChf! });
  }
  // Ties at the cut-off are settled by the tie-break and noted on the placement (Cyprien 13 Dec: not a desk task).

  // The crews picked before the round, with their 2026 history (see above).
  const carpoolOffer = company.offers.find((o) => o.type === 'carpool')!;
  crewPlan.forEach(({ story, driverId, riders, seats }, i) => {
    const driver = byId.get(driverId)!;
    const old = lhqHolderGrant(driverId)!;
    const request = requests.find((r) => r.id === old.requestId)!;
    const crewId = `CREW-${pad(i + 2, 4)}`;
    const created = at(addDay(story.from, -20), '09:10');
    const car = driver.vehicles?.find((v) => v.kind !== 'motorbike');
    const plate = car?.plate ?? request.plate;
    // The 2026 request was the carpool permit, asked with the crew.
    Object.assign(request, { offerId: carpoolOffer.id, crewId, createdAt: created, period: { from: story.from, to: '2026-12-31' }, ...(plate ? { plate } : {}) });
    request.decision = { at: at(story.from, '00:00'), by: 'system', outcome: 'granted', sentence: { fr: 'Accordé : votre équipage de covoiturage a sa place au garage.', en: 'Attributed: your carpool crew has its space in the garage.', de: 'Bewilligt: Ihre Fahrgemeinschaft hat ihren Platz in der Garage.', it: 'Concesso: il suo equipaggio di car pooling ha il suo posto nel garage.' } };
    const crew: CarpoolCrew = {
      id: crewId,
      driverId,
      siteId: driver.siteId,
      permitRequestId: request.id,
      ...(plate ? { plate } : {}),
      seats,
      passengers: riders.map((employeeId, k): CrewPassenger => {
        const late = story.joinLate && k === riders.length - 1;
        const invitedAt = late ? at(addDay(story.joinLate!, -10), '12:00') : at(addDay(story.from, -18), '12:00');
        return { employeeId, state: 'confirmed', invitedAt, invitedVia: k === 0 ? 'email' : 'match', answeredAt: at(addDay(invitedAt.slice(0, 10), 1), '08:30'), joinedOn: late ? story.joinLate! : story.from };
      }),
      status: 'active',
      createdAt: created,
    };
    const res = crewGrants({ ...old, offerId: carpoolOffer.id, kind: 'carpoolPermit', poolId: 'lhq-garage-carpool', from: story.from, priceChf: carpoolOffer.price!.chf }, crew, { grants, groups: company.exclusivityGroups });
    grants.splice(grants.indexOf(old), 1, ...res.grants);
    // What a passenger held before joining ends the day before.
    for (const e of res.ended) grants[grants.findIndex((g) => g.id === e.id)] = e;
    let made = res.crew;
    // A passenger who left: their grant ends that day; alone, the crew runs in its grace period.
    if (story.leftOn) {
      const leaver = made.passengers[made.passengers.length - 1]!;
      made = { ...made, passengers: made.passengers.map((p) => (p === leaver ? { ...p, state: 'left' as const, leftOn: story.leftOn } : p)) };
      const g = grants.find((x) => x.id === leaver.grantId);
      if (g) g.endedOn = story.leftOn;
      // M2: their own permit, on leave while they rode, comes back the next day.
      for (const x of liftCarpoolLeave(grants, leaver.employeeId, story.leftOn)) grants[grants.findIndex((y) => y.id === x.id)] = x;
      if (story.grace) made = { ...made, status: 'grace', graceUntil: addDay(story.leftOn, DEMO_CONFIG.carpool.graceDays) };
    }
    crews.push(made);
    holders.add(driverId);
    // Running crews renewed for 2027 in November (first come, granted at once).
    if (made.status !== 'active') return;
    const renewedAt = at(`2026-11-${pad(3 + i * 4)}`, '18:40');
    const q = req({ id: `R-${crewId}-2027`, employeeId: driverId, offerId: carpoolOffer.id, status: 'granted', createdAt: renewedAt, period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: 'lhq-garage', crewId, ...(plate ? { plate } : {}) });
    q.decision = { at: renewedAt, by: 'system', outcome: 'granted', sentence: { fr: 'Accordé : votre équipage garde sa place de covoiturage en 2027.', en: 'Attributed: your crew keeps its carpool space in 2027.', de: 'Bewilligt: Ihre Fahrgemeinschaft behält ihren Platz 2027.', it: 'Concesso: il suo equipaggio mantiene il posto car pooling nel 2027.' } };
    const riding = made.passengers.filter((p) => p.state === 'confirmed').map((p) => ({ ...p, joinedOn: '2027-01-01' }));
    const next = crewGrants({ id: `G-${q.id}`, requestId: q.id, employeeId: driverId, offerId: carpoolOffer.id, kind: 'carpoolPermit', from: '2027-01-01', to: '2027-12-31', carParkId: 'lhq-garage', poolId: 'lhq-garage-carpool', priceChf: carpoolOffer.price!.chf }, { ...made, passengers: riding }, { grants, groups: company.exclusivityGroups });
    grants.push(...next.grants);
    for (const e of next.ended) grants[grants.findIndex((g) => g.id === e.id)] = e;
  });

  // Bookings and releases: working days of December up to the 19th. Occasional days up to today
  // are decided (the round at 15:00 the day before, then first come); later days are not yet.
  const bookings: Booking[] = [];
  const releases: Release[] = [];
  let bN = 0;
  let lN = 0;
  const permitGrants = grants.filter((g) => g.kind === 'permit' && g.from <= '2026-12-31' && g.to >= '2026-12-01');
  // Daniel (A5) drives most days: 7 of his 8 December days used by the 9th, so three more go over.
  const daniel = named('Daniel', 'Morel');
  const danielDays = workingDays('2026-12-01', TODAY);
  const tomorrow = workingDays(addDay(TODAY), '2026-12-31')[0]!;
  const prevWorkingDay = (d: string) => {
    let x = addDay(d, -1);
    while (!workingDays(x, x).length) x = addDay(x, -1);
    return x;
  };
  const dailyPolicy = company.roundPolicies.find((p) => p.id === 'policy-daily')!;
  const crewMembersAll = new Set(crewPlan.flatMap((c) => [c.driverId, ...c.riders]));
  const staffFile = { ...company, companyId: company.company.id, employees: people.employees, personas: people.personas } as EmployeesFile;
  const commutesFile = { ...company, timetableYear: 2027, referenceDate: '2027-01-19', records } as CommutesFile;
  const pastDaily: Round[] = [];
  for (const date of workingDays('2026-12-01', '2026-12-19')) {
    const decided = date <= TODAY;
    const rel: Release[] = [];
    for (const g of permitGrants) {
      const persona = byId.get(g.employeeId)!.persona;
      const releasesToday = persona === 'badPt' ? date === '2026-12-09' || date === '2026-12-17' : persona ? false : hash01(`${g.id}${date}`) < 0.07;
      if (!releasesToday) continue;
      const r: Release = { id: `L-${pad(++lN, 5)}`, grantId: g.id, employeeId: g.employeeId, carParkId: g.carParkId!, date, part: 'full', createdAt: at(date === '2026-12-09' ? '2026-12-08' : date > TODAY ? prevWorkingDay(TODAY) : date, '18:00') };
      releases.push(r);
      rel.push(r);
    }
    // B8 (Y12): visitors (booked before the daily round runs, so it lends only what they leave, 14 Dec).
    // Visitors have a name, most a plate and an arrival time, as hosts type them. Booked a
    // few days ahead, never after the demo day (a visit next week was booked by today at the latest).
    for (let i = 0; i < 12; i++) {
      const host = people.employees[(i * 31 + date.charCodeAt(9)) % people.employees.length]!;
      const k = (i * 7 + Number(date.slice(8, 10)) * 5) % VISITORS.length;
      const v = VISITORS[k]!;
      const booked = addDay(date, -3 - (i % 4)) < TODAY ? addDay(date, -3 - (i % 4)) : addDay(TODAY, -(i % 3));
      const arrival = VISITOR_TIMES[(i + k) % VISITOR_TIMES.length]!;
      bookings.push({ id: `B-${pad(++bN, 5)}`, employeeId: host.id, visitor: v.name, ...(v.plate ? { plate: v.plate } : {}), ...(i % 5 === 3 ? {} : { arrival }), carParkId: host.siteId === 'renens' ? 'renens-lot' : 'lhq-garage', poolId: host.siteId === 'renens' ? 'renens-lot-visitor' : 'lhq-garage-visitor', date, part: 'full', status: 'granted', createdAt: at(booked, `${pad(8 + (i % 9))}:${pad((i * 17) % 60)}`) });
    }
    if (decided) {
      // Rebuild (10 Dec): every occasional day comes from that day's daily round, one per car park,
      // run by the engine at 15:00 the working day before and published at once, as the API does.
      // More people ask at HQ than there is room for (a waitlist); Renens has room left for the
      // shift bookings below. Crews ride together, so their members do not ask.
      for (const [carParkId, extra] of [['lhq-garage', 16], ['renens-lot', -6]] as const) {
        const site = carParkId === 'lhq-garage' ? 'lausanne-hq' : 'renens';
        const roundId = carParkId === 'lhq-garage' ? `round-daily-${date}` : `round-daily-${date}-${carParkId}`;
        const runsAt = at(prevWorkingDay(date), DEMO_CONFIG.dailyRoundAt);
        const capacity = company.pools.find((p) => p.carParkId === carParkId && p.category === 'occasional')!.spaces;
        const relHere = rel.filter((r) => r.carParkId === carParkId);
        const drivers = people.employees.filter((e) => e.siteId === site && !holders.has(e.id) && !crewMembersAll.has(e.id) && e.declared.plates && rec.has(e.id) && e.id !== daniel?.id);
        // The round also hands out yearly and carpool spaces nobody holds that day (K1).
        const before = contextFromFixtures({ company, employees: staffFile, commutes: commutesFile, seed: { grants, bookings, releases } }, runsAt);
        const spare = spareFree(before, [carParkId], date).reduce((x, f) => x + Math.min(...Object.values(f.free)), 0);
        const wanted = Math.min(capacity + relHere.length + spare + extra, drivers.length);
        // One request a day per person: drawn without putting back. Daniel asks every day.
        const today: Employee[] = site === 'lausanne-hq' && daniel && danielDays.includes(date) ? [daniel] : [];
        for (let i = 0; today.length < wanted; i++) {
          const e = drivers[Math.floor(hash01(`${date}${carParkId}${i}`) * drivers.length)]!;
          if (!today.includes(e)) today.push(e);
        }
        const dayRound: Round = {
          id: roundId,
          kind: 'daily',
          offerId: 'occasional',
          name: dailyName(date, carParkId === 'lhq-garage' ? undefined : company.carParks.find((c) => c.id === carParkId)!.name),
          carParkIds: [carParkId],
          siteId: site,
          opensAt: at(addDay(date, -30), '00:00'),
          closesAt: runsAt,
          runsAt,
          covers: { from: date, to: date },
          status: 'open',
          policy: { ...dailyPolicy, lotterySeed: seedForRound(roundId, dailyPolicy.lotterySeed) },
          capacity,
          overrides: [],
        };
        const asked = today.map((e, i) => {
          // Asked in the days before the round, by its 15:00 run.
          const createdAt = at(addDay(prevWorkingDay(date), -(i % 4)), `${pad(8 + (i % 6))}:${pad((i * 13) % 60)}`);
          const r: ParkingRequest = { id: `R-${roundId.slice(6)}-${e.id}`, employeeId: e.id, offerId: 'occasional', status: 'submitted', createdAt, dates: [date], part: i % 9 === 4 && e !== daniel ? 'am' : 'full', carParkId, roundId, declared: e.declared, proofs: [], inbox: [], history: [{ at: createdAt, by: e.id, kind: 'created', status: 'submitted' }] };
          return r;
        });
        const dayCtx = before;
        dayRound.result = runDailyRound(date, dayRound, asked, dayCtx);
        for (const res of publishRound(dayRound, asked, dayCtx)) {
          requests.push(res.request);
          for (const b of res.bookings) bookings.push(b);
          for (const x of res.releases ?? []) releases.splice(releases.findIndex((y) => y.id === x.id), 1, x);
        }
        pastDaily.push({ ...dayRound, status: 'published', publishedAt: runsAt });
      }
    }
  }
  // T6: Renens shift workers book their shift slot (8 and 9 Dec). On each day a night-shift booking
  // (04:30 to 13:00) and an afternoon booking (13:00 to 19:00) fit one space between them, and a late-shift
  // booking (14:00 to 22:30) fits with a morning one: one space, two people (run 3). No space names (named spaces are a todo, 10 Dec).
  {
    const booked = (e: Employee, d: string) => bookings.some((b) => b.employeeId === e.id && b.date === d && b.status !== 'cancelled');
    const free = (d: string, pick: (e: Employee) => boolean, n: number) =>
      people.employees.filter((e) => e.siteId === 'renens' && !holders.has(e.id) && e.declared.plates && rec.has(e.id) && pick(e) && !booked(e, d)).slice(0, n);
    for (const date of ['2026-12-08', TODAY]) {
      const shift = (id: string) => (e: Employee) => e.workPattern.shiftId === id;
      const day = (e: Employee) => !e.workPattern.shiftId;
      const [night] = free(date, shift('night'), 1);
      const [late] = free(date, shift('late'), 1);
      const [early] = free(date, shift('early'), 1);
      const [pm, am] = free(date, day, 2);
      const add = (e: Employee | undefined, slotId: string, part: Booking['part']) => {
        if (e) bookings.push({ id: `B-${pad(++bN, 5)}`, employeeId: e.id, carParkId: 'renens-lot', poolId: 'renens-lot-occasional', date, part, slotId, status: 'granted', createdAt: at(addDay(date, -1), '16:10') });
      };
      add(night, 'night', 'shift');
      add(pm, 'pm', 'pm');
      add(late, 'late', 'shift');
      add(am, 'am', 'am');
      add(early, 'early', 'shift');
    }
  }
  // The persona with bad PT drives tomorrow; the persona at Renens books an occasional day on the 3rd.
  const nina = byId.get(P.cyclist)!;
  bookings.push({ id: `B-${pad(++bN, 5)}`, employeeId: nina.id, carParkId: 'renens-lot', poolId: 'renens-lot-occasional', date: '2026-12-03', part: 'full', status: 'granted', createdAt: at('2026-12-02', '15:05') });

  // Daily round for tomorrow: occasional requests collect until 15:00, more than there is room
  // for (the 50 occasional spaces plus the days released), so the round has a waitlist.
  const releasedTomorrow = releases.filter((r) => r.date === tomorrow && r.carParkId === 'lhq-garage').length;
  const occasionalLhq = company.pools.find((p) => p.id === 'lhq-garage-occasional')!.spaces;
  const daily: Round = {
    id: `round-daily-${tomorrow}`,
    kind: 'daily',
    offerId: 'occasional',
    name: { fr: 'Tour quotidien, jeudi 10 décembre', en: 'Daily round, Thu 10 Dec', de: 'Tagesrunde, Do 10. Dez.', it: 'Turno giornaliero, gio 10 dic' },
    carParkIds: ['lhq-garage'],
    siteId: 'lausanne-hq',
    opensAt: at('2026-12-01', '00:00'),
    closesAt: at(TODAY, DEMO_CONFIG.dailyRoundAt),
    runsAt: at(TODAY, DEMO_CONFIG.dailyRoundAt),
    covers: { from: tomorrow, to: tomorrow },
    status: 'open',
    policy: company.roundPolicies[1]!,
    // The occasional spaces; the round adds the days released and not rebooked when it runs.
    capacity: occasionalLhq,
    overrides: [],
  };
  const asking = people.employees.filter((e) => e.siteId === 'lausanne-hq' && !holders.has(e.id) && e.declared.plates && rec.has(e.id) && e.id !== daniel?.id);
  // Shift workers ask for their shift's slot (Camille's early shift starts at 06:00, before the am slot opens).
  const lhqSlots = new Set((company.carParks.find((c) => c.id === 'lhq-garage') as { slots?: { id: string }[] } | undefined)?.slots?.map((s) => s.id) ?? []);
  const ask = (e: Employee, dates: string[], createdAt: string, part: 'full' | 'am', extra: Partial<ParkingRequest>) => {
    const shift = e.workPattern.shiftId && lhqSlots.has(e.workPattern.shiftId) ? e.workPattern.shiftId : undefined;
    const r = req({ employeeId: e.id, offerId: 'occasional', status: 'submitted', createdAt, dates, part: shift ? 'full' : part, carParkId: 'lhq-garage', ...(shift ? { slotId: shift } : {}), ...extra });
    // A pending booking per day, as the API makes them, so the calendar shows the day as asked.
    for (const d of dates) bookings.push({ id: `B-${pad(++bN, 5)}`, employeeId: e.id, carParkId: 'lhq-garage', date: d, part: r.part ?? part, ...(shift ? { slotId: shift } : {}), status: 'requested', requestId: r.id, ...(r.roundId ? { roundId: r.roundId } : {}), createdAt });
    return r;
  };
  // The round also hands out yearly, carpool and EV spaces nobody holds tomorrow (K1); ask for those too.
  const spaceCtx = { pools: company.pools, grants, bookings, releases, config: withPlaceSlots(DEMO_CONFIG, company), carParks: company.carParks } as unknown as Parameters<typeof spareFree>[0];
  const unclaimed =
    spareFree(spaceCtx, ['lhq-garage'], tomorrow).reduce((a, x) => a + Math.min(...Object.values(x.free)), 0) +
    featuredFree(spaceCtx, ['lhq-garage'], tomorrow)
      .filter((x) => x.openToAll)
      .reduce((a, x) => a + Math.min(...Object.values(x.free)), 0);
  const askers: Employee[] = [];
  for (let i = 0; askers.length < Math.min(daily.capacity + releasedTomorrow + unclaimed + 16, asking.length); i++) {
    const e = asking[(i * 7) % asking.length]!;
    // Crew members ride together (passengers ask only when the crew does not drive).
    if (!askers.includes(e) && !crewMembersAll.has(e.id)) askers.push(e);
  }
  askers.forEach((e, i) => ask(e, [tomorrow], at(`2026-12-0${1 + (i % 9)}`, `1${i % 5}:${pad((i * 13) % 60)}`), i % 6 === 0 ? 'am' : 'full', { roundId: daily.id }));
  if (daniel) {
    // Tomorrow is his eighth day; the two after it are over the quota and wait for the desk.
    ask(daniel, [tomorrow], at('2026-12-08', '16:30'), 'full', { roundId: daily.id });
    const over = workingDays(addDay(tomorrow), '2026-12-31').slice(0, 2);
    const q = ask(daniel, over, at('2026-12-08', '16:31'), 'full', { status: 'needsCheck', inbox: ['quota'], dueOn: over[0]! });
    q.decision = { at: q.createdAt, by: 'system', outcome: 'needsCheck', sentence: { fr: 'Au-delà de vos 8 jours ce mois : le bureau de la mobilité décide.', en: 'Over your 8 days this month: the mobility desk decides.', de: 'Über Ihren 8 Tagen in diesem Monat: Das Mobilitätsbüro entscheidet.', it: 'Oltre i suoi 8 giorni di questo mese: decide l’ufficio mobilità.' } };
  }

  // Renens: its own daily round for tomorrow (one per car park, as the API makes them), with
  // fewer requests than spaces. Ids of their own, so the numbered ones above stay as they were.
  const renensDailyId = `round-daily-${tomorrow}-renens-lot`;
  const renensCap = company.pools.find((p) => p.id === 'renens-lot-occasional')!.spaces;
  const renensDaily: Round = {
    ...daily,
    id: renensDailyId,
    name: dailyName(tomorrow, company.carParks.find((c) => c.id === 'renens-lot')!.name),
    carParkIds: ['renens-lot'],
    siteId: 'renens',
    policy: { ...dailyPolicy, lotterySeed: seedForRound(renensDailyId, dailyPolicy.lotterySeed) },
    capacity: renensCap,
  };
  // Not the people the scenarios and tests ask with (E-0001 to E-0020).
  const renensAsking = people.employees.filter((e) => e.siteId === 'renens' && e.id > 'E-0020' && !holders.has(e.id) && e.declared.plates && rec.has(e.id) && !bookings.some((b) => b.employeeId === e.id && b.date === tomorrow));
  for (let i = 0, n = 0; n < Math.min(renensCap - 4, renensAsking.length); i++) {
    const e = renensAsking[(i * 11) % renensAsking.length]!;
    const id = `R-${renensDailyId.slice(6)}-${e.id}`;
    if (requests.some((r) => r.id === id)) continue;
    n++;
    const createdAt = at(`2026-12-0${1 + (n % 9)}`, `${pad(8 + (n % 6))}:${pad((n * 17) % 60)}`);
    const part = n % 7 === 0 ? 'am' : 'full';
    req({ id, employeeId: e.id, offerId: 'occasional', status: 'submitted', createdAt, dates: [tomorrow], part, carParkId: 'renens-lot', roundId: renensDailyId, declared: e.declared });
    bookings.push({ id: `B-${id.slice(2)}`, employeeId: e.id, carParkId: 'renens-lot', date: tomorrow, part, status: 'requested', requestId: id, roundId: renensDailyId, createdAt });
  }

  // Survey 2026: about 45% answered.
  const walkLimit = DEMO_CONFIG.siteAccess!.walkMin;
  const walker = (r: CommuteRecord) => (r.modes.walk?.minutes ?? Infinity) <= walkLimit;
  const survey: SurveyAnswer[] = [];
  for (const e of people.employees) {
    const r = rec.get(e.id);
    if (!r || hash01(`survey${e.id}`) > 0.45) continue;
    const holds = holders.has(e.id);
    const main = (d: Weekday): SurveyAnswer['week'][Weekday] => {
      const x = hash01(`${e.id}${d}`);
      if (!e.workPattern.weekdays.includes(d)) return { main: 'off' };
      if (x < 0.08) return { main: 'telework' };
      if (holds) return x < 0.85 ? { main: 'carAlone' } : { main: 'pt' };
      // Homes within the company's walk limit (Prism's walkers): most days on foot (Cyprien, 10 Dec).
      if (walker(r)) return x < 0.6 ? { main: 'walk' } : x < 0.85 && r.segment === 'cycling' ? { main: x < 0.72 ? 'bike' : 'ebike' } : { main: 'pt' };
      if (r.segment === 'cycling') return x < 0.6 ? { main: x < 0.3 ? 'bike' : 'ebike' } : { main: 'pt' };
      if (r.segment === 'goodPt') return x < 0.7 ? { main: 'pt' } : { main: 'carAlone' };
      return x < 0.5 ? { main: 'carAlone' } : x < 0.65 ? { main: 'carpool' } : { main: 'pt' };
    };
    const week = Object.fromEntries(WEEK.map((d) => [d, main(d)])) as SurveyAnswer['week'];
    const alt = r.segment === 'cycling' ? 'ebike' : 'pt';
    survey.push({
      employeeId: e.id,
      year: 2026,
      submittedAt: at(`2026-11-${pad(3 + Math.floor(hash01(`s${e.id}`) * 20))}`, '12:30'),
      week,
      ...(holds ? { car: { fuel: hash01(`f${e.id}`) < 0.2 ? 'electric' : 'petrol', occupants: 1 } } : {}),
      satisfaction: (1 + Math.floor(hash01(`sat${e.id}`) * 5)) as SurveyAnswer['satisfaction'],
      // SV2: only the levers that fit the alternative (the company's PT and bike subsidies, its planned measures).
      willingness: (alt === 'ebike' ? (['bikeSubsidy', 'bikeParking', 'guaranteedRideHome'] as const) : (['ptSubsidy', 'flexibleStart', 'guaranteedRideHome'] as const)).map((lever) => {
        const x = hash01(`${e.id}${lever}`);
        return { alternative: alt, lever, answer: x < 0.22 ? 'yes' : x < 0.5 ? 'maybe' : 'no' };
      }),
      ...(hash01(`b${e.id}`) < 0.5 ? { mainBarrier: { choice: pick(mulberry32(e.id.charCodeAt(5)), ['time', 'children', 'schedule', 'comfort', 'cost', 'weather']) } } : {}),
      // O1: a few who would change ask to be contacted about the subsidy.
      ...(!holds && hash01(`ct${e.id}`) < 0.06 ? { contact: [alt === 'ebike' ? 'bikeSubsidy' : 'ptSubsidy'] as SurveyAnswer['contact'] } : {}),
    });
  }

  // Commute survey 2026 (SV0): the desk's campaign, 2 Nov to 18 Dec, reminders after 14 days and 3 days
  // before close, prize draw. One company question for Renens and one from the bank.
  const renensQ: SurveyQuestion = {
    id: 'q-renens-shuttle',
    text: { fr: 'Prendriez-vous une navette depuis la gare de Renens ?', en: 'Would you take a shuttle from Renens station?', de: 'Würden Sie einen Shuttle ab Bahnhof Renens nehmen?', it: 'Prenderebbe una navetta dalla stazione di Renens?' },
    kind: 'one',
    choices: [{ fr: 'Oui', en: 'Yes', de: 'Ja', it: 'Sì' }, { fr: 'Peut-être', en: 'Maybe', de: 'Vielleicht', it: 'Forse' }, { fr: 'Non', en: 'No', de: 'Nein', it: 'No' }],
    ask: { siteId: 'renens' },
  };
  const { bankId: _b, ...tripsQ } = SURVEY_BANK.find((q) => q.bankId === 'workTrips')!;
  const surveyQuestions: SurveyQuestion[] = [renensQ, { ...tripsQ, id: 'q-work-trips', bankId: 'workTrips' }];
  const surveys: SurveyCampaign[] = [{
    year: 2026,
    opensOn: '2026-11-02',
    closesOn: '2026-12-18',
    reminders: { afterDays: [14], beforeCloseDays: 3 },
    reward: { kind: 'draw', prize: { fr: 'Bon CFF de CHF 50', en: 'CHF 50 SBB voucher', de: 'SBB-Gutschein CHF 50', it: 'Buono FFS di CHF 50' }, winners: 5 },
    questions: surveyQuestions,
    measures: ['guaranteedRideHome', 'bikeParking', 'flexibleStart'],
    targetPct: 60,
    createdAt: at('2026-10-20', '09:00'),
    launchedAt: at('2026-10-20', '09:15'),
    sent: { opened: at('2026-11-02', '07:00'), reminders: ['2026-11-16'] },
  }];
  for (const a of survey) {
    const e = people.employees.find((x) => x.id === a.employeeId)!;
    a.via = 'survey';
    const x = hash01(`known${a.employeeId}`);
    a.known = x < 0.35 ? ['ptSubsidy', 'bikeSubsidy'] : x < 0.6 ? ['ptSubsidy'] : [];
    a.company = {
      'q-work-trips': [Math.floor(hash01(`wt${a.employeeId}`) * 4)],
      ...(e.siteId === 'renens' ? { 'q-renens-shuttle': [Math.floor(hash01(`sh${a.employeeId}`) * 3)] } : {}),
    };
  }

  // P5: the 2027 campaign. The announce and two reminders went out in October (counts as the tool
  // would have reached then); results are planned for 14 Dec, appeals until 28 Dec. Personas at HQ
  // got the announce, and a reminder when they had not asked yet; all read (Home folds them).
  const hq = people.employees.filter((e) => e.siteId === 'lausanne-hq');
  const asked2027 = (e: Employee, on: string) => requests.some((r) => r.employeeId === e.id && r.roundId === round.id && r.createdAt.slice(0, 10) <= on);
  const holds2026 = new Set(grants.filter((g) => g.offerId === 'yearly-permit-lhq' && g.from <= '2026-12-31' && g.to >= '2026-12-31').map((g) => g.employeeId));
  const remindersOn = ['2026-10-20', '2026-10-28'];
  const notAskedOn = (on: string) => hq.filter((e) => holds2026.has(e.id) && !asked2027(e, on));
  round.campaign = {
    dates: [
      { id: `${round.id}-announce`, step: 'announce', on: '2026-10-01', sentAt: at('2026-10-01', '08:00'), reached: hq.length },
      ...remindersOn.map((on, i) => ({ id: `${round.id}-reminder-${i + 1}`, step: 'reminder' as const, on, audience: 'notAsked' as const, sentAt: at(on, '08:00'), reached: notAskedOn(on).length })),
      { id: `${round.id}-close`, step: 'close', on: '2026-10-31' },
      { id: `${round.id}-results`, step: 'results', on: '2026-12-14' },
      { id: `${round.id}-appealsClose`, step: 'appealsClose', on: '2026-12-28' },
    ],
    appealWithinDays: 14,
  };
  const notifications: Notification[] = [];
  const outbox: OutboxEmail[] = [];
  const config = company.company.config!;
  const permitOfferP5 = company.offers.find((o) => o.id === round.offerId);
  const personaPeople = people.employees.filter((e) => e.persona && e.siteId === 'lausanne-hq');
  const send = (e: Employee, step: 'announce' | 'reminder', on: string) => {
    const when = at(on, '08:00');
    const n = String(notifications.length + 1).padStart(4, '0');
    const { notification, email } = notify(campaignNews(round, step, e, permitOfferP5), { employee: e, config, now: when, id: `N-S${n}`, emailId: `MAIL-S${n}` });
    notifications.push({ ...notification, readAt: at(on, '12:10') });
    if (email) outbox.push(email);
  };
  for (const e of personaPeople) {
    send(e, 'announce', '2026-10-01');
    for (const on of remindersOn) if (holds2026.has(e.id) && !asked2027(e, on)) send(e, 'reminder', on);
  }
  // P2: calls and e-mails the desk logged (M3). Camille called this morning; Anne e-mailed a doctor's
  // note (knee surgery) the desk has not acted on yet; Daniel asked for more days and waits for a call back.
  const contacts: Contact[] = [];
  const camille = byId.get('E-0004');
  const anne = byId.get('E-0010');
  if (anne)
    contacts.push({
      id: 'C-0001',
      employeeId: anne.id,
      channel: 'email',
      direction: 'in',
      at: at(TODAY, '08:47'),
      by: 'desk-mobility',
      loggedAt: at(TODAY, '08:52'),
      // B8 (Y12): the desk writes its notes in French, the company's working language.
      summary: 'Opération du genou le lun 14 déc. Ne peut pas prendre le train pendant 6 semaines. Demande à pouvoir venir en voiture et se garer au garage pendant cette période. Certificat médical joint.',
      files: [{ id: 'C-0001-F1', kind: 'medicalCertificate', fileName: 'certificat_medical.pdf', uploadedAt: at(TODAY, '08:52'), documentDate: '2026-12-08', coversPeriod: { from: '2026-12-14', to: '2027-01-22' } }],
    });
  if (camille)
    contacts.push({
      id: 'C-0002',
      employeeId: camille.id,
      channel: 'phone',
      direction: 'in',
      at: at(TODAY, '09:12'),
      by: 'desk-mobility',
      loggedAt: at(TODAY, '09:15'),
      summary: 'Demande où elle en est pour 2027. Réponse : résultats après la publication, réponse au recours d’ici vendredi.',
      requestIds: requests.filter((r) => r.employeeId === camille.id && r.appeal).map((r) => r.id).slice(0, 1),
    });
  if (daniel)
    contacts.push({
      id: 'C-0003',
      employeeId: daniel.id,
      channel: 'phone',
      direction: 'in',
      at: at('2026-12-08', '16:40'),
      by: 'desk-mobility',
      loggedAt: at('2026-12-08', '16:44'),
      summary: 'A besoin de deux jours de plus en décembre (audit sur site). Le bureau décide sa demande de quota ; le rappeler une fois fait.',
      followUp: { on: TODAY },
    });

  // Sites (10 Dec): the 2027 yearly round at Renens, its own offer, tiers and car parks (the surface
  // lot and P+Rail Renens). Made last so the ids and draws above stay as they were. Ran on
  // 15 November like Lausanne HQ, not published yet.
  const renensOffer = company.offers.find((o) => o.id === 'yearly-permit-renens')!;
  const renensRound: Round = {
    id: 'round-yearly-2027-renens',
    kind: 'yearly',
    offerId: renensOffer.id,
    name: { fr: 'Places annuelles 2027, Renens', en: 'Yearly spaces 2027, Renens', de: 'Jahresparkplätze 2027, Renens', it: 'Posti annuali 2027, Renens' },
    carParkIds: renensOffer.carParkIds,
    siteId: 'renens',
    opensAt: round.opensAt,
    closesAt: round.closesAt,
    runsAt: round.runsAt,
    covers: round.covers,
    status: 'simulated',
    policy: company.roundPolicies.find((p) => p.id === renensOffer.roundPolicyId)!,
    capacity: company.pools.filter((p) => renensOffer.carParkIds.includes(p.carParkId) && p.category === 'yearly').reduce((a, p) => a + p.spaces, 0),
    overrides: [],
  };
  const renensReqs: ParkingRequest[] = [];
  for (const e of people.employees) {
    const r = rec.get(e.id);
    if (!r || e.siteId !== 'renens' || e.hr.companyCar || e.persona || !e.declared.plates || e.contractPct < 40) continue;
    const asks = (r.homeKm > SEED_ASK.km || (r.modes.pt?.minutes ?? 120) > SEED_ASK.ptMin || !!e.declared.reducedMobility || !!e.workPattern.shiftId) && hash01(`askRen${e.id}`) < 0.5;
    if (!asks) continue;
    const createdAt = at(`2026-10-${pad(1 + Math.floor(hash01(`askRenOn${e.id}`) * 30))}`, '10:20');
    // People choose between the surface lot and P+Rail; the round may give them the other one.
    const prefs = hash01(`prefRen${e.id}`) < 0.75 ? ['renens-lot', 'prail-renens'] : ['prail-renens', 'renens-lot'];
    const q = req({ employeeId: e.id, offerId: renensOffer.id, status: 'submitted', createdAt, period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: prefs[0]!, roundId: renensRound.id, declared: e.declared, plate: e.declared.plates[0]!, ...(e.declared.reducedMobility ? { needs: { reducedMobility: true } } : {}), wishes: { carParkPrefs: prefs } });
    const ev = evaluate(renensOffer.eligibility, subjectFor({ employee: e, commute: r, grants: [], request: q, offers: company.offers, config: company.company.config! }));
    // Same rules as a submit: a request the offer refuses is not in the round.
    if (!ev.pass && !ev.needsCheck.length) {
      requests.splice(requests.indexOf(q), 1);
      continue;
    }
    renensReqs.push(q);
  }
  renensRound.result = runTieredRound(renensRound, renensReqs, ctx);
  const ren2027 = people.employees.filter((e) => e.siteId === 'renens');
  const renAsked = (e: Employee, on: string) => renensReqs.some((r) => r.employeeId === e.id && r.createdAt.slice(0, 10) <= on);
  const renHolds = new Set(grants.filter((g) => g.offerId === renensOffer.id && g.from <= '2026-12-31' && g.to >= '2026-12-31').map((g) => g.employeeId));
  renensRound.campaign = {
    dates: [
      { id: `${renensRound.id}-announce`, step: 'announce', on: '2026-10-01', sentAt: at('2026-10-01', '08:00'), reached: ren2027.length },
      ...remindersOn.map((on, i) => ({ id: `${renensRound.id}-reminder-${i + 1}`, step: 'reminder' as const, on, audience: 'notAsked' as const, sentAt: at(on, '08:00'), reached: ren2027.filter((e) => renHolds.has(e.id) && !renAsked(e, on)).length })),
      { id: `${renensRound.id}-close`, step: 'close', on: '2026-10-31' },
      { id: `${renensRound.id}-results`, step: 'results', on: '2026-12-14' },
      { id: `${renensRound.id}-appealsClose`, step: 'appealsClose', on: '2026-12-28' },
    ],
    appealWithinDays: 14,
  };

  // Motorbikes (10 Dec): the people who declared one book day tickets in the motorbike pool, a
  // request a week, first come (granted at once). Fewer in December. Never on a day they hold a
  // space or a booking. Made last so earlier ids stay as they were.
  const bikeOffer = company.offers.find((o) => o.type === 'motorbike')!;
  const bikePool = company.pools.find((p) => p.category === 'motorbike' && bikeOffer.carParkIds.includes(p.carParkId))!;
  const riders = people.employees.filter((e) => bikeOffer.siteIds.includes(e.siteId) && (e.vehicles ?? []).some((v) => v.kind === 'motorbike'));
  const busy = (e: Employee, d: string) => permitGrants.some((g) => g.employeeId === e.id && g.from <= d && g.to >= d) || bookings.some((b) => b.employeeId === e.id && b.date === d && b.status !== 'cancelled');
  const weeks = new Map<string, string[]>();
  for (const d of workingDays('2026-12-01', '2026-12-19')) {
    const monday = workingDays(addDay(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7)), d)[0] ?? d;
    weeks.set(monday, [...(weeks.get(monday) ?? []), d]);
  }
  for (const e of riders) {
    const plate = (e.vehicles ?? []).find((v) => v.kind === 'motorbike')!.plate;
    for (const [monday, days] of weeks) {
      const picked = days.filter((d) => e.workPattern.weekdays.includes(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${d}T12:00:00Z`).getUTCDay()] as Employee['workPattern']['weekdays'][number]) && !busy(e, d) && hash01(`moto${e.id}${d}`) < 0.45);
      if (!picked.length) continue;
      // B3 (Y1): never sent after the demo's today (the Friday before next week is still to come); days in words.
      const createdAt = addDay(monday, -3) > TODAY ? at(TODAY, '07:40') : at(addDay(monday, -3), '18:30');
      const q = req({ employeeId: e.id, offerId: bikeOffer.id, status: 'granted', createdAt, dates: picked, part: 'full', carParkId: bikePool.carParkId, plate });
      const say = (loc: string) => picked.map((d) => new Intl.DateTimeFormat(loc, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)).replace(/,/g, '')).join(', ');
      q.decision = { at: createdAt, by: 'system', outcome: 'granted', sentence: { fr: `Accordé : ${say('fr-CH')}.`, en: `Attributed: ${say('en-GB')}.`, de: `Bewilligt: ${say('de-CH')}.`, it: `Concesso: ${say('it-CH')}.` } };
      for (const d of picked) bookings.push({ id: `B-${pad(++bN, 5)}`, employeeId: e.id, carParkId: bikePool.carParkId, poolId: bikePool.id, date: d, part: 'full', status: 'granted', requestId: q.id, createdAt });
    }
  }

  // T6: every booking, release and day request names its slot (the older `part` stays as its label).
  for (const x of [...bookings, ...releases]) x.slotId ??= slotIdOf(x);
  for (const r of requests) if (r.dates?.length && !r.slotId) r.slotId = slotIdOf(r);
  const payrollMonths = seedPayroll(grants, requests, P, spotIds, leavers);
  // P6: a closure the desk has drafted and not applied yet (M7): row C of the Renens lot is
  // resurfaced next week. Opening it shows who is hit and the proposed moves.
  const closures: Closure[] = [
    {
      id: 'CL-0001',
      carParkId: 'renens-lot',
      spaces: 12,
      from: '2026-12-14',
      to: '2026-12-18',
      reason: { fr: 'Réfection du revêtement, rangée C', en: 'Resurfacing of row C', de: 'Belagserneuerung, Reihe C', it: 'Rifacimento della pavimentazione, fila C' },
      status: 'draft',
      createdAt: at('2026-12-08', '16:10'),
      by: 'desk-mobility',
    },
  ];

  const ag7 = addressStories(people, at);
  quietAddressChecks(people, ag7, { requests, rounds: [round, renensRound, daily, renensDaily], company, at });

  return { ...header('Light starting state for mock mode. The 2027 yearly round is run by the allocation engine (packages/parking/src/engine).'), requests, grants, rounds: [round, renensRound, ...pastDaily, daily, renensDaily], bookings, releases, survey, surveys, crews, closures, contacts, payrollMonths, notifications, outbox, ...ag7 };
}

// ---------------------------------------------------------------------------------------------
// All files
// ---------------------------------------------------------------------------------------------

export interface GenerateOptions {
  employees?: number;
  seed?: number;
  /** Hectares within this distance of each site. */
  hectareRadiusKm?: number;
  /** false: the seed is made on the synthetic staff even when recorded ones are on disk. */
  useRecorded?: boolean;
}

export function generate(opts: GenerateOptions = {}): Record<string, unknown> {
  const count = opts.employees ?? 1200;
  const seed = opts.seed ?? 20261209;
  const grid = loadGrid();
  const commuters = JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/reach/data/commuters.json', import.meta.url)), 'utf8')) as CommuterFile;
  const company = companyFile();
  const people = makeEmployees(count, seed, grid, commuters);
  const { records, models } = makeCommutes(people);
  const employees: EmployeesFile = { ...header('Invented names; homes sampled on BFS commuter hectares (2020) toward Lausanne and Renens; addresses invented.'), companyId: company.company.id, employees: people.employees, personas: people.personas };
  const commutes: CommutesFile = { ...header('Model of straight-line distance and plausible speeds, not routing. W1 replaces it with Prism and Pareto figures.'), timetableYear: 2027, referenceDate: '2027-01-19', records };
  const recorded = <T,>(name: string): T | null => {
    const path = join(HERE, name);
    if (!existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, 'utf8')) as T & { source?: string };
    return data.source === 'recorded' ? data : null;
  };
  const recordedEmployees = opts.useRecorded === false ? null : recorded<EmployeesFile>('employees.json');
  const recordedCommutes = opts.useRecorded === false ? null : recorded<CommutesFile>('commutes.json');
  // K5: what employees declare (vehicles, carpool opt-in), made on the staff and car routes the
  // seed uses; a file of its own, so the recorded staff list stays as recorded.
  const staff = recordedEmployees ? { ...people, employees: recordedEmployees.employees, personas: recordedEmployees.personas } : people;
  const staffRecords = recordedCommutes?.records ?? records;
  const profiles: ProfilesFile = { ...header('Declared by employees (K5): vehicles and carpool opt-in profiles, made by data/demo/profiles.ts on the staff and car routes on disk.'), profiles: declaredProfiles(staff.employees, staffRecords) };
  // Once the staff and commutes are recorded (data/demo/record.ts), the seed is made on them,
  // so requests, grants and the round fit the recorded figures.
  const declared = withProfiles({ ...employees, employees: staff.employees }, profiles).employees;
  // T13: leavers and joiners are picked on the seed as made without them; then the seed is made
  // again with their last days (the 2027 round runs without the closed request), and each leaver's
  // last day applied to it.
  const first = makeSeed({ ...staff, employees: declared }, staffRecords, company, seed);
  const employment = employmentPlan(declared, staffRecords, first, header('HR first and last working days (T13): joiners and leavers, made by data/demo/employment.ts on the seed.'));
  const made = makeSeed({ ...staff, employees: declared }, staffRecords, company, seed, employment);
  // F8: who holds a permit this autumn (the fleet history adds own-car customer trips for some).
  const permitHolders = [...new Set(made.grants.filter((g) => g.kind === 'permit' && g.from <= '2026-09-01' && g.to >= '2026-11-30' && !g.endedOn).map((g) => g.employeeId))].sort();
  const files: Record<string, unknown> = {
    'company.json': company,
    'employees.json': employees,
    'commutes.json': commutes,
    'seed.json': applyLeavers(made, employment, GENERATED_AT),
    'profiles.json': profiles,
    'employment.json': { ...employment, phones: internalPhones(staff.employees), mobiles: workMobiles(staff.employees) },
    // F0: pool vehicles and places (F1 adds the history).
    'fleet.json': makeFleet(header, declared, company.sites, people.personas, permitHolders, withEmploymentOf(declared, employment)),
  };
  for (const s of ['lausanne-hq', 'renens'] as const) files[`hectares-${s}.json`] = makeHectares(grid, s, opts.hectareRadiusKm ?? 15);
  for (const persona of PERSONAS) {
    const id = people.personas[persona];
    const emp = people.employees.find((e) => e.id === id)!;
    const rec = records.find((r) => r.employeeId === id)!;
    const model = models.get(id)!;
    for (const date of DEMO_DATES) files[`trips/${persona}-${date}.json`] = makeTrip(emp, rec, model, persona, date, company);
    files[`pareto/${persona}.json`] = makePareto(emp, rec, model, persona, company);
  }
  return files;
}

/** Compact JSON for big files (one record per line), indented for small ones. */
export function serialize(name: string, data: unknown): string {
  if (name === 'employees.json' || name === 'commutes.json' || name === 'seed.json' || name === 'profiles.json' || name === 'fleet.json' || name === 'routing.json') {
    const obj = data as Record<string, unknown>;
    const parts = Object.entries(obj).map(([k, v]) => (Array.isArray(v) ? `  ${JSON.stringify(k)}: [\n${v.map((x) => '    ' + JSON.stringify(x)).join(',\n')}\n  ]` : `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`));
    return `{\n${parts.join(',\n')}\n}\n`;
  }
  if (name.startsWith('hectares-')) return JSON.stringify(data) + '\n';
  return JSON.stringify(data, null, 2) + '\n';
}

function main(): void {
  const check = process.argv.includes('--check');
  const files = generate();
  let diff = 0;
  for (const [name, data] of Object.entries(files)) {
    const path = join(HERE, name);
    const text = serialize(name, data);
    if (check) {
      if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
        console.log(`differs: ${name}`);
        diff++;
      }
      continue;
    }
    // A recorded file is never overwritten by synthetic data.
    if (existsSync(path)) {
      const head = readFileSync(path, 'utf8').slice(0, 200);
      if (head.includes('"source": "recorded"') || head.includes('"source":"recorded"')) {
        console.log(`kept (recorded): ${name}`);
        continue;
      }
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB`);
  }
  if (check && diff) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

// ---------------------------------------------------------------------------------------------
// P8: internal phone numbers (HR), the one contact detail reception sees (M9)
// ---------------------------------------------------------------------------------------------

/** A four-digit extension per person, unique, picked from the id; Ines (E-0001) keeps the mockup's 4412. */
function internalPhones(staff: { id: string }[]): Record<string, string> {
  const out: Record<string, string> = { 'E-0001': '4412' };
  const used = new Set(Object.values(out));
  for (const e of [...staff].sort((a, b) => a.id.localeCompare(b.id))) {
    if (out[e.id]) continue;
    let h = 0;
    for (const ch of e.id) h = (h * 31 + ch.charCodeAt(0)) % 9000;
    let n = 1000 + h;
    while (used.has(String(n))) n = n === 9999 ? 1000 : n + 1;
    used.add(String(n));
    out[e.id] = String(n);
  }
  return out;
}

/**
 * Dashboard (10 Dec): a work mobile for about half the staff, picked from the id, in the fictional
 * 079 555 range (sample numbers, nobody's). The personas all have one, for the demo's call links.
 */
function workMobiles(staff: { id: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of [...staff].sort((a, b) => a.id.localeCompare(b.id))) {
    let h = 7;
    for (const ch of e.id) h = (h * 131 + ch.charCodeAt(0)) % 1000003;
    const persona = /^E-000[1-7]$/.test(e.id);
    if (!persona && h % 2) continue;
    const n = String(h % 10000).padStart(4, '0');
    out[e.id] = `079 555 ${n.slice(0, 2)} ${n.slice(2)}`;
  }
  return out;
}
