/**
 * Company onboarding (T16): the rules the API and the browser mock share, so both check a site,
 * a configuration or a tier policy the same way and answer the review page alike. Pure: no I/O.
 *
 * The wizard edits what C1 put in one place: the company and its sites, `CompanyConfig` (every
 * company rule), car parks and pools, offers and their exclusivity groups, tier policies and the
 * yearly round of each site, the HR field mapping and the staff upload.
 */
import { SPACE_TYPES } from './categories.js';
import { companyConfigOf, companyConfigProblems, defaultConfig, DEFAULT_SLOT_TYPES, hiddenRuleFields, modulesOf, offersWithConfig, poolPurposeOf, TOOL_DEFAULTS, travelPolicyOf, travelPolicyProblems, withPlaceSlots } from '../config.js';
import { slotListProblems } from '../engine/slots.js';
import { oneSiteOffer } from '../sites.js';
import { dailyPolicyOf, samePolicy } from '../policies.js';
import type { CarPark, Company, CompanyConfig, Condition, ExclusivityGroup, HrFieldKey, Lang, Offer, RankKey, Round, RoundPolicy, RuleField, Site, SpacePool, Weekday } from '../types.js';
import { RULE_FIELDS } from '../types.js';
import { textProblems } from './offerDefaults.js';
import type { CompanyProfileBody, OnboardingProblem, OnboardingStep, OnboardingStepId, OnboardingView, SiteInput } from './dto.js';

export const ONBOARDING_STEPS: OnboardingStepId[] = ['company', 'sites', 'rules', 'carParks', 'slots', 'offers', 'tiers', 'hr', 'travel', 'users', 'employees'];

/** HR fields the mapping step asks about, in order. */
export const HR_FIELD_KEYS: HrFieldKey[] = ['department', 'costCentre', 'contractPct', 'grade', 'hiredOn', 'seniorityYears', 'workPattern', 'onCall', 'shiftWork', 'companyCar', 'reducedMobility'];

const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const LANGS: Lang[] = ['fr', 'de', 'it', 'en'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** An id made from a name: lower case, no accents, dashes ("Lausanne HQ" -> "lausanne-hq"). */
export function slugOf(s: string, fallback = 'item'): string {
  return (
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || fallback
  );
}

/** A desk-chosen id: a slug, not taken. Null = fine. */
export function idProblem(id: string, taken: (id: string) => boolean): string | null {
  if (!SLUG.test(id)) return `id "${id}" must be lower case letters, digits and dashes`;
  if (taken(id)) return `id "${id}" is already used`;
  return null;
}

/** The id for a new thing: the desk's when given (checked by the caller), else the name's slug made unique. */
export function newId(name: string, taken: (id: string) => boolean, fallback: string): string {
  const base = slugOf(name, fallback);
  let id = base;
  for (let i = 2; taken(id); i++) id = `${base}-${i}`;
  return id;
}

/** Every value of a configuration with nothing chosen yet: the tool defaults, no exclusion zone, no HR mapping. */
export function defaultCompanyConfig(timezone: string = TOOL_DEFAULTS.timezone): CompanyConfig {
  return { ...defaultConfig(timezone), slotTypes: DEFAULT_SLOT_TYPES.map((s) => ({ ...s, label: { ...s.label } })) };
}

/** An empty company to onboard: a name, one language (B2: the desk's, French when not given), the tool's default configuration. */
export function blankCompany(name: string, id: string, lang: Lang = 'fr'): Company {
  return { id, name, legalEntities: [name], fiscalYearStartMonth: 1, currency: 'CHF', languages: [LANGS.includes(lang) ? lang : 'fr'], timezone: TOOL_DEFAULTS.timezone, config: defaultCompanyConfig() };
}

/** Problems with PUT /api/company; empty = fine. */
export function profileProblems(b: CompanyProfileBody | undefined): string[] {
  if (!b || typeof b !== 'object') return ['A company profile is required'];
  const out: string[] = [];
  if (typeof b.name !== 'string' || !b.name.trim()) out.push('name is required');
  if (!Array.isArray(b.legalEntities) || b.legalEntities.some((x) => typeof x !== 'string' || !x.trim())) out.push('legalEntities is a list of names');
  if (!Number.isInteger(b.fiscalYearStartMonth) || b.fiscalYearStartMonth < 1 || b.fiscalYearStartMonth > 12) out.push('fiscalYearStartMonth is 1 to 12');
  if (!Array.isArray(b.languages) || b.languages.length === 0 || b.languages.some((l) => !LANGS.includes(l))) out.push(`languages names at least one of ${LANGS.join(', ')}`);
  return out;
}

/** The company with a new profile; its configuration and rules untouched. */
export function withProfile(c: Company, b: CompanyProfileBody): Company {
  return { ...c, name: b.name.trim(), legalEntities: b.legalEntities.map((x) => x.trim()).filter(Boolean), fiscalYearStartMonth: b.fiscalYearStartMonth, languages: [...new Set(b.languages)] };
}

const windowOk = (w: { from: string; to: string } | undefined) => !!w && TIME.test(w.from) && TIME.test(w.to) && w.from < w.to;

/** Problems with a site the desk sends; empty = fine. */
export function siteProblems(b: SiteInput | undefined): string[] {
  if (!b || typeof b !== 'object') return ['A site is required'];
  const out: string[] = [];
  if (typeof b.name !== 'string' || !b.name.trim()) out.push('name is required');
  if (typeof b.address !== 'string' || !b.address.trim()) out.push('address is required');
  const loc = b.location;
  if (!loc || !(Math.abs(loc.lat) <= 90) || !(Math.abs(loc.lon) <= 180) || (loc.lat === 0 && loc.lon === 0)) out.push('location needs lat and lon (pick the address)');
  if (!windowOk(b.openingHours)) out.push('openingHours needs from and to, HH:MM, from before to');
  if (!windowOk(b.arrivalWindow)) out.push('arrivalWindow needs from and to, HH:MM, from before to');
  if (b.helpLine !== undefined && b.helpLine !== null && (typeof b.helpLine !== 'object' || typeof b.helpLine.phone !== 'string' || !/^[+\d][\d\s().-]{3,24}$/.test(b.helpLine.phone.trim()) || (b.helpLine.hours !== undefined && (typeof b.helpLine.hours !== 'string' || b.helpLine.hours.length > 60)))) out.push('helpLine needs a phone number (digits, spaces, +) and hours of at most 60 characters');
  if (!Array.isArray(b.shifts)) out.push('shifts is a list (may be empty)');
  else {
    const ids = new Set<string>();
    for (const s of b.shifts) {
      if (!s?.id || ids.has(s.id)) out.push(`Each shift needs its own id (${s?.id ?? '?'})`);
      ids.add(s?.id);
      if (!s?.name?.fr) out.push(`Shift ${s?.id}: name.fr is required`);
      if (!TIME.test(s?.start ?? '') || !TIME.test(s?.end ?? '')) out.push(`Shift ${s?.id}: start and end are HH:MM`);
      if (!Array.isArray(s?.weekdays) || s.weekdays.length === 0 || s.weekdays.some((d) => !WEEKDAYS.includes(d))) out.push(`Shift ${s?.id}: weekdays names at least one of ${WEEKDAYS.join(', ')}`);
    }
  }
  return out;
}

/** A site as stored: the input's fields only. */
export function siteOf(b: SiteInput, id: string): Site {
  return {
    id,
    name: b.name.trim(),
    address: b.address.trim(),
    location: { lat: b.location.lat, lon: b.location.lon },
    openingHours: { ...b.openingHours },
    arrivalWindow: { ...b.arrivalWindow },
    shifts: b.shifts.map((s) => ({ id: s.id, name: s.name, start: s.start, end: s.end, weekdays: [...s.weekdays] })),
    ...(b.helpLine?.phone?.trim() ? { helpLine: { phone: b.helpLine.phone.trim(), ...(b.helpLine.hours?.trim() ? { hours: b.helpLine.hours.trim() } : {}) } } : {}),
  };
}

const PERSONAL = Object.entries(RULE_FIELDS)
  .filter(([, f]) => f === 'personal')
  .map(([k]) => k);
const HR_SOURCES = ['upload', 'ldap', 'hrExport', 'none'];

/**
 * The configuration a PUT stores: the company's own values with the body's top-level keys over
 * them. Keys the body leaves out keep the company's value (or the tool default it never set), so
 * each wizard step sends only its own group.
 */
export function mergeConfig(company: Company, body: Partial<CompanyConfig>): CompanyConfig {
  const own = (company.config ?? companyConfigOf(company)) as CompanyConfig;
  const out = { ...own } as Record<string, unknown>;
  for (const [k, v] of Object.entries(body ?? {})) {
    if (v === undefined) continue;
    out[k] = v;
  }
  return out as unknown as CompanyConfig;
}

/** Problems with a configuration the desk saves (on top of `companyConfigProblems`); empty = fine. */
export function configProblemsFor(c: CompanyConfig, ctx: { sites: Pick<Site, 'id'>[]; carParks: Pick<CarPark, 'id'>[] }): string[] {
  const full = companyConfigOf({ id: '', name: '', legalEntities: [], fiscalYearStartMonth: 1, currency: 'CHF', languages: ['fr'], timezone: c?.timezone ?? TOOL_DEFAULTS.timezone, config: c });
  const out = companyConfigProblems(full);
  if (out.length) return out;
  try {
    new Intl.DateTimeFormat('en', { timeZone: full.timezone });
  } catch {
    out.push(`timezone "${full.timezone}" is not a time zone`);
  }
  if (full.workdays.some((d) => !WEEKDAYS.includes(d))) out.push(`workdays names days of ${WEEKDAYS.join(', ')}`);
  const slotIds = new Set<string>();
  for (const s of full.slotTypes) {
    if (!s?.id || slotIds.has(s.id)) out.push(`Each slot needs its own id (${s?.id ?? '?'})`);
    slotIds.add(s?.id);
    if (!TIME.test(s?.from ?? '') || !TIME.test(s?.to ?? '') || !(s.from < s.to)) out.push(`Slot ${s?.id}: from and to are HH:MM, from before to`);
    if (!s?.label?.fr) out.push(`Slot ${s?.id}: label.fr is required`);
  }
  for (const [k, m] of Object.entries(full.hrFields ?? {})) {
    if (!HR_FIELD_KEYS.includes(k as HrFieldKey)) out.push(`hrFields: ${k} is not an HR field`);
    else if (!m || !HR_SOURCES.includes(m.source)) out.push(`hrFields.${k}.source is one of ${HR_SOURCES.join(', ')}`);
    else if (m.source !== 'none' && !m.column?.trim()) out.push(`hrFields.${k}: name the column or attribute`);
  }
  if (full.trustedDeclarations.some((f) => !PERSONAL.includes(f))) out.push(`trustedDeclarations names declared fields only (${PERSONAL.join(', ')})`);
  if (!['hostCostCentre', 'free', 'notTracked'].includes(full.visitor?.billing)) out.push('visitor.billing is hostCostCentre, free or notTracked');
  if (!['hr', 'declaredProof', 'both'].includes(full.reducedMobility?.source)) out.push('reducedMobility.source is hr, declaredProof or both');
  if (!(full.releaseCredit?.chf >= 0)) out.push('releaseCredit.chf is 0 or more');
  if (!(full.acceptWithinDays >= 1)) out.push('acceptWithinDays is 1 or more');
  if (!(full.workingWeeksPerYear >= 1 && full.workingWeeksPerYear <= 52)) out.push('workingWeeksPerYear is 1 to 52');
  if (full.defaultSiteId && !ctx.sites.some((s) => s.id === full.defaultSiteId)) out.push(`defaultSiteId ${full.defaultSiteId} is not a site`);
  if (full.mainCarParkId && !ctx.carParks.some((s) => s.id === full.mainCarParkId)) out.push(`mainCarParkId ${full.mainCarParkId} is not a car park`);
  for (const [site] of Object.entries(full.holidayCalendar.bySite ?? {})) if (!ctx.sites.some((s) => s.id === site)) out.push(`holidayCalendar.bySite: ${site} is not a site`);
  return out;
}

/**
 * The company with a new configuration and the offers as the screens read them (C1 README: a
 * config change re-runs `offersWithConfig` and rewrites the stored offers in place, not as new
 * versions). The time zone is kept on the company too.
 */
export function applyConfig<O extends Offer>(company: Company, config: CompanyConfig, offers: readonly O[], policies: readonly RoundPolicy[] = []): { company: Company; offers: O[]; changedOffers: O[] } {
  const next: Company = { ...company, config, timezone: config.timezone || company.timezone };
  const full = companyConfigOf(next);
  const served = offersWithConfig(offers, full, policies);
  const changedOffers = served.filter((o, i) => JSON.stringify(o) !== JSON.stringify(offers[i]));
  return { company: next, offers: served, changedOffers };
}

/**
 * Problems with a tier policy; empty = fine. Pool ids must exist; purposes must be known.
 * B2 (Y16, R13): a tier may not test or rank by a field the company's HR data does not have
 * (`hiddenRuleFields`): the round would read nothing for everyone.
 */
export function policyProblems(p: RoundPolicy | undefined, pools: Pick<SpacePool, 'id'>[], hidden: ReadonlySet<string> = new Set()): string[] {
  if (!p || typeof p !== 'object') return ['A policy is required'];
  const out: string[] = [];
  if (!p.name?.fr) out.push('name.fr is required');
  if (!Array.isArray(p.tiers) || p.tiers.length === 0) return [...out, 'A policy needs at least one tier'];
  const ids = new Set<string>();
  const poolIds = new Set(pools.map((x) => x.id));
  for (const t of p.tiers) {
    if (!t?.id || ids.has(t.id)) out.push(`Each tier needs its own id (${t?.id ?? '?'})`);
    ids.add(t?.id);
    if (!t?.who || !Array.isArray(t.rankedBy)) out.push(`Tier ${t?.id}: who and rankedBy are required`);
    if (!Array.isArray(t?.poolIds)) out.push(`Tier ${t?.id}: poolIds is a list`);
    else for (const id of t.poolIds) if (!poolIds.has(id)) out.push(`Tier ${t.id}: pool ${id} does not exist`);
    if (t?.ifNotGranted !== 'nextTier' && t?.ifNotGranted !== 'waitlist') out.push(`Tier ${t?.id}: ifNotGranted is nextTier or waitlist`);
    if (hidden.size && t?.who && Array.isArray(t.rankedBy))
      for (const f of new Set([...fieldsOf(t.who), ...rankFields(t.rankedBy)])) if (hidden.has(f)) out.push(`Tier ${t.id}: ${f} is not in your HR data (Company configuration, HR data)`);
  }
  if (!Array.isArray(p.waitlistRankedBy)) out.push('waitlistRankedBy is a list');
  if (!Number.isInteger(p.lotterySeed)) out.push('lotterySeed is a whole number');
  // 10 Dec: what decides a round sits on its policy.
  if (p.kind !== undefined && p.kind !== 'yearly' && p.kind !== 'daily') out.push('kind is yearly or daily');
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (p.runsAt !== undefined && !time.test(p.runsAt)) out.push('runsAt must be HH:MM');
  if (p.leftoversUntil !== undefined && !time.test(p.leftoversUntil)) out.push('leftoversUntil must be HH:MM');
  if (p.acceptWithinDays !== undefined && !(Number.isInteger(p.acceptWithinDays) && p.acceptWithinDays >= 1)) out.push('acceptWithinDays is a whole number, 1 or more');
  if (p.tieBreak !== undefined && p.tieBreak !== 'lottery' && p.tieBreak !== 'seniority') out.push('tieBreak is lottery or seniority');
  return out;
}

/**
 * A policy saved (10 Dec): rounds not published yet that still decide like the policy did before
 * follow it; a round whose tiers the desk changed by hand keeps them (it can save them to the policy).
 */
export function roundsAfterPolicySave(rounds: readonly Round[], before: RoundPolicy | undefined, p: RoundPolicy): Round[] {
  return rounds.filter((r) => r.policy.id === p.id && r.status !== 'published' && (!before || samePolicy(r.policy, before))).map((r) => policyIntoRound(r, p));
}

/** A policy saved into a round not published yet: the round keeps its own lottery seed (daily rounds draw their own). */
export function policyIntoRound(round: Round, p: RoundPolicy): Round {
  return { ...round, policy: { ...p, lotterySeed: round.kind === 'daily' ? round.policy.lotterySeed : p.lotterySeed } };
}

/** Problems with the exclusivity groups; empty = fine. */
export function groupProblems(groups: ExclusivityGroup[] | undefined, offers: Pick<Offer, 'id'>[]): string[] {
  if (!Array.isArray(groups)) return ['A list of groups is required'];
  const out: string[] = [];
  const ids = new Set<string>();
  const known = new Set(offers.map((o) => o.id));
  for (const g of groups) {
    if (!g?.id || ids.has(g.id)) out.push(`Each group needs its own id (${g?.id ?? '?'})`);
    ids.add(g?.id);
    // U9: a name in any of the company's languages (it was French only).
    if (!g?.name || !Object.values(g.name).some((x) => typeof x === 'string' && x.trim())) out.push(`Group ${g?.id}: a name is required`);
    if (g?.rule !== 'oneOf' && g?.rule !== 'notSameMonth') out.push(`Group ${g?.id}: rule is oneOf or notSameMonth`);
    if (!Array.isArray(g?.offerIds) || g.offerIds.length < 2) out.push(`Group ${g?.id}: name two offers or more`);
    else for (const o of g.offerIds) if (!known.has(o)) out.push(`Group ${g.id}: offer ${o} does not exist`);
  }
  return out;
}

// --- Review -----------------------------------------------------------------------------------

/** What the review reads: the company's setup and lists, and counts of staff. */
export interface OnboardingInput {
  company: Company;
  sites: Site[];
  carParks: CarPark[];
  pools: SpacePool[];
  offers: Offer[];
  exclusivityGroups: ExclusivityGroup[];
  roundPolicies: RoundPolicy[];
  rounds: (Pick<Round, 'id' | 'kind' | 'siteId' | 'carParkIds' | 'status' | 'policy'> & Partial<Pick<Round, 'closesAt' | 'name' | 'covers' | 'offerId'>>)[];
  employees: { siteId: string; geocoded: boolean }[];
  /** U9: the desk users (a desk users step), and the demo day (rounds whose dates are past). */
  deskUsers?: { role: string }[];
  today?: string;
}

/** Rule fields a condition or a ranking reads. */
function fieldsOf(c: Condition | null | undefined, out = new Set<string>()): Set<string> {
  if (!c) return out;
  if ('all' in c) c.all.forEach((x) => fieldsOf(x, out));
  else if ('any' in c) c.any.forEach((x) => fieldsOf(x, out));
  else if ('not' in c) fieldsOf(c.not, out);
  else out.add(c.field);
  return out;
}
const rankFields = (r: RankKey[] | undefined) => (r ?? []).map((k) => k.field);

const P = (level: OnboardingProblem['level'], key: string, text: string, params?: OnboardingProblem['params']): OnboardingProblem => ({ level, key, text, ...(params ? { params } : {}) });

/**
 * The review page: each step with what it holds and what to fix before going live. A step is
 * "todo" when nothing was entered yet, "fix" when something blocks, "check" when worth a look.
 */
export function onboardingReview(x: OnboardingInput): OnboardingView {
  const config = companyConfigOf(x.company);
  // Modules (14 Dec): a switched-off module has no step and no problem here (a travel-only company has no car park to add).
  const mods = modulesOf(x.company.config);
  const steps: OnboardingStep[] = [];
  const step = (id: OnboardingStepId, empty: boolean, counts: Record<string, number>, problems: OnboardingProblem[]) =>
    steps.push({ id, counts, problems, state: empty ? 'todo' : problems.some((p) => p.level === 'fix') ? 'fix' : problems.length ? 'check' : 'done' });
  const siteName = (id: string) => x.sites.find((s) => s.id === id)?.name ?? id;

  // Company
  {
    const p: OnboardingProblem[] = [];
    if (!x.company.name.trim()) p.push(P('fix', 'noName', 'The company has no name'));
    if (!x.company.legalEntities.length) p.push(P('check', 'noLegalEntity', 'No legal entity named: payroll exports have no employer'));
    step('company', !x.company.name.trim(), { languages: x.company.languages.length, legalEntities: x.company.legalEntities.length }, p);
  }
  // Sites
  {
    const p: OnboardingProblem[] = [];
    if (!x.sites.length) p.push(P('fix', 'noSite', 'Add at least one site'));
    for (const s of x.sites) {
      const canton = config.holidayCalendar.bySite?.[s.id] ?? config.holidayCalendar.canton;
      if (!canton) p.push(P('check', 'noCanton', `${s.name}: no canton, only federal holidays count`, { site: s.name }));
    }
    step('sites', !x.sites.length, { sites: x.sites.length, shifts: x.sites.reduce((a, s) => a + s.shifts.length, 0) }, p);
  }
  // Rules (company configuration)
  {
    const p: OnboardingProblem[] = [];
    for (const t of configProblemsFor(config, { sites: x.sites, carParks: x.carParks })) p.push(P('fix', 'config', t, { text: t }));
    if (!x.company.config) p.push(P('check', 'configNotSaved', 'Nothing saved yet: the tool defaults apply until you save the rules once'));
    if (mods.parking && config.exclusionZone.maxWalkMin === 0) p.push(P('check', 'noExclusionZone', 'No exclusion zone: people living next door can ask for a space'));
    const own = Object.keys(x.company.config ?? {}).length;
    step('rules', false, { set: own }, p);
  }
  // Car parks and pools: parking, or fleet (pool cars have their spaces in a car park; none needed).
  if (mods.parking || mods.fleet) {
    const p: OnboardingProblem[] = [];
    if (mods.parking && !x.carParks.length) p.push(P('fix', 'noCarPark', 'Add at least one car park'));
    for (const s of x.sites) if (mods.parking && x.carParks.length && !x.carParks.some((c) => c.siteId === s.id)) p.push(P('check', 'siteNoCarPark', `${s.name} has no car park`, { site: s.name }));
    for (const c of x.carParks) {
      const mine = x.pools.filter((q) => q.carParkId === c.id);
      const sum = mine.reduce((a, q) => a + q.spaces, 0);
      if (!mine.length) p.push(P('fix', 'noPools', `${c.name} has no pool: say which spaces are for what`, { carPark: c.name }));
      if (sum > c.totalSpaces) p.push(P('fix', 'poolsOver', `${c.name}: pools hold ${sum} spaces, more than its ${c.totalSpaces}`, { carPark: c.name, sum, total: c.totalSpaces }));
      // 10 Dec: accessible and EV spaces are features of the yearly, occasional and visitor pools, not pools of their own.
      for (const q of mods.parking ? mine.filter((q) => q.category === 'reducedMobility' || q.category === 'ev') : [])
        p.push(
          q.category === 'ev'
            ? P('check', 'evPool', `${c.name}: make the ${q.spaces} spaces of the EV pool EV charging spaces of the yearly, occasional or visitor pool`, { carPark: c.name, spaces: q.spaces })
            : P('check', 'rmPool', `${c.name}: make the ${q.spaces} spaces of the reduced mobility pool accessible spaces of the yearly, occasional or visitor pool`, { carPark: c.name, spaces: q.spaces }),
        );
    }
    if (config.mainCarParkId && !x.carParks.some((c) => c.id === config.mainCarParkId)) p.push(P('fix', 'mainCarPark', 'The main car park of the configuration does not exist'));
    step('carParks', mods.parking && !x.carParks.length, { carParks: x.carParks.length, pools: x.pools.length, spaces: x.carParks.reduce((a, c) => a + c.totalSpaces, 0) }, p);
  }
  // Slots (T6; per car park since 10 Dec): the slots the car parks sell, checked against their access hours.
  if (mods.parking) {
    const sold = withPlaceSlots(config, { carParks: x.carParks, sites: x.sites }).slotTypes;
    const p: OnboardingProblem[] = slotListProblems(sold, x.carParks).map((text) => P('fix', 'slot', text, { text }));
    step('slots', false, { slots: sold.length }, p);
  }
  // Offers
  if (mods.parking) {
    const p: OnboardingProblem[] = [];
    const active = x.offers.filter((o) => o.active);
    if (!active.length) p.push(P('fix', 'noOffer', 'No active offer: employees have nothing to ask for'));
    for (const o of x.offers) {
      const name = o.name.en ?? o.name.fr;
      for (const s of o.siteIds) if (!x.sites.some((y) => y.id === s)) p.push(P('fix', 'offerSite', `${name}: site ${s} does not exist`, { offer: name, id: s }));
      for (const c of o.carParkIds) if (!x.carParks.some((y) => y.id === c)) p.push(P('fix', 'offerCarPark', `${name}: car park ${c} does not exist`, { offer: name, id: c }));
      // Sites (10 Dec): a yearly-round offer is for one site; its car parks are at its sites.
      if (oneSiteOffer(o) && o.siteIds.length > 1) p.push(P('fix', 'offerOneSite', `${name}: decided by a yearly round, so for one site only (one offer per site)`, { offer: name }));
      for (const c of o.carParkIds) {
        const at = x.carParks.find((y) => y.id === c)?.siteId;
        if (at && !o.siteIds.includes(at)) p.push(P('fix', 'offerOtherSite', `${name}: car park ${c} is not at a site of the offer`, { offer: name, id: c }));
      }
      // U9: a subsidy or budget with no amount pays nothing.
      if (o.active && (o.type === 'ptSubsidy' || o.type === 'bikeSubsidy' || o.type === 'mobilityBudget') && !(o.subsidy?.fixedChf || o.subsidy?.pct || o.subsidy?.capChf)) p.push(P('fix', 'noAmount', `${name}: no amount`, { offer: name }));
      for (const id of new Set([o.roundPolicyId, ...Object.values(o.roundPolicyBySite ?? {})].filter((y): y is string => !!y)))
        if (o.active && o.process === 'tieredRound' && !x.roundPolicies.some((r) => r.id === id)) p.push(P('fix', 'offerPolicy', `${name}: its tier policy ${id} does not exist`, { offer: name, id }));
      // 10 Dec: rounds are made by themselves once the offer names its policy.
      if (o.active && o.process === 'tieredRound' && o.type !== 'occasional' && !o.roundPolicyId) p.push(P('fix', 'offerNoPolicy', `${name}: no tier policy, so no round is made`, { offer: name }));
      // B2 (Y15, S16): a day offer decided by a daily round needs a daily tier policy, or no day is ever decided.
      if (o.active && o.process === 'tieredRound' && o.type === 'occasional' && !o.roundPolicyId && !dailyPolicyOf({ offers: x.offers, policies: x.roundPolicies, carParks: x.carParks }))
        p.push(P('fix', 'offerNoDaily', `${name}: round by tiers but no daily tier policy, so day asks are never decided`, { offer: name }));
      // B2: a parking offer with no car park cannot give a space.
      if (o.active && SPACE_TYPES.includes(o.type) && !o.carParkIds.length) p.push(P('fix', 'offerNoParks', `${name}: no car park ticked, so no space can be given`, { offer: name }));
      // B2 (S7): a yearly round with no dates of its own runs after the year started.
      if (o.active && o.process === 'tieredRound' && o.type !== 'occasional' && (!o.calendar.opensOn || !o.calendar.closesOn || !o.calendar.runsOn))
        p.push(P('check', 'offerNoDates', `${name}: no request or round dates; the tool picks them and the round may run after the period starts`, { offer: name }));
      // B2 (S8): texts copied from another language, or missing, in the company's languages.
      const texts = textProblems(o, x.company.languages);
      // A missing description falls back to French: only a missing name is worth a line.
      for (const t of texts.filter((y) => (y.field === 'name' || y.kind === 'copied') && (y.field === 'name' || !texts.some((z) => z.field === 'name' && z.lang === y.lang && z.kind === y.kind))))
        p.push(
          t.kind === 'copied'
            ? P('check', 'textCopied', `${name}: the ${t.lang.toUpperCase()} ${t.field} is the ${t.from!.toUpperCase()} text: translate it`, { offer: name, lang: t.lang.toUpperCase(), from: t.from!.toUpperCase() })
            : P('check', 'textMissing', `${name}: no ${t.lang.toUpperCase()} ${t.field}`, { offer: name, lang: t.lang.toUpperCase() }),
        );
    }
    for (const t of groupProblems(x.exclusivityGroups, x.offers)) p.push(P('fix', 'group', t, { text: t }));
    if (active.length > 1 && !x.exclusivityGroups.length) p.push(P('check', 'noGroup', 'No exclusivity group: one person can hold a space and the PT subsidy'));
    step('offers', !x.offers.length, { offers: x.offers.length, active: active.length, groups: x.exclusivityGroups.length }, p);
  }
  // Tiers and the yearly round of each site
  if (mods.parking) {
    const p: OnboardingProblem[] = [];
    for (const pol of x.roundPolicies) for (const t of policyProblems(pol, x.pools).filter((y) => !y.includes('HR data'))) p.push(P('fix', 'policy', `${pol.name.en ?? pol.name.fr}: ${t}`, { policy: pol.name.en ?? pol.name.fr, text: t }));
    const yearlyOffer = x.offers.filter((o) => o.active && o.type === 'yearlyPermit' && o.process === 'tieredRound');
    for (const o of yearlyOffer)
      for (const s of o.siteIds) {
        const has = x.rounds.some((r) => r.kind === 'yearly' && (r.siteId === s || r.carParkIds.some((c) => x.carParks.find((y) => y.id === c)?.siteId === s)));
        if (!has && x.pools.some((q) => poolPurposeOf(q) === 'yearly' && x.carParks.find((c) => c.id === q.carParkId)?.siteId === s)) p.push(P('check', 'noYearlyRound', `${siteName(s)}: no yearly round yet`, { site: siteName(s) }));
      }
    const daily = x.offers.find((o) => o.active && o.type === 'occasional' && o.process === 'tieredRound');
    if (daily && !dailyPolicyOf({ offers: x.offers, policies: x.roundPolicies, carParks: x.carParks })) p.push(P('fix', 'noDailyPolicy', 'The daily round has no tier policy'));
    // B2 (Y15, S7/S15/R6): a yearly round whose period does not start on the first day of the
    // company's year leaves the first days to nobody: requests for them fall to desk review.
    for (const r of x.rounds) {
      if (r.kind !== 'yearly' || r.status === 'published' || !r.covers) continue;
      const [, m, d] = r.covers.from.split('-').map(Number);
      if (d !== 1 || m !== x.company.fiscalYearStartMonth) {
        const round = r.name?.en ?? r.name?.fr ?? r.id;
        p.push(P('fix', 'roundStart', `${round}: covers from ${r.covers.from}, not the first day of the year: requests for the days before fall to desk review`, { round, date: r.covers.from }));
      }
    }
    // U9: a round still open whose closing date is past (made with last year's dates).
    if (x.today)
      for (const r of x.rounds)
        if (r.kind === 'yearly' && r.status === 'open' && r.closesAt && r.closesAt.slice(0, 10) < x.today) {
          const round = r.name?.en ?? r.name?.fr ?? r.id;
          p.push(P('fix', 'roundPast', `${round}: closes on ${r.closesAt.slice(0, 10)}, already past`, { round, date: r.closesAt.slice(0, 10) }));
        }
    step('tiers', !x.roundPolicies.length, { policies: x.roundPolicies.length, tiers: x.roundPolicies.reduce((a, r) => a + r.tiers.length, 0), rounds: x.rounds.filter((r) => r.kind === 'yearly').length }, p);
  }
  // HR mapping: fields the rules read must come from somewhere
  {
    const p: OnboardingProblem[] = [];
    const hidden = hiddenRuleFields(config);
    const used = new Map<RuleField, string>();
    for (const o of x.offers) for (const f of fieldsOf(o.eligibility)) used.set(f as RuleField, o.name.en ?? o.name.fr);
    for (const pol of x.roundPolicies) for (const t of pol.tiers) for (const f of [...fieldsOf(t.who), ...rankFields(t.rankedBy)]) used.set(f as RuleField, t.name.en ?? t.name.fr);
    for (const [f, where] of used) if (hidden.has(f)) p.push(P('fix', 'hiddenField', `${where} uses ${f}, which your HR data does not have`, { field: f, where }));
    if (mods.parking && config.reducedMobility.source !== 'declaredProof' && !config.hrFields.reducedMobility) p.push(P('fix', 'rmSource', 'Reduced mobility comes from HR, but no HR field is mapped to it'));
    const mapped = Object.values(config.hrFields).filter((m) => m && m.source !== 'none').length;
    step('hr', mapped === 0, { mapped }, p);
  }
  // Fleet and travel (F9): optional; the tool defaults apply until the company sets its own.
  if (mods.travelExpense || mods.fleet) {
    const travel = travelPolicyOf(config);
    const p: OnboardingProblem[] = travelPolicyProblems(travel).map((text) => P('fix', 'travel', text, { text }));
    const fleetPools = x.pools.filter((q) => poolPurposeOf(q) === 'fleet');
    // B2 (R10): the tool's travel policy applies until the company saves its own; it is a policy, not a gap.
    step('travel', false, { categories: travel.categories.length, fleetPools: fleetPools.length, fleetSpaces: fleetPools.reduce((a, q) => a + q.spaces, 0) }, p);
  }
  // Desk users (U9): someone must run the desk.
  {
    const p: OnboardingProblem[] = [];
    const users = x.deskUsers ?? [];
    if (x.deskUsers && !users.some((u) => u.role === 'mobilityManager')) p.push(P('fix', 'noManager', 'No mobility manager: nobody can change the setup'));
    if (x.deskUsers && !users.some((u) => u.role === 'hr')) p.push(P('check', 'noHr', 'No HR user: nobody can close the payroll month'));
    step('users', false, { users: users.length }, p);
  }
  // Staff
  {
    const p: OnboardingProblem[] = [];
    const n = x.employees.length;
    if (!n) p.push(P('fix', 'noStaff', 'Upload the staff list'));
    for (const s of x.sites) if (n && !x.employees.some((e) => e.siteId === s.id)) p.push(P('check', 'siteNoStaff', `Nobody works at ${s.name}`, { site: s.name }));
    const unknown = x.employees.filter((e) => !x.sites.some((s) => s.id === e.siteId)).length;
    if (unknown) p.push(P('fix', 'staffSite', `${unknown} people at a site that does not exist`, { n: unknown }));
    const queue = x.employees.filter((e) => !e.geocoded).length;
    if (queue) p.push(P('check', 'geocodeQueue', `${queue} addresses to place by hand (Employees, fix queue)`, { n: queue }));
    step('employees', !n, { employees: n, toPlace: queue }, p);
  }
  return { companyName: x.company.name, steps, ready: steps.every((s) => s.state !== 'fix' && s.state !== 'todo') };
}
