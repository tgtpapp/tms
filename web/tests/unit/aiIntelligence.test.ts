import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateAgo, intelCsv, intelRouteMatchesScope, intelVehicleMatchesScope, metricSuggestion, metricValue, qualityTone, validDates, type IntelRun } from '../../src/lib/aiIntelligence.ts';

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
  assert.equal(validDates('2026-02-30', '2026-03-01'), false);
  assert.equal(validDates('2024-02-29', '2024-03-01'), true);
  assert.equal(validDates('0000-01-01', '2026-12-15'), false);
  assert.match(dateAgo(0), /^\d{4}-\d{2}-\d{2}$/);
});
test('lọc tuyến và xe theo phạm vi đã chọn, không đề xuất tài nguyên chưa gán', () => {
  assert.equal(intelRouteMatchesScope({ branch_id: 'a' }, 'a', ''), true);
  assert.equal(intelRouteMatchesScope({ branch_id: 'b', branch_ids: ['a'] }, 'a', ''), true);
  assert.equal(intelRouteMatchesScope({ branch_id: null }, 'a', ''), false);
  assert.equal(intelRouteMatchesScope({ branch_id: 'a', office_id: 'b', office_ids: ['c'] }, 'a', 'c'), true);
  assert.equal(intelRouteMatchesScope({ branch_id: 'a', office_id: 'b' }, 'a', 'c'), false);
  assert.equal(intelRouteMatchesScope({ branch_id: null }, '', ''), true);
  assert.equal(intelVehicleMatchesScope({ branch_id: 'a', office_id: 'c' }, 'a', 'c'), true);
  assert.equal(intelVehicleMatchesScope({ branch_id: null }, 'a', ''), false);
  assert.equal(intelVehicleMatchesScope({ branch_id: 'a' }, 'a', 'c'), false);
  assert.equal(intelVehicleMatchesScope({ branch_id: null }, '', ''), true);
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
test('CSV chặn công thức có khoảng trắng nhưng giữ số âm là số', () => {
  const run = { run_id: 'r', metric_set: 'tong_quan', from_date: '2026-12-01', to_date: '2026-12-15', quality: 'day_du', coverage: 100, scope: {}, as_of: '2026-12-15', metrics: [
    { metric: 'a', label: ' \t=1+1', value: -2, unit: 'km', quality: 'thuc_te', confidence: null, compare_prev: null, basis: {} },
    { metric: 'b', label: '\t=cmd', value: 0, unit: 'so', quality: 'thuc_te', confidence: null, compare_prev: null, basis: {} },
    { metric: 'c', label: '\u0000=control', value: 1, unit: 'so', quality: 'thuc_te', confidence: null, compare_prev: null, basis: {} },
    { metric: 'd', label: '\u001b+control', value: 1, unit: 'so', quality: 'thuc_te', confidence: null, compare_prev: null, basis: {} },
    { metric: 'e', label: '\u200b@control', value: 1, unit: 'so', quality: 'thuc_te', confidence: null, compare_prev: null, basis: {} },
  ], factors: [] } as IntelRun;
  const csv = intelCsv(run);
  assert.ok(csv.includes(`"' \t=1+1"`));
  assert.ok(csv.includes(`"'\t=cmd"`));
  assert.ok(csv.includes(`"'\u0000=control"`));
  assert.ok(csv.includes(`"'\u001b+control"`));
  assert.ok(csv.includes(`"'\u200b@control"`));
  assert.ok(csv.includes('"-2"'));
  assert.ok(!csv.includes(`"'-2"`));
});
