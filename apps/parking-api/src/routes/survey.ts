/**
 * Survey work package (14 Dec 2026): the employee's survey and week check (E6), the desk's Survey
 * screen (A21), and the daily survey job of the clock (opening news, reminders, closing). The rules
 * live in `@pareto/parking` (src/survey); the fixture API calls the same functions.
 */
import type { Employee, IsoDate, SurveyAnswer, SurveyCampaign } from '@pareto/parking/types';
import type { SurveyCampaignView, SurveysView } from '@pareto/parking/contract';
import {
  SURVEY_BANK,
  SURVEY_MEASURES,
  SurveyInputError,
  campaignProblems,
  defaultCampaign,
  drawWinners,
  inAudience,
  latestAnswer,
  leversOf,
  measuresKnown,
  modulesOf,
  nextReminder,
  questionsFor,
  surveyAnswerOf,
  surveyAnswers,
  surveyAudienceOf,
  surveyCampaignOf,
  surveyDue,
  surveyOpenNews,
  surveyProgress,
  surveyReminderNews,
  surveyResults,
  surveyStateOf,
  surveyViewOf,
  surveyWinnerNews,
  weekCheckAnswer,
  weekCheckNews,
  weekCheckViewOf,
  windowFor,
  type SurveyInput,
} from '@pareto/parking';
import { type Service, HttpError, badRequest, notFound } from '../service.js';
import type { Handlers } from './router.js';
import { notifyEmployee } from '../notify.js';

/** Everything the survey rules read about one person. */
export function surveyInput(svc: Service, e: Employee): SurveyInput {
  const today = svc.today();
  const asked = svc.db
    .by('notifications', 'employeeId', (n) => n.employeeId)
    .get(e.id)
    ?.filter((n) => n.kind === 'survey' && n.action?.kind === 'weekCheck')
    .map((n) => n.at.slice(0, 10))
    .sort()
    .pop();
  const of = <T>(m: Map<string, T[]>) => m.get(e.id) ?? [];
  return {
    employee: e,
    config: svc.config,
    campaigns: svc.db.meta.surveys,
    answers: of(svc.db.by('survey', 'employeeId', (a) => a.employeeId)),
    grants: of(svc.db.by('grants', 'employeeId', (g) => g.employeeId)),
    offers: svc.db.all('offers'),
    crews: svc.db.all('crews'),
    releases: of(svc.db.by('releases', 'employeeId', (r) => r.employeeId)),
    commute: svc.commuteOf(e),
    moves: of(svc.db.by('addressChanges', 'employeeId', (m) => m.employeeId)).filter((m) => m.kind !== 'correction'),
    ...(asked ? { askedOn: asked } : {}),
    today,
  };
}

const yearParam = (v: string | undefined): number => {
  const y = Number(v);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) badRequest('year is a year (2026)');
  return y;
};

const campaigns = (svc: Service): SurveyCampaign[] => svc.db.meta.surveys ?? [];
function saveCampaign(svc: Service, c: SurveyCampaign): void {
  svc.db.meta.surveys = [...campaigns(svc).filter((x) => x.year !== c.year), c].sort((a, b) => a.year - b.year);
  svc.db.touchMeta();
}

function campaignView(svc: Service, c: SurveyCampaign): SurveyCampaignView {
  const today = svc.today();
  const st = surveyStateOf(c, today);
  const state = st === 'none' ? 'draft' : st;
  const employees = svc.db.all('employees');
  const answers = svc.db.all('survey');
  const next = nextReminder(c, today);
  const answered = new Set(surveyAnswers(answers, c.year).map((a) => a.employeeId));
  return {
    campaign: c,
    state,
    progress: surveyProgress(c, answers, employees, state === 'open'),
    nextReminder: next ? { on: next, people: surveyAudienceOf(c, employees).filter((e) => !answered.has(e.id)).length } : null,
  };
}

function guarded<T>(f: () => T): T {
  try {
    return f();
  } catch (err) {
    if (err instanceof SurveyInputError) badRequest(err.message);
    throw err;
  }
}

/** The daily survey job (clock): opening news, the due reminder, closing; sends go to people who have not answered. */
export function surveyTick(svc: Service, force = false): void {
  if (!modulesOf(svc.config).survey) return;
  const today = svc.today();
  // Once a day (the clock moves many times a day in the demo), unless the desk just opened or closed one.
  if (!force && svc.db.meta.surveyTickOn === today) return;
  svc.db.meta.surveyTickOn = today;
  svc.db.touchMeta();
  for (const c of campaigns(svc)) {
    if (!c.launchedAt) continue;
    const due = surveyDue(c, today, svc.now);
    if (due.next === c) continue;
    saveCampaign(svc, due.next);
    if (!due.open && !due.reminder) continue;
    const answered = new Set(surveyAnswers(svc.db.all('survey'), c.year).map((a) => a.employeeId));
    for (const e of surveyAudienceOf(c, svc.db.all('employees'))) {
      if (answered.has(e.id) || (e.employment?.from && e.employment.from > today)) continue;
      const w = windowFor(c, e);
      if (w.to < today) continue;
      notifyEmployee(svc, due.open ? surveyOpenNews(e.id, c, w.to) : surveyReminderNews(e.id, c, w.to));
    }
  }
  weekChecksDue(svc);
}

/** SV3: a week check after a change (joiner after 4 weeks, move, benefit, work days), at most once a month per person. */
function weekChecksDue(svc: Service): void {
  for (const e of svc.db.all('employees')) {
    if (e.employment?.to && e.employment.to < svc.today()) continue;
    const v = weekCheckViewOf(surveyInput(svc, e));
    if (v.due && !v.surveyOpen) notifyEmployee(svc, weekCheckNews(e.id, v.due.reason));
  }
}

function surveysView(svc: Service): SurveysView {
  const year = Number(svc.today().slice(0, 4));
  const list = campaigns(svc);
  const draftYear = list.some((c) => c.year === year) ? year + 1 : year;
  const offers = svc.db.all('offers').filter((o) => o.active && ['yearlyPermit', 'monthlyPermit', 'occasional', 'carpool', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'motorbike'].includes(o.type));
  return {
    campaigns: list.map((c) => campaignView(svc, c)).reverse(),
    draft: defaultCampaign(draftYear, svc.now),
    bank: SURVEY_BANK,
    measures: SURVEY_MEASURES,
    offers: offers.map((o) => ({ offerId: o.id, name: o.name, type: o.type, requiresSurvey: !!o.requiresSurvey })),
    allOffers: !!svc.config.surveyRequired,
  };
}

export const surveyRoutes: Handlers = {
  'GET /api/me/survey': ({ svc, who }) => surveyViewOf(surveyInput(svc, svc.employeeOf(who))),

  'PUT /api/me/survey': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const today = svc.today();
    const year = Number(today.slice(0, 4));
    const c = surveyCampaignOf(campaigns(svc), year);
    const st = surveyStateOf(c, today);
    const w = c ? windowFor(c, e) : null;
    if (!c || st === 'draft' || !inAudience(c, e) || !w || today < w.from || today > w.to) {
      throw new HttpError(409, 'surveyClosed', w ? `The survey is open from ${w.from} to ${w.to}` : `No survey is open in ${year}`);
    }
    const input = surveyInput(svc, e);
    const view = surveyViewOf(input);
    const prev = svc.db.get('survey', `${e.id}@${year}`) ?? null;
    const a: SurveyAnswer = guarded(() =>
      surveyAnswerOf(body, {
        employeeId: e.id,
        year,
        now: svc.now,
        prev,
        questions: questionsFor(c, e.siteId, (body as { week?: SurveyAnswer['week'] } | undefined)?.week ?? {}),
        levers: leversOf(input.offers, c, modulesOf(svc.config)).map((l) => l.id),
        contacts: view.contacts,
        known: measuresKnown(input.offers, modulesOf(svc.config)).map((m) => m.id),
      }),
    );
    return svc.db.put('survey', a);
  },

  'GET /api/me/week-check': ({ svc, who }) => weekCheckViewOf(surveyInput(svc, svc.employeeOf(who))),

  'PUT /api/me/week-check': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const year = Number(svc.today().slice(0, 4));
    const prev = svc.db.get('survey', `${e.id}@${year}`) ?? null;
    return svc.db.put(
      'survey',
      guarded(() => weekCheckAnswer(body, prev, e.id, year, svc.now)),
    );
  },

  'GET /api/surveys': ({ svc, who }) => {
    svc.deskRead(who);
    return surveysView(svc);
  },

  'PUT /api/surveys/required': ({ svc, who, body }) => {
    svc.deskWrite(who, 'survey');
    if (!body || !Array.isArray(body.offerIds) || body.offerIds.some((x: unknown) => typeof x !== 'string')) badRequest('offerIds is a list of offer ids');
    const want = new Set(body.offerIds as string[]);
    for (const id of want) if (!svc.db.get('offers', id)) notFound(`offer ${id}`);
    // Changed in place, like the round policy: it decides future requests only (not a new offer version).
    for (const o of svc.db.all('offers')) {
      const on = want.has(o.id);
      if (!!o.requiresSurvey === on) continue;
      const { requiresSurvey: _, ...rest } = o;
      svc.db.put('offers', on ? { ...rest, requiresSurvey: true } : rest);
    }
    return { offerIds: [...want].sort() };
  },

  'PUT /api/surveys/:year': ({ svc, who, params, body }) => {
    svc.deskWrite(who, 'survey');
    const year = yearParam(params.year);
    const old = surveyCampaignOf(campaigns(svc), year);
    const today = svc.today();
    if (old && surveyStateOf(old, today) === 'closed') throw new HttpError(409, 'surveyClosed', 'This survey is closed');
    const base = old ?? defaultCampaign(year, svc.now);
    const b = (body ?? {}) as Record<string, unknown>;
    const next: SurveyCampaign = { ...base };
    for (const k of ['siteIds', 'opensOn', 'closesOn', 'reminders', 'reward', 'questions', 'measures', 'targetPct'] as const) if (b[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = b[k];
    if (Array.isArray(next.siteIds) && !next.siteIds.length) delete next.siteIds;
    // Once open, questions stay as they are (answers would no longer match them); dates and reminders may move.
    if (old?.launchedAt && surveyStateOf(old, today) === 'open' && JSON.stringify(old.questions) !== JSON.stringify(next.questions)) throw new HttpError(409, 'surveyOpen', 'Questions cannot change while the survey is open');
    const problems = campaignProblems(next, svc.db.meta.sites.map((s) => s.id));
    if (problems.length) badRequest(problems.join('; '));
    saveCampaign(svc, next);
    return campaignView(svc, next);
  },

  'POST /api/surveys/:year/launch': ({ svc, who, params }) => {
    svc.deskWrite(who, 'survey');
    const year = yearParam(params.year);
    const c = surveyCampaignOf(campaigns(svc), year) ?? notFound(`survey ${year}`);
    if (c.launchedAt) throw new HttpError(409, 'surveyLaunched', 'This survey is already open');
    if (c.closesOn < svc.today()) throw new HttpError(409, 'surveyClosed', 'This survey closes before today');
    const next = { ...c, launchedAt: svc.now };
    saveCampaign(svc, next);
    surveyTick(svc, true);
    return campaignView(svc, surveyCampaignOf(campaigns(svc), year)!);
  },

  'POST /api/surveys/:year/close': ({ svc, who, params }) => {
    svc.deskWrite(who, 'survey');
    const year = yearParam(params.year);
    const c = surveyCampaignOf(campaigns(svc), year) ?? notFound(`survey ${year}`);
    if (surveyStateOf(c, svc.today()) === 'closed') throw new HttpError(409, 'surveyClosed', 'This survey is closed');
    saveCampaign(svc, { ...c, ...(c.launchedAt ? {} : { launchedAt: svc.now }), closedAt: svc.now });
    surveyTick(svc, true);
    return campaignView(svc, surveyCampaignOf(campaigns(svc), year)!);
  },

  'POST /api/surveys/:year/draw': ({ svc, who, params }) => {
    svc.deskWrite(who, 'survey');
    const year = yearParam(params.year);
    const c = surveyCampaignOf(campaigns(svc), year) ?? notFound(`survey ${year}`);
    if (c.reward.kind !== 'draw') throw new HttpError(409, 'noDraw', 'This survey has no prize draw');
    if (surveyStateOf(c, svc.today()) !== 'closed') throw new HttpError(409, 'surveyOpen', 'Draw once the survey is closed');
    if (c.draw) throw new HttpError(409, 'drawn', 'The winners are already drawn');
    const seed = `${svc.db.meta.company.id ?? 'company'}-${year}-${svc.now}`;
    const winners = drawWinners(c, svc.db.all('survey'), seed);
    saveCampaign(svc, { ...c, draw: { at: svc.now, seed, winners } });
    for (const id of winners) notifyEmployee(svc, surveyWinnerNews(id, c));
    return campaignView(svc, surveyCampaignOf(campaigns(svc), year)!);
  },

  'GET /api/surveys/:year/results': ({ svc, who, params }) => {
    svc.deskRead(who);
    const year = yearParam(params.year);
    const c = surveyCampaignOf(campaigns(svc), year) ?? notFound(`survey ${year}`);
    return surveyResults(c, svc.db.all('survey'), svc.db.all('employees'), surveyStateOf(c, svc.today()) === 'open');
  },
};

/** For other routes: whether the person's usual week is current (the week check a request may need). */
export function weekIsCurrent(svc: Service, e: Employee, today: IsoDate): boolean {
  return weekCheckViewOf({ ...surveyInput(svc, e), today }).current;
}

export { latestAnswer };
