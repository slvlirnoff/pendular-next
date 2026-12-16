/**
 * Production sign-in (PARKING_MODE=production): password hashes, the session cookie and one-time
 * set-password links. Node only (node:crypto); app.ts gets these through `AppOptions.auth`.
 */
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import type { CredentialStore } from './store/store.js';

const N = 1 << 15;
const R = 8;
const P = 1;
const KEYLEN = 32;
const MAXMEM = 64 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((ok, ko) =>
    scryptCb(password.normalize('NFC'), salt, KEYLEN, { N: n, r, p, maxmem: MAXMEM }, (e, key) => (e ? ko(e) : ok(key))),
  );
}

/** `scrypt$N$r$p$salt$key`, salt and key in base64url. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

const DUMMY_SALT = randomBytes(16);

/** True when `password` matches `stored`. Without a stored hash it still does the work, so timing tells nothing. */
export async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = stored?.split('$');
  if (!parts || parts.length !== 6 || parts[0] !== 'scrypt') {
    await scrypt(password, DUMMY_SALT, N, R, P);
    return false;
  }
  const [, n, r, p, salt = '', key = ''] = parts;
  const want = Buffer.from(key, 'base64url');
  const got = await scrypt(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return want.length === got.length && timingSafeEqual(want, got);
}

import { SESSION_HOURS } from './authNames.js';
export { SESSION_COOKIE, SESSION_HOURS } from './authNames.js';

export interface Session {
  user: string;
  company: string;
  /** Random id of this sign-in (a sign-out revokes it). */
  sid: string;
  /** Issued at (ms): a password change refuses sessions issued before it. */
  iat: number;
  exp: number;
}

export interface SessionSigner {
  issue(user: string, company: string, nowMs: number): string;
  read(value: string | undefined, company: string, nowMs: number): Session | null;
}

/** HMAC-SHA256 over a base64url JSON body: `body.sig`. The secret must be 32 characters or more. */
export function sessionSigner(secret: string): SessionSigner {
  if (!secret || secret.length < 32) throw new Error('PARKING_SESSION_SECRET must be at least 32 characters');
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('base64url');
  return {
    issue(user, company, nowMs) {
      const body = Buffer.from(JSON.stringify({ user, company, sid: randomBytes(16).toString('base64url'), iat: nowMs, exp: nowMs + SESSION_HOURS * 3600_000 } satisfies Session)).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    read(value, company, nowMs) {
      if (!value) return null;
      const dot = value.lastIndexOf('.');
      if (dot <= 0) return null;
      const body = value.slice(0, dot);
      const sig = Buffer.from(value.slice(dot + 1));
      const want = Buffer.from(sign(body));
      if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
      try {
        const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
        if (typeof s.user !== 'string' || typeof s.sid !== 'string' || typeof s.iat !== 'number' || s.company !== company || !(s.exp > nowMs)) return null;
        return s;
      } catch {
        return null;
      }
    },
  };
}

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export const TOKEN_HOURS = 72;

/** A one-time set-password token for `userId` (72 h); only its hash is stored. */
export async function newPasswordToken(store: CredentialStore, userId: string, nowMs = Date.now()): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await store.addToken(tokenHash(token), userId, new Date(nowMs + TOKEN_HOURS * 3600_000).toISOString());
  return token;
}

/** At most `max` failed attempts per key in `windowMs`. */
export function attemptLimiter(max = 8, windowMs = 15 * 60_000) {
  const seen = new Map<string, number[]>();
  const recent = (key: string, now: number) => (seen.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    blocked(key: string, now = Date.now()) {
      return recent(key, now).length >= max;
    },
    fail(key: string, now = Date.now()) {
      const list = recent(key, now);
      list.push(now);
      seen.set(key, list);
      if (seen.size > 10_000) for (const [k] of seen) if (!recent(k, now).length) seen.delete(k);
    },
    clear(key: string) {
      seen.delete(key);
    },
  };
}

/** Everything app.ts needs for production sign-in; built by server.ts. */
export interface AuthKit {
  signer: SessionSigner;
  hashPassword: typeof hashPassword;
  checkPassword: typeof checkPassword;
  newPasswordToken: typeof newPasswordToken;
  tokenHash: typeof tokenHash;
  limiter: ReturnType<typeof attemptLimiter>;
  /** Behind a TLS proxy: trust X-Forwarded-Proto/-For. */
  trustProxy: boolean;
  /** Guards /api/admin/* (bootstrap). */
  adminToken?: string;
  /** Lets the server's own ticker move the clock. */
  tickToken: string;
  /** e.g. https://pendular.pathworkstech.ch, for set-password links. */
  publicUrl?: string;
  meBase: string;
  deskBase: string;
  /** Company sign-in (OpenID Connect), when PARKING_OIDC_* is set. */
  sso?: { label: string; clientId: string; clientSecret: string; scopes: string; /** PARKING_OIDC_DOMAINS: e-mail domains sent to it from the one sign-in field. */ domains: string[]; endpoints: () => Promise<{ authorize: string; token: string; userinfo: string }> };
  pkce: typeof pkce;
  /** Signs the SSO state cookie. */
  sealer: ReturnType<typeof signedValue>;
  /** false: only the company sign-in (PARKING_PASSWORD_LOGIN=0). */
  passwordLogin: boolean;
  fetch: typeof fetch;
}

export function authKit(env: NodeJS.ProcessEnv, fetchFn: typeof fetch = fetch): AuthKit {
  const oidc = oidcFromEnv(env);
  if (oidc && !env.PARKING_PUBLIC_URL) throw new Error('PARKING_OIDC_* needs PARKING_PUBLIC_URL (the redirect URI is <PARKING_PUBLIC_URL>/api/auth/sso/callback)');
  return {
    ...(oidc ? { sso: { label: oidc.label, clientId: oidc.clientId, clientSecret: oidc.clientSecret, scopes: oidc.scopes, domains: (env.PARKING_OIDC_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean), endpoints: oidcEndpoints(oidc, fetchFn) } } : {}),
    pkce,
    sealer: signedValue(env.PARKING_SESSION_SECRET ?? ''),
    passwordLogin: env.PARKING_PASSWORD_LOGIN !== '0',
    fetch: fetchFn,
    signer: sessionSigner(env.PARKING_SESSION_SECRET ?? ''),
    hashPassword,
    checkPassword,
    newPasswordToken,
    tokenHash,
    limiter: attemptLimiter(),
    trustProxy: env.PARKING_TRUST_PROXY === '1',
    adminToken: env.PARKING_ADMIN_TOKEN && env.PARKING_ADMIN_TOKEN.length >= 24 ? env.PARKING_ADMIN_TOKEN : undefined,
    tickToken: randomBytes(24).toString('base64url'),
    publicUrl: env.PARKING_PUBLIC_URL?.replace(/\/$/, ''),
    meBase: env.PARKING_ME_BASE ?? '/',
    deskBase: env.PARKING_DESK_BASE ?? '/desk/',
  };
}

// --- company sign-in (OpenID Connect; Infomaniak for PathWorks Tech, Cyprien 14 Dec 2026) -----------

export interface OidcConfig {
  /** Shown on the button ("Infomaniak"). */
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  /** Read from the issuer's discovery document unless set in the env. */
  endpoints?: { authorize: string; token: string; userinfo: string };
}

/** PARKING_OIDC_* (all four of client id, secret, issuer or endpoints needed); null = no company sign-in. */
export function oidcFromEnv(env: NodeJS.ProcessEnv): OidcConfig | null {
  const clientId = env.PARKING_OIDC_CLIENT_ID;
  const clientSecret = env.PARKING_OIDC_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const issuer = (env.PARKING_OIDC_ISSUER ?? 'https://login.infomaniak.com').replace(/\/$/, '');
  const a = env.PARKING_OIDC_AUTHORIZE_URL;
  const t = env.PARKING_OIDC_TOKEN_URL;
  const u = env.PARKING_OIDC_USERINFO_URL;
  return { label: env.PARKING_OIDC_LABEL ?? 'Infomaniak', issuer, clientId, clientSecret, scopes: env.PARKING_OIDC_SCOPES ?? 'openid email profile', ...(a && t && u ? { endpoints: { authorize: a, token: t, userinfo: u } } : {}) };
}

/** The issuer's endpoints: the env's, else its discovery document (kept once read). */
export function oidcEndpoints(cfg: OidcConfig, fetchFn: typeof fetch = fetch): () => Promise<{ authorize: string; token: string; userinfo: string }> {
  let found: Promise<{ authorize: string; token: string; userinfo: string }> | null = cfg.endpoints ? Promise.resolve(cfg.endpoints) : null;
  return () => {
    found ??= fetchFn(`${cfg.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) })
      .then(async (r) => {
        if (!r.ok) throw new Error(`discovery ${r.status}`);
        const d = (await r.json()) as { authorization_endpoint?: string; token_endpoint?: string; userinfo_endpoint?: string };
        if (!d.authorization_endpoint || !d.token_endpoint || !d.userinfo_endpoint) throw new Error('discovery lacks endpoints');
        return { authorize: d.authorization_endpoint, token: d.token_endpoint, userinfo: d.userinfo_endpoint };
      })
      .catch((err) => {
        found = null;
        throw err;
      });
    return found;
  };
}

/** PKCE (S256) pair and a random state. */
export function pkce(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), state: randomBytes(18).toString('base64url') };
}

/** A short signed value (the SSO round trip's state cookie): HMAC over the JSON. */
export function signedValue(secret: string) {
  const sign = (body: string) => createHmac('sha256', `sso:${secret}`).update(body).digest('base64url');
  return {
    seal(x: object): string {
      const body = Buffer.from(JSON.stringify(x)).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    open<T>(v: string | undefined): T | null {
      if (!v) return null;
      const dot = v.lastIndexOf('.');
      if (dot <= 0) return null;
      const body = v.slice(0, dot);
      const a = Buffer.from(v.slice(dot + 1));
      const b = Buffer.from(sign(body));
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      try {
        return JSON.parse(Buffer.from(body, 'base64url').toString()) as T;
      } catch {
        return null;
      }
    },
  };
}
