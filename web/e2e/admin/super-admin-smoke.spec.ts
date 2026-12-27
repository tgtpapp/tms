import { test, expect } from '@playwright/test';

// Bản dựng Super Admin luôn phát ra `admin.html` (xem `vite build --mode admin`).
// - Job E2E riêng phục vụ thư mục dist-admin ở gốc, đồng thời chép admin.html -> index.html.
// - Job hồi quy phụ thuộc dùng chung chép dist-admin/admin.html + admin-assets vào dist/ của
//   TMS tenant. Vì vậy phải mở đúng `/admin.html`; mở `/` sẽ rơi vào app tenant (đăng nhập nhà xe)
//   và làm smoke test Super Admin báo sai.
const ADMIN_ENTRY = '/admin.html';

test('Super Admin entrypoint renders its own login screen independently', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(ADMIN_ENTRY);
  await expect(page).toHaveTitle('TMS AI – Trung tâm quản trị nền tảng');
  await expect(page.locator('input[autocomplete="email"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  expect(pageErrors).toEqual([]);
});


test('renders the isolated SaaS workspace and remains usable on desktop, tablet and mobile', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const userId = '00000000-0000-4000-8000-000000000001';
  const token = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      sub: userId, aud: 'authenticated', role: 'authenticated',
      email: 'platform-admin@example.test', iat: now, exp: now + 3600,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
    })).toString('base64url'),
    // Chữ ký phải là base64url hợp lệ: auth-js chạy decodeJWT() trong setSession() và
    // BASE64URL_REGEX chỉ nhận độ dài 4n/4n+2/4n+3, nên chuỗi 17 ký tự như
    // 'preview-signature' (4n+1) bị coi là JWT sai định dạng -> setSession trả lỗi.
    Buffer.from('preview-signature').toString('base64url'),
  ].join('.');

  await page.route('**/auth/v1/user', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      id: userId, aud: 'authenticated', role: 'authenticated',
      email: 'platform-admin@example.test',
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
      created_at: new Date().toISOString(),
    }),
  }));
  await page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/rpc/my_account_context')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          user_id: userId, tenant_id: null, tenant_code: null, tenant_name: null,
          full_name: 'Preview Admin', can_manage_users: true, is_platform_admin: true,
        }),
      });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/functions/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/platform-auth')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ session: { access_token: token, refresh_token: 'preview-refresh-token' } }),
      });
    }
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ backend: 'ok', database: 'ok', storage: 'ok' }),
    });
  });

  const authTrace: string[] = [];
  const requestTrace: string[] = [];
  page.on('request', (request) => {
    const requestUrl = request.url();
    if (requestUrl.includes('/platform-auth') || requestUrl.includes('/auth/v1/user') || requestUrl.includes('/rpc/my_account_context')) {
      requestTrace.push(request.method() + ' ' + requestUrl);
    }
  });
  page.on('response', (response) => {
    const responseUrl = response.url();
    if (responseUrl.includes('/platform-auth') || responseUrl.includes('/auth/v1/user') || responseUrl.includes('/rpc/my_account_context')) {
      authTrace.push(String(response.status()) + ' ' + responseUrl);
    }
  });
  await page.goto(ADMIN_ENTRY);

  // Đăng nhập bằng đúng form thật thay vì chèn sẵn phiên vào localStorage: khóa lưu phiên
  // kiểu `sb-<ref>-auth-token` phụ thuộc VITE_SUPABASE_URL lúc build, nên khác nhau giữa job
  // E2E Super Admin (preview-disabled.invalid) và job hồi quy dùng chung (Supabase local).
  // form -> platform-auth (mock) -> supabase.auth.setSession() tự ghi phiên đúng khóa.
  await page.locator('input[autocomplete="email"]').fill('platform-admin@example.test');
  await page.locator('input[type="password"]').fill('preview-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();

  await expect(page.locator('.sa-page-heading h1'), 'Workspace result: ' + await page.locator('body').innerText() + ' | Requests: ' + requestTrace.join(' ; ') + ' | API: ' + authTrace.join(' ; ')).toHaveText('Tổng quan nền tảng');
  await expect(page.locator('.sa-nav-item')).toHaveCount(8);
  await expect(page.locator('.sa-theme-select option')).toHaveCount(9);
  await page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Quản lý doanh nghiệp');
  await expect(page.getByRole('heading', { name: 'Danh sách doanh nghiệp', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');

  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.locator('.sa-nav-label').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
