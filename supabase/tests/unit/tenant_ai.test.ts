import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';
import {
  finalizeTenantAiQuota,
  loadTenantAiRuntime,
  recordTenantAiUsage,
  reserveTenantAiQuota,
  resolveTenantAiRuntime,
  TenantAiPolicyError,
} from '../../functions/_shared/tenant_ai.ts';

Deno.test('Runtime cấp phát: thiếu service role thì fail-closed, không gọi RPC', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      resolveTenantAiRuntime('', 'tenant-a', 'text', async () => {
        calls++;
        return { data: null };
      }),
    ReaderError,
  );
  assertEquals(error.status, 503);
  assertEquals(calls, 0);
});

Deno.test('Runtime cấp phát: thiếu tenant id thì fail-closed', async () => {
  const error = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', '  ', 'text', async () => ({ data: null })),
    ReaderError,
  );
  assertEquals(error.status, 503);
});

Deno.test('Runtime cấp phát: RPC lỗi hoặc throw đều fail-closed, không lộ chi tiết', async () => {
  const rpcError = await assertRejects(
    () =>
      resolveTenantAiRuntime(
        'service-role',
        'tenant-a',
        'text',
        async () => ({ data: null, error: new Error('private detail') }),
      ),
    ReaderError,
  );
  assertEquals(rpcError.status, 503);
  assertEquals(rpcError.message.includes('private detail'), false);

  const thrown = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', 'tenant-a', 'text', async () => {
        throw new Error('secret backend detail');
      }),
    ReaderError,
  );
  assertEquals(thrown.status, 503);
  assertEquals(thrown.message.includes('secret backend detail'), false);
});

Deno.test('Runtime cấp phát: không có row là chưa kết nối; khóa rỗng là lỗi', async () => {
  const absent = await loadTenantAiRuntime('service-role', 'tenant-a', 'text', async () => ({ data: [] }));
  assertEquals(absent.ok, false);
  if (absent.ok) return;
  assertEquals(absent.reason, 'no_connection');

  const empty = await assertRejects(
    () =>
      resolveTenantAiRuntime(
        'service-role',
        'tenant-a',
        'text',
        async () => ({ data: [{ api_key: '  ', configured_model: 'gemini-3.5-flash-lite' }] }),
      ),
    TenantAiPolicyError,
  );
  assertEquals(empty.status, 503);
});

Deno.test('Runtime cấp phát: đọc đúng khóa/model và danh sách được cấp của tenant', async () => {
  const loaded = await resolveTenantAiRuntime(
    'service-role',
    'tenant-a',
    'text',
    async (id, capability) => {
      assertEquals(id, 'tenant-a');
      assertEquals(capability, 'text');
      return {
        data: [{
          api_key: '  AIzaTenantA000000000000  ',
          provider: 'gemini',
          configured_model: 'gemini-3.5-flash-lite',
          allocated_models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite'],
          fallback_models: ['gemini-3.5-flash-lite'],
          quota_limit: 1000,
          quota_used: 12,
          blocked: false,
          block_reason: null,
        }],
      };
    },
  );
  assertEquals(loaded, {
    apiKey: 'AIzaTenantA000000000000',
    provider: 'gemini',
    configuredModel: 'gemini-3.5-flash-lite',
    allocatedModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    fallbackModels: ['gemini-3.5-flash-lite'],
    quotaLimit: 1000,
    quotaUsed: 12,
  });
});

Deno.test('Runtime cấp phát: bị thu hồi và hết hạn mức đều chặn, không trả khóa', async () => {
  const revoked = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', 'tenant-a', 'text', async () => ({
        data: [{
          api_key: null,
          provider: 'gemini',
          configured_model: null,
          allocated_models: [],
          fallback_models: [],
          quota_limit: null,
          quota_used: 0,
          blocked: true,
          block_reason: 'policy_disabled',
        }],
      })),
    TenantAiPolicyError,
  );
  assertEquals(revoked.status, 403);
  assertEquals(revoked.reason, 'policy_disabled');

  const overQuota = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', 'tenant-a', 'text', async () => ({
        data: [{
          api_key: null,
          provider: 'gemini',
          configured_model: null,
          allocated_models: [],
          fallback_models: [],
          quota_limit: 5,
          quota_used: 5,
          blocked: true,
          block_reason: 'quota_exceeded',
        }],
      })),
    TenantAiPolicyError,
  );
  assertEquals(overQuota.status, 429);
  assertEquals(overQuota.reason, 'quota_exceeded');
  assertEquals(overQuota.message.includes('/5 lượt'), true);
});

Deno.test('Runtime cấp phát: năng lực chưa được cấp báo đúng nguyên nhân', async () => {
  const missing = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', 'tenant-a', 'image', async () => ({
        data: [{
          api_key: null,
          provider: 'gemini',
          configured_model: null,
          allocated_models: [],
          fallback_models: [],
          quota_limit: null,
          quota_used: 0,
          blocked: true,
          block_reason: 'capability_not_allocated',
        }],
      })),
    TenantAiPolicyError,
  );
  assertEquals(missing.status, 403);
  assertEquals(missing.reason, 'capability_not_allocated');
  assertEquals(missing.message.includes('tạo/chỉnh ảnh'), true);
});

Deno.test('Runtime cấp phát: nhà cung cấp bị tắt là sự cố hạ tầng, không phải chưa cấp model', async () => {
  const error = await assertRejects(
    () =>
      resolveTenantAiRuntime('service-role', 'tenant-a', 'text', async () => ({
        data: [{
          api_key: null,
          provider: 'gemini',
          configured_model: null,
          allocated_models: [],
          fallback_models: [],
          quota_limit: null,
          quota_used: 0,
          blocked: true,
          block_reason: 'provider_disabled',
        }],
      })),
    TenantAiPolicyError,
  );
  assertEquals(error.status, 503);
  assertEquals(error.reason, 'provider_disabled');
  assertEquals(error.message.includes('tạm dừng'), true);
});

Deno.test('Ghi nhận sử dụng AI: lỗi ghi nhận không được làm hỏng phản hồi AI', async () => {
  let calls = 0;
  await recordTenantAiUsage('service-role', 'tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite', true, async () => {
    calls++;
    return { data: null, error: new Error('db down') };
  });
  assertEquals(calls, 1);

  await recordTenantAiUsage('service-role', 'tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite', true, async () => {
    calls++;
    throw new Error('network');
  });
  assertEquals(calls, 2);

  // Thiếu khóa máy chủ: không gọi RPC, không ném lỗi.
  await recordTenantAiUsage('', 'tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite', true, async () => {
    calls++;
    return { data: null };
  });
  assertEquals(calls, 2);
});


Deno.test('Tenant AI quota: reserve is fail-closed and maps quota exhaustion to HTTP 429', async () => {
  const id = await reserveTenantAiQuota(
    'service-role', 'tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite',
    async (tenant, capability, provider, model, units) => {
      assertEquals([tenant, capability, provider, model, units], ['tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite', 1]);
      return { data: [{ reservation_id: 'reservation-a' }] };
    },
  );
  assertEquals(id, 'reservation-a');
  const error = await assertRejects(() => reserveTenantAiQuota(
    'service-role', 'tenant-a', 'text', 'gemini', 'gemini-3.5-flash-lite',
    async () => ({ data: null, error: { message: 'quota_exceeded' } }),
  ), ReaderError);
  assertEquals(error.status, 429);
});

Deno.test('Tenant AI quota: finalization must succeed before a result is returned', async () => {
  let calls = 0;
  await finalizeTenantAiQuota(
    'service-role', 'reservation-a', true, 'gemini', 'gemini-3.5-flash-lite',
    async (id, success, provider, model, units) => {
      calls++;
      assertEquals([id, success, provider, model, units], ['reservation-a', true, 'gemini', 'gemini-3.5-flash-lite', 1]);
      return { data: true };
    },
  );
  assertEquals(calls, 1);
  const error = await assertRejects(() => finalizeTenantAiQuota(
    'service-role', 'reservation-a', true, 'gemini', 'gemini-3.5-flash-lite',
    async () => ({ data: false }),
  ), ReaderError);
  assertEquals(error.status, 503);
});
