/**
 * Survey work package (Cyprien 14 Dec 2026, review page "Mobility survey review"): the yearly commute
 * survey the desk runs as a campaign. Pure functions over plain lists, used by the API and the fixture
 * API alike: the window a person sees, who the survey is for, what the tool sends on which day, the
 * prize draw, and the checks on what the desk saves.
 */
import type { Employee, EmployeeId, IsoDate, IsoDateTime, SiteId, SurveyAnswer, SurveyCampaign, SurveyMeasure, SurveyQuestion, SurveyReward } from '../types.js';
import { addDays } from '../engine/dates.js';
import { hash32, lotteryNumber } from '../engine/lottery.js';

/** At most this many company questions per survey (Q7). */
export const MAX_COMPANY_QUESTIONS = 5;
/** A joiner whose first day falls in or after the window answers until this many days after it. */
export const JOINER_SURVEY_DAYS = 30;
export const SURVEY_MEASURES: SurveyMeasure[] = ['flexibleStart', 'bikeParking', 'shuttle', 'guaranteedRideHome'];

/** Where a campaign stands on a day. */
export type SurveyState = 'draft' | 'scheduled' | 'open' | 'closed';

/**
 * A new campaign as the desk first sees it (Q6: four weeks from early November, outside school
 * holidays and before winter; reminders after 7 and 14 days and 3 days before closing; no reward).
 */
export function defaultCampaign(year: number, now: IsoDateTime): SurveyCampaign {
  return {
    year,
    opensOn: firstWeekday(`${year}-11-02`),
    closesOn: addDays(firstWeekday(`${year}-11-02`), 25),
    reminders: { afterDays: [7, 14], beforeCloseDays: 3 },
    reward: { kind: 'none' },
    questions: [],
    measures: [],
    targetPct: 60,
    createdAt: now,
  };
}

/** The Monday on or after a date. */
function firstWeekday(d: IsoDate): IsoDate {
  let x = d;
  for (let i = 0; i < 7; i++, x = addDays(x, 1)) if (new Date(`${x}T12:00:00Z`).getUTCDay() === 1) return x;
  return d;
}

export function surveyStateOf(c: SurveyCampaign | undefined | null, today: IsoDate): SurveyState | 'none' {
  if (!c) return 'none';
  if (!c.launchedAt) return 'draft';
  if (c.closedAt && c.closedAt.slice(0, 10) <= today) return 'closed';
  if (today < c.opensOn) return 'scheduled';
  if (today > c.closesOn) return 'closed';
  return 'open';
}

/** The campaign of a year, from the company's list. */
export const surveyCampaignOf = (list: SurveyCampaign[] | undefined, year: number): SurveyCampaign | undefined => list?.find((c) => c.year === year);

/** Who a campaign is for: staff of its sites, employed on the opening day or joining before it closes. */
export function inAudience(c: Pick<SurveyCampaign, 'siteIds' | 'opensOn' | 'closesOn'>, e: Pick<Employee, 'siteId' | 'employment'>): boolean {
  if (c.siteIds?.length && !c.siteIds.includes(e.siteId)) return false;
  if (e.employment?.to && e.employment.to < c.opensOn) return false;
  if (e.employment?.from && e.employment.from > c.closesOn) return false;
  return true;
}

export const surveyAudienceOf = <E extends Pick<Employee, 'id' | 'siteId' | 'employment'>>(c: SurveyCampaign, employees: E[]): E[] => employees.filter((e) => inAudience(c, e));

/**
 * The days one person can answer: the campaign's, or for a joiner whose first day comes after it
 * opens, until 30 days after their first day (never past an early close by the desk).
 */
export function windowFor(c: SurveyCampaign, e: Pick<Employee, 'employment'>): { from: IsoDate; to: IsoDate; joiner?: IsoDate } {
  const start = e.employment?.from;
  // Closed by the desk: closed from that day on (as surveyStateOf), so the last day to answer is the day before.
  const closed = c.closedAt ? addDays(c.closedAt.slice(0, 10), -1) : undefined;
  if (start && start > c.opensOn && start <= c.closesOn) {
    const late = addDays(start, JOINER_SURVEY_DAYS);
    const to = closed ? closed : late > c.closesOn ? late : c.closesOn;
    return { from: c.opensOn, to, joiner: start };
  }
  return { from: c.opensOn, to: closed && closed < c.closesOn ? closed : c.closesOn };
}

/** Whether one person may answer the yearly survey today. */
export function openFor(c: SurveyCampaign | undefined, e: Pick<Employee, 'siteId' | 'employment'>, today: IsoDate): boolean {
  if (!c?.launchedAt || !inAudience(c, e)) return false;
  const w = windowFor(c, e);
  return w.from <= today && today <= w.to;
}

/** Days the tool reminds people who have not answered, in order. */
export function reminderDays(c: Pick<SurveyCampaign, 'opensOn' | 'closesOn' | 'reminders'>): IsoDate[] {
  const days = c.reminders.afterDays.map((n) => addDays(c.opensOn, n));
  if (c.reminders.beforeCloseDays !== undefined) days.push(addDays(c.closesOn, -c.reminders.beforeCloseDays));
  return [...new Set(days.filter((d) => d > c.opensOn && d <= c.closesOn))].sort();
}

/** The next reminder still to send, if any. */
export function nextReminder(c: SurveyCampaign, today: IsoDate): IsoDate | null {
  if (surveyStateOf(c, today) === 'closed' || !c.launchedAt) return null;
  return reminderDays(c).find((d) => d >= today && !c.sent?.reminders.includes(d)) ?? null;
}

/**
 * What the tool sends today for a campaign (run once a day by the clock): the opening news on the
 * opening day (or the launch, if later), each reminder day not sent yet (to people who have not
 * answered; the desk never sees who), and the closing once. Returns the sends and the campaign
 * with what was sent recorded.
 */
export function surveyDue(c: SurveyCampaign, today: IsoDate, now: IsoDateTime): { open: boolean; reminder: IsoDate | null; close: boolean; next: SurveyCampaign } {
  const state = surveyStateOf(c, today);
  const sent = { reminders: [...(c.sent?.reminders ?? [])], ...(c.sent?.opened ? { opened: c.sent.opened } : {}), ...(c.sent?.closed ? { closed: c.sent.closed } : {}) };
  let open = false;
  let reminder: IsoDate | null = null;
  let close = false;
  if (state === 'open' && !sent.opened) {
    open = true;
    sent.opened = now;
  } else if (state === 'open') {
    // The latest reminder day that has come and was not sent (a clock jump sends one, not three).
    const due = reminderDays(c).filter((d) => d <= today && !sent.reminders.includes(d));
    if (due.length) {
      reminder = due[due.length - 1]!;
      sent.reminders.push(...due);
    }
  }
  if (state === 'closed' && c.launchedAt && !sent.closed) {
    close = true;
    sent.closed = now;
  }
  return { open, reminder, close, next: open || reminder || close ? { ...c, sent } : c };
}

/**
 * The prize draw (Q3): among everyone who answered the yearly survey's screens (a week check alone
 * does not count), a seeded draw so the same seed always picks the same people; the audit log keeps
 * the seed and the winners.
 */
export function drawWinners(c: SurveyCampaign, answers: Pick<SurveyAnswer, 'employeeId' | 'year' | 'via'>[], seed: string): EmployeeId[] {
  if (c.reward.kind !== 'draw') return [];
  const n = Math.max(0, c.reward.winners);
  const pool = [...new Set(answers.filter((a) => a.year === c.year && a.via !== 'weekCheck').map((a) => a.employeeId))];
  const s = hash32(seed);
  return pool
    .map((id) => ({ id, x: lotteryNumber(s, `survey-${c.year}`, id) }))
    .sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : 1))
    .slice(0, n)
    .map((w) => w.id);
}

/** Checks a campaign the desk saves; returns the problems in plain sentences (empty = fine). */
export function campaignProblems(c: SurveyCampaign, siteIds: SiteId[]): string[] {
  const out: string[] = [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(c.opensOn) || !iso.test(c.closesOn)) out.push('opensOn and closesOn are dates (yyyy-mm-dd)');
  else if (c.closesOn < c.opensOn) out.push('The survey closes before it opens');
  else if (c.opensOn.slice(0, 4) !== String(c.year)) out.push(`The ${c.year} survey opens in ${c.year}`);
  if (c.siteIds?.some((s) => !siteIds.includes(s))) out.push('Unknown site in siteIds');
  if (!Array.isArray(c.reminders?.afterDays) || c.reminders.afterDays.some((n) => !Number.isInteger(n) || n < 1 || n > 90)) out.push('Reminders are whole days after opening, 1 to 90');
  if (c.reminders?.beforeCloseDays !== undefined && (!Number.isInteger(c.reminders.beforeCloseDays) || c.reminders.beforeCloseDays < 0 || c.reminders.beforeCloseDays > 30)) out.push('The last reminder is 0 to 30 days before closing');
  if (!rewardOk(c.reward)) out.push('The reward is none, or a prize draw with a prize and 1 to 50 winners');
  if (!Array.isArray(c.measures) || c.measures.some((m) => !SURVEY_MEASURES.includes(m))) out.push(`Measures are among ${SURVEY_MEASURES.join(', ')}`);
  if (!Number.isFinite(c.targetPct) || c.targetPct < 1 || c.targetPct > 100) out.push('The target is 1 to 100 percent');
  if (!Array.isArray(c.questions)) out.push('questions is a list');
  else {
    if (c.questions.length > MAX_COMPANY_QUESTIONS) out.push(`At most ${MAX_COMPANY_QUESTIONS} company questions`);
    const ids = new Set<string>();
    for (const q of c.questions) {
      const p = questionProblem(q, siteIds);
      if (p) out.push(p);
      if (ids.has(q.id)) out.push(`Two questions have the id ${q.id}`);
      ids.add(q.id);
    }
  }
  return out;
}

function rewardOk(r: SurveyReward | undefined): boolean {
  if (!r) return false;
  if (r.kind === 'none') return true;
  if (r.kind === 'draw') return !!(r.prize?.en || r.prize?.fr) && Number.isInteger(r.winners) && r.winners >= 1 && r.winners <= 50;
  return false;
}

function questionProblem(q: SurveyQuestion, siteIds: SiteId[]): string | null {
  if (!q || typeof q.id !== 'string' || !q.id) return 'Each question has an id';
  if (!Object.values(q.text ?? {}).some((t) => typeof t === 'string' && t.trim())) return `Question ${q.id} has no text`;
  if (!['one', 'many', 'scale', 'text'].includes(q.kind)) return `Question ${q.id}: the answer is one, many, scale or text`;
  if ((q.kind === 'one' || q.kind === 'many') && (!q.choices || q.choices.length < 2 || q.choices.length > 8)) return `Question ${q.id} needs 2 to 8 choices`;
  const a = q.ask;
  if (!(a === 'all' || a === 'carDay' || a === 'ptDay' || (typeof a === 'object' && a && siteIds.includes(a.siteId)))) return `Question ${q.id}: ask everyone, carDay, ptDay or one site`;
  return null;
}
