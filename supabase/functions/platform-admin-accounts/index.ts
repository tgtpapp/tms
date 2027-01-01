// SA08 account lifecycle gateway. Only the immutable primary platform owner may invite or approve.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const ALLOWED_ORIGIN = /^https:\/\/(?:tmsadmin\.pages\.dev|[a-z0-9-]+\.tmsadmin\.pages\.dev)$/i;
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function cors(origin: string | null): Record<string, string> {
  const allowed = origin && (ALLOWED_ORIGIN.test(origin) || LOCAL_ORIGIN.test(origin));
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store, private',
    'Pragma': 'no-cache',
  };
}

function json(status: number, body: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function text(value: unknown, max = 320): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') {
    if (!origin || !(ALLOWED_ORIGIN.test(origin) || LOCAL_ORIGIN.test(origin))) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' }, origin);
  if (!origin || !(ALLOWED_ORIGIN.test(origin) || LOCAL_ORIGIN.test(origin))) {
    return json(403, { error: 'Nguồn truy cập không được phép' }, origin);
  }
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    return json(503, { error: 'Máy chủ quản lý tài khoản chưa được cấu hình' }, origin);
  }

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' }, origin);
  const token = authorization.slice(7).trim();
  if (!token) return json(401, { error: 'Phiên đăng nhập không hợp lệ' }, origin);

  const caller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerData, error: callerError } = await caller.auth.getUser(token);
  if (callerError || !callerData.user) return json(401, { error: 'Phiên đăng nhập không hợp lệ' }, origin);
  const { data: isOwner, error: ownerError } = await caller.rpc('platform_admin_is_owner');
  if (ownerError || isOwner !== true) return json(403, { error: 'Chỉ Chủ đầu tư được quản lý tài khoản Super Admin' }, origin);

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== 'string') return json(400, { error: 'Yêu cầu không hợp lệ' }, origin);

  if (body.action === 'invite') {
    const email = text(body.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === 'tgtp.app@gmail.com') {
      return json(400, { error: 'Email mời không hợp lệ' }, origin);
    }

    const { data: inviteId, error: createError } = await caller.rpc('platform_admin_invite_create', { p_email: email });
    if (createError || typeof inviteId !== 'string') {
      return json(409, { error: createError?.message ?? 'Không tạo được lời mời' }, origin);
    }

    const { data: invited, error: inviteError } = await service.auth.admin.inviteUserByEmail(email, {
      redirectTo: `${origin}/`,
      data: { platform_admin_invite: inviteId },
    });
    if (inviteError || !invited.user) {
      await caller.rpc('platform_admin_invite_attach', {
        p_invite_id: inviteId, p_user_id: null, p_status: 'failed',
      });
      return json(400, { error: 'Không gửi được email mời. Kiểm tra email hoặc cấu hình SMTP rồi thử lại.' }, origin);
    }

    const { error: attachError } = await caller.rpc('platform_admin_invite_attach', {
      p_invite_id: inviteId, p_user_id: invited.user.id, p_status: 'sent',
    });
    if (attachError) {
      return json(503, { error: 'Email mời đã được gửi nhưng chưa đồng bộ được trạng thái. Không cấp quyền truy cập; cần đối soát lời mời.' }, origin);
    }
    return json(200, { invite_id: inviteId, status: 'sent' }, origin);
  }

  if (body.action === 'approve') {
    const inviteId = text(body.invite_id, 64);
    const permissions = Array.isArray(body.permission_codes)
      ? body.permission_codes.filter((item): item is string => typeof item === 'string').slice(0, 20)
      : [];
    if (!inviteId) return json(400, { error: 'Thiếu mã lời mời' }, origin);
    const { data: userId, error } = await caller.rpc('platform_admin_approve_invite', {
      p_invite_id: inviteId,
      p_permission_codes: permissions,
    });
    if (error || typeof userId !== 'string') {
      return json(403, { error: error?.message ?? 'Không phê duyệt được tài khoản' }, origin);
    }
    return json(200, { user_id: userId, status: 'approved' }, origin);
  }

  return json(400, { error: 'Hành động không hợp lệ' }, origin);
});
