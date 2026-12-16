import { createHash, createPublicKey, verify } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18100); });
afterAll(async () => { await p.close(); });

describe('SwissPass OIDC mock', () => {
  it('runs the code flow with PKCE and issues an RS256 ID token with the profile claims only', async () => {
    const base = p.url(1);
    const disc = await (await fetch(`${base}/.well-known/openid-configuration`)).json();
    expect(disc.issuer).toBe(base);
    const verifier = 'v'.repeat(50);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const q = new URLSearchParams({ client_id: 'plaza-demo', redirect_uri: 'http://localhost:5177/api/auth/callback', response_type: 'code', scope: 'openid profile email phone', state: 's1', nonce: 'n1', code_challenge: challenge, code_challenge_method: 'S256', demo_basket: 'B-TEST1' });
    const page = await fetch(`${disc.authorization_endpoint}?${q}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Anna Muster');
    const form = new URLSearchParams({ ...Object.fromEntries(q), persona: 'sp-7d1c0a5e-anna', action: 'pick' });
    const r = await fetch(`${base}/authorize`, { method: 'POST', body: form, redirect: 'manual' });
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get('location')!);
    expect(loc.searchParams.get('state')).toBe('s1');
    const code = loc.searchParams.get('code')!;
    const bad = await fetch(disc.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:5177/api/auth/callback', client_id: 'plaza-demo', client_secret: 'plaza-demo-secret', code_verifier: 'wrong' }) });
    expect(bad.status).toBe(400);
    const tok = await (await fetch(disc.token_endpoint, { method: 'POST', headers: { authorization: `Basic ${Buffer.from('plaza-demo:plaza-demo-secret').toString('base64')}` }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:5177/api/auth/callback', code_verifier: verifier }) })).json();
    const [h, pl, sig] = tok.id_token.split('.');
    const jwks = await (await fetch(disc.jwks_uri)).json();
    const key = createPublicKey({ key: jwks.keys[0], format: 'jwk' });
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${pl}`), key, Buffer.from(sig, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(pl, 'base64url').toString());
    expect(claims).toMatchObject({ iss: base, aud: 'plaza-demo', nonce: 'n1', given_name: 'Anna', family_name: 'Muster', birthdate: '1988-04-12', email: 'anna.muster@example.ch', phone_number: '+41 79 555 01 12' });
    const ui = await (await fetch(disc.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}` } })).json();
    expect(Object.keys(ui).sort()).toEqual(['birthdate', 'email', 'family_name', 'given_name', 'phone_number', 'sub']);
    const again = await fetch(disc.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:5177/api/auth/callback', client_id: 'plaza-demo', client_secret: 'plaza-demo-secret', code_verifier: verifier }) });
    expect(again.status).toBe(400);
    const st = await (await fetch(`${p.url(0)}/state?basket=B-TEST1`)).json();
    expect(st.swisspass.signIns[0]).toMatchObject({ name: 'Anna Muster', outcome: 'tokens issued' });
  });

  it('public demo: each visitor who picks a demo person gets their own sub, the same one again next time', async () => {
    const base = p.url(1);
    const verifier = 'w'.repeat(50);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const q = new URLSearchParams({ client_id: 'plaza-demo', redirect_uri: 'http://localhost:5177/api/auth/callback', response_type: 'code', scope: 'openid profile', state: 's', code_challenge: challenge, code_challenge_method: 'S256' });
    const signIn = async (cookie?: string) => {
      const page = await fetch(`${base}/authorize?${q}`, { headers: cookie ? { cookie } : {} });
      const jar = cookie ?? (page.headers.get('set-cookie') ?? '').split(';')[0]!;
      const r = await fetch(`${base}/authorize`, { method: 'POST', headers: { cookie: jar }, body: new URLSearchParams({ ...Object.fromEntries(q), persona: 'sp-7d1c0a5e-anna', action: 'pick' }), redirect: 'manual' });
      const code = new URL(r.headers.get('location')!).searchParams.get('code')!;
      const tok = await (await fetch(`${base}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:5177/api/auth/callback', client_id: 'plaza-demo', client_secret: 'plaza-demo-secret', code_verifier: verifier }) })).json();
      const claims = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString());
      return { jar, sub: claims.sub as string, name: claims.given_name as string };
    };
    process.env.DEMO_PUBLIC = '1';
    try {
      const a = await signIn();
      const b = await signIn();
      const a2 = await signIn(a.jar);
      expect(a.jar).toMatch(/^sp_mock_visitor=/);
      expect(a.name).toBe('Anna');
      expect(a.sub).toMatch(/^sp-7d1c0a5e-anna-[0-9a-f]{12}$/);
      // The sub does not carry the visitor cookie: it can be shown (Plaza admin) without letting anyone be that visitor.
      expect(a.sub).not.toContain(a.jar.split('=')[1]!);
      expect(b.sub).not.toBe(a.sub);
      expect(a2.sub).toBe(a.sub);
    } finally {
      delete process.env.DEMO_PUBLIC;
    }
    expect((await signIn()).sub).toBe('sp-7d1c0a5e-anna');
  });

  it('sends access_denied when the fault switch cancels the sign-in', async () => {
    await fetch(`${p.url(0)}/faults`, { method: 'POST', body: JSON.stringify({ partner: 'swisspass', name: 'sign_in_cancelled', value: true }) });
    const q = new URLSearchParams({ client_id: 'plaza-demo', redirect_uri: 'http://localhost:5177/cb', response_type: 'code', scope: 'openid', state: 'x', code_challenge: 'abc', code_challenge_method: 'S256' });
    const r = await fetch(`${p.url(1)}/authorize?${q}`, { redirect: 'manual' });
    expect(new URL(r.headers.get('location')!).searchParams.get('error')).toBe('access_denied');
    p.byName.swisspass.reset();
  });
});
