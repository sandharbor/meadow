import { defineConfig } from '@playwright/test';
const port = process.env.MEADOW_BROWSER_APP_PORT ?? '4195';
export default defineConfig({
  testDir: './tests', fullyParallel: false, workers: 1, timeout: 90_000,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: { command: 'node scripts/serve.mjs', url: `http://127.0.0.1:${port}`, reuseExistingServer: false },
});
