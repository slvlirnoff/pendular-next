import type { Problem } from './smapi.js';

export interface OsdmClientOptions {
  /** Base URL of the OSDM API, without trailing slash. */
  base: string;
  /** OAuth2 token endpoint (client credentials). Without it no Authorization header is sent. */
  tokenUrl?: string;
  clientId?: string;
  clientSecret?: string;
  /** Azure AD style scope, e.g. `api://smapi/.default`. */
  scope?: string;
  /** OSDM `Requestor` header. */
  requestor?: string;
  acceptLanguage?: string;
  /** Extra headers on every call, e.g. X-Plaza-Basket. */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  /** Abort after this many ms (default 15 s). */
  timeoutMs?: number;
}

export class OsdmError extends Error {
  constructor(readonly status: number, readonly problems: Problem[], readonly body: unknown, readonly path: string) {
    super(`OSDM ${path} → ${status}${problems[0]?.title ? `: ${problems[0].title}` : ''}`);
  }
}

export interface CallOptions {
  headers?: Record<string, string>;
  idempotencyKey?: string;
  query?: Record<string, string | undefined>;
}

/** A small OSDM client: token caching, OSDM headers, Problem errors. Same code against the mocks and the real gateways. */
export function createOsdmClient(opts: OsdmClientOptions) {
  const f = opts.fetch ?? fetch;
  let token: { value: string; until: number } | null = null;

  async function bearer(): Promise<string | null> {
    if (!opts.tokenUrl) return null;
    if (token && token.until > Date.now() + 30_000) return token.value;
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: opts.clientId ?? '', client_secret: opts.clientSecret ?? '' });
    if (opts.scope) body.set('scope', opts.scope);
    const res = await f(opts.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    if (!res.ok) throw new OsdmError(res.status, [], await res.text(), 'token');
    const j = (await res.json()) as { access_token: string; expires_in?: number };
    token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  async function call<T>(method: string, path: string, body?: unknown, o: CallOptions = {}, retried = false): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...opts.headers, ...o.headers };
    if (opts.requestor) headers['Requestor'] = opts.requestor;
    if (opts.acceptLanguage) headers['Accept-Language'] = opts.acceptLanguage;
    if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const t = await bearer();
    if (t) headers['authorization'] = `Bearer ${t}`;
    const q = o.query ? Object.entries(o.query).filter(([, v]) => v !== undefined) as [string, string][] : [];
    const url = `${opts.base}${path}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
    const res = await f(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000) });
    if (res.status === 401 && t) {
      // A token the provider no longer knows (it restarted or was reset): refused before any work, so ask once more.
      token = null;
      if (!retried) return call<T>(method, path, body, o, true);
    }
    const text = await res.text();
    const json = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const problems = Array.isArray((json as { problems?: Problem[] })?.problems) ? (json as { problems: Problem[] }).problems : json && typeof json === 'object' && 'title' in json ? [json as Problem] : [];
      throw new OsdmError(res.status, problems, json ?? text, path);
    }
    return json as T;
  }

  return {
    call,
    get: <T>(path: string, o?: CallOptions) => call<T>('GET', path, undefined, o),
    post: <T>(path: string, body: unknown, o?: CallOptions) => call<T>('POST', path, body, o),
    patch: <T>(path: string, body: unknown, o?: CallOptions) => call<T>('PATCH', path, body, o),
    delete: <T = void>(path: string, o?: CallOptions) => call<T>('DELETE', path, undefined, o),
    /** Copy with other default headers, e.g. per basket. */
    with: (headers: Record<string, string>) => createOsdmClient({ ...opts, headers: { ...opts.headers, ...headers } }),
  };
}
export type OsdmClient = ReturnType<typeof createOsdmClient>;

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}
