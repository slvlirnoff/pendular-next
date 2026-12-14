/**
 * Survey work package: the employee's survey screen and week check, built the same way by the API and
 * the fixture API from plain lists (`SurveyInput`).
 */
import type { CarpoolCrew, CompanyConfig, Employee, Grant, IsoDate, Localized, MainMode, Offer, Release, SurveyAnswer, SurveyCampaign, SurveyContact, SurveyQuestion, SurveyReward } from '../types.js';
import type { Weekday } from '@pareto/engine/types';
import type { CommuteRecord } from '../fixtures.js';
import { modulesOf } from '../config.js';
import { L } from '../engine/text.js';
import { surveyCampaignOf, inAudience, surveyStateOf, windowFor, type SurveyState } from './campaign.js';
import { contactsFor, latestAnswer, leversOf, measuresKnown, prefillWeek, questionsFor, weekCheckDue, weekCurrent, type LeverText, type WeekCheckReason, type WeekPrefill } from './answer.js';

/** What the employee survey screen shows (GET /api/me/survey). */
export interface SurveyView {
  year: number;
  /** `none`: no survey this year for this person; `notYet`: launched, opens later. */
  state: 'open' | 'closed' | 'none' | 'notYet';
  open: { from: IsoDate; to: IsoDate };
  answer: SurveyAnswer | null;
  /** Alternatives computed as realistic for this person, and why ("74 min for you, vs 26 by car"). */
  alternatives: { mode: MainMode; why: Localized }[];
  levers: LeverText[];
  /** T13: a joiner is invited from their arrival (the window stays open 30 days after their first day). */
  invitation?: { kind: 'joiner'; startsOn: IsoDate };
  /** The usual week as the tool knows it (SV1). */
  prefill: WeekPrefill;
  /** Company measures to tick "I knew" (C8). */
  measures: { id: string; text: Localized }[];
  /** Opt-ins offered (O1). */
  contacts: SurveyContact[];
  /** Company questions for this person (K1-K5). */
  questions: SurveyQuestion[];
  reward: SurveyReward;
}

/** The week check (GET /api/me/week-check). */
export interface WeekCheckView {
  prefill: WeekPrefill;
  /** When the week was last given or confirmed. */
  weekAt?: string;
  /** Given or confirmed in the last 12 months (a request that needs it can go ahead). */
  current: boolean;
  /** Asked after a change (Today card), else null. */
  due: { reason: WeekCheckReason; on: IsoDate } | null;
  /** Whether the yearly survey is open for the person now (the check then links to it). */
  surveyOpen: boolean;
}

export interface SurveyInput {
  employee: Employee;
  config: Pick<CompanyConfig, 'workdays' | 'modules' | 'surveyRequired'>;
  campaigns: SurveyCampaign[] | undefined;
  answers: SurveyAnswer[];
  grants: Grant[];
  offers: Offer[];
  crews: CarpoolCrew[];
  releases: Release[];
  commute: CommuteRecord | null | undefined;
  moves: { employeeId: string; effectiveOn: IsoDate; status: string }[];
  /** The last week-check news for the person (asked at most once a month). */
  askedOn?: IsoDate;
  today: IsoDate;
}

/** Realistic alternatives from the commute record (the same rule as the first survey, 9 Dec). */
export function alternativesOf(r: CommuteRecord | null | undefined): SurveyView['alternatives'] {
  const alt: SurveyView['alternatives'] = [];
  const car = r?.modes.car?.minutes;
  if (r?.modes.pt && r.modes.pt.minutes <= Math.max(60, (car ?? 0) * 2)) alt.push({ mode: 'pt', why: L(`Il vous faut ${r.modes.pt.minutes} min, contre ${car ?? '–'} en voiture`, `It takes ${r.modes.pt.minutes} min for you, vs ${car ?? '–'} by car`, `Sie brauchen ${r.modes.pt.minutes} Min., gegenüber ${car ?? '–'} mit dem Auto`, `Le servono ${r.modes.pt.minutes} min, contro ${car ?? '–'} in auto`) });
  if (r?.parkRail && r.modes.parkRail) alt.push({ mode: 'parkRail', why: L(`${r.modes.parkRail.minutes} min avec P+Rail à ${r.parkRail.station}`, `${r.modes.parkRail.minutes} min with P+Rail at ${r.parkRail.station}`, `${r.modes.parkRail.minutes} Min. mit P+Rail in ${r.parkRail.station}`, `${r.modes.parkRail.minutes} min con P+Rail a ${r.parkRail.station}`) });
  if (r?.modes.ebike && r.modes.ebike.minutes <= 45) alt.push({ mode: 'ebike', why: L(`${r.modes.ebike.minutes} min en vélo électrique`, `${r.modes.ebike.minutes} min by e-bike`, `${r.modes.ebike.minutes} Min. mit dem E-Bike`, `${r.modes.ebike.minutes} min in e-bike`) });
  if (r && r.segment === 'noAlternative') alt.push({ mode: 'carpool', why: L('Des collègues habitent sur votre trajet', 'Colleagues live along your way', 'Kolleginnen und Kollegen wohnen an Ihrem Weg', 'Dei colleghi abitano lungo il suo tragitto') });
  return alt;
}

function prefillOf(x: SurveyInput): WeekPrefill {
  return prefillWeek({
    employee: x.employee,
    workdays: x.config.workdays as Weekday[],
    answer: latestAnswer(x.answers, x.employee.id),
    grants: x.grants,
    offers: x.offers,
    crews: modulesOf(x.config).carpool ? x.crews : [],
    releases: x.releases,
    ...(x.commute?.segment ? { segment: x.commute.segment } : {}),
    today: x.today,
  });
}

export function surveyViewOf(x: SurveyInput): SurveyView {
  const year = Number(x.today.slice(0, 4));
  const c = surveyCampaignOf(x.campaigns, year);
  const modules = modulesOf(x.config);
  const e = x.employee;
  const st: SurveyState | 'none' = modules.survey ? surveyStateOf(c, x.today) : 'none';
  const w = c ? windowFor(c, e) : { from: `${year}-11-01`, to: `${year}-11-30` };
  const mine = !!c && inAudience(c, e);
  const state: SurveyView['state'] = !mine || st === 'none' || st === 'draft' ? 'none' : st === 'scheduled' ? 'notYet' : x.today < w.from ? 'notYet' : x.today > w.to ? 'closed' : 'open';
  const alternatives = alternativesOf(x.commute);
  const levers = leversOf(x.offers, c, modules);
  const answer = x.answers.find((a) => a.employeeId === e.id && a.year === year) ?? null;
  const prefill = prefillOf(x);
  return {
    year,
    state,
    open: { from: w.from, to: w.to },
    ...(w.joiner && state !== 'none' ? { invitation: { kind: 'joiner' as const, startsOn: w.joiner } } : {}),
    answer,
    alternatives,
    levers,
    prefill,
    measures: measuresKnown(x.offers, modules),
    contacts: contactsFor(
      alternatives.map((a) => a.mode),
      levers,
    ),
    questions: questionsFor(c, e.siteId, answer?.week ?? Object.fromEntries(Object.entries(prefill.week).map(([d, v]) => [d, { main: v!.main }]))),
    reward: c?.reward ?? { kind: 'none' },
  };
}

export function weekCheckViewOf(x: SurveyInput): WeekCheckView {
  const year = Number(x.today.slice(0, 4));
  const c = surveyCampaignOf(x.campaigns, year);
  const modules = modulesOf(x.config);
  const latest = x.answers.filter((a) => a.employeeId === x.employee.id).map((a) => a.weekAt ?? a.submittedAt).sort().pop();
  const w = c ? windowFor(c, x.employee) : null;
  return {
    prefill: prefillOf(x),
    ...(latest ? { weekAt: latest } : {}),
    current: weekCurrent(x.answers, x.employee.id, x.today),
    due: modules.survey ? weekCheckDue({ employee: x.employee, answers: x.answers, grants: x.grants, moves: x.moves, ...(x.askedOn ? { askedOn: x.askedOn } : {}), today: x.today }) : null,
    surveyOpen: !!c && modules.survey && surveyStateOf(c, x.today) === 'open' && inAudience(c, x.employee) && !!w && w.from <= x.today && x.today <= w.to,
  };
}
