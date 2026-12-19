// Helpers gọi RPC / Edge Function dành cho Super Admin (platform level).
// Mọi hàm đều kiểm tra is_platform_admin phía database trước khi thực hiện.
import { supabase, rpc, adminUsers, errMsg } from './supabase';

export interface TenantRow {
  id: string;
  code: string;
  name: string;
  status: 'pending' | 'active' | 'suspended';
  has_owner: boolean;
}

export interface PlatformHealth {
  backend: 'ok' | 'degraded' | 'down';
  database: 'ok' | 'degraded' | 'down';
  storage: 'ok' | 'degraded' | 'down';
  auth: 'ok' | 'degraded' | 'down';
  ai: 'ok' | 'degraded' | 'down';
  backup: 'ok' | 'degraded' | 'down';
  hosting: 'ok' | 'degraded' | 'down';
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
  status: 'ok' | 'degraded' | 'down';
  latency_ms: number;
  message: string;
}

/** Danh sách tất cả nhà xe (chỉ Super Admin). */
export async function listTenants(): Promise<TenantRow[]> {
  return rpc<TenantRow[]>('platform_tenants');
}

/** Thay đổi trạng thái nhà xe (active / suspended / pending). Chỉ Super Admin. */
export async function setTenantStatus(tenantId: string, status: 'active' | 'suspended' | 'pending'): Promise<void> {
  await rpc<void>('set_tenant_status', { p_tenant_id: tenantId, p_status: status });
}

/** Lấy sức khỏe hệ thống từ Edge Function platform-health (service_role đọc app.platform_stats). */
export async function fetchPlatformHealth(): Promise<PlatformHealth> {
  const { data, error } = await supabase.functions.invoke('platform-health', { body: {} });
  if (error) {
    return unknownHealth();
  }
  return data as PlatformHealth;
}

function unknownHealth(): PlatformHealth {
  const now = new Date().toISOString();
  return {
    backend: 'degraded',
    database: 'degraded',
    storage: 'degraded',
    auth: 'degraded',
    ai: 'degraded',
    backup: 'degraded',
    hosting: 'degraded',
    updated_at: now,
  };
}

/** Danh sách hạ tầng (category → provider → component). Chỉ Super Admin. */
export async function listInfrastructure(): Promise<InfraRow[]> {
  return rpc<InfraRow[]>('platform_infrastructure_list');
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

/** Gọi Edge Function riêng của Trung tâm di dời server. */
export async function invokeMigration<T = unknown>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('platform-migration', { body });
  if (error) {
    if (error instanceof Error) throw error;
    throw new Error(String(error));
  }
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


/* ===== OTP mời Chủ nhà xe (Mục 22.1) ===== */

export interface OwnerInviteRow {
  id: string;
  phone_masked: string;
  status: 'pending' | 'verified' | 'revoked';
  otp_attempts: number;
  last_sent_at: string | null;
  created_at: string;
  verified_at: string | null;
}

export interface OwnerInviteResult {
  invite_id: string;
  otp_once: string;
  expires_in_minutes: number;
  delivery: 'manual_relay';
}

/** Mời một số điện thoại làm Chủ nhà xe; trả về mã OTP hiển thị đúng một lần (chuyển tiếp qua kênh liên hệ). */
export async function inviteOwner(tenantId: string, phone: string): Promise<OwnerInviteResult> {
  return rpc<OwnerInviteResult>('platform_invite_owner', { p_tenant_id: tenantId, p_phone: phone });
}

/** Danh sách lời mời của một nhà xe (số điện thoại dạng che). */
export async function ownerInviteStatus(tenantId: string): Promise<OwnerInviteRow[]> {
  return rpc<OwnerInviteRow[]>('platform_invite_status', { p_tenant_id: tenantId });
}

export async function revokeOwnerInvite(inviteId: string): Promise<void> {
  await rpc<void>('platform_invite_revoke', { p_invite_id: inviteId });
}

/** Người được mời tự xác minh OTP để nhận vai trò Chủ nhà xe (gọi từ màn đăng nhập ứng dụng).
 * Sai mã: RPC trả {ok:false} (không raise) để bộ đếm chống dò mã được ghi nhận; hàm bọc thành lỗi cho UI. */
export async function claimOwner(input: { tenantCode: string; phone: string; otp: string; fullName: string }):
Promise<{ tenant_id: string; tenant_name: string }> {
  const res = await rpc<{ ok?: boolean; error?: string; tenant_id?: string; tenant_name?: string }>('platform_claim_owner', {
    p_tenant_code: input.tenantCode,
    p_phone: input.phone,
    p_otp: input.otp,
    p_full_name: input.fullName,
  });
  if (!res || res.ok === false) throw new Error(res?.error ?? 'Mã xác minh không đúng');
  return { tenant_id: res.tenant_id as string, tenant_name: res.tenant_name as string };
}

/* ===== API Key nền tảng trong Vault (Mục 23) ===== */

export interface ProviderSecretStatus {
  has_key: boolean;
  status?: 'active' | 'revoked';
  scope?: 'platform' | 'tenant';
  masked?: string;
  updated_at?: string | null;
  secret_in_vault?: boolean;
  last_tested_at?: string | null;
  last_test_status?: 'ok' | 'degraded' | 'down' | null;
  last_test_message?: string | null;
}

/** Lưu API Key vào Vault; chỉ trả trạng thái dạng che, không trả key. */
export async function setProviderSecret(providerId: string, apiKey: string,
                                        scope: 'platform' | 'tenant' = 'platform'):
Promise<{ ok: boolean; masked: string; provider_active: boolean }> {
  return rpc<{ ok: boolean; masked: string; provider_active: boolean }>('platform_provider_secret_set', {
    p_provider_id: providerId, p_api_key: apiKey, p_scope: scope,
  });
}

export async function providerSecretStatus(providerId: string): Promise<ProviderSecretStatus> {
  return rpc<ProviderSecretStatus>('platform_provider_secret_status', { p_provider_id: providerId });
}

export async function revokeProviderSecret(providerId: string): Promise<void> {
  await rpc<void>('platform_provider_secret_revoke', { p_provider_id: providerId });
}

/** Kiểm tra kết nối bằng lời gọi miễn phí (liệt kê model / HEAD endpoint) qua Edge Function. */
export async function testProviderKey(providerId: string): Promise<InfraHealthResult & { masked?: string }> {
  return invokeInfra<InfraHealthResult & { masked?: string }>({ action: 'test_provider_key', provider_id: providerId });
}

/** Lưu API Key riêng của TENANT (PHẦN II.1/IV.7): mỗi tenant key riêng, không dùng chung. */
export async function setTenantProviderSecret(providerId: string, tenantId: string, apiKey: string): Promise<{
  ok: boolean; masked: string; provider_active: boolean;
}> {
  return rpc<{ ok: boolean; masked: string; provider_active: boolean }>('platform_provider_secret_set', {
    p_provider_id: providerId, p_api_key: apiKey, p_scope: 'tenant', p_tenant_id: tenantId,
  });
}

/** Trạng thái key riêng của tenant (PHẦN II.1). */
export async function tenantProviderSecretStatus(providerId: string, tenantId: string): Promise<ProviderSecretStatus> {
  return rpc<ProviderSecretStatus>('platform_provider_secret_status', {
    p_provider_id: providerId, p_tenant_id: tenantId,
  });
}

/** Thu hồi key riêng của tenant (PHẦN II.1). */
export async function revokeTenantProviderSecret(providerId: string, tenantId: string): Promise<void> {
  await rpc<void>('platform_provider_secret_revoke', {
    p_provider_id: providerId, p_tenant_id: tenantId,
  });
}

export interface AiModelLog {
  id: string;
  tenant_id: string;
  caller_user: string | null;
  purpose: string;
  provider: string;
  model: string;
  fallback_state: string;
  status: string;
  latency_ms: number | null;
  error_message: string | null;
  created_at: string;
}

/** Nhật ký model AI thực tế đang chạy (AI Command Center — PHẦN V.10). */
export async function listAiModelLogs(limit = 100): Promise<AiModelLog[]> {
  const res = await rpc<{ ok: boolean; logs: AiModelLog[] }>('ai_model_log_list', { p_limit: limit });
  return res.logs ?? [];
}

/** Danh sách model Gemini xoay vòng (PHẦN IV.8). */
export async function geminiRotationList(): Promise<{
  ok: boolean; models: { model_id: string; priority: number; is_free_tier: boolean; is_paid: boolean; capability: string }[] | null;
}> {
  return rpc<{ ok: boolean; models: { model_id: string; priority: number; is_free_tier: boolean; is_paid: boolean; capability: string }[] | null }>(
    'gemini_rotation_list', { p_tenant_id: null },
  );
}

export { errMsg };
