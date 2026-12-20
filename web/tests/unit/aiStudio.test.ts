// AI Studio (Nano Banana) — kiểm thử thuần không gọi mạng:
//   (1) prompt guardrail: tạo mới CHỈ nền (không xe/chữ/logo), chỉnh sửa giữ nguyên nhận diện xe;
//   (2) đọc ảnh trong phản hồi Gemini (cả inlineData lẫn inline_data), báo đúng finish reason;
//   (3) ánh xạ lỗi nhà cung cấp (quota, khóa sai, model hết, quá tải) thành câu chữ rõ;
//   (4) chuẩn hóa phản hồi ở giao diện: thiếu ảnh thật → lỗi, không dựng giao diện giả.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudioPrompt,
  callGeminiImage,
  cloudflareSizeFor,
  extractGeminiImage,
  geminiFinishReason,
  isStudioAspect,
  isHex,
  mapProviderError,
  normalizeStudioPrompt,
  readCappedText,
  MAX_PROMPT_LEN,
} from '../../../supabase/functions/_shared/studio_logic.ts';
import {
  ASPECT_LABEL,
  ensurePngName,
  STUDIO_ASPECT_OPTIONS,
  defaultSaveCategory,
  studioPromptSuggestions as uiSuggestions,
  normalizeCreateResponse,
  studioBytesLabel,
  studioDataUrl,
  studioFileName,
  studioStatusLabel,
  studioAccess,
} from '../../src/lib/aiStudioLogic.ts';

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');

test('normalizeStudioPrompt: gọn khoảng trắng, chặn rỗng, giới hạn độ dài', () => {
  const ok = normalizeStudioPrompt('  nền   xanh    đẳng cấp  ');
  assert.ok(ok.ok && ok.prompt === 'nền xanh đẳng cấp');
  assert.equal(normalizeStudioPrompt('   ').ok, false);
  assert.equal(normalizeStudioPrompt(42).ok, false);
  const long = normalizeStudioPrompt('a'.repeat(MAX_PROMPT_LEN + 100));
  assert.ok(long.ok && long.prompt.length === MAX_PROMPT_LEN);
});

test('prompt tạo mới: chỉ nền quảng cáo, cấm vẽ xe/chữ/logo và chèn mô tả người dùng', () => {
  const p = buildStudioPrompt('tao_moi', 'tông xanh dương sang trọng', { name: 'Nhà xe Hoa Phượng', palette: { background: '#0b3d91', accent: '#f5a623', ink: 'không-hex' } });
  for (const from of ['BACKGROUND PLATE', 'Do not draw any bus', 'negative space', 'tông xanh dương sang trọng']) {
    assert.ok(p.includes(from), `thiếu đoạn: ${from}`);
  }
  assert.ok(p.includes('#0b3d91'), 'phải dùng màu hex hợp lệ của bảng màu');
  assert.ok(!p.includes('không-hex'), 'giá trị không phải hex phải bị bỏ qua');
  assert.ok(p.includes('Nhà xe Hoa Phượng'), 'tên nhà xe dùng làm ngữ cảnh');
});

test('prompt chỉnh sửa: bắt buộc giữ nguyên màu sơn, logo, tem, biển số, nhận diện xe', () => {
  const p = buildStudioPrompt('chinh_sua', 'làm sáng ảnh và nền sạch hơn');
  for (const from of ['STRICT IDENTITY PRESERVATION', 'license plate', 'paint color', 'never redraw, restyle, blur, replace or regenerate them', 'làm sáng ảnh và nền sạch hơn']) {
    assert.ok(p.includes(from), `thiếu đoạn: ${from}`);
  }
});

test('extractGeminiImage: đọc cả inlineData (camelCase) và inline_data (snake_case), bỏ tiền tố data URI', () => {
  assert.deepEqual(
    extractGeminiImage({ candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: PNG_B64 } }] } }] }),
    { mime: 'image/png', data: PNG_B64 },
  );
  assert.deepEqual(
    extractGeminiImage({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/jpeg', data: `data:image/jpeg;base64,${PNG_B64}` } }] } }] }),
    { mime: 'image/jpeg', data: PNG_B64 },
  );
  assert.equal(extractGeminiImage({ candidates: [{ content: { parts: [{ text: 'chỉ có chữ' }] } }] }), null);
  assert.equal(extractGeminiImage(null), null);
});

test('geminiFinishReason: ưu tiên blockReason của promptFeedback rồi finishReason', () => {
  assert.equal(geminiFinishReason({ promptFeedback: { blockReason: 'SAFETY' } }), 'SAFETY');
  assert.equal(geminiFinishReason({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] }), 'IMAGE_SAFETY');
  assert.equal(geminiFinishReason({}), '');
});

test('mapProviderError: đúng câu chữ cho từng tình huống nhà cung cấp', () => {
  assert.match(mapProviderError(429, null), /hết hạn mức/i);
  assert.match(mapProviderError(429, null, undefined, 'chinh_sua'), /Cloudflare dự phòng chỉ tạo nền mới, không chỉnh sửa ảnh tham chiếu/);
  assert.match(mapProviderError(429, null, undefined, 'tao_moi'), /nền dự phòng Cloudflare/);
  assert.match(mapProviderError(500, { error: { status: 'RESOURCE_EXHAUSTED' } }), /hết hạn mức/i);
  assert.match(mapProviderError(401, null), /không hợp lệ hoặc đã thu hồi/);
  assert.match(mapProviderError(400, { error: { message: 'API key not valid' } }), /không hợp lệ hoặc đã thu hồi/);
  assert.match(mapProviderError(403, { error: { status: 'PERMISSION_DENIED' } }), /không được phép tạo ảnh/);
  assert.match(mapProviderError(404, null), /không còn khả dụng/);
  assert.match(mapProviderError(503, { error: { status: 'UNAVAILABLE' } }), /quá tải hoặc bảo trì/);
  assert.match(mapProviderError(418, { error: { message: 'weird failure' } }), /trả lỗi 418: weird failure/);
  assert.match(mapProviderError(418, null), /trả lỗi 418/);
});

test('RESOURCE_EXHAUSTED giữ HTTP 429 dù Gemini trả HTTP khác và câu chữ phản ánh đúng chế độ chỉnh sửa', async () => {
  await assert.rejects(
    () => callGeminiImage(
      'test-key', 'test-model', 'chinh_sua', 'giữ nguyên xe', '16:9', 0, [], undefined, false,
      async () => new Response(JSON.stringify({ error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }), { status: 500 }),
    ),
    (error: unknown) => {
      assert.equal((error as { status?: number }).status, 429);
      assert.match((error as Error).message, /không chỉnh sửa ảnh tham chiếu/);
      return true;
    },
  );
});

test('tiện ích tỷ lệ và hex', () => {
  assert.equal(isStudioAspect('1:1'), true);
  assert.equal(isStudioAspect('21:9'), false);
  assert.equal(isHex('#0b3d91'), true);
  assert.equal(isHex('#0b3'), false);
  assert.deepEqual(cloudflareSizeFor('9:16'), { width: '576', height: '1024' });
  assert.deepEqual(cloudflareSizeFor('1:1'), { width: '768', height: '768' });
});

test('normalizeCreateResponse: nhận phản hồi hợp lệ; thiếu ảnh → lỗi, không dựng giao diện giả', () => {
  const valid = normalizeCreateResponse({
    model: 'gemini-3-pro-image',
    creations: [{ id: 'c1', kind: 'tao_moi', aspect: '16:9', prompt: 'nền', mime: 'image/png', image: PNG_B64, bytes: 12, model: 'gemini-3-pro-image', fallbackAttempts: 1, fallbackReason: 'provider_failure_429', savedToLibrary: false }],
    warnings: ['Đã hết 1 phương án'],
  });
  assert.equal(valid.creations.length, 1);
  assert.equal(valid.model, 'gemini-3-pro-image');
  assert.equal(valid.creations[0]?.model, 'gemini-3-pro-image');
  assert.equal(valid.creations[0]?.fallbackAttempts, 1);
  assert.deepEqual(valid.warnings, ['Đã hết 1 phương án']);
  assert.throws(() => normalizeCreateResponse({ creations: [] }), /không trả về ảnh nào/);
  assert.throws(() => normalizeCreateResponse({ creations: [{ id: 'c1' }] }), /không hợp lệ/);
  assert.throws(() => normalizeCreateResponse(null), /không trả về ảnh nào/);
});

test('tiện ích giao diện: data URL, tên tệp, nhãn trạng thái, nhóm lưu mặc định', () => {
  assert.equal(studioDataUrl('image/png', PNG_B64), `data:image/png;base64,${PNG_B64}`);
  assert.equal(studioDataUrl('không-phải-ảnh', PNG_B64), `data:image/png;base64,${PNG_B64}`);
  assert.equal(studioFileName('tao_moi', '2026-12-17T09:30:00Z', 'image/png'), 'ai-studio-tao_moi-20261217-093000.png');
  assert.equal(studioFileName('chinh_sua', '2026-12-17T09:30:00Z', 'image/webp'), 'ai-studio-chinh_sua-20261217-093000.webp');
  assert.equal(ensurePngName('ai-studio-tao_moi-20261217-093000.jpg'), 'ai-studio-tao_moi-20261217-093000.png');
  assert.equal(ensurePngName('anh-nen.webp'), 'anh-nen.png');
  assert.equal(ensurePngName('da-la-png.png'), 'da-la-png.png');
  assert.equal(ensurePngName('   '), 'ai-studio.png');
  assert.equal(ensurePngName(''), 'ai-studio.png');
  assert.equal(studioStatusLabel({ status: 'done', saved_to_library: false }), 'Thành công');
  assert.equal(studioStatusLabel({ status: 'done', saved_to_library: true }), 'Đã lưu vào thư viện');
  assert.equal(studioStatusLabel({ status: 'failed', saved_to_library: false }), 'Thất bại');
  assert.equal(defaultSaveCategory('tao_moi'), 'nhan_dien');
  assert.equal(defaultSaveCategory('chinh_sua'), 'xe');
  assert.match(studioBytesLabel(2048), /2 KB/);
  assert.match(studioBytesLabel(3 * 1024 * 1024), /3\.0 MB/);
  assert.equal(studioBytesLabel(0), '');
  assert.equal(STUDIO_ASPECT_OPTIONS.length, 5);
  assert.equal(ASPECT_LABEL['16:9'].includes('16:9'), true);
});

test('readCappedText: đọc gọn phản hồi nhỏ, chặn phản hồi vượt trần ngay cả khi content-length nói dối', async () => {
  const small = JSON.stringify({ ok: true, data: 'x'.repeat(1000) });
  const smallRes = new Response(small, { headers: { 'content-length': String(small.length) } });
  assert.equal(await readCappedText(smallRes, 64 * 1024), small);

  // Phản hồi streaming lớn hơn trần: dừng đọc và trả rỗng (không cấp phát vượt trần).
  const big = 'y'.repeat(200_000);
  const bigRes = new Response(big, { headers: { 'content-length': '7' } }); // khai báo sai nhỏ hơn thực tế
  assert.equal(await readCappedText(bigRes, 64 * 1024), '');

  // Không có body → rỗng, không lỗi.
  const emptyRes = new Response(null, { headers: { 'content-length': '0' } });
  assert.equal(await readCappedText(emptyRes, 64 * 1024), '');
});

test('gợi ý mô tả: đủ 3 gợi ý cho từng chế độ, chế độ chỉnh sửa nhắc giữ nguyên nhận diện', () => {
  for (const kind of ['tao_moi', 'chinh_sua'] as const) {
    const list = uiSuggestions(kind);
    assert.equal(list.length, 3);
    assert.ok(list.every((x) => x.length > 0 && x === x.trim()));
  }
  assert.ok(uiSuggestions('chinh_sua').some((x) => /màu sơn|biển số|tem/.test(x)));
});

test('studioAccess: AI Studio đòi ai.use để tạo ảnh, settings.view để mở ảnh, settings.edit để lưu thư viện', () => {
  // Chủ nhà xe: đủ cả ba.
  const owner = studioAccess({ hasAiUse: true, hasSettingsView: true, hasSettingsEdit: true });
  assert.deepEqual(owner, { canOpen: true, canGenerate: true, canSaveLibrary: true, blockedReason: '' });

  // Người chỉ được cấp dùng AI (không sửa/xem Cài đặt): mở tab được nhưng báo thiếu quyền xem ảnh.
  const aiOnly = studioAccess({ hasAiUse: true, hasSettingsView: false, hasSettingsEdit: false });
  assert.equal(aiOnly.canOpen, false);
  assert.equal(aiOnly.canGenerate, true);
  assert.equal(aiOnly.canSaveLibrary, false);
  assert.match(aiOnly.blockedReason, /xem Cài đặt/);

  // Người sửa Cài đặt nhưng chưa được cấp dùng AI: KHÔNG được bấm tạo ảnh (Edge Function đòi ai.use).
  const settingsOnly = studioAccess({ hasAiUse: false, hasSettingsView: true, hasSettingsEdit: true });
  assert.equal(settingsOnly.canOpen, false);
  assert.equal(settingsOnly.canGenerate, false);
  assert.equal(settingsOnly.canSaveLibrary, true);
  assert.match(settingsOnly.blockedReason, /AI Workforce: Xem và sử dụng/);

  // Không quyền gì: lý do ưu tiên nhắc cấp quyền AI.
  const none = studioAccess({ hasAiUse: false, hasSettingsView: false, hasSettingsEdit: false });
  assert.equal(none.canOpen, false);
  assert.ok(none.blockedReason.length > 20);
});
