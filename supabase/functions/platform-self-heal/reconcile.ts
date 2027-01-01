// SA05 — Đối soát run tồn đọng (stale-run reconciliation), logic thuần.
// Bài toán gốc: run `queued`/`dispatching` bị kẹt (dispatch chết giữa chừng) hoặc
// `running` với worker đã mất (mất kết nối/crash) tồn tại vô thời hạn vì không có
// cơ chế đối soát. Quy tắc chuyển trạng thái (chưa bao giờ đánh dấu success):
// - queued/dispatching quá hạn chưa dispatch → `failure` (dispatch là đồng bộ:
//   nếu quá N phút mà vẫn pending, request đó chắc chắn đã chết);
// - running mà heartbeat của worker (`worker_last_checked_at` — được worker_claim
//   làm mới mỗi vòng) quá hạn → `failure` (worker timeout tối đa 45 phút, 90 phút
//   không tim đập = chắc chắn đã chết);
// - run còn "tươi" → KHÔNG đụng (chống đóng nhầm run còn hoạt động);
// - status đã chốt (success/failure/cancelled) → KHÔNG đụng (không sửa lịch sử);
// - idempotent: chạy lại trên dữ liệu đã đối soát → không đổi gì.

export type ActiveRunStatus = "queued" | "dispatching" | "running";

export type ReconcileRunInput = {
  status: string;
  requested_at: string;
  worker_last_checked_at?: string | null;
};

export type ReconcileDecision = {
  new_status: "failure";
  reason: "stale_pending_no_dispatch" | "stale_worker_no_heartbeat" | "stale_worker_lost";
  evidence: {
    requested_at: string;
    worker_last_checked_at: string | null;
    stale_minutes: number;
    threshold_minutes: number;
  };
};

// Ngưỡng mặc định: pending 30 phút (dispatch chạy đồng bộ trong request),
// running 90 phút (> timeout worker 45 phút gấp đôi, đủ an toàn chống đóng nhầm).
export const PENDING_STALE_MINUTES = 30;
export const RUNNING_STALE_MINUTES = 90;

function parseMs(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function decideRunReconciliation(
  run: ReconcileRunInput,
  nowMs: number,
  thresholds: { pendingStaleMinutes: number; runningStaleMinutes: number } = {
    pendingStaleMinutes: PENDING_STALE_MINUTES,
    runningStaleMinutes: RUNNING_STALE_MINUTES,
  },
): ReconcileDecision | null {
  const status = run.status;
  if (status === "queued" || status === "dispatching") {
    const ageMinutes = (nowMs - parseMs(run.requested_at)) / 60_000;
    if (ageMinutes > thresholds.pendingStaleMinutes) {
      return {
        new_status: "failure",
        reason: "stale_pending_no_dispatch",
        evidence: {
          requested_at: run.requested_at,
          worker_last_checked_at: run.worker_last_checked_at ?? null,
          stale_minutes: Math.floor(ageMinutes),
          threshold_minutes: thresholds.pendingStaleMinutes,
        },
      };
    }
    return null;
  }
  if (status === "running") {
    const lastCheckedMs = parseMs(run.worker_last_checked_at);
    const requestedMs = parseMs(run.requested_at);
    if (Number.isNaN(lastCheckedMs)) {
      const ageMinutes = (nowMs - requestedMs) / 60_000;
      if (ageMinutes > thresholds.runningStaleMinutes) {
        return {
          new_status: "failure",
          reason: "stale_worker_no_heartbeat",
          evidence: {
            requested_at: run.requested_at,
            worker_last_checked_at: null,
            stale_minutes: Math.floor(ageMinutes),
            threshold_minutes: thresholds.runningStaleMinutes,
          },
        };
      }
      return null;
    }
    const staleMinutes = (nowMs - lastCheckedMs) / 60_000;
    if (staleMinutes > thresholds.runningStaleMinutes) {
      return {
        new_status: "failure",
        reason: "stale_worker_lost",
        evidence: {
          requested_at: run.requested_at,
          worker_last_checked_at: run.worker_last_checked_at ?? null,
          stale_minutes: Math.floor(staleMinutes),
          threshold_minutes: thresholds.runningStaleMinutes,
        },
      };
    }
    return null;
  }
  // Trạng thái đã chốt hoặc không xác định rõ: không đụng, không đoán.
  return null;
}

// Ngưỡng cho sức khỏe cron: heartbeat stale hơn 15 phút = cron lỗi hoặc không
// đánh thức được Edge Function (chu kỳ 5 phút — bỏ ≥3 tick liên tiếp là hỏng).
export const CRON_STALE_MINUTES = 15;

export type CronHealth = {
  last_tick_at: string | null;
  age_minutes: number | null;
  healthy: boolean;
  last_result: string | null;
  last_error: string | null;
};

/** A failed database read is not a valid heartbeat observation. */
export function evaluateCronHealthRead(
  heartbeat: { last_tick_at: string | null; last_result: string | null; last_error: string | null } | null | undefined,
  readError: unknown,
  nowMs: number,
): CronHealth {
  if (readError || !heartbeat) {
    return evaluateCronHealth(
      { last_tick_at: null, last_result: null, last_error: null },
      nowMs,
    );
  }
  return evaluateCronHealth(heartbeat, nowMs);
}

export function evaluateCronHealth(
  heartbeat: { last_tick_at: string | null; last_result: string | null; last_error: string | null },
  nowMs: number,
): CronHealth {
  const lastTickMs = parseMs(heartbeat.last_tick_at);
  const ageMinutes = Number.isNaN(lastTickMs) ? null : (nowMs - lastTickMs) / 60_000;
  const resultError = Boolean(heartbeat.last_result && heartbeat.last_result.startsWith("error"));
  return {
    last_tick_at: heartbeat.last_tick_at,
    age_minutes: ageMinutes === null ? null : Math.floor(ageMinutes),
    healthy: ageMinutes !== null && ageMinutes <= CRON_STALE_MINUTES && !resultError,
    last_result: heartbeat.last_result,
    last_error: heartbeat.last_error,
  };
}
