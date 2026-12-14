/**
 * Survey work package (SV6, SV8): the desk's view of a campaign. Progress counts who answered by site
 * and department (never who did not: reminders are the tool's, Q5). Results add up the facts (week,
 * car, winter) and the views (satisfaction, barriers, willingness, measures known, company questions)
 * as totals only (Q4); free texts come without names, sorted, so the order says nothing either. The
 * only named lists are the people who asked to be contacted (O1, their own consent).
 */
import type { Employee, EmployeeId, Localized, MainMode, SiteId, SurveyAnswer, SurveyCampaign, SurveyContact, SurveyLever } from '../types.js';
import { surveyAudienceOf } from './campaign.js';
import { MAIN_MODES } from './answer.js';

export interface SurveyCount {
  staff: number;
  answered: number;
  pct: number;
}

export interface SurveyProgress extends SurveyCount {
  bySite: (SurveyCount & { siteId: SiteId })[];
  byDepartment: (SurveyCount & { department: string })[];
  /** Groups of at least 10 people under 30% answered while the survey is open (representativeness). */
  low: string[];
  /** Answers by day since opening (for the progress line). */
  byDay: { date: string; answered: number }[];
}

export interface SurveyResults {
  year: number;
  progress: SurveyProgress;
  /** Person-days by mode among those who answered (telework and days off included as their own rows). */
  week: { mode: MainMode; days: number; pct: number }[];
  /** The same for the previous year's answers, when there were some. */
  weekBefore?: { mode: MainMode; days: number; pct: number }[];
  winter: { people: number; byMode: { mode: MainMode; people: number }[] };
  car: { people: number; fuel: { fuel: string; people: number }[]; occupantsAvg: number | null };
  satisfaction: { people: number; avg: number | null; byScore: { score: number; people: number }[]; bySite: { siteId: SiteId; avg: number | null; people: number }[] };
  barriers: { choice: string; people: number }[];
  willingness: { alternative: MainMode; lever: SurveyLever; yes: number; maybe: number; no: number }[];
  known: { id: string; people: number; pct: number }[];
  /** People who asked to be contacted, by kind (their consent; the viewer role sees counts only). */
  contact: { kind: SurveyContact; rows: { employeeId: EmployeeId; name: string; siteId: SiteId }[] }[];
  questions: { id: string; text: Localized; kind: 'one' | 'many' | 'scale' | 'text'; people: number; choices?: { choice: Localized; people: number }[]; avg?: number | null; texts?: string[] }[];
  /** Free texts of the barrier question, unsigned and sorted. */
  comments: string[];
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, x) => a + x, 0) / xs.length) * 10) / 10 : null);

/** Answers that count for the yearly survey (a week check alone is not a survey answer). */
export const surveyAnswers = (answers: SurveyAnswer[], year: number) => answers.filter((a) => a.year === year && a.via !== 'weekCheck');

export function surveyProgress(c: SurveyCampaign, answers: SurveyAnswer[], employees: Pick<Employee, 'id' | 'siteId' | 'department' | 'employment'>[], open: boolean): SurveyProgress {
  const staff = surveyAudienceOf(c, employees);
  const did = new Set(surveyAnswers(answers, c.year).map((a) => a.employeeId));
  const count = <K extends string>(key: (e: (typeof staff)[number]) => K) => {
    const m = new Map<K, { staff: number; answered: number }>();
    for (const e of staff) {
      const k = key(e);
      const x = m.get(k) ?? { staff: 0, answered: 0 };
      x.staff++;
      if (did.has(e.id)) x.answered++;
      m.set(k, x);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, x]) => ({ k, ...x, pct: pct(x.answered, x.staff) }));
  };
  const bySite = count((e) => e.siteId).map(({ k, ...x }) => ({ siteId: k, ...x }));
  const byDepartment = count((e) => e.department).map(({ k, ...x }) => ({ department: k, ...x }));
  const answered = staff.filter((e) => did.has(e.id)).length;
  const days = new Map<string, number>();
  for (const a of surveyAnswers(answers, c.year)) if (staff.some((e) => e.id === a.employeeId)) days.set(a.submittedAt.slice(0, 10), (days.get(a.submittedAt.slice(0, 10)) ?? 0) + 1);
  let run = 0;
  const byDay = [...days.entries()].sort().map(([date, n]) => ({ date, answered: (run += n) }));
  const low = open ? [...bySite.filter((s) => s.staff >= 10 && s.pct < 30).map((s) => s.siteId), ...byDepartment.filter((s) => s.staff >= 10 && s.pct < 30).map((s) => s.department)] : [];
  return { staff: staff.length, answered, pct: pct(answered, staff.length), bySite, byDepartment, low, byDay };
}

function weekSplit(list: SurveyAnswer[]): { mode: MainMode; days: number; pct: number }[] {
  const m = new Map<MainMode, number>();
  for (const a of list) for (const d of Object.values(a.week)) if (d && d.main !== 'off') m.set(d.main, (m.get(d.main) ?? 0) + 1);
  const total = [...m.values()].reduce((a, x) => a + x, 0);
  return MAIN_MODES.filter((k) => m.get(k)).map((mode) => ({ mode, days: m.get(mode)!, pct: pct(m.get(mode)!, total) }));
}

export function surveyResults(
  c: SurveyCampaign,
  answers: SurveyAnswer[],
  employees: Pick<Employee, 'id' | 'siteId' | 'department' | 'employment' | 'firstName' | 'lastName'>[],
  open: boolean,
): SurveyResults {
  const staff = new Map(surveyAudienceOf(c, employees).map((e) => [e.id, e]));
  const list = surveyAnswers(answers, c.year).filter((a) => staff.has(a.employeeId));
  const before = surveyAnswers(answers, c.year - 1).filter((a) => staff.has(a.employeeId) || !employees.some((e) => e.id === a.employeeId));
  const sat = list.filter((a) => a.satisfaction).map((a) => ({ s: a.satisfaction!, site: staff.get(a.employeeId)!.siteId }));
  const sites = [...new Set([...staff.values()].map((e) => e.siteId))].sort();
  const tally = <K>(xs: K[]) => {
    const m = new Map<K, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const will = new Map<string, { alternative: MainMode; lever: SurveyLever; yes: number; maybe: number; no: number }>();
  for (const a of list)
    for (const w of a.willingness) {
      const k = `${w.alternative}|${w.lever}`;
      const x = will.get(k) ?? { alternative: w.alternative, lever: w.lever, yes: 0, maybe: 0, no: 0 };
      x[w.answer]++;
      will.set(k, x);
    }
  const knownAsked = list.filter((a) => a.known !== undefined);
  const kinds: SurveyContact[] = ['carpool', 'ptSubsidy', 'bikeSubsidy'];
  return {
    year: c.year,
    progress: surveyProgress(c, answers, employees, open),
    week: weekSplit(list),
    ...(before.length ? { weekBefore: weekSplit(before) } : {}),
    winter: { people: list.filter((a) => a.winter).length, byMode: tally(list.filter((a) => a.winter).map((a) => a.winter!.mode)).map(([mode, people]) => ({ mode, people })) },
    car: {
      people: list.filter((a) => a.car).length,
      fuel: tally(list.filter((a) => a.car).map((a) => a.car!.fuel)).map(([fuel, people]) => ({ fuel, people })),
      occupantsAvg: avg(list.filter((a) => a.car).map((a) => a.car!.occupants)),
    },
    satisfaction: {
      people: sat.length,
      avg: avg(sat.map((x) => x.s)),
      byScore: [1, 2, 3, 4, 5].map((score) => ({ score, people: sat.filter((x) => x.s === score).length })),
      bySite: sites.map((siteId) => ({ siteId, avg: avg(sat.filter((x) => x.site === siteId).map((x) => x.s)), people: sat.filter((x) => x.site === siteId).length })),
    },
    barriers: tally(list.filter((a) => a.mainBarrier).map((a) => a.mainBarrier!.choice)).map(([choice, people]) => ({ choice, people })),
    willingness: [...will.values()].sort((a, b) => b.yes + b.maybe - (a.yes + a.maybe)),
    known: tally(knownAsked.flatMap((a) => a.known!)).map(([id, people]) => ({ id, people, pct: pct(people, knownAsked.length) })),
    contact: kinds.map((kind) => ({
      kind,
      rows: list
        .filter((a) => a.contact?.includes(kind))
        .map((a) => staff.get(a.employeeId)!)
        .map((e) => ({ employeeId: e.id, name: `${e.firstName} ${e.lastName}`, siteId: e.siteId }))
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
    })),
    questions: c.questions.map((q) => {
      const given = list.map((a) => a.company?.[q.id]).filter((v) => v !== undefined);
      if (q.kind === 'scale') return { id: q.id, text: q.text, kind: q.kind, people: given.length, avg: avg(given as number[]) };
      if (q.kind === 'text') return { id: q.id, text: q.text, kind: q.kind, people: given.length, texts: (given as string[]).slice().sort() };
      return { id: q.id, text: q.text, kind: q.kind, people: given.length, choices: (q.choices ?? []).map((choice, i) => ({ choice, people: (given as number[][]).filter((v) => v.includes(i)).length })) };
    }),
    comments: list.map((a) => a.mainBarrier?.text).filter((t): t is string => !!t).sort(),
  };
}
