import { defineConfig } from 'vitest/config';

// Vitest scope: the app's unit tests under src/ only.
//  - packages/sitemap-engine uses node:test (run via `node --test`), not vitest.
//  - tests/*.spec.ts + e2e/ are Playwright suites.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
