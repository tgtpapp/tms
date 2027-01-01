// Contract tests: auto sync must never mutate the visible Vexere tab or interrupt manual selection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const content = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const reader = await readFile(new URL('../reader.js', import.meta.url), 'utf8');
const queue = await readFile(new URL('../queue.js', import.meta.url), 'utf8');

assert.ok(content.includes('function hasActiveTextSelection()'));
assert.ok(content.includes("if (hasActiveTextSelection()) return problem('manual_selection'"));
assert.ok(content.includes("if (pageDate() !== dich) return problem('passive_not_ready'"));
assert.ok(content.includes('if (!allRoutesShown() && !(control && isAll(control)))'));
assert.ok(content.includes('async function readAllPages(options = {})'));
assert.ok(content.includes('if (options?.passive === true)'));
assert.ok(content.includes('Tự động bỏ qua lịch nhiều trang'));
assert.ok(content.includes('state.loadMore || state.next'));
const prepareStart = content.indexOf('async function prepareVexere');
assert.ok(prepareStart >= 0);
assert.ok(content.indexOf('if (hasActiveTextSelection())', prepareStart) < content.indexOf('if (pageDate() !== dich)', prepareStart),
  'manual selection must be checked before any date/filter changes');
const readAllStart = content.indexOf('async function readAllPages(options = {})');
const readAllEnd = content.lastIndexOf('window.__tmsTabRead =');
const readAll = content.slice(readAllStart, readAllEnd);
assert.ok(readAll.indexOf('if (hasActiveTextSelection())') < readAll.indexOf('state.loadMore.click()'),
  'manual selection must be checked before pagination clicks');
assert.ok(reader.includes('const passive = options?.passive === true'));
assert.ok(reader.includes('async function pageHasTextSelection(tabId)'));
assert.ok(reader.indexOf('if (await pageHasTextSelection(t.id))') < reader.indexOf('await chrome.tabs.update(t.id'),
  'date URL fallback must check selection before navigating the tab');
assert.ok(reader.includes("if (!passive && res?.error === 'date_url'"));
assert.ok(reader.includes('Tự động bỏ qua tab Vexere đang bị trình duyệt tạm ngừng'));
assert.ok(queue.includes('readTab(tab, ngay, { passive: true })'));

console.log('PASS: automatic Vexere reads are passive and preserve Ctrl+A/C/V selection.');
