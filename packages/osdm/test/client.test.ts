import { describe, expect, it } from 'vitest';
import { createOsdmClient, OsdmError, stopNumberOf, chf, priceValue } from '../src/index.js';

describe('osdm client', () => {
  it('fetches a token once, sends OSDM headers, and turns Problems into OsdmError', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      if (url.endsWith('/token')) return new Response(JSON.stringify({ access_token: 't1', expires_in: 3600 }));
      if (url.endsWith('/bad')) return new Response(JSON.stringify({ problems: [{ code: 'x', title: 'Nope' }] }), { status: 400 });
      return new Response(JSON.stringify({ ok: true }));
    }) as unknown as typeof fetch;
    const c = createOsdmClient({ base: 'http://x', tokenUrl: 'http://x/token', clientId: 'a', clientSecret: 'b', requestor: 'plaza-demo', headers: { 'X-Plaza-Basket': 'B-1' }, fetch: fake });
    expect(await c.post('/offers', {})).toEqual({ ok: true });
    await c.get('/reduction-cards');
    expect(calls.filter((x) => x.url.endsWith('/token'))).toHaveLength(1);
    expect(calls[1]!.headers).toMatchObject({ Requestor: 'plaza-demo', authorization: 'Bearer t1', 'X-Plaza-Basket': 'B-1' });
    const err = (await c.get('/bad').catch((e: unknown) => e)) as OsdmError;
    expect(err).toBeInstanceOf(OsdmError);
    expect(err.problems[0]?.title).toBe('Nope');
  });
  it('asks for a new token once when the provider no longer knows its token (after a restart or reset)', async () => {
    let n = 0;
    const known = new Set<string>();
    const fake = (async (url: string, init: RequestInit) => {
      if (url.endsWith('/token')) {
        const t = `t${++n}`;
        known.add(t);
        return new Response(JSON.stringify({ access_token: t, expires_in: 3600 }));
      }
      const auth = (init.headers as Record<string, string>).authorization?.slice(7) ?? '';
      return known.has(auth) ? new Response(JSON.stringify({ ok: auth })) : new Response('{}', { status: 401 });
    }) as unknown as typeof fetch;
    const c = createOsdmClient({ base: 'http://x', tokenUrl: 'http://x/token', clientId: 'a', clientSecret: 'b', fetch: fake });
    expect(await c.get('/a')).toEqual({ ok: 't1' });
    known.clear();
    expect(await c.get('/a')).toEqual({ ok: 't2' });
    // Refused with a fresh token too: an error, not a loop.
    const deny = (async (url: string) => (url.endsWith('/token') ? new Response(JSON.stringify({ access_token: 'x' })) : new Response('{}', { status: 401 }))) as unknown as typeof fetch;
    const d = createOsdmClient({ base: 'http://x', tokenUrl: 'http://x/token', clientId: 'a', clientSecret: 'b', fetch: deny });
    await expect(d.get('/a')).rejects.toMatchObject({ status: 401 });
  });
  it('helpers', () => {
    expect(stopNumberOf('urn:uic:stn:8503000')).toBe('8503000');
    expect(priceValue(chf(33.2))).toBe(33.2);
  });
});
