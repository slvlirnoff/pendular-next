/**
 * Plaza API on :8791 (PLAZA_API_PORT). Database: PLAZA_DATABASE_URL, else PGlite (PLAZA_PGLITE_DIR, absent = memory).
 * Partners (defaults = the mocks of apps/partners, see /mnt/project-files/plaza/partner-contract.md):
 *   SWISSPASS_ISSUER (http://localhost:8801), SWISSPASS_CLIENT_ID / _SECRET (plaza-demo / plaza-demo-secret)
 *   STRIPE_API_BASE (http://localhost:8802; empty = api.stripe.com), STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
 *   SMAPI_BASE (http://localhost:8811, SBB's Perron in front of the SMAPI mock), SMAPI_TOKEN_URL, SMAPI_SCOPE
 *   ONDEMAND_BASE (http://localhost:8812, mybuxi's Perron in front of the mybuxi mock), ONDEMAND_TOKEN_URL
 *   PERRON_SBB_URL / PERRON_MYBUXI_URL (= SMAPI_BASE / ONDEMAND_BASE; empty: no Perron records), PERRON_KEY (plaza-demo-key),
 *   PERRON_POCKET_KEY (pocket-demo-key): Pocket's key at the Perrons (their PERRON_POCKET_KEY)
 *   POCKET_WEB_URL (= PLAZA_WEB_URL, Pocket at /pocket/), POCKET_API_URL (= POCKET_WEB_URL), POCKET_SWISSPASS_CLIENT_ID
 *     (unset: the shop's client) / POCKET_SWISSPASS_CLIENT_SECRET (pocket-demo-secret): Pocket's own sign-in
 *   POCKET_AUTO_CONNECT=1 (demo): a new Pocket is connected to every provider at its first sign-in
 *   PERRON_MYBUXI_PORTAL (the mybuxi portal the demo page links to)
 *   OSDM_CLIENT_ID / OSDM_CLIENT_SECRET (plaza-demo / plaza-demo-secret)
 *   SMTP_URL (smtp://localhost:1025, Mailpit), PARTNERS_HUB (http://localhost:8800: the API resets the mocks there),
 *   PARTNERS_HUB_PUBLIC (= PARTNERS_HUB: where the browser loads the panel from, behind a proxy), DEMO_ADMIN_TOKEN,
 *   DEMO_PUBLIC=1 (hosted demo: Reset touches only the visitor's baskets; X-Demo-Admin for all)
 *   PLAZA_WEB_URL (http://localhost:5180), PLAZA_API_URL (http://localhost:8791), PLAZA_SECURE_COOKIES=1 behind TLS
 */
import { serve } from '@hono/node-server';
import { openDb } from '@pareto/plaza-db';
import { plazaApp } from './app.js';
import { eventBus } from './events.js';
import { memoryMailer, smtpMailer } from './mail.js';
import { recordingFetch } from './partners/http.js';
import { onDemandGateway, smapiGateway } from './partners/osdm.js';
import { perronClient, perronWallet } from './partners/perron.js';
import { pocket } from './pocket/pocket.js';
import { plazaSpace } from './space/space.js';
import { stripeGateway } from './partners/stripe.js';
import { swissPass } from './partners/swisspass.js';
import { shop } from './shop.js';
import { dbStore } from './store.js';

const env = process.env;
const v = (k: string, dflt: string) => (env[k] === undefined ? dflt : env[k]!);
const port = Number(v('PLAZA_API_PORT', '8791'));
const web = v('PLAZA_WEB_URL', 'http://localhost:5180');
const api = v('PLAZA_API_URL', `http://localhost:${port}`);
const hub = v('PARTNERS_HUB', 'http://localhost:8800');
const hubPublic = v('PARTNERS_HUB_PUBLIC', hub);
const adminToken = v('DEMO_ADMIN_TOKEN', 'plaza-demo-admin');
const clientId = v('OSDM_CLIENT_ID', 'plaza-demo');
const clientSecret = v('OSDM_CLIENT_SECRET', 'plaza-demo-secret');

const db = await openDb(env);
const store = await dbStore(db);
const bus = eventBus(store);
const log = bus.log;

const smapiBase = v('SMAPI_BASE', 'http://localhost:8811');
const ondemandBase = v('ONDEMAND_BASE', 'http://localhost:8812');
const perronKey = v('PERRON_KEY', 'plaza-demo-key');
const sbbPerron = v('PERRON_SBB_URL', smapiBase);
const mybuxiPerron = v('PERRON_MYBUXI_URL', ondemandBase);
const perrons = {
  ...(sbbPerron ? { smapi: perronClient({ base: sbbPerron, key: perronKey }) } : {}),
  ...(mybuxiPerron ? { ondemand: perronClient({ base: mybuxiPerron, key: perronKey }) } : {}),
};
const smapi = smapiGateway({ base: smapiBase, tokenUrl: v('SMAPI_TOKEN_URL', `${smapiBase}/oauth2/v2.0/token`), clientId, clientSecret, ...(env.SMAPI_SCOPE ? { scope: env.SMAPI_SCOPE } : {}), fetch: recordingFetch('smapi', log) });
const ondemand = onDemandGateway({ base: ondemandBase, tokenUrl: v('ONDEMAND_TOKEN_URL', `${ondemandBase}/oauth/token`), clientId, clientSecret, fetch: recordingFetch('ondemand', log) });
const stripeBase = v('STRIPE_API_BASE', 'http://localhost:8802');
const stripe = stripeGateway({ secretKey: v('STRIPE_SECRET_KEY', 'sk_test_mock_plaza'), webhookSecret: v('STRIPE_WEBHOOK_SECRET', 'whsec_mock_plaza'), ...(stripeBase ? { apiBase: stripeBase } : {}) }, log);
const swisspass = swissPass({ issuer: v('SWISSPASS_ISSUER', 'http://localhost:8801'), clientId: v('SWISSPASS_CLIENT_ID', 'plaza-demo'), clientSecret: v('SWISSPASS_CLIENT_SECRET', 'plaza-demo-secret'), redirectUri: `${api}/api/auth/callback` }, log);
// Pocket: its own address and SwissPass client (demo: pocket-demo host, client pocket-demo). Defaults: in the
// shop's dev server at /pocket/, signing in with the shop's client.
const pocketWeb = v('POCKET_WEB_URL', web);
const pocketClient = env.POCKET_SWISSPASS_CLIENT_ID;
const pocketSignIn = pocketClient
  ? swissPass({ issuer: v('SWISSPASS_ISSUER', 'http://localhost:8801'), clientId: pocketClient, clientSecret: v('POCKET_SWISSPASS_CLIENT_SECRET', 'pocket-demo-secret'), redirectUri: `${v('POCKET_API_URL', pocketWeb)}/api/pocket/auth/callback` }, log)
  : undefined;
const smtp = v('SMTP_URL', 'smtp://localhost:1025');
const mail = smtp ? smtpMailer(smtp) : memoryMailer();

// Pocket, the wallet beside the shop: it reads each traveller's space at the Perrons with its own key.
const pocketKey = v('PERRON_POCKET_KEY', 'pocket-demo-key');
const wallets = [
  ...(sbbPerron ? [perronWallet({ id: 'sbb', name: 'SBB', base: sbbPerron, key: pocketKey })] : []),
  ...(mybuxiPerron ? [perronWallet({ id: 'mybuxi', name: 'mybuxi', base: mybuxiPerron, key: pocketKey })] : []),
];
// Plaza's own traveller spaces: its notifications (orders, refunds) for the people who buy here. Pocket reads
// them like a Perron's space; in this process the call goes straight to the space's routes.
let toldPocket: (accounts: string[], what: string) => void = () => undefined;
const space = plazaSpace({ db, publicUrl: api, wallets: [{ name: 'Pocket', key: pocketKey, trusted: true }], told: (a, w) => toldPocket(a, w) });
await space.migrate();
const plazaSpaceClient = perronWallet({ id: 'plaza', name: 'Plaza', base: 'http://plaza-space', prefix: '/x-plaza', key: pocketKey, fetch: (u, init) => Promise.resolve(space.app.fetch(new Request(u, init))) });
// Demo people (POCKET_DEMO_PEOPLE=0 turns it off): Luca lets Anna book for him, on a first start, after a full reset
// and at Anna's or Luca's first sign-in since start (one Anna and one Luca for every visitor).
const demoPeople = env.POCKET_DEMO_PEOPLE !== '0';
const wallet = pocket({ db, perrons: wallets, marketplaces: [plazaSpaceClient], cards: (c) => swisspass.cards({ ...c, email: '' }), autoConnect: env.POCKET_AUTO_CONNECT === '1', demoPeople });
await wallet.migrate();
if (demoPeople && !(await db.query('select 1 from pocket_account limit 1')).rows.length) await wallet.seedDemo().catch((e) => console.error('pocket demo people', e));
toldPocket = (accounts, what) => void wallet.spacesChanged('plaza', accounts, what).catch(() => undefined);

const s = shop({ store, bus, smapi, ondemand, stripe, mail, webUrl: web, perrons, swisspass, pocket: wallet, alerts: space });

const findBasket = async (bookingId: string) => {
  const r = await db.query<{ basket_id: string }>('select basket_id from booking where gateway_booking_id = $1 limit 1', [bookingId]);
  if (r.rows[0]) return r.rows[0].basket_id;
  const j = await db.query<{ id: string }>(`select id from basket where state::text like $1 order by updated_at desc limit 1`, [`%"id":"${bookingId.replace(/[%_"\\]/g, '')}"%`]);
  return j.rows[0]?.id ?? null;
};

const app = plazaApp({
  shop: s,
  bus,
  swisspass,
  stripe,
  ondemand,
  findBasket,
  resetStore: async () => {
    await store.reset();
    await wallet.reset();
    await space.reset();
  },
  ...(demoPeople ? { seedDemo: () => wallet.seedDemo() } : {}),
  pocket: wallet,
  pocketKey,
  space,
  ...(pocketSignIn ? { pocketSignIn, pocketWebUrl: pocketWeb } : {}),
  webUrl: web,
  partners: {
    hub: hubPublic,
    swisspass: v('SWISSPASS_CONSOLE', 'http://localhost:8801/console'),
    stripe: v('STRIPE_CONSOLE', 'http://localhost:8802/console'),
    smapi: v('SMAPI_CONSOLE', 'http://localhost:8803/console'),
    ondemand: v('ONDEMAND_CONSOLE', 'http://localhost:8804/console'),
    mail: v('MAILPIT_UI', 'http://localhost:8025'),
    mybuxiPortal: v('PERRON_MYBUXI_PORTAL', `${mybuxiPerron || 'http://localhost:8812'}/portal`),
  },
  resetPartners: async () => {
    const r = await fetch(`${hub}/reset`, { method: 'POST', headers: { 'X-Demo-Admin': adminToken } });
    if (!r.ok) throw new Error(`hub reset ${r.status}`);
    // The Perrons forget their records with the mocks behind them.
    for (const p of Object.values(perrons)) await p.reset(adminToken).catch((e) => console.error('perron reset', e));
  },
  resetBasket: async (basketId: string) => {
    const r = await fetch(`${hub}/reset?basket=${encodeURIComponent(basketId)}`, { method: 'POST' });
    if (!r.ok) throw new Error(`hub reset ${r.status}`);
  },
  publicDemo: env.DEMO_PUBLIC === '1',
  adminToken,
  secureCookies: env.PLAZA_SECURE_COOKIES === '1',
});

// Lapsed holds, every 20 s.
setInterval(() => void s.expireHolds().catch((e) => console.error('hold expiry', e)), 20_000).unref();

serve({ fetch: app.fetch, port, hostname: v('PLAZA_API_HOST', '127.0.0.1') }, () => console.log(`plaza-api on http://localhost:${port} (web ${web})`));
