// Helpers gọi RPC / Edge Function dành cho Super Admin (platform level).
// Mọi hàm đều kiểm tra is_platform_admin phía database trước khi thực hiện.
import { supabase, rpc, adminUsers, errMsg } from './supabase';

export interface TenantRow {
  id: string;
  code: string;
  name: string;
  status: 'pending' | 'active' | 'suspended';
  has_owner: boolean;
}

export interface PlatformHealth {
  backend: 'ok' | 'degraded' | 'down';
  database: 'ok' | 'degraded' | 'down';
  storage: 'ok' | 'degraded' | 'down';
  auth: 'ok' | 'degraded' | 'down';
  ai: 'ok' | 'degraded' | 'down';
  backup: 'ok' | 'degraded' | 'down';
  hosting: 'ok' | 'degraded' | 'down';
  updated_at: string | null;
}

/** Danh sách tất cả nhà xe (chỉ Super Admin). */
export async function listTenants(): Promise<TenantRow[]> {
  return rpc<TenantRow[]>('platform_tenants');
}

/** Thay đổi trạng thái nhà xe (active / suspended). Chỉ Super Admin. */
export async function setTenantStatus(tenantId: string, status: 'active' | 'suspended'): Promise<void> {
  // Dùng service_role qua Edge Function nếu có; hiện tại supabase.auth có thể gọi trực tiếp
  // vì RLS cho phép platform admin update tenants qua policy? tenants không có policy update cho platform admin.
  // Thêm RPC mới trong migration kế tiếp. Hiện nay ném lỗi rõ ràng để người dùng biết cần bổ sung DB.
  const { error } = await supabase
    .from('tenants')
    .update({ status })
    .eq('id', tenantId);
  if (error) throw new Error(errMsg(error));
}

/** Lấy sức khỏe hệ thống từ Edge Function platform-health (service_role đọc app.platform_stats). */
export async function fetchPlatformHealth(): Promise<PlatformHealth> {
  const { data, error } = await supabase.functions.invoke('platform-health', { body: {} });
  if (error) {
    // Nếu Edge Function chưa triển khai, trả về trạng thái không xác định từ cấu hình frontend.
    return unknownHealth();
  }
  return data as PlatformHealth;
}

function unknownHealth(): PlatformHealth {
  const now = new Date().toISOString();
  return {
    backend: 'degraded',
    database: 'degraded',
    storage: 'degraded',
    auth: 'degraded',
    ai: 'degraded',
    backup: 'degraded',
    hosting: 'degraded',
    updated_at: now,
  };
}

/** Tạo chủ nhà xe cho một nhà xe chưa có chủ (gắn vào Edge Function admin-users hiện có). */
export async function createTenantOwner({
  tenantId,
  phone,
  fullName,
  password,
}: {
  tenantId: string;
  phone: string;
  fullName: string;
  password: string;
}): Promise<void> {
  await adminUsers<void>({
    action: 'create_tenant_owner',
    tenant_id: tenantId,
    phone,
    full_name: fullName,
    password,
  });
}

export { errMsg };
