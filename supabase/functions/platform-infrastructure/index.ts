// Edge Function: Quản lý hạ tầng nền tảng.
// Schema app không được expose cho PostgREST: mọi thao tác đi qua public RPC
// có kiểm tra Super Admin bên trong database. Ngoại lệ SA04 (ai_provider_check):
// đọc khóa nền tảng từ Vault qua RPC service_role chuyên dụng svc_platform_provider_secret,
// không bao giờ trả giá trị khóa về client.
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
      // SA04: kiểm tra kết nối provider AI bằng endpoint liệt kê model (không sinh token,
      // chi phí thấp nhất). Khóa nền tảng chỉ đọc ở phía máy chủ qua RPC service_role;
      // kết quả chỉ gồm trạng thái/mã lỗi đã làm sạch, không bao giờ trả khóa hay thân phản hồi.
      case 'ai_provider_check': {
        ensurePlatformAdmin(ctx);
        const provider = typeof body.provider === 'string' ? body.provider : '';
        if (!['gemini', 'groq', 'cloudflare', 'mistral'].includes(provider)) {
          return json(400, { error: 'Nhà cung cấp không nằm trong danh mục SA04' });
        }
        const started = Date.now();
        const record = async (connected: boolean, errorCode: string | null, message: string): Promise<Response> => {
          const latency = Date.now() - started;
          const { error } = await userClient.rpc('platform_ai_connection_record', {
            p_provider: provider, p_connected: connected, p_latency_ms: latency, p_error_code: errorCode,
          });
          if (error) return json(400, { error: error.message });
          return json(200, {
            provider, status: connected ? 'connected' : 'failed',
            error_code: errorCode, latency_ms: latency, message,
          });
        };

        // Dùng RPC trạng thái SA04 (không lọc is_active) để phân biệt "chưa đăng ký" với "đang tắt".
        const { data: statusRows } = await userClient.rpc('platform_ai_provider_status_list');
        const providerStatus = (Array.isArray(statusRows) ? statusRows : []).find(
          (r: { provider?: string }) => r.provider === provider,
        ) as { infra_provider_id?: string | null; infra_is_active?: boolean | null } | undefined;
        if (!providerStatus?.infra_provider_id) {
          return record(false, 'not_configured', 'Nhà cung cấp chưa được đăng ký trong hạ tầng nền tảng.');
        }
        if (providerStatus.infra_is_active === false) {
          return record(false, 'provider_disabled', 'Nhà cung cấp đang tắt trong SA04; bật lại để kiểm tra kết nối.');
        }
        const infraRow = { provider_id: providerStatus.infra_provider_id };
        if (!SERVICE_KEY) {
          return record(false, 'server_not_configured', 'Máy chủ chưa cấu hình quyền đọc khóa nền tảng.');
        }
        const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data: secretRows, error: secretError } = await svc.rpc('svc_platform_provider_secret', {
          p_provider_id: infraRow.provider_id, p_tenant_id: null,
        });
        if (secretError) {
          return record(false, 'secret_read_failed', 'Không đọc được trạng thái khóa nền tảng.');
        }
        const secrets = new Map<string, string>();
        for (const row of (Array.isArray(secretRows) ? secretRows : []) as Array<{ secret_key?: string; encrypted_value?: string }>) {
          if (row.secret_key && row.encrypted_value) secrets.set(row.secret_key, row.encrypted_value);
        }

        let probeUrl = '';
        let probeHeaders: Record<string, string> = {};
        if (provider === 'gemini') {
          const key = secrets.get('api_key') ?? '';
          if (!key) return record(false, 'not_configured', 'Chưa cấu hình API Key nền tảng cho Google Gemini.');
          probeUrl = 'https://generativelanguage.googleapis.com/v1beta/models';
          probeHeaders = { 'x-goog-api-key': key };
        } else if (provider === 'groq') {
          const key = secrets.get('api_key') ?? '';
          if (!key) return record(false, 'not_configured', 'Chưa cấu hình API Key nền tảng cho Groq.');
          probeUrl = 'https://api.groq.com/openai/v1/models';
          probeHeaders = { Authorization: `Bearer ${key}` };
        } else if (provider === 'mistral') {
          const key = secrets.get('api_key') ?? '';
          if (!key) return record(false, 'not_configured', 'Chưa cấu hình API Key nền tảng cho Mistral AI.');
          probeUrl = 'https://api.mistral.ai/v1/models';
          probeHeaders = { Authorization: `Bearer ${key}` };
        } else {
          const token = secrets.get('api_token') ?? '';
          const accountId = secrets.get('account_id') ?? '';
          if (!token || !accountId) {
            return record(false, 'not_configured', 'Chưa cấu hình đủ API Token/Account ID nền tảng cho Cloudflare Workers AI.');
          }
          probeUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=1`;
          probeHeaders = { Authorization: `Bearer ${token}` };
        }

        try {
          const res = await fetch(probeUrl, {
            method: 'GET', headers: probeHeaders, redirect: 'manual', signal: AbortSignal.timeout(8000),
          });
          if (res.ok) return record(true, null, `Kết nối thành công (HTTP ${res.status}).`);
          if (res.status === 401 || res.status === 403) return record(false, 'auth_failed', `Khóa bị từ chối (HTTP ${res.status}).`);
          if (res.status === 402) return record(false, 'billing_required', 'Tài khoản chưa có hạn mức/API usage (HTTP 402).');
          if (res.status === 404) return record(false, 'endpoint_not_found', 'Endpoint kiểm tra không tồn tại (HTTP 404).');
          if (res.status === 429) return record(false, 'quota_or_rate_limit', 'Khóa hợp lệ nhưng đã hết hạn mức (HTTP 429).');
          if (res.status >= 500) return record(false, 'temporary_provider_failure', `Nhà cung cấp lỗi tạm thời (HTTP ${res.status}).`);
          return record(false, 'provider_error', `Nhà cung cấp trả HTTP ${res.status}.`);
        } catch {
          return record(false, 'provider_unreachable', 'Không kết nối được nhà cung cấp.');
        }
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
