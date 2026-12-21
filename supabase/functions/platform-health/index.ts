// Edge Function: sức khỏe hệ thống nền tảng.
// Chỉ trả telemetry đã được ghi nhận; thiếu telemetry thì báo unknown, không tự gán healthy.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Status = 'ok' | 'degraded' | 'down' | 'unknown';
interface Health {
  backend: Status;
  database: Status;
  storage: Status;
  auth: Status;
  ai: Status;
  backup: Status;
  hosting: Status;
  updated_at: string | null;
}
interface StatRow { key: string; value: unknown; updated_at: string }

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function callerContext(userClient: SupabaseClient): Promise<void> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  const context = data as { user_id: string | null; is_platform_admin: boolean } | null;
  if (error || !context?.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  if (!context.is_platform_admin) throw new Error('Chỉ Super Admin');
}

function statusOf(value: unknown): Status {
  if (!value || typeof value !== 'object') return 'unknown';
  const v = value as Record<string, unknown>;
  if (v.ok === true || v.status === 'ok') return 'ok';
  if (v.ok === false || v.status === 'down') return 'down';
  if (v.status === 'degraded') return 'degraded';
  return 'unknown';
}

function healthFromStats(rows: StatRow[]): Health {
  const map = new Map<string, unknown>(rows.map(row => [row.key, row.value] as [string, unknown]));
  const latest = rows.map(row => row.updated_at).filter(Boolean).sort().at(-1) ?? null;
  const drive = map.get('storage') ?? map.get('drive_files_bytes');
  const backup = map.get('backup') ?? map.get('backup_status');
  const ai = map.get('ai') ?? map.get('ai_provider');
  const auth = map.get('auth') ?? map.get('auth_status');
  const hosting = map.get('hosting') ?? map.get('hosting_status');

  return {
    // Hai trạng thái này được xác nhận bởi chính request thành công tới Edge Function + PostgreSQL.
    backend: 'ok',
    database: 'ok',
    storage: statusOf(drive),
    auth: statusOf(auth),
    ai: statusOf(ai),
    backup: statusOf(backup),
    hosting: statusOf(hosting),
    updated_at: latest,
  };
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
    await callerContext(userClient);
    const { data, error } = await userClient.rpc('platform_health_stats');
    if (error) return json(400, { error: error.message });
    return json(200, healthFromStats((data ?? []) as StatRow[]));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi đọc sức khỏe nền tảng';
    return json(message === 'Chỉ Super Admin' ? 403 : 401, { error: message });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
