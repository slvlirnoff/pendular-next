/** The parking API on scaled data, for timing the screens: pnpm tsx apps/parking-api/bench/serve.ts --staff 10 --years 10 */
import { serve } from '@hono/node-server';
import { loadFixtures } from '@pareto/parking/node';
import { openScaled } from './scale.js';
const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]!; };
const { app } = await openScaled(loadFixtures(), Number(arg('staff', '1')), Number(arg('years', '1')));
const port = Number(process.env.PARKING_API_PORT ?? 8789);
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`bench API on :${port}`));
