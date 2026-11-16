import { defineConfig, devices } from '@playwright/test';

/**
 * Website HQ — Playwright E2E harness config.
 *
 * Boots the app under test and runs the specs in ./tests.
 *
 * App-under-test resolution (so this harness works today against a local stub
 * and switches to the real app with zero test changes once app-infra + fleet-ui
 * merge — see README.md and OpenViking memory `e2e-engine-harness`):
 *
 *   - E2E_BASE_URL   point at an already-running server; skips the webServer boot.
 *   - E2E_WEB_SERVER command Playwright runs to boot the app
 *                    (default: the self-contained local fleet stub).
 *   - E2E_PORT       port for the default stub (default 4330).
 */

const PORT = Number(process.env.E2E_PORT ?? 4330);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

// Default command boots the zero-dependency local stub fleet screen.
// Override with the real dev command, e.g. E2E_WEB_SERVER="pnpm --filter app dev".
const webServerCommand = process.env.E2E_WEB_SERVER ?? 'node ./stub/server.mjs';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  // When E2E_BASE_URL points at an already-running server, don't boot one.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: webServerCommand,
        url: baseURL,
        env: { PORT: String(PORT) },
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
