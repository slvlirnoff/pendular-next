import { serve } from '@hono/node-server';
import { configFromEnv, createPartners } from './partners.js';

const cfg = configFromEnv();
const { mocks, hub } = createPartners(cfg);

serve({ fetch: hub.app.fetch, port: cfg.ports.hub, hostname: cfg.host });
console.log(`partners hub        http://${cfg.host}:${cfg.ports.hub}  (public ${cfg.urls.hub})`);
for (const m of mocks) {
  serve({ fetch: m.app.fetch, port: m.info.port, hostname: cfg.host });
  console.log(`${m.info.title.padEnd(19)} http://${cfg.host}:${m.info.port}  console ${m.info.publicUrl}/console`);
}
console.log(`Mailpit             ${cfg.mailpitUrl} (inbox ${cfg.mailpitPublicUrl})`);
