/**
 * E6 survey, without React: the four steps, a first guess of the typical week, and the answer
 * sent once every step is filled.
 */
import type { SurveyBody, SurveyView } from '@pareto/parking/contract';
import type { MainMode, SurveyAnswer, SurveyLever } from '@pareto/parking';

export const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
export type Day = (typeof WEEK)[number];

/** The modes a day cycles through when tapped, most common first. */
export const DAY_MODES: MainMode[] = ['carAlone', 'pt', 'carpool', 'parkRail', 'ebike', 'bike', 'walk', 'motorbike', 'telework', 'off'];

export const BARRIERS = ['time', 'children', 'schedule', 'comfort', 'cost', 'health', 'weather', 'other'] as const;

export interface SurveyDraft {
  week: Record<Day, MainMode>;
  car: { fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; occupants: number } | null;
  satisfaction: 1 | 2 | 3 | 4 | 5 | null;
  willingness: Partial<Record<string, 'yes' | 'maybe' | 'no'>>;
  barrier: string | null;
  barrierText: string;
}

const key = (alt: MainMode, lever: SurveyLever) => `${alt}|${lever}`;

/** A saved answer back into the form, or a first guess: the car on every day for a permit holder, PT otherwise. */
export function draftFrom(a: SurveyAnswer | null, guess: MainMode): SurveyDraft {
  const week = Object.fromEntries(WEEK.map((d) => [d, a?.week[d]?.main ?? guess])) as Record<Day, MainMode>;
  return {
    week,
    car: a?.car ?? null,
    satisfaction: a?.satisfaction ?? null,
    willingness: Object.fromEntries((a?.willingness ?? []).map((w) => [key(w.alternative, w.lever), w.answer])),
    barrier: a?.mainBarrier?.choice ?? null,
    barrierText: a?.mainBarrier?.text ?? '',
  };
}

export const nextMode = (m: MainMode): MainMode => DAY_MODES[(DAY_MODES.indexOf(m) + 1) % DAY_MODES.length]!;

export const drives = (d: SurveyDraft) => WEEK.some((w) => d.week[w] === 'carAlone' || d.week[w] === 'carpool' || d.week[w] === 'parkRail');

/** The levers asked per alternative: at most three, the ones that fit the mode. */
export function leversFor(alt: MainMode, levers: SurveyView['levers']): SurveyView['levers'] {
  const fit: Record<string, SurveyLever[]> = {
    pt: ['ptSubsidy75', 'shuttle', 'flexibleStart', 'guaranteedRideHome'],
    ebike: ['bikeParking', 'guaranteedRideHome', 'flexibleStart'],
    bike: ['bikeParking', 'guaranteedRideHome', 'flexibleStart'],
    carpool: ['carpoolPartner', 'guaranteedRideHome', 'flexibleStart'],
    parkRail: ['ptSubsidy75', 'flexibleStart', 'guaranteedRideHome'],
  };
  const ids = fit[alt] ?? levers.map((l) => l.id);
  return levers.filter((l) => ids.includes(l.id as SurveyLever)).slice(0, 3);
}

export const willingKey = key;

/** Steps done: 1 week, 2 car (skipped when no car day), 3 alternatives, 4 satisfaction and barrier. */
export function stepDone(step: number, d: SurveyDraft, view: Pick<SurveyView, 'alternatives' | 'levers'>): boolean {
  if (step === 1) return true;
  if (step === 2) return !drives(d) || !!d.car;
  if (step === 3) return view.alternatives.every((a) => leversFor(a.mode, view.levers).every((l) => d.willingness[key(a.mode, l.id as SurveyLever)]));
  return d.satisfaction != null && d.barrier != null;
}

export function surveyBody(d: SurveyDraft, view: Pick<SurveyView, 'alternatives' | 'levers'>): SurveyBody {
  const willingness: SurveyBody['willingness'] = [];
  for (const a of view.alternatives)
    for (const l of leversFor(a.mode, view.levers)) {
      const v = d.willingness[key(a.mode, l.id as SurveyLever)];
      if (v) willingness.push({ alternative: a.mode, lever: l.id as SurveyLever, answer: v });
    }
  return {
    week: Object.fromEntries(WEEK.map((w) => [w, { main: d.week[w] }])),
    ...(drives(d) && d.car ? { car: d.car } : {}),
    satisfaction: d.satisfaction ?? 3,
    willingness,
    ...(d.barrier ? { mainBarrier: { choice: d.barrier, ...(d.barrierText.trim() ? { text: d.barrierText.trim() } : {}) } } : {}),
  };
}
