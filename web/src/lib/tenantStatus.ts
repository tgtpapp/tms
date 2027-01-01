const TENANT_STATUS_LABELS: Record<string, string> = {
  active: 'Hoạt động',
  suspended: 'Tạm ngưng',
  pending: 'Chờ kích hoạt',
};

/** Nhãn riêng cho vòng đời nhà xe; trạng thái khác dùng bộ nhãn nền tảng chung. */
export function tenantStatusBadge(status: string, fallback: (value: string) => string): string {
  const key = String(status ?? '').trim().toLowerCase().replace(/[ -]+/g, '_');
  return TENANT_STATUS_LABELS[key] ?? fallback(status);
}
