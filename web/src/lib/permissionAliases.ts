export interface PermissionGrantLike {
  permission_code: string;
  scope_type: 'tenant' | 'branch' | 'ticket_office';
  scope_id: string | null;
}

// Quyền gộp cũ được quy đổi sang quyền granular; giữ tương thích dữ liệu phân quyền đã cấp.
const LEGACY: Record<string, string[]> = {
  'ticket.sell': ['sell.add', 'sell.edit', 'sell.delete'], 'parcel.manage': ['parcel.add', 'parcel.edit', 'parcel.delete'],
  'trip.manage': ['trip.add', 'trip.edit', 'trip.delete', 'charter.add', 'charter.edit'], 'route.manage': ['route.add', 'route.edit', 'route.delete'],
  'fare.manage': ['fare.edit'], 'vehicle.manage': ['vehicle.add', 'vehicle.edit', 'vehicle.delete'], 'staff.manage': ['staff.add', 'staff.edit', 'staff.delete'],
  'salary.manage': ['salary.view', 'labor.view'], 'doc.manage': ['doc.view'], 'archive.manage': ['archive.add', 'archive.edit', 'archive.delete'],
  'branch.manage': ['branch.add', 'branch.edit', 'branch.delete', 'branch.manage'], 'office.manage': ['office.add', 'office.edit', 'office.delete', 'office.manage'],
  'branch.add': ['branch.add', 'branch.manage'], 'branch.edit': ['branch.edit', 'branch.manage'], 'branch.delete': ['branch.delete', 'branch.manage'],
  'office.add': ['office.add', 'office.manage'], 'office.edit': ['office.edit', 'office.manage'], 'office.delete': ['office.delete', 'office.manage'],
  'user.read': ['user.view'], 'user.manage': ['user.add', 'user.edit'], 'role.manage': ['role.view'], 'audit.read': ['audit.view'],
};

export function permissionCodes(permission: string): string[] {
  return LEGACY[permission] ?? [permission];
}

export function hasPermissionAnywhere(grants: PermissionGrantLike[], permission: string): boolean {
  const accepted = permissionCodes(permission);
  return grants.some((grant) => accepted.includes(grant.permission_code));
}

export function hasPermissionAtScope(
  grants: PermissionGrantLike[],
  permission: string,
  branchId?: string | null,
  officeId?: string | null,
): boolean {
  if (branchId === undefined && officeId === undefined) return hasPermissionAnywhere(grants, permission);
  const accepted = permissionCodes(permission);
  return grants.some((grant) => accepted.includes(grant.permission_code) && (
    grant.scope_type === 'tenant' ||
    (grant.scope_type === 'branch' && !!branchId && grant.scope_id === branchId) ||
    (grant.scope_type === 'ticket_office' && !!officeId && grant.scope_id === officeId)
  ));
}
