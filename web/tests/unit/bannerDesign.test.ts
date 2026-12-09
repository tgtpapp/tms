import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, autoPalette, autoTemplate, dayNumber, PALETTES } from '../../src/lib/bannerDesign.ts';

const ids = TEMPLATES.map((t) => t.id);

function dayStr(n: number): string {
  const d = new Date(n * 86400000);
  return d.toISOString().slice(0, 10);
}

test('autoTemplate: 7 ngày liên tiếp không trùng mẫu nào', () => {
  const start = dayNumber('2026-01-01');
  for (let n = start; n < start + 400; n++) {
    const win = Array.from({ length: 7 }, (_, i) => autoTemplate(dayStr(n + i)));
    assert.equal(new Set(win).size, 7, `cửa sổ từ ${dayStr(n)} có mẫu trùng: ${win.join(',')}`);
    for (const t of win) assert.ok(ids.includes(t));
  }
});

test('autoTemplate: hai ngày liền nhau không trùng mẫu', () => {
  const start = dayNumber('2026-01-01');
  for (let n = start; n < start + 400; n++) {
    assert.notEqual(autoTemplate(dayStr(n)), autoTemplate(dayStr(n + 1)));
  }
});

test('autoTemplate và autoPalette: cùng ngày cho cùng kết quả', () => {
  assert.equal(autoTemplate('2026-12-09'), autoTemplate('2026-12-09'));
  assert.equal(autoPalette('2026-12-09'), autoPalette('2026-12-09'));
  const p = autoPalette('2026-12-09');
  assert.ok(p >= 0 && p < PALETTES.length);
});
