import { companyConfigOf, offersWithConfig } from '@pareto/parking';
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { apiHandler } from '../../parking-api/test/support/handler.js';
import type { CalendarDay, CalendarView, MyOffer, SurveyView, WeekCheckView } from '@pareto/parking/contract';
import type { Offer } from '@pareto/parking';
import { commuteRows, sortRows } from '../src/lib/commute.js';
import { bookingChf, dayCell, groupSelection, quotaLeft, shiftMonth, toggle, weekday, weeks } from '../src/lib/calendar.js';
import { askWhere, defaultPeriod, emptyForm, missing, priceLine, requestBody, sortOffers } from '../src/lib/offers.js';
import { draftFrom, drives, leversFor, sameEveryDay, setDay, stepDone, surveyBody, weekCheckBody, weekDraftFrom } from '../src/lib/survey.js';

const fx = loadFixtures();
const api = apiHandler(fx);
const get = async <T>(url: string, user: string) => (await api.handle({ method: 'GET', url, headers: { 'X-Demo-User': user } })).body as T;
const put = (url: string, user: string, body: unknown) => api.handle({ method: 'PUT', url, headers: { 'X-Demo-User': user }, body });
// As the API serves them: values the configuration owns filled in (C1).
const offers = offersWithConfig(fx.company.offers, companyConfigOf(fx.company.company)) as Offer[];
const offer = (id: string) => offers.find((o) => o.id === id)!;
/** A monthly permit opening on the 15th (the demo has none since 10 Dec; the type stays). */
const monthly = { ...offer('temporary-medical'), id: 'monthly-permit', process: 'firstCome' as const, calendar: { period: 'month' as const, opensDayOfMonth: 15 } };

describe('E2 my commute', () => {
  it("lists Pareto's options with the one in use and the verdict", async () => {
    const pareto = (await fx.pareto('badPt'))!.result;
    const rows = commuteRows(pareto, null, 'car', [{ offerId: 'pt-subsidy', sentence: { fr: 'x' }, yearlyChfBefore: 1480, yearlyChfAfter: 880 }]);
    // One row per Pareto option, in Pareto's order (recorded: PT, bike + train, P+Rail, car).
    expect(rows.map((r) => r.id)).toEqual(pareto.options.map((o) => o.id));
    expect(rows.map((r) => r.kind)).toContain('bikeRide');
    expect(rows.filter((r) => r.current).map((r) => r.kind)).toEqual(['car']);
    expect(rows.find((r) => r.id === pareto.verdict.fastest)!.best).toContain('fastest');
    expect(rows.find((r) => r.kind === 'pt')!.effects).toHaveLength(1);
    expect(rows.find((r) => r.kind === 'car')!.effects).toHaveLength(0);
  });

  it('sorts by the value shown, not by the cost after an offer', async () => {
    const pareto = (await fx.pareto('badPt'))!.result;
    const rows = commuteRows(pareto, null, null, [{ offerId: 'pt-subsidy', sentence: { fr: 'x' }, yearlyChfBefore: 1480, yearlyChfAfter: 500 }]);
    expect(sortRows(rows, 'minutes')[0]!.id).toBe(pareto.verdict.fastest);
    expect(sortRows(rows, 'yearlyChf').map((r) => r.yearlyChf)).toEqual([...rows.map((r) => r.yearlyChf)].sort((a, b) => a - b));
    expect(sortRows(rows, 'co2Kg').map((r) => r.co2Kg)).toEqual([...rows.map((r) => r.co2Kg)].sort((a, b) => a - b));
  });

  it('falls back to the commute record without Pareto', () => {
    const rec = fx.commutes.records.find((r) => r.employeeId === 'E-0001')!;
    const rows = commuteRows(null, rec, 'car', []);
    expect(rows.map((r) => r.kind)).toContain('parkRail');
    expect(rows.find((r) => r.current)?.kind).toBe('car');
  });
});

describe('E4 book and release', () => {
  it('lays working days in weeks starting Monday', async () => {
    const c = await get<CalendarView>('/api/me/calendar?month=2026-12', 'E-0001');
    const w = weeks(c.days);
    expect(weekday('2026-12-01')).toBe(1);
    expect(w[0]![0]).toBeNull();
    expect(w[0]![1]!.date).toBe('2026-12-01');
    expect(w.every((r) => r.length === 5)).toBe(true);
    expect(w.flat().filter(Boolean)).toHaveLength(23);
  });

  it('shows each day by mode', () => {
    const day = (mine: CalendarDay['mine']['state'], book: CalendarDay['book']['state'] = 'free', date = '2026-12-10'): CalendarDay => ({ date, book: { state: book, left: 3 }, mine: { state: mine } });
    expect(dayCell(day('mySpace'), 'release', '2026-12-09', false)).toMatchObject({ look: 'mine', pickable: true });
    expect(dayCell(day('mySpace'), 'release', '2026-12-09', true).look).toBe('selected');
    expect(dayCell(day('released'), 'release', '2026-12-09', false).look).toBe('released');
    expect(dayCell(day('mySpace', 'past', '2026-12-08'), 'release', '2026-12-09', false).pickable).toBe(false);
    expect(dayCell(day('none'), 'book', '2026-12-09', false)).toMatchObject({ look: 'free', tag: { key: 'm.cal.left', params: { n: 3 } } });
    expect(dayCell(day('none', 'waitlist'), 'book', '2026-12-09', false).look).toBe('waitlist');
    // B1 (Y14): today is bookable while the API says so; once past, "round ran" only when a round did.
    expect(dayCell(day('none', 'free', '2026-12-09'), 'book', '2026-12-09', false).pickable).toBe(true);
    expect(dayCell(day('none', 'past', '2026-12-09'), 'book', '2026-12-09', false)).toMatchObject({ pickable: false, tag: { key: 'm.cal.past' } });
    expect(dayCell({ ...day('none', 'past', '2026-12-09'), book: { state: 'past', left: 0, roundRan: true } }, 'book', '2026-12-09', false).tag.key).toBe('m.cal.roundRan');
    expect(dayCell(day('mySpace', 'past', '2026-12-09'), 'release', '2026-12-09', false).pickable).toBe(true);
    expect(dayCell(day('none', 'closed', '2026-12-12'), 'book', '2026-12-09', false).look).toBe('closed');
  });

  it('counts quota, months and price', () => {
    expect(toggle(['2026-12-11'], '2026-12-10')).toEqual(['2026-12-10', '2026-12-11']);
    expect(toggle(['2026-12-10'], '2026-12-10')).toEqual([]);
    expect(quotaLeft({ quota: { perMonth: 8, used: 2 } }, 3)).toBe(3);
    expect(quotaLeft({ quota: { perMonth: null, used: 2 } }, 3)).toBeNull();
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(bookingChf(3, 4)).toBe(12);
  });

  it('groups a selection by mode: a released day is booked in booking mode, taken back in release mode', () => {
    const days: CalendarDay[] = [
      { date: '2026-12-10', book: { state: 'free', left: 2 }, mine: { state: 'released', releaseId: 'L1' } },
      { date: '2026-12-11', book: { state: 'free', left: 2 }, mine: { state: 'mySpace' } },
      { date: '2026-12-14', book: { state: 'free', left: 2 }, mine: { state: 'booked', bookingId: 'B1' } },
      { date: '2026-12-15', book: { state: 'free', left: 2 }, mine: { state: 'none' } },
    ];
    const by = new Map(days.map((d) => [d.date, d]));
    const all = days.map((d) => d.date);
    expect(groupSelection(all, by, 'release')).toEqual({ release: ['2026-12-11'], undo: ['2026-12-10'], book: [], cancel: [] });
    expect(groupSelection(all, by, 'book')).toEqual({ release: [], undo: [], book: ['2026-12-10', '2026-12-15'], cancel: ['2026-12-14'] });
  });
});

describe('E3 offers and request form', () => {
  it('asks for the right period', () => {
    expect(defaultPeriod(offer('yearly-permit-lhq'), '2026-12-09')).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(defaultPeriod(offer('pt-subsidy'), '2026-12-09')).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(defaultPeriod(offer('pt-subsidy'), '2026-05-20')).toEqual({ from: '2026-06-01', to: '2026-12-31' });
    expect(defaultPeriod(monthly, '2026-12-09')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(defaultPeriod(offer('occasional'), '2026-12-09')).toBeUndefined();
    expect(askWhere(offer('occasional'))).toBe('book');
    expect(askWhere(offer('release'))).toBe('release');
  });

  it('lists what is missing before sending, then the body', async () => {
    const mine = await get<MyOffer[]>('/api/me/offers', 'E-0001');
    const pt = mine.find((m) => m.offer.id === 'pt-subsidy')!;
    expect(pt.givesUp.length).toBeGreaterThan(0);
    let f = emptyForm(pt.offer, '2026-12-09');
    expect(missing(pt, f)).toEqual(['m.form.miss.doc.ptReceipt', 'm.form.miss.understood']);
    f = { ...f, proofs: [{ kind: 'ptReceipt', fileName: 'mobilis.pdf' }], understood: true };
    expect(missing(pt, f)).toEqual([]);
    expect(requestBody(pt, f, '2026-12-09')).toMatchObject({ offerId: 'pt-subsidy', period: { from: '2027-01-01' }, proofs: [{ kind: 'ptReceipt', fileName: 'mobilis.pdf' }] });

    const yp = { ...mine.find((m) => m.offer.id === 'yearly-permit-lhq')!, givesUp: [] };
    let g = emptyForm(yp.offer, '2026-12-09');
    expect(missing(yp, g)).toContain('m.form.miss.plate');
    g = { ...g, plate: 'vd 482 117', dependants: 2, reducedMobility: true };
    // A round asks for the "I understand" tick even when nothing is given up (A1-02).
    expect(missing(yp, g)).toEqual(['m.form.miss.doc.disabilityCard', 'm.form.miss.understood']);
    g = { ...g, proofs: [{ kind: 'disabilityCard', fileName: 'card.jpg' }] };
    expect(requestBody(yp, g, '2026-12-09')).toMatchObject({ carParkId: 'lhq-garage', plate: 'VD 482 117', declared: { dependants: 2, reducedMobility: true, plates: ['VD 482 117'] } });

    const visitor = mine.find((m) => m.offer.type === 'visitor')!;
    const v = { ...emptyForm(visitor.offer, '2026-12-09'), visitor: 'Ana Silva', date: '' };
    expect(missing(visitor, v)).toContain('m.form.miss.date');
    expect(missing(visitor, { ...v, date: '2026-12-10' })).not.toContain('m.form.miss.date');
  });

  it('writes prices and sorts offers', async () => {
    expect(priceLine(offer('yearly-permit-lhq'))).toEqual({ key: 'm.price.month', params: { chf: 110 } });
    expect(priceLine(offer('yearly-permit-renens'))).toEqual({ key: 'm.price.range.month', params: { lo: 80, hi: 95 } });
    expect(priceLine(offer('yearly-permit-renens'), 'renens-lot')).toEqual({ key: 'm.price.month', params: { chf: 80 } });
    expect(priceLine(offer('pt-subsidy'))).toEqual({ key: 'm.subsidy.pct', params: { pct: 50, cap: 600 } });
    expect(priceLine(offer('bike-subsidy'))).toEqual({ key: 'm.subsidy.capEvery', params: { cap: 600, years: 3 } });
    expect(priceLine(offer('release'))?.key).toBe('m.subsidy.release');
    const mine = await get<MyOffer[]>('/api/me/offers', 'E-0001');
    const s = sortOffers(mine).map((m) => m.status);
    expect(s[0]).toBe('held');
    expect(s.indexOf('notEligible')).toBeGreaterThan(s.lastIndexOf('eligible'));
  });
});

describe('E6 commute survey (SV2)', () => {
  it('starts from the pre-fill, asks the car on a car day, sends views only when given', async () => {
    const view = await get<SurveyView>('/api/me/survey', 'E-0001');
    expect(view.state).toBe('open');
    let d = draftFrom({ ...view, answer: null });
    // Ines holds a permit: her work days are pre-filled as car days.
    expect(Object.values(d.source)).toContain('permit');
    d = setDay(d, 'mon', 'carAlone');
    d = { ...d, car: null };
    expect(stepDone(1, d)).toBe(false);
    d = { ...d, car: { fuel: 'petrol', occupants: 1 } };
    expect(stepDone(1, d)).toBe(true);
    const bare = surveyBody(d, view);
    expect(bare.satisfaction).toBeUndefined();
    expect(bare.week.mon).toEqual({ main: 'carAlone' });
    for (const a of view.alternatives) for (const l of leversFor(a.mode, view.levers)) d = { ...d, willingness: { ...d.willingness, [`${a.mode}|${l.id}`]: 'maybe' } };
    d = { ...d, satisfaction: 2, barrier: 'children', barrierText: ' school run ' };
    const body = surveyBody(d, view);
    expect(body.car).toEqual({ fuel: 'petrol', occupants: 1 });
    expect(body.mainBarrier).toEqual({ choice: 'children', text: 'school run' });
    expect(body.willingness!.length).toBe(view.alternatives.reduce((n, a) => n + leversFor(a.mode, view.levers).length, 0));
    // "Same every day" takes the first working day; a week without a car day asks nothing about the car.
    const pt = sameEveryDay(setDay(d, 'mon', 'pt'));
    expect(pt.days.filter((x) => pt.week[x] !== 'off' && pt.week[x] !== 'telework').every((x) => pt.week[x] === 'pt')).toBe(true);
    expect(surveyBody(pt, view).car).toBeUndefined();
    const saved = await put('/api/me/survey', 'E-0001', body);
    expect(saved.status).toBe(200);
  });

  it('confirms the usual week in one screen (SV3)', async () => {
    const v = await get<WeekCheckView>('/api/me/week-check', 'E-0002');
    const d = weekDraftFrom(v.prefill);
    const res = await put('/api/me/week-check', 'E-0002', weekCheckBody(drives(d) && !d.car ? { ...d, car: { fuel: 'petrol', occupants: 1 } } : d));
    expect(res.status).toBe(200);
    expect((await get<WeekCheckView>('/api/me/week-check', 'E-0002')).current).toBe(true);
  });
});
