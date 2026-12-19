// Super Admin Host Migration Center API.
// Every action is performed with the caller JWT through narrow public RPCs.
// No service-role client is used, so database authorization retains auth.uid().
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
    case 'create_job': {
      const { data, error } = await userClient.rpc('platform_migration_create_job', {
        p_scope: body.scope,
        p_source_ref: body.source_ref ?? null,
        p_dest_ref: body.dest_ref ?? null,
        p_config: body.config ?? {},
      });
      if (error) return json(400, { error: error.message });
      return json(200, { job_id: data });
    }

    case 'list_jobs': {
      const { data, error } = await userClient.rpc('platform_migration_list_jobs');
      if (error) return json(400, { error: error.message });
      return json(200, data);
    }

    case 'get_steps': {
      const { data, error } = await userClient.rpc('platform_migration_get_steps', {
        p_job_id: body.job_id,
      });
      if (error) return json(400, { error: error.message });
      return json(200, data);
    }

    case 'get_tenants': {
      const { data, error } = await userClient.rpc('platform_migration_get_tenants', {
        p_job_id: body.job_id,
      });
      if (error) return json(400, { error: error.message });
      return json(200, data);
    }

    case 'get_assets': {
      const { data, error } = await userClient.rpc('platform_migration_get_assets', {
        p_job_id: body.job_id,
      });
      if (error) return json(400, { error: error.message });
      return json(200, data);
    }

    case 'update_step': {
      const { error } = await userClient.rpc('platform_migration_update_step', {
        p_job_id: body.job_id,
        p_step_number: body.step_number,
        p_status: body.status,
        p_detail: body.detail ?? {},
        p_error_message: body.error_message ?? null,
      });
      if (error) return json(400, { error: error.message });
      return json(200, { ok: true });
    }

    case 'add_tenant': {
      const { error } = await userClient.rpc('platform_migration_add_tenant', {
        p_job_id: body.job_id,
        p_tenant_code: body.tenant_code,
      });
      if (error) return json(400, { error: error.message });
      return json(200, { ok: true });
    }

    case 'add_asset': {
      const { error } = await userClient.rpc('platform_migration_add_asset', {
        p_job_id: body.job_id,
        p_asset_type: body.asset_type,
        p_asset_name: body.asset_name,
      });
      if (error) return json(400, { error: error.message });
      return json(200, { ok: true });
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
