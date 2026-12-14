/**
 * The typed client both front ends use. It talks to the parking API over fetch, or, in mock
 * mode (?mock=1), to a function that answers in the browser: the same client either way.
 *
 *   const api = createClient({ user: 'desk-anna' });
 *   const inbox = await api.call('GET /api/desk/inbox', {});
 *   const r = await api.call('GET /api/requests/:id', { params: { id: 'R-0001' } });
 */
import { DEMO_USER_HEADER, AUDIT_REASON_HEADER, DESK_VIEW_HEADER, type ApiError } from './dto.js';
import { fillPath, type Api, type RouteKey } from './routes.js';

type Args<K extends RouteKey> = ([Api[K]['params']] extends [never] ? { params?: undefined } : { params: Api[K]['params'] }) &
  ([Api[K]['query']] extends [never] ? { query?: undefined } : { query?: Api[K]['query'] }) &
  ([Api[K]['body']] extends [never] ? { body?: undefined } : undefined extends Api[K]['body'] ? { body?: Api[K]['body'] } : { body: Api[K]['body'] });

/** `reason` (Q11): the user's words for a change that needs one, sent as X-Audit-Reason. */
export type CallArgs<K extends RouteKey> = Args<K> & { reason?: string };

/** A fetch-like function: the real fetch, or a mock that answers from fixtures. */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  /** For file routes (XLSX, PDF); fetch has it, the mock gives it. */
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

export interface ClientOptions {
  /** Prefix of every path: '' in the browser (same origin or Vite proxy), 'http://127.0.0.1:8789' in node. */
  baseUrl?: string;
  /** Desk user id or employee id sent as X-Demo-User; can be changed with setUser. */
  user?: string;
  /** A3: the desk user looking at this employee's app (sent as X-Demo-View-By). */
  viewBy?: string;
  /** More headers on every call (the employee app's `X-Pendular-App: me`). */
  headers?: Record<string, string>;
  fetch?: FetchLike;
}

export class ApiCallError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError | string,
    readonly route: string,
  ) {
    super(typeof body === 'string' ? `${route}: ${status} ${body}` : `${route}: ${status} ${body.error}: ${body.message}`);
  }
}

export interface ParkingClient {
  call<K extends RouteKey>(key: K, args: CallArgs<K>): Promise<Api[K]['res']>;
  /** A file route's bytes (XLSX, PDF, also CSV) and content type, for a download. */
  download<K extends RouteKey>(key: K, args: CallArgs<K>): Promise<{ bytes: Uint8Array; contentType: string }>;
  setUser(user: string): void;
  readonly user: string | undefined;
}

export function buildQuery(query: Record<string, unknown> | undefined): string {
  if (!query) return '';
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const q = s.toString();
  return q ? `?${q}` : '';
}

export function createClient(opts: ClientOptions = {}): ParkingClient {
  const f: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  let user = opts.user;
  return {
    get user() {
      return user;
    },
    setUser(u) {
      user = u;
    },
    async call(key, args) {
      const [method, path] = key.split(' ') as [string, string];
      const a = args as { params?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; reason?: string };
      const url = (opts.baseUrl ?? '') + fillPath(path, a.params) + buildQuery(a.query);
      const headers: Record<string, string> = { ...opts.headers, accept: 'application/json' };
      if (user) headers[DEMO_USER_HEADER] = user;
      if (opts.viewBy) headers[DESK_VIEW_HEADER] = opts.viewBy;
      if (a.reason?.trim()) headers[AUDIT_REASON_HEADER] = encodeURIComponent(a.reason.trim());
      let body: string | undefined;
      if (a.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(a.body);
      }
      const res = await f(url, { method, headers, body });
      const text = await res.text();
      const isJson = (res.headers.get('content-type') ?? '').includes('json');
      if (!res.ok) throw new ApiCallError(res.status, isJson ? (JSON.parse(text) as ApiError) : text, key);
      return (isJson ? JSON.parse(text) : text) as never;
    },
    async download(key, args) {
      const [method, path] = key.split(' ') as [string, string];
      const a = args as { params?: Record<string, string>; query?: Record<string, unknown>; reason?: string };
      const url = (opts.baseUrl ?? '') + fillPath(path, a.params) + buildQuery(a.query);
      const headers: Record<string, string> = { ...opts.headers, accept: '*/*' };
      if (user) headers[DEMO_USER_HEADER] = user;
      if (opts.viewBy) headers[DESK_VIEW_HEADER] = opts.viewBy;
      // R2 (C-04): a file that leaves the tool says why.
      if (a.reason?.trim()) headers[AUDIT_REASON_HEADER] = encodeURIComponent(a.reason.trim());
      const res = await f(url, { method, headers });
      const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
      if (!res.ok) {
        const text = await res.text();
        throw new ApiCallError(res.status, contentType.includes('json') ? (JSON.parse(text) as ApiError) : text, key);
      }
      const bytes = res.arrayBuffer ? new Uint8Array(await res.arrayBuffer()) : new TextEncoder().encode(await res.text());
      return { bytes, contentType };
    },
  };
}
