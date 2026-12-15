import { describe, expect, it } from 'vitest';
import type { AuditEvent } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { authKit } from '../src/auth.js';
import { postgresStore } from '../src/store/postgres.js';
import { pgliteClient } from '../src/store/sql.js';
import type { Store } from '../src/store/store.js';

const fx = loadFixtures();
const SECRET = 'x'.repeat(40);
const ADMIN = 'a'.repeat(32);

/** A fake company sign-in: discovery, token and userinfo, answering for `email`. */
function provider(email: string, verified: boolean | undefined = true) {
  const seen: { url: string; body?: string; auth?: string }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, ...(typeof init?.body === 'string' ? { body: init.body } : {}), ...(init?.headers ? { auth: (init.headers as Record<string, string>).authorization } : {}) });
    if (url.endsWith('/.well-known/openid-configuration')) return Response.json({ authorization_endpoint: 'https://login.example/authorize', token_endpoint: 'https://login.example/token', userinfo_endpoint: 'https://login.example/userinfo' });
    if (url === 'https://login.example/token') return Response.json({ access_token: 'at-1', token_type: 'Bearer' });
    if (url === 'https://login.example/userinfo') return Response.json({ email, ...(verified === undefined ? {} : { email_verified: verified }) });
    return new Response('no', { status: 404 });
  }) as typeof fetch;
  return { fetchFn, seen };
}

async function server(env: Record<string, string> = {}, fetchFn?: typeof fetch, store?: Store) {
  const kit = authKit({ PARKING_SESSION_SECRET: SECRET, PARKING_ADMIN_TOKEN: ADMIN, PARKING_PUBLIC_URL: 'https://pendular.example', PARKING_ME_BASE: '/', PARKING_DESK_BASE: '/desk/', ...env } as NodeJS.ProcessEnv, fetchFn);
  const api = await openApp(fx, { auth: kit, blank: { name: 'New company', id: 'new-company' }, background: false, auditClock: () => new Date('2026-12-14T08:00:00Z'), ...(store ? { store } : {}) });
  const jar = new Map<string, string>();
  const call = async <T = any>(method: string, path: string, o: { body?: unknown; headers?: Record<string, string>; anon?: boolean } = {}): Promise<{ status: number; body: T; res: Response }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(o.headers ?? {}) };
    if (!o.anon && jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await api.app.request(path, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';');
      const i = kv!.indexOf('=');
      const v = kv!.slice(i + 1);
      if (v) jar.set(kv!.slice(0, i), v);
      else jar.delete(kv!.slice(0, i));
    }
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* redirect or text */
    }
    return { status: res.status, body: body as T, res };
  };
  const admin = (method: string, path: string, body?: unknown, as?: string) => call(method, path, { body, anon: true, headers: { 'x-admin-token': ADMIN, 'x-audit-reason': 'bootstrap', ...(as ? { 'X-Demo-User': as } : {}) } });
  const security = () => (api.store.audit as unknown as { saved: AuditEvent[] }).saved.filter((l) => l.stream === 'security');
  return { api, call, admin, jar, security };
}

/** What scripts/bootstrap.mjs does: company, site, travel only, two people both desk and staff. */
async function bootstrap(s: Awaited<ReturnType<typeof server>>) {
  const b = await s.admin('POST', '/api/admin/bootstrap', { companyId: 'pathworks', companyName: 'PathWorks Tech Sàrl', deskUser: { name: 'Ada Muster', email: 'ada@pathworks.example', role: 'mobilityManager' } });
  expect(b.status).toBe(200);
  const me = b.body.deskUser as string;
  expect((await s.admin('POST', '/api/sites', { id: 'office', name: 'Office', address: 'Rue de Test 1, 1000 Lausanne', location: { lat: 46.52, lon: 6.63 }, openingHours: { from: '07:00', to: '19:00' }, arrivalWindow: { from: '08:00', to: '09:00' }, shifts: [] }, me)).status).toBe(200);
  expect((await s.admin('PUT', '/api/company/config', { modules: { fleet: false, carpool: false, travelExpense: true } }, me)).status).toBe(200);
  const csv = 'id,firstName,lastName,email,address,postcode,town\nP-001,Ada,Muster,ada@pathworks.example,Rue de Test 2,1000,Lausanne\nP-002,Bo,Beispiel,bo@pathworks.example,Rue de Test 3,1000,Lausanne';
  const up = await s.admin('POST', '/api/employees/upload', { csv }, me);
  expect(up.body.errors).toEqual([]);
  const users = (await s.admin('GET', '/api/desk-users', undefined, me)).body as { id: string; email?: string }[];
  const put = await s.admin('PUT', '/api/desk-users', [{ ...users[0], employeeId: 'P-001' }, { id: 'desk-p-002', name: 'Bo Beispiel', role: 'mobilityManager', readOnly: false, email: 'bo@pathworks.example', employeeId: 'P-002' }], me);
  expect(put.status).toBe(200);
  return me;
}

describe('production mode (split of 14 Dec 2026)', () => {
  it('starts blank, says production, and answers nothing without a session', async () => {
    const s = await server();
    const h = await s.call('GET', '/api/health');
    expect(h.body).toMatchObject({ ok: true, mode: 'production', signIn: { password: true } });
    expect(h.body.signIn.sso).toBeUndefined();
    expect((await s.call('GET', '/api/company')).status).toBe(401);
    // The demo identity header is ignored: no session, no answer.
    expect((await s.call('GET', '/api/me', { headers: { 'X-Demo-User': 'desk-mobility' } })).status).toBe(401);
    expect(s.api.service.db.all('employees')).toHaveLength(0);
    expect(s.api.service.db.meta.deskUsers).toHaveLength(0);
  });

  it('has no demo route: users, clock moves, reset, blank, companies, demo sign-in', async () => {
    const s = await server();
    for (const [m, p] of [['POST', '/api/demo/clock'], ['POST', '/api/demo/reset'], ['POST', '/api/demo/blank'], ['GET', '/api/demo/companies'], ['POST', '/api/demo/sign-in'], ['POST', '/api/demo/snapshot']] as const) {
      expect((await s.call(m, p, m === 'GET' ? {} : { body: {} })).status, `${m} ${p}`).toBe(404);
    }
    // Admin routes hide without the token.
    expect((await s.call('POST', '/api/admin/bootstrap', { body: {} })).status).toBe(404);
  });

  it('bootstraps the company, links desk users to their employee record, and signs in with a set-password link', async () => {
    const s = await server();
    await bootstrap(s);
    // Idempotent: the same company again is fine, another one is refused.
    expect((await s.admin('POST', '/api/admin/bootstrap', { companyId: 'pathworks', companyName: 'PathWorks Tech Sàrl', deskUser: { name: 'Ada Muster', email: 'ada@pathworks.example' } })).body).toMatchObject({ created: false, deskUser: expect.any(String) });
    expect((await s.admin('POST', '/api/admin/bootstrap', { companyId: 'other', companyName: 'Other', deskUser: { name: 'X', email: 'x@y.z' } })).status).toBe(409);
    expect(s.api.service.db.meta.company).toMatchObject({ id: 'pathworks', name: 'PathWorks Tech Sàrl' });
    expect(s.api.service.db.meta.deskUsers.map((u) => u.employeeId)).toEqual(['P-001', 'P-002']);

    const link = await s.admin('POST', '/api/admin/password-link', { email: 'BO@pathworks.example' });
    expect(link.body).toMatchObject({ kind: 'desk', url: expect.stringMatching(/^https:\/\/pendular\.example\/desk\/#set-password\?token=/) });
    const token = new URL(link.body.url.replace('#set-password?', '?')).searchParams.get('token')!;
    expect((await s.call('POST', '/api/auth/set-password', { body: { token, password: 'short' } })).status).toBe(400);
    const set = await s.call('POST', '/api/auth/set-password', { body: { token, password: 'a long enough password' } });
    expect(set.body).toMatchObject({ user: 'desk-p-002', kind: 'desk' });
    // Once only.
    expect((await s.call('POST', '/api/auth/set-password', { body: { token, password: 'another long password' }, anon: true })).status).toBe(400);
    s.jar.clear();

    expect((await s.call('POST', '/api/auth/login', { body: { email: 'bo@pathworks.example', password: 'wrong password!' } })).status).toBe(401);
    const login = await s.call('POST', '/api/auth/login', { body: { email: 'bo@pathworks.example', password: 'a long enough password' } });
    expect(login.status).toBe(200);
    expect(login.res.headers.get('set-cookie')).toMatch(/pendular_session=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure$/);
    // The session is the desk user, whatever header the browser sends.
    expect((await s.call('GET', '/api/me', { headers: { 'X-Demo-User': 'desk-p-001' } })).body).toMatchObject({ kind: 'desk', user: { id: 'desk-p-002' } });
    // Their own employee app with the same session.
    expect((await s.call('GET', '/api/me', { headers: { 'X-Pendular-App': 'me' } })).body).toMatchObject({ kind: 'employee', employee: { id: 'P-002' } });
    expect((await s.call('GET', '/api/auth/session', { headers: { 'X-Pendular-App': 'me' } })).body).toMatchObject({ user: 'P-002', kind: 'employee', deskUserId: 'desk-p-002' });
    expect((await s.call('GET', '/api/auth/session')).body).toMatchObject({ user: 'desk-p-002', kind: 'desk', employeeId: 'P-002' });
    // The desk's list of desk users stays (names in the desk); an employee session gets none.
    expect((await s.call('GET', '/api/demo/users')).body.desk).toHaveLength(2);
    expect((await s.call('GET', '/api/demo/users', { headers: { 'X-Pendular-App': 'me' } })).status).toBe(403);
    // "Open their app" only as themself.
    expect((await s.call('GET', '/api/me', { headers: { 'X-Demo-User': 'P-001', 'X-Demo-View-By': 'desk-p-001' } })).status).toBe(403);
    expect((await s.call('GET', '/api/me', { headers: { 'X-Demo-User': 'P-001', 'X-Demo-View-By': 'desk-p-002' } })).body).toMatchObject({ kind: 'employee', employee: { id: 'P-001' } });

    const lines = s.security().map((l) => `${l.action} ${l.outcome} ${l.actor.id}`);
    expect(lines).toEqual(expect.arrayContaining(['auth.setPassword ok desk-p-002', 'auth.signInFailed failed desk-p-002', 'auth.signIn ok desk-p-002']));

    expect((await s.call('POST', '/api/auth/logout')).status).toBe(200);
    expect(s.jar.size).toBe(0);
    expect((await s.call('GET', '/api/me')).status).toBe(401);
  });

  it('a forged or other-company cookie is no session', async () => {
    const s = await server();
    await bootstrap(s);
    const other = authKit({ PARKING_SESSION_SECRET: 'y'.repeat(40) } as NodeJS.ProcessEnv).signer.issue('desk-p-002', 'pathworks', Date.now());
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${other}` } })).status).toBe(401);
    const wrongCo = authKit({ PARKING_SESSION_SECRET: SECRET } as NodeJS.ProcessEnv).signer.issue('desk-p-002', 'demo-sa', Date.now());
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${wrongCo}` } })).status).toBe(401);
    const good = authKit({ PARKING_SESSION_SECRET: SECRET } as NodeJS.ProcessEnv).signer.issue('desk-p-002', 'pathworks', Date.now());
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${good}` } })).status).toBe(200);
    const old = authKit({ PARKING_SESSION_SECRET: SECRET } as NodeJS.ProcessEnv).signer.issue('desk-p-002', 'pathworks', Date.now() - 13 * 3600_000);
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${old}` } })).status).toBe(401);
  });

  it('stops guessing after 8 failed passwords', async () => {
    const s = await server();
    await bootstrap(s);
    for (let i = 0; i < 8; i++) expect((await s.call('POST', '/api/auth/login', { body: { email: 'ada@pathworks.example', password: `guess number ${i}` } })).status).toBe(401);
    expect((await s.call('POST', '/api/auth/login', { body: { email: 'ada@pathworks.example', password: 'guess number 9' } })).status).toBe(429);
  });

  it('signs in with the company account (OpenID Connect, code + PKCE) by the verified e-mail', async () => {
    const p = provider('Ada@PathWorks.example');
    const s = await server({ PARKING_OIDC_CLIENT_ID: 'client-1', PARKING_OIDC_CLIENT_SECRET: 'secret-1', PARKING_OIDC_ISSUER: 'https://login.example', PARKING_PASSWORD_LOGIN: '0' }, p.fetchFn);
    await bootstrap(s);
    expect((await s.call('GET', '/api/health')).body.signIn).toEqual({ password: false, sso: 'Infomaniak' });
    expect((await s.call('POST', '/api/auth/login', { body: { email: 'ada@pathworks.example', password: 'whatever long' } })).status).toBe(404);
    const start = await s.call('GET', '/api/auth/sso/start');
    expect(start.status).toBe(302);
    const to = new URL(start.res.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://login.example/authorize');
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ response_type: 'code', client_id: 'client-1', redirect_uri: 'https://pendular.example/api/auth/sso/callback', scope: 'openid email profile', code_challenge_method: 'S256' });
    // A wrong state goes back to the sign-in page.
    const badState = await s.call('GET', `/api/auth/sso/callback?code=c1&state=nope`);
    expect(badState.res.headers.get('location')).toBe('https://pendular.example/desk/#login?error=ssoFailed');
    // The state cookie is used once: start again.
    const again = new URL((await s.call('GET', '/api/auth/sso/start?app=me')).res.headers.get('location')!);
    const cb = await s.call('GET', `/api/auth/sso/callback?code=c1&state=${again.searchParams.get('state')}`);
    expect(cb.status).toBe(302);
    expect(cb.res.headers.get('location')).toBe('https://pendular.example/');
    const tokenCall = p.seen.find((x) => x.url === 'https://login.example/token')!;
    expect(tokenCall.body).toContain('code_verifier=');
    expect(tokenCall.auth).toMatch(/^Basic /);
    expect((await s.call('GET', '/api/auth/session')).body).toMatchObject({ user: 'desk-pathworks-1', kind: 'desk', employeeId: 'P-001' });
    expect(s.security().some((l) => l.action === 'auth.signIn' && (l.why as { engine?: string } | undefined)?.engine === 'sso')).toBe(true);
  });

  it('names the e-mail domains of the company sign-in and passes the typed address on as login_hint', async () => {
    const p = provider('ada@pathworks.example');
    const s = await server({ PARKING_OIDC_CLIENT_ID: 'c', PARKING_OIDC_CLIENT_SECRET: 's', PARKING_OIDC_ISSUER: 'https://login.example', PARKING_OIDC_DOMAINS: ' PathWorks.example, @pwt.example ' }, p.fetchFn);
    expect((await s.call('GET', '/api/health')).body.signIn).toEqual({ password: true, sso: 'Infomaniak', ssoDomains: ['pathworks.example', 'pwt.example'] });
    const to = new URL((await s.call('GET', '/api/auth/sso/start?app=me&login_hint=ada%40pathworks.example')).res.headers.get('location')!);
    expect(to.searchParams.get('login_hint')).toBe('ada@pathworks.example');
    const bare = new URL((await s.call('GET', '/api/auth/sso/start?login_hint=nope')).res.headers.get('location')!);
    expect(bare.searchParams.has('login_hint')).toBe(false);
  });

  it('refuses an unverified or unknown company e-mail', async () => {
    for (const [email, verified, why] of [['ada@pathworks.example', false, 'ssoFailed'], ['someone@else.example', true, 'unknownEmail']] as const) {
      const p = provider(email, verified);
      const s = await server({ PARKING_OIDC_CLIENT_ID: 'c', PARKING_OIDC_CLIENT_SECRET: 's', PARKING_OIDC_ISSUER: 'https://login.example' }, p.fetchFn);
      await bootstrap(s);
      const st = new URL((await s.call('GET', '/api/auth/sso/start')).res.headers.get('location')!).searchParams.get('state');
      const cb = await s.call('GET', `/api/auth/sso/callback?code=c&state=${st}`);
      expect(cb.res.headers.get('location')).toBe(`https://pendular.example/desk/#login?error=${why}`);
      expect((await s.call('GET', '/api/me')).status).toBe(401);
    }
  });

  it('refuses browser writes from another site (CSRF), sibling subdomains included', async () => {
    const s = await server();
    await bootstrap(s);
    const link = await s.admin('POST', '/api/admin/password-link', { email: 'ada@pathworks.example' });
    const token = new URL(link.body.url.replace('#set-password?', '?')).searchParams.get('token')!;
    expect((await s.call('POST', '/api/auth/set-password', { body: { token, password: 'a long enough password' }, headers: { origin: 'https://pendular.example' } })).status).toBe(200);
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'https://prism.example' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }] as Record<string, string>[]) {
      expect((await s.call('PUT', '/api/company/config', { body: { modules: { fleet: true } }, headers })).status, JSON.stringify(headers)).toBe(403);
      expect((await s.call('POST', '/api/auth/login', { body: { email: 'ada@pathworks.example', password: 'a long enough password' }, headers, anon: true })).status).toBe(403);
    }
    // Reads stay open to links; the same site writes.
    expect((await s.call('GET', '/api/company', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(200);
    expect((await s.call('POST', '/api/auth/logout', { headers: { origin: 'https://pendular.example', 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
  });

  it('a signed-out cookie stays dead, and a new password ends the other sessions', async () => {
    const s = await server();
    await bootstrap(s);
    const link = await s.admin('POST', '/api/admin/password-link', { email: 'ada@pathworks.example' });
    const token = new URL(link.body.url.replace('#set-password?', '?')).searchParams.get('token')!;
    await s.call('POST', '/api/auth/set-password', { body: { token, password: 'a long enough password' } });
    const login = async () => {
      s.jar.clear();
      expect((await s.call('POST', '/api/auth/login', { body: { email: 'ada@pathworks.example', password: 'a long enough password' } })).status).toBe(200);
      return s.jar.get('pendular_session')!;
    };
    const kept = await login();
    expect((await s.call('POST', '/api/auth/logout')).status).toBe(200);
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${kept}` } })).status).toBe(401);

    const laptop = await login();
    await new Promise((r) => setTimeout(r, 5));
    const link2 = await s.admin('POST', '/api/admin/password-link', { email: 'ada@pathworks.example' });
    const token2 = new URL(link2.body.url.replace('#set-password?', '?')).searchParams.get('token')!;
    s.jar.clear();
    expect((await s.call('POST', '/api/auth/set-password', { body: { token: token2, password: 'a brand new password' } })).status).toBe(200);
    expect((await s.call('GET', '/api/me')).status).toBe(200);
    expect((await s.call('GET', '/api/me', { anon: true, headers: { cookie: `pendular_session=${laptop}` } })).status).toBe(401);
  });

  it('needs a 32-character session secret', () => {
    expect(() => authKit({ PARKING_SESSION_SECRET: 'short' } as NodeJS.ProcessEnv)).toThrow(/32/);
  });

  // Review of PR 231: on the SQL store the staff is not in memory once dropped; sign-in, the session
  // check and the admin links read it outside a request, so they must load it themselves.
  it('signs in on the SQL store with nothing loaded (staff dropped from memory)', async () => {
    const db = await pgliteClient('parking');
    try {
      const s = await server({}, undefined, await postgresStore(db));
      await bootstrap(s);
      const drop = () => expect(s.api.service.db.evict()).toBe(true);
      drop();
      const link = await s.admin('POST', '/api/admin/password-link', { email: 'bo@pathworks.example' });
      expect(link.status).toBe(200);
      const token = new URL(link.body.url.replace('#set-password?', '?')).searchParams.get('token')!;
      expect((await s.call('POST', '/api/auth/set-password', { body: { token, password: 'a long enough password' } })).status).toBe(200);
      drop();
      const login = await s.call('POST', '/api/auth/login', { body: { email: 'bo@pathworks.example', password: 'a long enough password' } });
      expect(login.status).toBe(200);
      drop();
      expect((await s.call('GET', '/api/auth/session')).status).toBe(200);
      drop();
      // Their own employee app, with the same session (the session check reads the employee record).
      expect((await s.call('GET', '/api/me', { headers: { 'x-pendular-app': 'me' } })).status).toBe(200);
    } finally {
      await db.close();
    }
  }, 120_000);
});
