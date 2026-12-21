// Edge Function: Điều phối job di dời nền tảng.
// Không truy cập trực tiếp schema app hoặc dùng service_role; mọi thao tác ghi/đọc
// đi qua RPC public có kiểm tra app.is_platform_admin() trong database.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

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
    const { data, error: contextError } = await userClient.rpc('my_account_context').single();
    const context = data as { user_id: string | null; is_platform_admin: boolean } | null;
    if (contextError || !context?.user_id) return json(401, { error: 'Phiên đăng nhập không hợp lệ' });
    if (!context.is_platform_admin) return json(403, { error: 'Chỉ Super Admin' });

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    switch (action) {
      case 'create_job': {
        const scope = typeof body.scope === 'string' ? body.scope : '';
        const sourceRef = typeof body.source_ref === 'string' ? body.source_ref.trim() : '';
        const destRef = typeof body.dest_ref === 'string' ? body.dest_ref.trim() : '';
        const { data, error } = await userClient.rpc('platform_migration_create_job', {
          p_scope: scope, p_source_ref: sourceRef, p_dest_ref: destRef,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { job_id: data, status: 'draft', scope });
      }
      case 'list_jobs': {
        const { data, error } = await userClient.rpc('platform_migration_list_jobs');
        if (error) return json(400, { error: error.message });
        return json(200, data ?? []);
      }
      case 'get_steps': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        if (!jobId) return json(400, { error: 'Thiếu job_id' });
        const { data, error } = await userClient.rpc('platform_migration_get_steps', { p_job_id: jobId });
        if (error) return json(400, { error: error.message });
        return json(200, data ?? []);
      }
      case 'get_tenants': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        if (!jobId) return json(400, { error: 'Thiếu job_id' });
        const { data, error } = await userClient.rpc('platform_migration_get_tenants', { p_job_id: jobId });
        if (error) return json(400, { error: error.message });
        return json(200, data ?? []);
      }
      case 'get_assets': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        if (!jobId) return json(400, { error: 'Thiếu job_id' });
        const { data, error } = await userClient.rpc('platform_migration_get_assets', { p_job_id: jobId });
        if (error) return json(400, { error: error.message });
        return json(200, data ?? []);
      }
      case 'add_tenant': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        const tenantRef = typeof body.tenant_id === 'string' ? body.tenant_id.trim() : '';
        if (!jobId || !tenantRef) return json(400, { error: 'Thiếu job_id hoặc mã nhà xe' });
        const { data, error } = await userClient.rpc('platform_migration_add_tenant', {
          p_job_id: jobId, p_tenant_ref: tenantRef,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { ok: true, id: data });
      }
      case 'add_asset': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        const assetType = typeof body.asset_type === 'string' ? body.asset_type : '';
        const assetName = typeof body.asset_name === 'string' ? body.asset_name.trim() : '';
        if (!jobId || !assetType || !assetName) return json(400, { error: 'Thiếu job_id, loại hoặc tên tài sản' });
        const { data, error } = await userClient.rpc('platform_migration_add_asset', {
          p_job_id: jobId, p_asset_type: assetType, p_asset_name: assetName,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { ok: true, id: data });
      }
      case 'update_step': {
        const jobId = typeof body.job_id === 'string' ? body.job_id : '';
        const stepNumber = Number(body.step_number);
        const status = typeof body.status === 'string' ? body.status : '';
        const detail = body.detail && typeof body.detail === 'object' ? body.detail : {};
        const errorMessage = typeof body.error_message === 'string' ? body.error_message : null;
        if (!jobId || !Number.isInteger(stepNumber)) return json(400, { error: 'Thông tin bước không hợp lệ' });
        const { error } = await userClient.rpc('platform_migration_update_step', {
          p_job_id: jobId, p_step_number: stepNumber, p_status: status,
          p_detail: detail, p_error_message: errorMessage,
        });
        if (error) return json(400, { error: error.message });
        return json(200, { ok: true });
      }
      default:
        return json(400, { error: 'Hành động không hợp lệ' });
    }
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Lỗi xử lý yêu cầu di dời' });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
