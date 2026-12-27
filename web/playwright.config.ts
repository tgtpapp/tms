import { defineConfig, devices } from '@playwright/test';

// Kiểm thử giao diện trên trình duyệt thật (chạy trong CI với Supabase local).
export default defineConfig({
  testDir: './e2e',
  timeout: 600_000,   // kịch bản đầu-cuối dài (có lúc tới ~5,5 phút trên CI chậm); 180s rồi 300s đều đã bị vượt (run 46602959074, 49565594107)
  expect: { timeout: 15_000 },
  reporter: [['list'], ['./e2e/bao-cao-buoc.mjs'], ['json', { outputFile: 'test-results/ket-qua.json' }], ['html', { open: 'never' }]],   // bao-cao-buoc: in lệnh đang treo thành annotation; json: nguồn cho .github/scripts/tom-tat-e2e-loi.py; bỏ 'github' (bị cắt 4KB + chiếm mốc 10 annotation/job)
  use: {
    baseURL: 'http://127.0.0.1:4173',
    actionTimeout: 30_000,   // action (click/fill…) fail sau 30s kèm LÝ DO đầy đủ (che/ngập/không ổn định) thay vì treo tới timeout 600s của test
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Spec trong e2e/admin/ chỉ chạy dưới playwright.admin.config.ts (phục vụ dist-admin ở '/');
    // loại khỏi suite tenant vì project phụ thuộc khiến Playwright chạy toàn bộ suite này khi desktop-classic được chọn.
    { name: 'dien-thoai', use: { ...devices['Pixel 7'] }, grepInvert: /@classic-desktop|@ai-desktop/, testIgnore: /\/admin\// },
    { name: 'chromium-desktop-classic', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } }, testMatch: /dang-nhap-phan-quyen\.spec\.ts/, grep: /@classic-desktop|@ai-desktop/, dependencies: ['dien-thoai'] },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
