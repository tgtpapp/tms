export interface TripStaffRole {
  position: 'lai_xe' | 'phu_xe' | 'nhan_vien';
  job_title: string | null;
}

/** A trip helper must have the actual displayed job title "Phụ xe".
 *  If no custom title exists, fall back to the staff category. */
export function isTripHelper(staff: TripStaffRole): boolean {
  const title = staff.job_title?.trim() || (staff.position === 'phu_xe' ? 'Phụ xe' : '');
  const normalized = title.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ');
  return normalized === 'phu xe';
}
