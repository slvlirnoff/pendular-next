import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { Budget, embedAccess, ownOrigins, parseSites } from '../src/embed.js';

const SITES = parseSites('hotel-7Hq2=https://www.hotel.example, https://hotel.example/; tryout-x81=*; bad key=https://x.example');

function app(perMinute = 60, now?: () => number) {
  const a = new Hono();
  a.use('/api/paths/*', embedAccess(SITES, new Budget(perMinute, now), ownOrigins));
  a.post('/api/paths/trips', (c) => c.json({ trips: [] }));
  return a;
}
const ask = (a: Hono, headers: Record<string, string>, method = 'POST') => a.request('http://paths.example.ch/api/paths/trips', { method, headers: { host: 'paths.example.ch', ...headers } });

describe('site keys', () => {
  it('reads the list, and leaves out what is malformed', () => {
    expect(SITES).toEqual([
      { key: 'hotel-7Hq2', origins: ['https://www.hotel.example', 'https://hotel.example'] },
      { key: 'tryout-x81', origins: ['*'] },
    ]);
  });

  it('lets the planner’s own pages through, with or without an Origin', async () => {
    expect((await ask(app(), {})).status).toBe(200);
    const own = await ask(app(), { origin: 'https://paths.example.ch' });
    expect(own.status).toBe(200);
    expect(own.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('answers another site with its key, and says which origin may read', async () => {
    const res = await ask(app(), { origin: 'https://www.hotel.example', 'x-paths-key': 'hotel-7Hq2' });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://www.hotel.example');
    expect(res.headers.get('vary')).toContain('Origin');
  });

  it('refuses a key on an address it is not for, and a page without a key', async () => {
    expect((await ask(app(), { origin: 'https://evil.example', 'x-paths-key': 'hotel-7Hq2' })).status).toBe(403);
    expect((await ask(app(), { origin: 'https://www.hotel.example' })).status).toBe(403);
    expect((await ask(app(), { origin: 'https://anywhere.example', 'x-paths-key': 'tryout-x81' })).status).toBe(200);
  });

  it('answers the preflight for any origin some key admits', async () => {
    const ok = await ask(app(), { origin: 'https://hotel.example', 'access-control-request-method': 'POST' }, 'OPTIONS');
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-headers')).toContain('x-paths-key');
  });

  it('keeps each key within its budget, refilled over the minute', async () => {
    let t = 0;
    const a = app(2, () => t);
    const h = { origin: 'https://www.hotel.example', 'x-paths-key': 'hotel-7Hq2' };
    expect((await ask(a, h)).status).toBe(200);
    expect((await ask(a, h)).status).toBe(200);
    const over = await ask(a, h);
    expect(over.status).toBe(429);
    expect(over.headers.get('access-control-allow-origin')).toBe('https://www.hotel.example');
    t = 30_000;
    expect((await ask(a, h)).status).toBe(200);
  });
});
