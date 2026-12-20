// Phase 02.5 — kiểm thử phần hiển thị kết quả nhiệm vụ, phân loại lỗi Worker và tổng hợp.
//
// Ba nhóm lỗi hệ thống mà bộ test này khoá lại:
//   (1) nhiệm vụ xong mà giao diện không hiển thị được kết quả ⇒ không gọi là "báo cáo kết quả";
//   (2) lỗi Worker (hết quota Gemini, chưa kết nối API Key, nhiệm vụ chờ thử lại, thiếu quyền)
//       bị gộp thành một câu "non-2xx status code" ⇒ người vận hành không biết xử lý gì;
//   (3) bảng điều khiển tổng hợp phải tính từ dữ liệu thật, không nhẩm số.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_RESULT_MAX_CHARS, capabilitiesChanged, classifyWorkerFailure, deciderLabel, describeRetry,
  formatTaskResult, planCapabilityOptions, validateNewAgentForm,
  summarizeAgents, summarizeTasks,
  type AiAgent, type AiTask,
} from '../../src/lib/aiWorkforceLogic.ts';

// ------------------------------------------------------------------ formatTaskResult

test('kết quả rỗng ⇒ kind none, không bịa nội dung', () => {
  for (const v of [null, undefined, '', '   ', {} as unknown]) {
    const r = formatTaskResult(v);
    // object rỗng là JSON thật nên hiển thị {} — chỉ null/undefined/chuỗi rỗng là none
    if (v && typeof v === 'object') {
      assert.equal(r.kind, 'json');
    } else {
      assert.equal(r.kind, 'none');
    }
    assert.equal(r.truncated, false);
  }
});

test('payload Worker có trường reply ⇒ hiển thị reply, kèm meta có thật', () => {
  const r = formatTaskResult({
    reply: 'Ngày mai có 2 chuyến thiếu lái xe.',
    model: 'gemini',
    active_model: 'gemini-3.5-flash-lite',
    configured_model: 'gemini-3.8-flash',
    provider: 'gemini:gemini-3.5-flash-lite',
    fallback_attempts: 1,
    fallback_reason: 'provider_error_429',
    execution_mode: 'read_only_assistance',
    execution_started_at: '2026-12-17T00:59:58.000Z',
    execution_duration_ms: 2000,
    generated_at: '2026-12-17T01:00:00.000Z',
    note: 'Kết quả được tạo từ dữ liệu đọc được theo quyền đã xác minh.',
  });
  assert.equal(r.kind, 'text');
  assert.equal(r.text, 'Ngày mai có 2 chuyến thiếu lái xe.');
  assert.equal(r.meta.model, 'gemini-3.5-flash-lite');
  assert.equal(r.meta.configuredModel, 'gemini-3.8-flash');
  assert.equal(r.meta.fallbackAttempts, 1);
  assert.equal(r.meta.fallbackReason, 'provider_error_429');
  assert.equal(r.meta.provider, 'gemini:gemini-3.5-flash-lite');
  assert.equal(r.meta.startedAt, '2026-12-17T00:59:58.000Z');
  assert.equal(r.meta.durationMs, 2000);
  assert.equal(r.meta.mode, 'read_only_assistance');
  assert.equal(r.meta.generatedAt, '2026-12-17T01:00:00.000Z');
  assert.match(r.meta.note ?? '', /dữ liệu đọc được/);
});

test('kết quả cũ: model thật được đọc từ provider khi chưa có active_model', () => {
  const r = formatTaskResult({
    reply: 'Đã phân tích xong.',
    model: 'gemini',
    provider: 'gemini:gemini-3.5-flash-lite',
  });
  assert.equal(r.meta.model, 'gemini-3.5-flash-lite');
});

test('payload không có reply ⇒ hiển thị JSON thô, không mất dữ liệu', () => {
  const r = formatTaskResult({ so_chuyen: 12, thieu_lai: 2 });
  assert.equal(r.kind, 'json');
  assert.match(r.text, /"so_chuyen": 12/);
  assert.match(r.text, /"thieu_lai": 2/);
});

test('kết quả chuỗi thuần cũng hiển thị được', () => {
  const r = formatTaskResult('Đã đối soát xong.');
  assert.equal(r.kind, 'text');
  assert.equal(r.text, 'Đã đối soát xong.');
});

test('kết quả dài bị cắt ở TASK_RESULT_MAX_CHARS và báo rõ truncated', () => {
  const long = 'a'.repeat(TASK_RESULT_MAX_CHARS + 500);
  const r = formatTaskResult(long);
  assert.equal(r.truncated, true);
  assert.equal(r.text.length, TASK_RESULT_MAX_CHARS + 1); // +1 ký tự đánh dấu cắt
  assert.ok(r.text.endsWith('…'));
  const short = formatTaskResult('b'.repeat(TASK_RESULT_MAX_CHARS));
  assert.equal(short.truncated, false);
});

// ------------------------------------------------------------------ classifyWorkerFailure

test('Worker 409 not_claimed: phân biệt từng lý do, không dùng câu chung chung', () => {
  const cases: Array<[string, RegExp]> = [
    ['retry_later', /thử lại/],
    ['already_claimed', /Worker khác/],
    ['terminal', /đã kết thúc/],
    ['max_attempts', /hết số lần thử/],
    ['agent_inactive', /thu hồi quyền/],
    ['not_found', /Không tìm thấy nhiệm vụ/],
  ];
  for (const [reason, pattern] of cases) {
    const r = classifyWorkerFailure({ status: 409, name: 'FunctionsHttpError', body: { ok: false, state: 'not_claimed', reason } });
    assert.equal(r.code, 'invalid', reason);
    assert.match(r.message, pattern, reason);
    assert.doesNotMatch(r.message, /non-2xx/i, reason);
  }
});

test('thân lỗi { error } của Worker được dùng nguyên văn, mã lỗi theo HTTP status', () => {
  const denied = classifyWorkerFailure({ status: 403, body: { ok: false, error: 'Không có quyền thực thi nhiệm vụ AI.' } });
  assert.equal(denied.code, 'denied');
  assert.equal(denied.message, 'Không có quyền thực thi nhiệm vụ AI.');

  const invalid = classifyWorkerFailure({ status: 400, body: { ok: false, error: 'Mã nhiệm vụ không hợp lệ.' } });
  assert.equal(invalid.code, 'invalid');

  const quota = classifyWorkerFailure({ status: 503, body: { ok: false, error: 'Nhà xe chưa kết nối Gemini API Key riêng.' } });
  assert.equal(quota.code, 'unknown');
  assert.match(quota.message, /chưa kết nối Gemini/);
});

test('hết quota / lỗi tạm thời của Provider: thông điệp gốc của Worker được giữ', () => {
  const r = classifyWorkerFailure({ status: 503, body: { ok: false, error: 'Gemini đang quá tải (429). Nhiệm vụ sẽ được thử lại.' } });
  assert.match(r.message, /quá tải|thử lại/);
  assert.doesNotMatch(r.message, /non-2xx/i);
});

test('lỗi mạng khi gọi Worker ⇒ network với hướng dẫn thử lại', () => {
  const r = classifyWorkerFailure({ name: 'FunctionsFetchError', message: 'Failed to fetch' });
  assert.equal(r.code, 'network');
  assert.match(r.message, /mạng|thử lại/);
});

test('lỗi không rõ ⇒ unknown, giữ thông điệp gốc để soát lỗi', () => {
  const r = classifyWorkerFailure({ name: 'FunctionsRelayError', message: 'Relay error' });
  assert.equal(r.code, 'unknown');
  assert.equal(r.message, 'Relay error');
  const empty = classifyWorkerFailure({});
  assert.equal(empty.code, 'unknown');
  assert.match(empty.message, /Worker/);
});

// ------------------------------------------------------------------ describeRetry

test('describeRetry chỉ hiện khi retry_after còn ở tương lai', () => {
  const now = new Date('2026-12-17T02:00:00Z');
  assert.equal(describeRetry(null, now), null);
  assert.equal(describeRetry('2026-12-17T01:59:00Z', now), null);
  assert.equal(describeRetry('rác không phải ngày', now), null);
  const future = describeRetry('2026-12-17T02:05:00Z', now);
  assert.ok(future);
  assert.match(future, /Chờ thử lại lúc/);
});

// ------------------------------------------------------------------ Tổng hợp bảng điều khiển

const agent = (status: AiAgent['status'], i: number): AiAgent => ({
  id: `a-${i}`, code: `agent-${i}`, name: `Agent ${i}`, role: 'AI điều hành vận tải',
  expertise: [], description: null, status, scope: [], created_at: '2026-12-17T00:00:00Z',
});

test('summarizeAgents đếm đúng theo từng trạng thái', () => {
  const n = summarizeAgents([
    agent('hoat_dong', 1), agent('hoat_dong', 2), agent('tam_dung', 3),
    agent('nhap', 4), agent('thu_hoi', 5),
  ]);
  assert.deepEqual(n, { total: 5, hoat_dong: 2, tam_dung: 1, nhap: 1, thu_hoi: 1 });
  assert.deepEqual(summarizeAgents([]), { total: 0, hoat_dong: 0, tam_dung: 0, nhap: 0, thu_hoi: 0 });
});

const task = (status: AiTask['status'], i: number, retryAfter?: string | null): AiTask => ({
  id: `t-${i}`, agent_id: 'a-1', title: `Nhiệm vụ ${i}`, status, progress: 0,
  result: null, error: null, created_at: '2026-12-17T00:00:00Z', finished_at: null,
  retry_after: retryAfter ?? null,
});

test('summarizeTasks đếm đúng trạng thái và riêng mục đang chờ thử lại', () => {
  const now = new Date('2026-12-17T02:00:00Z');
  const n = summarizeTasks([
    task('cho_giao', 1, '2026-12-17T02:05:00Z'), // chờ thử lại
    task('cho_giao', 2, '2026-12-17T01:00:00Z'), // đã hết giờ chờ — không tính chờ thử lại
    task('dang_chay', 3),
    task('xong', 4),
    task('loi', 5),
    task('huy', 6),
    task('cho_duyet', 7),
  ], now);
  assert.equal(n.total, 7);
  assert.equal(n.cho_giao, 2);
  assert.equal(n.dang_chay, 1);
  assert.equal(n.xong, 1);
  assert.equal(n.loi, 1);
  assert.equal(n.huy, 1);
  assert.equal(n.cho_duyet, 1);
  assert.equal(n.cho_thu_lai, 1);
});

test('summarizeTasks không bao giờ lệch tổng (đầu vào = tổng các trạng thái)', () => {
  const now = new Date('2026-12-17T02:00:00Z');
  const tasks = [task('cho_giao', 1), task('dang_chay', 2), task('xong', 3), task('loi', 4)];
  const n = summarizeTasks(tasks, now);
  assert.equal(n.cho_giao + n.dang_chay + n.xong + n.loi + n.huy + n.cho_duyet, tasks.length);
});

// ------------------------------------------------------------------ Hồi quy: giao diện nối đúng với lớp dữ liệu

test('runTask phải đọc thân phản hồi lỗi của Worker, không dừng ở câu "non-2xx"', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/lib/aiWorkforce.ts', 'utf8');
  assert.ok(src.includes('workerInvokeFailure'), 'runTask dùng hàm đọc thân lỗi Worker');
  assert.ok(src.includes('ctx.json()'), 'phải đọc JSON thân phản hồi lỗi');
  assert.ok(src.includes('classifyWorkerFailure'), 'phải phân loại bằng classifyWorkerFailure');
});

test('màn hình hiển thị kết quả nhiệm vụ và nút thu hồi quyền đều đi qua backend thật', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/screens/AICommandCenter.tsx', 'utf8');
  assert.ok(src.includes('<TaskResultBlock result={t.result} />'), 'bảng nhiệm vụ hiển thị kết quả');
  assert.ok(src.includes('revokeAgent'), 'nút thu hồi quyền gọi RPC backend');
  assert.ok(src.includes('restoreAgent'), 'nút khôi phục gọi RPC backend');
  assert.match(src, /canAttempt\(can, 'manage'\)\.allowed && a\.status !== 'thu_hoi'/, 'chỉ người có quyền quản lý mới thấy thu hồi quyền');
});

// A8 (follow-up Phase 02.5): tab Phê duyệt từng để lộ uuid thô của người quyết định.
test('deciderLabel: ưu tiên tên thật, tuyệt đối không trả về uuid thô', () => {
  const uuid = '3f6a1a2c-9d44-4a1e-8b2f-1234567890ab';
  assert.equal(deciderLabel('Nguyễn Văn An', uuid), 'Nguyễn Văn An');
  assert.equal(deciderLabel('', uuid), 'Người dùng 3f6a1a2c', 'tên rỗng → mã rút gọn 8 ký tự');
  assert.equal(deciderLabel(undefined, uuid), 'Người dùng 3f6a1a2c');
  assert.equal(deciderLabel(null, uuid), 'Người dùng 3f6a1a2c');
  assert.equal(deciderLabel('X', null), '', 'không có id → không hiển thị gì');
  const fallback = deciderLabel(undefined, uuid);
  assert.ok(!fallback.includes(uuid), 'không được để uuid nguyên bản ra màn hình');
  assert.ok(fallback.length <= 20, 'nhãn ngắn gọn');
});

test('tab Phê duyệt hiển thị tên người quyết định, không hiển thị uuid thô', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/screens/AICommandCenter.tsx', 'utf8');
  assert.ok(src.includes('deciderLabel(deciderNames.get(a.decided_by), a.decided_by)'), 'dòng quyết định đi qua deciderLabel');
  assert.ok(!src.includes('bởi ${a.decided_by}'), 'không còn nhúng uuid thô vào chỗ hiển thị tên');
});

// ------------------------------------------------------------------ Chờ thử lại: nói đúng sự thật
// Worker đòi phiên đăng nhập người vận hành nên KHÔNG có bộ chạy tự động; lời nhắn phải hướng
// dẫn người dùng bấm Chạy thay vì hứa "hàng đợi tự chạy lại".

test('describeRetry nói rõ phải bấm Chạy, không hứa tự chạy', () => {
  const now = new Date('2026-12-17T02:00:00Z');
  const note = describeRetry('2026-12-17T02:05:00Z', now) ?? '';
  assert.match(note, /bấm Chạy/);
});

test('classifyWorkerFailure: lý do retry_later không hứa tự động chạy lại', () => {
  const r = classifyWorkerFailure({ status: 409, body: { state: 'not_claimed', reason: 'retry_later' } });
  assert.match(r.message, /bấm Chạy/);
  assert.ok(!/tự chạy lại/i.test(r.message));
});

// ------------------------------------------------------------------ Đổi nghiệp vụ nhân viên AI
// Backend chỉ nhận nghiệp vụ trong danh mục vị trí và chỉ khi người thao tác có mã quyền tương ứng;
// giao diện phải hiện đúng ràng buộc đó trước khi lưu (không để bấm rồi bị từ chối).

test('planCapabilityOptions chỉ hiện nghiệp vụ thuộc vị trí, đánh dấu quyền thiếu', () => {
  const catalog = [
    { code: 'trip.read', name: 'Xem lịch chạy', permission_code: 'trip.view', chi_doc: true },
    { code: 'dispatch.assign', name: 'Điều phối xe', permission_code: 'trip.edit', chi_doc: false },
    { code: 'cash.read', name: 'Xem sổ quỹ', permission_code: 'report.view', chi_doc: true },
  ];
  const options = planCapabilityOptions(
    catalog,
    ['dispatch.assign', 'trip.read'],
    ['trip.read'],
    (code) => code === 'trip.view',
  );
  assert.deepEqual(options.map((o) => o.code), ['trip.read', 'dispatch.assign']);
  assert.equal(options[0].checked, true);
  assert.equal(options[0].allowed, true);
  assert.equal(options[1].checked, false);
  assert.equal(options[1].allowed, false);
  assert.match(options[1].reason ?? '', /trip\.edit/);
});

test('capabilitiesChanged so sánh theo tập hợp, bỏ trùng và đổi thứ tự', () => {
  assert.equal(capabilitiesChanged(['trip.read', 'cash.read'], ['cash.read', 'trip.read']), false);
  assert.equal(capabilitiesChanged(['trip.read', 'trip.read'], ['trip.read']), false);
  assert.equal(capabilitiesChanged(['trip.read'], ['trip.read', 'cash.read']), true);
  assert.equal(capabilitiesChanged([], ['trip.read']), true);
});

// ------------------------------------------------------------------ Tạo nhân viên AI
// Ràng buộc phải khớp backend ai_agent_create; kiểm ở client để báo lỗi ngay, backend vẫn kiểm lại.

test('validateNewAgentForm: mã sai định dạng, tên rỗng, thiếu vị trí đều bị chặn', () => {
  const templates = ['dieu_hanh_van_tai', 'nhan_su'];
  const base = { code: 'dieu_hanh_a1', name: 'Điều hành A1', template: 'dieu_hanh_van_tai', description: '' };
  assert.equal(validateNewAgentForm(base, templates).ok, true);

  const badCode = validateNewAgentForm({ ...base, code: 'MÃ SAI' }, templates);
  assert.equal(badCode.ok, false);
  assert.equal(!badCode.ok && badCode.field, 'code');

  const tooShort = validateNewAgentForm({ ...base, code: 'a' }, templates);
  assert.equal(!tooShort.ok && tooShort.field, 'code');

  const emptyName = validateNewAgentForm({ ...base, name: '   ' }, templates);
  assert.equal(!emptyName.ok && emptyName.field, 'name');

  const missingTemplate = validateNewAgentForm({ ...base, template: '' }, templates);
  assert.equal(!missingTemplate.ok && missingTemplate.field, 'template');

  const foreignTemplate = validateNewAgentForm({ ...base, template: 'khong_co' }, templates);
  assert.equal(!foreignTemplate.ok && foreignTemplate.field, 'template');
});
