// Menu Admin: gom các mục đã lọc theo quyền thành nhóm, tính vai trò hiển thị và danh sách tab dưới đáy (điện thoại).
// Thuần (không gọi mạng, không đọc trạng thái app) để kiểm thử được bằng `npm run test:unit`.

export type MenuItemIn = { key: string; label: string; icon: string };
export type MenuGroup = { title: string; items: MenuItemIn[] };

/** Nhóm cố định của Menu Admin, thứ tự mục theo bảng phân nhóm. Mục không nằm trong bảng (labor, timesheet, parcels...) vào "Khác" ở cuối (không mất mục). */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Điều hành & bán vé', keys: ['trips', 'vitri', 'driver', 'sell', 'charters', 'support'] },
  { title: 'Nhiên liệu & vận hành xe', keys: ['fuel', 'km', 'repairs', 'reports'] },
  { title: 'Danh mục & chi nhánh', keys: ['branches', 'routes', 'vehicles', 'safety', 'gioithieu'] },
  { title: 'Nhân sự & người dùng', keys: ['staff', 'users', 'roles'] },
  { title: 'Văn bản, hồ sơ & cấu hình', keys: ['docs', 'archive', 'scan', 'settings', 'audit', 'ai-center', 'account', 'giaitri'] },
];
const KHAC = 'Khác';

/** Mục thường dùng khi người dùng chưa mở mục nào: Điều hành, Vị trí xe, Việc của tôi, Bán vé. */
export const FREQUENT_DEFAULT = ['trips', 'vitri', 'driver', 'sell'];
const FREQUENT_MAX = 4;
const FREQUENT_TITLE = 'Thường dùng';

export type Usage = Record<string, number>;
const usageKey = (uid: string) => `menu.dung.${uid}`;

/** Số lần mở từng mục của một người dùng (lưu trên máy). Lỗi đọc thì trả rỗng. */
export function readUsage(uid: string): Usage {
  try {
    const v = JSON.parse(localStorage.getItem(usageKey(uid)) ?? '{}');
    return v && typeof v === 'object' ? (v as Usage) : {};
  } catch { return {}; }
}

/** Cộng 1 lượt mở cho mục. Menu tự nó không tính. */
export function bumpUsage(uid: string, key: string): void {
  if (!uid || !key || key === 'menu') return;
  try {
    const u = readUsage(uid);
    u[key] = (u[key] ?? 0) + 1;
    localStorage.setItem(usageKey(uid), JSON.stringify(u));
  } catch { /* bỏ qua: không lưu được thì thôi */ }
}

/** Mục thường dùng: xếp theo lượt mở giảm dần; thiếu thì bổ sung theo danh sách mặc định. Chỉ lấy mục đang hiện. */
export function frequentItems(shown: MenuItemIn[], usage: Usage, max = FREQUENT_MAX): MenuItemIn[] {
  const byKey = new Map(shown.map((i) => [i.key, i] as const));
  const keys = Object.keys(usage)
    .filter((k) => (usage[k] ?? 0) > 0 && byKey.has(k))
    .sort((a, b) => (usage[b] - usage[a]) || a.localeCompare(b));
  for (const k of FREQUENT_DEFAULT) if (keys.length < max && byKey.has(k) && !keys.includes(k)) keys.push(k);
  return keys.slice(0, max).map((k) => byKey.get(k)!);
}

/** Gom các mục đã hiển thị (đã lọc quyền) theo nhóm; bỏ nhóm rỗng; mục lạ đưa vào "Khác". Có mục thường dùng thì thêm nhóm "Thường dùng" lên đầu. */
export function groupMenu(shown: MenuItemIn[], frequent: MenuItemIn[] = []): MenuGroup[] {
  const byKey = new Map(shown.map((i) => [i.key, i] as const));
  const used = new Set<string>();
  const out: MenuGroup[] = [];
  if (frequent.length) out.push({ title: FREQUENT_TITLE, items: frequent });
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
