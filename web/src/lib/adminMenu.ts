// Menu Admin: gom các mục đã lọc theo quyền thành nhóm, tính vai trò hiển thị và danh sách tab dưới đáy (điện thoại).
// Thuần (không gọi mạng, không đọc trạng thái app) để kiểm thử được bằng `npm run test:unit`.

export type MenuItemIn = { key: string; label: string; icon: string };
export type MenuGroup = { title: string; items: MenuItemIn[] };

/** Nhóm chức năng theo bố cục Menu Admin. Mục không nằm trong nhóm nào sẽ vào nhóm "Khác" (không mất mục). */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Vận hành & điều phối nhanh', keys: ['trips', 'vitri', 'driver', 'sell', 'parcels', 'charters', 'reports', 'fuel', 'km', 'safety'] },
  { title: 'Quản trị hệ thống & nhân sự', keys: ['staff', 'labor', 'timesheet', 'users', 'roles', 'branches', 'routes', 'vehicles', 'repairs', 'gioithieu'] },
  { title: 'Văn bản, tự động hóa & cấu hình', keys: ['docs', 'archive', 'scan', 'settings', 'audit', 'giaitri'] },
  { title: 'Cá nhân', keys: ['account', 'support'] },
];
const KHAC = 'Khác';

/** Gom các mục đã hiển thị (đã lọc quyền) theo nhóm; bỏ nhóm rỗng; mục lạ đưa vào "Khác". */
export function groupMenu(shown: MenuItemIn[]): MenuGroup[] {
  const byKey = new Map(shown.map((i) => [i.key, i] as const));
  const used = new Set<string>();
  const out: MenuGroup[] = [];
  for (const g of GROUPS) {
    const items = g.keys.map((k) => byKey.get(k)).filter((x): x is MenuItemIn => !!x);
    for (const i of items) used.add(i.key);
    if (items.length) out.push({ title: g.title, items });
  }
  const rest = shown.filter((i) => !used.has(i.key));
  if (rest.length) out.push({ title: KHAC, items: rest });
  return out;
}

/** Nhãn vai trò hiển thị: ADMIN / QUẢN LÝ / LÁI XE / NHÂN VIÊN (ưu tiên từ trên xuống). */
export function roleBadge(p: { isAdmin: boolean; canViewAll: boolean; isDriver: boolean }): string {
  if (p.isAdmin) return 'ADMIN';
  if (p.canViewAll) return 'QUẢN LÝ';
  if (p.isDriver) return 'LÁI XE';
  return 'NHÂN VIÊN';
}

/** Dòng phạm vi: tên các văn phòng đang hoạt động lấy từ dữ liệu, nối bằng " • ". Rỗng thì không hiện. */
export function scopeLine(names: string[]): string {
  return names.map((s) => s.trim()).filter(Boolean).join(' • ');
}

/** Tab dưới đáy điện thoại. Menu luôn có; các tab khác chỉ hiện khi người dùng có quyền vào mục đó. */
export const BOTTOM_TABS: MenuItemIn[] = [
  { key: 'vitri', label: 'Điều xe', icon: 'marker' },
  { key: 'sell', label: 'Vé & Hàng', icon: 'ticket' },
  { key: 'trips', label: 'Lịch 24h', icon: 'calendar' },
  { key: 'menu', label: 'Menu', icon: 'grid' },
];

export function bottomTabs(shownKeys: Set<string>): MenuItemIn[] {
  return BOTTOM_TABS.filter((t) => t.key === 'menu' || shownKeys.has(t.key));
}
