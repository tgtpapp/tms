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
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return json(500, { error: 'Thiếu cấu hình máy chủ' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const ctx = await callerContext(userClient);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action as string | undefined;

  switch (action) {
    case 'list': {
      ensurePlatformAdmin(ctx);
      // Đọc qua RPC (authenticated, RLS kiểm tra platform admin)
      const { data, error } = await userClient.rpc('infrastructure_list');
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'create_provider': {
      ensurePlatformAdmin(ctx);
      const categoryId = body.category_id as string | undefined;
      const name = body.name as string | undefined;
      const displayName = body.display_name as string | undefined;
      const adapterType = body.adapter_type as string | undefined;
      const endpoint = body.endpoint as string | undefined | null;
      const config = body.config as Record<string, unknown> | undefined | null;
      const credentials = body.credentials as Array<{ secret_key: string; value: string }> | undefined;

      if (!categoryId || !name || !displayName || !adapterType) {
        return json(400, { error: 'Thiếu category_id, name, display_name, adapter_type' });
      }

      const { data: provider, error: perr } = await admin
        .from('infrastructure_providers')
        .insert({
          category_id: categoryId,
          name: name.trim(),
          display_name: displayName.trim(),
          adapter_type: adapterType.trim(),
          endpoint: endpoint ?? null,
          is_active: true,
        })
        .select('id')
        .single();
      if (perr || !provider) return json(500, { error: perr?.message ?? 'Không tạo được nhà cung cấp' });

      // Ghi credentials (chỉ service_role)
      if (credentials && credentials.length > 0) {
        const rows = credentials.map((c) => ({
          provider_id: provider.id,
          secret_key: c.secret_key.trim(),
          encrypted_value: c.value.trim(), // lưu thô trong giai đoạn này; mã hóa sau khi có khóa KMS
        }));
        const { error: cerr } = await admin.from('provider_credentials').insert(rows);
        if (cerr) {
          // rollback provider
          await admin.from('infrastructure_providers').delete().eq('id', provider.id);
          return json(500, { error: cerr.message });
        }
      }

      return json(200, { provider_id: provider.id });
    }

    case 'update_provider': {
      ensurePlatformAdmin(ctx);
      const providerId = body.provider_id as string | undefined;
      const updates: Record<string, unknown> = {};
      if (body.display_name !== undefined) updates.display_name = body.display_name as string;
      if (body.endpoint !== undefined) updates.endpoint = body.endpoint ?? null;
      if (body.config !== undefined) updates.config = body.config;
      if (body.is_active !== undefined) updates.is_active = body.is_active === true;

      if (!providerId || Object.keys(updates).length === 0) {
        return json(400, { error: 'Thiếu provider_id hoặc trường cập nhật' });
      }

      const { error: uerr } = await admin
        .from('infrastructure_providers')
        .update(updates)
        .eq('id', providerId);
      if (uerr) return json(500, { error: uerr.message });
      return json(200, { ok: true });
    }

    case 'delete_provider': {
      ensurePlatformAdmin(ctx);
      const providerId = body.provider_id as string | undefined;
      if (!providerId) return json(400, { error: 'Thiếu provider_id' });
      const { error: derr } = await admin
        .from('infrastructure_providers')
        .delete()
        .eq('id', providerId);
      if (derr) return json(500, { error: derr.message });
      return json(200, { ok: true });
    }

    case 'check_health': {
      ensurePlatformAdmin(ctx);
      const componentId = body.component_id as string | undefined;
      if (!componentId) return json(400, { error: 'Thiếu component_id' });

      // Lấy thông tin component + credentials để kiểm tra kết nối
      const { data: comp, error: cerr } = await admin
        .from('infrastructure_components')
        .select('id, name, component_type, endpoint, config, provider_id')
        .eq('id', componentId)
        .single();
      if (cerr || !comp) return json(404, { error: 'Không tìm thấy thành phần' });

      const { data: creds, error: kcerr } = await admin
        .from('provider_credentials')
        .select('secret_key, encrypted_value')
        .eq('provider_id', comp.provider_id);
      if (kcerr) return json(500, { error: kcerr.message });

      const started = Date.now();
      let status: 'ok' | 'degraded' | 'down' = 'down';
      let message = '';

      try {
        // Kiểm tra đơn giản: gọi endpoint HEAD/GET nếu có
        if (comp.endpoint) {
          const res = await fetch(comp.endpoint, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
          const latency = Date.now() - started;
          if (res.ok) { status = 'ok'; message = `Kết nối OK (${latency} ms)`; }
          else if (res.status >= 500) { status = 'degraded'; message = `Máy chủ trả ${res.status}`; }
          else { status = 'down'; message = `Không kết nối (${res.status})`; }
        } else {
          status = 'degraded';
          message = 'Chưa cấu hình endpoint';
        }
      } catch (e) {
        status = 'down';
        message = e instanceof Error ? e.message : String(e);
      }

      const { error: herr } = await admin.from('infrastructure_health_checks').insert({
        component_id: componentId,
        status,
        latency_ms: Date.now() - started,
        message,
      });
      if (herr) return json(500, { error: herr.message });

      const { error: uerr } = await admin
        .from('infrastructure_components')
        .update({ status, last_checked: new Date().toISOString() })
        .eq('id', componentId);
      if (uerr) return json(500, { error: uerr.message });

      return json(200, { status, latency_ms: Date.now() - started, message });
    }

    case 'set_secret': {
      const providerId = body.provider_id as string | undefined;
      const secretKey = body.secret_key as string | undefined;
      const encryptedValue = body.encrypted_value as string | undefined;
      const tenantId = body.tenant_id as string | undefined | null;

      if (!providerId || !secretKey || !encryptedValue) {
        return json(400, { error: 'Thiếu provider_id, secret_key, encrypted_value' });
      }

      const vTenantId = ensureVaultAccess(ctx, tenantId);

      // Gọi RPC (chạy với ngữ cảnh người dùng, SECURITY DEFINER kiểm tra quyền Vault)
      const { error: serr } = await userClient.rpc('platform_provider_secret_set', {
        p_provider_id: providerId,
        p_secret_key: secretKey.trim(),
        p_encrypted_value: encryptedValue.trim(),
        p_tenant_id: vTenantId,
      });
      if (serr) return json(403, { error: serr.message });

      return json(200, { ok: true });
    }

    case 'get_secret_status': {
      const providerId = body.provider_id as string | undefined;
      const tenantId = body.tenant_id as string | undefined | null;

      if (!providerId) return json(400, { error: 'Thiếu provider_id' });

      const vTenantId = ensureVaultAccess(ctx, tenantId);

      const { data, error: serr } = await userClient.rpc('platform_provider_secret_status', {
        p_provider_id: providerId,
        p_tenant_id: vTenantId,
      });
      if (serr) return json(403, { error: serr.message });

      return json(200, data);
    }

    case 'revoke_secret': {
      const providerId = body.provider_id as string | undefined;
      const secretKey = body.secret_key as string | undefined;
      const tenantId = body.tenant_id as string | undefined | null;

      if (!providerId || !secretKey) {
        return json(400, { error: 'Thiếu provider_id hoặc secret_key' });
      }

      const vTenantId = ensureVaultAccess(ctx, tenantId);

      const { error: serr } = await userClient.rpc('platform_provider_secret_revoke', {
        p_provider_id: providerId,
        p_secret_key: secretKey.trim(),
        p_tenant_id: vTenantId,
      });
      if (serr) return json(403, { error: serr.message });

      return json(200, { ok: true });
    }

    default:
      return json(400, { error: 'Hành động không hợp lệ' });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
