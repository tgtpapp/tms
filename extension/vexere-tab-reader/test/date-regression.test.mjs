// Behavioral regression tests for VeXeRe page date resolution.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const toIsoMatch = source.match(/function toIso\(s\)\s*\{[\s\S]*?\n  \}/);
const resolverMatch = source.match(/function resolvePageDate\([\s\S]*?\n  \}/);
const setTodayMatch = source.match(/async function setToday\(iso\)\s*\{[\s\S]*?\n  \}/);
assert.ok(toIsoMatch, 'phải có toIso()');
assert.ok(resolverMatch, 'phải có resolvePageDate()');
assert.ok(setTodayMatch, 'phải có setToday()');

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

// A wrong Today button must fall through to the requested value in the input.
{
  const target = '2026-12-16';
  let shownDate = '2026-12-15';
  let todayClicked = false;
  const input = { type: 'text', value: '15/12/2026', dispatchEvent() {} };
  const context = {
    todayIso: () => target,
    findExact: () => ({ click: () => { todayClicked = true; } }),
    waitReady: async (condition) => condition(),
    pageDate: () => shownDate,
    dateInputs: () => [input],
    setNative: (_el, value) => { input.value = value; shownDate = target; },
    KeyboardEvent: class {},
    fmtLike: (_sample, iso) => iso.split('-').reverse().join('/'),
    dateDisplay: () => null,
    openCalendarAndPick: async () => false,
  };
  vm.runInNewContext(setTodayMatch[0], context);
  assert.equal(await context.setToday(target), true);
  assert.equal(todayClicked, true);
  assert.equal(shownDate, target);
}

// A read-only date field must pass the requested date to the calendar fallback.
{
  const target = '2026-12-17';
  let shownDate = '2026-12-15';
  let selected = null;
  const input = { type: 'text', value: '15/12/2026', readOnly: true, dispatchEvent() {} };
  const context = {
    todayIso: () => '2026-12-16',
    findExact: () => null,
    waitReady: async (condition) => condition(),
    pageDate: () => shownDate,
    dateInputs: () => [input],
    setNative: () => {},
    KeyboardEvent: class {},
    fmtLike: (_sample, iso) => iso.split('-').reverse().join('/'),
    dateDisplay: () => null,
    openCalendarAndPick: async (el, iso) => {
      selected = { el, iso };
      shownDate = iso;
      return true;
    },
  };
  vm.runInNewContext(setTodayMatch[0], context);
  assert.equal(await context.setToday(target), true);
  assert.equal(selected?.el, input);
  assert.equal(selected?.iso, target);
  assert.equal(shownDate, target);
}

console.log('Đạt 7/7 kiểm tra hành vi hồi quy nhận diện và chọn ngày VeXeRe');
