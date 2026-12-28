// Issue #311 — UI CRUD parity thật giữa Classic và Premium.
// Chỉ chạy với Supabase LOCAL/CI và tài khoản fixture được cấp qua GitHub Actions secrets/env.
// Không dùng Production, không chứa thông tin đăng nhập hoặc API key trong source.
import { expect, test, type Page } from '@playwright/test';

const OWNER_EMAIL = process.env.TMS_311_OWNER_EMAIL ?? '';
const OWNER_PASSWORD = process.env.TMS_311_OWNER_PASSWORD ?? '';
const hasCredentials = Boolean(OWNER_EMAIL && OWNER_PASSWORD);

async function login(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Đăng nhập', exact: true })).toBeVisible();
  await page.getByLabel('Số điện thoại', { exact: true }).fill(OWNER_EMAIL);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.shell, .sidebar').first()).toBeVisible({ timeout: 90_000 });
}

async function openRoutes(page: Page) {
  if (await page.locator('.mtab-bar').isVisible().catch(() => false)) {
    const menu = page.locator('.mtab-bar button.mtab').filter({ hasText: /^Menu$/ }).first();
    await menu.click();
    const routeMenu = page.locator('section.adm-grp button.adm-row')
      .filter({ has: page.locator('.adm-lbl', { hasText: /^Tuyến$/ }) }).first();
    if (await routeMenu.count()) {
      await routeMenu.click();
      return;
    }
  }
  const side = page.locator('.side-nav button.side-link').filter({ hasText: /^Tuyến$/ }).first();
  await expect(side).toBeVisible();
  await side.click();
}

for (const experience of ['classic', 'premium'] as const) {
  test(`#311 UI CRUD thật — ${experience}: thêm, sửa, hủy xóa, xác nhận xóa + responsive/theme`, async ({ page }) => {
    test.skip(!hasCredentials, 'Cần TMS_311_OWNER_EMAIL và TMS_311_OWNER_PASSWORD của owner fixture trên Supabase LOCAL/CI.');
    await page.addInitScript((mode) => {
      localStorage.setItem('tms.experience-mode', mode);
      localStorage.setItem('tms.premium-default-v1', '1');
      const raw = JSON.parse(localStorage.getItem('tms-giao-dien-2') ?? '{}');
      localStorage.setItem('tms-giao-dien-2', JSON.stringify({ ...raw, mode: 'light' }));
    }, experience);
    await login(page);
    await expect(page.locator('html')).toHaveAttribute('data-experience', experience);
    await openRoutes(page);
    await expect(page.getByRole('heading', { name: 'Thêm tuyến', exact: true })).toBeVisible();

    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    const code = `Q311${suffix}`;
    const initialName = `E2E #311 ${experience} ${suffix}`;
    const editedName = `${initialName} ĐÃ SỬA`;

    // CREATE qua form UI.
    await page.getByLabel('Mã tuyến', { exact: true }).fill(code);
    await page.getByLabel('Tên tuyến', { exact: true }).fill(initialName);
    await page.getByRole('button', { name: 'Thêm tuyến', exact: true }).click();
    const row = page.locator('li.item').filter({ hasText: code });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText(initialName);

    // UPDATE qua modal UI.
    await row.getByRole('button', { name: 'Sửa', exact: true }).click();
    const editDialog = page.getByRole('dialog', { name: `Sửa tuyến ${initialName}` });
    await expect(editDialog).toBeVisible();
    await editDialog.getByLabel('Tên tuyến chiều đi', { exact: true }).fill(editedName);
    await editDialog.getByRole('button', { name: 'Lưu tuyến', exact: true }).click();
    await expect(row).toContainText(editedName, { timeout: 30_000 });

    // CANCEL DELETE: mở xác nhận thật, bấm Thôi và xác nhận bản ghi vẫn còn.
    await row.getByRole('button', { name: 'Xóa', exact: true }).click();
    await expect(row.getByText(`Xóa tuyến ${editedName}? Giờ chạy và các chuyến chưa có vé / hàng của tuyến cũng bị xóa.`)).toBeVisible();
    await row.getByRole('button', { name: 'Thôi', exact: true }).click();
    await expect(row).toContainText(editedName);
    await expect(row.getByRole('button', { name: 'Xóa', exact: true })).toBeVisible();

    // DELETE CONFIRM: xác nhận qua chính UI và chờ dữ liệu biến mất khỏi danh sách.
    await row.getByRole('button', { name: 'Xóa', exact: true }).click();
    await row.getByRole('button', { name: 'Xóa hẳn', exact: true }).click();
    await expect(page.locator('li.item').filter({ hasText: code })).toHaveCount(0, { timeout: 30_000 });

  });
}


// Kiểm tra giao diện độc lập, không cần tài khoản Supabase.
// Thiếu fixture chỉ bỏ qua CRUD; responsive/theme vẫn được kiểm tra ở màn hình đăng nhập.
for (const experience of ['classic', 'premium'] as const) {
  test(`#311 giao diện ${experience}: responsive 390/820/1366 và Light/Dark không cần đăng nhập`, async ({ page }) => {
    await page.addInitScript((mode) => {
      localStorage.setItem('tms.experience-mode', mode);
      localStorage.setItem('tms.premium-default-v1', '1');
    }, experience);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-experience', experience);

    for (const theme of ['light', 'dark'] as const) {
      await page.locator('html').evaluate((el, value) => {
        (el as HTMLElement).dataset.mode = value;
      }, theme);
      for (const width of [390, 820, 1366]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await page.evaluate(() => ({
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
          hasNavigation: Boolean(document.querySelector('.sidebar, .mtab-bar, nav')),
        }));
        expect(metrics.hasNavigation, `Thiếu điều hướng ở ${width}px / ${theme}`).toBe(true);
        expect(metrics.document, `Tràn ngang ở ${width}px / ${theme}`).toBeLessThanOrEqual(metrics.viewport + 1);
      }
    }
  });
}
