import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canDispatchOpenCodeModule,
  defaultOpenCodePrompt,
  OPENCODE_DISPATCH_MODULES,
  OPENCODE_MODULE_PROMPTS,
  SUPER_ADMIN_MODULE_IDS,
  TMS_MODULE_IDS,
} from '../../src/lib/opencodeTaskPrompts.ts';

const ALL_MODULES = [...TMS_MODULE_IDS, ...SUPER_ADMIN_MODULE_IDS];

test('danh mục có đủ 10 module TMS (M01–M10) và 10 module Super Admin (SA01–SA10)', () => {
  assert.equal(TMS_MODULE_IDS.length, 10);
  assert.equal(SUPER_ADMIN_MODULE_IDS.length, 10);
  for (const id of ALL_MODULES) assert.ok(OPENCODE_MODULE_PROMPTS[id], `missing prompt for ${id}`);
});

test('mỗi prompt có nhãn đúng mã module và nội dung giao việc đủ độ dài', () => {
  for (const id of ALL_MODULES) {
    const { label, prompt } = OPENCODE_MODULE_PROMPTS[id];
    assert.ok(label.startsWith(id + ' '), `label of ${id} must start with its own code`);
    assert.ok(prompt.length >= 40 && prompt.length <= 12000, `prompt length of ${id} out of range`);
    assert.ok(prompt.includes(`Chỉ sửa ${id}`), `prompt of ${id} must restrict scope to ${id}`);
  }
});

test('chỉ SA05 được giao trực tiếp; mọi module khác chỉ sao chép prompt', () => {
  assert.deepEqual([...OPENCODE_DISPATCH_MODULES], ['SA05']);
  assert.equal(canDispatchOpenCodeModule('SA05'), true);
  for (const id of ALL_MODULES.filter((id) => id !== 'SA05')) {
    assert.equal(canDispatchOpenCodeModule(id), false, `${id} must not be dispatchable`);
  }
  for (const bad of ['sa05', 'SA5', ' SA05', '', 'SA05 ']) {
    assert.equal(canDispatchOpenCodeModule(bad), false, `"${bad}" must not be dispatchable`);
  }
});

test('prompt mặc định của một module là đúng prompt của module đó (không lẫn module)', () => {
  assert.equal(defaultOpenCodePrompt('SA05'), OPENCODE_MODULE_PROMPTS.SA05.prompt);
  assert.notEqual(defaultOpenCodePrompt('M01'), defaultOpenCodePrompt('SA05'));
  assert.ok(defaultOpenCodePrompt('SA05').includes('SA05'));
});

test('prompt không chứa marker điều khiển workflow hoặc secret', () => {
  for (const id of ALL_MODULES) {
    const { prompt } = OPENCODE_MODULE_PROMPTS[id];
    assert.ok(!prompt.includes('<!--'), `${id} must not embed HTML comment markers`);
    assert.ok(!/ghp_|github_pat_|sk_[A-Za-z0-9]{8}/.test(prompt), `${id} must not embed tokens`);
  }
});
