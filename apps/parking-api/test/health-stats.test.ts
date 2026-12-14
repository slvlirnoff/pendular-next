import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { authKit } from '../src/auth.js';

const fx = loadFixtures();
const STATS = { website: '419ad429-a5aa-4d68-a034-1474656094ae', send: '/_s/api/send' };

describe('usage statistics and status page (14 Dec 2026)', () => {
  it('GET /api/health names the Umami site only when configured', async () => {
    const off = await openApp(fx, { background: false });
    expect((await (await off.app.request('/api/health')).json()).stats).toBeUndefined();
    const on = await openApp(fx, { background: false, stats: STATS });
    expect((await (await on.app.request('/api/health')).json()).stats).toEqual(STATS);
  });

  it('GET /api/health/services: store up, live off without a live API, down (503) when a check fails', async () => {
    const api = await openApp(fx, { background: false, healthChecks: { live: null } });
    const r = await api.app.request('/api/health/services');
    expect(r.status).toBe(200);
    const h = await r.json();
    expect(h).toMatchObject({ ok: true, mode: 'demo', store: 'memory', services: { store: { status: 'up' }, live: { status: 'off' } } });

    const down = await openApp(fx, {
      background: false,
      healthChecks: {
        live: async () => {
          throw new Error('connect ECONNREFUSED 10.0.0.3:8787');
        },
      },
    });
    const d = await down.app.request('/api/health/services');
    expect(d.status).toBe(503);
    const body = await d.json();
    expect(body.services.live).toMatchObject({ status: 'down', error: 'failed' });
    // Public page: no address or message from inside.
    expect(JSON.stringify(body)).not.toContain('10.0.0.3');
  });

  it('GET /api/health/services: a line outside this server down is shown but leaves ok and 200; starting and off are no failure', async () => {
    const api = await openApp(fx, {
      background: false,
      healthChecks: { live: null, files: async () => 'starting' },
      infoChecks: {
        addressSearch: async () => {
          throw new Error('swisstopo 502');
        },
        register: null,
      },
    });
    const r = await api.app.request('/api/health/services');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, services: { store: { status: 'up' }, files: { status: 'starting' }, addressSearch: { status: 'down', error: 'failed' }, register: { status: 'off' } } });
  });

  it('production: both health addresses answer without a session', async () => {
    const kit = authKit({ PARKING_SESSION_SECRET: 'x'.repeat(40), PARKING_PUBLIC_URL: 'https://pendular.example' } as NodeJS.ProcessEnv);
    const api = await openApp(fx, { auth: kit, blank: { name: 'New company', id: 'new-company' }, background: false, stats: STATS, healthChecks: { live: null } });
    const h = await api.app.request('/api/health');
    expect(h.status).toBe(200);
    expect(await h.json()).toMatchObject({ mode: 'production', stats: STATS });
    const s = await api.app.request('/api/health/services');
    expect(s.status).toBe(200);
    expect(await s.json()).toMatchObject({ ok: true, mode: 'production' });
    // Anything else still needs a session.
    expect((await api.app.request('/api/me')).status).toBe(401);
  });
});
