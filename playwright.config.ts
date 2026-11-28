import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests in a real browser (NFR-10). They drive the Edge installed on Windows, so no browser is downloaded,
 * and run against the real server with the built web app (`npm run build` first; `npm run e2e` does both) in an empty
 * data folder, .data-e2e, activated with the mock development key pair.
 */
export const E2E_PORT = 5198;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: 'msedge',
    headless: true,
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx tsx e2e/start-server.ts',
    url: `http://127.0.0.1:${E2E_PORT}/api/status`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
  },
});
