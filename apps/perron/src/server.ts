/**
 * The demo's two Perrons, in one process: SBB's (headless) on :8811 in front of the SMAPI mock, mybuxi's (with its
 * portal) on :8812 in front of the mybuxi mock. Plaza's SMAPI_BASE and ONDEMAND_BASE point here.
 *   PERRON_HOST (127.0.0.1), PERRON_SBB_PORT, PERRON_MYBUXI_PORT
 *   PERRON_SBB_UPSTREAM (http://localhost:8803), PERRON_MYBUXI_UPSTREAM (http://localhost:8804): the providers
 *   PERRON_SBB_PUBLIC_URL, PERRON_MYBUXI_PUBLIC_URL (default http://localhost:<port>): record addresses, portal links
 *   PERRON_CLIENT_ID / PERRON_CLIENT_SECRET (perron / perron-demo-secret): the Perrons' own client at the providers
 *   PERRON_PLAZA_KEY (plaza-demo-key): the key Plaza reads records with; PERRON_PLAZA_WEBHOOK
 *     (http://localhost:8791/api/webhooks/osdm): where the providers' events go on to
 *   PERRON_POCKET_KEY (pocket-demo-key), PERRON_POCKET_WEBHOOK (http://localhost:8791/api/pocket/webhooks/perron): the wallet
 *   DEMO_PUBLIC=1 (the portal shows one basket), DEMO_ADMIN_TOKEN (reset)
 */
import { serve } from '@hono/node-server';
import { createPerron } from './perron.js';

const env = process.env;
const v = (k: string, d: string) => env[k] ?? d;
const host = v('PERRON_HOST', '127.0.0.1');
const sbbPort = Number(v('PERRON_SBB_PORT', '8811'));
const mybuxiPort = Number(v('PERRON_MYBUXI_PORT', '8812'));
const client = { id: v('PERRON_CLIENT_ID', 'perron'), secret: v('PERRON_CLIENT_SECRET', 'perron-demo-secret') };
const marketplaces = [{ name: 'Plaza', key: v('PERRON_PLAZA_KEY', 'plaza-demo-key'), webhookUrl: v('PERRON_PLAZA_WEBHOOK', 'http://localhost:8791/api/webhooks/osdm') }];
// Pocket, the demo's wallet: it signs its users in with SwissPass, so the providers take its word (trusted).
const wallets = [{ name: 'Pocket', key: v('PERRON_POCKET_KEY', 'pocket-demo-key'), webhookUrl: v('PERRON_POCKET_WEBHOOK', 'http://localhost:8791/api/pocket/webhooks/perron'), trusted: true }];
const common = { client, marketplaces, wallets, demoPublic: env.DEMO_PUBLIC === '1', ...(env.DEMO_ADMIN_TOKEN ? { adminToken: env.DEMO_ADMIN_TOKEN } : {}), log: (l: string) => console.log(l) };

const sbbUp = v('PERRON_SBB_UPSTREAM', 'http://localhost:8803');
const sbb = createPerron({ ...common, id: 'sbb', name: 'SBB', code: '1185', upstream: sbbUp, tokenUrl: `${sbbUp}/oauth2/v2.0/token`, publicUrl: v('PERRON_SBB_PUBLIC_URL', `http://localhost:${sbbPort}`) });
const mbUp = v('PERRON_MYBUXI_UPSTREAM', 'http://localhost:8804');
const mybuxi = createPerron({ ...common, id: 'mybuxi', name: 'mybuxi', code: '9039', upstream: mbUp, tokenUrl: `${mbUp}/oauth/token`, publicUrl: v('PERRON_MYBUXI_PUBLIC_URL', `http://localhost:${mybuxiPort}`), portal: true, ...(env.ONDEMAND_WEBHOOK_TOKEN ? { webhookToken: env.ONDEMAND_WEBHOOK_TOKEN } : {}) });

serve({ fetch: sbb.app.fetch, port: sbbPort, hostname: host });
serve({ fetch: mybuxi.app.fetch, port: mybuxiPort, hostname: host });
console.log(`SBB Perron          http://${host}:${sbbPort}     → ${sbbUp}`);
console.log(`mybuxi Perron       http://${host}:${mybuxiPort}     → ${mbUp}  portal ${mybuxi.config.publicUrl}/portal`);
