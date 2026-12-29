// SA04 – Bộ điều phối AI dùng chung (thuần logic, không chứa khóa, không tự gọi mạng).
//
// Thứ tự thực thi theo chính sách nền tảng:
//   1. Model được Super Admin cho phép (enabled + production_allowed).
//   2. Năng lực phù hợp tác vụ (candidate đã lọc theo capability ở tầng gọi).
//   3. Ưu tiên model miễn phí đã xác minh / miễn phí theo hạn mức khi free_first.
//   4. Model có phí chỉ chạy khi chính sách allowPaid bật — không âm thầm chuyển sang model trả phí.
//   5. Thứ tự ưu tiên đã cấu hình (fallback_priority tăng dần).
//
// Phân loại lỗi: chỉ fallback khi hết hạn mức (429), timeout, model không còn khả dụng (404)
// hoặc lỗi máy chủ tạm thời (408/500/502/503/504). Lỗi xác thực/quyền/thanh toán/request sai
// (400/401/402/403/422...) dừng ngay để không che giấu sai cấu hình và không phát sinh lượt gọi thừa.

export type AiCostStatus = 'free_verified' | 'free_quota' | 'paid' | 'trial_quota' | 'unknown';
export type AiCapability = 'text' | 'image' | 'audio' | 'embedding';

export interface DispatchCandidate {
  provider: string;
  modelId: string;
  capability: AiCapability;
  costStatus: AiCostStatus;
  priority: number;
  enabled: boolean;
  productionAllowed: boolean;
  /** 'failed' = lần kiểm tra gần nhất thất bại; giá trị khác hoặc thiếu được coi là chưa có bằng chứng xấu. */
  connectionStatus?: string | null;
}

export interface DispatchPolicy {
  /** true: model miễn phí/xác minh lên trước model chưa xác minh (mặc định an toàn). */
  freeFirst: boolean;
  /** false (mặc định): không bao giờ gọi model có phí. */
  allowPaid: boolean;
  /** Giới hạn tổng số lần thử (kể cả lần đầu), chống vòng lặp fallback vô hạn. */
  maxAttempts: number;
  /** Ngân sách thời gian tổng (ms) cho toàn bộ lượt điều phối. */
  timeoutMs: number;
}

export const DEFAULT_DISPATCH_POLICY: DispatchPolicy = {
  freeFirst: true,
  allowPaid: false,
  maxAttempts: 3,
  timeoutMs: 55_000,
};

/** Provider được SA04 phê duyệt. Mọi mã ngoài danh mục đều bị loại khỏi điều phối. */
export const SA04_PROVIDER_CODES = ['gemini', 'groq', 'cloudflare', 'mistral'] as const;
export type Sa04ProviderCode = (typeof SA04_PROVIDER_CODES)[number];

export function isSa04Provider(code: string): code is Sa04ProviderCode {
  return (SA04_PROVIDER_CODES as readonly string[]).includes(code);
}

const RETRYABLE_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);

export interface ClassifiedProviderError {
  /** true: được phép thử candidate kế tiếp theo chính sách. */
  retryable: boolean;
  /** Mã lý do đã làm sạch, an toàn để ghi log (không chứa khóa/nội dung nhà cung cấp). */
  reason: string;
  status: number | null;
}

function extractStatus(input: { status?: number | null; message?: string }): number | null {
  if (typeof input.status === 'number' && Number.isFinite(input.status)) return input.status;
  const m = input.message?.match(/\((\d{3})\)|\bHTTP (\d{3})\b/);
  return m ? Number(m[1] ?? m[2]) : null;
}

/** Chuẩn hóa mã lý do fallback còn dùng ở các luồng hiện hữu (giữ nguyên các chuỗi cũ). */
export function classifyProviderError(
  input: { status?: number | null; message?: string },
): ClassifiedProviderError {
  const status = extractStatus(input);
  const message = input.message ?? '';
  if (status !== null) {
    if (status === 429) return { retryable: true, reason: 'quota_or_rate_limit (429)', status };
    if (status === 404) return { retryable: true, reason: 'model_unavailable (404)', status };
    if (status === 408 || status === 504) return { retryable: true, reason: 'provider_timeout', status };
    if (status === 500 || status === 502 || status === 503) {
      return { retryable: true, reason: `temporary_provider_failure (${status})`, status };
    }
    if (status === 401 || status === 403) {
      return { retryable: false, reason: `auth_or_permission (${status})`, status };
    }
    if (status === 402) {
      return { retryable: false, reason: `billing_or_payment (${status})`, status };
    }
    return { retryable: false, reason: `non_retryable_provider_error (${status})`, status };
  }
  if (/quá thời gian chờ|timeout|timed out|abort/i.test(message)) {
    return { retryable: true, reason: 'provider_timeout', status: null };
  }
  if (/fetch|network|kết nối|ECONNRESET|ENOTFOUND/i.test(message)) {
    return { retryable: true, reason: 'provider_unreachable', status: null };
  }
  return { retryable: false, reason: 'provider_error', status: null };
}

export function isRetryableStatus(status: number | null): boolean {
  return status !== null && RETRYABLE_STATUSES.has(status);
}

function costTier(candidate: DispatchCandidate, policy: DispatchPolicy): number {
  // Nhóm 0 luôn chạy trước khi freeFirst: miễn phí đã xác minh, rồi miễn phí theo hạn mức,
  // rồi dùng thử, rồi chưa xác minh. Model có phí đứng cuối và chỉ vào nhóm khi allowPaid.
  const base = candidate.costStatus === 'free_verified' ? 0
    : candidate.costStatus === 'free_quota' ? 1
    : candidate.costStatus === 'trial_quota' ? 2
    : candidate.costStatus === 'paid' ? 4
    : 3;
  return policy.freeFirst ? base : 0;
}

/**
 * Lọc + sắp xếp candidate theo chính sách SA04.
 * - Loại provider ngoài danh mục, model chưa bật/chưa được phép Production.
 * - Loại model có phí khi allowPaid=false (chặn gọi trả phí âm thầm ở tầng điều phối).
 * - Model có connectionStatus='failed' bị đẩy xuống cuối trong cùng nhóm chi phí.
 */
export function orderDispatchCandidates(
  candidates: readonly DispatchCandidate[],
  capability: AiCapability,
  policy: DispatchPolicy = DEFAULT_DISPATCH_POLICY,
): DispatchCandidate[] {
  return candidates
    .filter((c) =>
      isSa04Provider(c.provider) &&
      c.capability === capability &&
      c.enabled &&
      c.productionAllowed &&
      (policy.allowPaid || c.costStatus === 'free_verified' || c.costStatus === 'free_quota')
    )
    .slice()
    .sort((a, b) => {
      const tier = costTier(a, policy) - costTier(b, policy);
      if (tier !== 0) return tier;
      const failedA = a.connectionStatus === 'failed' ? 1 : 0;
      const failedB = b.connectionStatus === 'failed' ? 1 : 0;
      if (failedA !== failedB) return failedA - failedB;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.provider.localeCompare(b.provider) || a.modelId.localeCompare(b.modelId);
    });
}

export interface DispatchOutcome<T> {
  value: T;
  /** Model thực tế đã trả kết quả (bắt buộc lưu lại để truy vết). */
  provider: string;
  modelId: string;
  /** Số lần đã chuyển model trước khi thành công. */
  fallbackAttempts: number;
  fallbackReason: string | null;
  attemptedModels: string[];
}

export class DispatchExhaustedError extends Error {
  readonly attemptedModels: string[];
  readonly fallbackAttempts: number;
  readonly fallbackReason: string;
  readonly status: number | null;

  constructor(info: {
    attemptedModels: string[];
    fallbackAttempts: number;
    fallbackReason: string;
    status: number | null;
  }) {
    super(`AI chưa trả lời được; model đã thử: ${info.attemptedModels.length ? info.attemptedModels.join(', ') : 'không có'}; lý do: ${info.fallbackReason}`);
    this.name = 'DispatchExhaustedError';
    this.attemptedModels = info.attemptedModels;
    this.fallbackAttempts = info.fallbackAttempts;
    this.fallbackReason = info.fallbackReason;
    this.status = info.status;
  }
}

export interface RunDispatchOptions {
  policy?: DispatchPolicy;
  /** Đồng hồ tiêm vào để kiểm thử ngân sách thời gian mà không chờ thật. */
  now?: () => number;
}

/**
 * Chạy lần lượt các candidate đã xếp theo chính sách.
 * - Tôn trọng maxAttempts và timeoutMs tổng (không chạy vượt ngân sách, không lặp vô hạn).
 * - Lỗi không thuộc nhóm được phép fallback thì dừng ngay (không gọi candidate kế tiếp).
 * - Không bao giờ gọi song song hai model (tránh nhân đôi chi phí ngoài ý muốn).
 */
export async function runWithDispatch<T>(
  candidates: readonly DispatchCandidate[],
  capability: AiCapability,
  attempt: (candidate: DispatchCandidate, remainingMs: number) => Promise<T>,
  opts: RunDispatchOptions = {},
): Promise<DispatchOutcome<T>> {
  const policy = { ...DEFAULT_DISPATCH_POLICY, ...(opts.policy ?? {}) };
  const now = opts.now ?? (() => Date.now());
  const ordered = orderDispatchCandidates(candidates, capability, policy);
  const maxAttempts = Math.max(1, Math.min(6, Math.trunc(policy.maxAttempts) || 1));
  const budget = Math.max(50, policy.timeoutMs);
  const startedAt = now();
  const attemptedModels: string[] = [];
  let fallbackReason: string | null = null;
  let lastStatus: number | null = null;

  for (const candidate of ordered) {
    if (attemptedModels.length >= maxAttempts) break;
    const remainingMs = budget - (now() - startedAt);
    if (remainingMs < 50) break;
    attemptedModels.push(candidate.modelId);
    try {
      const value = await attempt(candidate, remainingMs);
      return {
        value,
        provider: candidate.provider,
        modelId: candidate.modelId,
        fallbackAttempts: Math.max(0, attemptedModels.length - 1),
        fallbackReason,
        attemptedModels: [...attemptedModels],
      };
    } catch (e) {
      const classified = classifyProviderError({
        status: (e as { status?: number } | null)?.status,
        message: e instanceof Error ? e.message : String(e),
      });
      fallbackReason = classified.reason;
      lastStatus = classified.status;
      if (!classified.retryable) break;
    }
  }

  throw new DispatchExhaustedError({
    attemptedModels: [...new Set(attemptedModels)],
    fallbackAttempts: Math.max(0, attemptedModels.length - 1),
    fallbackReason: fallbackReason ?? 'provider_error',
    status: lastStatus,
  });
}

const SECRET_LIKE = /AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z_-]{10,}/g;

/** Làm sạch mọi chuỗi trước khi ghi log/UI: thay khóa dạng thường gặp, cắt 100 ký tự. */
export function sanitizeLogCode(raw: string | null | undefined): string {
  return (raw ?? '').replace(SECRET_LIKE, '***').replace(/\s+/g, ' ').trim().slice(0, 100);
}
