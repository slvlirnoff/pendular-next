/**
 * After the desk fixes an address (R2, B2-03): every request waiting on it goes where its offer
 * says, through the engine's routing (`routeOf`, `backToRound`, `runRoute`). A yearly permit goes
 * back to its round with its original submission date (not late), out of the inbox.
 */
import type { ParkingRequest, RequestEvent } from '@pareto/parking/types';
import { engine } from './engine.js';
import type { Service } from '../service.js';
import { L } from '../util.js';

export type AfterAddress = 'round' | 'decide' | 'granted' | 'refused' | 'stays';

/** Routes one request once its address is fixed; returns where it went. */
function routeOne(svc: Service, x: ParkingRequest, event: RequestEvent | undefined, by: string): AfterAddress {
  const offer = svc.offer(x.offerId);
  const r: ParkingRequest = { ...x, inbox: x.inbox.filter((y) => y !== 'addressFailed'), history: event ? [...x.history, event] : x.history };
  if (r.status === 'granted' || r.status === 'refused' || r.status === 'waitlisted') {
    svc.db.put('requests', r);
    return 'stays';
  }
  // Eligibility again, from the new home: a hard failure refuses it now (e.g. inside the exclusion zone).
  const rules = engine.evaluate(offer.eligibility, svc.subject(r.employeeId, r));
  if (!rules.pass && !rules.needsCheck.length) {
    const sentence = L(`Not granted: ${rules.failing.map((f) => f.en ?? f.fr).join('; ')}.`, `Pas accordé : ${rules.failing.map((f) => f.fr).join(' ; ')}.`);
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
  }
  return out;
}
