import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Sent = { url: string; headers: Record<string, string>; body: { type: string; payload: Record<string, unknown> } };

/** A page at `href`, and an Umami answering `status`: what the page sends is kept in `sent`. */
async function pageAt(href: string, status = 200, referrer = '') {
  const sent: Sent[] = [];
  const loc = new URL(href);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { hostname: loc.hostname, pathname: loc.pathname, search: loc.search, hash: loc.hash });
  vi.stubGlobal('navigator', { language: 'fr-CH' });
  vi.stubGlobal('screen', { width: 1280, height: 720 });
  vi.stubGlobal('document', { referrer });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) as Sent['body'] });
      return { ok: status === 200, json: async () => ({ cache: `token-${sent.length}` }) };
    }),
  );
  vi.stubEnv('VITE_STATS', '1');
  vi.resetModules();
  const lib = await import('../src/lib/track.js');
  return { sent, lib, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

describe('usage statistics', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the path of the page, never the places in its address', async () => {
    const { sent, lib, settle } = await pageAt('https://pareto.example.ch/fr/?h=46.70777,6.84215,Lucens&w=46.51679,6.62909,Lausanne#x', 200, 'https://www.example.org/news?id=7');
    lib.startStats('pareto');
    lib.track('compare', { ok: true, cheapest: 'transit', fastest: undefined });
    await settle();
    expect(sent.map((s) => s.url)).toEqual(['/_s/api/send', '/_s/api/send']);
    expect(sent[0]!.body.payload).toMatchObject({ hostname: 'pareto.example.ch', url: '/fr/', referrer: 'https://www.example.org/news' });
    expect(sent[1]!.body.payload).toMatchObject({ url: '/fr/', name: 'compare', data: { ok: true, cheapest: 'transit' } });
    expect(JSON.stringify(sent)).not.toMatch(/Lucens|46\.7|6\.84|id=7/);
    // The second event carries Umami's answer to the first: one visit.
    expect(sent[0]!.headers['x-umami-cache']).toBeUndefined();
    expect(sent[1]!.headers['x-umami-cache']).toBe('token-1');
  });

  it('counts a page once, and again when the path changes', async () => {
    const { sent, lib, settle } = await pageAt('https://paths.example.ch/fr/');
    lib.startStats('paths');
    lib.page();
    (location as { pathname: string }).pathname = '/de/';
    lib.page();
    await settle();
    expect(sent.map((s) => s.body.payload.url)).toEqual(['/fr/', '/de/']);
    expect(sent[1]!.body.payload.referrer).toBeUndefined();
  });

  it('stops after the first refusal: an installation without statistics', async () => {
    const { sent, lib, settle } = await pageAt('https://prisme.example.ch/en/', 502);
    lib.startStats('prisme');
    lib.track('layer', { to: 'car' });
    lib.track('layer', { to: 'time' });
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('names waits and sizes as ranges', async () => {
    const { lib } = await pageAt('https://prisme.example.ch/en/');
    expect([400, 3000, 45_000, 500_000].map(lib.seconds)).toEqual(['<1 s', '2-5 s', '40-60 s', '>2 min']);
    expect([0, 20, 21, 5000].map(lib.range)).toEqual(['0', '1-20', '21-100', '>2000']);
  });
});
