import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';
import { assertTenantModelApproved, effectiveGeminiAllowlist, loadApprovedFreeModels, resolveTenantGeminiSecret } from '../../functions/_shared/tenant_ai.ts';

Deno.test('Model registry: thiếu quyền service hoặc RPC lỗi thì không có model dự phòng', async () => {
  let calls = 0;
  assertEquals(
    await loadApprovedFreeModels('', 'gemini', 'text', async () => {
      calls++;
      return { data: ['gemini-x'] };
    }),
    [],
  );
  assertEquals(calls, 0);
  assertEquals(
    await loadApprovedFreeModels(
      'service-role',
      'gemini',
      'text',
      async () => ({ data: null, error: new Error('unavailable') }),
    ),
    [],
  );
  assertEquals(
    await loadApprovedFreeModels(
      'service-role',
      'gemini',
      'text',
      async (provider, capability) => {
        assertEquals(provider, 'gemini');
        assertEquals(capability, 'text');
        return {
          data: ['gemini-a', 'gemini-a', 'gemini-2.5-flash-image', null, 3],
        };
      },
    ),
    ['gemini-a', 'gemini-2.5-flash-image'],
  );
});

Deno.test('Tenant secret resolver: thiếu service role thì fail-closed, không gọi RPC', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      resolveTenantGeminiSecret('', 'tenant-a', async () => {
        calls++;
        return { data: null };
      }),
    ReaderError,
  );
  assertEquals(error.status, 503);
  assertEquals(calls, 0);
});

Deno.test('Tenant secret resolver: thiếu tenant id thì fail-closed', async () => {
  const error = await assertRejects(
    () =>
      resolveTenantGeminiSecret(
        'service-role',
        '  ',
        async () => ({ data: null }),
      ),
    ReaderError,
  );
  assertEquals(error.status, 503);
});

Deno.test('Tenant secret resolver: RPC trả lỗi hoặc throw đều fail-closed', async () => {
  const rpcError = await assertRejects(
    () =>
      resolveTenantGeminiSecret(
        'service-role',
        'tenant-a',
        async () => ({ data: null, error: new Error('private detail') }),
      ),
    ReaderError,
  );
  assertEquals(rpcError.status, 503);
  assertEquals(rpcError.message.includes('private detail'), false);

  const thrown = await assertRejects(
    () =>
      resolveTenantGeminiSecret('service-role', 'tenant-a', async () => {
        throw new Error('secret backend detail');
      }),
    ReaderError,
  );
  assertEquals(thrown.status, 503);
  assertEquals(thrown.message.includes('secret backend detail'), false);
});

Deno.test('Tenant secret resolver: không có row là chưa kết nối; row rỗng là lỗi, không fallback', async () => {
  const absent = await resolveTenantGeminiSecret(
    'service-role',
    'tenant-a',
    async () => ({ data: [] }),
  );
  assertEquals(absent, null);

  const empty = await assertRejects(
    () =>
      resolveTenantGeminiSecret(
        'service-role',
        'tenant-a',
        async () => ({ data: [{ api_key: '  ', model: 'gemini-2.5-flash' }] }),
      ),
    ReaderError,
  );
  assertEquals(empty.status, 503);
});

Deno.test('Tenant secret resolver: đọc đúng khóa/model từ row Vault, mặc định model an toàn', async () => {
  const loaded = await resolveTenantGeminiSecret(
    'service-role',
    'tenant-a',
    async (id) => {
      assertEquals(id, 'tenant-a');
      return {
        data: [{
          api_key: '  AIzaTenantA000000000000  ',
          model: 'gemini-2.5-flash-lite',
        }],
      };
    },
  );
  assertEquals(loaded, {
    apiKey: 'AIzaTenantA000000000000',
    model: 'gemini-2.5-flash-lite',
    allowedModels: [],
  });

  const defaultModel = await resolveTenantGeminiSecret(
    'service-role',
    'tenant-b',
    async () => ({
      data: { api_key: 'AIzaTenantB000000000000', model: null },
    }),
  );
  assertEquals(defaultModel?.model, 'gemini-3.5-flash-lite');
  assertEquals(defaultModel?.allowedModels, []);
});

Deno.test('Tenant secret resolver: chỉ nhận model allowlist Gemini hợp lệ, loại model trả phí/không hợp lệ và trùng lặp', async () => {
  const loaded = await resolveTenantGeminiSecret('service-role', 'tenant-a', async () => ({
    data: [{
      api_key: 'AIzaTenantA000000000000',
      model: 'gemini-3.8-flash',
      allowed_models: ['gemini-3.8-flash', ' gemini-3.5-flash-lite ', 'gpt-4o', 'gemini-3.5-flash-lite', 42],
    }],
  }));
  assertEquals(loaded?.allowedModels, ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
});

Deno.test('Tenant secret resolver: chính sách khai báo nhưng rỗng hoặc không có model hợp lệ phải fail-closed', async () => {
  for (const allowed_models of [[], ['gpt-4o', 42, null]]) {
    const error = await assertRejects(
      () => resolveTenantGeminiSecret('service-role', 'tenant-a', async () => ({
        data: [{
          api_key: 'AIzaTenantA000000000000',
          model: 'gemini-3.8-flash',
          allowed_models,
        }],
      })),
      ReaderError,
    );
    assertEquals(error.status, 503);
  }
});

Deno.test('Tenant secret resolver: từ chối cấu hình model chính không nằm trong chính sách đã khai báo', async () => {
  const error = await assertRejects(
    () => resolveTenantGeminiSecret('service-role', 'tenant-a', async () => ({
      data: [{
        api_key: 'AIzaTenantA000000000000',
        model: 'gemini-3.8-flash',
        allowed_models: ['gemini-3.5-flash-lite'],
      }],
    })),
    ReaderError,
  );
  assertEquals(error.status, 503);
});

Deno.test('Allowlist chạy thật: giao registry nền tảng với chính sách nhà xe, fail-closed khi trống', () => {
  assertEquals(
    effectiveGeminiAllowlist(['gemini-3.5-flash-lite', 'gemini-4.0-flash'], ['gemini-4.0-flash', 'gemini-3.8-flash']),
    ['gemini-4.0-flash'],
  );
  assertEquals(effectiveGeminiAllowlist(['gemini-3.5-flash-lite'], []), ['gemini-3.5-flash-lite']);
  assertEquals(effectiveGeminiAllowlist([], ['gemini-3.8-flash']), ['gemini-3.8-flash']);
  assertEquals(effectiveGeminiAllowlist([], []), []);
});

Deno.test('Model chính: chặn khi registry đã cấu hình nhưng chưa duyệt; giữ hành vi cũ khi registry trống', () => {
  assertTenantModelApproved('gemini-3.5-flash-lite', []);
  assertTenantModelApproved('gemini-3.5-flash-lite', ['gemini-3.5-flash-lite']);
  const error = assertThrows(
    () => assertTenantModelApproved('gemini-9.9-flash', ['gemini-3.5-flash-lite']),
    ReaderError,
  );
  assertEquals(error.status, 503);
});
