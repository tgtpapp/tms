// Kiểm thử logic AI Studio (Nano Banana) — KHÔNG gọi mạng thật: fetch được giả lập,
// kiểm tra đúng hợp đồng API generativelanguage (URL, header khóa, responseModalities,
// imageConfig.aspectRatio, inline_data) và toàn bộ nhánh xử lý lỗi + phanh DB.
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';
import { base64ToBytes, buildStudioPrompt, bytesToBase64, callGeminiImage, callGeminiImageWithFallback, cloudflareSizeFor, exceededDbRateBrake, extractGeminiImage, geminiFinishReason, isGeminiImageModel, isStudioAspect, mapProviderError, MAX_PROMPT_LEN, normalizeStudioPrompt, readCappedText, type RefImage, STUDIO_DB_BRAKE_MAX_IMAGES, type StudioBrand, StudioProviderExecutionError } from '../../functions/_shared/studio_logic.ts';

const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...Array.from({ length: 64 }, (_, i) => i % 256),
]);
const PNG_B64 = btoa(String.fromCharCode(...PNG));

/** Phản hồi Gemini có ảnh inlineData (dạng camelCase thật của REST v1beta). */
const pngPayload = () => ({
  candidates: [{
    content: {
      parts: [{ text: 'ảnh đây' }, {
        inlineData: { mimeType: 'image/png', data: PNG_B64 },
      }],
    },
    finishReason: 'STOP',
  }],
});

function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

Deno.test('Chuẩn hóa mô tả: gập khoảng trắng, chặn rỗng, chặn quá dài', () => {
  assertEquals(normalizeStudioPrompt('  nền   xanh  '), {
    ok: true,
    prompt: 'nền xanh',
  });
  assertEquals(normalizeStudioPrompt(42), {
    ok: false,
    error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.',
  });
  assertEquals(normalizeStudioPrompt('   '), {
    ok: false,
    error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.',
  });
  const long = normalizeStudioPrompt('a'.repeat(1500));
  assertEquals(long.ok ? long.prompt.length : 0, MAX_PROMPT_LEN);
});

Deno.test('Prompt tạo mới: cấm vẽ xe/chữ/số/logo và nhúng mô tả của người dùng', () => {
  const prompt = buildStudioPrompt('tao_moi', 'nền gradient xanh nhạt');
  assertStringIncludes(prompt, 'Do not draw any bus');
  assertStringIncludes(prompt, 'letters, numbers');
  assertStringIncludes(prompt, 'nền gradient xanh nhạt');
});

Deno.test('Prompt tạo mới: chỉ hex hợp lệ vào bảng màu, tên hãng không được thành chữ', () => {
  const brand: StudioBrand = {
    name: 'Nhà xe ABC',
    palette: { background: '#0b3d91', accent: 'red', ink: '#111111' },
  };
  const prompt = buildStudioPrompt('tao_moi', 'x', brand);
  assertStringIncludes(prompt, 'base #0b3d91');
  assertStringIncludes(prompt, 'ink #111111');
  assertEquals(prompt.includes('accent red'), false);
  assertStringIncludes(prompt, 'Nhà xe ABC');
  assertStringIncludes(prompt, 'Do not render the company name as text');
});

Deno.test('Prompt chỉnh sửa: guardrail giữ nguyên danh tính phương tiện pixel-faithful', () => {
  const prompt = buildStudioPrompt('chinh_sua', 'làm sáng nhẹ');
  assertStringIncludes(prompt, 'STRICT IDENTITY PRESERVATION');
  assertStringIncludes(prompt, 'pixel-faithful');
  assertStringIncludes(prompt, 'never redraw');
  assertStringIncludes(prompt, 'làm sáng nhẹ');
});

Deno.test('Trích ảnh: inlineData camelCase, inline_data snake_case, gỡ data URI, bỏ qua phần text', () => {
  const snake = {
    candidates: [{
      content: {
        parts: [{ text: 'x' }, {
          inline_data: {
            mime_type: 'image/png',
            data: 'data:image/png;base64,' + PNG_B64,
          },
        }],
      },
    }],
  };
  assertEquals(extractGeminiImage(snake), { mime: 'image/png', data: PNG_B64 });
  const camel = {
    candidates: [{ content: { parts: [{ inlineData: { data: PNG_B64 } }] } }],
  };
  assertEquals(extractGeminiImage(camel), { mime: 'image/png', data: PNG_B64 });
  assertEquals(
    extractGeminiImage({
      candidates: [{ content: { parts: [{ text: 'chỉ có chữ' }] } }],
    }),
    null,
  );
  assertEquals(extractGeminiImage({ candidates: [] }), null);
  assertEquals(extractGeminiImage({}), null);
  assertEquals(extractGeminiImage(null), null);
});

Deno.test('Lý do không tạo được ảnh: promptFeedback.blockReason ưu tiên hơn finishReason', () => {
  assertEquals(
    geminiFinishReason({ candidates: [{ finishReason: 'SAFETY' }] }),
    'SAFETY',
  );
  assertEquals(
    geminiFinishReason({
      promptFeedback: { blockReason: 'PROHIBITED_CONTENT' },
    }),
    'PROHIBITED_CONTENT',
  );
  assertEquals(
    geminiFinishReason({
      promptFeedback: { blockReason: 'BLOCK' },
      candidates: [{ finishReason: 'STOP' }],
    }),
    'BLOCK',
  );
  assertEquals(geminiFinishReason({}), '');
});

Deno.test('Ánh xạ lỗi: đủ nhánh quota/khóa sai/quyền/model/quá tải và nhánh chữ chốt', () => {
  const quota = mapProviderError(429, {
    error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' },
  });
  assertStringIncludes(quota, 'Hết hạn mức');
  assertEquals(
    mapProviderError(400, { error: { status: 'RESOURCE_EXHAUSTED' } }),
    quota,
  );
  assertStringIncludes(
    mapProviderError(429, null, undefined, 'chinh_sua'),
    'không chỉnh sửa ảnh tham chiếu',
  );
  assertStringIncludes(
    mapProviderError(429, null, undefined, 'tao_moi'),
    'nền dự phòng Cloudflare',
  );
  const key = mapProviderError(401, {
    error: { message: 'API key not valid' },
  });
  assertStringIncludes(key, 'không hợp lệ hoặc đã thu hồi');
  assertEquals(
    mapProviderError(400, {
      error: { message: 'Please pass a valid api key.' },
    }),
    key,
  );
  const perm = mapProviderError(403, null);
  assertStringIncludes(perm, 'không được phép tạo ảnh');
  assertEquals(
    mapProviderError(400, { error: { status: 'PERMISSION_DENIED' } }),
    perm,
  );
  assertStringIncludes(mapProviderError(404, null), 'không còn khả dụng');
  const overload = mapProviderError(503, null);
  assertStringIncludes(overload, 'quá tải hoặc bảo trì');
  assertEquals(mapProviderError(500, null), overload);
  assertEquals(
    mapProviderError(400, { error: { status: 'UNAVAILABLE' } }),
    overload,
  );
  assertStringIncludes(mapProviderError(404, null), 'Cấu hình → AI');
});

Deno.test('Lỗi nhà cung cấp: thông điệp lạ được rút gọn 200 ký tự kèm mã HTTP', () => {
  const out = mapProviderError(418, { error: { message: 'A'.repeat(500) } });
  assertEquals(out, `Nhà cung cấp AI trả lỗi 418: ${'A'.repeat(200)}`);
  assertEquals(mapProviderError(418, null), 'Nhà cung cấp AI trả lỗi 418.');
});

Deno.test('Lỗi không bao giờ lộ khóa: mọi dạng AIza… và chính khóa đã dùng đều bị che', () => {
  const secret = 'AIzaSyD-1234567890abcdefghijklmnopqrstuv';
  const withKey = mapProviderError(418, {
    error: { message: `yêu cầu kèm khóa ${secret} bị từ chối` },
  }, secret);
  assertEquals(withKey.includes(secret), false);
  assertStringIncludes(withKey, '[REDACTED_KEY]');
  const echoed = mapProviderError(418, {
    error: { message: 'echo AIzaSySHORT12345 here' },
  });
  assertEquals(echoed.includes('AIzaSySHORT12345'), false);
  assertStringIncludes(echoed, '[REDACTED_KEY]');
});

Deno.test('Kích thước nền dự phòng Cloudflare theo tỷ lệ và kiểm tra tỷ lệ hợp lệ', () => {
  assertEquals(cloudflareSizeFor('16:9'), { width: '1024', height: '576' });
  assertEquals(cloudflareSizeFor('9:16'), { width: '576', height: '1024' });
  assertEquals(cloudflareSizeFor('4:3'), { width: '1024', height: '768' });
  assertEquals(cloudflareSizeFor('3:4'), { width: '768', height: '1024' });
  assertEquals(cloudflareSizeFor('1:1'), { width: '768', height: '768' });
  assertEquals(isStudioAspect('1:1'), true);
  assertEquals(isStudioAspect('21:9'), false);
  assertEquals(isStudioAspect(1), false);
});

Deno.test('Chuyển đổi base64 hai chiều đúng, kể cả vượt biên khối 32KiB', () => {
  const bytes = new Uint8Array(0x8000 + 7).map((_, i) => (i * 31 + 7) % 256);
  assertEquals(base64ToBytes(bytesToBase64(bytes)), bytes);
  assertEquals(bytesToBase64(PNG), PNG_B64);
});

Deno.test('readCappedText: chặn content-length nói dối và stream vượt trần', async () => {
  assertEquals(await readCappedText(new Response('ok')), 'ok');
  const lying = new Response('b'.repeat(500), {
    headers: { 'content-length': '50' },
  });
  assertEquals(await readCappedText(lying, 100), '');
  const big = new Response('c'.repeat(500));
  assertEquals(await readCappedText(big, 100), '');
});

function brakeClient(
  result: { count: number | null; error: unknown },
  log: string[],
  reject = false,
) {
  return {
    from(table: string) {
      log.push(`from:${table}`);
      return {
        select(cols: string, opts: { count?: string; head?: boolean }) {
          log.push(`select:${cols}:${JSON.stringify(opts)}`);
          return {
            eq(col: string, val: string) {
              log.push(`eq:${col}=${val}`);
              return {
                gte(col: string, val: string) {
                  log.push(`gte:${col}=${val}`);
                  if (reject) return Promise.reject(new Error('db down'));
                  return Promise.resolve(result);
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
}

Deno.test('Phanh DB: ≥12 ảnh/phút chặn, dưới ngưỡng bỏ qua, đúng bảng và bộ lọc theo người dùng', async () => {
  const log: string[] = [];
  const now = 1_700_000_000_000;
  assertEquals(
    await exceededDbRateBrake(
      brakeClient({ count: STUDIO_DB_BRAKE_MAX_IMAGES, error: null }, log),
      'user-1',
      now,
    ),
    true,
  );
  assertEquals(
    await exceededDbRateBrake(
      brakeClient({ count: 11, error: null }, log),
      'user-1',
      now,
    ),
    false,
  );
  assertEquals(
    await exceededDbRateBrake(
      brakeClient({ count: null, error: null }, log),
      'user-1',
      now,
    ),
    false,
  );
  assertEquals(log.slice(0, 3), [
    'from:ai_studio_creations',
    'select:id:{"count":"exact","head":true}',
    'eq:created_by=user-1',
  ]);
  assertEquals(
    log[3],
    `gte:created_at=${new Date(now - 60_000).toISOString()}`,
  );
});

Deno.test('Phanh DB: lỗi truy vấn fail-open (phanh in-memory giữ vai trò dự phòng)', async () => {
  assertEquals(
    await exceededDbRateBrake(
      brakeClient({ count: 99, error: 'rls boom' }, []),
      'user-2',
    ),
    false,
  );
  assertEquals(
    await exceededDbRateBrake(
      brakeClient({ count: 0, error: null }, [], true),
      'user-2',
    ),
    false,
  );
});

Deno.test('Model ảnh phải thuộc Gemini image và phù hợp giới hạn model của lịch sử', () => {
  assertEquals(isGeminiImageModel('gemini-3-pro-image'), true);
  assertEquals(isGeminiImageModel('gemini-3.5-flash-lite'), false);
  assertEquals(isGeminiImageModel(`gemini-${'x'.repeat(120)}-image`), false);
});

Deno.test('Gọi Nano Banana: đúng URL v1beta, header x-goog-api-key, responseModalities IMAGE và aspectRatio', async () => {
  const { fetchImpl, calls } = stubFetch(200, pngPayload());
  const out = await callGeminiImage(
    'AIzaTESTKEY',
    'gemini-2.5-flash-image',
    'tao_moi',
    'nền xanh',
    '16:9',
    0,
    [],
    undefined,
    false,
    fetchImpl,
  );
  assertEquals(calls.length, 1);
  assertEquals(
    calls[0].url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent',
  );
  const headers = calls[0].init.headers as Record<string, string>;
  assertEquals(headers['x-goog-api-key'], 'AIzaTESTKEY');
  assertEquals(headers['Content-Type'], 'application/json');
  const body = JSON.parse(String(calls[0].init.body));
  assertEquals(body.generationConfig.responseModalities, ['IMAGE']);
  assertEquals(body.generationConfig.imageConfig.aspectRatio, '16:9');
  assertEquals(body.contents.length, 1);
  assertStringIncludes(body.contents[0].parts[0].text, 'Do not draw any bus');
  assertStringIncludes(body.contents[0].parts[0].text, 'nền xanh');
  assertEquals(out, { mime: 'image/png', data: PNG_B64, bytes: PNG.length });
});

Deno.test('Ảnh Nano Banana: chỉ fallback sang model ảnh đã duyệt, giữ nguyên key và ảnh tham chiếu', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    if (calls.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'quota' } }), {
        status: 429,
      });
    }
    return new Response(JSON.stringify(pngPayload()), { status: 200 });
  }) as typeof fetch;
  const ref: RefImage = { mime: 'image/jpeg', data: 'REFERENCE_BASE64' };
  const out = await callGeminiImageWithFallback(
    'tenant-key-test',
    'gemini-2.5-flash-image',
    ['gemini-3.5-flash', 'gemini-3-pro-image', 'gemini-2.5-flash-image'],
    'chinh_sua',
    'giữ nguyên tem xe',
    '16:9',
    0,
    [ref],
    undefined,
    false,
    fetchImpl,
  );
  assertEquals(calls.length, 2);
  assertStringIncludes(calls[0].url, '/models/gemini-3-pro-image:');
  assertStringIncludes(calls[1].url, '/models/gemini-2.5-flash-image:');
  assertEquals(
    new Headers(calls[0].init.headers).get('x-goog-api-key'),
    'tenant-key-test',
  );
  assertEquals(
    new Headers(calls[1].init.headers).get('x-goog-api-key'),
    'tenant-key-test',
  );
  assertEquals(JSON.parse(String(calls[0].init.body)).contents[0].parts[1], {
    inline_data: { mime_type: 'image/jpeg', data: 'REFERENCE_BASE64' },
  });
  assertEquals(JSON.parse(String(calls[1].init.body)).contents[0].parts[1], {
    inline_data: { mime_type: 'image/jpeg', data: 'REFERENCE_BASE64' },
  });
  assertEquals(out.model, 'gemini-2.5-flash-image');
  assertEquals(out.fallbackAttempts, 1);
  assertEquals(out.fallbackReason, 'provider_failure_429');
  assertEquals(out.variant.mime, 'image/png');
});

Deno.test('Ảnh AI: ghi telemetry nếu model dự phòng cuối bị lỗi quyền', async () => {
  let calls = 0;
  const error = await assertRejects(
    () =>
      callGeminiImageWithFallback(
        'K',
        'gemini-2.5-flash-image',
        ['gemini-3-pro-image'],
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        (async () => {
          calls++;
          return calls === 1 ? new Response('{"error":{"message":"quota"}}', { status: 429 }) : new Response('{"error":{"message":"permission denied"}}', {
            status: 403,
          });
        }) as typeof fetch,
      ),
    StudioProviderExecutionError,
  );
  assertEquals(calls, 2);
  assertEquals(error.telemetry.attemptedModels, [
    'gemini-3-pro-image',
    'gemini-2.5-flash-image',
  ]);
  assertEquals(error.telemetry.fallbackAttempts, 1);
  assertEquals(
    error.telemetry.fallbackReason,
    'non_retryable_provider_error_403',
  );
});

Deno.test('Ảnh AI: lỗi quyền hoặc safety không fallback và timeout không retry yêu cầu có thể đã hoàn tất', async () => {
  let calls = 0;
  const forbidden: typeof fetch = (async () => {
    calls++;
    return new Response(
      JSON.stringify({ error: { message: 'permission denied' } }),
      { status: 403 },
    );
  }) as typeof fetch;
  await assertRejects(
    () =>
      callGeminiImageWithFallback(
        'K',
        'gemini-2.5-flash-image',
        ['gemini-3-pro-image'],
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        forbidden,
      ),
    ReaderError,
  );
  assertEquals(calls, 1);
  const timeout: typeof fetch = (async () => {
    calls++;
    throw new DOMException('timeout', 'TimeoutError');
  }) as typeof fetch;
  await assertRejects(
    () =>
      callGeminiImageWithFallback(
        'K',
        'gemini-2.5-flash-image',
        ['gemini-3-pro-image'],
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        timeout,
      ),
    ReaderError,
  );
  assertEquals(calls, 2);
});

Deno.test('Chỉnh sửa: ảnh tham chiếu vào parts inline_data đúng thứ tự, ghi chú ảnh AI lượt trước và biến thể', async () => {
  const { fetchImpl, calls } = stubFetch(200, pngPayload());
  const refs: RefImage[] = [
    { mime: 'image/jpeg', data: 'AAA' },
    { mime: 'image/png', data: PNG_B64 },
  ];
  await callGeminiImage(
    'K',
    'gemini-2.5-flash-image',
    'chinh_sua',
    'làm sáng',
    '9:16',
    2,
    refs,
    undefined,
    true,
    fetchImpl,
  );
  const parts = JSON.parse(String(calls[0].init.body)).contents[0].parts;
  assertEquals(parts[1], {
    inline_data: { mime_type: 'image/jpeg', data: 'AAA' },
  });
  assertEquals(parts[2], {
    inline_data: { mime_type: 'image/png', data: PNG_B64 },
  });
  assertStringIncludes(parts[3].text, 'previously generated AI plate');
  assertStringIncludes(parts[4].text, 'Variation 3');
  assertEquals(parts[5].text, 'Output image aspect ratio: 9:16.');
  assertStringIncludes(parts[0].text, 'STRICT IDENTITY PRESERVATION');
});

Deno.test('Lỗi nhà cung cấp: 429 giữ nguyên mã quota, khóa sai quy về 502 với câu chữ rõ', async () => {
  const quota = stubFetch(429, {
    error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' },
  });
  const e1 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        quota.fetchImpl,
      ),
    ReaderError,
  );
  assertEquals(e1.status, 429);
  assertStringIncludes(e1.message, 'Hết hạn mức');
  const quotaByPayload = stubFetch(500, {
    error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' },
  });
  const eQuota = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'chinh_sua',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        quotaByPayload.fetchImpl,
      ),
    ReaderError,
  );
  assertEquals(eQuota.status, 429);
  assertStringIncludes(eQuota.message, 'không chỉnh sửa ảnh tham chiếu');
  const badKey = stubFetch(400, {
    error: { message: 'API key not valid. Please pass a valid API key.' },
  });
  const e2 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        badKey.fetchImpl,
      ),
    ReaderError,
  );
  assertEquals(e2.status, 400);
  assertStringIncludes(e2.message, 'không hợp lệ hoặc đã thu hồi');
});

Deno.test('Không có ảnh trong phản hồi: báo đúng lý do chặn an toàn, tuyệt đối không dựng ảnh giả', async () => {
  const blocked = stubFetch(200, { promptFeedback: { blockReason: 'SAFETY' } });
  const e1 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        blocked.fetchImpl,
      ),
    ReaderError,
  );
  assertEquals(e1.status, 502);
  assertStringIncludes(e1.message, 'lý do: SAFETY');
  const empty = stubFetch(200, {
    candidates: [{ content: { parts: [{ text: 'không có ảnh' }] } }],
  });
  const e2 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        empty.fetchImpl,
      ),
    ReaderError,
  );
  assertStringIncludes(e2.message, 'không trả về ảnh nào');
});

Deno.test('Mạng lỗi: quá 90 giây → 504, không kết nối được → 502', async () => {
  const timeout = (async () => {
    throw new DOMException('timeout', 'TimeoutError');
  }) as unknown as typeof fetch;
  const e1 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        timeout,
      ),
    ReaderError,
  );
  assertEquals(e1.status, 504);
  const dead = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  const e2 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        dead,
      ),
    ReaderError,
  );
  assertEquals(e2.status, 502);
  assertStringIncludes(e2.message, 'Không kết nối được nhà cung cấp AI');
});

Deno.test('Định dạng ảnh ngoài danh sách cho phép (GIF): từ chối lưu', async () => {
  const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3, 4]);
  const gif = stubFetch(200, {
    candidates: [{
      content: {
        parts: [{
          inlineData: {
            mimeType: 'image/gif',
            data: btoa(String.fromCharCode(...GIF)),
          },
        }],
      },
    }],
  });
  const e1 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        gif.fetchImpl,
      ),
    ReaderError,
  );
  assertStringIncludes(e1.message, 'ngoài danh sách được phép lưu trữ');
});

Deno.test('Ảnh kết quả vượt trần lưu trữ 12 MiB: từ chối lưu, không tự cắt', async () => {
  // 32KB ảnh PNG thật (có chữ ký) + đệm 'A' đẩy tổng bytes giải mã vượt 12 MiB.
  const bigB64 = btoa(String.fromCharCode(...PNG)) +
    'A'.repeat(16 * 1024 * 1024);
  const big = stubFetch(200, {
    candidates: [{
      content: {
        parts: [{ inlineData: { mimeType: 'image/png', data: bigB64 } }],
      },
    }],
  });
  const e1 = await assertRejects(
    () =>
      callGeminiImage(
        'K',
        'm',
        'tao_moi',
        'x',
        '16:9',
        0,
        [],
        undefined,
        false,
        big.fetchImpl,
      ),
    ReaderError,
  );
  assertStringIncludes(e1.message, 'vượt giới hạn lưu trữ 12 MiB');
});
