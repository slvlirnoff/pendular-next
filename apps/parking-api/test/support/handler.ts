/**
 * MK (15 Dec 2026): the browser mock is gone; tests that called it ask the parking API instead,
 * through the same small shapes: `handle({ method, url, headers, body })` and a fetch for the typed
 * client. Each call goes to the Hono app in process (no server, no port).
 */
import type { Fixtures } from '@pareto/parking/fixtures';
import type { FetchLike } from '@pareto/parking/contract';
import { createApp } from '../../src/app.js';

export interface HandleRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}
export interface HandleResponse {
  status: number;
  body: unknown;
  contentType: string;
}
export interface ApiHandler {
  handle(req: HandleRequest): Promise<HandleResponse>;
  app: ReturnType<typeof createApp>;
}

/** The parking API on these fixtures (the classic seed), answering one request at a time. */
export function apiHandler(fx: Fixtures): ApiHandler {
  const app = createApp(fx);
  return {
    app,
    async handle({ method, url, headers = {}, body }) {
      const res = await app.request(url, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('json')) {
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null, contentType };
      }
      if (contentType.startsWith('text/')) return { status: res.status, body: await res.text(), contentType };
      return { status: res.status, body: new Uint8Array(await res.arrayBuffer()), contentType };
    },
  };
}

/** A fetch for the typed client (`createClient({ fetch })`) that answers from the API in process. */
export function apiFetch(api: ApiHandler | Fixtures): FetchLike {
  const app = 'app' in api ? api.app : createApp(api);
  return async (url, init) => {
    const res = await app.request(url, { method: init.method, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}) });
    return res as unknown as Awaited<ReturnType<FetchLike>>;
  };
}
