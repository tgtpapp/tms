// Kiểm thử chuẩn hóa ngày của content script Vexere.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../date-utils.js', import.meta.url), 'utf8');
const context = { Date, String, Number, RegExp, Object };
context.globalThis = context;
vm.runInNewContext(source, context);
const { toIso, hasDateShape, isDateText, fromSplitParts, resolveDateCandidates, fmtLike } = context.__tmsDateUtils;

const cases = [
  ['25/12/2026', '2026-12-25'],
  ['31/12/2026', '2026-12-31'],
  ['01/01/2027', '2027-01-01'],
  ['1/1/2027', '2027-01-01'],
  ['2027-01-01', '2027-01-01'],
  ['2027/01/01', '2027-01-01'],
  ['5/2/2026', '2026-02-05'],
  ['09.12.2026', '2026-12-09'],
  ['9-12-2026', '2026-12-09'],
  ['2026-12-25', '2026-12-25'],
  ['2026/12/25', '2026-12-25'],
  ['Thứ 6, 25/12/2026', '2026-12-25'],
];
for (const [raw, expected] of cases) assert.equal(toIso(raw), expected, raw);

for (const raw of ['', '31/02/2026', '29/02/2025', '2026-13-01', '2026/02/30', '01/01/1899', '01/01/2201', '25/12/2026 và 26/12/2026', '31/02/2027', '29/02/2027', '2027-13-01']) {
  assert.equal(toIso(raw), null, raw);
}
for (const [raw, expected] of [
  ['25 12 2026', '2026-12-25'],
  ['31 12 2026', '2026-12-31'],
  ['01 01 2027', '2027-01-01'],
  ['25 / 12 / 2026', '2026-12-25'],
  ['25/12/2026', '2026-12-25'],
  ['2026 12 25', '2026-12-25'],
  ['2026 - 12 - 25', '2026-12-25'],
  ['ngày 25 tháng 12 năm 2026', null],
  ['31 02 2026', null],
  ['25 12 2026 và 26 12 2026', null],
]) assert.equal(fromSplitParts(raw), expected, `split: ${raw}`);
assert.equal(fromSplitParts(''), null);
assert.equal(isDateText('5/2/2026'), true);
assert.equal(isDateText('31/02/2026'), false);
assert.equal(hasDateShape('31/02/2026'), true);
assert.equal(hasDateShape('không có ngày'), false);
assert.equal(resolveDateCandidates('25/12/2026', '2026-12-25', '2026/12/25'), '2026-12-25');
assert.equal(resolveDateCandidates('31/02/2026', '25/12/2026'), null);
assert.equal(resolveDateCandidates('25/12/2026', '26/12/2026'), null);
assert.equal(resolveDateCandidates('31/12/2026', '2026-12-31'), '2026-12-31');
assert.equal(resolveDateCandidates('01/01/2027', '2027-01-01'), '2027-01-01');
assert.equal(resolveDateCandidates('31/12/2026', '2027-01-01'), null);
assert.equal(resolveDateCandidates('31/02/2027', '2027-02-28'), null);
assert.equal(resolveDateCandidates('', 'không có ngày', '2026-12-25'), '2026-12-25');
assert.equal(fmtLike('9/12/2026', '2026-12-25'), '25/12/2026');
assert.equal(fmtLike('2026/12/09', '2026-12-25'), '2026/12/25');
assert.equal(fmtLike('2026-12-09', '2026-12-25'), '2026-12-25');
assert.equal(fmtLike('31/12/2026', '2027-01-01'), '01/01/2027');
console.log('Đạt bộ ca chuẩn hóa ngày Vexere, bao gồm ranh giới năm 2026 → 2027');
