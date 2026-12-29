// Helpers gọi RPC / Edge Function dành cho Super Admin (platform level).
// Mọi hàm đều kiểm tra is_platform_admin phía database trước khi thực hiện.
import { supabase, rpc, adminUsers, errMsg } from './supabase';

export type AiCostStatus = 'free_verified' | 'free_quota' | 'paid' | 'trial_quota' | 'unknown';
export type AiConnectionStatus = 'unconfigured' | 'configured' | 'connected' | 'failed' | 'disabled';

export interface PlatformAiModel {
  id: string;
  provider: string;
  model_id: string;
  display_name: string | null;
  capability: 'text' | 'image' | 'audio' | 'embedding';
  cost_status: AiCostStatus;
  free_tier: boolean;
  enabled: boolean;
  production_allowed: boolean;
  fallback_priority: number;
  free_source_url: string | null;
  pricing_source_url: string | null;
  input_price_per_million: number | string | null;
  output_price_per_million: number | string | null;
  context_window: number | null;
  max_output_tokens: number | null;
  connection_status: AiConnectionStatus;
  last_checked_at: string | null;
  last_check_latency_ms: number | null;
  last_check_error_code: string | null;
  free_verified_at: string | null;
  free_verified_by: string | null;
  updated_at: string;
}

export interface PlatformAiProviderStatus {
  provider: string;
  infra_provider_id: string | null;
  infra_is_active: boolean | null;
  has_platform_key: boolean;
  platform_key_updated_at: string | null;
  registered_models: number;
  enabled_models: number;
  production_models: number;
  connected_models: number;
  last_checked_at: string | null;
  connection_status: AiConnectionStatus;
}

export interface PlatformAiDispatchPolicy {
  capability: 'text' | 'image' | 'audio' | 'embedding';
  primary_model_id: string | null;
  fallback_model_ids: string[];
  allow_paid_fallback: boolean;
  free_first: boolean;
  max_attempts: number;
  timeout_ms: number;
  updated_at: string;
}

export interface PlatformAiOperationLog {
  id: number;
  created_at: string;
  tenant_id: string | null;
  provider: string;
  model_id: string;
  capability: string;
  status: 'success' | 'failed';
  latency_ms: number | null;
  fallback_count: number;
  fallback_reason: string | null;
  error_code: string | null;
}

export interface PlatformAiCheckResult {
  provider: string;
  status: 'connected' | 'failed';
  error_code: string | null;
  latency_ms: number;
  message: string;
}

export interface TenantRow {
  id: string;
  code: string;
  name: string;
  status: 'pending' | 'active' | 'suspended';
  has_owner: boolean;
  owner_pending: boolean;
  subscription_plan: 'trial' | 'basic' | 'premium';
  trial_started_at: string | null;
  trial_ends_at: string | null;
  subscription_expires_at: string | null;
  gemini_connected: boolean;
  gemini_model: string | null;
}

export interface PlatformHealth {
  backend: 'ok' | 'degraded' | 'down' | 'unknown';
  database: 'ok' | 'degraded' | 'down' | 'unknown';
  storage: 'ok' | 'degraded' | 'down' | 'unknown';
  auth: 'ok' | 'degraded' | 'down' | 'unknown';
  ai: 'ok' | 'degraded' | 'down' | 'unknown';
  backup: 'ok' | 'degraded' | 'down' | 'unknown';
  hosting: 'ok' | 'degraded' | 'down' | 'unknown';
  updated_at: string | null;
}

export interface InfraRow {
  id: string;
  category_id: string;
  category_code: string;
  category_name: string;
  provider_id: string | null;
  provider_name: string | null;
  provider_display_name: string | null;
  adapter_type: string | null;
  component_id: string | null;
  component_name: string | null;
  component_type: string | null;
  status: string | null;
  endpoint: string | null;
  last_checked: string | null;
}

export interface InfraHealthResult {
  status: 'ok' | 'degraded' | 'down' | 'unknown';
  latency_ms: number;
  message: string;
}

/** Danh mục model AI cấp nền tảng; RPC tự xác minh Super Admin phía database. */
export async function listPlatformAiModels(): Promise<PlatformAiModel[]> {
  return rpc<PlatformAiModel[]>('platform_ai_model_registry_list');
}

export interface SavePlatformAiModelInput {
  provider: string;
  model_id: string;
  display_name?: string | null;
  capability: PlatformAiModel['capability'];
  cost_status: AiCostStatus;
  enabled: boolean;
  production_allowed: boolean;
  fallback_priority: number;
  free_source_url?: string | null;
  pricing_source_url?: string | null;
  input_price_per_million?: number | null;
  output_price_per_million?: number | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
}

export async function savePlatformAiModel(model: SavePlatformAiModelInput): Promise<string> {
  return rpc<string>('platform_ai_model_registry_upsert', {
    p_provider: model.provider,
    p_model_id: model.model_id,
    p_capability: model.capability,
    p_free_tier: model.cost_status === 'free_verified',
    p_enabled: model.enabled,
    p_fallback_priority: model.fallback_priority,
    p_free_source_url: model.cost_status === 'free_verified' ? (model.free_source_url ?? model.pricing_source_url ?? null) : null,
    p_display_name: model.display_name ?? null,
    p_cost_status: model.cost_status,
    p_pricing_source_url: model.pricing_source_url ?? null,
    p_input_price_per_million: model.input_price_per_million ?? null,
    p_output_price_per_million: model.output_price_per_million ?? null,
    p_context_window: model.context_window ?? null,
    p_max_output_tokens: model.max_output_tokens ?? null,
    p_production_allowed: model.production_allowed,
  });
}

/** Trạng thái 4 nhà cung cấp AI đã phê duyệt + khóa nền tảng (không trả giá trị khóa). */
export async function listPlatformAiProviderStatus(): Promise<PlatformAiProviderStatus[]> {
  return rpc<PlatformAiProviderStatus[]>('platform_ai_provider_status_list');
}

/** Chính sách điều phối theo năng lực (model chính + dự phòng + giới hạn chi phí). */
export async function listPlatformAiDispatchPolicies(): Promise<PlatformAiDispatchPolicy[]> {
  return rpc<PlatformAiDispatchPolicy[]>('platform_ai_dispatch_policy_get');
}

export async function savePlatformAiDispatchPolicy(policy: {
  capability: PlatformAiDispatchPolicy['capability'];
  primaryModelId: string | null;
  fallbackModelIds: string[];
  allowPaidFallback: boolean;
  freeFirst: boolean;
  maxAttempts: number;
  timeoutMs: number;
}): Promise<void> {
  await rpc<void>('platform_ai_dispatch_policy_set', {
    p_capability: policy.capability,
    p_primary_model_id: policy.primaryModelId,
    p_fallback_model_ids: policy.fallbackModelIds,
    p_allow_paid_fallback: policy.allowPaidFallback,
    p_free_first: policy.freeFirst,
    p_max_attempts: policy.maxAttempts,
    p_timeout_ms: policy.timeoutMs,
  });
}

/** Nhật ký vận hành AI cấp nền tảng (chỉ mã đã làm sạch). */
export async function listPlatformAiOperationLogs(limit = 50): Promise<PlatformAiOperationLog[]> {
  return rpc<PlatformAiOperationLog[]>('platform_ai_operation_logs_list', { p_limit: limit });
}

/** Kiểm tra kết nối provider bằng endpoint liệt kê model (không sinh token) qua Edge Function. */
export async function checkPlatformAiProvider(provider: string): Promise<PlatformAiCheckResult> {
  return invokeInfra<PlatformAiCheckResult>({ action: 'ai_provider_check', provider });
}

/** Danh sách tất cả nhà xe (chỉ Super Admin). */
export async function listTenants(): Promise<TenantRow[]> {
  return rpc<TenantRow[]>('platform_tenants_admin_list');
}

export async function createPlatformTenant(input: { code: string; name: string; legalName?: string; taxCode?: string; plan: 'trial' | 'basic' | 'premium'; trialDays: number }): Promise<string> {
  return rpc<string>('platform_create_tenant', {
    p_code: input.code, p_name: input.name, p_legal_name: input.legalName || null,
    p_tax_code: input.taxCode || null, p_plan: input.plan, p_trial_days: input.trialDays,
  });
}

export async function setTenantSubscription(input: { tenantId: string; plan: 'trial' | 'basic' | 'premium'; trialDays: number; expiresAt: string | null; reason: string }): Promise<void> {
  return rpc<void>('platform_tenant_subscription_set', {
    p_tenant_id: input.tenantId, p_plan: input.plan, p_trial_days: input.trialDays,
    p_subscription_expires_at: input.expiresAt,
    p_reason: input.reason,
  });
}

export async function configureTenantGemini(input: { tenantId: string; apiKey: string; model: string }): Promise<{ connected: boolean; model: string }> {
  return rpc<{ connected: boolean; model: string }>('platform_tenant_gemini_configure', {
    p_tenant_id: input.tenantId, p_api_key: input.apiKey, p_model: input.model,
  });
}

export async function disconnectTenantGemini(tenantId: string): Promise<void> {
  return rpc<void>('platform_tenant_gemini_disconnect', { p_tenant_id: tenantId });
}

/** Thay đổi trạng thái nhà xe (active / suspended / pending). Chỉ Super Admin. */
export async function setTenantStatus(
  tenantId: string,
  status: 'active' | 'suspended' | 'pending',
  reason: string,
): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do thay đổi trạng thái nhà xe');
  await rpc<void>('set_tenant_status', {
    p_tenant_id: tenantId,
    p_status: status,
    p_reason: reason.trim(),
  });
}

/** Lấy sức khỏe nền tảng trực tiếp qua RPC đã kiểm tra is_platform_admin trong database.
 * Không phụ thuộc Edge Function platform-health (tránh lỗi gateway/WORKER_RESOURCE_LIMIT).
 */
export async function fetchPlatformHealth(): Promise<PlatformHealth> {
  const rows = await rpc<Array<{ key: string; value: unknown; updated_at: string }>>('platform_health_stats');
  const stats: Record<string, unknown> = {};
  let telemetryUpdatedAt: string | null = null;
  for (const row of rows ?? []) {
    stats[row.key] = row.value;
    if (!telemetryUpdatedAt || new Date(row.updated_at).getTime() > new Date(telemetryUpdatedAt).getTime()) {
      telemetryUpdatedAt = row.updated_at;
    }
  }
  const neon = stats.neon as { ok?: boolean; configured?: boolean } | undefined;
  const telemetryAge = telemetryUpdatedAt ? Date.now() - new Date(telemetryUpdatedAt).getTime() : Number.POSITIVE_INFINITY;
  const telemetryFresh = Number.isFinite(telemetryAge) && telemetryAge >= 0 && telemetryAge <= 30 * 60 * 60 * 1000;
  let backup: PlatformHealth['backup'] = 'unknown';
  if (neon?.configured === false || (neon && neon.ok === false)) backup = 'degraded';
  else if (neon?.ok === true && telemetryFresh) backup = 'ok';
  else if (neon) backup = 'degraded';
  // RPC chỉ trả dữ liệu sau khi request đã tới Supabase, PostgreSQL xử lý thành công
  // và JWT hiện tại được xác thực là Super Admin. Các dịch vụ không có probe riêng vẫn unknown.
  return {
    backend: 'ok', database: 'ok', storage: 'unknown', auth: 'ok',
    ai: 'unknown', backup, hosting: 'unknown', updated_at: new Date().toISOString(),
  };
}


/** Danh sách hạ tầng (category → provider → component). Chỉ Super Admin. */
export async function listInfrastructure(): Promise<InfraRow[]> {
  return rpc<InfraRow[]>('platform_infrastructure_list');
}

/** Thông tin trạng thái API Key Vault (không trả plaintext). */
export interface ProviderSecretStatus {
  has_secret: boolean;
  scope: 'platform' | 'tenant';
  tenant_id: string | null;
  updated_at: string | null;
}

/** Lưu/ghi đè API Key; RPC chuyển giá trị trực tiếp vào Supabase Vault, không lưu plaintext trong bảng ứng dụng. */
export async function setProviderSecret({
  providerId,
  secretKey,
  encryptedValue,
  tenantId,
}: {
  providerId: string;
  secretKey: string;
  encryptedValue: string;
  tenantId?: string | null;
}): Promise<void> {
  await rpc<void>('platform_provider_secret_set', {
    p_provider_id: providerId,
    p_secret_key: secretKey,
    p_encrypted_value: encryptedValue,
    p_tenant_id: tenantId ?? null,
  });
}

/** Xem trạng thái API Key (không trả plaintext). */
export async function getProviderSecretStatus({
  providerId,
  tenantId,
}: {
  providerId: string;
  tenantId?: string | null;
}): Promise<ProviderSecretStatus> {
  const rows = await rpc<ProviderSecretStatus[]>('platform_provider_secret_status', {
    p_provider_id: providerId,
    p_tenant_id: tenantId ?? null,
  });
  return rows[0] ?? {
    has_secret: false,
    scope: tenantId ? 'tenant' : 'platform',
    tenant_id: tenantId ?? null,
    updated_at: null,
  };
}

/** Thu hồi (xóa) API Key khỏi Vault. */
export async function revokeProviderSecret({
  providerId,
  secretKey,
  tenantId,
}: {
  providerId: string;
  secretKey: string;
  tenantId?: string | null;
}): Promise<void> {
  await rpc<void>('platform_provider_secret_revoke', {
    p_provider_id: providerId,
    p_secret_key: secretKey,
    p_tenant_id: tenantId ?? null,
  });
}

/** Gọi Edge Function platform-infrastructure (chỉ Super Admin). */
export async function invokeInfra<T = unknown>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('platform-infrastructure', { body });
  if (error) {
    if (error instanceof Error) throw error;
    throw new Error(String(error));
  }
  return data as T;
}

/** Gọi Edge Function riêng cho điều phối di dời nền tảng. */
export async function invokeMigration<T = unknown>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('platform-migration', { body });
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return data as T;
}

/** Tạo chủ nhà xe cho một nhà xe chưa có chủ (gắn vào Edge Function admin-users hiện có). */
export async function createTenantOwner({
  tenantId,
  phone,
  fullName,
  password,
}: {
  tenantId: string;
  phone: string;
  fullName: string;
  password: string;
}): Promise<void> {
  await adminUsers<void>({
    action: 'create_tenant_owner',
    tenant_id: tenantId,
    phone,
    full_name: fullName,
    password,
  });
}

/** Danh sách tài khoản Super Admin (chỉ Super Admin). */
export interface PlatformAdminRow {
  user_id: string;
  email: string;
  created_at: string;
}

export async function listPlatformAdmins(): Promise<PlatformAdminRow[]> {
  return rpc<PlatformAdminRow[]>('platform_admins_list');
}

/** Thu hồi quyền Super Admin của một tài khoản (không thể thu hồi chính mình). */
export async function lockAdmin(targetUserId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do thu hồi quyền Super Admin');
  await rpc<void>('platform_lock_admin', { p_target_user_id: targetUserId, p_reason: reason.trim() });
}

/** Nhật ký kiểm toán cấp nền tảng (chỉ Super Admin). */
export interface PlatformAuditRow {
  id: number;
  tenant_id: string | null;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  detail: { old?: unknown; new?: unknown } | null;
  created_at: string;
}

export async function listPlatformAuditLogs({
  limit = 200,
  offset = 0,
}: { limit?: number; offset?: number } = {}): Promise<PlatformAuditRow[]> {
  return rpc<PlatformAuditRow[]>('platform_audit_logs_list', {
    p_limit: limit,
    p_offset: offset,
  });
}

/** Ghi nhật ký kiểm toán cấp nền tảng (chỉ Super Admin). */
export async function platformWriteAudit({
  action,
  entity,
  entityId,
  detail,
}: {
  action: string;
  entity: string;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}): Promise<void> {
  await rpc<void>('platform_write_audit', {
    p_action: action,
    p_entity: entity,
    p_entity_id: entityId ?? null,
    p_detail: detail ?? {},
  });
}

export { errMsg };
