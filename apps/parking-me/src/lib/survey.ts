/**
 * E6 commute survey and week check, without React (SV2, SV3): the draft built from the tool's
 * pre-fill (HR days, grants, crews, releases, the last answer), the three steps and the bodies sent.
 * Only the week (and the car when a day is by car) is needed; every view can be skipped.
 */
import type { SurveyBody, SurveyView, WeekCheckBody, WeekCheckView } from '@pareto/parking/contract';
import type { MainMode, SurveyContact, SurveyLever, SurveyQuestion } from '@pareto/parking';

export const WORK_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** The modes of a day, most common first. */
export const DAY_MODES: MainMode[] = ['carAlone', 'pt', 'carpool', 'parkRail', 'ebike', 'bike', 'walk', 'motorbike', 'telework', 'off'];
/** Modes for the winter months (not "off" or home office). */
export const WINTER_MODES: MainMode[] = ['carAlone', 'pt', 'carpool', 'parkRail', 'ebike', 'bike', 'walk', 'motorbike'];

export const BARRIERS = ['time', 'children', 'schedule', 'comfort', 'cost', 'health', 'weather', 'safety', 'other'] as const;
export const FUELS = ['petrol', 'diesel', 'hybrid', 'electric'] as const;
export const STEPS = 3;

type Prefill = SurveyView['prefill'];
type Source = NonNullable<Prefill['week'][Day]>['source'];

export interface WeekDraft {
  /** Days shown: Monday to Friday, and a weekend day when the person works it. */
  days: Day[];
  week: Partial<Record<Day, MainMode>>;
  /** Where each pre-filled day came from, until the person changes it. */
  source: Partial<Record<Day, Source>>;
  car: { fuel: (typeof FUELS)[number]; occupants: number } | null;
  winter: { mode: MainMode; months: number } | null;
}

export interface SurveyDraft extends WeekDraft {
  willingness: Partial<Record<string, 'yes' | 'maybe' | 'no'>>;
  contact: SurveyContact[];
  known: string[];
  satisfaction: 1 | 2 | 3 | 4 | 5 | null;
  barrier: string | null;
  barrierText: string;
  company: Record<string, number[] | number | string>;
}

const key = (alt: MainMode, lever: SurveyLever) => `${alt}|${lever}`;
export const willingKey = key;

/** The week as the tool knows it, ready to confirm or change. */
export function weekDraftFrom(p: Prefill): WeekDraft {
  const days: Day[] = [...WORK_WEEK, ...(['sat', 'sun'] as const).filter((d) => p.days.includes(d))];
  const week: WeekDraft['week'] = {};
  const source: WeekDraft['source'] = {};
  for (const d of days) {
    const x = p.week[d];
    week[d] = x?.main ?? 'off';
    if (x) source[d] = x.source;
  }
  const fuel = p.car?.fuel && (FUELS as readonly string[]).includes(p.car.fuel) ? p.car.fuel : null;
  return { days, week, source, car: fuel ? { fuel, occupants: p.car?.occupants ?? 1 } : null, winter: p.winter ?? null };
}

/** A saved answer back into the form, else the pre-fill. */
export function draftFrom(view: Pick<SurveyView, 'answer' | 'prefill'>): SurveyDraft {
  const a = view.answer;
  const base = weekDraftFrom(view.prefill);
  return {
    ...base,
    willingness: Object.fromEntries((a?.willingness ?? []).map((w) => [key(w.alternative, w.lever), w.answer])),
    contact: a?.contact ?? [],
    known: a?.known ?? [],
    satisfaction: a?.satisfaction ?? null,
    barrier: a?.mainBarrier?.choice ?? null,
    barrierText: a?.mainBarrier?.text ?? '',
    company: a?.company ?? {},
  };
}

/** One day changed (its pre-fill source no longer applies). */
export function setDay<D extends WeekDraft>(d: D, day: Day, mode: MainMode): D {
  const source = { ...d.source };
  delete source[day];
  return { ...d, week: { ...d.week, [day]: mode }, source };
}

/** "Same every day": the first working day's mode on every working day (days off stay off). */
export function sameEveryDay<D extends WeekDraft>(d: D): D {
  const first = d.days.map((x) => d.week[x]).find((m) => m && m !== 'off' && m !== 'telework');
  if (!first) return d;
  let out = d;
  for (const day of d.days) if (d.week[day] !== 'off' && d.week[day] !== 'telework') out = setDay(out, day, first);
  return out;
}

export const drives = (d: WeekDraft) => d.days.some((w) => d.week[w] === 'carAlone' || d.week[w] === 'carpool' || d.week[w] === 'parkRail');

/** The levers asked per alternative: at most three, the ones that fit the mode. */
export function leversFor(alt: MainMode, levers: SurveyView['levers']): SurveyView['levers'] {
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

/** The company questions for this week (a car-day question only with a car day, a PT one with a PT day). */
export function questionsFor(d: WeekDraft, questions: SurveyQuestion[]): SurveyQuestion[] {
  const modes = d.days.map((x) => d.week[x]);
  return questions.filter((q) => q.ask !== 'carDay' && q.ask !== 'ptDay' ? true : q.ask === 'carDay' ? drives(d) : modes.some((m) => m === 'pt' || m === 'parkRail'));
}

/** Steps: 1 week (the car needed when a day is by car), 2 would you change, 3 views. Only step 1 can block. */
export function stepDone(step: number, d: WeekDraft): boolean {
  if (step === 1) return !drives(d) || !!d.car;
  return true;
}

function weekOf(d: WeekDraft): SurveyBody['week'] {
  return Object.fromEntries(d.days.map((w) => [w, { main: d.week[w] ?? 'off' }]));
}

export function weekCheckBody(d: WeekDraft): WeekCheckBody {
  return { week: weekOf(d), ...(drives(d) && d.car ? { car: d.car } : {}), ...(d.winter ? { winter: d.winter } : {}) };
}

export function surveyBody(d: SurveyDraft, view: Pick<SurveyView, 'alternatives' | 'levers' | 'contacts' | 'questions'>): SurveyBody {
  const willingness: NonNullable<SurveyBody['willingness']> = [];
  for (const a of view.alternatives)
    for (const l of leversFor(a.mode, view.levers)) {
      const v = d.willingness[key(a.mode, l.id)];
      if (v) willingness.push({ alternative: a.mode, lever: l.id, answer: v });
    }
  const asked = new Set(questionsFor(d, view.questions).map((q) => q.id));
  const company = Object.fromEntries(Object.entries(d.company).filter(([id, v]) => asked.has(id) && v !== '' && !(Array.isArray(v) && !v.length)));
  const text = d.barrierText.trim();
  return {
    ...weekCheckBody(d),
    ...(d.satisfaction ? { satisfaction: d.satisfaction } : {}),
    willingness,
    ...(d.barrier ? { mainBarrier: { choice: d.barrier, ...(text ? { text } : {}) } } : {}),
    known: d.known,
    contact: d.contact.filter((c) => view.contacts.includes(c)),
    ...(Object.keys(company).length ? { company } : {}),
  };
}

/** The reason line of a week check asked after a change. */
export const weekCheckReasonKey = (v: WeekCheckView): string | null => (v.due ? `m.sv.wcWhy.${v.due.reason}` : null);
