import { test } from 'node:test';
import assert from 'node:assert/strict';

// Node test không có localStorage/document: getExperienceMode phải trả mặc định qua nhánh catch.
// setExperienceMode/initExperienceMode cần DOM nên chỉ kiểm tra mặc định ở đây.
const { getExperienceMode } = await import('../../src/lib/experience.ts');

test('experience: Premium Enterprise là mặc định khi chưa có lựa chọn', () => {
  assert.equal(getExperienceMode(), 'premium');
});
