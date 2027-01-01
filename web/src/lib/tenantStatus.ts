import { platformStatusLabel } from './platformLocale';

export function tenantStatusBadge(status: string): string {
  const map: Record<string, string> = {
    active: 'Hoạt động',
    suspended: 'Tạm ngưng',
    pending: 'Chờ kích hoạt',
  };
  return map[status] ?? platformStatusLabel(status);
}
