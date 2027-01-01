// Public login gateway for the standalone Super Admin portal.
// Adds portal-UI throttling only; Supabase Auth native rate limits remain primary because the shared Auth API also serves tenant logins.
// Password verification remains in Supabase Auth; service_role is used only
// for the platform-specific lockout counter and never leaves this function.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const trustedOrigin = /^https:\/\/(?:[a-z0-9-]+\.)?tmsadmin\.pages\.dev$/i.test(origin);
  return {
    ...(trustedOrigin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store, private',
    'Pragma': 'no-cache',
    'Vary': 'Origin',
  };
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin') ?? '';
  if (origin && !/^https:\/\/(?:[a-z0-9-]+\.)?tmsadmin\.pages\.dev$/i.test(origin)) {
    return new Response('Origin not allowed', { status: 403, headers: { 'Vary': 'Origin' } });
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, 405, { error: 'Chỉ cho phép POST' });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    return json(req, 503, { error: 'Máy chủ đăng nhập chưa được cấu hình' });
  }

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || body.action !== 'password_login') {
    return json(req, 400, { error: 'Yêu cầu đăng nhập không hợp lệ' });
  }

  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6 || password.length > 1024) {
    return json(req, 400, { error: 'Email hoặc mật khẩu không hợp lệ' });
  }

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: lockRows, error: lockError } = await service.rpc('platform_check_login_lockout', {
    p_email: email,
  });
  if (lockError) return json(req, 503, { error: 'Không kiểm tra được trạng thái bảo vệ đăng nhập' });
  const lock = Array.isArray(lockRows) ? lockRows[0] : null;
  if (lock?.is_locked) {
    return json(req, 429, { error: 'Tài khoản tạm bị khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau 15 phút.' });
  }

  const auth = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });

  let isPlatformAdmin = false;
  if (!error && data.session) {
    const { data: context, error: contextError } = await auth.rpc('my_account_context').single();
    if (!contextError && context) {
      isPlatformAdmin = (context as { is_platform_admin?: boolean }).is_platform_admin === true;
    }
  }

  const attemptStatus = !error && data.session && isPlatformAdmin ? 'success' : 'failure';
  const { error: recordError } = await service.rpc('platform_record_login_attempt', {
    p_email: email,
    p_status: attemptStatus,
  });
  if (recordError) return json(req, 503, { error: 'Không ghi nhận được lần đăng nhập; vui lòng thử lại' });

  if (attemptStatus !== 'success' || !data.session) {
    return json(req, 401, { error: 'Sai email hoặc mật khẩu, hoặc tài khoản chưa có quyền Super Admin' });
  }

  return json(req, 200, {
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    },
  });
});
