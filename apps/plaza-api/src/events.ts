/** Plaza's own timeline: saved for the admin, streamed to the Behind the scenes panel. */
import { randomUUID } from 'node:crypto';
import type { PlazaEvent } from './domain/types.js';
import type { Store } from './store.js';

export type Listener = (e: PlazaEvent) => void;

export function eventBus(store: Store) {
  const listeners = new Set<Listener>();
  let pending: Promise<unknown> = Promise.resolve();
  return {
    log(e: Omit<PlazaEvent, 'id' | 'ts'>): PlazaEvent {
      const full: PlazaEvent = { id: randomUUID(), ts: new Date().toISOString(), ...e };
      pending = pending.then(() => store.addEvent(full)).catch((err) => console.error('event not saved', err));
      for (const l of listeners) l(full);
      return full;
    },
    on(l: Listener): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** Waits until every event so far is saved (tests, reset). */
    flush: () => pending,
  };
}
export type EventBus = ReturnType<typeof eventBus>;

/** Same JSON as the mocks' console events (partner-contract.md), with partner "plaza". */
export function consoleEvent(e: PlazaEvent) {
  return {
    id: e.id,
    ts: e.ts,
    partner: e.source === 'plaza' || e.source === 'mail' ? 'plaza' : e.source,
    direction: e.direction,
    method: e.method ?? '',
    path: e.path ?? '',
    status: e.status ?? 0,
    ms: e.ms ?? 0,
    summary: e.summary,
    type: e.type,
    ...(e.basketId ? { basketId: e.basketId } : {}),
  };
}
