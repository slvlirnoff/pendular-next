/**
 * Company configuration (X0, C1): one object for every company-specific rule of the rules review.
 *
 * `company.config` is the one source (C1). `companyConfigOf` returns it with the tool defaults
 * filled in for what a company left out, or the tool defaults alone when nothing is saved yet.
 * Pure TS, no I/O.
 */
import { slotListProblems } from './engine/slots.js';
import type { AppealOutcome, CarPark, CarParkId, Condition, Site, Company, CompanyConfig, CompanyModule, CompanyModules, HrFieldKey, Offer, OfferAppeal, OfferType, PoolPurpose, QuotaGroupId, RoundPolicy, RuleField, SiteAccess, SlotType, SpacePool, TravelPolicy } from './types.js';

/** Slots when a company names none: full day, morning, afternoon. */
export const DEFAULT_SLOT_TYPES: SlotType[] = [
  { id: 'full', from: '07:00', to: '19:00', weight: 1, label: { fr: 'Journée', en: 'Full day', de: 'Ganzer Tag', it: 'Giornata intera' } },
  { id: 'am', from: '07:00', to: '13:00', weight: 0.5, label: { fr: 'Matin', en: 'Morning', de: 'Vormittag', it: 'Mattina' } },
  { id: 'pm', from: '13:00', to: '19:00', weight: 0.5, label: { fr: 'Après-midi', en: 'Afternoon', de: 'Nachmittag', it: 'Pomeriggio' } },
];

/**
 * Shift slots made from a site's shifts (T6): same id and hours, weight 1, limited to the car
 * parks given. Onboarding (T16) and the demo generator use it; the company list keeps the result.
 */
export function shiftSlotsOf(sites: Pick<Site, 'shifts'>[], carParkIdsOf: (shiftId: string) => CarParkId[] | undefined = () => undefined): SlotType[] {
  const out = new Map<string, SlotType>();
  for (const site of sites)
    for (const sh of site.shifts) {
      if (out.has(sh.id)) continue;
      const cps = carParkIdsOf(sh.id);
      const name = sh.name as Partial<Record<'fr' | 'en' | 'de' | 'it', string>>;
      out.set(sh.id, {
        id: sh.id,
        from: sh.start,
        to: sh.end,
        weight: 1,
        shiftId: sh.id,
        label: { fr: `Horaire ${(name.fr ?? sh.id).toLowerCase()}`, en: `${name.en ?? sh.id} shift`, de: `${name.de ?? name.en ?? sh.id}schicht`, it: `Turno ${(name.it ?? name.en ?? sh.id).toLowerCase()}` },
        ...(cps ? { carParkIds: cps } : {}),
      });
    }
  return [...out.values()];
}

/**
 * The configuration as the engine reads it, with what the places and offers hold (Cyprien 10 Dec):
 * each car park's own slots merged into one list (`carParkIds` = the car parks that sell it; a slot
 * linked to a shift takes that shift's hours at the car park's site), and the release offer's
 * rules as `release`. Car parks without slots keep selling the company list.
 */
export function withPlaceSlots(config: CompanyConfig, place: { carParks: Pick<CarPark, 'id' | 'siteId' | 'slots'>[]; sites: Pick<Site, 'id' | 'shifts'>[]; offers?: Pick<Offer, 'type' | 'active' | 'releaseRules'>[] }): CompanyConfig {
  const rel = place.offers?.find((o) => o.type === 'release' && o.active !== false && o.releaseRules)?.releaseRules;
  const own = place.carParks.filter((cp) => cp.slots?.length);
  if (!own.length) return rel ? { ...config, release: { ...rel } } : config;
  const byId = new Map<string, SlotType>();
  const same = (a: SlotType, b: SlotType) => a.from === b.from && a.to === b.to && a.weight === b.weight && (a.shiftId ?? '') === (b.shiftId ?? '') && !!a.openToAll === !!b.openToAll;
  const add = (raw: SlotType, cpId: string) => {
    const s = { ...raw, weight: typeof raw.weight === 'number' && raw.weight > 0 ? raw.weight : 1 };
    const was = byId.get(s.id);
    if (was && same(was, s)) {
      if (was.carParkIds && !was.carParkIds.includes(cpId)) was.carParkIds.push(cpId);
      return;
    }
    // The same id with other hours, weight or audience at another car park: its own slot there.
    const id = was ? `${s.id}@${cpId}` : s.id;
    byId.set(id, { ...s, id, carParkIds: [cpId] });
  };
  for (const cp of own) {
    const site = place.sites.find((x) => x.id === cp.siteId);
    for (const s of cp.slots!) {
      const sh = s.shiftId ? site?.shifts.find((x) => x.id === s.shiftId) : undefined;
      add(sh ? { ...s, from: sh.start, to: sh.end } : s, cp.id);
    }
  }
  // Car parks without their own list sell the company list, as before.
  const rest = place.carParks.filter((cp) => !cp.slots?.length).map((cp) => cp.id);
  if (rest.length) for (const s of config.slotTypes) for (const id of s.carParkIds ? s.carParkIds.filter((x) => rest.includes(x)) : rest) add(s, id);
  return { ...config, slotTypes: [...byId.values()], ...(rel ? { release: { ...rel } } : {}) };
}

/** Tool defaults: what a company gets when onboarding leaves a value out. */
export const TOOL_DEFAULTS = {
  carpool: { crewMin: 2, graceDays: 30, maxDetourMin: 10, maxDetourPct: 15, arrivalWindowMin: 15, departureWindowMin: 15, discountPct: 50 },
  tieBreak: 'lottery',
  deskReviewWorkingDays: 5,
  workdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  workingWeeksPerYear: 44,
  shiftArrivalBufferMin: 15,
  trustedDeclarations: ['dependants', 'hasPlate', 'businessCarUse'],
  badPt: { minDeparturesInWindow: 2, noUsablePtRatio: 5 },
  privacyThreshold: 5,
  shuttle: { minPeople: 15, windowMin: 30, vehicleHourChf: 95 },
  /** I6: yearly cost of one space when the company sets none (about CHF 175 a month, Lausanne west rents 2026). */
  spaceYearlyChf: 2100,
  dailyRoundAt: '15:00',
  leftoversUntil: '09:00',
  acceptWithinDays: 7,
  visitor: { billing: 'hostCostCentre' },
  reducedMobility: { source: 'declaredProof' },
  timezone: 'Europe/Zurich',
  release: { partial: true, splitOnRebook: true },
  /** Prism's own defaults, except the time to park: a company car park, not a search for a space (3 min, as the commutes). */
  siteAccess: { maxMin: 45, goodPtMaxChanges: 1, goodPtPerHour: 2, walkMin: 15, bikeMin: 20, ebikeMin: 30, bikeCounts: false, ebikeCounts: false, parkMin: 3 },
} as const;

/** The company's site access settings, complete (`CompanyConfig.siteAccess` over the tool defaults). */
export function siteAccessOf(config: Pick<CompanyConfig, 'siteAccess'> | null | undefined): SiteAccess {
  return { ...TOOL_DEFAULTS.siteAccess, ...config?.siteAccess };
}

/** Every module on: a company that says nothing about modules runs them all. */
export const MODULE_DEFAULTS: CompanyModules = { parking: true, fleet: true, travelExpense: true, carpool: true, survey: true };
export const COMPANY_MODULES: CompanyModule[] = ['parking', 'fleet', 'travelExpense', 'carpool', 'survey'];

/** The company's modules, complete (absent = on). */
export function modulesOf(config: Pick<CompanyConfig, 'modules'> | null | undefined): CompanyModules {
  const m = { ...MODULE_DEFAULTS, ...config?.modules };
  // No parking, no carpool permit to share.
  return m.parking ? m : { ...m, carpool: false };
}

/** Where each value of a configuration comes from, for the desk's read-only page (C1). */
export type ConfigSource = 'company' | 'toolDefault';

const CACHE = new WeakMap<Company, CompanyConfig>();

/**
 * The company's configuration, always complete: `company.config` with the tool defaults filled in
 * for optional values it leaves out, else (nothing saved yet) the tool defaults (`defaultConfig`).
 * Cached per company object.
 */
export function companyConfigOf(company: Company): CompanyConfig {
  const hit = CACHE.get(company);
  if (hit) return hit;
  const out = company.config ? withDefaults(company.config) : defaultConfig(company.timezone);
  CACHE.set(company, out);
  return out;
}

/**
 * The zone as a walk limit. A configuration saved before 10 Dec 2026 has `maxKm`/`maxPtMin`: its
 * straight-line km become minutes on foot (x 1.3 road, 5 km/h, rounded to 5 min); its PT limit is dropped.
 */
export function exclusionZoneOf(z: unknown): CompanyConfig['exclusionZone'] {
  const o = (z ?? {}) as { maxWalkMin?: unknown; maxKm?: unknown };
  if (typeof o.maxWalkMin === 'number') return { maxWalkMin: o.maxWalkMin };
  if (typeof o.maxKm === 'number' && o.maxKm > 0) return { maxWalkMin: Math.round((o.maxKm * 1.3 * 12) / 5) * 5 };
  return { maxWalkMin: 0 };
}

function withDefaults(c: CompanyConfig): CompanyConfig {
  return {
    ...c,
    exclusionZone: exclusionZoneOf(c.exclusionZone),
    carpool: { ...TOOL_DEFAULTS.carpool, ...c.carpool },
    badPt: { ...TOOL_DEFAULTS.badPt, ...c.badPt },
    holidayCalendar: { ...c.holidayCalendar },
    shuttle: c.shuttle ?? { ...TOOL_DEFAULTS.shuttle },
    spaceYearlyChf: c.spaceYearlyChf ?? TOOL_DEFAULTS.spaceYearlyChf,
    slotTypes: c.slotTypes?.length ? c.slotTypes.map((x) => ({ ...x, weight: typeof x.weight === 'number' && x.weight > 0 ? x.weight : 1 })) : DEFAULT_SLOT_TYPES,
    release: { ...TOOL_DEFAULTS.release, ...c.release },
    shiftSlotsOpenToAll: c.shiftSlotsOpenToAll ?? false,
    siteAccess: siteAccessOf(c),
  };
}

/** Every value at its tool default: a company that saved no configuration yet (onboarding starts here). */
export function defaultConfig(timezone: string = TOOL_DEFAULTS.timezone): CompanyConfig {
  const t = TOOL_DEFAULTS;
  return {
    exclusionZone: { maxWalkMin: 0 },
    reducedMobility: { ...t.reducedMobility },
    hrFields: {},
    slotTypes: DEFAULT_SLOT_TYPES,
    visitor: { ...t.visitor },
    releaseCredit: { chf: 0, onlyWhenRebooked: false },
    carpool: { ...t.carpool },
    tieBreak: t.tieBreak,
    dailyRoundAt: t.dailyRoundAt,
    leftoversUntil: t.leftoversUntil,
    acceptWithinDays: t.acceptWithinDays,
    deskReviewWorkingDays: t.deskReviewWorkingDays,
    holidayCalendar: { canton: null },
    workdays: [...t.workdays],
    timezone: timezone || t.timezone,
    workingWeeksPerYear: t.workingWeeksPerYear,
    surveyRequired: false,
    shiftArrivalBufferMin: t.shiftArrivalBufferMin,
    trustedDeclarations: [...t.trustedDeclarations],
    badPt: { ...t.badPt },
    quotaGroups: [],
    privacyThreshold: t.privacyThreshold,
    shuttle: { ...t.shuttle },
    spaceYearlyChf: t.spaceYearlyChf,
    siteAccess: { ...t.siteAccess },
  };
}

/**
 * Every value of the configuration as one row, with where it comes from: the company's own
 * configuration, or the tool default because the company left it out. For the desk page (C1).
 */
export function configSources(company: Company): { path: string; value: unknown; source: ConfigSource }[] {
  const full = companyConfigOf(company) as unknown as Record<string, unknown>;
  const own = (company.config ?? null) as unknown as Record<string, unknown> | null;
  const rows: { path: string; value: unknown; source: ConfigSource }[] = [];
  const walk = (v: unknown, mine: unknown, path: string) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && !path.endsWith('hrFields') && !path.endsWith('bySite')) {
      for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], mine && typeof mine === 'object' ? (mine as Record<string, unknown>)[k] : undefined, path ? `${path}.${k}` : k);
      return;
    }
    rows.push({ path, value: v, source: own && mine !== undefined ? 'company' : 'toolDefault' });
  };
  walk(full, own, '');
  return rows;
}

/** The first active offer of a type (offers are looked up by type, never by a demo id). */
export function offerOfType<O extends Pick<Offer, 'type' | 'active'>>(offers: readonly O[], type: OfferType): O | undefined {
  return offers.find((o) => o.type === type && o.active) ?? offers.find((o) => o.type === type);
}

/** Problems with a configuration sent to PUT /api/company/config; empty = fine. */
export function companyConfigProblems(c: CompanyConfig): string[] {
  const out: string[] = [];
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!c || typeof c !== 'object') return ['The configuration must be an object'];
  if (!(c.exclusionZone?.maxWalkMin >= 0)) out.push('exclusionZone needs maxWalkMin, 0 or more minutes');
  if (c.modules !== undefined && (typeof c.modules !== 'object' || c.modules === null || Object.entries(c.modules).some(([k, v]) => !(COMPANY_MODULES as string[]).includes(k) || typeof v !== 'boolean')))
    out.push(`modules takes only ${COMPANY_MODULES.join(', ')}, each true or false`);
  if (!time.test(c.dailyRoundAt ?? '')) out.push('dailyRoundAt must be HH:MM');
  if (!time.test(c.leftoversUntil ?? '')) out.push('leftoversUntil must be HH:MM');
  if (!(c.carpool?.crewMin >= 2)) out.push('carpool.crewMin must be 2 or more');
  if (!(c.carpool?.graceDays >= 0)) out.push('carpool.graceDays must be 0 or more');
  if (c.carpool && c.carpool.discountPct === undefined && c.carpool.driverPriceChf === undefined) out.push('carpool needs discountPct or driverPriceChf');
  if (!['lottery', 'seniority'].includes(c.tieBreak)) out.push('tieBreak must be lottery or seniority');
  if (!Array.isArray(c.workdays) || c.workdays.length === 0) out.push('workdays must name at least one day');
  out.push(...slotListProblems(c.slotTypes));
  if (c.release !== undefined && (typeof c.release?.partial !== 'boolean' || typeof c.release?.splitOnRebook !== 'boolean')) out.push('release needs partial and splitOnRebook, true or false');
  if (!(c.deskReviewWorkingDays >= 1)) out.push('deskReviewWorkingDays must be 1 or more');
  if (!Array.isArray(c.quotaGroups)) out.push('quotaGroups must be a list');
  if (c.travel) out.push(...travelPolicyProblems(travelPolicyOf(c)));
  return out;
}

/** A pool's purpose: `purpose` when set (K0), else read from the older `category`. */
export function poolPurposeOf(p: SpacePool): PoolPurpose {
  if (p.purpose) return p.purpose;
  switch (p.category) {
    case 'occasional':
    case 'visitor':
    case 'reserve':
    case 'carpool':
    case 'fleet':
      return p.category;
    default:
      // yearly, and the feature categories (reducedMobility, ev, motorbike, bike) that K5 turns into features of a yearly pool.
      return 'yearly';
  }
}

/**
 * The quota rule of an offer (X0), one place for R1 and C1:
 * - an offer whose `quota.groupId` names a group of `config.quotaGroups` uses the group's
 *   `perMonth`, `perYear` and `overQuota`, and counts days with every offer of the group;
 * - otherwise the offer's own `quota` (a `groupId` naming no configured group still shares the count);
 * - `overQuota` absent = `deskApproval` (over the limit goes to the desk, no maximum).
 * `countKey` is what days are counted under: the group id, else the offer id.
 */
export interface QuotaRule {
  perMonth: number | null;
  perYear: number | null;
  overQuota: 'strict' | 'deskApproval';
  countKey: QuotaGroupId;
  source: 'group' | 'offer' | 'none';
}

export function quotaRuleOf(offer: Pick<Offer, 'id' | 'quota'>, config?: Pick<CompanyConfig, 'quotaGroups'> | null): QuotaRule {
  const q = offer.quota;
  const groupId = typeof q?.groupId === 'string' && q.groupId ? q.groupId : undefined;
  const group = groupId ? config?.quotaGroups?.find((g) => g.id === groupId) : undefined;
  if (group) return { perMonth: group.perMonth ?? null, perYear: group.perYear ?? null, overQuota: group.overQuota === 'strict' ? 'strict' : 'deskApproval', countKey: group.id, source: 'group' };
  const perMonth = q?.perMonth ?? null;
  const perYear = q?.perYear ?? null;
  return { perMonth, perYear, overQuota: q?.overQuota === 'strict' ? 'strict' : 'deskApproval', countKey: groupId ?? offer.id, source: perMonth === null && perYear === null ? 'none' : 'offer' };
}

/**
 * A person's monthly quota on an offer (Cyprien 10 Dec): the first `quota.byCondition` rule they
 * match, else the offer's or its group's `perMonth`. `matches` evaluates a condition for the person
 * (the engine's `passes` with their subject; the mock's rough evaluator).
 */
export function personQuotaOf(offer: Pick<Offer, 'id' | 'quota'>, config: Pick<CompanyConfig, 'quotaGroups'> | null | undefined, matches: (c: Condition) => boolean): number | null {
  const hit = offer.quota?.byCondition?.find((x) => matches(x.when));
  return hit ? hit.perMonth : quotaRuleOf(offer, config).perMonth;
}

/** Appeal window when the offer names none (days after the decision). */
export const DEFAULT_APPEAL_DAYS = 14;

/** Offer types appealable when the offer does not say. */
const APPEALABLE_TYPES: Offer['type'][] = ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];

/**
 * The appeal rule of an offer (X0): `offer.appeal` when set, else the tool default by type.
 * Permits: an upheld appeal gives a reserve space, else top of the waitlist; subsidies and the
 * budget: the subsidy itself; other types (occasional days, visitor, release, carpool): no appeal.
 * C2 replaces the fallback once offers carry `appeal`.
 */
export function appealOf(offer: Pick<Offer, 'type' | 'appeal'>): OfferAppeal {
  // Q3 (process flows, 11 Dec): one appeal window, the offer's; an appealable offer that names none gets the default.
  if (offer.appeal) return offer.appeal.allowed && offer.appeal.withinDays === undefined ? { ...offer.appeal, withinDays: DEFAULT_APPEAL_DAYS } : offer.appeal;
  const allowed = APPEALABLE_TYPES.includes(offer.type);
  // Q6: a temporary space (medical) is granted on appeal: the desk judged the certificate again.
  const onUphold: AppealOutcome = offer.type === 'yearlyPermit' || offer.type === 'monthlyPermit' ? 'reserveSpace' : offer.type === 'temporaryPermit' ? 'grant' : allowed ? 'subsidy' : 'grant';
  return { allowed, onUphold, ...(allowed ? { withinDays: DEFAULT_APPEAL_DAYS } : {}) };
}

/**
 * T12 / process flows G3: whether a person must answer the week check before asking for this offer.
 * Survey work package (14 Dec 2026): only the usual week is required (`answered` = a week given or
 * confirmed in the last 12 months, `weekCurrent` in survey/), and never while the survey module is off.
 */
export function surveyFirst(offer: Pick<Offer, 'requiresSurvey'>, config: Pick<CompanyConfig, 'surveyRequired' | 'modules'>, answered: boolean): boolean {
  if (!modulesOf(config).survey) return false;
  return !answered && !!(offer.requiresSurvey || config.surveyRequired);
}

/** Days after a decision to appeal it: the offer's window, else the default (14). */
export function appealDaysOf(offer: Pick<Offer, 'type' | 'appeal'>): number {
  return appealOf(offer).withinDays ?? DEFAULT_APPEAL_DAYS;
}

/**
 * When an offer's proofs are checked (X0, Cyprien Q2): `offer.proofTiming` when set, else
 * before the grant for a bike invoice, after it (spot check) otherwise. Same rule as R2's
 * `proofTimingOf`.
 */
export function proofTimingOf(offer: Pick<Offer, 'documents' | 'proofTiming'>): 'before' | 'after' {
  if (offer.proofTiming === 'before' || offer.proofTiming === 'after') return offer.proofTiming;
  return offer.documents.includes('bikeInvoice') ? 'before' : 'after';
}

/** Rule fields read from HR data, by the HR field that feeds them (C1). */
const HR_RULE_FIELDS: Partial<Record<RuleField, HrFieldKey>> = {
  department: 'department',
  grade: 'grade',
  seniorityYears: 'seniorityYears',
  contractPct: 'contractPct',
  onCall: 'onCall',
  shiftWork: 'shiftWork',
  companyCar: 'companyCar',
};

/**
 * Rule fields a company cannot use because its HR data lacks them (C1): a field whose HR mapping
 * says `source: 'none'`, or that the mapping leaves out once the company has mapped any field.
 * A company with no mapping at all (files from before C1) hides nothing.
 */
export function hiddenRuleFields(config: Pick<CompanyConfig, 'hrFields'>): Set<RuleField> {
  const map = config.hrFields ?? {};
  const mapped = Object.keys(map).length > 0;
  const out = new Set<RuleField>();
  for (const [field, key] of Object.entries(HR_RULE_FIELDS) as [RuleField, HrFieldKey][]) {
    const m = map[key];
    if (m?.source === 'none' || (mapped && !m)) out.add(field);
  }
  return out;
}

/**
 * Offers as the screens read them (C1): values the configuration owns are filled in on the way
 * out, never stored on the offer. The daily occasional round runs at `dailyRoundAt`; the release
 * credit is `releaseCredit.chf` a day. Run on load and after the configuration changes.
 */
export function offersWithConfig<O extends Offer>(offers: readonly O[], config: Pick<CompanyConfig, 'dailyRoundAt' | 'releaseCredit'>, policies: readonly RoundPolicy[] = []): O[] {
  return offers.map((o) => {
    // 10 Dec: the run time is the daily policy's (the offer's own; a site's own policy may differ, its rounds carry their time).
    if (o.type === 'occasional' && o.process === 'tieredRound') return { ...o, calendar: { ...o.calendar, runsAt: policies.find((p) => p.id === o.roundPolicyId)?.runsAt ?? config.dailyRoundAt } };
    if (o.type === 'release') return { ...o, subsidy: { fixedChf: config.releaseCredit.chf, per: 'day' as const } };
    return o;
  });
}

// ---------------------------------------------------------------------------------------------
// F0: travel policy and fleet setup (CompanyConfig.travel)
// ---------------------------------------------------------------------------------------------

/**
 * The tool's travel policy defaults (review page answers, 10 Dec 2026): PT first, pool car when it
 * saves 20 min each way or PT runs under 2 an hour or with a reason, e-bike up to 15 km, own car at
 * CHF 0.70/km only when no pool car is free, half-fare 2nd class (1st above 2 h each way), pass
 * coverage on, shorter of home and site, claims auto-approved within 5 %, receipts within 30 days.
 */
export const TRAVEL_DEFAULTS: TravelPolicy = {
  modeOrder: ['video', 'pt', 'fleetBike', 'fleetCar', 'ownCar', 'partner'],
  fleetCar: { minSavedMin: 20, minPtDeparturesPerHour: 2, withReason: true },
  fleetBike: { maxKm: 15 },
  ownCar: { kmAllowanceChf: 0.7, allowed: 'noPoolCarFree' },
  ptRefund: { basis: 'halfFare', firstClassAboveMin: 120 },
  passCoverage: true,
  fromHome: 'shorter',
  claims: { autoApproveWithinPct: 5, withinDays: 30 },
  fleet: { bufferMin: { ev: 30, car: 15, van: 15 }, handoverMin: 15, maxBookingDays: 3, minBookingMin: { ebike: 60, cargoBike: 60 }, privateUse: false, dayFrom: '07:00', dayTo: '19:00', usageTarget: { car: 30, van: 15, ebike: 0.3, cargoBike: 0.2 }, licenceCheck: { recheckMonths: 12, deadline: { workingDaysBefore: 1, at: '17:00' } } },
  categories: [
    { id: 'small-ev', label: { fr: 'Petite voiture électrique', en: 'Small electric car', de: 'Kleines Elektroauto', it: 'Piccola auto elettrica' }, kind: 'ev', seats: 4 },
    { id: 'large-ev', label: { fr: 'Grande voiture électrique', en: 'Large electric car', de: 'Grosses Elektroauto', it: 'Grande auto elettrica' }, kind: 'ev', seats: 5 },
    { id: 'estate', label: { fr: 'Break', en: 'Estate car', de: 'Kombi', it: 'Station wagon' }, kind: 'car', seats: 5 },
    { id: 'van', label: { fr: 'Utilitaire', en: 'Van', de: 'Lieferwagen', it: 'Furgone' }, kind: 'van', seats: 3 },
    { id: 'ebike', label: { fr: 'Vélo électrique', en: 'E-bike', de: 'E-Bike', it: 'Bici elettrica' }, kind: 'ebike', seats: 1 },
    { id: 'cargo-bike', label: { fr: 'Vélo cargo', en: 'Cargo bike', de: 'Cargovelo', it: 'Bici cargo' }, kind: 'cargoBike', seats: 1 },
  ],
  partners: [{ id: 'mobility', name: 'Mobility', kind: 'carSharing', url: 'https://www.mobility.ch/' }],
};

/** The company's travel policy with the tool defaults filled in (F0). */
export function travelPolicyOf(config: Pick<CompanyConfig, 'travel'> | null | undefined): TravelPolicy {
  const t = config?.travel;
  const d = TRAVEL_DEFAULTS;
  if (!t) return d;
  return {
    ...d,
    ...t,
    fleetCar: { ...d.fleetCar, ...t.fleetCar },
    fleetBike: { ...d.fleetBike, ...t.fleetBike },
    ownCar: { ...d.ownCar, ...t.ownCar },
    ptRefund: { ...d.ptRefund, ...t.ptRefund },
    claims: { ...d.claims, ...t.claims },
    fleet: { ...d.fleet, ...t.fleet, bufferMin: { ...d.fleet.bufferMin, ...t.fleet?.bufferMin }, minBookingMin: { ...d.fleet.minBookingMin, ...t.fleet?.minBookingMin }, usageTarget: { ...d.fleet.usageTarget, ...t.fleet?.usageTarget }, licenceCheck: { ...d.fleet.licenceCheck!, ...t.fleet?.licenceCheck, deadline: { ...d.fleet.licenceCheck!.deadline, ...t.fleet?.licenceCheck?.deadline } } },
    categories: t.categories?.length ? t.categories : d.categories,
    partners: t.partners ?? d.partners,
  };
}

const TRIP_MODES = ['video', 'pt', 'fleetBike', 'fleetCar', 'ownCar', 'partner'] as const;

/** Problems with a travel policy the desk saves (F9, A19); empty = fine. Checks the filled policy. */
export function travelPolicyProblems(t: TravelPolicy): string[] {
  const out: string[] = [];
  const num = (x: unknown, min: number) => typeof x === 'number' && Number.isFinite(x) && x >= min;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Array.isArray(t.modeOrder) || t.modeOrder.some((m) => !(TRIP_MODES as readonly string[]).includes(m)) || new Set(t.modeOrder).size !== t.modeOrder.length) out.push(`travel.modeOrder lists each of ${TRIP_MODES.join(', ')} at most once`);
  if (!num(t.fleetCar?.minSavedMin, 0) || !num(t.fleetCar?.minPtDeparturesPerHour, 0) || typeof t.fleetCar?.withReason !== 'boolean') out.push('travel.fleetCar needs minSavedMin and minPtDeparturesPerHour (0 or more) and withReason');
  if (!num(t.fleetBike?.maxKm, 0)) out.push('travel.fleetBike.maxKm must be 0 or more');
  if (!num(t.ownCar?.kmAllowanceChf, 0) || t.ownCar.kmAllowanceChf > 5) out.push('travel.ownCar.kmAllowanceChf must be between 0 and 5');
  if (!['always', 'noPoolCarFree', 'approval'].includes(t.ownCar?.allowed)) out.push('travel.ownCar.allowed must be always, noPoolCarFree or approval');
  if (!['halfFare', 'fullFare'].includes(t.ptRefund?.basis)) out.push('travel.ptRefund.basis must be halfFare or fullFare');
  if (t.ptRefund?.firstClassAboveMin !== null && !num(t.ptRefund?.firstClassAboveMin, 0)) out.push('travel.ptRefund.firstClassAboveMin must be minutes or null');
  if (typeof t.passCoverage !== 'boolean') out.push('travel.passCoverage must be true or false');
  if (!['shorter', 'home', 'site'].includes(t.fromHome)) out.push('travel.fromHome must be shorter, home or site');
  if (!num(t.claims?.autoApproveWithinPct, 0) || t.claims.autoApproveWithinPct > 100 || !num(t.claims?.withinDays, 1)) out.push('travel.claims needs autoApproveWithinPct (0-100) and withinDays (1 or more)');
  const f = t.fleet;
  if (!f || !num(f.handoverMin, 0) || !num(f.maxBookingDays, 1) || !time.test(f.dayFrom ?? '') || !time.test(f.dayTo ?? '') || !(f.dayFrom < f.dayTo)) out.push('travel.fleet needs handoverMin, maxBookingDays (1 or more) and dayFrom before dayTo (HH:MM)');
  if (f && Object.values(f.bufferMin ?? {}).some((x) => !num(x, 0))) out.push('travel.fleet.bufferMin values are minutes, 0 or more');
  if (f && Object.entries(f.usageTarget ?? {}).some(([k, x]) => !['car', 'van', 'ebike', 'cargoBike'].includes(k) || !num(x, 0) || ((k === 'car' || k === 'van') && (x as number) > 100))) out.push('travel.fleet.usageTarget: car and van in % (0-100), ebike and cargoBike in trips a day (0 or more)');
  const lc = f?.licenceCheck;
  if (lc && (!num(lc.recheckMonths, 1) || lc.recheckMonths > 120 || !num(lc.deadline?.workingDaysBefore, 0) || lc.deadline.workingDaysBefore > 10 || !time.test(lc.deadline?.at ?? ''))) out.push('travel.fleet.licenceCheck needs recheckMonths (1-120) and a deadline (0-10 working days before, at HH:MM)');
  if (f && f.privateUse !== false) out.push('travel.fleet.privateUse is not offered yet');
  // A dated policy needs the earlier one kept until then: not built yet, so a date is refused.
  if (t.validFrom !== undefined) out.push('travel.validFrom is not offered yet: a saved policy applies at once');
  const ids = new Set<string>();
  for (const c of t.categories ?? []) {
    if (!c?.id || ids.has(c.id)) out.push(`Each vehicle category needs its own id (${c?.id ?? '?'})`);
    ids.add(c?.id);
  }
  return out;
}

/** U4: yearly cost of one space in a car park: its own, else the company's, else the tool default. */
export function spaceYearlyChfOf(cp: { spaceYearlyChf?: number } | undefined, config: { spaceYearlyChf?: number }): number {
  return cp?.spaceYearlyChf ?? config.spaceYearlyChf ?? TOOL_DEFAULTS.spaceYearlyChf;
}
