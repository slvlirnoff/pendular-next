import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import { bus, type DemoEvent, type Direction, type Partner } from './log.js';
import { consolePage } from './console.js';

export const BASKET_HEADER = 'x-plaza-basket';

/** A switch on a mock's console that makes the partner fail on purpose. */
export interface FaultDef {
  name: string;
  label: string;
  kind: 'bool' | 'number';
  /** For numbers: what the value means (seconds ...). */
  unit?: string;
  default: boolean | number;
}

export interface MockInfo {
  partner: Exclude<Partner, 'mail' | 'plaza'>;
  /** Shown on pages and consoles, e.g. "SwissPass login". */
  title: string;
  /** What the mock stands in for. */
  imitates: string;
  port: number;
  publicUrl: string;
  hubUrl: string;
}

export type Vars = { summary?: string; basket?: string; reqBody?: unknown; skipLog?: boolean };
export type Env = { Variables: Vars };

export class Faults {
  private values = new Map<string, boolean | number>();
  constructor(readonly defs: FaultDef[]) { this.reset(); }
  reset(): void { for (const d of this.defs) this.values.set(d.name, d.default); }
  on(name: string): boolean { return !!this.values.get(name); }
  num(name: string): number { return Number(this.values.get(name) ?? 0); }
  set(name: string, v: unknown): boolean {
    const d = this.defs.find((x) => x.name === name);
    if (!d) return false;
    this.values.set(name, d.kind === 'bool' ? v === true || v === 'true' || v === 1 : Math.max(0, Number(v) || 0));
    return true;
  }
  all(): (FaultDef & { value: boolean | number })[] {
    return this.defs.map((d) => ({ ...d, value: this.values.get(d.name)! }));
  }
}

export interface Mock {
  info: MockInfo;
  app: Hono<Env>;
  faults: Faults;
  reset(): void;
  /** What this partner holds, for the console and the panel's partner tab. */
  state(basket?: string): unknown;
}

/** Who may reset or flip faults: anyone when DEMO_ADMIN_TOKEN is unset (dev, public demo), else the token holder. */
export function adminOk(c: Context): boolean {
  const t = process.env.DEMO_ADMIN_TOKEN;
  return !t || c.req.header('x-demo-admin') === t;
}

const HIDDEN_HEADERS = new Set(['cookie', 'connection', 'accept-encoding', 'content-length', 'host', 'user-agent', 'accept']);

export function pickHeaders(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((v, k) => {
    if (HIDDEN_HEADERS.has(k)) return;
    out[k] = k === 'authorization' ? `${v.slice(0, 18)}…` : v;
  });
  return out;
}

function parseMaybe(text: string, type: string | null | undefined): unknown {
  if (!text) return undefined;
  if (type?.includes('json')) {
    try { return JSON.parse(text); } catch { return text; }
  }
  if (type?.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  if (type?.includes('html')) return '(HTML page)';
  if (type && !type.startsWith('text')) return `(${type})`;
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}

/** Records each call the partner receives: method, path, status, latency, bodies, a plain-words summary. */
export function recorder(partner: Partner, skip: (path: string) => boolean): MiddlewareHandler<Env> {
  return async (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (skip(path) || c.req.method === 'OPTIONS') return next();
    const t0 = performance.now();
    const ctype = c.req.header('content-type');
    let reqBody: unknown;
    if (c.req.method !== 'GET' && c.req.method !== 'DELETE') {
      const text = await c.req.raw.clone().text();
      reqBody = parseMaybe(text, ctype);
      if (partner === 'swisspass' || partner === 'smapi' || partner === 'ondemand') {
        if (reqBody && typeof reqBody === 'object' && 'client_secret' in reqBody) (reqBody as Record<string, string>).client_secret = '••••';
        if (reqBody && typeof reqBody === 'object' && 'code_verifier' in reqBody) (reqBody as Record<string, string>).code_verifier = '••••';
      }
    }
    const basketHeader = c.req.header(BASKET_HEADER) ?? c.req.query('demo_basket') ?? undefined;
    if (basketHeader) c.set('basket', basketHeader);
    await next();
    if (c.get('skipLog')) return;
    const res = c.res;
    let resBody: unknown;
    try { resBody = parseMaybe(await res.clone().text(), res.headers.get('content-type')); } catch { /* stream */ }
    const q = new URL(c.req.url).search;
    bus.add({
      partner,
      direction: 'inbound',
      method: c.req.method,
      path: path + (c.req.method === 'GET' && q ? q.slice(0, 120) : ''),
      status: res.status,
      ms: Math.round(performance.now() - t0),
      summary: c.get('summary') ?? defaultSummary(c.req.method, path, res.status),
      basketId: c.get('basket') ?? undefined,
      request: { headers: pickHeaders(c.req.raw.headers), body: reqBody },
      response: { body: resBody },
    });
  };
}

function defaultSummary(method: string, path: string, status: number): string {
  if (status >= 500) return 'Failed on the partner side';
  if (status >= 400) return 'Refused';
  return `${method} ${path}`;
}

/** An event the partner sends out (webhook, redirect) or a note, written straight to the bus. */
export function note(partner: Partner, direction: Direction, summary: string, extra: Partial<DemoEvent> = {}): DemoEvent {
  return bus.add({ partner, direction, summary, ...extra });
}

/** The shared console routes every mock serves under /console. */
export function mountConsole(app: Hono<Env>, mock: () => Mock, extraClientJs: string): void {
  app.get('/console', (c) => {
    c.set('skipLog', true);
    const m = mock();
    return c.html(consolePage(m.info, extraClientJs));
  });
  app.get('/console/state', (c) => {
    c.set('skipLog', true);
    return c.json({ state: mock().state(c.req.query('basket') || undefined), faults: mock().faults.all() });
  });
  app.get('/console/events', (c) => {
    c.set('skipLog', true);
    const m = mock();
    return sseOf(c, [m.info.partner], c.req.query('basket') || undefined, c.req.query('since') || undefined);
  });
  app.post('/console/reset', (c) => {
    c.set('skipLog', true);
    if (!adminOk(c)) return c.json({ error: 'X-Demo-Admin required' }, 403);
    mock().reset();
    return c.json({ ok: true });
  });
  app.get('/console/faults', (c) => {
    c.set('skipLog', true);
    return c.json(mock().faults.all());
  });
  app.post('/console/faults', async (c) => {
    c.set('skipLog', true);
    if (!adminOk(c)) return c.json({ error: 'X-Demo-Admin required' }, 403);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const m = mock();
    const changed: string[] = [];
    for (const [k, v] of Object.entries(body)) if (m.faults.set(k, v)) changed.push(k);
    if (changed.length) note(m.info.partner, 'note', `Fault switches changed: ${changed.map((k) => `${k} = ${String(m.faults.all().find((f) => f.name === k)?.value)}`).join(', ')}`);
    return c.json(m.faults.all());
  });
}

/** Server-Sent Events of the bus: replay (optionally after `since`), then live. */
export function sseOf(c: Context, partners: Partner[] | null, basket?: string, since?: string) {
  return streamSSE(c, async (stream) => {
    const want = (e: DemoEvent) => (!partners || partners.includes(e.partner)) && (!basket || e.basketId === basket);
    for (const e of bus.list({ partner: partners ?? undefined, basket, since, limit: 400 })) {
      await stream.writeSSE({ event: 'event', data: JSON.stringify(e), id: e.id });
    }
    let open = true;
    const queue: DemoEvent[] = [];
    let wake: (() => void) | null = null;
    const off = bus.subscribe((e) => {
      if (!want(e)) return;
      queue.push(e);
      wake?.();
    });
    stream.onAbort(() => { open = false; off(); wake?.(); });
    while (open) {
      while (queue.length) {
        const e = queue.shift()!;
        await stream.writeSSE({ event: 'event', data: JSON.stringify(e), id: e.id });
      }
      await new Promise<void>((r) => {
        wake = r;
        setTimeout(r, 15_000);
      });
      wake = null;
      if (open && !queue.length) await stream.writeSSE({ event: 'ping', data: '{}' });
    }
    off();
  });
}

/** OSDM Problem response (RFC 7807 shape, wrapped the way OSDM collections carry it). */
export function problem(c: Context, status: number, code: string, title: string, detail?: string) {
  return c.json({ problems: [{ code, type: `https://osdm.io/problems/${code}`, title, status, detail }] }, status as 400);
}

export function cors(): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': c.req.header('origin') ?? '*',
          'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
          'access-control-allow-headers': c.req.header('access-control-request-headers') ?? '*',
          'access-control-allow-credentials': 'true',
          'access-control-max-age': '600',
        },
      });
    }
    await next();
    c.res.headers.set('access-control-allow-origin', c.req.header('origin') ?? '*');
    c.res.headers.set('access-control-allow-credentials', 'true');
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Plain-words time in Europe/Zurich, e.g. "10:12". */
export function hm(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}
export function dayHm(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
