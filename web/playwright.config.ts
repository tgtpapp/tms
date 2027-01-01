import { defineConfig, devices } from '@playwright/test';

// Cổng cách ly: môi trường kiểm thử dùng chung (.github/scripts/test-env) cấp cổng
// riêng cho từng PR qua TMS_E2E_PORT, để hai lần chạy song song không tranh cổng.
// Không đặt biến này thì giữ nguyên hành vi cũ (4173) cho mọi workflow hiện có.
const e2ePort = Number(process.env.TMS_E2E_PORT ?? 4173);
const e2eBaseUrl = process.env.TMS_E2E_BASE_URL ?? `http://127.0.0.1:${e2ePort}`;

// Kiểm thử giao diện trên trình duyệt thật (chạy trong CI với Supabase local).
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  maxFailures: process.env.CI ? 1 : 0,
  testIgnore: ['**/e2e/admin/**', '**/e2e/vexere-*.spec.ts'], // Vexere extension tests không thuộc shared TMS Playwright suite.
  timeout: 600_000,   // kịch bản đầu-cuối dài (có lúc tới ~5,5 phút trên CI chậm); 180s rồi 300s đều đã bị vượt (run 46602959074, 49565594107)
  expect: { timeout: 15_000 },
  reporter: [['list'], ['./e2e/bao-cao-buoc.mjs'], ['json', { outputFile: 'test-results/ket-qua.json' }], ['html', { open: 'never' }]],   // bao-cao-buoc: in lệnh đang treo thành annotation; json: nguồn cho .github/scripts/tom-tat-e2e-loi.py; bỏ 'github' (bị cắt 4KB + chiếm mốc 10 annotation/job)
  use: {
    baseURL: e2eBaseUrl,
    actionTimeout: 30_000,   // action (click/fill…) fail sau 30s kèm LÝ DO đầy đủ (che/ngập/không ổn định) thay vì treo tới timeout 600s của test
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'dien-thoai', use: { ...devices['Pixel 7'] }, grepInvert: /@classic-desktop|@ai-desktop/ },
    { name: 'chromium-desktop-classic', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } }, testMatch: /dang-nhap-phan-quyen\.spec\.ts/, grep: /@classic-desktop|@ai-desktop/, dependencies: ['dien-thoai'] },
  ],
  webServer: {
    command: `npx vite preview --port ${e2ePort} --strictPort --host 127.0.0.1`,
    url: e2eBaseUrl,
    reuseExistingServer: false,
  },
});
