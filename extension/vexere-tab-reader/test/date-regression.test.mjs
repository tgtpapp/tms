// Behavioral regression tests for VeXeRe page date resolution.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const toIsoMatch = source.match(/function toIso\(s\)\s*\{[\s\S]*?\n  \}/);
const resolverMatch = source.match(/function resolvePageDate\([\s\S]*?\n  \}/);
assert.ok(toIsoMatch, 'phải có toIso()');
assert.ok(resolverMatch, 'phải có resolvePageDate()');

// Execute the actual production helpers together, preserving their dependency.
const context = { URLSearchParams };
vm.runInNewContext(`${toIsoMatch[0]}\n${resolverMatch[0]}`, context);
const resolvePageDate = context.resolvePageDate;

// 1. No input: read visible date block.
assert.equal(resolvePageDate(undefined, '15/12/2026', '', ''), '2026-12-15');
// 2. Empty date input must not block a valid visible date block.
assert.equal(resolvePageDate('', '15/12/2026', '', ''), '2026-12-15');
// 3. A valid input date takes precedence.
assert.equal(resolvePageDate('2026-12-16', '15/12/2026', '', ''), '2026-12-16');
// 4. Invalid input must continue to URL fallback.
assert.equal(resolvePageDate('invalid', '', '?ngay=17%2F12%2F2026', ''), '2026-12-17');
// 5. With no DOM date, fall back to hash date parameters.
assert.equal(resolvePageDate('', '', '', '#date=2026-12-18'), '2026-12-18');

console.log('Đạt 5/5 kiểm tra hành vi hồi quy nhận diện ngày VeXeRe');
