/** Eligibility for dispatch roles comes only from the assigned position in Staff. */
export function isAssistantEligible(staff: { position?: string | null }): boolean {
  return staff.position === 'phu_xe';
}
