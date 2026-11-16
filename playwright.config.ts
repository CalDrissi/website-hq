import { defineConfig, devices } from '@playwright/test'

// When E2E_BASE_URL is set we run the journeys against the real app (app-infra + UI
// agents, once merged). When it is unset we boot the local stub (stub/server.mjs),
// which implements docs/SELECTOR-CONTRACT.md, so the suite is green today.
const STUB_PORT = Number(process.env.STUB_PORT ?? 4317)
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${STUB_PORT}`
const usingStub = !process.env.E2E_BASE_URL

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: usingStub
    ? {
        command: 'node stub/server.mjs',
        url: `http://localhost:${STUB_PORT}/healthz`,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        env: { STUB_PORT: String(STUB_PORT) },
      }
    : undefined,
})
