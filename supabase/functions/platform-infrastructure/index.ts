// Edge Function: Quản lý hạ tầng nền tảng.
// Schema app không được expose cho PostgREST: mọi thao tác đi qua public RPC
// có kiểm tra Super Admin bên trong database. Không dùng service_role ở đây.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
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
  const ctx = data as { user_id: string | null; tenant_id: string | null; is_platform_admin: boolean } | null;
  if (error || !ctx?.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  return { user_id: ctx.user_id, is_platform_admin: !!ctx.is_platform_admin, tenant_id: ctx.tenant_id ?? null };
}

function ensurePlatformAdmin(ctx: { is_platform_admin: boolean }): void {
  if (!ctx.is_platform_admin) throw new Error('Chỉ Super Admin');
}

function ensureVaultAccess(ctx: { is_platform_admin: boolean; tenant_id: string | null }, tenantId: string | null): string | null {
  if (ctx.is_platform_admin) return tenantId;
  if (!tenantId || ctx.tenant_id !== tenantId) throw new Error('Không được truy cập Vault của nhà xe khác');
  return tenantId;
}

function safeProbeUrl(value: string): URL {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const blocked = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || host === 'metadata.google.internal' ||
    host === '0.0.0.0' || host === '::1' || host.startsWith('127.') ||
    host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (url.protocol !== 'https:' || blocked) throw new Error('Endpoint kiểm tra phải là HTTPS công khai');
  return url;
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });
  if (!SUPABASE_URL || !ANON_KEY) return json(500, { error: 'Thiếu cấu hình máy chủ' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const ctx = await callerContext(userClient);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    switch (action) {
      case 'list': {
        ensurePlatformAdmin(ctx);
        const { data, error } = await userClient.rpc('platform_infrastructure_list');
        if (error) return json(400, { error: error.message });
        return json(200, data ?? []);
      }
      case 'create_provider': {
        ensurePlatformAdmin(ctx);
        if (Array.isArray(body.credentials) && body.credentials.length) {
          return json(400, { error: 'Hãy lưu API Key riêng qua chức năng Vault sau khi tạo nhà cung cấp.' });
        }
        const { data, error } = await userClient.rpc('platform_infrastructure_provider_create', {
          p_category_id: body.category_id,
          p_name: body.name,
          p_display_name: body.display_name,
          p_adapter_type: body.adapter_type,
          p_endpoint: body.endpoint ?? null,
          p_config: body.config && typeof body.config === 'object' ? body.config : {},
          p_component_name: body.component_name,
          p_component_type: body.component_type,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { provider_id: data });
      }
      case 'update_provider': {
        ensurePlatformAdmin(ctx);
        const { error } = await userClient.rpc('platform_infrastructure_provider_update', {
          p_provider_id: body.provider_id,
          p_display_name: body.display_name ?? null,
          p_endpoint: body.endpoint ?? null,
          p_config: body.config ?? null,
          p_is_active: body.is_active ?? null,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { ok: true });
      }
      case 'delete_provider': {
        ensurePlatformAdmin(ctx);
        const { error } = await userClient.rpc('platform_infrastructure_provider_delete', { p_provider_id: body.provider_id });
        if (error) return json(400, { error: error.message });
        return json(200, { ok: true });
      }
      case 'check_health': {
        ensurePlatformAdmin(ctx);
        const componentId = typeof body.component_id === 'string' ? body.component_id : '';
        if (!componentId) return json(400, { error: 'Thiếu component_id' });
        const { data: rows, error: readError } = await userClient.rpc('platform_infrastructure_component_get', { p_component_id: componentId });
        if (readError) return json(400, { error: readError.message });
        const comp = Array.isArray(rows) ? rows[0] : null;
        if (!comp) return json(404, { error: 'Không tìm thấy thành phần hạ tầng' });

        const started = Date.now();
        let status: 'ok' | 'degraded' | 'down' = 'down';
        let message = '';
        try {
          if (!comp.endpoint) {
            status = 'degraded';
            message = 'Chưa cấu hình HTTPS endpoint để kiểm tra';
          } else {
            const endpoint = safeProbeUrl(String(comp.endpoint));
            // Do not follow redirects: a public endpoint could redirect the probe to a private/internal host.
            // Treat redirects as a degraded health result rather than risking an SSRF via redirect chains.
            let response = await fetch(endpoint, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
            if (response.status === 405) response = await fetch(endpoint, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
            const latency = Date.now() - started;
            if (response.ok) { status = 'ok'; message = `Endpoint phản hồi HTTP ${response.status} (${latency} ms)`; }
            else if (response.status >= 500) { status = 'down'; message = `Dịch vụ trả HTTP ${response.status}`; }
            else { status = 'degraded'; message = `Endpoint phản hồi HTTP ${response.status}; cần xác nhận health path/quyền truy cập`; }
          }
        } catch (error) {
          status = 'down';
          message = error instanceof Error ? error.message : String(error);
        }

        const { error: recordError } = await userClient.rpc('platform_infrastructure_health_record', {
          p_component_id: componentId, p_status: status, p_latency_ms: Date.now() - started, p_message: message,
        });
        if (recordError) return json(400, { error: recordError.message });
        return json(200, { status, latency_ms: Date.now() - started, message });
      }
      case 'set_secret': {
        const providerId = typeof body.provider_id === 'string' ? body.provider_id : '';
        const secretKey = typeof body.secret_key === 'string' ? body.secret_key.trim() : '';
        const secretValue = typeof body.encrypted_value === 'string' ? body.encrypted_value.trim() : '';
        const tenantId = typeof body.tenant_id === 'string' ? body.tenant_id : null;
        if (!providerId || !secretKey || !secretValue) return json(400, { error: 'Thiếu provider_id, secret_key hoặc API Key' });
        const allowedTenantId = ensureVaultAccess(ctx, tenantId);
        const { error } = await userClient.rpc('platform_provider_secret_set', {
          p_provider_id: providerId, p_secret_key: secretKey, p_encrypted_value: secretValue, p_tenant_id: allowedTenantId,
        });
        if (error) return json(403, { error: error.message });
        return json(200, { ok: true });
      }
      case 'get_secret_status': {
        const providerId = typeof body.provider_id === 'string' ? body.provider_id : '';
        const tenantId = typeof body.tenant_id === 'string' ? body.tenant_id : null;
        if (!providerId) return json(400, { error: 'Thiếu provider_id' });
        const allowedTenantId = ensureVaultAccess(ctx, tenantId);
        const { data, error } = await userClient.rpc('platform_provider_secret_status', {
          p_provider_id: providerId, p_tenant_id: allowedTenantId,
        });
        if (error) return json(403, { error: error.message });
        return json(200, data);
      }
      case 'revoke_secret': {
        const providerId = typeof body.provider_id === 'string' ? body.provider_id : '';
        const secretKey = typeof body.secret_key === 'string' ? body.secret_key.trim() : '';
        const tenantId = typeof body.tenant_id === 'string' ? body.tenant_id : null;
        if (!providerId || !secretKey) return json(400, { error: 'Thiếu provider_id hoặc secret_key' });
        const allowedTenantId = ensureVaultAccess(ctx, tenantId);
        const { error } = await userClient.rpc('platform_provider_secret_revoke', {
          p_provider_id: providerId, p_secret_key: secretKey, p_tenant_id: allowedTenantId,
        });
        if (error) return json(403, { error: error.message });
        return json(200, { ok: true });
      }
      default:
        return json(400, { error: 'Hành động không hợp lệ' });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi xử lý yêu cầu hạ tầng';
    return json(message === 'Chỉ Super Admin' ? 403 : 400, { error: message });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
