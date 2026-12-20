// Kiểm thử số liệu hiệu suất thực thi AI: đọc metrics từ result nhiệm vụ, tổng hợp
// chỉ trên dữ liệu thực có (không bịa số khi thiếu), định dạng thời gian.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatDurationMs, summarizeTaskMetrics, taskMetricsOf, type MetricsSummary } from '../../src/lib/aiMetrics.ts';

describe('taskMetricsOf', () => {
  it('đọc đúng metrics hợp lệ từ result', () => {
    const m = taskMetricsOf({ result: { metrics: { duration_ms: 1500, prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 } } });
    assert.deepEqual(m, { duration_ms: 1500, prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 });
  });

  it('result thiếu / không phải object → null', () => {
    assert.equal(taskMetricsOf({ result: null }), null);
    assert.equal(taskMetricsOf({ result: 'text' }), null);
    assert.equal(taskMetricsOf({ result: { reply: 'ok' } }), null);
  });

  it('metrics sai kiểu hoặc âm bị loại, giữ phần hợp lệ', () => {
    const m = taskMetricsOf({ result: { metrics: { duration_ms: -5, total_tokens: 'abc', prompt_tokens: 10 } } });
    assert.deepEqual(m, { prompt_tokens: 10 });
    assert.equal(taskMetricsOf({ result: { metrics: { duration_ms: NaN, total_tokens: Infinity } } }), null);
  });
});

describe('summarizeTaskMetrics', () => {
  const tasks = [
    { status: 'xong' as const, result: { metrics: { duration_ms: 1000, total_tokens: 100 } } },
    { status: 'xong' as const, result: { metrics: { duration_ms: 3000, total_tokens: 300 } } },
    { status: 'loi' as const, result: { metrics: { duration_ms: 500 } } },
    { status: 'cho_giao' as const, result: null },
    { status: 'xong' as const, result: null },
  ];

  it('trung bình = tổng thời gian / số nhiệm vụ có metrics', () => {
    const s: MetricsSummary = summarizeTaskMetrics(tasks);
    assert.equal(s.tasksFinished, 4); // 3 xong + 1 loi (kể cả task xong chưa có metrics)
    assert.equal(s.withMetrics, 3);
    assert.equal(s.totalTokens, 400); // chỉ cộng task có total_tokens
    assert.equal(s.totalDurationMs, 4500);
    assert.equal(s.avgDurationMs, 1500); // 4500/3
  });

  it('danh sách rỗng → không bịa số trung bình', () => {
    const s = summarizeTaskMetrics([]);
    assert.equal(s.tasksFinished, 0);
    assert.equal(s.withMetrics, 0);
    assert.equal(s.totalTokens, 0);
    assert.equal(s.avgDurationMs, null);
  });

  it('không tính task chỉ có token vào mẫu số thời gian trung bình', () => {
    const s = summarizeTaskMetrics([
      { status: 'xong' as const, result: { metrics: { duration_ms: 1000, total_tokens: 100 } } },
      { status: 'xong' as const, result: { metrics: { total_tokens: 200 } } },
    ]);
    assert.equal(s.withMetrics, 2);
    assert.equal(s.totalTokens, 300);
    assert.equal(s.totalDurationMs, 1000);
    assert.equal(s.avgDurationMs, 1000);
  });
});

describe('formatDurationMs', () => {
  it('định dạng ms và giây theo tiếng Việt', () => {
    assert.equal(formatDurationMs(850), '850 ms');
    assert.equal(formatDurationMs(1500), '1.5 giây');
    assert.equal(formatDurationMs(-1), '—');
    assert.equal(formatDurationMs(Number.NaN), '—');
  });
});
