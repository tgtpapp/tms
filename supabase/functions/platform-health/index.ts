// Edge Function: sức khỏe hệ thống nền tảng (chỉ Super Admin gọi).
// Đọc telemetry qua RPC platform_health_stats có kiểm tra quyền Super Admin ở database.
// Triển khai: supabase functions deploy platform-health
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { PLATFORM_CORS, platformJson } from '../_shared/platform_http.ts';
import { healthFromStats } from '../_shared/platform_health.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CORS = PLATFORM_CORS;


const json = (status: number, body: unknown): Response => platformJson(status, body, CORS);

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

  const { data: stats, error } = await userClient.rpc('platform_health_stats');
  if (error) return json(500, { error: error.message });

  const map: Record<string, unknown> = {};
  let telemetryUpdatedAt: string | null = null;
  for (const row of (stats ?? []) as Array<{ key: string; value: unknown; updated_at: string }>) {
    map[row.key] = row.value;
    if (!telemetryUpdatedAt || new Date(row.updated_at).getTime() > new Date(telemetryUpdatedAt).getTime()) {
      telemetryUpdatedAt = row.updated_at;
    }
  }

  return json(200, healthFromStats(map, telemetryUpdatedAt));
}

export default async (req: Request): Promise<Response> => handle(req);
