/**
 * One event bus for the four mocks (they run in one process). Each mock writes its own view of every call;
 * the consoles, the hub and the Behind the scenes panel read it, filtered by partner and basket.
 */
export type Partner = 'swisspass' | 'stripe' | 'smapi' | 'ondemand' | 'mail' | 'plaza';
export type Direction = 'inbound' | 'outbound' | 'webhook' | 'page' | 'note';

export interface DemoEvent {
  id: string;
  ts: string;
  partner: Partner;
  direction: Direction;
  method?: string;
  path?: string;
  status?: number;
  ms?: number;
  /** One line in plain words, shown in the timeline. */
  summary: string;
  basketId?: string;
  request?: { headers?: Record<string, string>; body?: unknown };
  response?: { headers?: Record<string, string>; body?: unknown };
}

type Listener = (e: DemoEvent) => void;

const MAX = 3000;

export class EventBus {
  private events: DemoEvent[] = [];
  private listeners = new Set<Listener>();
  private seq = 0;

  add(e: Omit<DemoEvent, 'id' | 'ts'> & { ts?: string }): DemoEvent {
    const ev: DemoEvent = { id: `${Date.now().toString(36)}-${(++this.seq).toString(36)}`, ts: e.ts ?? new Date().toISOString(), ...e };
    this.events.push(ev);
    if (this.events.length > MAX) this.events.splice(0, this.events.length - MAX);
    for (const l of this.listeners) {
      try { l(ev); } catch { /* a closed stream */ }
    }
    return ev;
  }

  /** Replace an event in place (a webhook delivery that got its answer). */
  update(id: string, patch: Partial<DemoEvent>): void {
    const ev = this.events.find((x) => x.id === id);
    if (!ev) return;
    Object.assign(ev, patch);
    for (const l of this.listeners) {
      try { l(ev); } catch { /* closed */ }
    }
  }

  list(q: { partner?: Partner | Partner[]; basket?: string; since?: string; limit?: number } = {}): DemoEvent[] {
    const parts = q.partner ? (Array.isArray(q.partner) ? q.partner : [q.partner]) : null;
    let out = this.events.filter((e) => (!parts || parts.includes(e.partner)) && matchBasket(e, q.basket));
    if (q.since) {
      const i = out.findIndex((e) => e.id === q.since);
      if (i >= 0) out = out.slice(i + 1);
    }
    return q.limit ? out.slice(-q.limit) : out;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  clear(partner?: Partner): void {
    this.events = partner ? this.events.filter((e) => e.partner !== partner) : [];
  }
}

export function matchBasket(e: DemoEvent, basket?: string): boolean {
  return !basket || e.basketId === basket;
}

export const bus = new EventBus();

/** Short, stable-looking ids: prefix + 14 base36 characters. */
export function newId(prefix: string, len = 14): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (const b of bytes) s += abc[b % abc.length];
  return `${prefix}${s}`;
}

export function money(amountChf: number): string {
  return `CHF ${amountChf.toFixed(2)}`;
}
