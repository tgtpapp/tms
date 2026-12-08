import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lunarShort, lunarText } from '../../src/lib/lunar.ts';

test('âm lịch ngắn: 08/12/2026 là ÂL 30/10 Bính Ngọ', () => {
  assert.equal(lunarShort('2026-12-08'), 'ÂL 30/10 Bính Ngọ');
});

test('âm lịch ngắn cùng nguồn với dòng dài', () => {
  assert.equal(lunarShort('2026-12-08').replace('ÂL ', ''), lunarText('2026-12-08').replace(' năm ', ' '));
});
