// Contract tests: auto sync must never mutate the visible Vexere tab or interrupt manual selection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const content = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const reader = await readFile(new URL('../reader.js', import.meta.url), 'utf8');
const queue = await readFile(new URL('../queue.js', import.meta.url), 'utf8');

assert.match(content, /function hasActiveTextSelection\\(\\)/);
assert.match(content, /if \\(hasActiveTextSelection\\(\\)\\) return problem\\('manual_selection'/);
assert.match(content, /if \\(pageDate\\(\\) !== dich\\) return problem\\('passive_not_ready'/);
assert.match(content, /if \\(!allRoutesShown\\(\\) && !\\(control && isAll\\(control\\)\\)\\)/);
assert.match(content, /async function readAllPages\\(options = \\{\\}\\)/);
assert.match(content, /if \\(options\\?\\.passive === true\\)/);
assert.match(content, /Tự động bỏ qua lịch nhiều trang/);
assert.match(content, /state\\.loadMore \\|\\| state\\.next/);
assert.match(reader, /const passive = options\\?\\.passive === true/);
assert.match(reader, /if \\(!passive && res\\?\\.error === 'date_url'/);
assert.match(reader, /Tự động bỏ qua tab Vexere đang bị trình duyệt tạm ngừng/);
assert.match(queue, /readTab\\(tab, ngay, \\{ passive: true \\}\\)/);

console.log('PASS: automatic Vexere reads are passive and preserve Ctrl+A/C/V selection.');
