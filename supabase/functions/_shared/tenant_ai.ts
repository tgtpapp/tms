// Cấu hình cấp phát AI của nhà xe – MỘT nguồn duy nhất cho mọi luồng runtime.
//
// Nguyên tắc:
//  * Runtime chỉ dùng model mà Super Admin đã phân bổ cho đúng nhà xe
//    (RPC svc_tenant_ai_runtime_config). Không tự khám phá model, không dùng
//    allowlist nền tảng thay cho quyền của tenant.
//  * Chưa cấp quyền / đã thu hồi / hết hạn mức / chưa có khóa → fail-closed,
//    báo đúng nguyên nhân. Không bao giờ trả khóa API về client hay ghi log.
//  * Vòng xoay dự phòng chỉ gồm model miễn phí đã xác minh trong tập được cấp.
import { ReaderError } from './doc_reader.ts';

export type TenantAiCapability = 'text' | 'image' | 'audio' | 'embedding';

export type TenantAiBlockReason =
  | 'policy_missing'
  | 'policy_disabled'
  | 'no_connection'
  | 'quota_exceeded'
  | 'capability_not_allocated'
  | 'provider_disabled'
  | 'unknown';

export interface TenantAiRuntimeConfig {
  apiKey: string;
  provider: string;
  configuredModel: string;
  /** Model đã được cấp cho đúng năng lực này (gồm cả model chưa xác minh giá đã được duyệt). */
  allocatedModels: string[];
  /** Tập con miễn phí đã xác minh, dùng cho vòng xoay dự phòng. */
  fallbackModels: string[];
  quotaLimit: number | null;
  quotaUsed: number;
}

export type TenantAiRuntimeLoad =
  | { ok: true; config: TenantAiRuntimeConfig }
  | { ok: false; reason: TenantAiBlockReason; message: string; status: number };

type SecretRpcResult = { data: unknown; error?: unknown };
type RuntimeLoader = (tenantId: string, capability: TenantAiCapability) => Promise<SecretRpcResult>;
type UsageRecorder = (
  tenantId: string,
  capability: TenantAiCapability,
  provider: string,
  model: string,
  success: boolean,
) => Promise<SecretRpcResult>;

const CAPABILITY_LABEL: Record<TenantAiCapability, string> = {
  text: 'văn bản',
  image: 'tạo/chỉnh ảnh',
  audio: 'âm thanh',
  embedding: 'mô hình vector nhúng',
};

function blockReason(value: unknown): TenantAiBlockReason {
  return value === 'policy_missing' || value === 'policy_disabled' ||
      value === 'no_connection' || value === 'quota_exceeded' ||
      value === 'capability_not_allocated' || value === 'provider_disabled'
    ? value
    : 'unknown';
}

/** Thông điệp + mã HTTP theo từng nguyên nhân, để người dùng biết cần Super Admin làm gì. */
function blockMessage(
  reason: TenantAiBlockReason,
  capability: TenantAiCapability,
  quotaLimit: number | null,
  quotaUsed: number,
): { status: number; message: string } {
  switch (reason) {
    case 'policy_missing':
      return {
        status: 403,
        message: 'Nhà xe chưa được Super Admin cấp quyền sử dụng AI.',
      };
    case 'policy_disabled':
      return {
        status: 403,
        message: 'Quyền sử dụng AI của nhà xe đang bị thu hồi. Vui lòng liên hệ quản trị nền tảng.',
      };
    case 'no_connection':
      return {
        status: 503,
        message: 'Nhà xe chưa kết nối Gemini API Key riêng. Vui lòng vào Cấu hình → AI & Sáng tạo để kết nối.',
      };
    case 'quota_exceeded':
      return {
        status: 429,
        message: `Nhà xe đã dùng hết hạn mức AI trong tháng (${quotaUsed}/${quotaLimit ?? 0} lượt). Vui lòng liên hệ quản trị nền tảng để nâng hạn mức.`,
      };
    case 'capability_not_allocated':
      return {
        status: 403,
        message: `Nhà xe chưa được cấp model cho năng lực ${CAPABILITY_LABEL[capability]}. Vui lòng liên hệ quản trị nền tảng.`,
      };
    case 'provider_disabled':
      return {
        status: 503,
        message: 'Nhà cung cấp AI đang tạm dừng trên nền tảng. Hệ thống sẽ tự dùng lại ngay khi nhà cung cấp hoạt động trở lại.',
      };
    default:
      return {
        status: 503,
        message: 'Không đọc được cấu hình cấp phát AI của nhà xe.',
      };
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 100),
    ),
  ];
}

function asCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

/**
 * Đọc cấu hình cấp phát AI của tenant nhưng KHÔNG ném lỗi.
 * Dùng cho màn hình trạng thái (cần hiển thị cả lý do chưa dùng được).
 */
export async function loadTenantAiRuntime(
  serviceKey: string,
  tenantId: string,
  capability: TenantAiCapability,
  load: RuntimeLoader,
): Promise<TenantAiRuntimeLoad> {
  if (!serviceKey.trim()) {
    return {
      ok: false,
      reason: 'unknown',
      status: 503,
      message: 'Máy chủ chưa cấu hình quyền đọc cấu hình cấp phát AI.',
    };
  }
  if (!tenantId.trim()) {
    return {
      ok: false,
      reason: 'unknown',
      status: 503,
      message: 'Không xác định được nhà xe để đọc cấu hình AI.',
    };
  }

  let result: SecretRpcResult;
  try {
    result = await load(tenantId, capability);
  } catch {
    return {
      ok: false,
      reason: 'unknown',
      status: 503,
      message: 'Không thể đọc cấu hình cấp phát AI của nhà xe.',
    };
  }
  if (result.error) {
    return {
      ok: false,
      reason: 'unknown',
      status: 503,
      message: 'Không đọc được cấu hình cấp phát AI của nhà xe.',
    };
  }

  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as
    | {
      api_key?: unknown;
      provider?: unknown;
      configured_model?: unknown;
      allocated_models?: unknown;
      fallback_models?: unknown;
      quota_limit?: unknown;
      quota_used?: unknown;
      blocked?: unknown;
      block_reason?: unknown;
    }
    | null
    | undefined;

  if (!row) {
    const detail = blockMessage('no_connection', capability, null, 0);
    return { ok: false, reason: 'no_connection', ...detail };
  }

  const quotaLimitRaw = row.quota_limit;
  const quotaLimit = quotaLimitRaw === null || quotaLimitRaw === undefined
    ? null
    : asCount(quotaLimitRaw);
  const quotaUsed = asCount(row.quota_used);

  if (row.blocked === true) {
    const reason = blockReason(row.block_reason);
    const detail = blockMessage(reason, capability, quotaLimit, quotaUsed);
    return { ok: false, reason, ...detail };
  }

  const apiKey = typeof row.api_key === 'string' ? row.api_key.trim() : '';
  if (!apiKey) {
    const detail = blockMessage('no_connection', capability, quotaLimit, quotaUsed);
    return { ok: false, reason: 'no_connection', ...detail };
  }

  const configuredModel = typeof row.configured_model === 'string' && row.configured_model.trim()
    ? row.configured_model.trim()
    : '';
  if (!configuredModel) {
    const detail = blockMessage('capability_not_allocated', capability, quotaLimit, quotaUsed);
    return { ok: false, reason: 'capability_not_allocated', ...detail };
  }

  return {
    ok: true,
    config: {
      apiKey,
      provider: typeof row.provider === 'string' && row.provider.trim() ? row.provider.trim() : 'gemini',
      configuredModel,
      allocatedModels: asStringArray(row.allocated_models),
      fallbackModels: asStringArray(row.fallback_models),
      quotaLimit,
      quotaUsed,
    },
  };
}

/** Lỗi có mã nguyên nhân để tầng trên dịch thành phản hồi chính xác (không lộ bí mật). */
export class TenantAiPolicyError extends ReaderError {
  readonly reason: TenantAiBlockReason;

  constructor(status: number, message: string, reason: TenantAiBlockReason) {
    super(status, message);
    this.name = 'TenantAiPolicyError';
    this.reason = reason;
  }
}

/** Đọc cấu hình cấp phát AI và ném lỗi fail-closed nếu nhà xe chưa được dùng. */
export async function resolveTenantAiRuntime(
  serviceKey: string,
  tenantId: string,
  capability: TenantAiCapability,
  load: RuntimeLoader,
): Promise<TenantAiRuntimeConfig> {
  const outcome = await loadTenantAiRuntime(serviceKey, tenantId, capability, load);
  if (!outcome.ok) {
    throw new TenantAiPolicyError(outcome.status, outcome.message, outcome.reason);
  }
  return outcome.config;
}

/**
 * Ghi nhận lượt sử dụng AI để thi hành hạn mức tháng.
 * Đây là số liệu vận hành, không phải dữ liệu nghiệp vụ: lỗi ghi nhận không được
 * làm hỏng câu trả lời đã có, nhưng phải hiện trong log để không mất dấu.
 */
export async function recordTenantAiUsage(
  serviceKey: string,
  tenantId: string,
  capability: TenantAiCapability,
  provider: string,
  model: string,
  success: boolean,
  record: UsageRecorder,
): Promise<void> {
  if (!serviceKey.trim() || !tenantId.trim() || !provider.trim() || !model.trim()) return;
  try {
    const result = await record(tenantId, capability, provider, model, success);
    if (result.error) {
      console.error('[tenant-ai] không ghi nhận được lượt sử dụng AI:', String(result.error));
    }
  } catch (e) {
    console.error('[tenant-ai] lỗi ghi nhận lượt sử dụng AI:', e instanceof Error ? e.message : String(e));
  }
}

/** Status visibility: ai.use may be scoped; settings.edit must be tenant-wide. */
export function canReadTenantGeminiStatus(
  permissionCodes: readonly string[],
  tenantPermissionCodes: readonly string[],
): boolean {
  return permissionCodes.includes('ai.use') ||
    tenantPermissionCodes.includes('settings.edit');
}


type QuotaRpcResult = { data: unknown; error?: unknown };
type QuotaReserve = (
  tenant: string, capability: TenantAiCapability, provider: string, model: string, units: number,
) => Promise<QuotaRpcResult>;
type QuotaFinalize = (
  reservationId: string, success: boolean, provider: string, model: string, units: number,
) => Promise<QuotaRpcResult>;

function quotaRpcMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message ?? '');
  }
  return String(error ?? '');
}

/** Reserve quota atomically before contacting the provider. Failure is fail-closed. */
export async function reserveTenantAiQuota(
  serviceKey: string,
  tenantId: string,
  capability: TenantAiCapability,
  provider: string,
  model: string,
  reserve: QuotaReserve,
  units = 1,
): Promise<string> {
  if (!serviceKey.trim() || !tenantId.trim() || !provider.trim() || !model.trim()) {
    throw new ReaderError(503, 'Không đủ thông tin để đặt trước hạn mức AI.');
  }
  let result: QuotaRpcResult;
  try {
    result = await reserve(tenantId, capability, provider, model, units);
  } catch (error) {
    const message = quotaRpcMessage(error);
    if (/quota_exceeded/i.test(message)) throw new ReaderError(429, 'Nhà xe đã dùng hết hạn mức AI tháng này.');
    if (/model_not_allocated|policy_disabled/i.test(message)) throw new ReaderError(403, 'Model AI không còn được cấp cho nhà xe.');
    throw new ReaderError(503, 'Không thể đặt trước hạn mức AI; yêu cầu đã bị chặn an toàn.');
  }
  if (result.error) {
    const message = quotaRpcMessage(result.error);
    if (/quota_exceeded/i.test(message)) throw new ReaderError(429, 'Nhà xe đã dùng hết hạn mức AI tháng này.');
    if (/model_not_allocated|policy_disabled/i.test(message)) throw new ReaderError(403, 'Model AI không còn được cấp cho nhà xe.');
    throw new ReaderError(503, 'Không thể đặt trước hạn mức AI; yêu cầu đã bị chặn an toàn.');
  }
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as
    | { reservation_id?: unknown } | null | undefined;
  const id = typeof row?.reservation_id === 'string' ? row.reservation_id.trim() : '';
  if (!id) throw new ReaderError(503, 'Máy chủ không trả mã đặt trước hạn mức AI hợp lệ.');
  return id;
}

/** Finalize a reservation exactly once; unused units are released by the database. */
export async function finalizeTenantAiQuota(
  serviceKey: string,
  reservationId: string,
  success: boolean,
  provider: string,
  model: string,
  finalize: QuotaFinalize,
  units = 1,
): Promise<void> {
  if (!serviceKey.trim() || !reservationId.trim() || !provider.trim() || !model.trim()) {
    throw new ReaderError(503, 'Thiếu thông tin để chốt hạn mức AI.');
  }
  let result: QuotaRpcResult;
  try {
    result = await finalize(reservationId, success, provider, model, units);
  } catch {
    throw new ReaderError(503, 'Không thể chốt hạn mức AI; hệ thống đã chặn kết quả để tránh vượt hạn mức.');
  }
  if (result.error || result.data !== true) {
    throw new ReaderError(503, 'Không thể chốt hạn mức AI; lượt đặt trước đã hết hạn hoặc không còn hợp lệ.');
  }
}
