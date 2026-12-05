// Kiểm thử đọc ngày từ gợi ý lệnh (reader.js). Chạy: node --experimental-default-type=module test/hint.test.mjs
import assert from 'node:assert/strict';
const { hintNgay, hintTab } = await import(new URL('../reader.js', import.meta.url));

assert.equal(hintNgay('vexere'), null);
assert.equal(hintNgay('vexere ngay:2026-12-06'), '2026-12-06');
assert.equal(hintTab('vexere ngay:2026-12-06'), 'vexere');
assert.equal(hintTab('vexere'), 'vexere');
assert.equal(hintTab(''), 'vexere');
console.log('Đạt 5/5 ca (hint)');
