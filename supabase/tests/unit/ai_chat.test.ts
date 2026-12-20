// Kiểm thử lõi trợ lý Hỏi AI (fetch giả, không gọi AI thật):
// chỉ Gemini, ghép khóa từ env riêng + AI_PROVIDERS, chế độ messenger soạn nháp từ dữ liệu thật,
// báo lỗi rõ khi thiếu khóa / 429 / 401 / quá giờ, không lộ khóa.
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { AiProviderExecutionError, availableModels, buildMessengerSystemPrompt, type ChatEnv, cleanMessengerDraft, isGeminiTextModel, resolveChatProviders, runAiChat, validateChatBody, verifyGeminiKey } from '../../functions/_shared/ai_chat.ts';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';

const ENV: ChatEnv = {
  geminiApiKey: 'AIzaFakeKey1234567890',
  geminiModel: 'gemini-3.5-flash-lite',
  timeoutMs: 1000,
};

Deno.test('Gộp khóa riêng và AI_PROVIDERS (chỉ mục gemini), bỏ trùng lặp', () => {
  const env: ChatEnv = {
    geminiApiKey: 'k1',
    geminiModel: 'm1',
    aiProviders: JSON.stringify([
      { type: 'gemini', model: 'm1', keys: ['k1'] },
      { type: 'gemini', model: 'm2', keys: ['k2'] },
      { type: 'openai', model: 'gpt-4o-mini', keys: ['o1'] },
    ]),
  };
  assertEquals(resolveChatProviders(env).length, 2);
  assertEquals(availableModels(env), { gemini: true });
  assertEquals(availableModels({}), { gemini: false });
});

Deno.test('Chọn Gemini chỉ gọi Google Gemini và bỏ qua phần thought', async () => {
  const urls: string[] = [];
  const res = await runAiChat(
    {
      model: 'gemini',
      message: 'Hướng dẫn cấp số văn bản',
      screen: 'Văn bản',
      context: 'Đang mở danh sách 3 văn bản',
    },
    ENV,
    (u) => {
      urls.push(u);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [{
              content: {
                parts: [{ thought: true, text: 'suy nghĩ nội bộ' }, {
                  text: 'Bấm + Soạn văn bản rồi Lưu & cấp số.',
                }],
              },
            }],
          }),
          { status: 200 },
        ),
      );
    },
  );
  assertEquals(urls.length, 1);
  assertStringIncludes(urls[0], 'generativelanguage.googleapis.com');
  assertEquals(res.model, 'gemini-3.5-flash-lite');
  assertEquals(res.reply, 'Bấm + Soạn văn bản rồi Lưu & cấp số.');
});

Deno.test('Chế độ messenger: soạn nháp từ dữ liệu thật, dọn markdown', async () => {
  let sentBody = '';
  const facts = 'Nhà xe: Thịnh Phát\nGiá vé (đồng, ghi đúng như dưới đây):\n- Sài Gòn - Đà Lạt: 250.000đ\nHotline đặt vé: 0909 000 000';
  const res = await runAiChat(
    {
      model: 'gemini',
      mode: 'messenger',
      message: 'Giá vé Sài Gòn - Đà Lạt bao nhiêu?',
      facts,
    },
    ENV,
    (_u, init) => {
      sentBody = String(init.body ?? '');
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [{
              content: {
                parts: [{
                  text: '**Giá vé Sài Gòn - Đà Lạt là 250.000đ ạ.** Quý khách gọi 0909 000 000 để đặt vé.',
                }],
              },
            }],
          }),
          { status: 200 },
        ),
      );
    },
  );
  assertStringIncludes(sentBody, '250.000đ');
  assertEquals(res.reply.includes('**'), false);
  assertStringIncludes(res.reply, '250.000đ');
  assertEquals(cleanMessengerDraft('```\n**Xin chào**\n```'), 'Xin chào');
});

Deno.test('buildMessengerSystemPrompt cấm bịa số và chỉ trả nội dung tin', () => {
  const p = buildMessengerSystemPrompt({
    model: 'gemini',
    mode: 'messenger',
    message: 'Hỏi giá',
    facts: 'Giá vé: 100.000đ',
  });
  assertStringIncludes(p, 'Không bịa giá vé');
  assertStringIncludes(p, '100.000đ');
});

Deno.test('Thiếu khóa Gemini → trả 503 dễ hiểu', async () => {
  const err = await assertRejects(
    () => runAiChat({ model: 'gemini', message: 'Xin chào' }, {}),
    ReaderError,
  );
  assertEquals(err.status, 503);
  assertStringIncludes(err.message, 'GEMINI_API_KEY');
});

Deno.test('Lỗi credential không làm lộ API key hoặc chi tiết provider trong thông báo lỗi', async () => {
  const err = await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'Xin chào' },
        ENV,
        () =>
          Promise.resolve(
            new Response(
              JSON.stringify({
                error: { message: 'Invalid key AIzaFakeKey1234567890' },
              }),
              { status: 400 },
            ),
          ),
      ),
    ReaderError,
  );
  assertEquals(err.status, 502);
  assertEquals(err.message.includes('AIzaFakeKey1234567890'), false);
  assertEquals(err.message.includes('Invalid key'), false);
  assertStringIncludes(err.message, 'provider_error');
});

Deno.test('Capability guard chặn model ảnh/âm thanh dù registry gắn nhầm capability text', () => {
  assertEquals(isGeminiTextModel('gemini-3.5-flash-lite'), true);
  assertEquals(isGeminiTextModel('gemini-2.5-flash-image'), false);
  assertEquals(isGeminiTextModel('gemini-2.5-flash-tts'), false);
  assertEquals(isGeminiTextModel('openai-gpt-mini'), false);
});

Deno.test('Tenant fallback khi 429 chỉ thử model text do server allowlist, giữ nguyên khóa tenant và trả model thực tế', async () => {
  const calls: Array<{ url: string; key: string }> = [];
  const result = await runAiChat(
    { model: 'gemini', message: 'phân tích' },
    {
      ...ENV,
      tenantKeyOnly: true,
      allowModelFallback: true,
      approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
    },
    (url, init) => {
      calls.push({
        url,
        key: new Headers(init.headers).get('x-goog-api-key') ?? '',
      });
      if (calls.length === 1) {
        return Promise.resolve(
          new Response('{"error":{"message":"quota"}}', { status: 429 }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'đã xử lý' }] } }],
          }),
          { status: 200 },
        ),
      );
    },
  );
  assertEquals(calls.length, 2);
  assertStringIncludes(calls[0].url, '/models/gemini-3.5-flash-lite:');
  assertStringIncludes(calls[1].url, '/models/gemini-3.1-flash-lite:');
  assertEquals(calls.map((call) => call.key), [
    'AIzaFakeKey1234567890',
    'AIzaFakeKey1234567890',
  ]);
  assertEquals(result.model, 'gemini-3.1-flash-lite');
  assertEquals(result.provider, 'gemini');
  assertEquals(result.configuredModel, 'gemini-3.5-flash-lite');
  assertEquals(result.fallbackAttempts, 1);
  assertStringIncludes(result.fallbackReason ?? '', '429');
});

Deno.test('Toàn bộ model lỗi: lưu telemetry đã thử, không lưu prompt/khóa, phân loại lý do cuối', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'nội dung riêng không được log' },
        {
          ...ENV,
          tenantKeyOnly: true,
          allowModelFallback: true,
          approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
        },
        () => {
          calls++;
          return Promise.resolve(
            new Response(
              '{"error":{"message":"quota detail contains user data"}}',
              { status: calls === 1 ? 429 : 503 },
            ),
          );
        },
      ),
    AiProviderExecutionError,
  );
  assertEquals(error.telemetry.provider, 'gemini');
  assertEquals(error.telemetry.configuredModel, 'gemini-3.5-flash-lite');
  assertEquals(error.telemetry.attemptedModels, [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
  ]);
  assertEquals(error.telemetry.fallbackAttempts, 1);
  assertEquals(
    error.telemetry.fallbackReason,
    'provider_error_503',
  );
  assertEquals(error.message.includes('nội dung riêng'), false);
  assertEquals(error.message.includes('AIzaFakeKey1234567890'), false);
});

Deno.test('Tenant HTTP 400 không thử model dự phòng do yêu cầu bị từ chối', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'phân tích' },
        {
          ...ENV,
          tenantKeyOnly: true,
          allowModelFallback: true,
          approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
        },
        () => {
          calls++;
          return Promise.resolve(
            new Response('{"error":{"message":"malformed request"}}', {
              status: 400,
            }),
          );
        },
      ),
    AiProviderExecutionError,
  );
  assertEquals(calls, 1);
  assertEquals(error.status, 400);
  assertEquals(error.telemetry.fallbackAttempts, 0);
});

Deno.test('Tenant billing hoặc 4xx khác không retry model dự phòng', async () => {
  for (const status of [402, 422]) {
    let calls = 0;
    const error = await assertRejects(
      () =>
        runAiChat(
          { model: 'gemini', message: 'phân tích' },
          {
            ...ENV,
            tenantKeyOnly: true,
            allowModelFallback: true,
            approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
          },
          () => {
            calls++;
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  error: { message: 'account request rejected' },
                }),
                { status },
              ),
            );
          },
        ),
      AiProviderExecutionError,
    );
    assertEquals(calls, 1, `HTTP ${status} must not retry another model`);
    assertEquals(error.status, status);
    assertEquals(error.telemetry.fallbackAttempts, 0);
    assertEquals(
      error.telemetry.fallbackReason,
      `non_retryable_provider_error_${status}`,
    );
  }
});

Deno.test('Không có allowlist server-side thì không tự chọn model dự phòng', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'phân tích' },
        { ...ENV, tenantKeyOnly: true, allowModelFallback: true },
        () => {
          calls++;
          return Promise.resolve(
            new Response('{"error":{"message":"quota"}}', { status: 429 }),
          );
        },
      ),
    ReaderError,
  );
  assertEquals(calls, 1);
  assertEquals(error.status, 502);
});

Deno.test('RESOURCE_EXHAUSTED vẫn được xem là quota có thể fallback dù HTTP upstream là 403', async () => {
  let calls = 0;
  const result = await runAiChat(
    { model: 'gemini', message: 'phân tích' },
    {
      ...ENV,
      tenantKeyOnly: true,
      allowModelFallback: true,
      approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
    },
    () => {
      calls++;
      return Promise.resolve(
        calls === 1
          ? new Response(
            '{"error":{"status":"RESOURCE_EXHAUSTED","message":"quota"}}',
            { status: 403 },
          )
          : new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'đã xử lý' }] } }],
            }),
            { status: 200 },
          ),
      );
    },
  );
  assertEquals(calls, 2);
  assertEquals(result.model, 'gemini-3.1-flash-lite');
  assertEquals(result.fallbackAttempts, 1);
});

Deno.test('Tenant lỗi xác thực không được fallback sang model khác', async () => {
  let calls = 0;
  await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'phân tích' },
        {
          ...ENV,
          tenantKeyOnly: true,
          allowModelFallback: true,
          approvedFreeGeminiModels: ['gemini-3.1-flash-lite'],
        },
        () => {
          calls++;
          return Promise.resolve(
            new Response('{"error":{"message":"denied"}}', { status: 403 }),
          );
        },
      ),
    ReaderError,
  );
  assertEquals(calls, 1);
});

Deno.test('Kiểm tra validateChatBody chặn model lạ, chế độ lạ và câu hỏi rỗng', () => {
  try {
    validateChatBody({ model: 'gpt', message: 'hi' });
    throw new Error('phải báo lỗi');
  } catch (e) {
    assertEquals((e as ReaderError).status, 400);
  }
  try {
    validateChatBody({ model: 'gemini', mode: 'auto', message: 'hi' });
    throw new Error('phải báo lỗi');
  } catch (e) {
    assertEquals((e as ReaderError).status, 400);
  }
  try {
    validateChatBody({ model: 'gemini', message: '   ' });
    throw new Error('phải báo lỗi');
  } catch (e) {
    assertEquals((e as ReaderError).status, 400);
  }
  const ok = validateChatBody({
    model: 'gemini',
    message: '  Xin chào  ',
    history: Array.from(
      { length: 12 },
      (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `msg ${i}` }),
    ),
  });
  assertEquals(ok.message, 'Xin chào');
  assertEquals(ok.history?.length, 8);
  assertEquals(ok.mode, 'chat');
  // facts từ trình duyệt bị bỏ qua (máy chủ tự nạp dữ liệu thật)
  const msgr = validateChatBody({
    model: 'gemini',
    mode: 'messenger',
    message: 'Hỏi giá',
    facts: 'giá bịa: 1đ',
  });
  assertEquals(msgr.mode, 'messenger');
  assertEquals(msgr.facts, undefined);
});

Deno.test('Khóa riêng của nhà xe: chỉ dùng đúng khóa + model đó, không trộn AI_PROVIDERS', () => {
  const env: ChatEnv = {
    geminiApiKey: 'AIzaTenantOnlyKey000000',
    geminiModel: 'gemini-2.5-flash',
    tenantKeyOnly: true,
    aiProviders: JSON.stringify([{
      type: 'gemini',
      model: 'gemini-khac',
      keys: ['AIzaSharedKey999999999'],
    }]),
  };
  const list = resolveChatProviders(env);
  assertEquals(list.length, 1);
  assertEquals(list[0]!.model, 'gemini-2.5-flash');
  assertEquals(list[0]!.keys, ['AIzaTenantOnlyKey000000']);
});

Deno.test('Tenant mode thiếu khóa riêng không được fallback sang khóa dùng chung', async () => {
  const env: ChatEnv = {
    tenantKeyOnly: true,
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    aiProviders: JSON.stringify([{
      type: 'gemini',
      model: 'shared-model',
      keys: ['AIzaSharedKey000000000'],
    }]),
  };
  assertEquals(resolveChatProviders(env), []);
  const err = await assertRejects(
    () => runAiChat({ model: 'gemini', message: 'Xin chào' }, env),
    ReaderError,
  );
  assertEquals(err.status, 503);
});

Deno.test('Khóa riêng của nhà xe: model lỗi 404 thì báo lỗi, không tự đổi model', async () => {
  const urls: string[] = [];
  const err = await assertRejects(
    () =>
      runAiChat(
        { model: 'gemini', message: 'Xin chào' },
        {
          geminiApiKey: 'AIzaTenantOnlyKey000000',
          geminiModel: 'gemini-2.5-flash',
          tenantKeyOnly: true,
          allowModelFallback: false,
          timeoutMs: 1000,
        },
        (url) => {
          urls.push(url);
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { message: 'model not found' } }),
              { status: 404 },
            ),
          );
        },
      ),
    ReaderError,
  );
  assertEquals((err as ReaderError).status, 502);
  assertEquals(urls.length, 1);
});

Deno.test('Không có khóa riêng: vẫn dùng cấu hình chung của máy chủ như trước', () => {
  const list = resolveChatProviders({
    geminiApiKey: 'AIzaServerShared0000000',
    aiProviders: JSON.stringify([{
      type: 'gemini',
      model: 'gemini-2.0-flash',
      keys: ['AIzaShared2'],
    }]),
  });
  assertEquals(list.length, 2);
  assertEquals(list[0]!.model, 'auto'); // khóa GEMINI_API_KEY chung: chế độ tự chọn model như cũ
});

// Kiểm tra API Key trước khi lưu (không gọi Google thật: fetch giả).
Deno.test('verify_key: chặn khóa sai định dạng, không gọi Google, không lộ khóa trong lỗi', async () => {
  const calls: string[] = [];
  const err = await assertRejects(
    () =>
      verifyGeminiKey('sk-khong-phai-gemini-key-000000', 'gemini-2.5-flash', {
        hasSettingsEdit: true,
        rateAllowed: true,
        fetchFn: ((input: RequestInfo | URL) => {
          calls.push(String(input));
          return Promise.resolve(new Response('{}', { status: 200 }));
        }) as typeof fetch,
      }),
    ReaderError,
  );
  assertEquals((err as ReaderError).status, 400);
  assertEquals(calls.length, 0);
  assertEquals(
    String((err as ReaderError).message).includes('sk-khong-phai-gemini-key'),
    false,
  );
});

Deno.test('verify_key: thiếu quyền sửa cấu hình hoặc gửi quá nhanh thì từ chối', async () => {
  const noPerm = await assertRejects(
    () =>
      verifyGeminiKey('AIzaFakeKeyForVerify00000000', 'gemini-2.5-flash', {
        hasSettingsEdit: false,
        rateAllowed: true,
      }),
    ReaderError,
  );
  assertEquals((noPerm as ReaderError).status, 403);
  const tooFast = await assertRejects(
    () =>
      verifyGeminiKey('AIzaFakeKeyForVerify00000000', 'gemini-2.5-flash', {
        hasSettingsEdit: true,
        rateAllowed: false,
      }),
    ReaderError,
  );
  assertEquals((tooFast as ReaderError).status, 429);
});

Deno.test('verify_key: khóa hợp lệ → ok; Google 401/403/429/404 báo lỗi đúng, không trả khóa', async () => {
  const ok = await verifyGeminiKey(
    'AIzaFakeKeyForVerify00000000',
    'gemini-2.5-flash',
    {
      hasSettingsEdit: true,
      rateAllowed: true,
      fetchFn: (() => Promise.resolve(new Response('{}', { status: 200 }))) as typeof fetch,
    },
  );
  assertEquals(ok.model, 'gemini-2.5-flash');

  for (
    const [status, want] of [[401, 400], [403, 400], [429, 429], [404, 400], [
      500,
      502,
    ]] as const
  ) {
    const err = await assertRejects(
      () =>
        verifyGeminiKey('AIzaFakeKeyForVerify00000000', 'gemini-2.5-flash', {
          hasSettingsEdit: true,
          rateAllowed: true,
          fetchFn: (() => Promise.resolve(new Response('{}', { status }))) as typeof fetch,
        }),
      ReaderError,
    );
    assertEquals((err as ReaderError).status, want, `Google ${status}`);
    assertEquals(
      String((err as ReaderError).message).includes('AIzaFakeKeyForVerify'),
      false,
    );
  }
});

Deno.test('verify_key: từ chối API Key dài hơn giới hạn trước khi gọi Google', async () => {
  let calls = 0;
  const err = await assertRejects(
    () =>
      verifyGeminiKey('AIza' + 'A'.repeat(300), 'gemini-2.5-flash', {
        hasSettingsEdit: true,
        rateAllowed: true,
        fetchFn: (() => {
          calls++;
          return Promise.resolve(new Response('{}', { status: 200 }));
        }) as typeof fetch,
      }),
    ReaderError,
  );
  assertEquals((err as ReaderError).status, 400);
  assertEquals(calls, 0);
});

Deno.test('verify_key: chấp nhận định dạng API Key Gemini mới AQ. qua Google', async () => {
  let called = false;
  const key = 'AQ.' + 'A'.repeat(50);
  const ok = await verifyGeminiKey(key, 'gemini-2.5-flash', {
    hasSettingsEdit: true,
    rateAllowed: true,
    fetchFn: ((input: RequestInfo | URL, init?: RequestInit) => {
      called = true;
      assertStringIncludes(String(input), 'generativelanguage.googleapis.com');
      const headers = new Headers(init?.headers);
      assertEquals(headers.get('x-goog-api-key'), key);
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch,
  });
  assertEquals(called, true);
  assertEquals(ok.model, 'gemini-2.5-flash');
});

Deno.test('verify_key: giữ AIza cũ, nhận AQ. đúng cấu trúc và từ chối AQ. sai', async () => {
  for (const key of ['AIza' + 'A'.repeat(20), 'AQ.' + 'B'.repeat(50)]) {
    const ok = await verifyGeminiKey(key, 'gemini-2.5-flash', {
      hasSettingsEdit: true,
      rateAllowed: true,
      fetchFn: (() => Promise.resolve(new Response('{}', { status: 200 }))) as typeof fetch,
    });
    assertEquals(ok.model, 'gemini-2.5-flash');
  }
  let calls = 0;
  const err = await assertRejects(
    () =>
      verifyGeminiKey('AQ.' + 'x'.repeat(5), 'gemini-2.5-flash', {
        hasSettingsEdit: true,
        rateAllowed: true,
        fetchFn: (() => {
          calls++;
          return Promise.resolve(new Response('{}', { status: 200 }));
        }) as typeof fetch,
      }),
    ReaderError,
  );
  assertEquals(err.status, 400);
  assertEquals(calls, 0);
});

Deno.test('usageMetadata được ghi lại; provider không trả thì để trống (không bịa số)', async () => {
  const withUsage = await runAiChat(
    { model: 'gemini', message: 'Tổng hợp chuyến hôm nay' },
    ENV,
    () => Promise.resolve(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34, totalTokenCount: 46 },
    }), { status: 200 })),
  );
  assertEquals(withUsage.usage, { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 });

  const noUsage = await runAiChat(
    { model: 'gemini', message: 'Tổng hợp chuyến hôm nay' },
    ENV,
    () => Promise.resolve(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }), { status: 200 })),
  );
  assertEquals(noUsage.usage, undefined);
});

Deno.test('Chính sách model riêng của nhà xe chỉ cho phép model được duyệt, giữ nguyên khóa tenant', async () => {
  const calls: Array<{ url: string; key: string | null }> = [];
  const result = await runAiChat(
    { model: 'gemini', message: 'Kiểm tra fallback chính sách nhà xe' },
    {
      geminiApiKey: 'AIzaTenantOnlyKey000000',
      geminiModel: 'gemini-3.8-flash',
      allowedGeminiModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gpt-4o'],
      tenantKeyOnly: true,
      allowModelFallback: true,
      timeoutMs: 1000,
    },
    (url, init) => {
      calls.push({ url, key: new Headers(init.headers).get('x-goog-api-key') });
      if (url.includes('/gemini-3.8-flash:')) {
        return Promise.resolve(new Response('{"error":{"message":"quota exceeded"}}', { status: 429 }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Đã chuyển model hợp lệ.' }] } }],
      }), { status: 200 }));
    },
  );
  assertEquals(calls.length, 2);
  assertStringIncludes(calls[0]!.url, '/gemini-3.8-flash:');
  assertStringIncludes(calls[1]!.url, '/gemini-3.5-flash-lite:');
  assertEquals(calls.every((call) => call.key === 'AIzaTenantOnlyKey000000'), true);
  assertEquals(result.model, 'gemini-3.5-flash-lite');
  assertEquals(result.provider, 'gemini');
  assertEquals(result.configuredModel, 'gemini-3.8-flash');
  assertEquals(result.fallbackAttempts, 1);
  assertEquals(result.fallbackReason, 'provider_error_429');
});

Deno.test('Chính sách tenant chỉ được dùng model nằm trong cả registry miễn phí của nền tảng', async () => {
  const calls: string[] = [];
  const result = await runAiChat(
    { model: 'gemini', message: 'Giao nhau hai allowlist' },
    {
      geminiApiKey: 'AIzaTenantOnlyKey000000',
      geminiModel: 'gemini-3.8-flash',
      allowedGeminiModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
      approvedFreeGeminiModels: ['gemini-3.5-flash-lite', 'gemini-4.0-flash'],
      tenantKeyOnly: true,
      allowModelFallback: true,
      timeoutMs: 1000,
    },
    (url) => {
      calls.push(url);
      if (url.includes('/gemini-3.8-flash:')) {
        return Promise.resolve(new Response('{"error":{"message":"quota"}}', { status: 429 }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      }), { status: 200 }));
    },
  );
  // gemini-4.0-flash không thuộc chính sách tenant và model chính không thuộc registry ⇒ chỉ còn 3.5.
  assertEquals(calls.length, 2);
  assertStringIncludes(calls[1]!, '/gemini-3.5-flash-lite:');
  assertEquals(result.model, 'gemini-3.5-flash-lite');
});

Deno.test('Tenant fallback: lỗi khóa 401 không thử model khác và ghi telemetry an toàn', async () => {
  let calls = 0;
  const error = await assertRejects(
    () => runAiChat(
      { model: 'gemini', message: 'Khóa sai không được retry model' },
      {
        geminiApiKey: 'AIzaTenantOnlyKey000000',
        geminiModel: 'gemini-3.8-flash',
        allowedGeminiModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
        tenantKeyOnly: true,
        allowModelFallback: true,
        timeoutMs: 1000,
      },
      () => {
        calls++;
        return Promise.resolve(new Response('{"error":{"message":"invalid key"}}', { status: 401 }));
      },
    ),
    AiProviderExecutionError,
  );
  assertEquals(calls, 1);
  assertEquals(error.status, 401);
  assertEquals(error.telemetry.configuredModel, 'gemini-3.8-flash');
  assertEquals(error.telemetry.fallbackAttempts, 0);
  assertEquals(error.telemetry.fallbackReason, 'non_retryable_provider_error_401');
  assertEquals(error.telemetry.attemptedModels, ['gemini-3.8-flash']);
  assertEquals(error.message.includes('AIzaTenantOnlyKey000000'), false);
});
