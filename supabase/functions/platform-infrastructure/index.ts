// Super Admin infrastructure API.
// Uses narrow public RPC bridges; never exposes the internal app schema or reads raw credentials.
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
