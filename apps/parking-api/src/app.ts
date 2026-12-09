/**
 * The parking API (Hono). The skeleton: /api/health, and every other contract route answered from
 * the demo fixtures, so both sites work against a server from day one. The parking API
 * workstream (W3) replaces the fallback route by route with the memory and Postgres stores.
 *
 * No Node API in this file: W3 makes the same app run in the browser for mock mode.
 */
import { Hono } from 'hono';
import { createFixtureApi, DEMO_USER_HEADER, type Health } from '@pareto/parking/contract';
import type { Fixtures } from '@pareto/parking/fixtures';

export function createApp(fixtures: Fixtures): Hono {
  const app = new Hono();
  const fallback = createFixtureApi(fixtures);

  app.get('/api/health', (c) => {
    const sources = [fixtures.company.source, fixtures.employees.source, fixtures.commutes.source];
    const dataSource = sources.every((s) => s === 'synthetic') ? 'synthetic' : sources.every((s) => s === 'recorded') ? 'recorded' : 'mixed';
    return c.json({ ok: true, service: 'parking-api', version: '0.1.0', store: 'fixtures', dataSource } satisfies Health);
  });

  app.all('/api/*', async (c) => {
    const url = new URL(c.req.url);
    const text = c.req.method === 'GET' || c.req.method === 'HEAD' ? '' : await c.req.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      return c.json({ error: 'badRequest', message: 'The body is not valid JSON' }, 400);
    }
    const res = await fallback.handle({
      method: c.req.method,
      url: url.pathname + url.search,
      headers: { [DEMO_USER_HEADER]: c.req.header(DEMO_USER_HEADER) ?? '' },
      body,
    });
    if (res.contentType === 'text/csv') return c.body(String(res.body), res.status as 200, { 'content-type': 'text/csv; charset=utf-8' });
    return c.json(res.body as object, res.status as 200);
  });

  return app;
}
