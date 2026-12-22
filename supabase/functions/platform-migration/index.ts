// Edge Function: Trung tâm di dời server (Host Migration Center) - Giai đoạn 3.
// Quản lý job di dời 8 bước cho Super Admin. Chỉ service_role ghi các bước.
// Các bước thực tế (backup, dry run, cutover, rollback…) được ghi trạng thái qua hàm này;
// logic kết nối provider cụ thể được triển khai sâu hơn theo từng adapter.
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

async function callerContext(userClient: SupabaseClient): Promise<{ user_id: string | null; is_platform_admin: boolean }> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  if (error || !data) throw new Error('Phiên đăng nhập không hợp lệ');
  const ctx = data as { user_id: string | null; is_platform_admin: boolean };
  if (!ctx.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  if (!ctx.is_platform_admin) throw new Error('Chỉ Super Admin');
  return ctx;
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
  const action = body.action as string | undefined;

  switch (action) {
    case 'create_job': {
      const scope = body.scope as string | undefined;
      const sourceRef = body.source_ref as string | undefined | null;
      const destRef = body.dest_ref as string | undefined | null;
      if (!scope) return json(400, { error: 'Thiếu scope' });
      const { data, error } = await userClient.rpc('platform_migration_create_job', {
        p_scope: scope,
        p_source_ref: sourceRef,
        p_dest_ref: destRef,
      });
      if (error) return json(500, { error: error.message });
      return json(200, { job_id: data });
    }

    case 'list_jobs': {
      const { data, error } = await userClient.rpc('platform_migration_list_jobs');
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_steps': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await userClient.rpc('platform_migration_get_steps', { p_job_id: jobId });
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_tenants': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await userClient.rpc('platform_migration_get_tenants', { p_job_id: jobId });
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_assets': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await userClient.rpc('platform_migration_get_assets', { p_job_id: jobId });
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'update_step': {
      const jobId = body.job_id as string | undefined;
      const stepNumber = body.step_number as number | undefined;
      const status = body.status as string | undefined;
      const detail = body.detail as Record<string, unknown> | undefined | null;
      const errorMessage = body.error_message as string | undefined | null;
      if (!jobId || stepNumber === undefined || !status) {
        return json(400, { error: 'Thiếu job_id, step_number, status' });
      }
      const { error } = await userClient.rpc('platform_migration_update_step', {
        p_job_id: jobId,
        p_step_number: stepNumber,
        p_status: status,
        p_detail: detail ?? {},
        p_error_message: errorMessage,
      });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    case 'add_tenant': {
      const jobId = body.job_id as string | undefined;
      const tenantId = body.tenant_id as string | undefined;
      if (!jobId || !tenantId) return json(400, { error: 'Thiếu job_id, tenant_id' });
      const { error } = await userClient.rpc('platform_migration_add_tenant', {
        p_job_id: jobId,
        p_tenant_ref: tenantId,
      });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    case 'add_asset': {
      const jobId = body.job_id as string | undefined;
      const assetType = body.asset_type as string | undefined;
      const assetName = body.asset_name as string | undefined;
      if (!jobId || !assetType || !assetName) return json(400, { error: 'Thiếu job_id, asset_type, asset_name' });
      const { error } = await userClient.rpc('platform_migration_add_asset', {
        p_job_id: jobId,
        p_asset_type: assetType,
        p_asset_name: assetName,
      });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    default:
      return json(400, { error: 'Hành động không hợp lệ' });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
