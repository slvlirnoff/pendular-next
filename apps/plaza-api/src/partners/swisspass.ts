/**
 * SwissPass sign-in by OpenID Connect (code flow, PKCE S256). Plaza reads the claims the customer agreed
 * to share (name, birth date, e-mail, phone) and, since Step 1 of the wallet plan (17.12.2026), their travel
 * cards (Half Fare, GA: scope travelcards) instead of letting them type one. Before a hold Plaza checks the
 * cards again with its client credentials (a GA given back shows at once). In the demo the issuer is the
 * SwissPass mock; its card format is its own and is mapped here to the shared pass schema.
 */
import { NSID, type Pass } from '@pareto/schemas';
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

/** A travel card as the SwissPass (mock) sends it. */
interface SwissPassCard {
  type: 'HALBTAX' | 'GA';
  cardNumber: string;
  travelClass?: 1 | 2;
  validFrom: string;
  validTo: string;
  status: 'VALID' | 'CANCELLED';
}

const ISSUER = { id: 'swisspass', name: 'SwissPass' } as const;
/** SwissPass cards in the shared pass schema; the last day counts to its end (Zurich). */
export function passesOf(cards: SwissPassCard[], holder: { firstName?: string; lastName?: string; birthDate?: string; account?: string }, at = new Date().toISOString()): Pass[] {
  return cards.map((c) => ({
    $type: NSID.pass,
    issuer: ISSUER,
    kind: c.type === 'GA' ? 'ga' : 'half-fare',
    name: c.type === 'GA' ? `GA travelcard, ${c.travelClass ?? 2}${(c.travelClass ?? 2) === 1 ? 'st' : 'nd'} class` : 'Half Fare travelcard',
    number: c.cardNumber,
    holder,
    ...(c.type === 'GA' ? { travelClass: c.travelClass ?? 2 } : {}),
    validFrom: new Date(`${c.validFrom}T00:00:00+01:00`).toISOString(),
    validUntil: new Date(`${c.validTo}T23:59:59+01:00`).toISOString(),
    status: c.status === 'VALID' ? 'active' : 'revoked',
    ...(c.status === 'CANCELLED' ? { revokedReason: 'cancelled_by_issuer' as const } : {}),
    statusChangedAt: at,
  }));
}

export interface PendingSignIn {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  basketId?: string;
}

const holderOf = (c: Customer) => ({ firstName: c.firstName, lastName: c.lastName, ...(c.birthDate ? { birthDate: c.birthDate } : {}) });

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
        scope: 'openid profile email phone travelcards',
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
      const tok = (await r.json()) as { id_token: string; access_token?: string; scope?: string };
      const { payload } = await jwtVerify(tok.id_token, jwks!, { issuer: d.issuer, audience: cfg.clientId });
      if (payload.nonce !== pending.nonce) throw new Error('SwissPass nonce mismatch');
      const s = (k: string) => (typeof payload[k] === 'string' ? (payload[k] as string) : undefined);
      const c: Customer = {
        sub: String(payload.sub),
        firstName: s('given_name') ?? '',
        lastName: s('family_name') ?? '',
        ...(s('birthdate') ? { birthDate: s('birthdate')! } : {}),
        email: s('email') ?? '',
        ...(s('phone_number') ? { phone: s('phone_number')! } : {}),
      };
      // Travel cards, when the customer shared them: read with their access token. A failure leaves none (typed then).
      if (tok.access_token && (tok.scope ?? '').split(' ').includes('travelcards')) {
        try {
          const cr = await f(`${cfg.issuer.replace(/\/$/, '')}/api/travel-cards`, { headers: { authorization: `Bearer ${tok.access_token}`, ...(pending.basketId ? { 'X-Plaza-Basket': pending.basketId } : {}) } });
          log({ source: 'swisspass', direction: 'outbound', type: 'call', method: 'GET', path: '/api/travel-cards', status: cr.status, summary: 'travel cards read', ...(pending.basketId ? { basketId: pending.basketId } : {}) });
          if (cr.ok) c.cards = passesOf(((await cr.json()) as { travelCards?: SwissPassCard[] }).travelCards ?? [], holderOf(c));
        } catch {
          /* no cards then */
        }
      }
      return c;
    },
    /** The customer's cards now (a live check before a hold): Plaza's client credentials and the customer's SwissPass id. */
    async cards(c: Customer, basketId?: string): Promise<Pass[] | null> {
      if (!c.sub) return null;
      const t0 = Date.now();
      const r = await f(`${cfg.issuer.replace(/\/$/, '')}/api/customers/${encodeURIComponent(c.sub)}/travel-cards`, {
        headers: { authorization: `Basic ${Buffer.from(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`).toString('base64')}`, ...(basketId ? { 'X-Plaza-Basket': basketId } : {}) },
        signal: AbortSignal.timeout(8000),
      });
      log({ source: 'swisspass', direction: 'outbound', type: 'call', method: 'GET', path: '/api/customers/{sub}/travel-cards', status: r.status, ms: Date.now() - t0, summary: 'travel cards checked', ...(basketId ? { basketId } : {}) });
      if (!r.ok) return null;
      return passesOf(((await r.json()) as { travelCards?: SwissPassCard[] }).travelCards ?? [], holderOf(c));
    },
    /** Where to send the browser to sign out of SwissPass; it comes back to returnTo (an address, e.g. the shop's home). */
    async logoutUrl(returnTo: string): Promise<string | null> {
      const d = await discovery();
      if (!d.end_session_endpoint) return null;
      const u = new URL(d.end_session_endpoint);
      // As a full URL ("https://host" → "https://host/"): the address must match a registered one, which ends in "/".
      u.searchParams.set('post_logout_redirect_uri', new URL(returnTo).href);
      u.searchParams.set('client_id', cfg.clientId);
      return u.href;
    },
  };
}
export type SwissPass = ReturnType<typeof swissPass>;
