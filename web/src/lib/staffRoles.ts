/** Chỉ nhân sự được phân loại Phụ xe trong hồ sơ mới được chọn làm phụ xe. */
export function isAssistantEligible(staff: { position?: string | null; job_title?: string | null }): boolean {
  if (staff.position === 'phu_xe') return true;
  const title = (staff.job_title ?? '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLocaleLowerCase('vi').trim();
  return /(^|\\s)phu\\s+xe($|\\s)/.test(title);
}
