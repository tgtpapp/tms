import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateAgo, intelCsv, metricSuggestion, metricValue, qualityTone, validDates, type IntelRun } from '../../src/lib/aiIntelligence.ts';

test('phân biệt số 0 và dữ liệu chưa đủ', () => {
  assert.equal(metricValue(null, 'km'), '—');
  assert.equal(metricValue(0, 'km'), '0 km');
  assert.equal(qualityTone('du_bao'), 'warn');
  assert.equal(qualityTone('khong_du_du_lieu'), 'bad');
});
test('kiểm tra khoảng ngày và giới hạn 3 năm', () => {
  assert.equal(validDates('2026-12-01', '2026-12-15'), true);
  assert.equal(validDates('2026-12-15', '2026-12-01'), false);
  assert.equal(validDates('2020-01-01', '2026-12-15'), false);
  assert.equal(validDates('invalid', '2026-12-15'), false);
  assert.match(dateAgo(0), /^\d{4}-\d{2}-\d{2}$/);
});
test('không đưa đề xuất chắc chắn khi thiếu dữ liệu', () => {
  const result = metricSuggestion({ metric: 'xe_sap_toi_moc_bao_duong', label: 'Xe', unit: 'so', value: null, quality: 'khong_du_du_lieu', confidence: null, compare_prev: null, basis: {} });
  assert.match(result ?? '', /Chưa đủ dữ liệu/);
});
test('CSV có BOM, escape dấu phẩy/ngoặc kép và công thức', () => {
  const run = { run_id: 'r', metric_set: 'tong_quan', from_date: '2026-12-01', to_date: '2026-12-15', quality: 'day_du', coverage: 100, scope: {}, as_of: '2026-12-15', metrics: [{ metric: 'a', label: '=HYPERLINK("x,y")', value: 2, unit: 'km', quality: 'thuc_te', confidence: 100, compare_prev: null, basis: {} }], factors: [] } as IntelRun;
  const csv = intelCsv(run);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x,y"")"'));
  assert.ok(csv.includes('"2"'));
});
