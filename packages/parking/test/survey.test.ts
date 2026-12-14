/**
 * Commute survey (SV0-SV5): campaign windows and reminders, the seeded draw, the week check's
 * events, and answer checks.
 */
import { describe, expect, it } from 'vitest';
import {
  campaignProblems,
  defaultCampaign,
  drawWinners,
  surveyAnswerOf,
  surveyDue,
  surveyStateOf,
  weekCheckAnswer,
  weekCheckDue,
  windowFor,
  SurveyInputError,
} from '../src/survey/index.js';
import type { SurveyCampaign } from '../src/types.js';

const NOW = '2026-10-20T09:00:00+02:00';
const camp = (over: Partial<SurveyCampaign> = {}): SurveyCampaign => ({ ...defaultCampaign(2026, NOW), launchedAt: NOW, ...over });

describe('survey campaign', () => {
  it('opens on the first Monday of November for 4 weeks, with two reminders and one before close', () => {
    const c = defaultCampaign(2026, NOW);
    expect(c.opensOn).toBe('2026-11-02');
    expect(c.closesOn).toBe('2026-11-27');
    expect(surveyStateOf(c, '2026-11-10')).toBe('draft');
    expect(surveyStateOf(camp(), '2026-10-30')).toBe('scheduled');
    expect(surveyStateOf(camp(), '2026-11-10')).toBe('open');
    expect(surveyStateOf(camp(), '2026-11-28')).toBe('closed');
    expect(surveyStateOf(camp({ closedAt: '2026-11-12T10:00:00+01:00' }), '2026-11-13')).toBe('closed');
  });

  it('sends the opening, then one reminder per due day, even across a clock jump', () => {
    let c = camp();
    const first = surveyDue(c, '2026-11-02', '2026-11-02T07:00:00+01:00');
    expect(first.open).toBe(true);
    c = first.next;
    expect(surveyDue(c, '2026-11-03', '2026-11-03T07:00:00+01:00').reminder).toBeNull();
    // A jump over both reminder days sends one reminder.
    const jump = surveyDue(c, '2026-11-20', '2026-11-20T07:00:00+01:00');
    expect(jump.reminder).not.toBeNull();
    c = jump.next;
    expect(surveyDue(c, '2026-11-21', '2026-11-21T07:00:00+01:00').reminder).toBeNull();
    expect(surveyDue(c, '2026-11-24', '2026-11-24T07:00:00+01:00').reminder).not.toBeNull();
  });

  it('gives a joiner 30 days from their first day, unless the desk closed it', () => {
    const c = camp();
    expect(windowFor(c, { employment: { from: '2026-11-16' } })).toEqual({ from: '2026-11-02', to: '2026-12-16', joiner: '2026-11-16' });
    expect(windowFor(camp({ closedAt: '2026-11-20T12:00:00+01:00' }), { employment: { from: '2026-11-16' } }).to).toBe('2026-11-19');
    // Closed by the desk: from that day on no one answers (as surveyStateOf).
    expect(windowFor(c, {})).toEqual({ from: '2026-11-02', to: '2026-11-27' });
  });

  it('draws the same winners from the same seed, never week-check-only answers', () => {
    const c = camp({ reward: { kind: 'draw', prize: { fr: 'Bon', en: 'Voucher' }, winners: 2 } });
    const answers = ['E-1', 'E-2', 'E-3', 'E-4'].map((employeeId) => ({ employeeId, year: 2026, via: 'survey' as const }));
    answers.push({ employeeId: 'E-5', year: 2026, via: 'weekCheck' as never });
    const a = drawWinners(c, answers, 'seed-1');
    expect(a).toHaveLength(2);
    expect(drawWinners(c, answers, 'seed-1')).toEqual(a);
    expect(a).not.toContain('E-5');
  });

  it('checks dates, company questions and the reward', () => {
    expect(campaignProblems(camp(), ['lausanne-hq'])).toEqual([]);
    expect(campaignProblems(camp({ closesOn: '2026-10-01' }), ['lausanne-hq']).length).toBeGreaterThan(0);
    const q = { id: 'q', text: { fr: 'Q', en: 'Q' }, kind: 'one' as const, choices: [{ fr: 'a', en: 'a' }, { fr: 'b', en: 'b' }], ask: 'all' as const };
    expect(campaignProblems(camp({ questions: Array.from({ length: 6 }, (_, i) => ({ ...q, id: `q${i}` })) }), []).length).toBeGreaterThan(0);
    expect(campaignProblems(camp({ reward: { kind: 'credit', chf: 10 } }), []).length).toBeGreaterThan(0);
  });
});

describe('survey answers', () => {
  const ctx = { employeeId: 'E-1', year: 2026, now: '2026-11-10T12:00:00+01:00', prev: null, questions: [], levers: ['ptSubsidy' as const], contacts: ['ptSubsidy' as const], known: ['pt-subsidy'] };

  it('needs only the week; views are optional and unknown keys dropped', () => {
    const a = surveyAnswerOf({ week: { mon: { main: 'pt' } }, junk: 1, known: ['pt-subsidy', 'nope'], contact: ['ptSubsidy', 'carpool'] }, ctx);
    expect(a.week).toEqual({ mon: { main: 'pt' } });
    expect(a.satisfaction).toBeUndefined();
    expect(a.known).toEqual(['pt-subsidy']);
    expect(a.contact).toEqual(['ptSubsidy']);
    expect((a as unknown as Record<string, unknown>).junk).toBeUndefined();
    expect(() => surveyAnswerOf({ week: { mon: { main: 'car' } } }, ctx)).toThrow(SurveyInputError);
  });

  it('asks for the car only when a day is by car', () => {
    expect(() => surveyAnswerOf({ week: { mon: { main: 'carAlone' } }, car: { fuel: 'coal', occupants: 1 } }, ctx)).toThrow(SurveyInputError);
    expect(surveyAnswerOf({ week: { mon: { main: 'pt' } }, car: { fuel: 'coal', occupants: 1 } }, ctx).car).toBeUndefined();
  });

  it('a week check keeps the views of the year and stamps the week', () => {
    const prev = surveyAnswerOf({ week: { mon: { main: 'carAlone' } }, car: { fuel: 'petrol', occupants: 1 }, satisfaction: 4 }, ctx);
    const wc = weekCheckAnswer({ week: { mon: { main: 'pt' } } }, prev, 'E-1', 2026, '2027-01-05T08:00:00+01:00');
    expect(wc.satisfaction).toBe(4);
    expect(wc.car).toBeUndefined();
    expect(wc.weekAt).toBe('2027-01-05T08:00:00+01:00');
  });
});

describe('week check events (SV3)', () => {
  const base = { employee: { id: 'E-1' }, answers: [], grants: [], moves: [] };

  it('asks a joiner 4 weeks after the first day', () => {
    const employee = { id: 'E-1', employment: { from: '2027-01-18' } };
    expect(weekCheckDue({ ...base, employee, today: '2027-02-10' })).toBeNull();
    expect(weekCheckDue({ ...base, employee, today: '2027-02-16' })).toEqual({ reason: 'joiner', on: '2027-02-15' });
  });

  it('asks after an approved move or a new benefit, not after a renewal', () => {
    const moves = [{ employeeId: 'E-1', effectiveOn: '2026-12-14', status: 'approved' }];
    expect(weekCheckDue({ ...base, moves, today: '2026-12-15' })).toEqual({ reason: 'move', on: '2026-12-14' });
    const grants = [
      { employeeId: 'E-1', kind: 'permit', from: '2026-01-01', to: '2026-12-31' },
      { employeeId: 'E-1', kind: 'permit', from: '2027-01-01', to: '2027-12-31' },
    ] as never[];
    const answers = [{ employeeId: 'E-1', submittedAt: '2026-11-10T12:00:00+01:00' }];
    expect(weekCheckDue({ ...base, grants, answers, today: '2027-01-05' })).toBeNull();
    const sub = [{ employeeId: 'E-1', kind: 'subsidy', from: '2027-01-04', to: '2027-12-31' }] as never[];
    expect(weekCheckDue({ ...base, grants: sub, answers, today: '2027-01-05' })).toEqual({ reason: 'benefit', on: '2027-01-04' });
  });

  it('asks at most once a month', () => {
    const moves = [{ employeeId: 'E-1', effectiveOn: '2026-12-14', status: 'approved' }];
    expect(weekCheckDue({ ...base, moves, askedOn: '2026-12-01', today: '2026-12-15' })).toBeNull();
    expect(weekCheckDue({ ...base, moves, answers: [{ employeeId: 'E-1', submittedAt: '2026-12-01T10:00:00+01:00' }], today: '2026-12-15' })).toBeNull();
  });
});
