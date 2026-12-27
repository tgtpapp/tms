import { test, expect } from '@playwright/test';

test('Super Admin entrypoint renders its own login screen independently', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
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
    'preview-signature',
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
  await page.addInitScript(({ storageKey, session }) => {
    localStorage.setItem(storageKey, JSON.stringify(session));
  }, {
    storageKey: 'sb-preview-disabled-auth-token',
    session: {
      access_token: token,
      refresh_token: 'preview-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: now + 3600,
      user: {
        id: userId, aud: 'authenticated', role: 'authenticated',
        email: 'platform-admin@example.test',
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      },
    },
  });
  await page.goto('/');

  await expect(page.locator('.sa-page-heading h1'), 'Workspace result: ' + await page.locator('body').innerText() + ' | Requests: ' + requestTrace.join(' ; ') + ' | API: ' + authTrace.join(' ; ')).toHaveText('Tổng quan nền tảng');
  await expect(page.locator('.sa-nav-item')).toHaveCount(8);
  await expect(page.locator('.sa-theme-select option')).toHaveCount(9);

  // Phong cách Classic/Premium: Super Admin cũng phải chuyển được giữa hai phong cách
  // trên thiết bị này (như TMS nhà xe), lựa chọn được giữ sau khi tải lại trang.
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  const experienceSelect = page.locator('.sa-experience-select');
  await expect(experienceSelect).toBeVisible();
  await expect(experienceSelect).toHaveValue('premium');
  await experienceSelect.selectOption('classic');
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  await expect(experienceSelect).toHaveValue('classic');
  await page.reload();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tổng quan nền tảng');
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  await expect(page.locator('.sa-experience-select')).toHaveValue('classic');
  await page.locator('.sa-experience-select').selectOption('premium');
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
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
