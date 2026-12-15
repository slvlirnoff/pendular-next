/** T4: what the employee reads now about a request, a day, a switch. */
import { describe, expect, it } from 'vitest';
import type { CalendarDay, HomeDay, MyOffer, MyRequest } from '@pareto/parking/contract';
import type { Offer, ParkingRequest } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { dayBefore, plainDates, requestStatus } from '../src/lib/status.js';
import { holdingText, legRows, placeName, type ShownTrip } from '../src/lib/home.js';
import { dayCell, groupSelection, saveLabel } from '../src/lib/calendar.js';
import { canPickStart, emptyForm, givesUpFrom, missing, periodFrom, requestBody, windowOf } from '../src/lib/offers.js';

const fx = loadFixtures();
const offers = fx.company.offers as Offer[];
const offer = (id: string) => offers.find((o) => o.id === id)!;
/** A monthly permit opening on the 15th (the demo has none since 10 Dec; the type stays). */
const monthly = { ...offer('temporary-medical'), id: 'monthly-permit', process: 'firstCome' as const, calendar: { period: 'month' as const, opensDayOfMonth: 15 } };
const name = { fr: 'x', en: 'x' };

const req = (p: Partial<ParkingRequest>): ParkingRequest => ({ id: 'R-1', employeeId: 'E-1', offerId: 'yearly-permit-lhq', status: 'submitted', createdAt: '2026-11-01T09:00:00+01:00', declared: {}, proofs: [], inbox: [], history: [], ...p });
const mine = (q: ParkingRequest): MyRequest => ({ request: q, offer: { id: q.offerId, name }, nextBest: [] });
const ctx = (o = 'yearly-permit-lhq', others: Record<string, typeof name> = {}) => ({ today: '2026-12-09', offer: offer(o), offerOfRequest: (id: string) => others[id] });

describe('one current sentence per request', () => {
  it('replaces the waiting text with the decision and shows the desk reason (A1-09)', () => {
    const q = req({ status: 'waitlisted', placement: { employeeId: 'E-1', requestId: 'R-1', tierId: 't6', rank: 282, key: 1, granted: false, sentence: { fr: 'rang', en: 'You are in tier 6, rank 282.' } }, decision: { at: '2026-12-09T11:00:00+01:00', by: 'desk-mobility', outcome: 'waitlisted', reason: 'PT works for you', sentence: { fr: 'x', en: 'On the waitlist.' } }, appeal: { at: '2026-12-02T09:00:00+01:00', text: 'please', proofs: [], outcome: 'rejected', decidedAt: '2026-12-09T11:00:00+01:00' } });
    const s = requestStatus(mine(q), ctx());
    // The rank stays the state; the appeal's answer and the reason follow, each once (R3).
    expect(s.main).toEqual({ text: q.placement!.sentence });
    expect(s.reason).toBe('PT works for you');
    expect(s.appeal).toMatchObject({ key: 'm.rq.appealRejected' });
    expect(s.canAppeal).toBe(false);
  });

  it('says an open appeal with its due date, and proofs as received (A2-01, A3-03)', () => {
    const q = req({ status: 'needsCheck', inbox: ['appeal'], dueOn: '2026-12-16', appeal: { at: '2026-12-09T09:00:00+01:00', text: 'shift', proofs: [] }, proofs: [{ id: 'P1', kind: 'disabilityCard', fileName: 'card.jpg', uploadedAt: '2026-11-20T10:00:00+01:00' }] });
    const s = requestStatus(mine(q), ctx());
    expect(s.main).toEqual({ key: 'm.rq.appealPending', dates: ['2026-12-09T09:00:00+01:00', '2026-12-16'] });
    expect(s.appeal).toBeUndefined();
    expect(s.proofs).toEqual([expect.objectContaining({ fileName: 'card.jpg', state: 'received' })]);
    expect(s.cancel).toBe('request');
  });

  it('keeps the waitlist place visible during an appeal, and after it is refused (R3, A1-07, A1-09)', () => {
    const placement = { employeeId: 'E-1', requestId: 'R-1', tierId: null, rank: 119, key: '–', granted: false, fellFrom: ['t6'], sentence: { fr: 'x', en: 'You are in tier 6, rank 281, the cut-off was rank 162. You are on the waitlist, position 119.' } };
    const decision = { at: '2026-12-09T09:00:00+01:00', by: 'system' as const, outcome: 'waitlisted' as const, sentence: placement.sentence };
    const proofs = [{ id: 'P1', kind: 'other' as const, fileName: 'receipt_abo_2027.pdf', uploadedAt: '2026-12-09T10:00:00+01:00' }];
    const open = req({ status: 'needsCheck', inbox: ['appeal'], dueOn: '2026-12-16', placement, decision, proofs, appeal: { at: '2026-12-09T10:00:00+01:00', text: 'shift', proofs } });
    const s = requestStatus(mine(open), ctx());
    expect(s.status).toBe('waitlisted');
    expect(s.main).toEqual({ text: placement.sentence });
    expect(s.appeal).toEqual({ key: 'm.rq.appealPending', dates: ['2026-12-09T10:00:00+01:00', '2026-12-16'] });
    expect(s.proofs[0]!.state).toBe('received');
    expect(s.canAppeal).toBe(false);
    // Refused: the place comes back as the state, the answer once, the document checked.
    const done = { ...open, status: 'waitlisted' as const, inbox: [], proofs: [{ ...proofs[0]!, ok: true, checkedAt: '2026-12-10T09:00:00+01:00' }], decision: { ...decision, at: '2026-12-10T09:00:00+01:00', by: 'desk-mobility', reason: 'Occasional days cover it' }, appeal: { ...open.appeal!, outcome: 'rejected' as const, decidedAt: '2026-12-10T09:00:00+01:00' } };
    const r = requestStatus(mine(done), ctx());
    expect(r.main).toEqual({ text: placement.sentence });
    expect(r.appeal).toMatchObject({ key: 'm.rq.appealRejected' });
    expect(r.reason).toBe('Occasional days cover it');
    expect(r.proofs[0]!.state).toBe('ok');
  });

  it('documents the decision did not use are no longer "being checked"; a refused one does not repeat the reason (R3, A9-04)', () => {
    const proofs = [{ id: 'P1', kind: 'bikeInvoice' as const, fileName: 'f.pdf', uploadedAt: '2026-12-01T10:00:00+01:00' }];
    // Proofs checked before the grant (bike invoice): a decided request no longer needs an unchecked one.
    const bike = req({ offerId: 'bike-subsidy', status: 'granted', proofs, decision: { at: 'x', by: 'system', outcome: 'granted', sentence: name } });
    expect(requestStatus(mine(bike), ctx('bike-subsidy')).proofs[0]!.state).toBe('notNeeded');
    // A PT receipt after an instant grant can still be spot-checked: "being checked", with or without a check open.
    const pt = { ...bike, offerId: 'pt-subsidy' };
    expect(requestStatus(mine(pt), ctx('pt-subsidy')).proofs[0]!.state).toBe('received');
    expect(requestStatus(mine({ ...pt, inbox: ['spotCheck'] }), ctx('pt-subsidy')).proofs[0]!.state).toBe('received');
    // Decided by the desk: no longer needed.
    expect(requestStatus(mine({ ...pt, decision: { ...pt.decision!, by: 'desk-mobility' } }), ctx('pt-subsidy')).proofs[0]!.state).toBe('notNeeded');
    // Read for a rejected appeal, no verdict.
    expect(requestStatus(mine({ ...pt, proofs: [{ ...proofs[0]!, checkedAt: '2026-12-10T09:00:00+01:00' }] }), ctx('pt-subsidy')).proofs[0]!.state).toBe('read');
    const refused = req({ offerId: 'bike-subsidy', status: 'refused', proofs: [{ ...proofs[0]!, ok: false, checkNote: 'Car rack' }], decision: { at: 'x', by: 'desk-mobility', outcome: 'refused', reason: 'Car rack', sentence: { fr: 'x', en: 'Not attributed by the mobility desk.' } } });
    const s = requestStatus(mine(refused), ctx('bike-subsidy'));
    expect(s.reason).toBe('Car rack');
    expect(s.proofs[0]).toMatchObject({ state: 'notOk' });
    expect(s.proofs[0]!.note).toBeUndefined();
  });

  it('offers Appeal only where the offer has one; a quota or carpool refusal asks again (R3, A5-02, A7-04)', () => {
    const refused = (offerId: string, p: Partial<ParkingRequest> = {}) => req({ offerId, status: 'refused', decision: { at: 'x', by: 'desk-mobility', outcome: 'refused', sentence: name }, ...p });
    expect(requestStatus(mine(refused('yearly-permit-lhq')), ctx()).canAppeal).toBe(true);
    expect(requestStatus(mine(refused('bike-subsidy')), ctx('bike-subsidy')).canAppeal).toBe(true);
    const quota = requestStatus(mine(refused('occasional', { dates: [] })), ctx('occasional'));
    expect(quota).toMatchObject({ canAppeal: false, askAgain: 'book' });
    expect(requestStatus(mine(refused('carpool')), ctx('carpool'))).toMatchObject({ canAppeal: false, askAgain: 'offer' });
  });

  it('says whether a bike subsidy is the first in its 3-year period (R3, A9-01)', () => {
    const q = req({ offerId: 'bike-subsidy', status: 'needsCheck', inbox: ['proofToCheck'], createdAt: '2026-12-09T10:00:00+01:00' });
    expect(requestStatus(mine(q), { ...ctx('bike-subsidy'), grants: [] }).period).toEqual({ key: 'm.rq.bikeFirst', params: { years: 3 } });
    const before = { id: 'G-1', requestId: 'R-0', employeeId: 'E-1', offerId: 'bike-subsidy', kind: 'subsidy' as const, from: '2025-03-01', to: '2028-02-28' };
    expect(requestStatus(mine(q), { ...ctx('bike-subsidy'), grants: [before] }).period).toEqual({ key: 'm.rq.bikeAgain', params: { years: 3 }, dates: ['2025-03-01', '2028-03-01'] });
    expect(requestStatus(mine(q), { ...ctx('bike-subsidy'), grants: [{ ...before, from: '2023-03-01' }] }).period).toMatchObject({ key: 'm.rq.bikeFirst' });
  });

  it('a day request: asked until the round, waitlist for the day, no appeal (A4-02, A4-06)', () => {
    const day = req({ offerId: 'occasional', dates: ['2026-12-10'], part: 'am' });
    expect(requestStatus(mine(day), ctx('occasional')).main).toEqual({ key: 'm.rq.askedDay', params: { time: '15:00' }, dates: ['2026-12-09'] });
    const w = requestStatus(mine({ ...day, status: 'waitlisted', decision: { at: 'x', by: 'system', outcome: 'waitlisted', sentence: name } }), ctx('occasional'));
    expect(w.main).toMatchObject({ key: 'm.rq.waitlistDay' });
    expect(w.canAppeal).toBe(false);
    const g = requestStatus(mine({ ...day, status: 'granted', decision: { at: 'x', by: 'system', outcome: 'granted', sentence: { fr: 'Accordé : 2026-12-10.' } } }), ctx('occasional'));
    expect(g.main).toEqual({ key: 'm.rq.grantedDay', params: { n: 1 }, dates: ['2026-12-10'] });
    expect(g.cancel).toBe('booking');
  });

  it('a cancelled request says why, not its old rank (A8-03, A11-03)', () => {
    const q = req({ status: 'cancelled', placement: { employeeId: 'E-1', requestId: 'R-1', tierId: null, rank: 129, key: '–', granted: false, sentence: name }, history: [{ at: '2026-12-09T10:00:00+01:00', by: 'E-1', kind: 'cancelled', status: 'cancelled', text: 'Replaced by R-9' }] });
    expect(requestStatus(mine(q), ctx('yearly-permit-lhq', { 'R-9': { fr: 'Subvention TP', en: 'PT subsidy' } })).main).toEqual({ key: 'm.rq.replacedBy', dates: ['2026-12-09'], names: { offer: { fr: 'Subvention TP', en: 'PT subsidy' } } });
    expect(requestStatus(mine({ ...q, history: [{ at: '2026-12-09T10:00:00+01:00', by: 'E-1', kind: 'cancelled' }] }), ctx()).main).toMatchObject({ key: 'm.rq.cancelledByYou' });
  });

  it('a late request is at the end of the waitlist, without appeal (A1-03)', () => {
    const q = req({ status: 'waitlisted', late: true, placement: { employeeId: 'E-1', requestId: 'R-1', tierId: null, rank: 129, key: '–', granted: false, sentence: name }, decision: { at: 'x', by: 'system', outcome: 'waitlisted', sentence: name } });
    const s = requestStatus(mine(q), ctx());
    expect(s.next).toEqual({ key: 'm.rq.nextLate' });
    expect(s.canAppeal).toBe(false);
  });

  it('writes ISO dates of the API sentences as days, and finds the round day', () => {
    expect(plainDates('Attributed: 2026-12-10.', (d) => `<${d}>`)).toBe('Attributed: <2026-12-10>.');
    expect(dayBefore('2026-12-14')).toBe('2026-12-11');
  });
});

describe('Home and Book say pending days', () => {
  const st = { dailyRoundAt: '15:00', leftoversUntil: '09:30', releaseCredit: { chf: 4, onlyWhenRebooked: false } };
  const day = (holding: HomeDay['holding'], actions: HomeDay['actions'] = []) => ({ date: '2026-12-10', holding, actions });
  it('asked, waitlisted, booked without a number, released before and after the round (A4-03, A6-01, S-04)', () => {
    expect(holdingText(day({ kind: 'requested', carParkId: 'lhq-garage', decidedAt: '2026-12-09T15:00:00+01:00' }), '2026-12-09', st, 'Garage').main).toEqual({ key: 'm.hold.requested', params: { carPark: 'Garage', time: '15:00' }, dates: ['2026-12-09'] });
    expect(holdingText(day({ kind: 'waitlisted', carParkId: 'lhq-garage', position: 3 }), '2026-12-09', st, 'Garage').main.params.n).toBe(3);
    expect(holdingText(day({ kind: 'booking', carParkId: 'lhq-garage', bookingId: 'B' }), '2026-12-09', st, 'Garage').main.key).toBe('m.hold.bookingNoNumber');
    const before = holdingText(day({ kind: 'released', grantId: 'G', releaseId: 'L' }, ['undoRelease', 'book']), '2026-12-09', st, '');
    expect(before.main.key).toBe('m.hold.releasedBefore');
    expect(before.sub.map((s) => s.key)).toEqual(['m.hold.takeBackUntil', 'm.hold.credit']);
    expect(holdingText(day({ kind: 'released', grantId: 'G', releaseId: 'L' }, ['book']), '2026-12-09', st, '').main.key).toBe('m.hold.releasedAfter');
  });

  it('names the ends of a trip instead of START and END', () => {
    const trip: ShownTrip = { departure: '2026-12-10T05:31:00Z', arrival: '2026-12-10T06:35:00Z', durationMin: 64, changes: 0, source: 'paths', legs: [{ mode: 'bus', from: { name: 'START' }, to: { name: 'Lausanne, gare' }, departure: '2026-12-10T05:31:00Z', arrival: '2026-12-10T06:20:00Z', durationMin: 49, line: { name: '60' } }, { mode: 'walk', from: { name: 'Lausanne, gare' }, to: { name: 'END' }, departure: '2026-12-10T06:20:00Z', arrival: '2026-12-10T06:35:00Z', durationMin: 15 }] };
    const rows = legRows(trip, '08:00', { home: 'Home', site: 'Lausanne HQ' });
    expect(rows[1]!.title.params.to).toBe('Lausanne HQ');
    expect(rows[2]!.title.params.to).toBe('Lausanne HQ');
    expect(placeName('Renens, gare', 'x')).toBe('Renens, gare');
  });

  it('the calendar shows asked and waitlisted days, a tap cancels them, the button says so (A4-01, A4-08)', () => {
    const d = (date: string, mine: CalendarDay['mine']): CalendarDay => ({ date, book: { state: 'free', left: 5 }, mine });
    expect(dayCell(d('2026-12-10', { state: 'requested', bookingId: 'B1' }), 'book', '2026-12-09', false).tag.key).toBe('m.cal.asked');
    expect(dayCell(d('2026-12-11', { state: 'waitlisted', position: 2 }), 'book', '2026-12-09', false).tag).toEqual({ key: 'm.cal.waitlistPos', params: { n: 2 } });
    const by = new Map([d('2026-12-10', { state: 'requested' }), d('2026-12-11', { state: 'none' })].map((x) => [x.date, x]));
    expect(saveLabel(groupSelection(['2026-12-10'], by, 'book'))).toEqual({ key: 'm.book.saveCancel1', n: 1 });
    expect(saveLabel(groupSelection(['2026-12-10', '2026-12-11'], by, 'book'))).toEqual({ key: 'm.book.save', n: 2 });
  });
});

describe('offers: switch date, window, tick', () => {
  const pt: MyOffer = { offer: offer('pt-subsidy'), status: 'eligible', reasons: [], givesUp: [{ offerId: 'yearly-permit-lhq', sentence: name, grantId: 'G-2', offerName: { fr: 'Macaron annuel', en: 'Yearly parking space' }, endsOn: '2026-12-09' }], earliestStart: '2026-12-10' };
  it('the space ends the day before the start picked, and not at all once it is over (A8-02)', () => {
    expect(canPickStart(pt.offer)).toBe(true);
    expect(givesUpFrom(pt, [{ id: 'G-2', to: '2026-12-31' }], '2026-12-14')).toEqual([expect.objectContaining({ offerId: 'yearly-permit-lhq', endsOn: '2026-12-13' })]);
    expect(givesUpFrom(pt, [{ id: 'G-2', to: '2026-12-31' }], '2027-01-01')).toEqual([]);
    expect(periodFrom('2026-12-14')).toEqual({ from: '2026-12-14', to: '2027-12-31' });
    const f = { ...emptyForm(pt.offer, '2026-12-09'), start: '2026-12-14', proofs: [{ kind: 'ptReceipt' as const, fileName: 'a.pdf' }] };
    expect(missing(pt, f)).toEqual(['m.form.miss.understood']);
    expect(missing(pt, { ...f, start: '2026-12-09', understood: true })).toEqual(['m.form.miss.start']);
    expect(requestBody(pt, { ...f, understood: true }, '2026-12-09')).toMatchObject({ period: { from: '2026-12-14', to: '2027-12-31' }, acknowledgedGivesUp: true });
  });

  it('works out the window when the API does not send it (mock mode) (A1-01, A11-02)', () => {
    const y: MyOffer = { offer: offer('yearly-permit-lhq'), status: 'eligible', reasons: [], givesUp: [] };
    expect(windowOf(y, '2026-12-09')).toMatchObject({ open: false, whenClosed: 'waitlistEnd' });
    expect(windowOf({ ...y, offer: monthly }, '2026-12-09')).toEqual({ open: false, opensOn: '2026-12-15' });
    expect(windowOf({ ...y, offer: monthly }, '2026-12-16')).toEqual({ open: true, opensOn: '2026-12-15' });
  });
});

describe('mock mode refuses what the API refuses (T4)', () => {
  it('acknowledge, alreadyHeld, notAppealable, window, late', async () => {
    const { createFixtureApi } = await import('@pareto/parking/contract');
    const api = createFixtureApi(loadFixtures());
    const call = async (method: string, url: string, user: string, body?: unknown) => api.handle({ method, url, headers: { 'X-Demo-User': user }, ...(body ? { body } : {}) });
    const offersL = (await call('GET', '/api/me/offers', 'E-0002')).body as MyOffer[];
    expect(offersL.find((o) => o.offer.id === 'yearly-permit-lhq')!.window).toMatchObject({ open: false, whenClosed: 'waitlistEnd' });
    const noTick = await call('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period: { from: '2026-12-14', to: '2027-12-31' } });
    expect(noTick).toMatchObject({ status: 409, body: { error: 'acknowledge' } });
    const ok = await call('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period: { from: '2026-12-14', to: '2027-12-31' }, acknowledgedGivesUp: true });
    expect((ok.body as ParkingRequest).switchFrom?.endsOn).toBe('2026-12-13');
    const twice = await call('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period: { from: '2026-12-15', to: '2027-12-31' }, acknowledgedGivesUp: true });
    expect(twice).toMatchObject({ status: 409, body: { error: 'alreadyHeld' } });
    const late = (await call('POST', '/api/me/requests', 'E-0032', { offerId: 'yearly-permit-lhq' })).body as ParkingRequest;
    expect(late.late).toBe(true);
    expect(await call('POST', `/api/me/requests/${late.id}/appeal`, 'E-0032', { text: 'Please reconsider.' })).toMatchObject({ status: 409, body: { error: 'notAppealable' } });
  });
});
