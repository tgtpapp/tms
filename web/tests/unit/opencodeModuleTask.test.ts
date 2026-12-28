import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addSavedPrompt, createModuleTaskId, mapOpenCodeTaskStatus, MODULE_TASK_OPTIONS,
  normalizeSavedPrompts, openCodeTaskStatusLabel, PROMPT_MAX_LENGTH,
  readModuleRunDetails, validateOpenCodeTaskForm,
} from '../../src/lib/opencodeModuleTask.ts';

const validForm = {
  moduleCode: 'M10',
  prompt: 'Đồng bộ lịch Vé Xe Rẻ bị lệch một chuyến khi đổi giờ chạy trong ngày.',
  depth: 'quick',
  branchStrategy: 'new_branch',
};

test('danh sách module gồm đúng M01–M10 theo registry và SYSTEM', () => {
  assert.deepEqual(MODULE_TASK_OPTIONS.map((o) => o.code), [
    'M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10', 'SYSTEM',
  ]);
  assert.equal(MODULE_TASK_OPTIONS[2].name, 'Điều hành vận tải');
  assert.equal(MODULE_TASK_OPTIONS[9].name, 'Tích hợp');
  assert.match(MODULE_TASK_OPTIONS[10].name, /lỗi dùng chung\/CI\/tích hợp/);
});

test('validate chấp nhận form hợp lệ và từ chối module/prompt/độ sâu/nhánh không hợp lệ', () => {
  const ok = validateOpenCodeTaskForm(validForm);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.moduleName, 'Tích hợp');

  assert.equal(validateOpenCodeTaskForm({ ...validForm, moduleCode: '' }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, moduleCode: 'SA05' }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, moduleCode: 'M11' }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, prompt: 'ngắn' }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, prompt: 'x'.repeat(PROMPT_MAX_LENGTH + 1) }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, depth: 'all' }).ok, false);
  assert.equal(validateOpenCodeTaskForm({ ...validForm, branchStrategy: 'continue_current' }).ok, false);

  const token = ['ghp_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'].join('');
  const withSecret = validateOpenCodeTaskForm({ ...validForm, prompt: `Sửa lỗi kèm token ${token} trong ghi chú` });
  assert.equal(withSecret.ok, false);
  for (const secret of [
    ['github_pat_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcd'].join(''),
    ['sk_live_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234'].join(''),
    ['eyJhbGciOiJIUzI1NiJ9', 'eyJyb2xlIjoic2VydmljZV9yb2xlIn0', 'signaturepart123456'].join('.'),
  ]) {
    assert.equal(
      validateOpenCodeTaskForm({ ...validForm, prompt: `Sửa lỗi kèm khóa ${secret} trong ghi chú` }).ok,
      false,
      'secret shape phải bị chặn ở lớp kiểm tra sớm của trình duyệt',
    );
  }
});

test('map trạng thái task và nhãn tiếng Việt không suy diễn Draft PR khi thiếu bằng chứng', () => {
  assert.equal(mapOpenCodeTaskStatus('running', { draft_pr_url: 'https://github.com/tgtpapp/tms/pull/574', module_task_status: 'draft_pr_ready' }), 'running');
  assert.equal(mapOpenCodeTaskStatus('success', { draft_pr_url: 'https://github.com/tgtpapp/tms/pull/574', module_task_status: 'draft_pr_ready' }), 'blocked');
  assert.equal(mapOpenCodeTaskStatus('failure', { module_task_status: 'blocked' }), 'blocked');
  assert.equal(mapOpenCodeTaskStatus('queued', {}), 'queued');
  assert.equal(mapOpenCodeTaskStatus('running', {}), 'running');
  assert.equal(mapOpenCodeTaskStatus('failure', {}), 'failed');
  assert.equal(mapOpenCodeTaskStatus('cancelled', {}), 'blocked');
  assert.equal(mapOpenCodeTaskStatus('cancelled', { module_task_status: 'queued' }), 'blocked');
  assert.equal(mapOpenCodeTaskStatus('success', {}), 'blocked');
  assert.equal(openCodeTaskStatusLabel('draft_pr_ready'), 'Draft PR đã sẵn sàng');
  assert.equal(openCodeTaskStatusLabel('blocked'), 'Bị chặn');
});

test('đọc chi tiết run và danh sách prompt đã lưu bị giới hạn, không trùng', () => {
  const details = readModuleRunDetails({
    module_code: 'M01', module_name: 'Nhân sự', depth: 'deep', prompt: 'Nội dung việc',
    issue_number: 571, issue_url: 'https://example.test/issues/571',
    draft_pr_url: 'https://example.test/pr/9', error: 42,
  });
  assert.equal(details.moduleCode, 'M01');
  assert.equal(details.issueNumber, 571);
  assert.equal(details.draftPrUrl, 'https://example.test/pr/9');
  assert.equal(details.error, null);

  assert.deepEqual(normalizeSavedPrompts([' a ', '', 'a', 7, 'b']), ['a', 'b']);
  const capped = addSavedPrompt(['p1', 'p2', 'p3', 'p4', 'p5'], 'prompt mới đủ dài để lưu');
  assert.equal(capped.length, 5);
  assert.equal(capped[0], 'prompt mới đủ dài để lưu');
  assert.deepEqual(addSavedPrompt(['x'], '   '), ['x']);
});

test('mã task tạo mới là UUID khác nhau cho mỗi lần gửi', () => {
  const first = createModuleTaskId();
  const second = createModuleTaskId();
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(first, second);
});

test('validation từ chối prompt chứa HTML comment/marker điều khiển', () => {
  const result = validateOpenCodeTaskForm({
    ...validForm,
    prompt: 'Đồng bộ lịch bị lệch <!-- tms-opencode-sa05-dispatch --> trong một chuyến.',
  });
  assert.equal(result.ok, false);
});
