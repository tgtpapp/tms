import { supabase, withOfflineCopy } from './supabase';
import { hasPermissionAnywhere, hasPermissionAtScope } from './permissionAliases';

export interface PermissionGrant {
  permission_code: string;
  scope_type: 'tenant' | 'branch' | 'ticket_office';
  scope_id: string | null;
}

/**
 * Bộ kiểm tra quyền phía giao diện – CHỈ để ẩn/hiện nút.
 * Database luôn tự kiểm tra lại (app.has_permission) ở mọi thao tác.
 */
export class Permissions {
  private readonly grants: PermissionGrant[];

  constructor(grants: PermissionGrant[]) { this.grants = grants; }

  /** Dấu để so: quyền có đổi không (nhóm vừa được sửa / người vừa được gán nhóm khác) */
  key(): string {
    return this.grants.map((g) => `${g.permission_code}|${g.scope_type}|${g.scope_id ?? ''}`).sort().join(',');
  }

  /** Có quyền trên toàn nhà xe, hoặc trên chi nhánh / phòng vé chỉ định.
   *  Không chỉ định chi nhánh / phòng vé (hiện mục menu, nút chung): có quyền ở bất kỳ phạm vi nào là đủ —
   *  người được gán nhóm theo chi nhánh / phòng vé vẫn thấy màn hình; dữ liệu trong đó database tự lọc theo phạm vi. */
  has(perm: string, branchId?: string | null, officeId?: string | null): boolean {
    return hasPermissionAtScope(this.grants, perm, branchId, officeId);
  }

  /** Có quyền này ở bất kỳ phạm vi nào. */
  hasAnywhere(perm: string): boolean {
    return hasPermissionAnywhere(this.grants, perm);
  }
}

export async function loadPermissions(): Promise<Permissions> {
  const grants = await withOfflineCopy('perms', async () => {
    const { data, error } = await supabase.rpc('my_permissions');
    if (error) throw new Error(error.message);
    return (data ?? []) as PermissionGrant[];
  });
  return new Permissions(grants);
}
