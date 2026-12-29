import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { addStep, compareRuns, createReport, renderSummary, totalDurationMs, writeReport } from './lib/report.mjs';
import { tmpDir } from './helpers.mjs';

test('báo cáo ghi đúng trạng thái và tổng thời gian', () => {
  const report = createReport({ envId: 'pr-1', command: 'bootstrap' });
  addStep(report, { name: 'npm ci', status: 'ok', durationMs: 3200 });
  addStep(report, { name: 'playwright', status: 'skipped', reused: true, detail: 'reuse' });
  assert.equal(report.ok, true);
  assert.equal(totalDurationMs(report), 3200);
  const summary = renderSummary(report);
  assert.match(summary, /npm ci/);
  assert.match(summary, /1 bước tái sử dụng \/ 2 bước/);
});

test('một bước lỗi làm báo cáo đỏ', () => {
  const report = createReport({ envId: 'pr-1', command: 'test' });
  addStep(report, { name: 'pgTAP', status: 'failed', detail: 'not ok 3' });
  assert.equal(report.ok, false);
});

test('báo cáo ghi ra tệp JSON đầy đủ', () => {
  const dir = tmpDir();
  try {
    const report = createReport({ envId: 'pr-2', command: 'health' });
    addStep(report, { name: 'supabase-api', status: 'ok', detail: 'HTTP 200' });
    const file = writeReport(report, dir);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(parsed.envId, 'pr-2');
    assert.equal(parsed.steps[0].name, 'supabase-api');
    assert.equal(parsed.totalDurationMs, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('so sánh lần đầu và lần tái sử dụng tính đúng phần tiết kiệm', () => {
  const baseline = createReport({ envId: 'pr-3', command: 'bootstrap' });
  addStep(baseline, { name: 'npm ci', status: 'ok', durationMs: 25_000 });
  addStep(baseline, { name: 'browsers', status: 'ok', durationMs: 40_000 });
  const current = createReport({ envId: 'pr-3', command: 'bootstrap' });
  addStep(current, { name: 'npm ci', status: 'skipped', reused: true, durationMs: 0 });
  addStep(current, { name: 'browsers', status: 'skipped', reused: true, durationMs: 0 });
  const comparison = compareRuns(baseline, current);
  assert.equal(comparison.beforeMs, 65_000);
  assert.equal(comparison.afterMs, 0);
  assert.equal(comparison.savedMs, 65_000);
  assert.equal(comparison.rows.length, 2);
  assert.match(comparison.rows[0][3], /\(reuse\)/);
});
