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
const allPermissions = Array.from({ length: 11 }, (_, index) => {
    const module = 'SA' + String(index + 1).padStart(2, '0');
    return [module + '.view', module + '.manage'];
  }).flat();
  const assignablePermissions = allPermissions.filter((permission) => !permission.startsWith('SA08.'));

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
    if (url.includes('/rpc/platform_admin_is_owner')) return route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
    if (url.includes('/rpc/platform_admin_my_permissions')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(allPermissions.map((permission_code) => ({ permission_code }))) });
    if (url.includes('/rpc/platform_admin_accounts_list')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ user_id: userId, email: 'tgtp.app@gmail.com', created_at: new Date().toISOString(), permission_codes: allPermissions, is_owner: true }]) });
    if (url.includes('/rpc/platform_admin_invites_list')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (url.includes('/rpc/platform_admin_account_lock')) {
      secondaryLocked = true;
      lockCalls.push({ name: 'platform_admin_account_lock', args: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_account_unlock')) {
      secondaryLocked = false;
      lockCalls.push({ name: 'platform_admin_account_unlock', args: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_account_revoke')) {
      secondaryRevoked = true;
      revokeCalls.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_permission_catalog_list')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(assignablePermissions.map((permission_code) => ({ permission_code, module_code: permission_code.slice(0, 4), capability: permission_code.endsWith('.view') ? 'view' : 'manage', display_name: permission_code }))) });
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
  await expect(page.locator('.sa-nav-item')).toHaveCount(9);
  await expect(page.locator('.sa-theme-select option')).toHaveCount(9);
  await page.getByRole('button', { name: 'TMS Wallet & SMS', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('TMS Wallet & SMS');
  await page.getByRole('button', { name: 'Yêu cầu nạp tiền', exact: true }).click();
  await expect(page.getByText(/SHB · 970443/)).toBeVisible();
  await expect(page.locator('.sa-theme-select option')).toHaveCount(9);
  await page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Quản lý doanh nghiệp');
  await expect(page.getByRole('heading', { name: 'Danh sách doanh nghiệp', exact: true })).toBeVisible();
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


test('Super Admin login exposes password recovery without revealing account existence', async ({ page }) => {
  let recoveryRequest: { email?: string } | null = null;
  let recoveryRedirect: string | null = null;
  await page.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname.endsWith('/auth/v1/recover')) {
      recoveryRequest = route.request().postDataJSON();
      recoveryRedirect = requestUrl.searchParams.get('redirect_to');
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Quên mật khẩu?' }).click();
  await page.getByLabel('Email nhận liên kết khôi phục').fill('platform-admin@example.test');
  await page.getByRole('button', { name: 'Gửi liên kết khôi phục' }).click();
  await expect.poll(() => recoveryRequest?.email).toBe('platform-admin@example.test');
  await expect(page.getByText(/Nếu email này thuộc tài khoản hợp lệ/)).toBeVisible();
  expect(recoveryRequest?.email).toBe('platform-admin@example.test');
  expect(recoveryRedirect).toBe(new URL(page.url()).origin);
});


test('Super Admin recovery callback checks platform role before changing credentials', async ({ page }) => {
  const testPassword = 'x'.repeat(12);
  let updateAttempted = false;
  await page.route('**/auth/v1/user', async (route) => {
    if (route.request().method() === 'PUT') updateAttempted = true;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        id: '00000000-0000-4000-8000-000000000002',
        aud: 'authenticated', role: 'authenticated',
        email: 'tenant-user@example.test',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: {}, created_at: new Date().toISOString(),
      }),
    });
  });
  await page.route('**/rest/v1/rpc/my_account_context**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      user_id: '00000000-0000-4000-8000-000000000002',
      tenant_id: '00000000-0000-4000-8000-000000000003',
      tenant_code: 'TEST', tenant_name: 'Test tenant',
      full_name: 'Tenant User', can_manage_users: false, is_platform_admin: false,
    }),
  }));

  await page.goto('/#access_token=test-access-token&refresh_token=test-refresh-token&expires_in=3600&token_type=bearer&type=recovery');
  await expect(page.getByRole('heading', { name: 'Đặt lại mật khẩu Super Admin' })).toBeVisible();
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill(testPassword);
  await page.getByLabel('Nhập lại mật khẩu mới').fill(testPassword);
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.getByText(/không có quyền Super Admin/)).toBeVisible();
  expect(updateAttempted).toBe(false);
});


test('Super Admin secondary account verifies its current password before changing only its own password', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const userId = '00000000-0000-4000-8000-000000000002';
  const email = 'secondary-admin@example.test';
  const token = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      sub: userId, aud: 'authenticated', role: 'authenticated',
      email, iat: now, exp: now + 3600,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
    })).toString('base64url'),
    'preview-signature',
  ].join('.');
  let verificationPayload: Record<string, unknown> | null = null;
  let verificationCount = 0;
  let authUpdatePayload: Record<string, unknown> | null = null;
  let updateCount = 0;

  await page.route('**/auth/v1/token*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    verificationCount += 1;
    verificationPayload = route.request().postDataJSON();
    if (verificationPayload.password !== 'correct-current-password') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Invalid login credentials', error: 'invalid_grant' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'verified-access-token',
        token_type: 'bearer',
        expires_in: 3600,
        refresh_token: 'verified-refresh-token',
        user: {
          id: userId, aud: 'authenticated', role: 'authenticated', email,
          app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
          created_at: new Date().toISOString(),
        },
      }),
    });
  });
  await page.route('**/auth/v1/logout*', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/auth/v1/user', async (route) => {
    if (route.request().method() === 'PUT') {
      updateCount += 1;
      authUpdatePayload = route.request().postDataJSON();
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: userId, aud: 'authenticated', role: 'authenticated', email,
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      }),
    });
  });
  await page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/rpc/my_account_context')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          user_id: userId, tenant_id: null, tenant_code: null, tenant_name: null,
          full_name: 'Secondary Admin', can_manage_users: false, is_platform_admin: true,
        }),
      });
    }
    if (url.includes('/rpc/platform_admin_is_owner')) return route.fulfill({ status: 200, contentType: 'application/json', body: 'false' });
    if (url.includes('/rpc/platform_admin_my_permissions')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ permission_code: 'SA01.view' }]) });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/functions/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({}),
  }));
  await page.addInitScript(({ storageKey, session }) => {
    localStorage.setItem(storageKey, JSON.stringify(session));
  }, {
    storageKey: 'sb-preview-disabled-auth-token',
    session: {
      access_token: token, refresh_token: 'preview-refresh-token',
      token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
      user: {
        id: userId, aud: 'authenticated', role: 'authenticated', email,
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      },
    },
  });

  await page.goto('/');
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tổng quan nền tảng');
  await page.getByRole('button', { name: 'Tài khoản của tôi' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await page.getByLabel('Mật khẩu hiện tại').fill('wrong-current-password');
  await page.getByLabel('Mật khẩu mới (ít nhất 10 ký tự)').fill('new-password-123');
  await page.getByLabel('Xác nhận mật khẩu mới').fill('new-password-123');
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
  await expect(page.getByRole('alert')).toContainText('Mật khẩu hiện tại không chính xác');
  expect(verificationCount).toBe(1);
  expect(verificationPayload?.password).toBe('wrong-current-password');
  expect(updateCount).toBe(0);

  await page.getByLabel('Mật khẩu hiện tại').fill('correct-current-password');
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
  await expect(page.getByText(/Đổi mật khẩu thành công/)).toBeVisible();
  expect(verificationCount).toBe(2);
  expect(verificationPayload?.password).toBe('correct-current-password');
  expect(updateCount).toBe(1);
  expect(authUpdatePayload?.password).toBe('new-password-123');
  expect(authUpdatePayload?.current_password).toBe('correct-current-password');
});

test('Super Admin owner can complete the email recovery callback and return to the platform workspace', async ({ page }) => {
  const ownerId = '00000000-0000-4000-8000-000000000001';
  const ownerEmail = 'tgtp.app@gmail.com';
  let recoveryPassword: string | null = null;
  await page.route('**/auth/v1/user', async (route) => {
    if (route.request().method() === 'PUT') {
      recoveryPassword = route.request().postDataJSON().password;
    }
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        id: ownerId, aud: 'authenticated', role: 'authenticated',
        email: ownerEmail,
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      }),
    });
  });
  const allPermissions = Array.from({ length: 10 }, (_, index) => {
    const module = 'SA' + String(index + 1).padStart(2, '0');
    return [module + '.view', module + '.manage'];
  }).flat();
  await page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/rpc/my_account_context')) return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        user_id: ownerId, tenant_id: null, tenant_code: null, tenant_name: null,
        full_name: 'Platform Owner', can_manage_users: true, is_platform_admin: true,
      }),
    });
    if (url.includes('/rpc/platform_admin_is_owner')) return route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
    if (url.includes('/rpc/platform_admin_my_permissions')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(allPermissions.map((permission_code) => ({ permission_code }))) });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.goto('/#access_token=owner-recovery-access&refresh_token=owner-recovery-refresh&expires_in=3600&token_type=bearer&type=recovery');
  await expect(page.getByRole('heading', { name: 'Đặt lại mật khẩu Super Admin' })).toBeVisible();
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('owner-new-password-123');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('owner-new-password-123');
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tổng quan nền tảng');
  expect(recoveryPassword).toBe('owner-new-password-123');
});


test('Super Admin invitee sets a password after email verification and waits for owner approval', async ({ page }) => {
  const userId = '00000000-0000-4000-8000-000000000009';
  let updatedPassword: string | null = null;
  await page.route('**/auth/v1/user', async (route) => {
    if (route.request().method() === 'PUT') updatedPassword = route.request().postDataJSON().password;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        id: userId, aud: 'authenticated', role: 'authenticated',
        email: 'invited-admin@example.test',
        email_confirmed_at: new Date().toISOString(),
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      }),
    });
  });
  await page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/rpc/platform_admin_invite_status_for_me')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('sent') });
    }
    if (url.includes('/rpc/my_account_context')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          user_id: userId, tenant_id: null, tenant_code: null, tenant_name: null,
          full_name: null, can_manage_users: false, is_platform_admin: false,
        }),
      });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.goto('/#access_token=verified-invite-access&refresh_token=verified-invite-refresh&expires_in=3600&token_type=bearer&type=invite');
  await expect(page.getByRole('heading', { name: 'Hoàn tất lời mời Super Admin' })).toBeVisible();
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('invitee-new-password-123');
  await page.getByLabel('Nhập lại mật khẩu mới').fill('invitee-new-password-123');
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.getByRole('heading', { name: 'Đã xác minh email – đang chờ Chủ đầu tư phê duyệt' })).toBeVisible();
  expect(updatedPassword).toBe('invitee-new-password-123');
});

test('Only the primary owner can invite and approve secondary Super Admin accounts in the SA workspace', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const ownerId = '00000000-0000-4000-8000-000000000001';
  const ownerEmail = 'tgtp.app@gmail.com';
  const token = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      sub: ownerId, aud: 'authenticated', role: 'authenticated',
      email: ownerEmail, iat: now, exp: now + 3600,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
    })).toString('base64url'),
    'preview-signature',
  ].join('.');
  const allPermissions = Array.from({ length: 10 }, (_, index) => {
    const module = 'SA' + String(index + 1).padStart(2, '0');
    return [module + '.view', module + '.manage'];
  }).flat();
  let inviteCreated = false;
  let inviteApproved = false;
  let secondaryLocked = false;
  let secondaryRevoked = false;
  const invitePayloads: Record<string, unknown>[] = [];
  const lockCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const revokeCalls: Array<Record<string, unknown>> = [];

  await page.route('**/auth/v1/user', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      id: ownerId, aud: 'authenticated', role: 'authenticated', email: ownerEmail,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
      created_at: new Date().toISOString(),
    }),
  }));
  await page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/rpc/my_account_context')) return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        user_id: ownerId, tenant_id: null, tenant_code: null, tenant_name: null,
        full_name: 'Platform Owner', can_manage_users: true, is_platform_admin: true,
      }),
    });
    if (url.includes('/rpc/platform_admin_is_owner')) return route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
    if (url.includes('/rpc/platform_admin_my_permissions')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(allPermissions.map((permission_code) => ({ permission_code }))) });
    if (url.includes('/rpc/platform_admin_account_lock')) {
      secondaryLocked = true;
      lockCalls.push({ name: 'platform_admin_account_lock', args: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_account_unlock')) {
      secondaryLocked = false;
      lockCalls.push({ name: 'platform_admin_account_unlock', args: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_account_revoke')) {
      secondaryRevoked = true;
      revokeCalls.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (url.includes('/rpc/platform_admin_accounts_list')) return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify([
        { user_id: ownerId, email: ownerEmail, created_at: new Date().toISOString(), permission_codes: [], is_owner: true },
        ...(inviteApproved && !secondaryRevoked ? [{
          user_id: '00000000-0000-4000-8000-000000000011', email: 'secondary-admin@example.test',
          created_at: new Date().toISOString(), permission_codes: ['SA02.manage'], is_owner: false,
          is_locked: secondaryLocked, locked_at: secondaryLocked ? new Date().toISOString() : null,
          lock_reason: secondaryLocked ? 'Temporary test lock' : null,
        }] : []),
      ]),
    });
    if (url.includes('/rpc/platform_admin_invites_list')) return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(inviteCreated && !inviteApproved ? [{
        id: '00000000-0000-4000-8000-000000000010', email: 'secondary-admin@example.test',
        user_id: '00000000-0000-4000-8000-000000000011', status: 'sent',
        created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(),
      }] : []),
    });
    if (url.includes('/rpc/platform_admin_permission_catalog_list')) return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(allPermissions.map((permission_code) => ({
        permission_code, module_code: permission_code.slice(0, 4),
        capability: permission_code.endsWith('.view') ? 'view' : 'manage', display_name: permission_code,
      }))),
    });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/functions/v1/platform-admin-accounts', async (route) => {
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    invitePayloads.push(payload);
    if (payload.action === 'invite') {
      inviteCreated = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        invite_id: '00000000-0000-4000-8000-000000000010', status: 'sent',
      }) });
      return;
    }
    if (payload.action === 'approve') {
      inviteApproved = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        user_id: '00000000-0000-4000-8000-000000000011', status: 'approved',
      }) });
      return;
    }
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Unsupported test action' }) });
  });
  await page.addInitScript(({ storageKey, session }) => {
    localStorage.setItem(storageKey, JSON.stringify(session));
  }, {
    storageKey: 'sb-preview-disabled-auth-token',
    session: {
      access_token: token, refresh_token: 'owner-refresh-token',
      token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
      user: {
        id: ownerId, aud: 'authenticated', role: 'authenticated', email: ownerEmail,
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
        created_at: new Date().toISOString(),
      },
    },
  });

  await page.goto('/');
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tổng quan nền tảng');
  await page.getByRole('button', { name: 'Tài khoản Super Admin', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Quản lý tài khoản nền tảng' })).toBeVisible();
  await page.getByLabel('Email cần mời').fill('secondary-admin@example.test');
  await page.getByRole('button', { name: 'Gửi lời mời xác minh email' }).click();
  await expect(page.getByText('secondary-admin@example.test')).toBeVisible();
  expect(invitePayloads[0]).toMatchObject({ action: 'invite', email: 'secondary-admin@example.test' });

  await page.getByRole('button', { name: 'Phê duyệt & cấp quyền' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('SA02.manage', { exact: true }).check();
  await page.getByRole('button', { name: 'Phê duyệt tài khoản' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'secondary-admin@example.test' })).toBeVisible();
  await expect(page.getByText('SA02.manage')).toBeVisible();
  expect(invitePayloads[1]).toMatchObject({
    action: 'approve',
    invite_id: '00000000-0000-4000-8000-000000000010',
    permission_codes: ['SA02.manage'],
  });

  await page.getByRole('button', { name: 'Tạm khóa', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Lý do (bắt buộc)').fill('Temporary test lock');
  await page.getByRole('button', { name: 'Xác nhận tạm khóa' }).click();
  await expect(page.getByText('Đang tạm khóa')).toBeVisible();
  expect(lockCalls[0]).toEqual({
    name: 'platform_admin_account_lock',
    args: { p_target_user_id: '00000000-0000-4000-8000-000000000011', p_reason: 'Temporary test lock' },
  });

  await page.getByRole('button', { name: 'Mở khóa', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Lý do (bắt buộc)').fill('Security review cleared');
  await page.getByRole('button', { name: 'Xác nhận mở khóa' }).click();
  await expect(page.getByText('Đang hoạt động')).toBeVisible();
  expect(lockCalls[1]).toEqual({
    name: 'platform_admin_account_unlock',
    args: { p_target_user_id: '00000000-0000-4000-8000-000000000011', p_reason: 'Security review cleared' },
  });

  await page.getByRole('button', { name: 'Thu hồi', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Lý do (bắt buộc)').fill('Access ended');
  await page.getByRole('button', { name: 'Xác nhận thu hồi' }).click();
  await expect(page.getByRole('cell', { name: 'secondary-admin@example.test' })).toHaveCount(0);
  expect(revokeCalls[0]).toEqual({
    p_target_user_id: '00000000-0000-4000-8000-000000000011',
    p_reason: 'Access ended',
  });
});
