/**
 * Company configuration (X0): one object for every company-specific rule of the rules review.
 *
 * Until C1 moves the values into `Company.config`, `companyConfigOf` derives the configuration
 * from `Company.settings` and the tool defaults below, so GET /api/company/config answers today.
 * Pure TS, no I/O.
 */
import type { AppealOutcome, Company, CompanyConfig, Offer, OfferAppeal, PoolPurpose, QuotaGroupId, SlotType, SpacePool } from './types.js';

/** Slots when a company names none: full day, morning, afternoon. */
export const DEFAULT_SLOT_TYPES: SlotType[] = [
  { id: 'full', kind: 'full', from: '07:00', to: '19:00', label: { fr: 'Journée', en: 'Full day', de: 'Ganzer Tag', it: 'Giornata intera' } },
  { id: 'am', kind: 'am', from: '07:00', to: '13:00', label: { fr: 'Matin', en: 'Morning', de: 'Vormittag', it: 'Mattina' } },
  { id: 'pm', kind: 'pm', from: '13:00', to: '19:00', label: { fr: 'Après-midi', en: 'Afternoon', de: 'Nachmittag', it: 'Pomeriggio' } },
];

/** Tool defaults: what a company gets when onboarding leaves a value out. */
export const TOOL_DEFAULTS = {
  carpool: { graceDays: 30, passengerOccasionalDays: 6, rideHomePerYear: 4, departureWindowMin: 15, discountPct: 50 },
  tieBreak: 'lottery',
  deskReviewWorkingDays: 5,
  workdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  workingWeeksPerYear: 44,
  shiftArrivalBufferMin: 15,
  trustedDeclarations: ['dependants', 'hasPlate', 'businessCarUse'],
  badPt: { minDeparturesInWindow: 2 },
} as const satisfies Partial<Record<keyof CompanyConfig, unknown>>;

/**
 * The company's configuration: `company.config` when set (C1), else derived from
 * `company.settings` and the tool defaults. Always a complete object.
 */
export function companyConfigOf(company: Company): CompanyConfig {
  if (company.config) return company.config;
  const s = company.settings;
  return {
    exclusionZone: { ...s.exclusionZone },
    reducedMobility: { source: 'declaredProof', dedicatedSpaces: true },
    hrFields: {},
    slotTypes: company.slotTypes ?? DEFAULT_SLOT_TYPES,
    visitor: { billing: 'hostCostCentre' },
    releaseCredit: { chf: s.releaseCreditChf, onlyWhenRebooked: s.releaseCreditOnlyWhenRebooked },
    carpool: {
      crewMin: s.carpool.crewMin,
      discountPct: TOOL_DEFAULTS.carpool.discountPct,
      graceDays: TOOL_DEFAULTS.carpool.graceDays,
      passengerOccasionalDays: TOOL_DEFAULTS.carpool.passengerOccasionalDays,
      rideHomePerYear: TOOL_DEFAULTS.carpool.rideHomePerYear,
      maxDetourMin: s.carpool.maxDetourMin,
      maxDetourPct: s.carpool.maxDetourPct,
      arrivalWindowMin: s.carpool.arrivalWindowMin,
      departureWindowMin: TOOL_DEFAULTS.carpool.departureWindowMin,
    },
    tieBreak: TOOL_DEFAULTS.tieBreak,
    renewalTier: { on: s.renewalTierDefault, rankedBy: 'seniorityYears' },
    departmentFloorPct: s.departmentFloorPctDefault,
    dailyRoundAt: s.dailyRoundAt,
    leftoversUntil: s.leftoversUntil,
    acceptWithinDays: s.acceptWithinDays,
    deskReviewWorkingDays: TOOL_DEFAULTS.deskReviewWorkingDays,
    holidayCalendar: { canton: null },
    workdays: [...TOOL_DEFAULTS.workdays],
    timezone: company.timezone,
    workingWeeksPerYear: TOOL_DEFAULTS.workingWeeksPerYear,
    spaceValuePerYearChf: s.spaceValuePerYearChf,
    surveyRequired: s.surveyRequiredForRequests ?? false,
    shiftArrivalBufferMin: TOOL_DEFAULTS.shiftArrivalBufferMin,
    trustedDeclarations: [...TOOL_DEFAULTS.trustedDeclarations],
    badPt: { ...TOOL_DEFAULTS.badPt },
    occasionalDaysForSubsidyHolders: s.occasionalDaysForSubsidyHolders,
    quotaGroups: [],
    privacyThreshold: s.privacyThreshold,
  };
}

/** Problems with a configuration sent to PUT /api/company/config; empty = fine. */
export function companyConfigProblems(c: CompanyConfig): string[] {
  const out: string[] = [];
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!c || typeof c !== 'object') return ['The configuration must be an object'];
  if (!(c.exclusionZone?.maxKm >= 0) || !(c.exclusionZone?.maxPtMin >= 0)) out.push('exclusionZone needs maxKm and maxPtMin, 0 or more');
  if (!time.test(c.dailyRoundAt ?? '')) out.push('dailyRoundAt must be HH:MM');
  if (!time.test(c.leftoversUntil ?? '')) out.push('leftoversUntil must be HH:MM');
  if (!(c.carpool?.crewMin >= 2)) out.push('carpool.crewMin must be 2 or more');
  if (!(c.carpool?.graceDays >= 0)) out.push('carpool.graceDays must be 0 or more');
  if (c.carpool && c.carpool.discountPct === undefined && c.carpool.driverPriceChf === undefined) out.push('carpool needs discountPct or driverPriceChf');
  if (!['lottery', 'seniority'].includes(c.tieBreak)) out.push('tieBreak must be lottery or seniority');
  if (!Array.isArray(c.workdays) || c.workdays.length === 0) out.push('workdays must name at least one day');
  if (!Array.isArray(c.slotTypes) || c.slotTypes.length === 0) out.push('slotTypes must name at least one slot');
  if (!(c.deskReviewWorkingDays >= 1)) out.push('deskReviewWorkingDays must be 1 or more');
  if (!Array.isArray(c.quotaGroups)) out.push('quotaGroups must be a list');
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

/** Offer types appealable when the offer does not say (matches R3's `isAppealable`). */
const APPEALABLE_TYPES: Offer['type'][] = ['yearlyPermit', 'monthlyPermit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];

/**
 * The appeal rule of an offer (X0): `offer.appeal` when set, else the tool default by type.
 * Permits: an upheld appeal gives a reserve space, else top of the waitlist; subsidies and the
 * budget: the subsidy itself; other types (occasional days, visitor, release, carpool): no appeal.
 * C2 replaces the fallback once offers carry `appeal`.
 */
export function appealOf(offer: Pick<Offer, 'type' | 'appeal'>): OfferAppeal {
  if (offer.appeal) return offer.appeal;
  const allowed = APPEALABLE_TYPES.includes(offer.type);
  const onUphold: AppealOutcome = offer.type === 'yearlyPermit' || offer.type === 'monthlyPermit' ? 'reserveSpace' : allowed ? 'subsidy' : 'grant';
  return { allowed, onUphold };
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
