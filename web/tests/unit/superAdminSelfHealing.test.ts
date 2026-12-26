import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const screenPath = new URL('../../src/screens/SuperAdminSelfHealing.tsx', import.meta.url);
const source = readFileSync(screenPath, 'utf8');

test('SA05 prompt library defines every TMS and Super Admin module', () => {
  assert.match(source, /export const MODULE_PROMPTS/);
  assert.match(source, /Thư viện prompt theo module/);
  assert.match(source, /data-testid="sa05-module-prompt-library"/);
  assert.match(source, /TMS tenant \(M01–M10\)/);
  assert.match(source, /Super Admin \(SA01–SA10\)/);
  for (const code of [
    'M01','M02','M03','M04','M05','M06','M07','M08','M09','M10',
    'SA01','SA02','SA03','SA04','SA05','SA06','SA07','SA08','SA09','SA10',
  ]) {
    assert.ok(source.includes(`code:'${code}'`), `missing prompt for ${code}`);
  }
  assert.match(source, /Sao chép prompt/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /Chưa sao chép tự động được/);
});

test('SA05 does not fake prompt dispatch and bounds the prompt editor', () => {
  assert.match(source, /Chưa giao được từ khung prompt/);
  assert.match(source, /disabled title=/);
  assert.match(source, /không nhận nội dung prompt hay mã module/);
  assert.match(source, /không giả lập đã gửi/);
  assert.match(source, /55vh/);
  assert.match(source, /overflowY:'auto'/);
  assert.match(source, /platform_self_heal_run_now/);
  assert.match(source, /Quét nhanh mã nguồn/);
  assert.match(source, /Dừng khẩn cấp/);
});
