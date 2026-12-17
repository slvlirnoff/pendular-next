import type { MockInfo, Mock } from './shared/mock.js';
import { cors } from './shared/mock.js';
import { createSwissPass } from './swisspass/index.js';
import { createStripe } from './stripe/index.js';
import { createSmapi } from './smapi/index.js';
import { createOndemand } from './ondemand/index.js';
import { createHub } from './hub/index.js';

export interface PartnersConfig {
  host: string;
  ports: { hub: number; swisspass: number; stripe: number; smapi: number; ondemand: number };
  /** Public base URLs (behind Caddy: https://paths-demo.pwt.ch/partners/<name>). */
  urls: { hub: string; swisspass: string; stripe: string; smapi: string; ondemand: string };
  mailpitUrl: string;
  mailpitPublicUrl: string;
  resetEverySeconds: number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): PartnersConfig {
  const host = env.PARTNERS_HOST ?? '127.0.0.1';
  const port = (k: string, d: number) => Number(env[k] ?? d);
  const ports = {
    hub: port('PARTNERS_HUB_PORT', 8800), swisspass: port('SWISSPASS_PORT', 8801), stripe: port('STRIPE_MOCK_PORT', 8802),
    smapi: port('SMAPI_PORT', 8803), ondemand: port('ONDEMAND_PORT', 8804),
  };
  // One public base for all (e.g. https://paths-demo.pwt.ch/partners) or one per mock; default localhost ports.
  const base = env.PARTNERS_PUBLIC_BASE?.replace(/\/$/, '');
  const url = (k: string, name: string, p: number) => env[k]?.replace(/\/$/, '') ?? (base ? `${base}/${name}` : `http://localhost:${p}`);
  return {
    host, ports,
    urls: {
      hub: url('PARTNERS_HUB_PUBLIC_URL', 'hub', ports.hub), swisspass: url('SWISSPASS_PUBLIC_URL', 'swisspass', ports.swisspass),
      stripe: url('STRIPE_MOCK_PUBLIC_URL', 'stripe', ports.stripe), smapi: url('SMAPI_PUBLIC_URL', 'smapi', ports.smapi), ondemand: url('ONDEMAND_PUBLIC_URL', 'ondemand', ports.ondemand),
    },
    mailpitUrl: env.MAILPIT_API ?? 'http://localhost:8025',
    mailpitPublicUrl: env.MAILPIT_PUBLIC_URL ?? (base ? base.replace(/\/partners$/, '/mail') : 'http://localhost:8025'),
    resetEverySeconds: Number(env.DEMO_RESET_EVERY_S ?? 15),
  };
}

export function createPartners(cfg: PartnersConfig) {
  const info = (partner: MockInfo['partner'], title: string, imitates: string): MockInfo => ({ partner, title, imitates, port: cfg.ports[partner], publicUrl: cfg.urls[partner], hubUrl: cfg.urls.hub });
  const mocks: Mock[] = [
    createSwissPass(info('swisspass', 'SwissPass login', 'the SwissPass login (OpenID Connect)')),
    createStripe(info('stripe', 'Stripe', 'Stripe Checkout, webhooks and refunds')),
    createSmapi(info('smapi', 'SBB SMAPI', 'SBB Swiss Mobility API, Ticketing OSDM 1.1.29')),
    createOndemand(info('ondemand', 'mybuxi Gotthard', 'mybuxi Gotthard through OSDM 3.12 (on-demand rides as trips)')),
  ];
  for (const m of mocks) m.app.use('/console/*', cors());
  const hub = createHub({ mocks, publicUrl: cfg.urls.hub, mailpitUrl: cfg.mailpitUrl, mailpitPublicUrl: cfg.mailpitPublicUrl, resetEverySeconds: cfg.resetEverySeconds });
  return { mocks, hub, byName: Object.fromEntries(mocks.map((m) => [m.info.partner, m])) as Record<MockInfo['partner'], Mock> };
}
