// Edge Function: sức khỏe hệ thống nền tảng (chỉ Super Admin gọi).
// Đọc telemetry qua RPC platform_health_stats có kiểm tra quyền Super Admin ở database.
// Triển khai: supabase functions deploy platform-health
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface Health {
  backend: 'ok' | 'degraded' | 'down' | 'unknown';
  database: 'ok' | 'degraded' | 'down' | 'unknown';
  storage: 'ok' | 'degraded' | 'down' | 'unknown';
  auth: 'ok' | 'degraded' | 'down' | 'unknown';
  ai: 'ok' | 'degraded' | 'down' | 'unknown';
  backup: 'ok' | 'degraded' | 'down' | 'unknown';
  hosting: 'ok' | 'degraded' | 'down' | 'unknown';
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

function healthFromStats(
  stats: Record<string, unknown>,
  telemetryUpdatedAt: string | null,
): Health {
  const now = new Date();
  const neon = stats['neon'] as { bytes?: number; ok?: boolean; configured?: boolean } | undefined;
  const telemetryAgeMs = telemetryUpdatedAt ? now.getTime() - new Date(telemetryUpdatedAt).getTime() : Number.POSITIVE_INFINITY;
  const telemetryFresh = Number.isFinite(telemetryAgeMs) && telemetryAgeMs >= 0 && telemetryAgeMs <= 30 * 60 * 60 * 1000;

  let backup: Health['backup'] = 'unknown';
  if (neon?.configured === false) backup = 'degraded';
  else if (neon && neon.ok === false) backup = 'degraded';
  else if (neon?.ok === true && telemetryFresh) backup = 'ok';
  else if (neon) backup = 'degraded';

  // The current telemetry writer only publishes Neon backup status.
  // Do not infer Storage, AI or hosting health from unrelated database metrics.
  return {
    backend: 'unknown', // One health endpoint cannot prove every Edge Function / API is healthy.
    database: 'ok', // Authenticated platform_health_stats RPC below succeeded.
    storage: 'unknown',
    auth: 'unknown', // A valid JWT does not prove the Supabase Auth service is currently healthy.
    ai: 'unknown',
    backup,
    hosting: 'unknown',
    updated_at: now.toISOString(),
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
