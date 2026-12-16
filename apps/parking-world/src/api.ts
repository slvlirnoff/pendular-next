/**
 * The world's only way to change the tool: the parking API, in process (no HTTP). Every write goes
 * through the same checks, audit log and history as a person's click. Reads of the tool's state for
 * the world's own decisions go to the store directly (they change nothing and would cost thousands
 * of calls a day).
 */
import type { Fixtures } from '@pareto/parking/fixtures';
import { openApp, type ParkingApi } from '../../parking-api/src/app.js';

export interface CallResult<T = unknown> {
  status: number;
  body: T;
}

export interface ToolLog {
  /** Writes by route and status ("POST /api/me/bookings 200": 412). */
  calls: Record<string, number>;
  /** Refusals kept as examples (first few per route and code). */
  refusals: { at: string; who: string; route: string; status: number; error: string }[];
}

export class Tool {
  readonly log: ToolLog = { calls: {}, refusals: [] };
  private constructor(readonly api: ParkingApi) {}

  static async open(fx: Fixtures, startState?: string, opts: { background?: boolean } = {}): Promise<Tool> {
    // The in-process API: memory store, recorded commutes and geocoder, no live services.
    // startState: a saved state (a world run's state.json) instead of the seed.
    // The audit trail is stamped with the demo clock (the year's dates), not the machine's.
    const ref: { api?: ParkingApi } = {};
    ref.api = await openApp(fx, { ...(startState ? { startState } : {}), ...(opts.background === false ? { background: false } : {}), auditClock: () => new Date(ref.api ? ref.api.service.now : Date.now()) });
    return new Tool(ref.api);
  }

  /** Every audit line the run wrote (W4: saved next to the state, loaded by the API at start). */
  async auditLines(): Promise<unknown[]> {
    await this.api.service.auditLog?.flush();
    return (this.api.store.audit as { saved?: unknown[] }).saved ?? [];
  }

  get db() {
    return this.api.service.db;
  }
  get service() {
    return this.api.service;
  }
  get now(): string {
    return this.api.service.now;
  }

  async call<T = unknown>(method: string, path: string, who: string, body?: unknown): Promise<CallResult<T>> {
    const first = await this.raw<T>(method, path, who, body);
    // SV3: an offer that needs the usual week first: the person confirms it (as pre-filled) and asks again.
    if (first.status === 409 && (first.body as { error?: string } | null)?.error === 'surveyFirst' && method === 'POST' && path === '/api/me/requests') {
      const v = await this.raw<{ prefill: { week: Record<string, { main: string }>; car?: { fuel?: string; occupants: number } } }>('GET', '/api/me/week-check', who);
      if (v.status !== 200) return first;
      const week = Object.fromEntries(Object.entries(v.body.prefill.week).map(([d, x]) => [d, { main: x.main }]));
      const drives = Object.values(week).some((x) => ['carAlone', 'carpool', 'parkRail'].includes(x.main));
      const done = await this.raw('PUT', '/api/me/week-check', who, { week, ...(drives ? { car: { fuel: v.body.prefill.car?.fuel ?? 'petrol', occupants: v.body.prefill.car?.occupants ?? 1 } } : {}) });
      if (done.status !== 200) return first;
      return this.raw<T>(method, path, who, body);
    }
    return first;
  }

  private async raw<T = unknown>(method: string, path: string, who: string, body?: unknown): Promise<CallResult<T>> {
    const res = await this.api.app.request(path, {
      method,
      headers: { 'content-type': 'application/json', 'X-Demo-User': who, 'X-Audit-Reason': 'world' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // a file or plain text
    }
    if (method !== 'GET') {
      const route = `${method} ${path.replace(/\?.*$/, '').replace(/\/(R|G|E|BT|FB|EC|DR|PL|B|L|M|T|C|VB|CL)-[\w-]+|\/AC[\w-]+/g, '/:id')}`;
      const key = `${route} ${res.status}`;
      this.log.calls[key] = (this.log.calls[key] ?? 0) + 1;
      if (res.status >= 400) {
        const error = typeof parsed === 'object' && parsed && 'message' in parsed ? String((parsed as { message: unknown }).message) : String(text).slice(0, 200);
        const code = typeof parsed === 'object' && parsed && 'error' in parsed ? String((parsed as { error: unknown }).error) : '';
        if (this.log.refusals.filter((r) => r.route === route && r.error.startsWith(code)).length < 3) this.log.refusals.push({ at: this.now, who, route, status: res.status, error: `${code}: ${error}` });
      }
    }
    return { status: res.status, body: parsed as T };
  }

  /** Move the demo clock (the tool runs the rounds and jobs whose time passed). */
  async clock(now: string): Promise<string[]> {
    const r = await this.call<{ ran: string[] }>('POST', '/api/demo/clock', 'desk-mobility', { now });
    if (r.status !== 200) throw new Error(`clock ${now}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    return r.body.ran ?? [];
  }
}
