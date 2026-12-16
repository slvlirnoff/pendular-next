import { createServer, type Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createPartners, configFromEnv } from '../src/partners.js';

export async function startPartners(base: number) {
  const received: { path: string; headers: Record<string, string>; body: string }[] = [];
  const plaza: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      received.push({ path: req.url ?? '', headers: req.headers as Record<string, string>, body });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}');
    });
  });
  await new Promise<void>((r) => plaza.listen(base + 91, '127.0.0.1', r));
  process.env.STRIPE_WEBHOOK_URL = `http://127.0.0.1:${base + 91}/api/webhooks/stripe`;
  process.env.ONDEMAND_WEBHOOK_URL = `http://127.0.0.1:${base + 91}/api/webhooks/osdm`;
  const cfg = configFromEnv({
    PARTNERS_HUB_PORT: String(base), SWISSPASS_PORT: String(base + 1), STRIPE_MOCK_PORT: String(base + 2), SMAPI_PORT: String(base + 3), ONDEMAND_PORT: String(base + 4),
    PARTNERS_HUB_PUBLIC_URL: `http://127.0.0.1:${base}`, SWISSPASS_PUBLIC_URL: `http://127.0.0.1:${base + 1}`, STRIPE_MOCK_PUBLIC_URL: `http://127.0.0.1:${base + 2}`,
    SMAPI_PUBLIC_URL: `http://127.0.0.1:${base + 3}`, ONDEMAND_PUBLIC_URL: `http://127.0.0.1:${base + 4}`, MAILPIT_API: 'http://127.0.0.1:9', DEMO_RESET_EVERY_S: '0',
  });
  const p = createPartners(cfg);
  const servers = [serve({ fetch: p.hub.app.fetch, port: base, hostname: '127.0.0.1' }), ...p.mocks.map((m) => serve({ fetch: m.app.fetch, port: m.info.port, hostname: '127.0.0.1' }))];
  await new Promise((r) => setTimeout(r, 50));
  const url = (n: number) => `http://127.0.0.1:${base + n}`;
  return {
    ...p, cfg, received, url,
    close: async () => { for (const s of servers) s.close(); plaza.close(); },
  };
}

export async function waitFor<T>(fn: () => T | undefined | null | false, ms = 4000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}
