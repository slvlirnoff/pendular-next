import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { Budget, clientOf, dropPrefix, embedAccess, ownOrigins, parseSites } from '../src/embed.js';

const SITES = parseSites('hotel-7Hq2=https://www.hotel.example, https://hotel.example/; tryout-x81=*; bad key=https://x.example');

function app(perMinute = 60, now?: () => number, perClient?: number) {
  const a = new Hono();
  a.use('/api/paths/*', embedAccess(SITES, new Budget(perMinute, now), ownOrigins, perClient ? new Budget(perClient, now) : undefined));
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

  it('answers every preflight, so that a refusal reaches the page as a readable 403', async () => {
    const ok = await ask(app(), { origin: 'https://hotel.example', 'access-control-request-method': 'POST' }, 'OPTIONS');
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-headers')).toContain('x-paths-key');
    const unknown = await ask(app(), { origin: 'https://unlisted.example', 'access-control-request-method': 'POST' }, 'OPTIONS');
    expect(unknown.status).toBe(204);
    expect(unknown.headers.get('access-control-allow-origin')).toBe('https://unlisted.example');
    const refused = await ask(app(), { origin: 'https://unlisted.example', 'x-paths-key': 'hotel-7Hq2' });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('access-control-allow-origin')).toBe('https://unlisted.example');
  });

  it('keeps each visitor within their own budget, by the address Caddy saw', async () => {
    const a = app(100, () => 0, 1);
    const from = (ip: string) => ({ origin: 'https://www.hotel.example', 'x-paths-key': 'hotel-7Hq2', 'x-forwarded-for': `6.6.6.6, ${ip}` });
    expect((await ask(a, from('10.0.0.1'))).status).toBe(200);
    expect((await ask(a, from('10.0.0.1'))).status).toBe(429);
    expect((await ask(a, from('10.0.0.2'))).status).toBe(200);
    expect(clientOf('1.1.1.1, 2.2.2.2')).toBe('2.2.2.2');
  });

  it('leaves the site its budget when one visitor goes over theirs', async () => {
    const a = app(2, () => 0, 1);
    const from = (ip: string) => ({ origin: 'https://www.hotel.example', 'x-paths-key': 'hotel-7Hq2', 'x-forwarded-for': ip });
    expect((await ask(a, from('10.0.0.1'))).status).toBe(200);
    expect((await ask(a, from('10.0.0.1'))).status).toBe(429);
    expect((await ask(a, from('10.0.0.1'))).status).toBe(429);
    expect((await ask(a, from('10.0.0.2'))).status).toBe(200);
    expect(clientOf(undefined)).toBe('direct');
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

describe('the planner on a host of its own', () => {
  const a = new Hono();
  a.use('*', dropPrefix('/paths'));
  a.get('*', (c) => c.text('planner'));
  it('sends links made for /paths/ to the root', async () => {
    const r = await a.request('http://paths.example.ch/paths/de/?x=1');
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('/de/?x=1');
    expect((await a.request('http://paths.example.ch/paths')).headers.get('location')).toBe('/');
    expect((await a.request('http://paths.example.ch/pathsfinder')).status).toBe(200);
    expect((await a.request('http://paths.example.ch/de/')).status).toBe(200);
  });
});
