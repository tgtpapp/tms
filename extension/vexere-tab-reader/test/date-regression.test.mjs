// Behavioral regression tests for VeXeRe page date resolution.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const match = source.match(/function resolvePageDate\([\s\S]*?\n  \}/);
assert.ok(match, 'phải có resolvePageDate()');

const resolvePageDate = vm.runInNewContext(`(${match[0]})`, { URLSearchParams });

// 1. No input: read visible date block.
assert.equal(resolvePageDate(undefined, '15/12/2026', '', ''), '2026-12-15');
// 2. Empty date input must not block a valid visible date block.
assert.equal(resolvePageDate('', '15/12/2026', '', ''), '2026-12-15');
// 3. A valid input date takes precedence.
assert.equal(resolvePageDate('2026-12-16', '15/12/2026', '', ''), '2026-12-16');
// 4. With no DOM date, fall back to existing URL date parameters.
assert.equal(resolvePageDate(undefined, undefined, '?ngay=17%2F12%2F2026', ''), '2026-12-17');
assert.equal(resolvePageDate('', '', '', '#date=2026-12-18'), '2026-12-18');

console.log('Đạt 5/5 kiểm tra hành vi hồi quy nhận diện ngày VeXeRe');
