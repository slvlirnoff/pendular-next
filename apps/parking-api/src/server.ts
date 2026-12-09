import { serve } from '@hono/node-server';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from './app.js';

const port = Number(process.env.PARKING_API_PORT ?? 8789);
const app = createApp(loadFixtures(process.env.PARKING_DEMO_DIR));
serve({ fetch: app.fetch, port, hostname: process.env.PARKING_API_HOST ?? '127.0.0.1' }, (info) => {
  console.log(`parking API on http://${info.address}:${info.port} (fixtures from data/demo)`);
});
