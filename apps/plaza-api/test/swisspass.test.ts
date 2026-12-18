import { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { swissPass } from '../src/partners/swisspass.js';

async function fakeIssuer() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { challenge: string; nonce: string }>();
  const app = new Hono();
  const iss = 'http://sp.test';
  app.get('/.well-known/openid-configuration', (c) => c.json({ issuer: iss, authorization_endpoint: `${iss}/authorize`, token_endpoint: `${iss}/token`, jwks_uri: `${iss}/jwks`, end_session_endpoint: `${iss}/logout` }));
  app.get('/jwks', (c) => c.json({ keys: [jwk] }));
  app.post('/token', async (c) => {
    const f = new URLSearchParams(await c.req.text());
    const code = codes.get(f.get('code') ?? '');
    const verifier = f.get('code_verifier') ?? '';
    if (!code || createHash('sha256').update(verifier).digest('base64url') !== code.challenge) return c.json({ error: 'invalid_grant' }, 400);
    const id_token = await new SignJWT({ nonce: code.nonce, given_name: 'Anna', family_name: 'Muster', birthdate: '1988-03-14', email: 'anna.muster@example.ch', phone_number: '+41791234567' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(iss).setAudience('plaza-demo').setSubject('sp-anna').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return c.json({ access_token: 'a', token_type: 'Bearer', id_token });
  });
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => app.fetch(input instanceof Request ? input : new Request(input, init))) as typeof fetch;
  return { f, codes };
}

describe('SwissPass sign-in', () => {
  it('runs the code flow with PKCE and reads only the shared claims', async () => {
    const { f, codes } = await fakeIssuer();
    const log: string[] = [];
    const sp = swissPass({ issuer: 'http://sp.test', clientId: 'plaza-demo', clientSecret: 'x', redirectUri: 'http://plaza.test/api/auth/callback', fetch: f }, (e) => log.push(e.summary));
    const { url, pending } = await sp.start('/basket/B-1', 'B-1', 'de');
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('http://sp.test/authorize');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe('openid profile email phone travelcards');
    expect(u.searchParams.get('demo_basket')).toBe('B-1');
    codes.set('c1', { challenge: u.searchParams.get('code_challenge')!, nonce: u.searchParams.get('nonce')! });
    const c = await sp.finish('c1', pending);
    expect(c).toEqual({ sub: 'sp-anna', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-03-14', email: 'anna.muster@example.ch', phone: '+41791234567' });
    await expect(sp.finish('c1', { ...pending, verifier: 'wrong' })).rejects.toThrow();
    expect(log).toContain('sign-in code exchanged');
  });

  it('signs out back to the home page, with the slash the registered address has', async () => {
    const { f } = await fakeIssuer();
    const sp = swissPass({ issuer: 'http://sp.test', clientId: 'plaza-demo', clientSecret: 'x', redirectUri: 'http://plaza.test/api/auth/callback', fetch: f }, () => undefined);
    const u = new URL((await sp.logoutUrl('https://plaza-demo.example.ch'))!);
    expect(u.origin + u.pathname).toBe('http://sp.test/logout');
    expect(u.searchParams.get('post_logout_redirect_uri')).toBe('https://plaza-demo.example.ch/');
  });
});
