import { test, expect } from '@playwright/test';

const ADMIN_ENTRY = '/admin.html';
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const TENANT_ID = '00000000-0000-4000-8000-000000000101';

test('Super Admin allocates an eligible AI model and monthly quota to a tenant', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const token = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      sub: ADMIN_ID, aud: 'authenticated', role: 'authenticated',
      email: 'platform-admin@example.test', iat: now, exp: now + 3600,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
    })).toString('base64url'),
    Buffer.from('e2e-signature').toString('base64url'),
  ].join('.');
  const provider = {
    code: 'gemini', display_name: 'Google Gemini', adapter: 'gemini',
    runtime_supported: true, capabilities: ['text'], credential_scope: 'tenant',
    free_tier_available: true, pricing_source_url: 'https://ai.google.dev/pricing',
    status: 'active', notes: null, last_check_status: null, last_check_latency_ms: null,
    last_check_message: null, last_checked_at: null, model_count: 2, runtime_model_count: 2,
    updated_at: new Date().toISOString(),
  };
  const models = [
    {
      id: 'model-free', provider: 'gemini', model_id: 'gemini-free-e2e', capability: 'text',
      free_tier: true, enabled: true, fallback_priority: 1,
      free_source_url: 'https://ai.google.dev/gemini-api/docs/pricing',
      free_verified_at: new Date().toISOString(), free_verified_by: ADMIN_ID,
      pricing_class: 'free', price_source_url: null, notes: null,
      last_check_status: null, last_check_latency_ms: null, last_check_message: null,
      last_checked_at: null, updated_at: new Date().toISOString(),
    },
    {
      id: 'model-paid', provider: 'gemini', model_id: 'gemini-paid-e2e', capability: 'text',
      free_tier: false, enabled: true, fallback_priority: 2,
      free_source_url: null, free_verified_at: null, free_verified_by: null,
      pricing_class: 'paid', price_source_url: 'https://ai.google.dev/pricing', notes: null,
      last_check_status: null, last_check_latency_ms: null, last_check_message: null,
      last_checked_at: null, updated_at: new Date().toISOString(),
    },
  ];
  const tenant = {
    id: TENANT_ID, code: 'e2e-tenant', name: 'Nhà xe E2E',
    status: 'active', has_owner: true, owner_pending: false, subscription_plan: 'trial',
    trial_started_at: null, trial_ends_at: null, subscription_expires_at: null,
    gemini_connected: false, gemini_model: null,
  };
  let allocation = {
    tenant_id: TENANT_ID, code: tenant.code, name: tenant.name, tenant_status: 'active',
    policy_enabled: false, allowed_models: [], allow_paid_models: false,
    allow_unverified_models: false, monthly_request_quota: null,
    policy_updated_at: null, connected: false, active_model: null,
    month_requests: 0, month_failures: 0, quota_blocked: false,
  };
  let savedPolicy: Record<string, unknown> | null = null;

  await page.route('**/auth/v1/user', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      id: ADMIN_ID, aud: 'authenticated', role: 'authenticated',
      email: 'platform-admin@example.test',
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
      created_at: new Date().toISOString(),
    }),
  }));
  await page.route('**/rest/v1/rpc/**', async (route) => {
    const rpcName = new URL(route.request().url()).pathname.split('/').pop();
    if (rpcName === 'my_account_context') {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          user_id: ADMIN_ID, tenant_id: null, tenant_code: null, tenant_name: null,
          full_name: 'Preview Admin', can_manage_users: true, is_platform_admin: true,
        }),
      });
    }
    const responses: Record<string, unknown> = {
      platform_ai_provider_list: [provider],
      platform_ai_model_registry_list: models,
      platform_tenant_ai_policy_list: [allocation],
      platform_tenants_admin_list: [tenant],
      platform_ai_check_list: [],
    };
    if (rpcName === 'platform_tenant_ai_policy_set') {
      savedPolicy = route.request().postDataJSON() as Record<string, unknown>;
      allocation = {
        ...allocation,
        policy_enabled: Boolean(savedPolicy.p_enabled),
        allowed_models: savedPolicy.p_allowed_models as string[],
        allow_paid_models: Boolean(savedPolicy.p_allow_paid_models),
        allow_unverified_models: Boolean(savedPolicy.p_allow_unverified_models),
        monthly_request_quota: savedPolicy.p_monthly_request_quota as number | null,
      };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(responses[rpcName ?? ''] ?? []),
    });
  });
  await page.route('**/functions/v1/platform-auth', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ session: { access_token: token, refresh_token: 'e2e-refresh-token' } }),
  }));

  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(ADMIN_ENTRY);
  await page.locator('input[autocomplete="email"]').fill('platform-admin@example.test');
  await page.locator('input[type="password"]').fill('preview-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Tổng quan nền tảng');

  await page.getByRole('button', { name: 'Nhà cung cấp & mô hình AI', exact: true }).click();
  await expect(page.locator('.sa-page-heading h1')).toHaveText('Nhà cung cấp & mô hình AI');
  await page.getByRole('tab', { name: 'Cấp phát cho nhà xe' }).click();
  await expect(page.getByRole('cell', { name: 'Nhà xe E2E' })).toBeVisible();
  await page.getByRole('button', { name: 'Phân bổ', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Cấp phát AI cho Nhà xe E2E/ })).toBeVisible();

  await page.getByRole('button', { name: 'Áp mẫu theo gói Dùng thử' }).click();
  const freeModel = page.locator('label').filter({ hasText: 'gemini-free-e2e' }).locator('input[type="checkbox"]');
  const paidModel = page.locator('label').filter({ hasText: 'gemini-paid-e2e' }).locator('input[type="checkbox"]');
  await expect(freeModel).toBeChecked();
  await expect(paidModel).not.toBeChecked();
  await expect(page.getByLabel('Hạn mức lượt/tháng (để trống = không giới hạn)')).toHaveValue('300');
  await page.getByRole('button', { name: 'Lưu cấp phát', exact: true }).click();

  await expect.poll(() => savedPolicy).not.toBeNull();
  expect(savedPolicy).toMatchObject({
    p_tenant_id: TENANT_ID,
    p_allowed_models: ['gemini-free-e2e'],
    p_allow_paid_models: false,
    p_allow_unverified_models: false,
    p_monthly_request_quota: 300,
    p_enabled: false,
  });
  await expect(page.getByRole('status').filter({ hasText: 'Đã cấp phát AI cho Nhà xe E2E' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'gemini-free-e2e' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '300', exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
