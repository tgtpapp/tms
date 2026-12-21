import { ReaderError } from './doc_reader.ts';

export interface TenantGeminiSecret {
  apiKey: string;
  model: string;
  allowedModels: string[];
}

/** Fallback candidates must be approved both globally and for this tenant. */
export function intersectTenantApprovedModels(
  platformApproved: readonly string[],
  tenantAllowed: readonly string[],
): string[] {
  const tenantSet = new Set(tenantAllowed);
  return [...new Set(platformApproved)].filter((model) => tenantSet.has(model));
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
  const allowedModels = Array.isArray(row.allowed_models)
    ? row.allowed_models.filter((m): m is string => typeof m === 'string' && m.length > 0)
    : [];
  return { apiKey, model, allowedModels };
}

/** Status visibility: ai.use may be scoped; settings.edit must be tenant-wide. */
export function canReadTenantGeminiStatus(
  permissionCodes: readonly string[],
  tenantPermissionCodes: readonly string[],
): boolean {
  return permissionCodes.includes('ai.use') ||
    tenantPermissionCodes.includes('settings.edit');
}
