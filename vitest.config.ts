import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The redesigned site (apps/web-next) reuses parts of the current one under this name.
  resolve: { alias: { '@web': fileURLToPath(new URL('./apps/web/src', import.meta.url)) } },
  // Parking API tests move the demo clock through days of rounds: a few seconds each, more on a busy machine.
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], testTimeout: 20_000 },
});
