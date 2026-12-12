import { defineConfig, devices } from '@playwright/test';

// Kiểm thử giao diện trên trình duyệt thật (chạy trong CI với Supabase local).
export default defineConfig({
  testDir: './e2e',
  timeout: 300_000,   // kịch bản đầu-cuối dài (~1,2 phút, CI chậm có lúc hơn 3 phút); 180 giây đã bị vượt ở run 46602959074
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }], ['github']],   // github: ghi lỗi thành annotation trên trang CI
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'dien-thoai', use: { ...devices['Pixel 7'] }, grepInvert: /@classic-desktop/ },
    { name: 'chromium-desktop-classic', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } }, testMatch: /dang-nhap-phan-quyen\\.spec\\.ts/, grep: /@classic-desktop/, dependencies: ['dien-thoai'] },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
