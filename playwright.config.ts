import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:1420',
    headless: true,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN'
  },
  webServer: {
    command: 'npm run dev -- --port 1420',
    url: 'http://127.0.0.1:1420',
    reuseExistingServer: true,
    timeout: 120_000
  }
});
