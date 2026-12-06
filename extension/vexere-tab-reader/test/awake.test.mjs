// Kiểm thử awake.js: giữ máy không ngủ hệ thống khi đăng nhập. Chạy: node --experimental-default-type=module test/awake.test.mjs
import assert from 'node:assert/strict';
import { setKeepAwake } from '../awake.js';

function fakePower() {
  const log = [];
  return { log, requestKeepAwake: (lv) => log.push(['request', lv]), releaseKeepAwake: () => log.push(['release']) };
}

// Không có API: không lỗi, trả false
assert.equal(setKeepAwake(true, undefined), false, 'không có power: trả false');
assert.equal(setKeepAwake(true, {}), false, 'thiếu hàm: trả false');

// Bật một lần, lặp lại không gọi lại; tắt một lần
const p = fakePower();
assert.equal(setKeepAwake(true, p), true);
assert.equal(setKeepAwake(true, p), true);
assert.equal(setKeepAwake(true, p), true);
assert.deepEqual(p.log, [['request', 'system']], 'chỉ xin một lần, mức system');
assert.equal(setKeepAwake(false, p), false);
assert.equal(setKeepAwake(false, p), false);
assert.deepEqual(p.log, [['request', 'system'], ['release']], 'nhả đúng một lần');

// Bật lại sau khi nhả
assert.equal(setKeepAwake(true, p), true);
assert.deepEqual(p.log.at(-1), ['request', 'system']);
console.log('awake.test: ok (5 ca)');
