/**
 * Runs the company onboarding (T16) against a running parking API: empties the company
 * (POST /api/demo/blank), then makes Demo SA step by step with the wizard's routes, as a desk
 * user clicking through the wizard would. `pnpm demo:onboard` (API at PARKING_API_URL, default
 * http://127.0.0.1:8789). `POST /api/demo/reset` (the desk's Reset) brings the seeded demo back,
 * with its year of history.
 */
import { demoOnboardingCalls, fillPath } from '../../packages/parking/src/contract/index.js';
import { loadFixtures } from '../../packages/parking/src/node/loadFixtures.js';

const base = (process.env.PARKING_API_URL ?? 'http://127.0.0.1:8789').replace(/\/$/, '');
const fx = loadFixtures();
let step = '';
for (const c of demoOnboardingCalls(fx)) {
  if (c.step !== step) console.log(`\n${(step = c.step)}`);
  const [method, path] = c.key.split(' ') as [string, string];
  const res = await fetch(base + fillPath(path, c.params), { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, body: c.body === undefined ? undefined : JSON.stringify(c.body) });
  const body = (await res.json().catch(() => null)) as { message?: string; errors?: unknown[] } | null;
  console.log(`  ${res.status} ${c.key}${c.params ? ` ${Object.values(c.params).join(',')}` : ''}${body?.errors?.length ? ` (${body.errors.length} rows reported)` : ''}`);
  if (!res.ok) {
    console.error(body?.message ?? body);
    process.exit(1);
  }
}
const review = (await (await fetch(`${base}/api/onboarding`, { headers: { 'X-Demo-User': 'desk-mobility' } })).json()) as { ready: boolean; steps: { id: string; state: string }[] };
console.log(`\nReview: ${review.steps.map((s) => `${s.id} ${s.state}`).join(' · ')}\nReady to go live: ${review.ready ? 'yes' : 'no'}`);
