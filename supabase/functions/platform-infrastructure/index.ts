// Super Admin infrastructure API.
// Uses narrow public RPC bridges; never exposes the internal app schema or reads raw credentials.
// Kiểm tra API Key đọc khóa từ Supabase Vault qua RPC service-only; không ghi khóa vào log/response.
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

async function callerContext(userClient: SupabaseClient): Promise<void> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  if (error || !data) throw new Error('Phiên đăng nhập không hợp lệ');
  const ctx = data as { user_id?: string | null; is_platform_admin?: boolean };
  if (!ctx.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  if (ctx.is_platform_admin !== true) throw new Error('Chỉ Super Admin');
}

function isPublicHttpsEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (host === '169.254.169.254') return false;
    return true;
  } catch {
    return false;
  }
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

  await callerContext(userClient);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  switch (body.action) {
    case 'list': {
      const { data, error } = await userClient.rpc('platform_infrastructure_list');
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'create_provider': {
      // Không nhận/lưu token ở phiên bản này. Bí mật chỉ được bật sau khi tích hợp Vault/KMS.
      if (Array.isArray(body.credentials) && body.credentials.length > 0) {
        return json(400, { error: 'Chưa bật lưu thông tin bí mật; không gửi API token hoặc service-role key vào đây.' });
      }
      const { data, error } = await userClient.rpc('platform_infrastructure_create_provider', {
        p_category_id: body.category_id,
        p_name: body.name,
        p_display_name: body.display_name,
        p_adapter_type: body.adapter_type,
        p_endpoint: body.endpoint ?? null,
        p_config: body.config ?? {},
      });
      if (error) return json(400, { error: error.message });
      return json(200, { provider_id: data });
    }

    case 'update_provider': {
      const { error } = await userClient.rpc('platform_infrastructure_update_provider', {
        p_provider_id: body.provider_id,
        p_display_name: body.display_name ?? null,
        p_endpoint: body.endpoint ?? null,
        p_config: body.config ?? null,
        p_is_active: typeof body.is_active === 'boolean' ? body.is_active : null,
      });
      if (error) return json(400, { error: error.message });
      return json(200, { ok: true });
    }

    case 'delete_provider': {
      const { error } = await userClient.rpc('platform_infrastructure_delete_provider', {
        p_provider_id: body.provider_id,
      });
      if (error) return json(400, { error: error.message });
      return json(200, { ok: true });
    }

    case 'test_provider_key': {
      // Kiểm tra kết nối API Key lưu trong Vault bằng lời gọi KHÔNG tính phí (liệt kê model / HEAD endpoint).
      const providerId = typeof body.provider_id === 'string' ? body.provider_id : '';
      if (!providerId) return json(400, { error: 'Thiếu provider_id' });
      if (!SERVICE_KEY) return json(500, { error: 'Máy chủ chưa cấu hình quyền đọc secret' });

      const { data: providerRows, error: providerError } = await userClient.rpc(
        'platform_infrastructure_get_provider',
        { p_provider_id: providerId },
      );
      if (providerError) return json(400, { error: providerError.message });
      const provider = Array.isArray(providerRows) ? providerRows[0] : providerRows;
      if (!provider) return json(404, { error: 'Không tìm thấy nhà cung cấp' });
      // Mục 23.3: provider đang OFF thì backend không thực hiện request mới.
      if (!provider.is_active) {
        return json(400, { error: 'Nhà cung cấp đang OFF. Bật nhà cung cấp trước khi kiểm tra key.' });
      }

      const serviceClient = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: apiKey, error: secretError } = await serviceClient.rpc('svc_platform_provider_secret', {
        p_provider_id: providerId,
      });
      if (secretError) return json(500, { error: 'Không đọc được secret từ Vault.' });
      if (!apiKey) return json(400, { error: 'Provider chưa có API Key. Hãy lưu key trước.' });

      const started = Date.now();
      let status: 'ok' | 'degraded' | 'down' = 'down';
      let message = '';
      try {
        const adapter = String(provider.adapter_type ?? '').toLowerCase();
        if (adapter === 'gemini' || adapter === 'google') {
          // Liệt kê model là lời gọi miễn phí — không tạo nội dung, không phát sinh chi phí.
          const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
            headers: { 'x-goog-api-key': apiKey },
            signal: AbortSignal.timeout(10_000),
          });
          const latency = Date.now() - started;
          if (response.ok) { status = 'ok'; message = `Khóa hợp lệ — đọc được danh sách model (${latency} ms)`; }
          else if (response.status === 401 || response.status === 400) { status = 'down'; message = 'Khóa không hợp lệ hoặc sai định dạng'; }
          else if (response.status === 403) { status = 'down'; message = 'Khóa không có quyền hoặc chưa bật API tương ứng'; }
          else if (response.status === 429) { status = 'degraded'; message = 'Khóa hợp lệ nhưng đang hết hạn mức (quota)'; }
          else { status = 'down'; message = `Nhà cung cấp trả lỗi ${response.status}`; }
        } else {
          // Adapter khác: kiểm tra HEAD tới endpoint công khai của provider (nếu có cấu hình).
          if (!isPublicHttpsEndpoint(provider.endpoint)) {
            return json(400, { error: 'Provider này chưa cấu hình endpoint HTTPS công khai để kiểm tra tự động.' });
          }
          const response = await fetch(provider.endpoint, {
            method: 'HEAD',
            redirect: 'manual',
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(10_000),
          });
          const latency = Date.now() - started;
          if (response.ok) { status = 'ok'; message = `Kết nối OK (${latency} ms)`; }
          else if (response.status === 401 || response.status === 403) { status = 'down'; message = 'Khóa bị từ chối bởi nhà cung cấp'; }
          else if (response.status === 429) { status = 'degraded'; message = 'Đang hết hạn mức (quota)'; }
          else { status = 'down'; message = `Không kết nối được (${response.status})`; }
        }
      } catch (cause) {
        status = 'down';
        message = cause instanceof Error ? cause.message : String(cause);
      }

      const { error: saveError } = await userClient.rpc('platform_provider_secret_record_test', {
        p_provider_id: providerId,
        p_status: status,
        p_message: message,
      });
      if (saveError) return json(500, { error: saveError.message });
      const { data: secretStatus } = await userClient.rpc('platform_provider_secret_status', {
        p_provider_id: providerId,
      });
      return json(200, {
        status,
        latency_ms: Date.now() - started,
        message,
        masked: (secretStatus as { masked?: string } | null)?.masked ?? '••••',
      });
    }

    case 'check_health': {
      const componentId = body.component_id;
      if (typeof componentId !== 'string' || !componentId) return json(400, { error: 'Thiếu component_id' });

      const { data: componentRows, error: componentError } = await userClient.rpc(
        'platform_infrastructure_get_component',
        { p_component_id: componentId },
      );
      if (componentError) return json(400, { error: componentError.message });
      const component = Array.isArray(componentRows) ? componentRows[0] : componentRows;
      if (!component) return json(404, { error: 'Không tìm thấy thành phần' });
      if (!isPublicHttpsEndpoint(component.endpoint)) {
        return json(400, { error: 'Endpoint phải là HTTPS công khai; từ chối địa chỉ nội bộ hoặc không hợp lệ.' });
      }

      const started = Date.now();
      let status: 'ok' | 'degraded' | 'down' = 'down';
      let message = '';
      try {
        const response = await fetch(component.endpoint, {
          method: 'HEAD',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        });
        const latency = Date.now() - started;
        if (response.ok) { status = 'ok'; message = `Kết nối OK (${latency} ms)`; }
        else if (response.status >= 500) { status = 'degraded'; message = `Máy chủ trả ${response.status}`; }
        else { status = 'down'; message = `Không kết nối (${response.status})`; }
      } catch (cause) {
        status = 'down';
        message = cause instanceof Error ? cause.message : String(cause);
      }

      const { error: saveError } = await userClient.rpc('platform_infrastructure_record_health', {
        p_component_id: componentId,
        p_status: status,
        p_latency_ms: Date.now() - started,
        p_message: message,
      });
      if (saveError) return json(500, { error: saveError.message });
      return json(200, { status, latency_ms: Date.now() - started, message });
    }

    default:
      return json(400, { error: 'Hành động không hợp lệ' });
  }
}

export default async (req: Request): Promise<Response> => {
  try {
    return await handle(req);
  } catch (cause) {
    return json(403, { error: cause instanceof Error ? cause.message : 'Không được phép' });
  }
};
