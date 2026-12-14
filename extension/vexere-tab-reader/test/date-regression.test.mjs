// Regression guard: giữ nguyên khả năng xác định ngày của VeXeRe sau rollback.
// Chạy trong CI bằng: node --experimental-default-type=module extension/vexere-tab-reader/test/date-regression.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const pageDate = source.match(/function pageDate\(\)\s*\{([\s\S]*?)\n  \}/)?.[1] ?? '';
const setToday = source.match(/async function setToday\(iso\)\s*\{([\s\S]*?)\n  \}/)?.[1] ?? '';

assert.ok(pageDate, 'phải có pageDate()');
assert.match(pageDate, /dateDisplay\(\)/, 'phải đọc ngày từ khối ngày hiển thị, không chỉ input');
assert.match(pageDate, /h\.get\('ngay'\)/, 'phải hỗ trợ tham số ngay trong hash');
assert.match(pageDate, /q\.get\('ngay'\)/, 'phải hỗ trợ tham số ngay trong query');
assert.match(pageDate, /h\.get\('date'\)/, 'phải hỗ trợ tham số date trong hash');
assert.match(setToday, /await waitReady\(\(\) => pageDate\(\) === iso\)/, 'mọi thao tác chọn ngày phải chờ xác minh ngày thực tế');
assert.match(setToday, /openCalendarAndPick\(khoi \?\? inp, iso\)/, 'phải có đường chọn ngày qua lịch khi không nhập trực tiếp được');

console.log('Đạt 7/7 kiểm tra hồi quy nhận diện và xác minh ngày VeXeRe');
