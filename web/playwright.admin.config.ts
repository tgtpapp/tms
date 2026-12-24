import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/admin',
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    headless: true,
  },
  webServer: {
    command: 'python3 -m http.server 4174 --bind 127.0.0.1 --directory dist-admin',
    url: 'http://127.0.0.1:4174/',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
