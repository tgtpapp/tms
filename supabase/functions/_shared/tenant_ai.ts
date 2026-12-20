import { ReaderError } from './doc_reader.ts';

export interface TenantGeminiSecret {
  apiKey: string;
  model: string;
  /** Chính sách model riêng của nhà xe do Super Admin đặt; [] = chưa khai báo (không thu hẹp). */
  allowedModels: string[];
}

type SecretRpcResult = { data: unknown; error?: unknown };
type SecretLoader = (tenantId: string) => Promise<SecretRpcResult>;
type ApprovedModelsLoader = (
  provider: string,
  capability: string,
) => Promise<SecretRpcResult>;

/** Load server-managed, explicitly free-approved models. Missing registry/migration fails closed. */
export async function loadApprovedFreeModels(
  serviceKey: string,
  provider: string,
  capability: string,
  load: ApprovedModelsLoader,
): Promise<string[]> {
  if (!serviceKey.trim()) return [];
  try {
    const result = await load(provider, capability);
    if (result.error) return [];
    const rows = Array.isArray(result.data) ? result.data : [];
    return [
      ...new Set(
        rows.filter((model): model is string => typeof model === 'string' && model.length <= 100),
      ),
    ];
  } catch {
    return [];
  }
}

/**
 * Resolve the authenticated tenant's Gemini secret.
 * null means the tenant has no connection row; infrastructure and malformed-secret
 * failures throw a sanitized 503 and must never be treated as "not configured".
 */
export async function resolveTenantGeminiSecret(
  serviceKey: string,
  tenantId: string,
  load: SecretLoader,
): Promise<TenantGeminiSecret | null> {
  if (!serviceKey.trim()) {
    throw new ReaderError(
      503,
      'Máy chủ chưa cấu hình quyền đọc khóa Gemini riêng.',
    );
  }
  if (!tenantId.trim()) {
    throw new ReaderError(
      503,
      'Không xác định được nhà xe để đọc cấu hình Gemini riêng.',
    );
  }

  let result: SecretRpcResult;
  try {
    result = await load(tenantId);
  } catch {
    throw new ReaderError(
      503,
      'Không thể đọc cấu hình Gemini riêng của nhà xe.',
    );
  }
  if (result.error) {
    throw new ReaderError(
      503,
      'Không đọc được cấu hình Gemini riêng của nhà xe.',
    );
  }

  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as
    | { api_key?: unknown; model?: unknown; allowed_models?: unknown }
    | null
    | undefined;
  if (!row) return null;

  const apiKey = typeof row.api_key === 'string' ? row.api_key.trim() : '';
  if (!apiKey) {
    throw new ReaderError(
      503,
      'Khóa Gemini riêng của nhà xe đang thiếu hoặc không hợp lệ.',
    );
  }
  const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim() : 'gemini-3.5-flash-lite';
  // Chính sách model riêng của nhà xe (nếu RPC trả về). Bỏ phần tử sai định dạng/thừa.
  const allowedModels = Array.isArray(row.allowed_models)
    ? [
      ...new Set(
        row.allowed_models
          .filter((value): value is string =>
            typeof value === 'string' && /^gemini-[0-9A-Za-z.-]{1,80}$/.test(value.trim())
          )
          .map((value) => value.trim()),
      ),
    ]
    : [];
  // RPC trả mảng = chính sách đã được khai báo (kể cả rỗng) ⇒ model chính bắt buộc nằm trong đó.
  // NULL/không có cột = chưa khai báo chính sách riêng ⇒ chỉ áp registry miễn phí của nền tảng.
  const policyDeclared = Array.isArray(row.allowed_models);
  if (policyDeclared && !allowedModels.includes(model)) {
    throw new ReaderError(
      503,
      'Model Gemini đang chọn không nằm trong danh sách model được quản trị viên cho phép.',
    );
  }
  return { apiKey, model, allowedModels };
}

/**
 * Allowlist chạy thật cho fallback model: giao giữa registry miễn phí của nền tảng và
 * chính sách riêng của nhà xe. Chỉ có một phía thì dùng phía đó; không có gì ⇒ rỗng (fail closed).
 */
export function effectiveGeminiAllowlist(
  platformApproved: readonly string[],
  tenantPolicy: readonly string[],
): string[] {
  const platform = [...new Set(platformApproved)];
  const tenant = [...new Set(tenantPolicy)];
  if (platform.length && tenant.length) {
    return platform.filter((model) => tenant.includes(model));
  }
  return platform.length ? platform : tenant;
}

/**
 * Chặn model chính chưa được Super Admin xác minh miễn phí trên registry nền tảng.
 * Registry chưa cấu hình (rỗng) thì giữ hành vi cũ để không làm gián đoạn nhà xe đang chạy;
 * ngay khi registry có dữ liệu, mọi model phải nằm trong danh sách duyệt.
 */
export function assertTenantModelApproved(
  model: string,
  platformApproved: readonly string[],
): void {
  if (!platformApproved.length) return;
  if (!platformApproved.includes(model)) {
    throw new ReaderError(
      503,
      'Model Gemini đang cấu hình chưa được Super Admin xác minh Free Tier trên nền tảng.',
    );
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
