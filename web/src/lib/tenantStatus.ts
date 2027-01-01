const TENANT_STATUS_LABELS: Record<string, string> = {
  active: 'Hoạt động',
  suspended: 'Tạm ngưng',
  pending: 'Chờ kích hoạt',
  expired: 'Hết hạn',
  in_progress: 'Đang thực hiện',
  running: 'Đang chạy',
  queued: 'Đang chờ',
  completed: 'Hoàn tất',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
  unknown: 'Chưa xác định',
};

/** Chuẩn hóa trạng thái nhà xe độc lập để có thể kiểm thử trực tiếp bằng Node. */
export function tenantStatusBadge(status: string): string {
  const key = String(status ?? '').trim().toLowerCase().replace(/[ -]+/g, '_');
  return TENANT_STATUS_LABELS[key] ?? 'Chưa xác định';
}
