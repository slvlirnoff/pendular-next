/**
 * Survey work package (14 Dec 2026): what the survey asks one person and what it already knows.
 * Pre-fill (SV1): the usual week from work days, benefits held, crews and released days, the car from
 * registered vehicles. Levers: the company's own measures (live offers and the campaign's planned
 * measures), at most three per realistic alternative. The week check (SV3): one pre-filled screen,
 * required before some offers, asked after a change. Pure functions used by the API and the mock.
 */
import type { CarpoolCrew, Employee, Grant, IsoDate, IsoDateTime, Localized, MainMode, Offer, Release, SurveyAnswer, SurveyCampaign, SurveyContact, SurveyLever, SurveyQuestion, CompanyModules } from '../types.js';
import type { Weekday } from '@pareto/engine/types';
import { addDays } from '../engine/dates.js';
import { activeOn } from '../engine/common.js';
import { L } from '../engine/text.js';
import { fmtChf } from '../format.js';

export const SURVEY_WEEK: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as Weekday[];
export const MAIN_MODES: MainMode[] = ['carAlone', 'carpool', 'pt', 'parkRail', 'bike', 'ebike', 'walk', 'motorbike', 'telework', 'off'];
export const CAR_MODES: MainMode[] = ['carAlone', 'carpool', 'parkRail'];
export const BARRIERS = ['time', 'children', 'schedule', 'comfort', 'cost', 'health', 'weather', 'safety', 'other'] as const;
export const FUELS = ['petrol', 'diesel', 'hybrid', 'electric'] as const;

/** Where a pre-filled day comes from (the screen says "from your permit", "from your work days"). */
export type DaySource = 'answer' | 'hr' | 'permit' | 'crew' | 'ptSubsidy' | 'bikeSubsidy' | 'releases' | 'guess';

export interface WeekPrefill {
  /** The days the person works on (HR), Monday first; other company days read "not working". */
  days: Weekday[];
  week: Partial<Record<Weekday, { main: MainMode; second?: MainMode; source: DaySource }>>;
  car?: { fuel?: (typeof FUELS)[number]; occupants: number; plate?: string; source: 'vehicle' | 'answer' | 'crew' };
  winter?: SurveyAnswer['winter'];
}

export interface PrefillInput {
  employee: Pick<Employee, 'id' | 'workPattern' | 'vehicles'>;
  /** The company's working days. */
  workdays: Weekday[];
  /** The person's latest answer (any year), which the pre-fill starts from. */
  answer?: SurveyAnswer | null;
  grants: Grant[];
  offers: Pick<Offer, 'id' | 'type'>[];
  crews: CarpoolCrew[];
  releases: Pick<Release, 'employeeId' | 'date' | 'undoneAt'>[];
  /** From the commute record: the segment, for a first guess. */
  segment?: 'goodPt' | 'cycling' | 'noAlternative';
  today: IsoDate;
}

const weekdayOf = (d: IsoDate): Weekday => SURVEY_WEEK[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]!;

/** The usual week as Pendular already knows it, for the person to confirm or change (SV1). */
export function prefillWeek(x: PrefillInput): WeekPrefill {
  const own = x.employee.workPattern.weekdays.length ? x.employee.workPattern.weekdays : x.workdays;
  const company = x.workdays.length ? x.workdays : (['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[]);
  const days = SURVEY_WEEK.filter((d) => company.includes(d) || own.includes(d));
  const id = x.employee.id;
  const live = x.grants.filter((g) => g.employeeId === id && activeOn(g, x.today));
  const typeOf = new Map(x.offers.map((o) => [o.id, o.type]));
  const crew = x.crews.find((c) => c.status !== 'ended' && (c.driverId === id || c.passengers.some((p) => p.employeeId === id && p.state === 'confirmed')));
  // A benefit held decides the guess; otherwise the last answer; otherwise the commute's segment.
  let guess: { main: MainMode; source: DaySource } | null = null;
  if (crew) guess = { main: 'carpool', source: 'crew' };
  else if (live.some((g) => g.kind === 'permit' && g.crewRole !== 'passenger')) guess = { main: 'carAlone', source: 'permit' };
  else if (live.some((g) => typeOf.get(g.offerId) === 'ptSubsidy')) guess = { main: 'pt', source: 'ptSubsidy' };
  else if (live.some((g) => typeOf.get(g.offerId) === 'bikeSubsidy')) guess = { main: x.answer && Object.values(x.answer.week).some((d) => d?.main === 'ebike') ? 'ebike' : 'bike', source: 'bikeSubsidy' };
  // Released at least half of the last eight weeks on that weekday: the person is away that day.
  const since = addDays(x.today, -56);
  const released = new Map<Weekday, number>();
  for (const r of x.releases) if (r.employeeId === id && !r.undoneAt && r.date >= since && r.date < x.today) released.set(weekdayOf(r.date), (released.get(weekdayOf(r.date)) ?? 0) + 1);
  const week: WeekPrefill['week'] = {};
  for (const d of days) {
    const prev = x.answer?.week[d];
    if (!own.includes(d)) week[d] = { main: 'off', source: 'hr' };
    else if (guess?.source === 'permit' && (released.get(d) ?? 0) >= 4) week[d] = { main: prev?.main === 'off' ? 'off' : 'telework', source: 'releases' };
    else if (prev && (!guess || prev.main === 'telework' || prev.main === 'off' || prev.main === guess.main)) week[d] = { main: prev.main, ...(prev.second ? { second: prev.second } : {}), source: 'answer' };
    else if (guess) week[d] = { ...guess };
    else week[d] = { main: x.segment === 'goodPt' ? 'pt' : x.segment === 'cycling' ? 'ebike' : 'carAlone', source: 'guess' };
  }
  const usual = x.employee.vehicles?.find((v) => (v.kind === 'car' || v.kind === 'ev' || v.kind === 'phev') && !v.from);
  const occupants = crew ? 1 + crew.passengers.filter((p) => p.state === 'confirmed').length : (x.answer?.car?.occupants ?? 1);
  const fuel = usual?.kind === 'ev' ? 'electric' : usual?.kind === 'phev' ? 'hybrid' : x.answer?.car?.fuel;
  const car: WeekPrefill['car'] = usual || x.answer?.car || crew ? { ...(fuel ? { fuel } : {}), occupants, ...(usual ? { plate: usual.plate } : {}), source: crew ? 'crew' : usual ? 'vehicle' : 'answer' } : undefined;
  return { days, week, ...(car ? { car } : {}), ...(x.answer?.winter ? { winter: x.answer.winter } : {}) };
}

/** Whether a day of a week is a car day (the car questions follow). */
export const drivesOn = (week: SurveyAnswer['week']): boolean => Object.values(week).some((d) => !!d && (CAR_MODES.includes(d.main) || (d.second !== undefined && CAR_MODES.includes(d.second))));
const ptOn = (week: SurveyAnswer['week']): boolean => Object.values(week).some((d) => !!d && (d.main === 'pt' || d.main === 'parkRail' || d.second === 'pt'));

/** The week was given or confirmed in the last 12 months: a request that needs the week check can go ahead. */
export function weekCurrent(answers: Pick<SurveyAnswer, 'employeeId' | 'submittedAt' | 'weekAt' | 'week'>[], employeeId: string, today: IsoDate): boolean {
  const cut = addDays(today, -365);
  return answers.some((a) => a.employeeId === employeeId && Object.keys(a.week ?? {}).length > 0 && (a.weekAt ?? a.submittedAt).slice(0, 10) >= cut);
}

/** The latest answer of a person (highest year). */
export const latestAnswer = <A extends Pick<SurveyAnswer, 'employeeId' | 'year'>>(answers: A[], employeeId: string): A | null =>
  answers.filter((a) => a.employeeId === employeeId).sort((a, b) => b.year - a.year)[0] ?? null;

// --- levers and measures ---------------------------------------------------------------------

export interface LeverText {
  id: SurveyLever;
  text: Localized;
}

const PLANNED: Record<string, Localized> = {
  flexibleStart: L('je pouvais commencer 30 min plus tard', 'I could start 30 min later', 'ich 30 Min. später anfangen könnte', 'potessi iniziare 30 min più tardi'),
  bikeParking: L('il y avait un parking vélo sûr et des douches', 'there were secure bike parking and showers', 'es sichere Veloabstellplätze und Duschen gäbe', 'ci fossero parcheggi bici sicuri e docce'),
  shuttle: L('une navette partait de ma gare aux heures de travail', 'a shuttle ran from my station at working hours', 'ein Shuttle zu den Arbeitszeiten ab meinem Bahnhof führe', 'una navetta partisse dalla mia stazione agli orari di lavoro'),
  guaranteedRideHome: L('un retour garanti existait si je dois partir plus tôt ou plus tard', 'a guaranteed ride home existed when I must leave early or late', 'es eine garantierte Heimfahrt gäbe, wenn ich früher oder später gehen muss', 'esistesse un rientro garantito se devo partire prima o dopo'),
};

/**
 * The levers asked about (Q2 of the review: the company's own measures): its live PT and bike
 * subsidy offers with their real terms, carpool matching when the module runs, then the measures the
 * desk plans in the campaign.
 */
export function leversOf(offers: Pick<Offer, 'type' | 'active' | 'subsidy'>[], campaign: Pick<SurveyCampaign, 'measures'> | undefined, modules: Pick<CompanyModules, 'carpool'>): LeverText[] {
  const out: LeverText[] = [];
  const pt = offers.find((o) => o.active && o.type === 'ptSubsidy');
  if (pt?.subsidy?.pct) out.push({ id: 'ptSubsidy', text: L(`l’entreprise payait ${pt.subsidy.pct} % de mon abonnement`, `the company paid ${pt.subsidy.pct}% of my pass`, `die Firma ${pt.subsidy.pct} % meines Abos zahlte`, `l’azienda pagasse il ${pt.subsidy.pct}% del mio abbonamento`) });
  else if (pt?.subsidy?.fixedChf) out.push({ id: 'ptSubsidy', text: L(`l’entreprise payait ${fmtChf(pt.subsidy.fixedChf)} de mon abonnement`, `the company paid ${fmtChf(pt.subsidy.fixedChf)} of my pass`, `die Firma ${fmtChf(pt.subsidy.fixedChf)} meines Abos zahlte`, `l’azienda pagasse ${fmtChf(pt.subsidy.fixedChf)} del mio abbonamento`) });
  const bike = offers.find((o) => o.active && o.type === 'bikeSubsidy');
  if (bike) out.push({ id: 'bikeSubsidy', text: L('l’entreprise participait à l’achat d’un vélo', 'the company paid part of a bike', 'die Firma an ein Velo zahlte', 'l’azienda contribuisse all’acquisto di una bici') });
  if (modules.carpool && offers.some((o) => o.active && o.type === 'carpool')) out.push({ id: 'carpoolPartner', text: L('on me trouvait un partenaire de covoiturage', 'a carpool partner were found for me', 'sich ein Fahrgemeinschafts-Partner für mich fände', 'mi si trovasse un partner di car pooling') });
  for (const m of campaign?.measures ?? []) if (PLANNED[m]) out.push({ id: m as SurveyLever, text: PLANNED[m]! });
  return out;
}

/** The levers that fit one alternative, at most three (the old fixed `ptSubsidy75` still reads as a PT lever). */
export function leversForMode(alt: MainMode, levers: LeverText[]): LeverText[] {
  const fit: Partial<Record<MainMode, SurveyLever[]>> = {
    pt: ['ptSubsidy', 'ptSubsidy75', 'shuttle', 'flexibleStart', 'guaranteedRideHome'],
    parkRail: ['ptSubsidy', 'ptSubsidy75', 'flexibleStart', 'guaranteedRideHome'],
    ebike: ['bikeSubsidy', 'bikeParking', 'guaranteedRideHome', 'flexibleStart'],
    bike: ['bikeSubsidy', 'bikeParking', 'guaranteedRideHome', 'flexibleStart'],
    carpool: ['carpoolPartner', 'guaranteedRideHome', 'flexibleStart'],
  };
  const ids = fit[alt];
  const list = ids ? levers.filter((l) => ids.includes(l.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) : levers;
  return list.slice(0, 3);
}

/** The measures people are asked whether they know (C8): the live offers that are about the commute. */
export function measuresKnown(offers: Pick<Offer, 'id' | 'type' | 'active' | 'name'>[], modules: Pick<CompanyModules, 'carpool' | 'parking'>): { id: string; text: Localized }[] {
  const types = ['ptSubsidy', 'bikeSubsidy', 'carpool', 'occasional', 'release', 'mobilityBudget'] as const;
  const seen = new Set<string>();
  const out: { id: string; text: Localized }[] = [];
  for (const t of types) {
    if (t === 'carpool' && !modules.carpool) continue;
    if ((t === 'occasional' || t === 'release') && !modules.parking) continue;
    const o = offers.find((x) => x.active && x.type === t);
    if (!o || seen.has(t)) continue;
    seen.add(t);
    out.push({ id: t, text: o.name });
  }
  return out;
}

/** The opt-ins offered (O1): only where an alternative fits and the company has the offer. */
export function contactsFor(alternatives: MainMode[], levers: LeverText[]): SurveyContact[] {
  const out: SurveyContact[] = [];
  if (alternatives.includes('carpool') && levers.some((l) => l.id === 'carpoolPartner')) out.push('carpool');
  if ((alternatives.includes('pt') || alternatives.includes('parkRail')) && levers.some((l) => l.id === 'ptSubsidy')) out.push('ptSubsidy');
  if ((alternatives.includes('ebike') || alternatives.includes('bike')) && levers.some((l) => l.id === 'bikeSubsidy')) out.push('bikeSubsidy');
  return out;
}

/** The company questions one person sees, from their site and their week. */
export function questionsFor(c: Pick<SurveyCampaign, 'questions'> | undefined, siteId: string, week: SurveyAnswer['week']): SurveyQuestion[] {
  return (c?.questions ?? []).filter((q) => q.ask === 'all' || (q.ask === 'carDay' && drivesOn(week)) || (q.ask === 'ptDay' && ptOn(week)) || (typeof q.ask === 'object' && q.ask.siteId === siteId));
}

// --- reading what a person sends -------------------------------------------------------------

export class SurveyInputError extends Error {}
const bad = (m: string): never => {
  throw new SurveyInputError(m);
};

/** The usual week of a body: known weekdays, known modes. */
export function weekOf(raw: unknown): SurveyAnswer['week'] {
  if (!raw || typeof raw !== 'object') return bad('week is required');
  const week: SurveyAnswer['week'] = {};
  for (const [day, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!SURVEY_WEEK.includes(day as Weekday)) bad(`${day} is not a weekday (mon to sun)`);
    const t = v as { main?: unknown; second?: unknown } | null;
    if (typeof t?.main !== 'string' || !MAIN_MODES.includes(t.main as MainMode)) bad(`week.${day}.main is a mode`);
    const second = typeof t!.second === 'string' && MAIN_MODES.includes(t!.second as MainMode) && t!.second !== t!.main ? (t!.second as MainMode) : undefined;
    week[day as Weekday] = { main: t!.main as MainMode, ...(second ? { second } : {}) };
  }
  return week;
}

function carOf(raw: unknown): SurveyAnswer['car'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const c = raw as { fuel?: unknown; occupants?: unknown };
  if (!FUELS.includes(c.fuel as never) || !Number.isInteger(c.occupants) || (c.occupants as number) < 1 || (c.occupants as number) > 9) bad('car is { fuel, occupants 1 to 9 }');
  return { fuel: c.fuel as (typeof FUELS)[number], occupants: c.occupants as number };
}

function winterOf(raw: unknown): SurveyAnswer['winter'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const w = raw as { mode?: unknown; months?: unknown };
  if (!MAIN_MODES.includes(w.mode as MainMode) || w.mode === 'off' || !Number.isInteger(w.months) || (w.months as number) < 1 || (w.months as number) > 6) bad('winter is { mode, months 1 to 6 }');
  return { mode: w.mode as MainMode, months: w.months as number };
}

/** The facts of a week check (the usual week, the car, winter), kept on the year's answer. */
export function weekCheckAnswer(body: unknown, prev: SurveyAnswer | null, employeeId: string, year: number, now: IsoDateTime): SurveyAnswer {
  const b = (body ?? {}) as { week?: unknown; car?: unknown; winter?: unknown };
  const week = weekOf(b.week);
  const car = drivesOn(week) ? carOf(b.car) : undefined;
  const winter = winterOf(b.winter);
  const base: SurveyAnswer = prev && prev.year === year ? { ...prev } : { employeeId, year, submittedAt: now, willingness: [], via: 'weekCheck', week };
  delete base.car;
  delete base.winter;
  return { ...base, week, weekAt: now, ...(car ? { car } : {}), ...(winter ? { winter } : {}) };
}

/**
 * The yearly survey's answer from what the person sent. Views are never required (satisfaction,
 * barrier, company questions may be skipped); only known keys are kept, texts are cut to 1000 signs.
 */
export function surveyAnswerOf(body: unknown, ctx: { employeeId: string; year: number; now: IsoDateTime; prev: SurveyAnswer | null; questions: SurveyQuestion[]; levers: SurveyLever[]; contacts: SurveyContact[]; known: string[] }): SurveyAnswer {
  const b = (body ?? {}) as Record<string, unknown>;
  const week = weekOf(b.week);
  const car = drivesOn(week) ? carOf(b.car) : undefined;
  const winter = winterOf(b.winter);
  if (b.satisfaction !== undefined && b.satisfaction !== null && ![1, 2, 3, 4, 5].includes(b.satisfaction as number)) bad('satisfaction is 1 to 5');
  if (b.willingness !== undefined && !Array.isArray(b.willingness)) bad('willingness is a list');
  const willingness = ((b.willingness as unknown[]) ?? []).map((w) => {
    const x = w as { alternative?: unknown; lever?: unknown; answer?: unknown };
    if (!x || typeof x.alternative !== 'string' || typeof x.lever !== 'string' || !['yes', 'maybe', 'no'].includes(x.answer as string)) bad('each willingness has alternative, lever and answer (yes, maybe, no)');
    return { alternative: x.alternative as MainMode, lever: x.lever as SurveyLever, answer: x.answer as 'yes' | 'maybe' | 'no' };
  });
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 1000) : undefined);
  const mb = b.mainBarrier as { choice?: unknown; text?: unknown } | undefined;
  const barrier = mb && typeof mb.choice === 'string' ? { choice: mb.choice.slice(0, 100), ...(text(mb.text) ? { text: text(mb.text)! } : {}) } : undefined;
  const known = Array.isArray(b.known) ? [...new Set((b.known as unknown[]).filter((k): k is string => typeof k === 'string' && ctx.known.includes(k)))] : undefined;
  const contact = Array.isArray(b.contact) ? [...new Set((b.contact as unknown[]).filter((k): k is SurveyContact => ctx.contacts.includes(k as SurveyContact)))] : undefined;
  let company: SurveyAnswer['company'];
  if (b.company && typeof b.company === 'object') {
    company = {};
    for (const q of ctx.questions) {
      const v = (b.company as Record<string, unknown>)[q.id];
      if (v === undefined || v === null || v === '') continue;
      const n = q.choices?.length ?? 0;
      if (q.kind === 'one' && Number.isInteger(v) && (v as number) >= 0 && (v as number) < n) company[q.id] = [v as number];
      else if (q.kind === 'one' && Array.isArray(v) && v.length === 1 && Number.isInteger(v[0]) && v[0] >= 0 && v[0] < n) company[q.id] = [v[0]];
      else if (q.kind === 'many' && Array.isArray(v) && v.every((i) => Number.isInteger(i) && i >= 0 && i < n)) company[q.id] = [...new Set(v as number[])].sort();
      else if (q.kind === 'scale' && [1, 2, 3, 4, 5].includes(v as number)) company[q.id] = v as number;
      else if (q.kind === 'text' && text(v)) company[q.id] = text(v)!;
      else bad(`The answer to ${q.id} does not fit the question`);
    }
    if (!Object.keys(company).length) company = undefined;
  }
  const keep = ctx.prev && ctx.prev.year === ctx.year ? ctx.prev : null;
  return {
    employeeId: ctx.employeeId,
    year: ctx.year,
    submittedAt: keep && keep.via !== 'weekCheck' ? keep.submittedAt : ctx.now,
    via: 'survey',
    week,
    weekAt: ctx.now,
    willingness,
    ...(car ? { car } : {}),
    ...(winter ? { winter } : {}),
    ...(b.satisfaction ? { satisfaction: b.satisfaction as 1 | 2 | 3 | 4 | 5 } : {}),
    ...(barrier ? { mainBarrier: barrier } : {}),
    ...(known ? { known } : {}),
    ...(contact?.length ? { contact } : {}),
    ...(company ? { company } : {}),
  };
}

// --- week check after a change (SV3) ---------------------------------------------------------

export type WeekCheckReason = 'joiner' | 'move' | 'benefit' | 'workDays';

/**
 * Whether to ask "Is this still your usual week?" (Q8): four weeks after a first day, after an
 * approved move, after a commute benefit started or ended, after the work days changed; only when
 * that came after the week was last given, at most once a month.
 */
export function weekCheckDue(x: {
  employee: Pick<Employee, 'id' | 'employment'>;
  answers: Pick<SurveyAnswer, 'employeeId' | 'submittedAt' | 'weekAt'>[];
  grants: Pick<Grant, 'employeeId' | 'kind' | 'from' | 'to' | 'endedOn' | 'crewRole'>[];
  moves: { employeeId: string; effectiveOn: IsoDate; status: string }[];
  workDaysChangedOn?: IsoDate;
  /** The last time a week check was asked (news), to ask at most once a month. */
  askedOn?: IsoDate;
  today: IsoDate;
}): { reason: WeekCheckReason; on: IsoDate } | null {
  const id = x.employee.id;
  const last = x.answers.filter((a) => a.employeeId === id).map((a) => (a.weekAt ?? a.submittedAt).slice(0, 10)).sort().pop() ?? '';
  if (x.askedOn && x.askedOn > addDays(x.today, -30)) return null;
  if (last && last > addDays(x.today, -30)) return null;
  const events: { reason: WeekCheckReason; on: IsoDate }[] = [];
  if (x.employee.employment?.from) events.push({ reason: 'joiner', on: addDays(x.employee.employment.from, 28) });
  for (const m of x.moves) if (m.employeeId === id && m.status === 'approved') events.push({ reason: 'move', on: m.effectiveOn });
  // A benefit that starts or ends; a renewal (the same kind running on the day before, or the day after) is no change.
  const mine = x.grants.filter((g) => g.employeeId === id && ['permit', 'carpoolPermit', 'subsidy', 'budget'].includes(g.kind));
  const holds = (kind: string, d: IsoDate) => mine.some((g) => g.kind === kind && g.from <= d && d <= (g.endedOn ?? g.to));
  for (const g of mine) {
    if (!holds(g.kind, addDays(g.from, -1))) events.push({ reason: 'benefit', on: g.from });
    const end = g.endedOn ?? g.to;
    if (end < x.today && !holds(g.kind, addDays(end, 1))) events.push({ reason: 'benefit', on: addDays(end, 1) });
  }
  if (x.workDaysChangedOn) events.push({ reason: 'workDays', on: x.workDaysChangedOn });
  // Recent events only (the last 60 days), after the week was last given.
  const due = events.filter((e) => e.on <= x.today && e.on > addDays(x.today, -60) && e.on > last).sort((a, b) => (a.on < b.on ? 1 : -1));
  return due[0] ?? null;
}
