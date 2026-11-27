import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The redesigned site (apps/web-next) reuses parts of the current one under this name.
  resolve: { alias: { '@web': fileURLToPath(new URL('./apps/web/src', import.meta.url)) } },
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'] },
});
