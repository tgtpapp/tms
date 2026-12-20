// Số liệu hiệu suất thực thi AI — đọc từ ai_tasks.result.metrics do Execution Worker ghi lại
// (duration_ms đo được tại Worker, token do Gemini trả trong usageMetadata).
// KHÔNG ước tính chi phí tiền: chưa có nguồn giá (model/giá) trong hệ thống nên không nhân số.
import type { AiTask } from './aiWorkforceLogic';

export type TaskMetrics = {
  duration_ms?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

const TOKEN_KEYS = ['prompt_tokens', 'completion_tokens', 'total_tokens'] as const;

/** Lấy object metrics hợp lệ từ result của một nhiệm vụ; trả về null nếu không có / sai kiểu. */
export function taskMetricsOf(task: Pick<AiTask, 'result'>): TaskMetrics | null {
  const result = task.result;
  if (!result || typeof result !== 'object') return null;
  const raw = (result as { metrics?: unknown }).metrics;
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const out: TaskMetrics = {};
  const duration = src.duration_ms;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
    out.duration_ms = duration;
  }
  for (const key of TOKEN_KEYS) {
    const value = src[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export type MetricsSummary = {
  /** Số nhiệm vụ đã kết thúc thực thi (xong / lỗi) trong danh sách đang xem. */
  tasksFinished: number;
  /** Số nhiệm vụ có số liệu metrics (Worker đã ghi). */
  withMetrics: number;
  totalTokens: number;
  totalDurationMs: number;
  /** Trung bình thời gian thực thi; null khi chưa có dữ liệu (không bịa số). */
  avgDurationMs: number | null;
};

/** Tổng hợp hiệu suất từ danh sách nhiệm vụ đã tải — chỉ cộng trên dữ liệu thực có. */
export function summarizeTaskMetrics(tasks: readonly Pick<AiTask, 'status' | 'result'>[]): MetricsSummary {
  let tasksFinished = 0;
  let withMetrics = 0;
  let totalTokens = 0;
  let totalDurationMs = 0;
  let durationCount = 0;
  for (const task of tasks) {
    if (task.status === 'xong' || task.status === 'loi') tasksFinished += 1;
    const metrics = taskMetricsOf(task);
    if (!metrics) continue;
    withMetrics += 1;
    if (typeof metrics.total_tokens === 'number') totalTokens += metrics.total_tokens;
    if (typeof metrics.duration_ms === 'number') {
      totalDurationMs += metrics.duration_ms;
      durationCount += 1;
    }
  }
  return {
    tasksFinished,
    withMetrics,
    totalTokens,
    totalDurationMs,
    avgDurationMs: durationCount > 0 ? Math.round(totalDurationMs / durationCount) : null,
  };
}

/** Định dạng milliseconds sang tiếng Việt cho giao diện (dữ liệu đo được, không suy diễn). */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} giây` : `${Math.round(ms)} ms`;
}
