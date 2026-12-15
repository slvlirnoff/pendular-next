/**
 * After the desk fixes an address (R2, B2-03): every request waiting on it goes where its offer
 * says, through the engine's routing (`routeOf`, `backToRound`, `runRoute`). A yearly permit goes
 * back to its round with its original submission date (not late), out of the inbox.
 */
import type { AddressChangeRequest, Employee, HomeAddress, ParkingRequest, RequestEvent } from '@pareto/parking/types';
import type { CommuteRecord } from '@pareto/parking/fixtures';
import { addressSetSentence, answeredByAddress, awaitingMove, correctedSentence, dueMoves, recheckAfterMove, waitingOnOfRequest } from '@pareto/parking/contract';
import { engine } from './engine.js';
import type { Service } from '../service.js';
import { forgetSaved } from '../saved.js';
import { SourceUnavailable } from '../sources.js';
import { L } from '../util.js';

export type AfterAddress = 'round' | 'decide' | 'granted' | 'refused' | 'stays';

const threadOf = (svc: Service, id: string) => svc.db.by('messages', 'request', (m) => m.requestId).get(id) ?? [];

/** Routes one request once its address is fixed; returns where it went. */
function routeOne(svc: Service, x: ParkingRequest, event: RequestEvent | undefined, by: string): AfterAddress {
  const offer = svc.offerOf(x);
  // Sim run 5 (T-007): the history says the address was saved, and the desk's open question on it is answered.
  const sentence = addressSetSentence(svc.employee(x.employeeId).home);
  const set: RequestEvent = event ?? { at: svc.now, by, kind: 'note', status: x.status, text: sentence.en, sentence };
  for (const m of answeredByAddress(threadOf(svc, x.id), svc.now)) svc.db.put('messages', m);
  const r: ParkingRequest = { ...x, inbox: x.inbox.filter((y) => y !== 'addressFailed'), history: [...x.history, set] };
  if (r.status === 'granted' || r.status === 'refused' || r.status === 'waitlisted') {
    svc.db.put('requests', r);
    return 'stays';
  }
  // Eligibility again, from the new home: a hard failure refuses it now (e.g. inside the exclusion zone).
  const rules = engine.evaluate(offer.eligibility, svc.subject(r.employeeId, r));
  if (!rules.pass && !rules.needsCheck.length) {
    const sentence = L(`Not attributed: ${rules.failing.map((f) => f.en ?? f.fr).join('; ')}.`, `Pas accordé : ${rules.failing.map((f) => f.fr).join(' ; ')}.`);
    svc.db.put('requests', { ...r, status: 'refused', inbox: [], decision: { at: svc.now, by: 'system', outcome: 'refused', sentence } });
    svc.takeBack(r);
    return 'refused';
  }
  if (offer.process === 'tieredRound') {
    const back = engine.backToRound(r.inbox.includes('manualProcess') ? { ...r, inbox: r.inbox.filter((y) => y !== 'manualProcess') } : r, svc.db.all('rounds'));
    if (back) {
      svc.db.put('requests', back);
      return back.inbox.length ? 'stays' : 'round';
    }
    // Its round is published: the desk decides it.
    svc.db.put('requests', { ...r, status: 'needsCheck', inbox: [...new Set([...r.inbox, 'manualProcess' as const])] });
    return 'decide';
  }
  if (r.inbox.length) {
    svc.db.put('requests', r);
    return 'stays';
  }
  const saved = svc.apply(engine.runRoute({ ...r, status: 'submitted' }, svc.ctx([r])), by);
  return saved.status === 'granted' ? 'granted' : saved.status === 'refused' ? 'refused' : saved.inbox.includes('manualProcess') ? 'decide' : 'stays';
}

/** Routes every request of the person waiting on the address; returns where `focus` went. */
export function afterAddressFix(svc: Service, employeeId: string, by: string, focus?: string, event?: RequestEvent): AfterAddress {
  let out: AfterAddress = 'stays';
  for (const x of svc.requestsOf(employeeId).filter((y) => y.inbox.includes('addressFailed'))) {
    const v = routeOne(svc, x, event, by);
    if (x.id === focus) out = v;
    const r = svc.request(x.id);
    const waitingOn = waitingOnOfRequest(r, threadOf(svc, x.id));
    if ((r.waitingOn ?? null) !== waitingOn) svc.db.put('requests', { ...r, waitingOn });
  }
  return out;
}

/** The commute from the person's home (null: no pin, or the source cannot compute it). */
export async function commuteFrom(svc: Service, e: Employee) {
  return e.home.location ? svc.opts.commutes.forEmployee(e, svc.site(e.siteId)).catch((err: unknown) => (err instanceof SourceUnavailable ? null : Promise.reject(err))) : null;
}

/**
 * A new home for the person (T8): an approved address change, a pin moved on A6 or fixAddress.
 * Saves it, forgets the Paths trips and Pareto comparison asked from the old home (T9, fetched
 * again on the next view), computes the commute again (a commute that cannot be computed is
 * dropped, not kept from the old home: B6-03), routes the requests waiting on the address (R2),
 * and sends to the desk the open and granted requests whose rules no longer pass (a notice, not
 * a withdrawal). Returns where `focus` went and what went to the desk.
 */
export async function moveHome(svc: Service, e: Employee, home: HomeAddress, by: string, opts: { focus?: string; event?: RequestEvent; corrected?: boolean; commute?: CommuteRecord | null } = {}): Promise<{ variant: AfterAddress; affects: { requestIds: string[]; grantIds: string[] } }> {
  // B2: a point the desk or the person placed (or confirmed) is no longer "far from its town".
  const { farFromTownKm: _far, ...placed } = home;
  const next: Employee = { ...e, home: home.geocoder === 'desk' || home.geocoder === 'employee' || home.confirmed ? placed : home };
  svc.db.put('employees', next);
  forgetSaved(svc, e.id);
  // Sim run 3: a correction just previewed passes the commute it computed (a live Paths answer can take long).
  const rec = opts.commute !== undefined ? opts.commute : await commuteFrom(svc, next);
  for (const r of svc.db.all('commutes').filter((x) => x.employeeId === e.id)) svc.db.remove('commutes', `${r.employeeId}@${r.siteId}`);
  if (rec) svc.db.put('commutes', rec);
  const waiting = svc.requestsOf(e.id).filter((r) => r.inbox.includes('addressFailed')).map((r) => r.id);
  const variant = afterAddressFix(svc, e.id, by, opts.focus, opts.event);
  const flagged = recheckAfterMove({ employee: next, commute: rec, requests: svc.requestsOf(e.id), grants: svc.activeGrants(e.id), offers: svc.db.all('offers'), now: svc.now, by, config: svc.config, offerOf: (r) => svc.offerOf(r), ...(opts.corrected ? { sentence: correctedSentence } : {}) });
  for (const r of flagged) svc.db.put('requests', r);
  const ids = new Set([...waiting, ...flagged.map((r) => r.id)]);
  return { variant, affects: { requestIds: [...ids], grantIds: svc.activeGrants(e.id).filter((g) => ids.has(g.requestId)).map((g) => g.id) } };
}

/**
 * The desk approves a new home (an employee's ask, or one the desk enters): it takes effect on the
 * move date (Cyprien, 10 Dec). Today or earlier: moved now. Later: the change is kept approved
 * with the home to apply (`approvedHome`), and `applyDueMoves` moves the person when the demo
 * clock reaches the date. Another approved change of the person still waiting is cancelled.
 */
export async function approveMove(svc: Service, a: AddressChangeRequest, home: HomeAddress, by: string): Promise<AddressChangeRequest> {
  for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === a.employeeId && y.id !== a.id && awaitingMove(y))) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
  if (a.effectiveOn > svc.today()) {
    // Rounds for days from the move read the person here before it applies: keep the commute from the new home.
    const e = svc.employee(a.employeeId);
    const approvedCommute = await commuteFrom(svc, { ...e, home });
    return svc.db.put('addressChanges', { ...a, status: 'approved', approvedHome: home, approvedCommute });
  }
  const moved = await moveHome(svc, svc.employee(a.employeeId), home, by);
  const { approvedHome: _h, approvedCommute: _c, ...rest } = a;
  return svc.db.put('addressChanges', { ...rest, status: 'approved', appliedOn: svc.today(), affects: moved.affects });
}

/** Moves the people whose approved move date has come (the demo clock moved). Returns the changes applied. */
export async function applyDueMoves(svc: Service): Promise<string[]> {
  const out: string[] = [];
  for (const a of dueMoves(svc.db.all('addressChanges'), svc.today())) {
    const moved = await moveHome(svc, svc.employee(a.employeeId), a.approvedHome!, 'system');
    const { approvedHome: _h, approvedCommute: _c, ...rest } = a;
    svc.db.put('addressChanges', { ...rest, appliedOn: svc.today(), affects: moved.affects });
    out.push(a.id);
  }
  return out;
}
