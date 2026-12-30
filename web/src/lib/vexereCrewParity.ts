/** Snapshot Vexere hiện cung cấp tối đa một lái chính; không được giữ lái phụ/phụ xe cũ. */
export interface VexereCrewMember {
  staff_id: string;
  role: string;
}

export function matchesVexereCrewSnapshot(activeCrew: VexereCrewMember[], expectedDriverId: string | null): boolean {
  if (!expectedDriverId) return activeCrew.length === 0;
  return activeCrew.length === 1 && activeCrew[0]!.staff_id === expectedDriverId
    && (!activeCrew[0]!.role || activeCrew[0]!.role === 'lai_xe_1');
}
