import test from 'node:test';
import assert from 'node:assert/strict';
import { pickFailureLines } from './lib/util.mjs';

// Vì sao có kiểm thử này: lần nghiệm thu đầu, job pgTAP đỏ nhưng annotation chỉ toàn
// dòng NOTICE ở cuối log, không thấy "not ok" — nên không biết test nào hỏng. Bộ chọn
// dòng lỗi phải luôn mang dòng kết luận TAP ra trước, kể cả khi bị NOTICE che.
const noisy = [
  'Running tests...',
  'psql:...:4: NOTICE:  extension "pgtap" already exists, skipping',
  'not ok 7 - RLS: nhà xe A không đọc được ví của nhà xe B',
  'psql:...:3: NOTICE:  extension "pgtap" already exists, skipping',
  '# Looks like you failed 1 test of 214',
  'Try rerunning the command with --debug to troubleshoot the error.',
  'psql:...:6: NOTICE:  extension "pgtap" already exists, skipping'
].join('\n');

test('luôn đưa dòng "not ok" và kết luận TAP ra trước NOTICE', () => {
  const picked = pickFailureLines(noisy);
  assert.ok(picked.some((line) => line.startsWith('not ok 7')), `thiếu dòng not ok: ${picked.join(' | ')}`);
  assert.ok(picked.some((line) => line.startsWith('# Looks like you failed')));
  const firstNotice = picked.findIndex((line) => line.includes('NOTICE'));
  const notOk = picked.findIndex((line) => line.startsWith('not ok'));
  assert.ok(notOk < firstNotice, 'not ok phải đứng trước NOTICE');
});

test('không lặp dòng và tôn trọng giới hạn', () => {
  const many = Array.from({ length: 50 }, (_, i) => `not ok ${i} - hỏng`).join('\n');
  const picked = pickFailureLines(many, { max: 12 });
  assert.equal(picked.length, 12);
  assert.equal(new Set(picked).size, 12);
});

test('log rỗng hoặc chỉ có NOTICE vẫn trả về mảng dùng được', () => {
  assert.deepEqual(pickFailureLines(''), []);
  assert.deepEqual(pickFailureLines(null), []);
  const onlyNotices = ['psql:1: NOTICE: a', 'psql:2: NOTICE: b'].join('\n');
  const picked = pickFailureLines(onlyNotices);
  assert.ok(Array.isArray(picked) && picked.length > 0, 'vẫn phải có gì đó để in ra');
});
