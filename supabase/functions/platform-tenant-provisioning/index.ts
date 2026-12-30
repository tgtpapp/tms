// Edge Function: kiểm tra tenant đã được cấp phát đầy đủ và sẵn sàng vận hành TMS.
// Chỉ trả metadata và số lượng tổng hợp; không trả dữ liệu nhân sự, secrets hay dữ liệu nghiệp vụ.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const REQUIRED_ROLES = [
  'owner', 'admin', 'branch_manager', 'office_manager', 'seller',
  'dispatcher', 'accountant', 'driver', 'staff',
] as const;

const REQUIRED_STORAGE_BUCKETS = [
  'banner-designs', 'banner-kho', 'company-photos',
  'daily-ai-banners', 'giay-to', 'gioi-thieu',
] as const;

const REQUIRED_SETTINGS = [
  'ban_ve.giu_ghe_quay_phut',
  'ban_ve.giu_ghe_online_phut',
  'ban_ve.nha_ghe_vexere_gio',
  'ban_ve.tu_nha_dat_cho',
  'ban_ve.nha_dat_cho_truoc_phut',
  'huy_ve.moc',
  'doi_ve.phi_dong',
  'giay_to.canh_bao_truoc_ngay',
  'chuyen.tao_truoc_ngay',
  'lai_xe.gio_lien_tuc_toi_da',
  'lai_xe.gio_ngay_toi_da',
  'lai_xe.gio_tuan_toi_da',
] as const;

type Check = { code: string; label: string; passed: boolean; detail: string };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Lỗi kiểm tra cấp phát nhà xe';
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return json(500, { error: 'Máy chủ chưa cấu hình đủ khóa dịch vụ' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: contextData, error: contextError } = await userClient.rpc('my_account_context').single();
  const context = contextData as { user_id: string | null; is_platform_admin: boolean } | null;
  if (contextError || !context?.user_id) return json(401, { error: 'Phiên đăng nhập không hợp lệ' });
  if (!context.is_platform_admin) return json(403, { error: 'Chỉ Super Admin được kiểm tra cấp phát nhà xe' });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const tenantId = typeof body.tenant_id === 'string' ? body.tenant_id.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    return json(400, { error: 'tenant_id không hợp lệ' });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: tenant, error: tenantError } = await admin.from('tenants')
      .select('id,code,status,subscription_plan,trial_ends_at,subscription_expires_at')
      .eq('id', tenantId).maybeSingle();
    if (tenantError) throw tenantError;
    if (!tenant) return json(404, { error: 'Không tìm thấy nhà xe' });

    const [rolesResult, permissionsResult, settingsResult, bucketsResult] = await Promise.all([
      admin.from('roles').select('id,code').eq('tenant_id', tenantId),
      admin.from('permissions').select('code,module'),
      admin.from('tenant_settings').select('key').eq('tenant_id', tenantId),
      admin.storage.listBuckets(),
    ]);
    for (const result of [rolesResult, permissionsResult, settingsResult, bucketsResult]) {
      if (result.error) throw result.error;
    }

    const roles = rolesResult.data ?? [];
    const permissions = permissionsResult.data ?? [];
    const settings = settingsResult.data ?? [];
    const buckets = bucketsResult.data ?? [];
    const ownerRole = roles.find((role) => role.code === 'owner');
    const adminRole = roles.find((role) => role.code === 'admin');
    const requiredRolesFound = REQUIRED_ROLES.filter((code) => roles.some((role) => role.code === code));

    const roleIds = [ownerRole?.id, adminRole?.id].filter((id): id is string => !!id);
    const rolePermissionsResult = roleIds.length
      ? await admin.from('role_permissions').select('role_id,permission_code')
        .eq('tenant_id', tenantId).in('role_id', roleIds)
      : { data: [], error: null };
    if (rolePermissionsResult.error) throw rolePermissionsResult.error;
    const rolePermissions = rolePermissionsResult.data ?? [];
    const permissionCatalog = new Set(permissions.map((permission) => permission.code));
    const ownerPermissionCodes = new Set(rolePermissions.filter((row) => row.role_id === ownerRole?.id).map((row) => row.permission_code));
    const adminPermissionCodes = new Set(rolePermissions.filter((row) => row.role_id === adminRole?.id).map((row) => row.permission_code));
    const hasExactPermissionCoverage = (assigned: Set<string>): boolean =>
      assigned.size === permissionCatalog.size &&
      [...permissionCatalog].every((code) => assigned.has(code)) &&
      [...assigned].every((code) => permissionCatalog.has(code));
    const ownerPermissionCount = [...ownerPermissionCodes].filter((code) => permissionCatalog.has(code)).length;
    const adminPermissionCount = [...adminPermissionCodes].filter((code) => permissionCatalog.has(code)).length;
    const ownerPermissionCoverage = hasExactPermissionCoverage(ownerPermissionCodes);
    const adminPermissionCoverage = hasExactPermissionCoverage(adminPermissionCodes);

    const ownerLinksResult = ownerRole
      ? await admin.from('user_roles').select('user_id').eq('tenant_id', tenantId).eq('role_id', ownerRole.id)
      : { data: [], error: null };
    if (ownerLinksResult.error) throw ownerLinksResult.error;
    const ownerIds = [...new Set((ownerLinksResult.data ?? []).map((row) => row.user_id))];
    const ownerUsersResult = ownerIds.length
      ? await admin.from('app_users').select('id,status').eq('tenant_id', tenantId).in('id', ownerIds)
      : { data: [], error: null };
    if (ownerUsersResult.error) throw ownerUsersResult.error;
    const activeOwnerCount = (ownerUsersResult.data ?? []).filter((user) => user.status === 'active').length;

    const now = Date.now();
    const planValid = tenant.subscription_plan === 'trial'
      ? !!tenant.trial_ends_at && new Date(tenant.trial_ends_at).getTime() > now
      : !tenant.subscription_expires_at || new Date(tenant.subscription_expires_at).getTime() > now;
    const settingsFound = REQUIRED_SETTINGS.filter((key) => settings.some((row) => row.key === key));
    const bucketsFound = REQUIRED_STORAGE_BUCKETS.filter((id) => buckets.some((bucket) => bucket.id === id && bucket.public === false));
    const moduleCount = new Set(permissions.map((permission) => permission.module).filter(Boolean)).size;
    const checks: Check[] = [
      { code: 'tenant_active', label: 'Nhà xe đang hoạt động', passed: tenant.status === 'active', detail: tenant.status === 'active' ? 'Tenant đang active' : `Trạng thái hiện tại: ${tenant.status}` },
      { code: 'subscription_valid', label: 'Gói dịch vụ còn hiệu lực', passed: planValid, detail: planValid ? `Gói ${tenant.subscription_plan} còn hiệu lực` : 'Gói dùng thử/thuê bao đã hết hạn hoặc thiếu ngày kết thúc' },
      { code: 'default_roles', label: 'Đủ vai trò TMS mặc định', passed: requiredRolesFound.length === REQUIRED_ROLES.length, detail: `${requiredRolesFound.length}/${REQUIRED_ROLES.length} vai trò chuẩn` },
      { code: 'permission_catalog', label: 'Danh mục quyền TMS đã nạp', passed: permissions.length > 0 && moduleCount > 0, detail: `${permissions.length} quyền thuộc ${moduleCount} nhóm chức năng` },
      { code: 'owner_permissions', label: 'Chủ nhà xe có đủ quyền TMS', passed: !!ownerRole && permissions.length > 0 && ownerPermissionCoverage, detail: `${ownerPermissionCount}/${permissions.length} quyền` },
      { code: 'admin_permissions', label: 'Quản trị nhà xe có đủ quyền TMS', passed: !!adminRole && permissions.length > 0 && adminPermissionCoverage, detail: `${adminPermissionCount}/${permissions.length} quyền` },
      { code: 'default_settings', label: 'Đủ cấu hình nghiệp vụ mặc định', passed: settingsFound.length === REQUIRED_SETTINGS.length, detail: `${settingsFound.length}/${REQUIRED_SETTINGS.length} cấu hình` },
      { code: 'storage_buckets', label: 'Đủ kho lưu trữ cho chức năng TMS', passed: bucketsFound.length === REQUIRED_STORAGE_BUCKETS.length, detail: `${bucketsFound.length}/${REQUIRED_STORAGE_BUCKETS.length} bucket riêng tư` },
      { code: 'owner_verified', label: 'Chủ nhà xe đã xác minh và nhận quyền', passed: activeOwnerCount > 0, detail: activeOwnerCount > 0 ? 'Đã có tài khoản Chủ đang hoạt động' : 'Chưa có Chủ nhà xe active; cần hoàn tất xác minh SMS' },
    ];

    const ready = checks.every((check) => check.passed);
    return json(200, {
      tenant_id: tenant.id,
      tenant_code: tenant.code,
      state: ready ? 'READY' : 'BLOCKED',
      ready,
      checked_at: new Date().toISOString(),
      catalog: { permission_count: permissions.length, module_count: moduleCount },
      checks,
    });
  } catch (error) {
    return json(500, { error: errorMessage(error) });
  }
}

export default async (req: Request): Promise<Response> => handle(req);
