/**
 * Eligibility rules, tier rules and finders: one rule type (spec, "Eligibility and
 * exclusivity"). A rule reads one field of a subject: computed access (the commute record),
 * corporate (HR fields) or personal (declared, and counted only once the desk checked it).
 */
import { licenceValid } from '../fleet/licence.js';
import type { CommuteRecord } from '../fixtures.js';
import type {
  CompanyConfig,
  Condition,
  DeclaredFields,
  Employee,
  ExclusivityGroup,
  Grant,
  HoldingField,
  IsoDate,
  Lang,
  Localized,
  Offer,
  OfferType,
  ParkingRequest,
  PersonalField,
  Rule,
  RuleField,
  RuleValue,
} from '../types.js';
import { RULE_FIELDS } from '../types.js';
import { TOOL_DEFAULTS } from '../config.js';
import type { RuleOutcome, RuleSubject } from './context.js';
import { monthOf, toMin } from './dates.js';
import { ptConnectionsOf } from '../ptFrequency.js';
import { each, type Full, joinList, L, num } from './text.js';
import { checkSentence, ruleAsks, ruleChecks, type RuleCheck, type RuleReader } from './ruleWords.js';

export type FieldValue = number | string | boolean | null;

/** Minutes a shift worker wants to be on site before the shift starts: tool default (C1: `CompanyConfig.shiftArrivalBufferMin`). */
export const SHIFT_ARRIVAL_BUFFER_MIN: number = TOOL_DEFAULTS.shiftArrivalBufferMin;

/**
 * Declared fields that count on the employee's word (the desk spot-checks them later): tool
 * default (C1: `CompanyConfig.trustedDeclarations`). The others (reduced mobility) count only once
 * the desk checked the proof.
 */
export const DECLARED_ON_TRUST: PersonalField[] = [...TOOL_DEFAULTS.trustedDeclarations];

const OPEN_STATUSES: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted', 'granted'];

// --- Subjects -----------------------------------------------------------------------------------

/**
 * Builds the subject a rule reads, with the checks the desk has made: a reduced mobility card
 * counts once a disability card proof is marked ok; carpool counts once every partner confirmed;
 * the fields in `onTrust` count on the employee's word.
 */
export function subjectFor(args: {
  employee: Employee;
  commute: CommuteRecord | null;
  grants: Grant[];
  request?: ParkingRequest;
  /** Offers, to tell a PT subsidy from a bike subsidy in the grants. */
  offers?: Offer[];
  /** Checks recorded elsewhere (the desk ticked a field); they win over the defaults. */
  checked?: Partial<Record<RuleField, boolean>>;
  onTrust?: PersonalField[];
  /**
   * C1: the company configuration; its trusted declarations, exclusion zone and shift buffer.
   * Required: without it the exclusion zone rule could not be checked and would fail quietly.
   */
  config: Pick<CompanyConfig, 'exclusionZone' | 'shiftArrivalBufferMin' | 'trustedDeclarations'> & Partial<Pick<CompanyConfig, 'reducedMobility'>>;
  /**
   * The person's other requests: a disability card the desk marked valid on one of them counts
   * for every later request (A1-01: the offer card said "Eligible", the submit refused).
   */
  requests?: ParkingRequest[];
}): RuleSubject {
  const { employee, commute, grants, request, offers } = args;
  const checked: Partial<Record<RuleField, boolean>> = {};
  for (const f of args.onTrust ?? args.config.trustedDeclarations) checked[f] = true;
  const cardOnFile = (args.requests ?? [])
    .filter((r) => r.id !== request?.id)
    .flatMap((r) => r.proofs)
    .some((p) => p.kind === 'disabilityCard' && p.checkedAt && p.ok === true);
  if (cardOnFile) checked.reducedMobility = true;
  const card = request?.proofs.find((p) => p.kind === 'disabilityCard' && p.checkedAt);
  if (card) checked.reducedMobility = card.ok === true || cardOnFile;
  // U1: the company's reduced-mobility source counts the same for every caller (the API's checks,
  // desk-made and employee-made requests, the rounds): with `hr` HR's flag decides, with `both` it counts as checked.
  const rmSource = args.config.reducedMobility?.source;
  const hrRm = (employee.hr as { reducedMobility?: unknown }).reducedMobility === true;
  if (rmSource === 'hr') checked.reducedMobility = hrRm;
  else if (rmSource === 'both' && hrRm) checked.reducedMobility = true;
  Object.assign(checked, args.checked ?? {});
  const subject: RuleSubject = {
    employee, commute, grants, checked,
    config: { exclusionZone: args.config.exclusionZone, shiftArrivalBufferMin: args.config.shiftArrivalBufferMin },
  };
  if (cardOnFile || (hrRm && (rmSource === 'hr' || rmSource === 'both'))) subject.onFile = { reducedMobility: true };
  if (request) subject.request = request;
  if (offers) {
    const type = new Map<string, OfferType>(offers.map((o) => [o.id, o.type]));
    // A carpool passenger's grant holds no space: it is not a permit (K2).
    const holds = (...t: OfferType[]) => grants.some((g) => g.crewRole !== 'passenger' && t.includes(type.get(g.offerId) as OfferType));
    subject.holdings = {
      holdsPermit: holds('yearlyPermit', 'monthlyPermit', 'carpool'),
      holdsPtSubsidy: holds('ptSubsidy'),
      holdsBudget: holds('mobilityBudget'),
      isCarpoolPassenger: grants.some((g) => g.crewRole === 'passenger'),
    };
    // B3 (QW2): a day at another site than one's permit: the permit is at the other site, so it
    // does not count there (occasional days are "holdsPermit = no").
    if (request?.pairRelease) subject.holdings.holdsPermit = false;
  }
  return subject;
}

/**
 * What the person declared, on file and on the request. U1: a request whose needs say reduced
 * mobility (the desk picked an accessible space for them) and HR's reduced-mobility flag count as a
 * declaration too: the desk still checks it, unless the company trusts HR (`withReducedMobilitySource`).
 */
function declared(s: RuleSubject): DeclaredFields {
  const rm = s.onFile?.reducedMobility || s.request?.needs?.reducedMobility === true || (s.employee.hr as { reducedMobility?: unknown } | undefined)?.reducedMobility === true;
  return { ...s.employee.declared, ...(s.request?.declared ?? {}), ...(rm ? { reducedMobility: true } : {}) };
}

function carpoolPartners(s: RuleSubject): { employeeId: string; confirmed: boolean }[] {
  // K2: a driver-led crew; passengers who declined, left or were removed are not in it.
  if (s.crew) return s.crew.passengers.filter((p) => p.state === 'confirmed' || p.state === 'invited').map((p) => ({ employeeId: p.employeeId, confirmed: p.state === 'confirmed' }));
  return (declared(s).carpoolPartnerIds ?? []).map((employeeId) => ({ employeeId, confirmed: false }));
}

/**
 * How far PT misses a shift, in minutes; positive = it misses. Both ways (Cyprien 14 Dec): the way
 * in (first PT arrival after the shift start minus a buffer) and, when recorded, the way home (first
 * PT leaving more than the buffer after the end; none that evening = a whole day). The larger of
 * the two. 0 for people without a shift; null when no PT arrives at all or no commute is computed.
 */
export function shiftGap(employee: Employee, commute: CommuteRecord | null, bufferMin: number = SHIFT_ARRIVAL_BUFFER_MIN): number | null {
  if (!employee.workPattern.shiftId && !employee.hr.shiftWork) return 0;
  if (!commute?.firstPtArrival) return null;
  const wayIn = toMin(commute.firstPtArrival) - (toMin(employee.workPattern.start) - bufferMin);
  const home = homeGap(commute, employee.workPattern.end);
  return home === null ? wayIn : Math.max(wayIn, home);
}

/** A wait for the first PT home that is normal (Cyprien 14 Dec, way home): not a need. */
export const HOME_WAIT_MIN = 30;

/**
 * Minutes the first PT trip home leaves later than the end of the day plus a normal wait
 * (`HOME_WAIT_MIN`; positive = the person waits longer); a whole day when there is none that
 * evening. Null when not recorded, or when PT is no part of this commute (no PT trip in the
 * morning, or a walk home under 45 min).
 */
export function homeGap(commute: CommuteRecord | null, end: string, waitMin: number = HOME_WAIT_MIN): number | null {
  if (!commute || commute.ptHome === undefined || !end || !commute.modes.pt) return null;
  if (commute.ptHome === null) return commute.modes.walk ? null : 24 * 60;
  let dep = toMin(commute.ptHome.departure);
  // A shift ending late: a departure after midnight is the next day's.
  if (dep < toMin(end)) dep += 24 * 60;
  return dep - (toMin(end) + waitMin);
}

/** PT over car, both ways when the way home is recorded (PT in + PT home over twice the drive). */
export function ptCarRatioOf(c: CommuteRecord | null): number | null {
  if (!c) return null;
  const car = c.modes.car?.minutes;
  const pt = c.modes.pt?.minutes;
  if (c.ptHome && car && pt) return Math.round(((pt + c.ptHome.minutes) / (2 * car)) * 100) / 100;
  return c.ptCarRatio;
}

/**
 * Whether a home lies outside the company's exclusion zone (C1): the computed walk to the site is
 * longer than `maxWalkMin`. A walk of null (over 45 min) is outside. Null when no commute, no walk
 * field or no zone is known.
 */
export function outsideZone(commute: CommuteRecord | null, zone: CompanyConfig['exclusionZone'] | undefined): boolean | null {
  if (!commute || !zone) return null;
  const walk = commute.modes.walk;
  if (walk === undefined) return null; // a record from before walks were computed: unknown, never a guess
  return walk === null || walk.minutes > zone.maxWalkMin;
}

/** The raw value of a field, before the declared-field check. */
function rawValue(field: RuleField, s: RuleSubject): FieldValue {
  const c = s.commute;
  const e = s.employee;
  switch (field) {
    case 'carMin':
      return c?.modes.car?.minutes ?? null;
    case 'ptMin':
      return c?.modes.pt?.minutes ?? null;
    case 'ptCarRatio':
      return ptCarRatioOf(c);
    case 'ptChanges':
      return c?.modes.pt?.changes ?? null;
    case 'parkRailExists':
      return c ? !!(c.parkRail || c.modes.parkRail) : null;
    case 'bikeKm':
      return c?.modes.bike?.km ?? null;
    case 'ebikeMin':
      return c?.modes.ebike?.minutes ?? null;
    case 'bikeClimbM':
      return c ? c.bikeClimbM : null;
    case 'homeKm':
      return c ? c.homeKm : null;
    case 'outsideExclusionZone':
      return outsideZone(c, s.config.exclusionZone);
    case 'shiftGapMin':
      return shiftGap(e, c, s.config.shiftArrivalBufferMin);
    case 'ptConnections':
      return ptConnectionsOf(c)?.count ?? null;
    case 'walkMin':
      return c?.modes.walk?.minutes ?? null;
    case 'segment':
      return c ? c.segment : null;
    case 'siteId':
      return e.siteId;
    case 'department':
      return e.department;
    case 'grade':
      return e.hr.grade;
    case 'seniorityYears':
      return e.hr.seniorityYears;
    case 'contractPct':
      return e.contractPct;
    case 'onCall':
      return e.hr.onCall;
    case 'shiftWork':
      return e.hr.shiftWork;
    case 'companyCar':
      return e.hr.companyCar;
    case 'reducedMobility':
      return !!declared(s).reducedMobility;
    case 'dependants':
      return declared(s).dependants ?? 0;
    case 'carpoolConfirmed': {
      const p = carpoolPartners(s);
      // K2: a crew counts once one passenger confirmed (Cyprien, 9 Dec); others join later.
      if (s.crew) return p.some((x) => x.confirmed);
      return p.length > 0 && p.every((x) => x.confirmed);
    }
    case 'businessCarUse':
      return !!declared(s).businessCarUse;
    case 'hasPlate':
      return (declared(s).plates?.length ?? 0) > 0 || !!s.request?.plate;
    case 'drivingLicence':
      return licenceValid(s.employee);
    case 'holdsPermit':
    case 'holdsPtSubsidy':
    case 'holdsBudget':
    case 'isCarpoolPassenger':
      return holding(field, s);
  }
}

function holding(field: HoldingField, s: RuleSubject): boolean {
  // B3 (QW2): a day at another site than one's permit: the permit does not count there.
  if (field === 'holdsPermit' && s.request?.pairRelease) return false;
  const h = s.holdings?.[field];
  if (h !== undefined) return h;
  if (field === 'holdsPermit') return s.grants.some((g) => (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger');
  if (field === 'holdsBudget') return s.grants.some((g) => g.kind === 'budget');
  if (field === 'isCarpoolPassenger') return s.grants.some((g) => g.crewRole === 'passenger');
  // Without offer types (subjectFor fills `holdings` when it has the offers): a subsidy grant whose
  // offer id names PT. Callers pass `offers`; this is only the last resort.
  return s.grants.some((g) => g.kind === 'subsidy' && /^pt[-_]|[-_]pt$|^pt$/i.test(g.offerId));
}

/** Whether a declared field, as declared, would count in the employee's favour. */
function declaredSomething(field: RuleField, s: RuleSubject): boolean {
  if (field === 'carpoolConfirmed') return carpoolPartners(s).length > 0;
  const v = rawValue(field, s);
  return v === true || (typeof v === 'number' && v > 0);
}

/** Personal fields whose value only counts once checked (carpool is checked by the partners). */
function needsDeskCheck(field: RuleField, s: RuleSubject): boolean {
  if (RULE_FIELDS[field] !== 'personal') return false;
  if (field === 'carpoolConfirmed') return false;
  return s.checked[field] !== true && declaredSomething(field, s);
}

/**
 * The value of one rule field for a subject (number, string, boolean, or null when unknown).
 * A declared field the desk has not checked counts as not declared (false, 0).
 */
export function fieldValue(field: RuleField, subject: RuleSubject): FieldValue {
  return valueOf(field, subject, false);
}

function valueOf(field: RuleField, s: RuleSubject, optimistic: boolean): FieldValue {
  const v = rawValue(field, s);
  if (RULE_FIELDS[field] !== 'personal' || field === 'carpoolConfirmed') {
    if (field === 'carpoolConfirmed' && optimistic) return carpoolPartners(s).length > 0;
    return v;
  }
  if (s.checked[field] === true) return v;
  if (optimistic && s.checked[field] !== false) return v;
  return typeof v === 'number' ? 0 : false;
}

// --- Evaluating --------------------------------------------------------------------------------

function isRule(c: Condition): c is Rule {
  return (c as Rule).field !== undefined;
}

function test(rule: Rule, v: FieldValue): boolean {
  const x = rule.value;
  switch (rule.op) {
    case 'isTrue':
      return v === true || (typeof v === 'number' && v > 0) || (typeof v === 'string' && v !== '');
    case 'isFalse':
      return v === false || v === 0;
    case 'eq':
      return v !== null && v === x;
    case 'neq':
      return v !== null && v !== x;
    case 'in':
      return v !== null && Array.isArray(x) && (x as (string | number)[]).includes(v as string | number);
    case 'notIn':
      return v !== null && Array.isArray(x) && !(x as (string | number)[]).includes(v as string | number);
  }
  if (typeof v !== 'number') return false;
  switch (rule.op) {
    case 'lt':
      return v < Number(x);
    case 'lte':
      return v <= Number(x);
    case 'gt':
      return v > Number(x);
    case 'gte':
      return v >= Number(x);
    case 'between': {
      const [a, b] = (x as [number, number]) ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
      return v >= a && v <= b;
    }
  }
}

function holds(c: Condition, s: RuleSubject, optimistic: boolean): boolean {
  if (isRule(c)) return test(c, valueOf(c.field, s, optimistic));
  if ('all' in c) return c.all.every((x) => holds(x, s, optimistic));
  if ('any' in c) return c.any.some((x) => holds(x, s, optimistic));
  return !holds(c.not, s, optimistic);
}

function fieldsOf(c: Condition): RuleField[] {
  if (isRule(c)) return [c.field];
  if ('all' in c) return c.all.flatMap(fieldsOf);
  if ('any' in c) return c.any.flatMap(fieldsOf);
  return fieldsOf(c.not);
}

/** Whether a condition holds for a subject (null = everyone). */
export function passes(condition: Condition | null, subject: RuleSubject): boolean {
  return condition === null || holds(condition, subject, false);
}

/**
 * Evaluate a condition tree for one employee: whether it holds, a sentence per failing rule,
 * and the declared fields that would make it hold once the desk checks them.
 */
export function evaluate(condition: Condition | null, subject: RuleSubject): RuleOutcome {
  if (condition === null) return { pass: true, failing: [], needsCheck: [] };
  const pass = holds(condition, subject, false);
  if (pass) return { pass, failing: [], needsCheck: [] };
  const failing = failingSentences(condition, subject);
  const wouldPass = holds(condition, subject, true);
  const needsCheck = wouldPass
    ? [...new Set(fieldsOf(condition).filter((f) => needsDeskCheck(f, subject) || (f === 'carpoolConfirmed' && valueOf(f, subject, true) !== valueOf(f, subject, false))))]
    : [];
  return { pass, failing, needsCheck };
}

/**
 * Y7: the failing conditions in plain words, each with the person's own value ("Only without a
 * parking permit: you have one"; "One of these: home outside the exclusion zone: yours: 18 min on
 * foot; zone: up to 30 min on foot; reduced mobility card checked by the desk: none on file").
 */
function failingSentences(c: Condition, s: RuleSubject): Localized[] {
  return ruleChecksFor(c, s)
    .filter((k) => !k.met)
    .map(checkSentence);
}

/** How a rule reads one subject (Y7 words): values as the round reads them, declared values waiting for the desk. */
function readerOf(s: RuleSubject): RuleReader {
  return {
    value: (f) => valueOf(f, s, false),
    pending: (f) => RULE_FIELDS[f] === 'personal' && f !== 'carpoolConfirmed' && declaredSomething(f, s) && s.checked[f] !== true,
    zone: zoneFigures(s),
    format: (f, v, l) => (typeof v === 'number' && f === 'ptCarRatio' ? num(v, 1, l) : formatValue(f, v, l)),
  };
}

/**
 * Y7: every condition of an eligibility or tier rule for one person, met or not, with their value
 * (the employee's offer page lists them all; the refusal names the unmet ones).
 */
export function ruleChecksFor(condition: Condition | null, subject: RuleSubject): RuleCheck[] {
  return ruleChecks(condition, readerOf(subject), (c) => holds(c, subject, false), describe);
}


/** "18 min on foot; zone: up to 30 min on foot" for the exclusion zone rule. */
function zoneFigures(s: RuleSubject): Localized | null {
  const z = s.config.exclusionZone;
  const c = s.commute;
  if (!z || !c) return null;
  const walk = c.modes.walk?.minutes;
  return each((l) => `${walk === undefined ? OVER_45[l] : `${formatValue('walkMin', walk, l)} ${ON_FOOT[l]}`}; ${ZONE[l](formatValue('walkMin', z.maxWalkMin, l))}`);
}
const ON_FOOT: Record<Lang, string> = { fr: 'à pied', en: 'on foot', de: 'zu Fuss', it: 'a piedi' };
const OVER_45: Record<Lang, string> = { fr: 'plus de 45 min à pied', en: 'over 45 min on foot', de: 'über 45 Min. zu Fuss', it: 'oltre 45 min a piedi' };
const ZONE: Record<Lang, (min: string) => string> = {
  fr: (min) => `zone : jusqu’à ${min} à pied`,
  en: (min) => `zone: up to ${min} on foot`,
  de: (min) => `Zone: bis ${min} zu Fuss`,
  it: (min) => `zona: fino a ${min} a piedi`,
};

/** How many subjects pass a condition, and how many pass each of its top-level rules. */
export function countPassing(condition: Condition | null, subjects: RuleSubject[]): { total: number; pass: number; perRule: { rule: Condition; pass: number }[] } {
  const parts: Condition[] = condition === null ? [] : isRule(condition) ? [condition] : 'all' in condition ? condition.all : 'any' in condition ? condition.any : [condition];
  return {
    total: subjects.length,
    pass: subjects.filter((s) => passes(condition, s)).length,
    perRule: parts.map((rule) => ({ rule, pass: subjects.filter((s) => holds(rule, s, false)).length })),
  };
}

/**
 * Y7: a request's score parts in words, with the person's value ("PT takes 2.4 times as long as
 * the car: 20.8 of 50 points"), for the employee's request card.
 */
export function scoreWords(parts: { field: RuleField; points: number; max: number }[], subject: RuleSubject | null): Localized[] {
  return parts.map((p) => {
    const v = subject ? valueOf(p.field, subject, false) : null;
    return each((l) => `${partValue(p.field, v, l)}: ${POINTS[l](num(p.points, Number.isInteger(p.points) ? 0 : 1, l), num(p.max, 0, l))}`);
  });
}

const POINTS: Record<Lang, (n: string, of: string) => string> = {
  fr: (n, of) => `${n} points sur ${of}`,
  en: (n, of) => `${n} of ${of} points`,
  de: (n, of) => `${n} von ${of} Punkten`,
  it: (n, of) => `${n} punti su ${of}`,
};
const RATIO: Record<Lang, (x: string) => string> = {
  fr: (x) => `En TP, le trajet dure ${x} fois celui en voiture`,
  en: (x) => `PT takes ${x} times as long as the car`,
  de: (x) => `Mit dem ÖV dauert der Weg ${x}-mal so lang wie mit dem Auto`,
  it: (x) => `Con i mezzi pubblici il tragitto dura ${x} volte quello in auto`,
};
const PT_MIN: Record<Lang, (x: string) => string> = {
  fr: (x) => `${x} en TP porte à porte`,
  en: (x) => `${x} by PT door to door`,
  de: (x) => `${x} mit dem ÖV von Tür zu Tür`,
  it: (x) => `${x} coi mezzi pubblici porta a porta`,
};
const CHANGES: Record<Lang, (n: number) => string> = {
  fr: (n) => (n === 0 ? 'Aucun changement en TP' : n === 1 ? '1 changement en TP' : `${n} changements en TP`),
  en: (n) => (n === 0 ? 'No PT change' : n === 1 ? '1 PT change' : `${n} PT changes`),
  de: (n) => (n === 0 ? 'Kein Umstieg im ÖV' : n === 1 ? '1 Umstieg im ÖV' : `${n} Umstiege im ÖV`),
  it: (n) => (n === 0 ? 'Nessun cambio coi mezzi pubblici' : n === 1 ? '1 cambio coi mezzi pubblici' : `${n} cambi coi mezzi pubblici`),
};

function partValue(field: RuleField, v: FieldValue, l: Lang): string {
  const name = FIELD[field].name[l] ?? FIELD[field].name.fr;
  if (v === null || v === undefined) return cap(name);
  if (field === 'ptCarRatio' && typeof v === 'number') return RATIO[l](num(v, 1, l));
  if (field === 'ptMin' && typeof v === 'number') return PT_MIN[l](formatValue(field, v, l));
  if (field === 'ptChanges' && typeof v === 'number') return CHANGES[l](v);
  if (typeof v === 'boolean') return `${cap(name)}: ${YES_NO[v ? 'isTrue' : 'isFalse'][l]}`;
  return `${cap(name)}: ${formatValue(field, v, l)}`;
}

// --- Describing ----------------------------------------------------------------------------------

type Unit = 'min' | 'km' | 'm' | 'y' | '%' | '';

const FIELD: Record<RuleField, { name: Full; unit: Unit; digits?: number }> = {
  carMin: { name: L('temps en voiture', 'car time', 'Fahrzeit mit dem Auto', 'tempo in auto'), unit: 'min' },
  ptMin: { name: L('temps en TP', 'PT time', 'ÖV-Reisezeit', 'tempo coi mezzi pubblici'), unit: 'min' },
  ptCarRatio: { name: L('rapport TP/voiture', 'PT/car ratio', 'Verhältnis ÖV/Auto', 'rapporto TP/auto'), unit: '', digits: 1 },
  ptChanges: { name: L('changements en TP', 'PT changes', 'Umstiege im ÖV', 'cambi coi mezzi pubblici'), unit: '' },
  parkRailExists: { name: L('option P+Rail', 'P+Rail option', 'P+Rail-Option', 'opzione P+Rail'), unit: '' },
  bikeKm: { name: L('distance à vélo', 'bike distance', 'Velodistanz', 'distanza in bici'), unit: 'km', digits: 1 },
  ebikeMin: { name: L('temps en vélo électrique', 'e-bike time', 'Zeit mit dem E-Bike', 'tempo in e-bike'), unit: 'min' },
  bikeClimbM: { name: L('montée à vélo', 'bike climb', 'Steigung mit dem Velo', 'salita in bici'), unit: 'm' },
  homeKm: { name: L('distance du domicile', 'distance from home', 'Distanz vom Wohnort', 'distanza da casa'), unit: 'km', digits: 1 },
  outsideExclusionZone: { name: L('domicile hors de la zone d’exclusion', 'home outside the exclusion zone', 'Wohnort ausserhalb der Ausschlusszone', 'domicilio fuori dalla zona di esclusione'), unit: '' },
  shiftGapMin: {
    name: L('écart des TP avec l’horaire (aller ou retour)', 'PT gap to the shift (way in or home)', 'ÖV-Lücke zur Schicht (Hin- oder Rückweg)', 'scarto dei TP sul turno (andata o ritorno)'),
    unit: 'min',
  },
  ptConnections: { name: L('correspondances TP dans la plage d’arrivée', 'PT connections in the arrival window', 'ÖV-Verbindungen im Ankunftsfenster', 'collegamenti TP nella fascia d’arrivo'), unit: '' },
  walkMin: { name: L('temps à pied', 'walking time', 'Fussweg', 'tempo a piedi'), unit: 'min' },
  segment: { name: L('profil de trajet', 'commute profile', 'Pendlerprofil', 'profilo di tragitto'), unit: '' },
  siteId: { name: L('site', 'site', 'Standort', 'sede'), unit: '' },
  department: { name: L('département', 'department', 'Abteilung', 'reparto'), unit: '' },
  grade: { name: L('niveau', 'grade', 'Stufe', 'livello'), unit: '' },
  seniorityYears: { name: L('ancienneté', 'seniority', 'Dienstjahre', 'anzianità'), unit: 'y' },
  contractPct: { name: L('taux d’activité', 'contract', 'Pensum', 'grado di occupazione'), unit: '%' },
  onCall: { name: L('service de piquet', 'on call', 'Pikettdienst', 'servizio di picchetto'), unit: '' },
  shiftWork: { name: L('travail en horaires', 'shift work', 'Schichtarbeit', 'lavoro a turni'), unit: '' },
  companyCar: { name: L('voiture de service', 'company car', 'Geschäftsauto', 'auto aziendale'), unit: '' },
  reducedMobility: { name: L('carte mobilité réduite', 'reduced mobility card', 'Ausweis eingeschränkte Mobilität', 'tessera mobilità ridotta'), unit: '' },
  dependants: { name: L('enfants ou proches à déposer', 'dependants to drop off', 'Kinder oder Angehörige zu bringen', 'figli o familiari da accompagnare'), unit: '' },
  carpoolConfirmed: { name: L('covoiturage confirmé', 'confirmed carpool', 'bestätigte Fahrgemeinschaft', 'car pooling confermato'), unit: '' },
  businessCarUse: { name: L('voiture utilisée pour le travail', 'car used for work', 'Auto für Geschäftsfahrten', 'auto usata per lavoro'), unit: '' },
  hasPlate: { name: L('plaque déclarée', 'plate declared', 'Kontrollschild angegeben', 'targa dichiarata'), unit: '' },
  drivingLicence: { name: L('permis de conduire vu', 'driving licence seen', 'Führerausweis gesehen', 'licenza di condurre vista'), unit: '' },
  holdsPermit: { name: L('abonnement de parking', 'parking permit', 'Parkbewilligung', 'abbonamento di parcheggio'), unit: '' },
  holdsPtSubsidy: { name: L('subvention TP', 'PT subsidy', 'ÖV-Beitrag', 'sussidio TP'), unit: '' },
  holdsBudget: { name: L('budget mobilité', 'mobility budget', 'Mobilitätsbudget', 'budget mobilità'), unit: '' },
  isCarpoolPassenger: { name: L('passager de covoiturage', 'carpool passenger', 'Mitfahrer/in einer Fahrgemeinschaft', 'passeggero di car pooling'), unit: '' },
};

/** The display name of a field ("PT/car ratio"). */
export function fieldName(field: RuleField): Localized {
  return FIELD[field].name;
}

const YEARS: Record<Lang, string> = { fr: 'ans', en: 'y', de: 'J.', it: 'anni' };

/** A field's value as the screens show it: "2.9", "74 min", "6 y", "80 %". */
export function formatValue(field: RuleField, v: FieldValue | RuleValue | undefined, lang: Lang = 'en'): string {
  if (v === null || v === undefined) return '–';
  if (Array.isArray(v)) return v.map((x) => formatValue(field, x, lang)).join(', ');
  if (typeof v !== 'number') return String(v);
  const f = FIELD[field];
  const n = num(v, Number.isInteger(v) ? 0 : (f.digits ?? 1), lang);
  switch (f.unit) {
    case 'min':
      return `${n} min`;
    case 'km':
      return `${n} km`;
    case 'm':
      return `${n} m`;
    case 'y':
      return `${n} ${YEARS[lang]}`;
    case '%':
      return `${n} %`;
    default:
      return n;
  }
}

const OPS: Record<Exclude<Rule['op'], 'isTrue' | 'isFalse' | 'between'>, Full> = {
  lt: L('sous', 'under', 'unter', 'sotto'),
  lte: L('au plus', 'at most', 'höchstens', 'al massimo'),
  gt: L('plus de', 'over', 'über', 'oltre'),
  gte: L('au moins', 'at least', 'mindestens', 'almeno'),
  eq: L('égal à', 'is', 'gleich', 'uguale a'),
  neq: L('autre que', 'is not', 'nicht', 'diverso da'),
  in: L('parmi', 'one of', 'eines von', 'tra'),
  notIn: L('hors de', 'none of', 'keines von', 'nessuno tra'),
};

const YES_NO: Record<'isTrue' | 'isFalse', Full> = {
  isTrue: L('oui', 'yes', 'ja', 'sì'),
  isFalse: L('non', 'no', 'nein', 'no'),
};

const BETWEEN = L('entre', 'between', 'zwischen', 'tra');
const AND = L('et', 'and', 'und', 'e');
const OR = L('ou', 'or', 'oder', 'o');
const NOT = L('pas', 'not', 'nicht', 'non');
const EVERYONE = L('tout le monde', 'everyone', 'alle', 'tutti');

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function describeRule(r: Rule, lang: Lang): string {
  if (r.label) return r.label[lang] ?? r.label.fr;
  const special = ruleAsks(r, lang, (v) => formatValue(r.field, v, lang));
  if (special) return special;
  const name = FIELD[r.field].name[lang] ?? FIELD[r.field].name.fr;
  if (r.op === 'isTrue' || r.op === 'isFalse') {
    if (FIELD[r.field].unit !== '' || r.field === 'dependants') {
      const n = r.op === 'isTrue' ? OPS.gt : OPS.eq;
      return `${name} ${n[lang]} 0`;
    }
    return `${name}: ${YES_NO[r.op][lang]}`;
  }
  if (r.op === 'between') {
    const [a, b] = (r.value as [number, number]) ?? [0, 0];
    return `${name} ${BETWEEN[lang]} ${formatValue(r.field, a, lang)} ${AND[lang]} ${formatValue(r.field, b, lang)}`;
  }
  const v = r.field === 'ptCarRatio' && typeof r.value === 'number' ? num(r.value, 1, lang) : formatValue(r.field, r.value, lang);
  return `${name} ${OPS[r.op][lang]} ${v}`;
}

function describeIn(c: Condition, lang: Lang, top: boolean): string {
  if (isRule(c)) return describeRule(c, lang);
  if ('all' in c) {
    if (c.all.length === 0) return EVERYONE[lang];
    const s = c.all.map((x) => describeIn(x, lang, false)).join(` ${AND[lang]} `);
    return top || c.all.length === 1 ? s : `(${s})`;
  }
  if ('any' in c) {
    const s = c.any.map((x) => describeIn(x, lang, false)).join(` ${OR[lang]} `);
    return top || c.any.length === 1 ? s : `(${s})`;
  }
  return `${NOT[lang]} (${describeIn(c.not, lang, true)})`;
}

/** A rule or condition as a sentence ("PT/car ratio at least 2.0"). */
export function describe(condition: Condition): Localized {
  return each((l) => cap(describeIn(condition, l, true)));
}

// --- Exclusivity ---------------------------------------------------------------------------------

const GIVE_UP: Record<Lang, (what: string) => string> = {
  fr: (w) => `Vous renoncez à : ${w}.`,
  en: (w) => `You would give up: ${w}.`,
  de: (w) => `Sie verzichten auf: ${w}.`,
  it: (w) => `Rinuncia a: ${w}.`,
};
const SAME_MONTH: Record<Lang, (what: string, months: string) => string> = {
  fr: (w, m) => `Pas en même temps que ${w} (${m}).`,
  en: (w, m) => `Not in the same month as ${w} (${m}).`,
  de: (w, m) => `Nicht im selben Monat wie ${w} (${m}).`,
  it: (w, m) => `Non nello stesso mese di ${w} (${m}).`,
};

function monthsOf(from: IsoDate, to: IsoDate): string[] {
  const out: string[] = [];
  for (let m = monthOf(from); m <= monthOf(to); ) {
    out.push(m);
    const y = Number(m.slice(0, 4));
    const mo = Number(m.slice(5, 7));
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return out;
}

/**
 * What asking for `offer` gives up, given what the employee holds and asked for ("one of" and
 * "not together in the same month"). Grants and requests are the employee's own. Pass `offers`
 * to name the other offers in the sentences.
 */
export function exclusivityConflicts(
  offer: Offer,
  groups: ExclusivityGroup[],
  grants: Grant[],
  requests: ParkingRequest[],
  period: { from: IsoDate; to: IsoDate },
  offers: Offer[] = [],
): { offerId: string; grantId?: string; requestId?: string; sentence: Localized }[] {
  const name = (id: string, lang: Lang) => {
    const o = offers.find((x) => x.id === id);
    return o ? (o.name[lang] ?? o.name.fr) : id;
  };
  const out: { offerId: string; grantId?: string; requestId?: string; sentence: Localized }[] = [];
  for (const g of groups) {
    if (!g.offerIds.includes(offer.id)) continue;
    const others = g.offerIds.filter((id) => id !== offer.id);
    const myMonths = new Set(monthsOf(period.from, period.to));
    const clash = (from: IsoDate, to: IsoDate) =>
      g.rule === 'oneOf' ? from <= period.to && to >= period.from : monthsOf(from, to).filter((m) => myMonths.has(m));
    const sentence = (offerId: string, months: string[] | true) =>
      g.rule === 'oneOf' || months === true
        ? each((l) => GIVE_UP[l](name(offerId, l)))
        : each((l) => SAME_MONTH[l](name(offerId, l), joinList(months, l)));
    for (const gr of grants) {
      if (!others.includes(gr.offerId)) continue;
      const end = gr.endedOn ?? gr.to;
      const c = clash(gr.from, end);
      if (c === false || (Array.isArray(c) && c.length === 0)) continue;
      out.push({ offerId: gr.offerId, grantId: gr.id, sentence: sentence(gr.offerId, c) });
    }
    for (const r of requests) {
      if (!others.includes(r.offerId) || !OPEN_STATUSES.includes(r.status) || r.status === 'granted') continue;
      const from = r.period?.from ?? r.dates?.[0] ?? period.from;
      const to = r.period?.to ?? r.dates?.[r.dates.length - 1] ?? period.to;
      const c = clash(from, to);
      if (c === false || (Array.isArray(c) && c.length === 0)) continue;
      out.push({ offerId: r.offerId, requestId: r.id, sentence: sentence(r.offerId, c) });
    }
  }
  return out;
}
