// Edge Function: Trung tâm di dời server (Host Migration Center) - Giai đoạn 3.
// Quản lý job di dời 8 bước cho Super Admin. Chỉ service_role ghi các bước.
// Các bước thực tế (backup, dry run, cutover, rollback…) được ghi trạng thái qua hàm này;
// logic kết nối provider cụ thể được triển khai sâu hơn theo từng adapter.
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

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return json(500, { error: 'Thiếu cấu hình máy chủ' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    db: { schema: 'app' },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const caller = await callerContext(userClient);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action as string | undefined;

  switch (action) {
    case 'create_job': {
      const scope = body.scope as string | undefined;
      const sourceRef = body.source_ref as string | undefined | null;
      const destRef = body.dest_ref as string | undefined | null;
      const config = body.config as Record<string, unknown> | undefined | null;
      if (!scope) return json(400, { error: 'Thiếu scope' });
      const allowedScopes = ['frontend', 'frontend_backend', 'database', 'storage', 'authentication', 'tenants', 'platform'];
      if (!allowedScopes.includes(scope)) return json(400, { error: 'Phạm vi di dời không hợp lệ' });
      if (!sourceRef?.trim() || !destRef?.trim()) return json(400, { error: 'Phải khai báo nguồn và đích di dời' });
      const { data: job, error } = await admin.from('migration_jobs').insert({
        scope, source_ref: sourceRef.trim(), dest_ref: destRef.trim(), config: config ?? {},
        created_by: caller.user_id, started_at: new Date().toISOString(),
      }).select('id').single();
      if (error || !job) return json(500, { error: error?.message ?? 'Không tạo được job' });
      const stepNames = ['Chọn nguồn và đích', 'Kiểm tra trước khi di dời', 'Lập kế hoạch di dời', 'Backup và Dry Run', 'Di dời', 'Kiểm thử server mới', 'Cutover', 'Rollback'];
      const { error: stepError } = await admin.from('migration_steps').insert(stepNames.map((step_name, i) => ({ job_id: job.id, step_number: i + 1, step_name })));
      if (stepError) { await admin.from('migration_jobs').delete().eq('id', job.id); return json(500, { error: stepError.message }); }
      return json(200, { job_id: job.id });
    }

    case 'list_jobs': {
      const { data, error } = await admin.from('migration_jobs').select('id, scope, source_ref, dest_ref, status, error_message, created_by, created_at, started_at, completed_at').order('created_at', { ascending: false });
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_steps': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin
        .from('migration_steps')
        .select('id, job_id, step_number, step_name, status, started_at, completed_at, detail, error_message')
        .eq('job_id', jobId)
        .order('step_number', { ascending: true });
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_tenants': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin
        .from('migration_job_tenants')
        .select('id, tenant_id, status')
        .eq('job_id', jobId);
      if (error) return json(500, { error: error.message });
      return json(200, data);
    }

    case 'get_assets': {
      const jobId = body.job_id as string | undefined;
      if (!jobId) return json(400, { error: 'Thiếu job_id' });
      const { data, error } = await admin
        .from('migration_job_assets')
        .select('id, asset_type, asset_name, status, detail')
        .eq('job_id', jobId);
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
      if (!Number.isInteger(stepNumber) || stepNumber < 1 || stepNumber > 8 || !['pending', 'running', 'ok', 'failed', 'skipped'].includes(status)) return json(400, { error: 'Trạng thái bước không hợp lệ' });
      const { data: job } = await admin.from('migration_jobs').select('id').eq('id', jobId).maybeSingle();
      if (!job) return json(404, { error: 'Không tìm thấy job di dời' });
      const { error } = await admin.from('migration_steps').update({
        status, detail: detail ?? {}, error_message: errorMessage ?? null,
        started_at: status === 'running' ? new Date().toISOString() : undefined,
        completed_at: ['ok', 'failed', 'skipped'].includes(status) ? new Date().toISOString() : null,
      }).eq('job_id', jobId).eq('step_number', stepNumber);
      if (error) return json(500, { error: error.message });
      if (status === 'failed') await admin.from('migration_jobs').update({ status: 'failed', error_message: errorMessage ?? null }).eq('id', jobId);
      return json(200, { ok: true });
    }

    case 'add_tenant': {
      const jobId = body.job_id as string | undefined;
      const tenantId = body.tenant_id as string | undefined;
      if (!jobId || !tenantId) return json(400, { error: 'Thiếu job_id, tenant_id' });
      const tenantQuery = admin.schema('public').from('tenants').select('id');
      const { data: tenant, error: tenantError } = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)
        ? await tenantQuery.eq('id', tenantId).maybeSingle()
        : await tenantQuery.eq('code', tenantId).maybeSingle();
      if (tenantError || !tenant) return json(404, { error: 'Không tìm thấy nhà xe' });
      const { error } = await admin.from('migration_job_tenants').insert({ job_id: jobId, tenant_id: tenant.id, status: 'pending' });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    case 'add_asset': {
      const jobId = body.job_id as string | undefined;
      const assetType = body.asset_type as string | undefined;
      const assetName = body.asset_name as string | undefined;
      if (!jobId || !assetType || !assetName) return json(400, { error: 'Thiếu job_id, asset_type, asset_name' });
      const { error } = await admin
        .from('migration_job_assets')
        .insert({ job_id: jobId, asset_type: assetType, asset_name: assetName, status: 'pending' });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    default:
      return json(400, { error: 'Hành động không hợp lệ' });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
