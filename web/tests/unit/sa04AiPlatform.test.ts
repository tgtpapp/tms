// SA04 – AI Platform Center: bộ điều phối dùng chung + ranh giới OpenRouter.
// Tất cả kiểm thử đều mô phỏng (mock fetch/attempt), không gọi API thật, không phát sinh chi phí.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  classifyProviderError,
  isSa04Provider,
  orderDispatchCandidates,
  runWithDispatch,
  sanitizeLogCode,
  DispatchExhaustedError,
  type DispatchCandidate,
} from '../../../supabase/functions/_shared/ai_dispatcher.ts';
import {
  AI_PROVIDERS,
  catalogModel,
  isAiProviderCode,
} from '../../src/lib/aiProviderCatalog.ts';

const cand = (over: Partial<DispatchCandidate>): DispatchCandidate => ({
  provider: 'gemini',
  modelId: 'gemini-x',
  capability: 'text',
  costStatus: 'free_verified',
  priority: 10,
  enabled: true,
  productionAllowed: true,
  ...over,
});

test('SA04 catalog: chỉ 4 nhà cung cấp đã phê duyệt, không có lựa chọn bị cấm', () => {
  assert.deepEqual(AI_PROVIDERS.map((p) => p.code), ['gemini', 'groq', 'cloudflare', 'mistral']);
  for (const p of AI_PROVIDERS) {
    assert.ok(isAiProviderCode(p.code));
    assert.ok(p.models.length > 0, `${p.code} phải có model trong danh mục`);
  }
  assert.equal(isAiProviderCode('openrouter'), false);
  assert.equal(isSa04Provider('openrouter'), false);
});

test('SA04 catalog: Groq/Mistral không được gắn nhãn miễn phí đã xác minh', () => {
  for (const code of ['groq', 'mistral']) {
    for (const m of AI_PROVIDERS.find((p) => p.code === code)!.models) {
      assert.notEqual(m.costStatus, 'free_verified', `${code}/${m.modelId}`);
    }
  }
  // Các dòng Llama cũ của Groq đã đóng cửa miễn phí phải vắng mặt khỏi danh mục.
  assert.equal(catalogModel('groq', 'llama-3.3-70b-versatile'), undefined);
  assert.equal(catalogModel('groq', 'llama-3.1-8b-instant'), undefined);
});

test('classifyProviderError: chỉ quota/timeout/model hết/lỗi tạm thời được fallback', () => {
  assert.equal(classifyProviderError({ status: 429 }).retryable, true);
  assert.equal(classifyProviderError({ status: 404 }).retryable, true);
  assert.equal(classifyProviderError({ status: 503 }).retryable, true);
  assert.equal(classifyProviderError({ status: 408 }).retryable, true);
  assert.equal(classifyProviderError({ message: 'quá thời gian chờ (30 giây)' }).retryable, true);
  assert.equal(classifyProviderError({ status: 401 }).retryable, false);
  assert.equal(classifyProviderError({ status: 403 }).retryable, false);
  assert.equal(classifyProviderError({ status: 402 }).retryable, false);
  assert.equal(classifyProviderError({ status: 400 }).retryable, false);
  assert.equal(classifyProviderError({ message: 'khóa API không hợp lệ hoặc bị từ chối (403)' }).retryable, false);
});

test('orderDispatchCandidates: chỉ model đã xác minh miễn phí được chạy khi cấm phát sinh phí', () => {
  const ordered = orderDispatchCandidates([
    cand({ modelId: 'unknown-1', costStatus: 'unknown', priority: 1 }),
    cand({ modelId: 'trial-1', costStatus: 'trial_quota', priority: 2 }),
    cand({ modelId: 'free-1', costStatus: 'free_verified', priority: 50 }),
    cand({ modelId: 'paid-1', provider: 'mistral', costStatus: 'paid', priority: 1 }),
    cand({ modelId: 'quota-1', provider: 'cloudflare', costStatus: 'free_quota', priority: 5 }),
  ], 'text');
  assert.deepEqual(ordered.map((c) => c.modelId), ['free-1', 'quota-1']);

  const withPaid = orderDispatchCandidates([
    cand({ modelId: 'paid-1', provider: 'mistral', costStatus: 'paid', priority: 1 }),
    cand({ modelId: 'free-1', costStatus: 'free_verified', priority: 50 }),
  ], 'text', { freeFirst: true, allowPaid: true, maxAttempts: 3, timeoutMs: 55_000 });
  assert.deepEqual(withPaid.map((c) => c.modelId), ['free-1', 'paid-1']);
});

test('orderDispatchCandidates: loại model chưa bật/chưa phép Production/sai năng lực/provider ngoài danh mục', () => {
  const ordered = orderDispatchCandidates([
    cand({ modelId: 'off', enabled: false }),
    cand({ modelId: 'no-prod', productionAllowed: false }),
    cand({ modelId: 'img', capability: 'image' }),
    cand({ modelId: 'rogue', provider: 'openrouter' }),
    cand({ modelId: 'kept' }),
  ], 'text');
  assert.deepEqual(ordered.map((c) => c.modelId), ['kept']);
});

test('runWithDispatch: hết quota model chính thì fallback và ghi đúng model thực tế', async () => {
  const calls: string[] = [];
  const outcome = await runWithDispatch([
    cand({ modelId: 'm1', priority: 10 }),
    cand({ modelId: 'm2', priority: 20 }),
  ], 'text', async (c) => {
    calls.push(c.modelId);
    if (c.modelId === 'm1') throw new Error('hết lượt gọi hoặc vượt hạn mức (429)');
    return 'ok';
  });
  assert.equal(outcome.modelId, 'm2');
  assert.equal(outcome.fallbackAttempts, 1);
  assert.match(outcome.fallbackReason ?? '', /429/);
  assert.deepEqual(calls, ['m1', 'm2']);
});

test('runWithDispatch: lỗi xác thực dừng ngay, không gọi model kế tiếp', async () => {
  const calls: string[] = [];
  await assert.rejects(
    runWithDispatch([
      cand({ modelId: 'm1', priority: 10 }),
      cand({ modelId: 'm2', priority: 20 }),
    ], 'text', async (c) => {
      calls.push(c.modelId);
      throw new Error('khóa API không hợp lệ hoặc bị từ chối (403)');
    }),
    (e: unknown) => e instanceof DispatchExhaustedError && e.status === 403,
  );
  assert.deepEqual(calls, ['m1']);
});

test('runWithDispatch: tôn trọng maxAttempts và ngân sách thời gian, không lặp vô hạn', async () => {
  let calls = 0;
  await assert.rejects(
    runWithDispatch(
      [cand({ modelId: 'm1', priority: 10 }), cand({ modelId: 'm2', priority: 20 }), cand({ modelId: 'm3', priority: 30 })],
      'text',
      async () => { calls += 1; throw new Error('máy chủ AI đang bận (503)'); },
      { policy: { freeFirst: true, allowPaid: false, maxAttempts: 2, timeoutMs: 55_000 } },
    ),
    DispatchExhaustedError,
  );
  assert.equal(calls, 2);

  let tick = 0;
  let timedCalls = 0;
  await assert.rejects(
    runWithDispatch(
      [cand({ modelId: 'm1', priority: 10 }), cand({ modelId: 'm2', priority: 20 })],
      'text',
      async () => { timedCalls += 1; tick += 60_000; throw new Error('máy chủ AI đang bận (503)'); },
      { policy: { freeFirst: true, allowPaid: false, maxAttempts: 6, timeoutMs: 55_000 }, now: () => tick },
    ),
    DispatchExhaustedError,
  );
  assert.equal(timedCalls, 1, 'hết ngân sách thời gian thì không thử thêm model');
});

test('sanitizeLogCode: cắt khóa dạng thường gặp trước khi ghi log', () => {
  const out = sanitizeLogCode('key AIzaSyABCDEFGHIJKLMNOP gắn vào log');
  assert.ok(!out.includes('AIzaSyABCDEFGHIJKLMNOP'));
  assert.ok(out.length <= 100);
});

test('SA04: không còn đường thực thi/lựa chọn OpenRouter trong ai_chat và giao diện SA04', () => {
  const aiChat = readFileSync(new URL('../../../supabase/functions/_shared/ai_chat.ts', import.meta.url), 'utf8');
  const screen = readFileSync(new URL('../../src/screens/SuperAdminAiModels.tsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../../src/lib/aiProviderCatalog.ts', import.meta.url), 'utf8');
  for (const [name, src] of [['ai_chat', aiChat], ['SuperAdminAiModels', screen], ['aiProviderCatalog', catalog]] as const) {
    assert.ok(!/openrouter/i.test(src), `${name} còn nhắc OpenRouter`);
  }
  // Nhánh OpenAI-compatible dùng chung kiểu OpenRouter (chat/completions + HTTP-Referer) phải vắng mặt ở ai_chat.
  assert.ok(!aiChat.includes('chat/completions'), 'ai_chat còn nhánh chat/completions không thuộc SA04');
  assert.ok(!aiChat.includes('HTTP-Referer'), 'ai_chat còn dấu vết endpoint trung gian');
});

test('SA04 migration: provider allowlist + chặn model có phí tự bật + không lộ khóa trong log RPC', () => {
  const sql = readFileSync(new URL('../../../supabase/migrations/20270120000000_sa04_ai_platform_center.sql', import.meta.url), 'utf8');
  assert.match(sql, /platform_ai_models_provider_allowlist_check/);
  assert.match(sql, /not in \('gemini', 'groq', 'cloudflare', 'mistral'\)/);
  assert.match(sql, /svc_platform_ai_operation_log/);
  assert.match(sql, /platform_ai_dispatch_policy_set/);
  const seedStart = sql.indexOf('Seed catalog model');
  const seedEnd = sql.indexOf('do nothing;', seedStart);
  assert.ok(seedStart > 0 && seedEnd > seedStart, 'không tìm thấy khối seed catalog');
  const seedBlock = sql.slice(seedStart, seedEnd);
  assert.ok(seedBlock.includes('false, false, false'), 'seed catalog phải disabled + chưa được phép Production');
  assert.ok(!seedBlock.includes(', true'), 'seed catalog không được tự bật');
});
