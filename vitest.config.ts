import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The redesigned site (apps/web-next) reuses parts of the current one under this name.
  resolve: { alias: { '@web': fileURLToPath(new URL('./apps/web/src', import.meta.url)) } },
  // Parking API tests move the demo clock through days of rounds: a few seconds each, more on a busy machine.
  // PARKING_TEST_EXTERNAL=1 (ST10b: nothing preloaded, everything reloaded after each request) is slower.
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], testTimeout: process.env.PARKING_TEST_EXTERNAL === '1' ? 180_000 : 20_000 },
});
