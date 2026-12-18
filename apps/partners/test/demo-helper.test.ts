import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bus } from '../src/shared/log.js';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18300); });
afterAll(async () => { await p.close(); });

const verifier = 'h'.repeat(50);
const q = new URLSearchParams({
  client_id: 'plaza-demo', redirect_uri: 'http://localhost:5177/api/auth/callback', response_type: 'code', scope: 'openid profile email', state: 's',
  code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ui_locales: 'de',
});

describe('SwissPass log-in page with the demo helper', () => {
  it('shows the e-mail step and a closed demo helper that fills a demo person', async () => {
    const html = await (await fetch(`${p.url(1)}/authorize?${q}`)).text();
    expect(html).toContain('Swiss<b>Pass</b>');
    expect(html).toContain('data-step="email"');
    expect(html).toMatch(/<aside class="dh" id="dh-panel"[^>]*hidden>/);
    expect(html).toContain('Schliessen');
    expect(html).toContain('anna.muster@example.ch');
    expect(html).not.toContain('name="persona"');
  });

  it('logs in by e-mail and the demo password, and refuses a wrong one without logging it', async () => {
    const post = (body: Record<string, string>) => fetch(`${p.url(1)}/authorize`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(q), ...body }), redirect: 'manual' });
    const bad = await post({ action: 'login', email: 'luca.bianchi@example.ch', password: 'hunter2' });
    expect(bad.status).toBe(400);
    const page = await bad.text();
    expect(page).toContain('data-step="password"');
    expect(page).toContain('Passwort nicht erkannt');
    const ok = await post({ action: 'login', email: 'Luca.Bianchi@example.ch ', password: 'demo' });
    expect(ok.status).toBe(302);
    const code = new URL(ok.headers.get('location')!).searchParams.get('code')!;
    const tok = await (await fetch(`${p.url(1)}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:5177/api/auth/callback', client_id: 'plaza-demo', client_secret: 'plaza-demo-secret', code_verifier: verifier }) })).json();
    expect(JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString())).toMatchObject({ given_name: 'Luca', email: 'luca.bianchi@example.ch' });
    const logged = JSON.stringify(bus.list({ partner: 'swisspass' }));
    expect(logged).not.toContain('hunter2');
  });

  it('registers a new demo person from the register form (reg_email)', async () => {
    const r = await fetch(`${p.url(1)}/authorize`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(q), action: 'create', given_name: 'Lena', family_name: 'Huber', birthdate: '1990-02-03', reg_email: 'lena.huber@example.ch', email: '' }), redirect: 'manual' });
    expect(r.status).toBe(302);
    const again = await fetch(`${p.url(1)}/authorize`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(q), action: 'login', email: 'lena.huber@example.ch', password: 'demo' }), redirect: 'manual' });
    expect(again.status).toBe(302);
    const taken = await fetch(`${p.url(1)}/authorize`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(q), action: 'create', given_name: 'Anna', family_name: 'Zwei', birthdate: '1990-02-03', reg_email: 'Anna.Muster@example.ch' }), redirect: 'manual' });
    expect(taken.status).toBe(400);
    const html = await taken.text();
    expect(html).toContain('data-step="password"');
    expect(html).toContain('schon ein Demokonto');
  });
});

describe('Stripe payment page with the demo helper', () => {
  async function session() {
    const r = await fetch(`${p.url(2)}/v1/checkout/sessions`, {
      method: 'POST', headers: { authorization: 'Bearer sk_test_mock_plaza', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ mode: 'payment', success_url: 'http://localhost:5177/paid', customer_email: 'anna.muster@example.ch', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'chf', 'line_items[0][price_data][unit_amount]': '800', 'line_items[0][price_data][product_data][name]': 'Ride' }),
    });
    return (await r.json()) as { url: string };
  }

  it('has a card form and a closed helper with the one demo card', async () => {
    const html = await (await fetch((await session()).url)).text();
    expect(html).toContain('name="cvc"');
    expect(html).toMatch(/<aside class="dh" id="dh-panel"[^>]*hidden>/);
    expect(html).toContain('4242 4242 4242 4242');
    expect(html).not.toMatch(/9995|3155|[Tt]est card/);
    expect(html).toContain('Anna Muster');
  });

  it('takes only the demo card, checks expiry and CVC, and never logs the CVC', async () => {
    const s = await session();
    const pay = (body: Record<string, string>) => fetch(s.url, { method: 'POST', body: new URLSearchParams({ action: 'pay', ...body }), redirect: 'manual' });
    for (const card of ['5555 4444 3333 1111', '4000 0000 0000 9995']) expect((await pay({ card, exp: '12 / 30', cvc: '987' })).headers.get('location')).toContain('error=unknown');
    expect((await pay({ card: '4242424242424242', exp: '13/30', cvc: '987' })).headers.get('location')).toContain('error=details');
    expect((await pay({ card: '4242424242424242', exp: '01/20', cvc: '987' })).headers.get('location')).toContain('error=details');
    expect((await pay({ card: '4242424242424242', exp: '12/30', cvc: '987' })).headers.get('location')).toBe('http://localhost:5177/paid');
    expect(JSON.stringify(bus.list({ partner: 'stripe' }))).not.toContain('"cvc":"987"');
  });
});
