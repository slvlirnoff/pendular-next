/**
 * Production mode (PARKING_MODE=production, split of 14 Dec 2026): one real company, password sign-in.
 *
 * Sits in front of the contract app. Identity comes from the session cookie, never from the client:
 * X-Demo-User is set here from the session (a desk user's "Open their app" view keeps the employee
 * header only when X-Demo-View-By is the signed-in desk user). Demo routes answer 404. Admin routes
 * (bootstrap, set-password links) need X-Admin-Token; with it, X-Demo-User may name a desk user, so the
 * bootstrap script can set the company up through the normal routes, logged as that desk user.
 * No node: import here (app.ts stays runtime-neutral); the crypto comes in through `AuthKit`.
 */
import { Hono, type Context } from 'hono';
import { APP_HEADER, auditSignIn, DEMO_USER_HEADER, DESK_VIEW_HEADER, MIN_PASSWORD, signInLookup, type AuditActor, type AuditDraft, type LoginResult } from '@pareto/parking/contract';
import type { DeskRole, DeskUser } from '@pareto/parking/types';
import type { AuthKit } from './auth.js';
import { SESSION_COOKIE, SESSION_HOURS } from './authNames.js';
import type { CredentialStore } from './store/store.js';
import type { Service } from './service.js';

export interface GateCtx {
  inner: Hono;
  kit: AuthKit;
  svc: Service;
  credentials: CredentialStore;
  company(): string;
  auditNow(): string;
  log(drafts: AuditDraft[]): Promise<void>;
  /** Bootstrap of a fresh server: name the company and its first desk user (one write, saved). */
  firstSetup(i: { companyId: string; companyName: string; lang?: string; deskUser: DeskUser }): Promise<void>;
}

const ADMIN_HEADER = 'x-admin-token';

/**
 * Routes a production API never answers (the demo's tools). Two reads stay: GET /api/demo/clock (the apps
 * read the time) and, for desk users only, GET /api/demo/users (the desk's list of desk users' names).
 */
export function demoOnly(method: string, path: string): boolean {
  if (!path.startsWith('/api/demo/')) return false;
  return !(method === 'GET' && (path === '/api/demo/clock' || path === '/api/demo/users'));
}

function cookieOf(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

function equalText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function jsonBody<T>(c: Context): Promise<Partial<T>> {
  try {
    const t = await c.req.text();
    const v = t ? (JSON.parse(t) as unknown) : {};
    return v && typeof v === 'object' ? (v as Partial<T>) : {};
  } catch {
    return {};
  }
}

const bad = (c: Context, status: number, error: string, message: string) => c.json({ error, message }, status as 400);

export function productionGate(g: GateCtx): Hono {
  const { kit, svc } = g;
  const outer = new Hono();
  // A public https address means every cookie is Secure, whatever the hop from the proxy says.
  const https = (c: Context) => !!kit.publicUrl?.startsWith('https:') || new URL(c.req.url).protocol === 'https:' || (kit.trustProxy && (c.req.header('x-forwarded-proto') ?? '').split(',')[0]?.trim() === 'https');
  // The proxy appends the address it saw: the last entry is the one a client cannot forge.
  const clientIp = (c: Context) => (kit.trustProxy ? (c.req.header('x-forwarded-for') ?? '').split(',').pop()?.trim() : '') || 'direct';
  /**
   * CSRF (review of PR 199): SameSite=Lax does not stop a sibling site (another *.pathworkstech.ch) nor a
   * cross-site form that signs someone in. A browser write must come from this site: its Origin, or failing
   * that Sec-Fetch-Site, must say so. Scripts (bootstrap, curl) send neither and go on to the usual checks.
   */
  const ownOrigins = (c: Context): Set<string> => {
    const set = new Set<string>([new URL(c.req.url).origin]);
    if (kit.publicUrl) set.add(new URL(kit.publicUrl).origin);
    const host = c.req.header('host');
    if (host) set.add(`${https(c) ? 'https' : 'http'}://${host}`);
    return set;
  };
  const crossSite = (c: Context): boolean => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return false;
    const origin = c.req.header('origin');
    if (origin) return !ownOrigins(c).has(origin);
    const site = c.req.header('sec-fetch-site');
    return !!site && site !== 'same-origin' && site !== 'none';
  };
  /** Sign-outs (by session id) and password changes (by user), kept until the sessions they end expire. */
  const revoked = new Map<string, number>();
  const notBefore = new Map<string, number>();
  const prune = (now: number) => {
    for (const [k, exp] of revoked) if (exp <= now) revoked.delete(k);
    for (const [k, t] of notBefore) if (t + SESSION_HOURS * 3600_000 <= now) notBefore.delete(k);
  };
  const setCookie = (c: Context, value: string, maxAge: number) =>
    c.header('set-cookie', `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https(c) ? '; Secure' : ''}`);
  const adminOk = (c: Context) => {
    const t = c.req.header(ADMIN_HEADER);
    return !!kit.adminToken && !!t && equalText(t, kit.adminToken);
  };
  /** A user id still valid now: a desk user, or an employee who has not left. */
  const current = (id: string | undefined): LoginResult | null => {
    if (!id) return null;
    const d = svc.db.meta.deskUsers.find((u) => u.id === id);
    if (d) return { user: d.id, kind: 'desk', name: d.name };
    const e = svc.db.get('employees', id);
    if (!e || (e.employment?.to && e.employment.to < svc.today())) return null;
    return { user: e.id, kind: 'employee', name: svc.nameOf(e) };
  };
  const actorOf = (r: LoginResult | null): AuditActor =>
    !r ? { kind: 'anonymous', id: 'anonymous' } : r.kind === 'desk' ? { kind: 'desk', id: r.user, role: svc.db.meta.deskUsers.find((u) => u.id === r.user)!.role } : { kind: 'employee', id: r.user };
  const logAuth = (who: LoginResult | null, what: 'signIn' | 'signInFailed' | 'signOut') => g.log([{ ...auditSignIn({ at: g.auditNow(), company: g.company(), actor: actorOf(who), what, method: 'password' }), appAt: svc.now }]);
  const sessionOf = (c: Context) => {
    const s = kit.signer.read(cookieOf(c.req.header('cookie'), SESSION_COOKIE), g.company(), Date.now());
    if (!s || revoked.has(s.sid) || s.iat < (notBefore.get(s.user) ?? 0)) return null;
    return s;
  };

  outer.use('*', async (c, next) => {
    if (crossSite(c)) return bad(c, 403, 'crossSite', 'This request did not come from this site');
    await next();
  });

  outer.post('/api/auth/login', async (c) => {
    if (!kit.passwordLogin) return bad(c, 404, 'noRoute', 'Sign in with the company account');
    const b = await jsonBody<{ email: string; password: string }>(c);
    if (typeof b.email !== 'string' || !b.email.trim() || typeof b.password !== 'string' || !b.password) return bad(c, 400, 'badRequest', 'email and password are required');
    const key = `${b.email.trim().toLowerCase()}|${clientIp(c)}`;
    if (kit.limiter.blocked(key) || kit.limiter.blocked(clientIp(c))) return bad(c, 429, 'tooManyAttempts', 'Too many attempts: wait 15 minutes');
    const found = signInLookup(b.email, { company: svc.db.meta.company, deskUsers: svc.db.meta.deskUsers, employees: svc.db.all('employees'), today: svc.today(), nameOf: (e) => svc.nameOf(e) });
    const ok = await kit.checkPassword(b.password, found ? await g.credentials.hash(found.user) : null);
    if (!found || !ok) {
      kit.limiter.fail(key);
      kit.limiter.fail(clientIp(c));
      await logAuth(found ? { user: found.user, kind: found.kind, name: found.name } : null, 'signInFailed');
      return bad(c, 401, 'wrongPassword', 'E-mail or password is wrong');
    }
    kit.limiter.clear(key);
    const who: LoginResult = { user: found.user, kind: found.kind, name: found.name };
    await logAuth(who, 'signIn');
    setCookie(c, kit.signer.issue(who.user, g.company(), Date.now()), SESSION_HOURS * 3600);
    c.header('cache-control', 'no-store');
    return c.json(who);
  });

  // --- company sign-in (OpenID Connect, authorization code + PKCE, confidential client) ------------
  const SSO_COOKIE = 'pendular_sso';
  const ssoCookie = (c: Context, value: string, maxAge: number) =>
    // Lax: the provider's redirect back is a top-level GET, which carries it.
    c.header('set-cookie', `${SSO_COOKIE}=${value}; Path=/api/auth/sso/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https(c) ? '; Secure' : ''}`, { append: true });
  const callbackUrl = () => `${kit.publicUrl}/api/auth/sso/callback`;
  /** Back to the sign-in page with a reason it can show (the desk's #login). */
  const toLogin = (c: Context, why: string) => c.redirect(`${kit.publicUrl ?? ''}${kit.deskBase.replace(/\/?$/, '/')}#login?error=${why}`, 302);
  outer.get('/api/auth/sso/start', async (c) => {
    if (!kit.sso) return bad(c, 404, 'noRoute', 'No company sign-in on this server');
    try {
      const ep = await kit.sso.endpoints();
      const p = kit.pkce();
      const to = c.req.query('app') === 'me' ? 'me' : 'desk';
      ssoCookie(c, kit.sealer.seal({ state: p.state, verifier: p.verifier, to, exp: Date.now() + 10 * 60_000 }), 600);
      const u = new URL(ep.authorize);
      // The address typed on the sign-in page, so the provider can fill it in (OIDC login_hint).
      const hint = (c.req.query('login_hint') ?? '').trim().slice(0, 254);
      u.search = new URLSearchParams({ response_type: 'code', client_id: kit.sso.clientId, redirect_uri: callbackUrl(), scope: kit.sso.scopes, state: p.state, code_challenge: p.challenge, code_challenge_method: 'S256', ...(hint.includes('@') ? { login_hint: hint } : {}) }).toString();
      return c.redirect(u.toString(), 302);
    } catch (err) {
      console.error('sso start', err);
      return toLogin(c, 'ssoUnavailable');
    }
  });
  outer.get('/api/auth/sso/callback', async (c) => {
    if (!kit.sso) return bad(c, 404, 'noRoute', 'No company sign-in on this server');
    const kept = kit.sealer.open<{ state: string; verifier: string; to: 'me' | 'desk'; exp: number }>(cookieOf(c.req.header('cookie'), SSO_COOKIE));
    ssoCookie(c, '', 0);
    const code = c.req.query('code');
    if (!kept || kept.exp < Date.now() || !code || c.req.query('state') !== kept.state) return toLogin(c, 'ssoFailed');
    if (kit.limiter.blocked(clientIp(c))) return toLogin(c, 'tooManyAttempts');
    let email = '';
    try {
      const ep = await kit.sso.endpoints();
      const tr = await kit.fetch(ep.token, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', authorization: `Basic ${btoa(`${encodeURIComponent(kit.sso.clientId)}:${encodeURIComponent(kit.sso.clientSecret)}`)}` },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl(), code_verifier: kept.verifier, client_id: kit.sso.clientId, client_secret: kit.sso.clientSecret }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tr.ok) throw new Error(`token ${tr.status}`);
      const tok = (await tr.json()) as { access_token?: string };
      if (!tok.access_token) throw new Error('no access token');
      // The address comes from the provider's userinfo, asked over TLS with the fresh token (no ID token parsing).
      const ur = await kit.fetch(ep.userinfo, { headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!ur.ok) throw new Error(`userinfo ${ur.status}`);
      const info = (await ur.json()) as { email?: string; email_verified?: boolean | string };
      if (info.email_verified === false || info.email_verified === 'false') throw new Error('e-mail not verified');
      email = typeof info.email === 'string' ? info.email : '';
    } catch (err) {
      console.error('sso callback', err);
      kit.limiter.fail(clientIp(c));
      return toLogin(c, 'ssoFailed');
    }
    const found = email ? signInLookup(email, { company: svc.db.meta.company, deskUsers: svc.db.meta.deskUsers, employees: svc.db.all('employees'), today: svc.today(), nameOf: (e) => svc.nameOf(e) }) : null;
    if (!found) {
      await g.log([{ ...auditSignIn({ at: g.auditNow(), company: g.company(), actor: { kind: 'anonymous', id: 'anonymous' }, what: 'signInFailed', method: 'sso' }), appAt: svc.now }]);
      return toLogin(c, 'unknownEmail');
    }
    const who: LoginResult = { user: found.user, kind: found.kind, name: found.name };
    await g.log([{ ...auditSignIn({ at: g.auditNow(), company: g.company(), actor: actorOf(who), what: 'signIn', method: 'sso' }), appAt: svc.now }]);
    c.header('set-cookie', `${SESSION_COOKIE}=${kit.signer.issue(who.user, g.company(), Date.now())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}${https(c) ? '; Secure' : ''}`, { append: true });
    // An employee always lands in their app; a desk user where they started (the desk unless they came from the app).
    const to = who.kind === 'employee' || kept.to === 'me' ? kit.meBase : kit.deskBase;
    return c.redirect(`${kit.publicUrl ?? ''}${to}`, 302);
  });

  outer.post('/api/auth/logout', async (c) => {
    const s = sessionOf(c);
    const who = current(s?.user);
    if (s) {
      prune(Date.now());
      revoked.set(s.sid, s.exp);
    }
    if (who) await logAuth(who, 'signOut');
    setCookie(c, '', 0);
    return c.json({ ok: true as const });
  });

  outer.post('/api/auth/set-password', async (c) => {
    const b = await jsonBody<{ token: string; password: string }>(c);
    if (typeof b.token !== 'string' || typeof b.password !== 'string') return bad(c, 400, 'badRequest', 'token and password are required');
    if (b.password.length < MIN_PASSWORD) return bad(c, 400, 'passwordShort', `The password needs at least ${MIN_PASSWORD} characters`);
    if (kit.limiter.blocked(clientIp(c))) return bad(c, 429, 'tooManyAttempts', 'Too many attempts: wait 15 minutes');
    const userId = await g.credentials.takeToken(kit.tokenHash(b.token), new Date().toISOString());
    const who = current(userId ?? undefined);
    if (!who) {
      kit.limiter.fail(clientIp(c));
      return bad(c, 400, 'linkExpired', 'This link has expired or was already used: ask for a new one');
    }
    await g.credentials.setHash(who.user, await kit.hashPassword(b.password), new Date().toISOString());
    // A new password ends this person's other sessions (the one issued below is not before it).
    prune(Date.now());
    notBefore.set(who.user, Date.now());
    await g.log([{ at: g.auditNow(), appAt: svc.now, company: g.company(), stream: 'security', actor: actorOf(who), action: 'auth.setPassword', category: 'auth', outcome: 'ok', source: { app: who.kind === 'employee' ? 'me' : 'desk' }, subjects: who.kind === 'employee' ? [{ kind: 'person', id: who.user, employeeId: who.user }] : [{ kind: 'deskUser', id: who.user }] }]);
    setCookie(c, kit.signer.issue(who.user, g.company(), Date.now()), SESSION_HOURS * 3600);
    return c.json(who);
  });

  // --- admin (bootstrap script), outside the contract -------------------------------------------
  outer.use('/api/admin/*', async (c, next) => {
    if (!adminOk(c)) return bad(c, 404, 'noRoute', 'Not found');
    c.header('cache-control', 'no-store');
    await next();
  });
  /** A fresh server gets its company and first desk user; later calls check they match (idempotent). */
  outer.post('/api/admin/bootstrap', async (c) => {
    const b = await jsonBody<{ companyId: string; companyName: string; lang: string; deskUser: { id?: string; name: string; email: string; role?: DeskRole } }>(c);
    const du = b.deskUser;
    if (typeof b.companyId !== 'string' || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(b.companyId) || typeof b.companyName !== 'string' || !b.companyName.trim()) return bad(c, 400, 'badRequest', 'companyId (a slug) and companyName are required');
    if (!du || typeof du.name !== 'string' || typeof du.email !== 'string' || !du.email.includes('@')) return bad(c, 400, 'badRequest', 'deskUser needs name and email');
    const m = svc.db.meta;
    const fresh = !m.deskUsers.length && !svc.db.all('employees').length;
    if (fresh) {
      const id = du.id ?? `desk-${b.companyId}-1`;
      await g.firstSetup({ companyId: b.companyId, companyName: b.companyName.trim(), ...(b.lang ? { lang: b.lang } : {}), deskUser: { id, name: du.name.trim(), role: du.role ?? 'mobilityManager', readOnly: false, email: du.email.trim().toLowerCase() } });
    } else if (m.company.id !== b.companyId) return bad(c, 409, 'otherCompany', `This server already holds ${m.company.id}`);
    const user = svc.db.meta.deskUsers.find((u) => u.email?.toLowerCase() === du.email.trim().toLowerCase());
    return c.json({ companyId: svc.db.meta.company.id, created: fresh, deskUser: user?.id ?? null });
  });
  /** A one-time link to set a password (72 h), for a desk user or an employee, by e-mail. */
  outer.post('/api/admin/password-link', async (c) => {
    const b = await jsonBody<{ email: string }>(c);
    if (typeof b.email !== 'string') return bad(c, 400, 'badRequest', 'email is required');
    const found = signInLookup(b.email, { company: svc.db.meta.company, deskUsers: svc.db.meta.deskUsers, employees: svc.db.all('employees'), today: svc.today(), nameOf: (e) => svc.nameOf(e) });
    if (!found) return bad(c, 404, 'unknownEmail', 'No account with this address');
    const token = await kit.newPasswordToken(g.credentials, found.user);
    // The sign-in page (in the desk app) holds the set-password form; an employee then goes on to their app.
    const base = kit.deskBase.replace(/\/?$/, '/');
    const url = `${kit.publicUrl ?? ''}${base}#set-password?token=${token}`;
    return c.json({ user: found.user, kind: found.kind, name: found.name, url, hours: 72 });
  });
  outer.all('/api/admin/*', (c) => bad(c, 404, 'noRoute', 'Not found'));

  // --- everything else goes to the contract app, with the identity of the session ---------------
  outer.all('*', async (c) => {
    const url = new URL(c.req.url);
    const method = c.req.method;
    if (method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/api/health/services')) return g.inner.fetch(c.req.raw);
    if (demoOnly(method, url.pathname)) return bad(c, 404, 'noRoute', `${method} ${url.pathname} is not on this server`);
    let user = current(sessionOf(c)?.user);
    // The bootstrap script acts as a desk user through the normal routes (its lines name that user).
    if (!user && adminOk(c)) {
      const as = current(c.req.header(DEMO_USER_HEADER));
      if (as?.kind === 'desk') user = as;
    }
    if (!user) return bad(c, 401, 'signedOut', 'Sign in again');
    const headers = new Headers(c.req.raw.headers);
    headers.delete(DEMO_USER_HEADER);
    headers.delete(DESK_VIEW_HEADER);
    headers.delete(ADMIN_HEADER);
    headers.delete(APP_HEADER);
    headers.delete('cookie');
    const viewBy = c.req.header(DESK_VIEW_HEADER);
    if (viewBy) {
      // "Open their app": only the signed-in desk user, looking at an employee.
      if (user.kind !== 'desk' || viewBy !== user.user) return bad(c, 403, 'deskView', 'The desk view needs the signed-in desk user');
      headers.set(DESK_VIEW_HEADER, user.user);
      headers.set(DEMO_USER_HEADER, c.req.header(DEMO_USER_HEADER) ?? '');
    } else if (user.kind === 'desk' && c.req.header(APP_HEADER) === 'me') {
      // Cyprien 14 Dec: a desk user who is staff too uses their own employee app with the same session.
      const own = svc.db.meta.deskUsers.find((u) => u.id === user!.user)?.employeeId;
      const emp = current(own);
      if (!emp || emp.kind !== 'employee') return bad(c, 403, 'noEmployeeApp', 'This account has no employee record');
      headers.set(DEMO_USER_HEADER, emp.user);
    } else headers.set(DEMO_USER_HEADER, user.user);
    if (url.pathname === '/api/demo/users' && (user.kind !== 'desk' || headers.get(DEMO_USER_HEADER) !== user.user)) return bad(c, 403, 'notForEmployees', 'Desk only');
    url.searchParams.delete('as');
    const body = method === 'GET' || method === 'HEAD' ? undefined : await c.req.arrayBuffer();
    const res = await g.inner.fetch(new Request(url, { method, headers, ...(body ? { body } : {}) }));
    const out = new Response(res.body, res);
    out.headers.set('cache-control', out.headers.get('cache-control') ?? 'private, no-store');
    return out;
  });
  return outer;
}
