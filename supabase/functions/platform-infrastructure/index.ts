// Edge Function: Quản lý hạ tầng cho Super Admin (provider-independent).
// Chỉ Super Admin gọi. Bí mật được lưu trong Supabase Vault; bảng ứng dụng chỉ giữ Vault ID.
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
          config: config ?? {},
          is_active: true,
        })
        .select('id')
        .single();
      if (perr || !provider) return json(500, { error: perr?.message ?? 'Không tạo được nhà cung cấp' });

      // Không ghi credential trực tiếp vào bảng ứng dụng. Mọi bí mật phải đi qua
      // platform_provider_secret_set; RPC này lưu giá trị bằng vault.create_secret/update_secret.
      if (credentials && credentials.length > 0) {
        await admin.from('infrastructure_providers').delete().eq('id', provider.id);
        return json(400, { error: 'Không hỗ trợ gửi credentials khi tạo provider. Hãy lưu từng khóa qua API Key Vault.' });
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

      // Health probe hiện chỉ kiểm tra endpoint công khai; không đọc bí mật khi chưa có adapter xác thực.
      const { data: comp, error: cerr } = await admin
        .from('infrastructure_components')
        .select('id, name, component_type, endpoint, config, provider_id')
        .eq('id', componentId)
        .single();
      if (cerr || !comp) return json(404, { error: 'Không tìm thấy thành phần' });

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

    case 'create_job': {
      ensurePlatformAdmin(ctx);
      const scope = body.scope as string;
      const allowedScopes = ['frontend', 'frontend_backend', 'database', 'storage', 'authentication', 'tenants', 'platform'];
      if (!allowedScopes.includes(scope)) return json(400, { error: 'Phạm vi di dời không hợp lệ' });
      const sourceRef = typeof body.source_ref === 'string' ? body.source_ref.trim() : null;
      const destRef = typeof body.dest_ref === 'string' ? body.dest_ref.trim() : null;
      if (!sourceRef || !destRef) return json(400, { error: 'Phải khai báo rõ nguồn và đích di dời' });
      const appDb = admin.schema('app');
      const { data: created, error: createError } = await appDb.from('migration_jobs')
        .insert({ scope, source_ref: sourceRef, dest_ref: destRef, config: {}, created_by: ctx.user_id, started_at: new Date().toISOString() })
        .select('id, scope, status').single();
      if (createError || !created) return json(500, { error: createError?.message ?? 'Không tạo được job di dời' });
      const names = ['Chọn nguồn và đích', 'Kiểm tra trước khi di dời', 'Lập kế hoạch di dời', 'Backup và Dry Run', 'Di dời', 'Kiểm thử server mới', 'Cutover', 'Rollback'];
      const { error: stepError } = await appDb.from('migration_steps').insert(names.map((step_name, i) => ({ job_id: created.id, step_number: i + 1, step_name })));
      if (stepError) {
        await appDb.from('migration_jobs').delete().eq('id', created.id);
        return json(500, { error: stepError.message });
      }
      return json(200, { job_id: created.id, scope: created.scope, status: created.status });
    }

    case 'get_steps': {
      ensurePlatformAdmin(ctx);
      const jobId = body.job_id as string;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin.schema('app').from('migration_steps')
        .select('step_number, step_name, status, detail, error_message, started_at, completed_at')
        .eq('job_id', jobId).order('step_number');
      if (error) return json(500, { error: error.message });
      return json(200, data ?? []);
    }

    case 'get_tenants': {
      ensurePlatformAdmin(ctx);
      const jobId = body.job_id as string;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin.schema('app').from('migration_job_tenants')
        .select('id, tenant_id, status').eq('job_id', jobId).order('tenant_id');
      if (error) return json(500, { error: error.message });
      return json(200, data ?? []);
    }

    case 'get_assets': {
      ensurePlatformAdmin(ctx);
      const jobId = body.job_id as string;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin.schema('app').from('migration_job_assets')
        .select('id, asset_type, asset_name, status, detail').eq('job_id', jobId).order('asset_type');
      if (error) return json(500, { error: error.message });
      return json(200, data ?? []);
    }

    case 'add_tenant': {
      ensurePlatformAdmin(ctx);
      const jobId = body.job_id as string;
      const tenantRef = typeof body.tenant_id === 'string' ? body.tenant_id.trim() : '';
      if (!jobId || !tenantRef) return json(400, { error: 'Thiếu job_id hoặc mã nhà xe' });
      const tenantQuery = admin.from('tenants').select('id, code');
      const { data: tenant, error: tenantError } = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantRef)
        ? await tenantQuery.eq('id', tenantRef).maybeSingle()
        : await tenantQuery.eq('code', tenantRef).maybeSingle();
      if (tenantError || !tenant) return json(404, { error: 'Không tìm thấy nhà xe theo ID hoặc mã đã nhập' });
      const { error: insertError } = await admin.schema('app').from('migration_job_tenants')
        .insert({ job_id: jobId, tenant_id: tenant.id });
      if (insertError) return json(409, { error: insertError.message });
      return json(200, { ok: true, tenant_id: tenant.id, code: tenant.code });
    }

    case 'update_step': {
      ensurePlatformAdmin(ctx);
      const jobId = body.job_id as string;
      const stepNumber = Number(body.step_number);
      const status = body.status as string;
      const allowedStatuses = ['pending', 'running', 'ok', 'failed', 'skipped'];
      if (!jobId || !Number.isInteger(stepNumber) || stepNumber < 1 || stepNumber > 8 || !allowedStatuses.includes(status)) {
        return json(400, { error: 'Thông tin cập nhật bước không hợp lệ' });
      }
      const detail = body.detail && typeof body.detail === 'object' ? body.detail : {};
      const errorMessage = typeof body.error_message === 'string' ? body.error_message : null;
      const { data: existing, error: lookupError } = await admin.schema('app').from('migration_jobs')
        .select('id').eq('id', jobId).maybeSingle();
      if (lookupError || !existing) return json(404, { error: 'Không tìm thấy job di dời' });
      const { error: updateError } = await admin.schema('app').from('migration_steps').update({
        status, detail, error_message: errorMessage,
        started_at: status === 'running' ? new Date().toISOString() : undefined,
        completed_at: ['ok', 'failed', 'skipped'].includes(status) ? new Date().toISOString() : null,
      }).eq('job_id', jobId).eq('step_number', stepNumber);
      if (updateError) return json(500, { error: updateError.message });
      if (status === 'failed') {
        await admin.schema('app').from('migration_jobs').update({ status: 'failed', error_message: errorMessage }).eq('id', jobId);
      }
      return json(200, { ok: true });
    }

    default:
      return json(400, { error: 'Hành động không hợp lệ' });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
