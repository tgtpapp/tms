// Edge Function: sức khỏe hệ thống nền tảng (chỉ Super Admin gọi).
// Đọc app.platform_stats (chỉ service_role được phép) và trả về trạng thái từng dịch vụ.
// Triển khai: supabase functions deploy platform-health
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface Health {
  backend: 'ok' | 'degraded' | 'down';
  database: 'ok' | 'degraded' | 'down';
  storage: 'ok' | 'degraded' | 'down';
  auth: 'ok' | 'degraded' | 'down';
  ai: 'ok' | 'degraded' | 'down';
  backup: 'ok' | 'degraded' | 'down';
  hosting: 'ok' | 'degraded' | 'down';
  updated_at: string | null;
}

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

function healthFromStats(stats: Record<string, unknown>): Health {
  const now = new Date().toISOString();
  const neon = stats['neon'] as { size_mb?: number; last_backup_at?: string } | undefined;
  const drive = stats['drive_files_bytes'] as { bytes?: number } | undefined;
  const backupOk = neon ? !!neon.last_backup_at : false;
  const storageOk = drive ? drive.bytes !== undefined : false;

  return {
    backend: 'ok',
    database: neon ? (neon.size_mb !== undefined ? 'ok' : 'degraded') : 'degraded',
    storage: storageOk ? 'ok' : 'degraded',
    auth: 'ok',
    ai: 'ok',
    backup: backupOk ? 'ok' : 'degraded',
    hosting: 'ok',
    updated_at: now,
  };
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

  await callerContext(userClient);

  const { data: stats, error } = await admin
    .from('platform_stats')
    .select('key, value, updated_at')
    .returns<Array<{ key: string; value: unknown; updated_at: string }>>();

  if (error) return json(500, { error: error.message });

  const map: Record<string, unknown> = {};
  for (const row of (stats ?? [])) map[row.key] = row.value;

  return json(200, healthFromStats(map));
}

export default async (req: Request): Promise<Response> => handle(req);
