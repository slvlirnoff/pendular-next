/**
 * SwissPass sign-in by OpenID Connect (code flow, PKCE S256). Plaza reads only the claims the
 * customer agreed to share: name, birth date, e-mail, phone (decided 16.12.2026, no travel cards).
 * In the demo the issuer is the SwissPass mock.
 */
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import type { Customer } from '../domain/types.js';
import type { Log } from './http.js';

export interface SwissPassConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

const b64u = (b: Buffer) => b.toString('base64url');

export interface PendingSignIn {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  basketId?: string;
}

export function swissPass(cfg: SwissPassConfig, log: Log) {
  const f = cfg.fetch ?? fetch;
  let disc: Discovery | null = null;
  let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
  async function discovery(): Promise<Discovery> {
    if (disc) return disc;
    const r = await f(`${cfg.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (!r.ok) throw new Error(`SwissPass discovery ${r.status}`);
    disc = (await r.json()) as Discovery;
    jwks = createRemoteJWKSet(new URL(disc.jwks_uri), { [customFetch]: f as never });
    return disc;
  }
  return {
    async start(returnTo: string, basketId?: string, lang = 'en'): Promise<{ url: string; pending: PendingSignIn }> {
      const d = await discovery();
      const pending: PendingSignIn = { state: b64u(randomBytes(16)), nonce: b64u(randomBytes(16)), verifier: b64u(randomBytes(32)), returnTo, ...(basketId ? { basketId } : {}) };
      const u = new URL(d.authorization_endpoint);
      u.search = new URLSearchParams({
        response_type: 'code',
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        scope: 'openid profile email phone',
        state: pending.state,
        nonce: pending.nonce,
        code_challenge: b64u(createHash('sha256').update(pending.verifier).digest()),
        code_challenge_method: 'S256',
        ui_locales: lang,
        ...(basketId ? { demo_basket: basketId } : {}),
      }).toString();
      log({ source: 'swisspass', direction: 'outbound', type: 'signin_started', summary: 'sent to SwissPass sign-in', ...(basketId ? { basketId } : {}) });
      return { url: u.href, pending };
    },
    async finish(code: string, pending: PendingSignIn): Promise<Customer> {
      const d = await discovery();
      const t0 = Date.now();
      const r = await f(d.token_endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`).toString('base64')}`,
          ...(pending.basketId ? { 'X-Plaza-Basket': pending.basketId } : {}),
        },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, code_verifier: pending.verifier }),
      });
      log({ source: 'swisspass', direction: 'outbound', type: 'call', method: 'POST', path: new URL(d.token_endpoint).pathname, status: r.status, ms: Date.now() - t0, summary: 'sign-in code exchanged', ...(pending.basketId ? { basketId: pending.basketId } : {}) });
      if (!r.ok) throw new Error(`SwissPass token ${r.status}`);
      const tok = (await r.json()) as { id_token: string };
      const { payload } = await jwtVerify(tok.id_token, jwks!, { issuer: d.issuer, audience: cfg.clientId });
      if (payload.nonce !== pending.nonce) throw new Error('SwissPass nonce mismatch');
      const s = (k: string) => (typeof payload[k] === 'string' ? (payload[k] as string) : undefined);
      return {
        sub: String(payload.sub),
        firstName: s('given_name') ?? '',
        lastName: s('family_name') ?? '',
        ...(s('birthdate') ? { birthDate: s('birthdate')! } : {}),
        email: s('email') ?? '',
        ...(s('phone_number') ? { phone: s('phone_number')! } : {}),
      };
    },
    async logoutUrl(returnTo: string): Promise<string | null> {
      const d = await discovery();
      if (!d.end_session_endpoint) return null;
      const u = new URL(d.end_session_endpoint);
      u.searchParams.set('post_logout_redirect_uri', returnTo);
      u.searchParams.set('client_id', cfg.clientId);
      return u.href;
    },
  };
}
export type SwissPass = ReturnType<typeof swissPass>;
