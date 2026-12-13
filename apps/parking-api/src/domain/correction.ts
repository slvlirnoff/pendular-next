/**
 * AG0-AG5: corrections of the address on record (not moves), and asks to confirm a home.
 *
 * - `previewCorrection`: what a corrected home would change: commute, the rules of each open or
 *   held request, and the person's place in each published yearly round (run again for both homes
 *   with everyone else as they are now, nothing saved), so the difference is the home's alone.
 * - `applyCorrection`: saves the home at once (no date), re-checks requests (moveHome), sends each
 *   published result that would now be better to the desk as `addressCorrected` (never changed on
 *   its own, Q3), answers an open ask, tells the person.
 * - Asks (AG3): `askToConfirm`, `answerAsk`, `remindAsks` (the one reminder when the clock passes
 *   the answer date, Q7).
 */
import type { CommuteRecord } from '@pareto/parking/fixtures';
import type { AddressAsk, AddressChangeOrigin, AddressChangeRequest, Employee, HomeAddress, LatLon, ParkingRequest, RequestEvent, Round } from '@pareto/parking/types';
import { ADDRESS_ASK_WORKING_DAYS, askDueOn, askNews, correctionNews, distanceM, homeLine, openAsk, asksToRemind, reviewSentence, type CommuteFigures, type CorrectionPreview } from '@pareto/parking/contract';
import { finalPlacements, workCalendar } from '@pareto/parking';
import { moveBy, roundEntrants } from '@pareto/parking/contract';
import { engine } from './engine.js';
import { commuteFrom, moveHome } from './address.js';
import type { Service } from '../service.js';
import type { GeocodeResult } from '../sources.js';
import { notifyEmployee } from '../notify.js';

const OPEN = new Set<ParkingRequest['status']>(['submitted', 'needsCheck', 'waitlisted']);

export const figuresOf = (c: CommuteRecord | null): CommuteFigures | null => (c ? { ptMin: c.modes.pt?.minutes ?? null, carMin: c.modes.car?.minutes ?? null, ptCarRatio: Number.isFinite(c.ptCarRatio) ? c.ptCarRatio : null } : null);

/**
 * The corrected home from what was typed or picked: the pin given (search pick or drag) wins over
 * the geocoder's; a desk or HR correction confirms the home, an employee's only once it is taken.
 */
export function correctedHome(text: { address: string; postcode: string; town: string }, pin: LatLon | undefined, g: GeocodeResult | null, by: 'employee' | 'desk' | 'hr', at: string, userId?: string): HomeAddress {
  const confirmed = by === 'employee' ? undefined : { by, at, ...(userId ? { userId } : {}) };
  if (pin) {
    // A pin someone placed: as sure as a house match. The register's doubts stay only when it is far from the register's point.
    const near = g?.location ? distanceM(pin, g.location) <= 200 : false;
    const doubts = near ? (g?.doubts ?? []).filter((d) => d !== 'fallback') : [];
    return { ...text, location: { lat: pin.lat, lon: pin.lon }, quality: 'exact', geocoder: by === 'employee' ? 'employee' : 'desk', ...(doubts.length ? { doubts } : {}), ...(confirmed ? { confirmed } : {}) };
  }
  return { ...text, ...(g?.location ? { location: g.location } : {}), quality: g?.quality ?? 'failed', ...(g?.geocoder ? { geocoder: g.geocoder } : {}), ...(g?.doubts?.length ? { doubts: g.doubts } : {}), ...(g?.farFromTownKm ? { farFromTownKm: g.farFromTownKm } : {}), ...(confirmed && g?.location ? { confirmed } : {}) };
}

/**
 * The person's placement in a published round run again for them from `commute` (everyone else
 * as now); undefined when not in it. The round's own grants are left out (as on the day it ran),
 * else everyone would already hold the permit it gave and no one would be placed again.
 */
function placeFrom(svc: Service, round: Round, e: Employee, commute: CommuteRecord | null): { granted: boolean; tier: number | null; rank: number | null } {
  const entrants = svc.roundRequests(round);
  // The person's own request counts even while appealed (the appeal is what the preview is for).
  const split = roundEntrants(round, entrants);
  const onTime = [...split.onTime, ...split.appealed.filter((r) => r.employeeId === e.id)];
  const own = new Set(entrants.map((r) => r.id));
  const notThis = <T extends { requestId: string }>(gs: T[]) => gs.filter((g) => !own.has(g.requestId));
  const byEmp = new Map(onTime.map((r) => [r.employeeId, r]));
  const on = round.covers.from;
  const ctx = svc.ctx(onTime, on);
  const subject = (emp: string) => {
    const req = byEmp.get(emp);
    let employee: Employee;
    let c: CommuteRecord | null;
    if (emp === e.id) {
      employee = e;
      c = commute;
    } else {
      const now = svc.employee(emp);
      const move = moveBy(svc.db.all('addressChanges'), emp, on);
      employee = move ? { ...now, home: move.approvedHome! } : now;
      c = move ? (move.approvedCommute ?? null) : svc.commuteOf(employee);
    }
    const s = engine.subjectFor({ employee, commute: c, grants: notThis(svc.activeGrants(emp)), offers: svc.db.all('offers'), config: svc.config, requests: svc.requestsOf(emp), ...(req ? { request: req } : {}) });
    const crew = req?.crewId ? svc.db.get('crews', req.crewId) : undefined;
    return crew ? { ...s, crew } : s;
  };
  // Run as before publishing: a published round leaves out the requests it already granted.
  const rerun: Round = { ...round, status: 'closed' };
  const { result: _stored, ...fresh } = rerun;
  const result = engine.runTieredRound(fresh as Round, onTime, { ...ctx, grants: notThis(ctx.grants), subject });
  const p = finalPlacements(result).get(e.id);
  if (!p) return { granted: false, tier: null, rank: null };
  const ti = p.tierId ? round.policy.tiers.findIndex((t) => t.id === p.tierId) : -1;
  return { granted: p.granted, tier: ti >= 0 ? ti + 1 : null, rank: p.rank };
}

/** What a corrected home would change (nothing saved). Also returns the commute from it. */
export async function previewCorrection(svc: Service, e: Employee, home: HomeAddress, g: GeocodeResult | null = null): Promise<{ preview: CorrectionPreview; commute: CommuteRecord | null }> {
  const after = await commuteFrom(svc, { ...e, home });
  const beforeC = svc.commuteOf(e);
  const moved: Employee = { ...e, home };
  const today = svc.today();
  const rules: CorrectionPreview['rules'] = [];
  const held = new Set(svc.activeGrants(e.id, today).map((g) => g.requestId));
  const word = (ev: { pass: boolean; needsCheck: unknown[] }) => (ev.pass ? 'pass' : ev.needsCheck.length ? 'check' : 'fail');
  for (const r of svc.requestsOf(e.id)) {
    if (!(OPEN.has(r.status) || (r.status === 'granted' && held.has(r.id)))) continue;
    const offer = svc.offerOf(r);
    // R1 (E-22): before and after are worked out the same way, so only the home can make them differ.
    const subjectAt = (employee: Employee, commute: CommuteRecord | null) => engine.subjectFor({ employee, commute, grants: svc.activeGrants(e.id).filter((g) => g.requestId !== r.id), offers: svc.db.all('offers'), config: svc.config, requests: svc.requestsOf(e.id), request: r });
    const was = word(engine.evaluate(offer.eligibility, subjectAt(e, beforeC)));
    const s = subjectAt(moved, after);
    const now = word(engine.evaluate(offer.eligibility, s));
    rules.push({ requestId: r.id, offerName: offer.name, before: was, after: now });
  }
  // Published yearly rounds the person was in: their place from each home, others unchanged.
  const rounds: CorrectionPreview['rounds'] = [];
  for (const r of svc.requestsOf(e.id)) {
    if (!r.roundId || r.status === 'cancelled' || r.status === 'expired') continue;
    const round = svc.db.get('rounds', r.roundId);
    if (!round || round.kind !== 'yearly' || round.status !== 'published' || round.covers.to < today) continue;
    if (rounds.some((x) => x.roundId === round.id)) continue;
    const b = placeFrom(svc, round, e, beforeC);
    const a = placeFrom(svc, round, moved, after);
    rounds.push({ requestId: r.id, roundId: round.id, before: b, after: a });
  }
  const resultsChange = rules.some((x) => x.before !== x.after) || rounds.some((x) => x.before.granted !== x.after.granted || x.before.tier !== x.after.tier);
  const movedM = e.home.location && home.location ? distanceM(e.home.location, home.location) : null;
  const fromRegisterM = g?.location && home.location && g.quality === 'exact' ? distanceM(g.location, home.location) : null;
  return { preview: { home, before: figuresOf(beforeC), after: figuresOf(after), movedM, fromRegisterM, rules, rounds, resultsChange }, commute: after };
}

/** Who corrected, as the employee reads it. */
/** W2: who the news names is who applied the correction: the person only when they did it themselves (a desk approval reads "The mobility desk corrected"). */
const whoOf = (origin: AddressChangeOrigin, by: string, employeeId: string): 'self' | 'desk' | 'hr' => (by === employeeId || by === `employee:${employeeId}` ? 'self' : origin === 'hr' ? 'hr' : 'desk');

/**
 * Saves a correction (at once, no date) and what follows. `existing`: an employee's correction
 * the desk now approves (its record is updated, not a new one).
 */
export async function applyCorrection(svc: Service, e: Employee, home: HomeAddress, by: string, opts: { origin: AddressChangeOrigin; appealOf?: string; askId?: string; note?: string; existing?: AddressChangeRequest; preview?: CorrectionPreview; commute?: CommuteRecord | null; event?: RequestEvent }): Promise<AddressChangeRequest> {
  // The commute the preview computed from the new home is the one saved (computed once, not twice).
  const computed = opts.preview ? null : await previewCorrection(svc, e, home);
  const preview = opts.preview ?? computed!.preview;
  const commute = computed ? computed.commute : opts.commute;
  const today = svc.today();
  // Another correction of the person still waiting is replaced by this one.
  for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === e.id && y.status === 'pending' && y.kind === 'correction' && y.id !== opts.existing?.id)) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
  const moved = await moveHome(svc, e, home, by, { corrected: true, ...(opts.event ? { event: opts.event } : {}), ...(commute !== undefined ? { commute } : {}) });
  // Published results that would now be better: to the desk (Q3), not the appealed request (decided in the appeal).
  const reviews: string[] = [];
  for (const x of preview.rounds) {
    if (x.requestId === opts.appealOf) continue;
    const better = (x.after.granted && !x.before.granted) || (x.after.tier !== null && x.before.tier !== null && x.after.tier < x.before.tier && !x.before.granted);
    if (!better) continue;
    const r = svc.db.get('requests', x.requestId);
    if (!r || r.status === 'granted' || r.inbox.includes('addressCorrected')) continue;
    const sentence = reviewSentence();
    svc.db.put('requests', { ...r, inbox: [...r.inbox, 'addressCorrected'], history: [...r.history, { at: svc.now, by, kind: 'note', status: r.status, text: sentence.en!, sentence }] });
    reviews.push(r.id);
  }
  const base: AddressChangeRequest = opts.existing ?? { id: svc.db.nextId('AC'), employeeId: e.id, createdAt: svc.now, current: e.home, requested: home, effectiveOn: today, status: 'approved' };
  const { needsDesk: _n, ...rest } = base;
  const record: AddressChangeRequest = {
    ...rest,
    requested: home,
    status: 'approved',
    kind: 'correction',
    origin: opts.existing?.origin ?? opts.origin,
    decidedAt: svc.now,
    decidedBy: by,
    appliedOn: today,
    affects: moved.affects,
    ...(reviews.length ? { reviews } : {}),
    ...(opts.appealOf ? { appealOf: opts.appealOf } : {}),
    ...(opts.askId ? { askId: opts.askId } : {}),
    ...(opts.note ? { note: opts.note } : {}),
  };
  svc.db.put('addressChanges', record);
  const ask = (opts.askId ? svc.db.get('addressAsks', opts.askId) : undefined) ?? openAsk(svc.db.all('addressAsks'), e.id);
  if (ask && ask.status === 'open') answerAsk(svc, ask, 'corrected', record.id);
  notifyEmployee(svc, correctionNews(e.id, whoOf(record.origin!, by, e.id), homeLine(home), { reviews: reviews.length }));
  return record;
}

/** Marks an ask answered. */
export function answerAsk(svc: Service, ask: AddressAsk, answer: NonNullable<AddressAsk['answer']>, changeId?: string): AddressAsk {
  return svc.db.put('addressAsks', { ...ask, status: 'answered', answer, answeredAt: svc.now, ...(changeId ? { changeId } : {}) });
}

/** AG3: asks one person to confirm their home; an open ask is kept, not doubled. */
export function askToConfirm(svc: Service, e: Employee, by: string, text?: string): AddressAsk {
  const open = openAsk(svc.db.all('addressAsks'), e.id);
  if (open) return open;
  // Sim run 3: never after the run of the round the person's request waits for.
  const dueOn = askDueOn(workCalendar(svc.config, e.siteId).add(svc.today(), ADDRESS_ASK_WORKING_DAYS), svc.today(), svc.requestsOf(e.id), svc.db.all('rounds'), e);
  const ask: AddressAsk = { id: svc.db.nextId('AA'), employeeId: e.id, createdAt: svc.now, by, dueOn, status: 'open', ...(text?.trim() ? { text: text.trim() } : {}) };
  svc.db.put('addressAsks', ask);
  notifyEmployee(svc, askNews(ask));
  return ask;
}

/** The one reminder for asks past their date (the clock moved). Returns the ask ids reminded. */
export function remindAsks(svc: Service): string[] {
  const out: string[] = [];
  for (const a of asksToRemind(svc.db.all('addressAsks'), svc.today())) {
    if (!svc.db.get('employees', a.employeeId)) continue;
    svc.db.put('addressAsks', { ...a, remindedAt: svc.now });
    notifyEmployee(svc, askNews(a, true));
    out.push(a.id);
  }
  return out;
}

/**
 * A pin fix made outside `applyCorrection` (the Employees list, the request's "Fix address"): kept
 * as a correction record so the person page and the employee read who changed what (AG0).
 */
export function recordPinFix(svc: Service, employeeId: string, before: HomeAddress, home: HomeAddress, by: string, affects?: AddressChangeRequest['affects']): AddressChangeRequest {
  const a: AddressChangeRequest = { id: svc.db.nextId('AC'), employeeId, createdAt: svc.now, current: before, requested: home, effectiveOn: svc.today(), status: 'approved', kind: 'correction', origin: 'desk', decidedAt: svc.now, decidedBy: by, appliedOn: svc.today(), ...(affects ? { affects } : {}) };
  svc.db.put('addressChanges', a);
  const ask = openAsk(svc.db.all('addressAsks'), employeeId);
  if (ask) answerAsk(svc, ask, 'corrected', a.id);
  return a;
}
