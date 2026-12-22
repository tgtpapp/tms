// Edge Function: quản lý tài khoản đăng nhập bằng số điện thoại + mật khẩu (không SMS).
// - create_tenant_owner: Super Admin tạo Chủ nhà xe
// - create_user:         người có quyền Người dùng: Thêm (user.add) tạo nhân viên trong nhà xe của mình
// - reset_password:      người có quyền Người dùng: Sửa (user.edit) đặt lại mật khẩu nhân viên nhà xe mình
// Quyền luôn kiểm tra bằng phiên đăng nhập của người gọi; khóa service_role chỉ dùng ở đây.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { loginEmail, weakPassword } from '../_shared/login.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LOGIN_DOMAIN = Deno.env.get('LOGIN_EMAIL_DOMAIN') ?? 'login.tms.invalid';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PHONE_RE = /^0[0-9]{9}$/;
const MIN_PASSWORD = 6;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

interface AccountContext {
  user_id: string | null;
  tenant_id: string | null;
  tenant_code: string | null;
  can_manage_users: boolean;
  is_platform_admin: boolean;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function requireString(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || v.trim() === '') throw new HttpError(400, `Thiếu ${key}`);
  return v.trim();
}

function validatePhone(phone: string): string {
  if (!PHONE_RE.test(phone)) throw new HttpError(400, 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
  return phone;
}

function validatePassword(pw: string): string {
  if (pw.length < MIN_PASSWORD) throw new HttpError(400, `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
  const w = weakPassword(pw); if (w) throw new HttpError(400, w);
  return pw;
}

async function callerContext(userClient: SupabaseClient): Promise<AccountContext> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  if (error || !data) throw new HttpError(401, 'Phiên đăng nhập không hợp lệ');
  const ctx = data as AccountContext;
  if (!ctx.user_id) throw new HttpError(401, 'Phiên đăng nhập không hợp lệ');
  return ctx;
}

// Tạo tài khoản đăng nhập + đăng ký vào nhà xe; lỗi giữa chừng thì xóa tài khoản vừa tạo.
async function createMember(admin: SupabaseClient, tenantId: string, tenantCode: string, phone: string,
                            fullName: string, password: string, roleCode: string | null): Promise<string> {
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: loginEmail(phone, tenantCode, LOGIN_DOMAIN),
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone, tenant_code: tenantCode },
  });
  if (createErr || !created.user) {
    const msg = createErr?.message ?? '';
    if (/already|exists|registered/i.test(msg)) throw new HttpError(409, 'Số điện thoại đã có tài khoản trong nhà xe');
    throw new HttpError(400, `Không tạo được tài khoản: ${msg}`);
  }
  const userId = created.user.id;

  const { error: regErr } = await admin.rpc('svc_register_app_user', {
    p_user_id: userId,
    p_tenant_id: tenantId,
    p_phone: phone,
    p_full_name: fullName,
    p_role_code: roleCode,
  });
  if (regErr) {
    const { error: rollbackError } = await admin.auth.admin.deleteUser(userId);
    if (rollbackError) {
      throw new HttpError(500, `Không đăng ký được người dùng và không thể dọn tài khoản đăng nhập vừa tạo: ${rollbackError.message}`);
    }
    if (regErr.code === '23505') throw new HttpError(409, 'Số điện thoại đã có trong nhà xe');
    throw new HttpError(400, `Không đăng ký được người dùng: ${regErr.message}`);
  }
  return userId;
}

async function handle(req: Request): Promise<Response> {
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) throw new HttpError(500, 'Thiếu cấu hình máy chủ');

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) throw new HttpError(401, 'Chưa đăng nhập');

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action;
  const ctx = await callerContext(userClient);

  switch (action) {
    case 'create_tenant_owner': {
      if (!ctx.is_platform_admin) throw new HttpError(403, 'Chỉ Super Admin được tạo Chủ nhà xe');
      const tenantId = requireString(body, 'tenant_id');
      const { data: tenant, error: tErr } = await admin.from('tenants').select('id, code, phone').eq('id', tenantId).maybeSingle();
      if (tErr) throw new HttpError(500, `Lỗi đọc dữ liệu nhà xe: ${tErr.message}`);
      if (!tenant) throw new HttpError(404, 'Không tìm thấy nhà xe');
      // Super Admin chỉ khởi tạo tài khoản cho nhà xe chưa có Chủ.
      const { data: ownerRole, error: rErr } = await admin.from('roles').select('id').eq('tenant_id', tenant.id).eq('code', 'owner').maybeSingle();
      if (rErr) throw new HttpError(500, `Lỗi đọc vai trò: ${rErr.message}`);
      if (!ownerRole) throw new HttpError(409, 'Nhà xe chưa được khởi tạo vai trò Chủ nhà xe.');
      if (ownerRole) {
        const { count, error: cErr } = await admin.from('user_roles').select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenant.id).eq('role_id', ownerRole.id);
        if (cErr) throw new HttpError(500, `Lỗi đọc vai trò: ${cErr.message}`);
        if ((count ?? 0) > 0) throw new HttpError(409, 'Nhà xe đã có Chủ nhà xe. Super Admin không thêm tài khoản vào nhà xe đã hoạt động.');
      }

      const ownerPhone = validatePhone(requireString(body, 'phone'));
      if (tenant.phone && tenant.phone !== ownerPhone) {
        throw new HttpError(409, 'Số điện thoại Chủ nhà xe phải trùng số liên hệ đã đăng ký của nhà xe.');
      }
      // Nếu đã có tài khoản dùng số liên hệ này, không tạo trùng: chủ thể đó đăng nhập và tự xác minh để claim.
      const { data: existingContact, error: existingErr } = await admin.from('app_users')
        .select('id').eq('tenant_id', tenant.id).eq('phone', ownerPhone).maybeSingle();
      if (existingErr) throw new HttpError(500, `Lỗi kiểm tra tài khoản liên hệ: ${existingErr.message}`);
      if (existingContact) {
        if (!tenant.phone) {
          const { error: phoneErr } = await admin.from('tenants').update({ phone: ownerPhone }).eq('id', tenant.id);
          if (phoneErr) throw new HttpError(500, `Không lưu được số liên hệ nhà xe: ${phoneErr.message}`);
        }
        throw new HttpError(409, 'Số liên hệ đã có tài khoản trong nhà xe. Người dùng đó đăng nhập và xác minh SMS để nhận quyền Chủ nhà xe.');
      }

      // Tạo tài khoản chưa có quyền owner; quyền chỉ được cấp sau khi chính người dùng xác minh SMS.
      const userId = await createMember(admin, tenant.id, tenant.code,
        ownerPhone, requireString(body, 'full_name'),
        validatePassword(requireString(body, 'password')), null);

      // Chỉ ghi số liên hệ tenant sau khi tạo tài khoản thành công; nếu ghi lỗi thì rollback tài khoản vừa tạo.
      if (!tenant.phone) {
        const { error: phoneErr } = await admin.from('tenants').update({ phone: ownerPhone }).eq('id', tenant.id);
        if (phoneErr) {
          const { error: rollbackError } = await admin.auth.admin.deleteUser(userId);
          if (rollbackError) {
            throw new HttpError(500, `Không lưu được số liên hệ nhà xe và không thể dọn tài khoản vừa tạo: ${phoneErr.message}; ${rollbackError.message}`);
          }
          throw new HttpError(500, `Không lưu được số liên hệ nhà xe; tài khoản vừa tạo đã được dọn: ${phoneErr.message}`);
        }
      }
      return json(200, { user_id: userId, owner_pending_verification: true });
    }

    case 'create_user': {
      if (!ctx.tenant_id || !ctx.tenant_code || !ctx.can_manage_users) {
        throw new HttpError(403, 'Không có quyền quản lý người dùng');
      }
      const userId = await createMember(admin, ctx.tenant_id, ctx.tenant_code,
        validatePhone(requireString(body, 'phone')), requireString(body, 'full_name'),
        validatePassword(requireString(body, 'password')), null);

      // Gán vai trò trong cùng luồng tạo tài khoản. Nếu gán thất bại, rollback
      // tài khoản Auth (app_users tự cascade) để không để lại tài khoản mồ côi.
      const roleCode = typeof body.role_code === 'string' ? body.role_code.trim() : '';
      let roleId = typeof body.role_id === 'string' ? body.role_id.trim() : '';
      if (roleCode) {
        const { data: role, error: roleError } = await userClient.from('roles')
          .select('id').eq('tenant_id', ctx.tenant_id).eq('code', roleCode).maybeSingle();
        if (roleError) {
          const { error: rollbackError } = await admin.auth.admin.deleteUser(userId);
          if (rollbackError) throw new HttpError(500, `Không kiểm tra được vai trò và không thể dọn tài khoản vừa tạo: ${roleError.message}; ${rollbackError.message}`);
          throw new HttpError(500, `Không kiểm tra được vai trò; tài khoản vừa tạo đã được dọn: ${roleError.message}`);
        }
        if (!role) {
          const { error: rollbackError } = await admin.auth.admin.deleteUser(userId);
          if (rollbackError) throw new HttpError(500, `Không tìm thấy vai trò và không thể dọn tài khoản vừa tạo: ${rollbackError.message}`);
          throw new HttpError(400, 'Không tìm thấy vai trò; tài khoản vừa tạo đã được dọn.');
        }
        roleId = role.id;
      }
      if (roleId) {
        const scopeType = typeof body.scope_type === 'string' ? body.scope_type : 'tenant';
        const scopeId = typeof body.scope_id === 'string' ? body.scope_id : null;
        const { error } = await userClient.rpc('assign_role', {
          p_user_id: userId, p_role_id: roleId, p_scope_type: scopeType, p_scope_id: scopeId,
        });
        if (error) {
          const { error: rollbackError } = await admin.auth.admin.deleteUser(userId);
          if (rollbackError) throw new HttpError(500, `Không gán được vai trò và không thể dọn tài khoản vừa tạo: ${error.message}; ${rollbackError.message}`);
          throw new HttpError(403, `Không gán được vai trò; tài khoản vừa tạo đã được dọn: ${error.message}`);
        }
      }
      return json(200, { user_id: userId });
    }

    case 'reset_password': {
      if (!ctx.tenant_id) throw new HttpError(403, 'Không có quyền quản lý người dùng');
      // Đặt lại mật khẩu = Người dùng: Sửa (toàn nhà xe)
      const { data: mine } = await userClient.rpc('my_permissions');
      if (!((mine ?? []) as { permission_code: string; scope_type: string }[]).some((p) => p.permission_code === 'user.edit' && p.scope_type === 'tenant')) {
        throw new HttpError(403, 'Không có quyền sửa người dùng');
      }
      const userId = requireString(body, 'user_id');
      const { data: target, error: uErr } = await admin.from('app_users').select('id, tenant_id').eq('id', userId).maybeSingle();
      if (uErr) throw new HttpError(500, `Lỗi đọc dữ liệu người dùng: ${uErr.message}`);
      if (!target || target.tenant_id !== ctx.tenant_id) throw new HttpError(404, 'Không tìm thấy người dùng');
      const { error } = await admin.auth.admin.updateUserById(userId, {
        password: validatePassword(requireString(body, 'password')),
      });
      if (error) throw new HttpError(400, `Không đặt lại được mật khẩu: ${error.message}`);
      return json(200, { ok: true });
    }

    default:
      throw new HttpError(400, 'Hành động không hợp lệ');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ hỗ trợ POST' });
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error(e);
    return json(500, { error: 'Lỗi máy chủ' });
  }
});
