// Nhãn trạng thái yêu cầu AI Self-Healing (SA05).
// PHẢI khớp ràng buộc của public.platform_self_heal_runs.status trong
// supabase/migrations/20270113000000_platform_self_heal_maintenance.sql:
// queued | dispatching | running | success | failure | cancelled.
// Edge Function platform-self-heal ghi đúng sáu giá trị này; không có
// 'completed'/'failed' trong DB — dùng sai tên sẽ hiện nguyên trạng thái thô.
export const SELF_HEAL_RUN_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: 'Đang chờ',
  dispatching: 'Đang giao việc',
  running: 'Đang chạy',
  success: 'Hoàn tất',
  failure: 'Thất bại',
  cancelled: 'Đã hủy',
};

export function selfHealRunStatusLabel(status: string): string {
  return SELF_HEAL_RUN_STATUS_LABELS[status] ?? status;
}
