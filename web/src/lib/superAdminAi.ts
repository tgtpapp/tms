// Super Admin SA04/SA05: provider/model registry, tenant allocations and AI checks.
import { supabase, rpc } from './supabase';

export type AiCapability = 'text' | 'image' | 'audio' | 'embedding';
export type AiPricingClass = 'free' | 'paid' | 'unverified';
export type AiCheckStatus = 'ok' | 'degraded' | 'down';

export interface PlatformAiModel {
  id: string; provider: string; model_id: string; capability: AiCapability;
  free_tier: boolean; enabled: boolean; fallback_priority: number;
  free_source_url: string | null; free_verified_at: string | null; free_verified_by: string | null;
  pricing_class: AiPricingClass; price_source_url: string | null; notes: string | null;
  last_check_status: AiCheckStatus | null; last_check_latency_ms: number | null;
  last_check_message: string | null; last_checked_at: string | null; updated_at: string;
}
export interface PlatformAiProvider {
  code: string; display_name: string; adapter: string; runtime_supported: boolean;
  capabilities: string[]; credential_scope: 'tenant' | 'platform' | 'both';
  free_tier_available: boolean; pricing_source_url: string | null; status: 'active' | 'disabled';
  notes: string | null; last_check_status: AiCheckStatus | null; last_check_latency_ms: number | null;
  last_check_message: string | null; last_checked_at: string | null;
  model_count: number; runtime_model_count: number; updated_at: string;
}
export interface TenantAiAllocation {
  tenant_id: string; code: string; name: string; tenant_status: string;
  policy_enabled: boolean; allowed_models: string[]; allow_paid_models: boolean;
  allow_unverified_models: boolean; monthly_request_quota: number | null;
  policy_updated_at: string | null; connected: boolean; active_model: string | null;
  month_requests: number; month_failures: number; quota_blocked: boolean;
}
export interface AiCheckRow {
  id: number; scope: 'provider' | 'model' | 'tenant_key'; provider: string;
  model_id: string | null; tenant_id: string | null; tenant_code: string | null;
  status: AiCheckStatus; latency_ms: number | null; http_status: number | null;
  message: string | null; checked_by: string | null; checked_at: string;
}
export interface AiConnectionTestResult {
  status: AiCheckStatus; provider: string; model: string | null; capability: string;
  latency_ms: number; http_status: number | null; message: string;
  recorded: boolean; recorded_error: string | null;
}
export async function listPlatformAiModels(): Promise<PlatformAiModel[]> {
  return rpc<PlatformAiModel[]>('platform_ai_model_registry_list');
}
export async function savePlatformAiModel(model: {
  provider: string; model_id: string; capability: AiCapability; free_tier: boolean;
  enabled: boolean; fallback_priority: number; free_source_url: string | null;
  price_source_url?: string | null; notes?: string | null;
}): Promise<string> {
  return rpc<string>('platform_ai_model_registry_upsert', {
    p_provider: model.provider, p_model_id: model.model_id, p_capability: model.capability,
    p_free_tier: model.free_tier, p_enabled: model.enabled, p_fallback_priority: model.fallback_priority,
    p_free_source_url: model.free_source_url, p_price_source_url: model.price_source_url?.trim() || null,
    p_notes: model.notes?.trim() || null,
  });
}
export async function setPlatformAiModelEnabled(provider: string, modelId: string, capability: AiCapability, enabled: boolean): Promise<void> {
  await rpc<void>('platform_ai_model_registry_set_enabled', { p_provider: provider, p_model_id: modelId, p_capability: capability, p_enabled: enabled });
}
export async function removePlatformAiModel(provider: string, modelId: string, capability: AiCapability): Promise<void> {
  await rpc<void>('platform_ai_model_registry_remove', { p_provider: provider, p_model_id: modelId, p_capability: capability });
}
export async function listAiProviders(): Promise<PlatformAiProvider[]> {
  return rpc<PlatformAiProvider[]>('platform_ai_provider_list');
}
export async function saveAiProvider(input: { code: string; displayName: string; adapter: string; status?: 'active' | 'disabled'; notes?: string | null; pricingSourceUrl?: string | null }): Promise<string> {
  return rpc<string>('platform_ai_provider_upsert', {
    p_code: input.code, p_display_name: input.displayName, p_adapter: input.adapter,
    p_status: input.status ?? 'active', p_notes: input.notes?.trim() || null,
    p_pricing_source_url: input.pricingSourceUrl?.trim() || null,
  });
}
export async function setAiProviderStatus(code: string, status: 'active' | 'disabled', reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do đổi trạng thái nhà cung cấp');
  await rpc<void>('platform_ai_provider_set_status', { p_code: code, p_status: status, p_reason: reason.trim() });
}
export async function listTenantAiAllocations(): Promise<TenantAiAllocation[]> {
  return rpc<TenantAiAllocation[]>('platform_tenant_ai_policy_list');
}
export interface TenantAiAllocationInput {
  tenantId: string; allowedModels: string[]; allowPaidModels: boolean;
  allowUnverifiedModels: boolean; monthlyRequestQuota: number | null;
  enabled: boolean; notes?: string | null;
}
export async function setTenantAiAllocation(input: TenantAiAllocationInput): Promise<Record<string, unknown>> {
  return rpc<Record<string, unknown>>('platform_tenant_ai_policy_set', {
    p_tenant_id: input.tenantId, p_allowed_models: input.allowedModels,
    p_allow_paid_models: input.allowPaidModels, p_monthly_request_quota: input.monthlyRequestQuota,
    p_enabled: input.enabled, p_allow_unverified_models: input.allowUnverifiedModels,
    p_notes: input.notes?.trim() || null,
  });
}
export async function revokeTenantAiAllocation(tenantId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do thu hồi AI của nhà xe');
  await rpc<void>('platform_tenant_ai_policy_revoke', { p_tenant_id: tenantId, p_reason: reason.trim() });
}
export async function listAiChecks(tenantId: string | null = null, limit = 50): Promise<AiCheckRow[]> {
  return rpc<AiCheckRow[]>('platform_ai_check_list', { p_tenant_id: tenantId, p_limit: limit });
}
export async function testTenantAiConnection(tenantId: string, capability: AiCapability = 'text'): Promise<AiConnectionTestResult> {
  const { data, error } = await supabase.functions.invoke('platform-ai-check', { body: { tenant_id: tenantId, capability } });
  if (error) { if (error instanceof Error) throw error; throw new Error(String(error)); }
  if (!data || typeof data !== 'object') throw new Error('Kết quả kiểm tra kết nối không hợp lệ');
  return data as AiConnectionTestResult;
}
