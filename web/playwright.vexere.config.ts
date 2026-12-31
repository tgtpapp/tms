import { defineConfig, devices } from '@playwright/test';

// Bộ E2E riêng cho DOM reader của tiện ích Vexere.
// Không khởi động TMS tenant/Supabase; toàn bộ trang Vexere được fixture hóa,
// chỉ kiểm tra hành vi đọc ngày, phân trang và tải thêm trên Chromium thật.
export default defineConfig({
  testDir: './e2e',
  testMatch: ['vexere-date-dom.spec.ts'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
