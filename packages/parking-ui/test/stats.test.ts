import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '@pareto/parking/contract';

type Sent = { url: string; body: { type: string; payload: Record<string, unknown> } };

/** A browser-ish global for the sender: location, navigator, screen, fetch. */
function fakeBrowser(opts: { hash?: string; dnt?: string; gpc?: boolean } = {}) {
  const sent: Sent[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const loc = { hash: opts.hash ?? '', hostname: 'pendular-demo.example.ch', search: '' };
  vi.stubGlobal('window', { doNotTrack: null });
  vi.stubGlobal('location', loc);
  vi.stubGlobal('navigator', { language: 'fr-CH', doNotTrack: opts.dnt ?? null, globalPrivacyControl: opts.gpc ?? false });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('addEventListener', (t: string, f: () => void) => (listeners[t] ??= []).push(f));
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ cache: 'c1' }) };
  });
  return { sent, loc, fire: (t: string) => (listeners[t] ?? []).forEach((f) => f()) };
}

const flush = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};

const HEALTH = { mode: 'demo' as const, stats: { website: '2264af62-fb25-4864-950e-06c22e2482d0', send: '/_s/api/send' } };

describe('stats: what is sent, never who', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it('screens keep their words and lose ids, dates and the query', async () => {
    const { screenOf, statsUrl } = await import('../src/stats.js');
    expect(screenOf('#/people/E-0001/audit?x=1')).toBe('people/:id/audit');
    expect(screenOf('#rounds/round-yearly-2027-lhq')).toBe('rounds/:id');
    expect(screenOf('#/benefits/mine')).toBe('benefits/mine');
    expect(screenOf('#/people/jochen')).toBe('people/:id');
    expect(screenOf('#/today/days/book/motorbike')).toBe('today/days/book/motorbike');
    expect(screenOf('#/occupancy/2026-12-09')).toBe('occupancy/:id');
    expect(screenOf('#/E-0001')).toBe(':id');
    expect(statsUrl('desk', '#/inbox')).toBe('/desk/inbox');
    expect(statsUrl('me', '')).toBe('/me');
    expect(statsUrl('login', '#login')).toBe('/login');
  });

  it('every named action is a real write of the contract, with a short name', async () => {
    const { ACTION_EVENTS } = await import('../src/stats.js');
    const keys = new Set(ROUTES.map((r) => r.key as string));
    for (const [k, name] of Object.entries(ACTION_EVENTS)) {
      expect(keys.has(k), k).toBe(true);
      expect(k.startsWith('GET ')).toBe(false);
      expect(name!.length).toBeLessThanOrEqual(50);
      expect(name).toMatch(/^[a-z][a-z_]+$/);
    }
  });

  it('actions: named with plain details, others by route pattern, reads and demo routes not counted', async () => {
    const { actionEvent } = await import('../src/stats.js');
    expect(actionEvent('POST /api/desk/decide', { body: { requestIds: ['R-1', 'R-2', 'R-3'], decision: 'grant', reason: 'Ines Morel lives far' } })).toEqual({ name: 'desk_decide', data: { decision: 'grant', count: '2-5' } });
    expect(actionEvent('POST /api/grants/:id/actions', { params: { id: 'G-12' }, body: { action: 'end', lastDay: '2026-12-31', reason: 'left' } })).toEqual({ name: 'grant_action', data: { action: 'end' } });
    expect(actionEvent('POST /api/me/bookings', { body: { carParkId: 'cp-1', dates: ['2026-12-10'] } })).toEqual({ name: 'booking_create', data: { days: '1' } });
    expect(actionEvent('PUT /api/places/:id', { params: { id: 'p-9' }, body: { name: 'Home' } })).toEqual({ name: 'other', data: { route: 'PUT /api/places/:id' } });
    expect(actionEvent('GET /api/me', {})).toBeNull();
    expect(actionEvent('POST /api/demo/reset', {})).toBeNull();
    expect(actionEvent('POST /api/me/notifications/read', {})).toBeNull();
  });

  it('off without a Umami site, in mock, simulation, desk view and with Do Not Track', async () => {
    for (const [health, opts, browser] of [
      [{ mode: 'demo' as const }, {}, {}],
      [HEALTH, { mock: true }, {}],
      [HEALTH, { sim: true }, {}],
      [HEALTH, { deskView: true }, {}],
      [HEALTH, {}, { dnt: '1' }],
      [HEALTH, {}, { gpc: true }],
    ] as const) {
      vi.resetModules();
      const b = fakeBrowser({ hash: '#/inbox', ...browser });
      const s = await import('../src/stats.js');
      s.startStats(health, 'desk', opts);
      s.setStatsWho({ role: 'mobilityManager', company: 'demo-sa' });
      s.trackEvent('x');
      await flush();
      expect(s.statsOn()).toBe(false);
      expect(b.sent).toEqual([]);
    }
  });

  it('page views and events carry mode, company, app and role in the tag and data; no ids', async () => {
    const b = fakeBrowser({ hash: '#/people/E-0042/audit' });
    const s = await import('../src/stats.js');
    s.startStats(HEALTH, 'desk');
    // The page view waits for who is using the app.
    await flush();
    expect(b.sent).toEqual([]);
    s.learnFrom('GET /api/me', { kind: 'desk', user: { id: 'desk-mobility', name: 'Anna Keller', role: 'mobilityManager', email: 'anna@demo-sa.ch' } });
    s.learnFrom('GET /api/company', { company: { id: 'demo-sa', name: 'Demo SA' } });
    s.trackCall('POST /api/rounds/:id/publish', { params: { id: 'round-yearly-2027' } }, { ok: true });
    s.trackCall('POST /api/desk/decide', { body: { requestIds: ['R-1'], decision: 'refuse', reason: 'no' } }, { ok: false, status: 409, code: 'full' });
    s.trackDownload('GET /api/exports/payroll.xlsx');
    await flush();
    expect(b.sent.map((x) => x.url)).toEqual(['/_s/api/send', '/_s/api/send', '/_s/api/send', '/_s/api/send']);
    const [page, publish, refused, exported] = b.sent.map((x) => x.body.payload);
    expect(page).toMatchObject({ website: HEALTH.stats.website, url: '/desk/people/:id/audit', tag: 'demo-sa/desk/mobilityManager' });
    expect(page!.name).toBeUndefined();
    expect(publish).toMatchObject({ name: 'round_publish', data: { mode: 'demo', app: 'desk', company: 'demo-sa', role: 'mobilityManager' } });
    expect(refused).toMatchObject({ name: 'refused', data: { action: 'desk_decide', status: 409, code: 'full' } });
    expect(exported).toMatchObject({ name: 'export', data: { file: 'payroll.xlsx' } });
    const all = JSON.stringify(b.sent);
    for (const secret of ['E-0042', 'Anna', 'anna@', 'desk-mobility', 'round-yearly', 'R-1']) expect(all).not.toContain(secret);
  });

  it('demo: persona as role, role switch counted with from/to, demo events; production: no demo events', async () => {
    const b = fakeBrowser({ hash: '#/today' });
    const s = await import('../src/stats.js');
    s.startStats(HEALTH, 'me');
    s.learnFrom('GET /api/company', { company: { id: 'demo-sa' } });
    s.learnFrom('GET /api/me', { kind: 'employee', employee: { id: 'E-0001', persona: 'badPt', firstName: 'Ines' } });
    s.noteUserSwitch();
    s.learnFrom('GET /api/me', { kind: 'employee', employee: { id: 'E-0007', persona: 'cyclist' } });
    s.trackDemo('reset');
    await flush();
    const p = b.sent.map((x) => x.body.payload);
    expect(p[0]).toMatchObject({ url: '/me/today', tag: 'demo-sa/me/badPt' });
    expect(p[1]).toMatchObject({ name: 'demo_switch_user', data: { from: 'badPt', to: 'cyclist' } });
    expect(p[2]).toMatchObject({ name: 'demo_reset', tag: 'demo-sa/me/cyclist' });

    vi.resetModules();
    const b2 = fakeBrowser({ hash: '#/today' });
    const s2 = await import('../src/stats.js');
    s2.startStats({ mode: 'production', stats: { website: '419ad429-a5aa-4d68-a034-1474656094ae', send: '/_s/api/send' } }, 'me');
    s2.learnFrom('GET /api/company', { company: { id: 'pathworks' } });
    s2.learnFrom('GET /api/me', { kind: 'employee', employee: { id: 'CYP', persona: 'badPt' } });
    s2.trackDemo('reset');
    s2.trackCall('POST /api/me/claims', { body: { amount: 12 } }, { ok: true });
    await flush();
    const q = b2.sent.map((x) => x.body.payload);
    expect(q).toHaveLength(2);
    expect(q[0]).toMatchObject({ tag: 'pathworks/me/employee' });
    expect(q[1]).toMatchObject({ name: 'claim_create', data: { mode: 'production', role: 'employee' } });
  });

  it('the sign-in page counts at once, and a screen change counts once', async () => {
    const b = fakeBrowser({ hash: '#login' });
    const s = await import('../src/stats.js');
    s.startStats(HEALTH, 'login');
    s.trackDemo('sign_in', { company: 'atelier-nord', as: 'hr', via: 'card' });
    await flush();
    expect(b.sent.map((x) => x.body.payload)).toMatchObject([{ url: '/login', tag: '-/login/anonymous' }, { name: 'demo_sign_in', data: { company: 'atelier-nord', as: 'hr', via: 'card' } }]);

    vi.resetModules();
    const b2 = fakeBrowser({ hash: '#/inbox' });
    const s2 = await import('../src/stats.js');
    s2.startStats(HEALTH, 'desk');
    s2.setStatsWho({ role: 'hr', company: 'demo-sa' });
    b2.loc.hash = '#/rounds';
    b2.fire('hashchange');
    b2.fire('hashchange');
    await flush();
    expect(b2.sent.map((x) => x.body.payload.url)).toEqual(['/desk/inbox', '/desk/rounds']);
  });
});
