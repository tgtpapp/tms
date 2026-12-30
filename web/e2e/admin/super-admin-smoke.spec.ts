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
  const provisioningRequests: Array<{ type: 'tenant' | 'owner' | 'readiness'; body: Record<string, unknown> }> = [];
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
    if (url.includes('/rpc/platform_create_tenant')) {
      provisioningRequests.push({ type: 'tenant', body: route.request().postDataJSON() as Record<string, unknown> });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('00000000-0000-4000-8000-000000000099') });
    }
    if (url.includes('/rpc/platform_tenants_admin_list')) {
      const ownerCreated = provisioningRequests.some((request) => request.type === 'owner');
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(ownerCreated ? [{
          id: '00000000-0000-4000-8000-000000000099', code: 'tenant-preview', name: 'Nhà xe kiểm thử',
          status: 'active', has_owner: true, owner_pending: false, subscription_plan: 'trial',
          trial_started_at: new Date().toISOString(), trial_ends_at: new Date(Date.now() + 86400000).toISOString(),
          subscription_expires_at: null, gemini_connected: false, gemini_model: null,
        }] : []),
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
    if (url.includes('/admin-users')) {
      provisioningRequests.push({ type: 'owner', body: route.request().postDataJSON() as Record<string, unknown> });
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ user_id: '00000000-0000-4000-8000-000000000098', owner_pending_verification: true }),
      });
    }
    if (url.includes('/platform-tenant-provisioning')) {
      provisioningRequests.push({ type: 'readiness', body: route.request().postDataJSON() as Record<string, unknown> });
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          tenant_id: '00000000-0000-4000-8000-000000000099', tenant_code: 'tenant-preview',
          state: 'READY', ready: true, checked_at: new Date().toISOString(),
          catalog: { permission_count: 109, module_count: 28 },
          checks: [
            { code: 'tenant_active', label: 'Nhà xe đang hoạt động', passed: true, detail: 'Tenant đang active' },
            { code: 'subscription_valid', label: 'Gói dịch vụ còn hiệu lực', passed: true, detail: 'Gói trial còn hiệu lực' },
            { code: 'default_roles', label: 'Đủ vai trò TMS mặc định', passed: true, detail: '9/9 vai trò chuẩn' },
            { code: 'permission_catalog', label: 'Danh mục quyền TMS đã nạp', passed: true, detail: '109 quyền thuộc 28 nhóm chức năng' },
            { code: 'owner_permissions', label: 'Chủ nhà xe có đủ quyền TMS', passed: true, detail: '109/109 quyền' },
            { code: 'admin_permissions', label: 'Quản trị nhà xe có đủ quyền TMS', passed: true, detail: '109/109 quyền' },
            { code: 'default_settings', label: 'Đủ cấu hình nghiệp vụ mặc định', passed: true, detail: '12/12 cấu hình' },
            { code: 'storage_buckets', label: 'Đủ kho lưu trữ cho chức năng TMS', passed: true, detail: '6/6 bucket riêng tư' },
            { code: 'owner_verified', label: 'Chủ nhà xe đã xác minh và nhận quyền', passed: true, detail: 'Đã có tài khoản Chủ đang hoạt động' },
          ],
        }),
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
  await expect(page.locator('.sa-nav-item')).toHaveCount(9);
  await expect(page.locator('.sa-theme-select option')).toHaveCount(9);
  await page.getByRole('button', { name: 'TMS Wallet & SMS', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('TMS Wallet & SMS');
  await page.getByRole('button', { name: 'Yêu cầu nạp tiền', exact: true }).click();
  await expect(page.getByText(/SHB · 970443/)).toBeVisible();
  await page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Quản lý doanh nghiệp');
  await expect(page.getByRole('heading', { name: 'Danh sách doanh nghiệp', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Cấp phát nhà xe/ }).click();
  await expect(page.getByRole('heading', { name: 'Cấp phát nhà xe mới', exact: true })).toBeVisible();
  await page.getByLabel('Mã nhà xe').fill('tenant-preview');
  await page.getByLabel('Tên nhà xe', { exact: true }).fill('Nhà xe kiểm thử');
  await page.getByLabel('Họ tên Chủ nhà xe').fill('Chủ kiểm thử');
  await page.getByLabel('Số điện thoại Chủ nhà xe').fill('0901234567');
  await page.getByLabel('Mật khẩu ban đầu').fill('SecureOwner!2026');
  await page.getByRole('button', { name: 'Cấp phát nhà xe & tài khoản Chủ', exact: true }).click();
  await expect.poll(() => provisioningRequests.filter((x) => x.type === 'tenant').length).toBe(1);
  await expect.poll(() => provisioningRequests.filter((x) => x.type === 'owner').length).toBe(1);
  expect(provisioningRequests.find((x) => x.type === 'tenant')?.body).toMatchObject({
    p_code: 'tenant-preview',
    p_name: 'Nhà xe kiểm thử',
    p_plan: 'trial',
  });
  expect(provisioningRequests.find((x) => x.type === 'owner')?.body).toMatchObject({
    action: 'create_tenant_owner',
    tenant_id: '00000000-0000-4000-8000-000000000099',
    phone: '0901234567',
    full_name: 'Chủ kiểm thử',
  });
  await page.getByRole('button', { name: 'Kiểm tra sẵn sàng', exact: true }).click();
  await expect(page.getByText(/READY · Đủ điều kiện sử dụng TMS/)).toBeVisible();
  await expect(page.getByText(/109 quyền \/ 28 nhóm chức năng/)).toBeVisible();
  expect(provisioningRequests.some((request) => request.type === 'readiness')).toBe(true);
  await page.getByRole('button', { name: 'Tài khoản Super Admin', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tài khoản Super Admin');
  await page.getByRole('button', { name: 'Nhật ký kiểm toán', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Nhật ký kiểm toán');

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
