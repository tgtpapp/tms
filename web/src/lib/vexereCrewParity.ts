/** Snapshot Vexere hiện cung cấp tối đa một lái chính; không được giữ lái phụ/phụ xe cũ. */
export interface VexereCrewMember {
  staff_id: string;
  role: string;
}

export function matchesVexereCrewSnapshot(activeCrew: VexereCrewMember[], expectedDriverId: string | null): boolean {
  if (!expectedDriverId) return activeCrew.length === 0;
  return activeCrew.length === 1 && activeCrew[0]!.staff_id === expectedDriverId
    && activeCrew[0]!.role === 'lai_xe_1';
}

/** Vexere là nguồn quyết định ai được phân công lái; không dùng position nội bộ TMS để phủ quyết. */
export interface VexereStaffCandidate {
  id: string;
  full_name: string;
  position?: string | null;
}

const normalizeName = (value: string) => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

export function uniqueVexereDriverMatch<T extends VexereStaffCandidate>(
  staff: readonly T[],
  sourceDriverName: string,
): T | null {
  const key = normalizeName(sourceDriverName);
  if (!key) return null;
  const matches = staff.filter((person) => normalizeName(person.full_name) === key);
  return matches.length === 1 ? matches[0]! : null;
}
