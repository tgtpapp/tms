// Edge Function: Quản lý hạ tầng cho Super Admin (provider-independent).
// Chỉ Super Admin gọi. Credentials chỉ được ghi/đọc bằng service_role (frontend không đọc trực tiếp).
// Triển khai: supabase functions deploy platform-infrastructure
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function callerContext(userClient: SupabaseClient): Promise<{ user_id: string; is_platform_admin: boolean; tenant_id: string | null }> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  if (error || !data) throw new Error('Phiên đăng nhập không hợp lệ');
  const ctx = data as { user_id: string | null; tenant_id: string | null; is_platform_admin: boolean };
  if (!ctx.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  return { user_id: ctx.user_id, is_platform_admin: !!ctx.is_platform_admin, tenant_id: ctx.tenant_id ?? null };
}

function ensurePlatformAdmin(admin: { is_platform_admin: boolean }): void {
  if (!admin.is_platform_admin) throw new Error('Chỉ Super Admin');
}

// Kiểm tra quyền truy cập Vault: Super Admin được mọi scope;
// tenant chỉ được thao tác tenant của chính phiên đang xác thực.
function ensureVaultAccess(admin: { is_platform_admin: boolean; tenant_id: string | null }, pTenantId: string | null | undefined): string | null {
  if (admin.is_platform_admin) return pTenantId ?? null;
  if (pTenantId == null) throw new Error('Phải chỉ định tenant_id');
  if (admin.tenant_id == null || pTenantId !== admin.tenant_id) throw new Error('Không được truy cập Vault của tenant khác');
  return pTenantId;