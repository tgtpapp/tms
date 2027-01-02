// Menu Admin: gom các mục đã lọc theo quyền thành nhóm, tính vai trò hiển thị và danh sách tab dưới đáy (điện thoại).
// Thuần (không gọi mạng, không đọc trạng thái app) để kiểm thử được bằng `npm run test:unit`.

export type MenuItemIn = { key: string; label: string; icon: string };
export type MenuGroup = { title: string; items: MenuItemIn[] };

/** Nhóm cố định của Menu Admin, thứ tự mục theo bảng phân nhóm. Mục không nằm trong bảng (labor, timesheet, parcels...) vào "Khác" ở cuối (không mất mục). */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Điều hành & bán vé', keys: ['dash', 'trips', 'vitri', 'driver', 'sell', 'charters', 'safety'] },
  { title: 'Xe, nhiên liệu & chi phí', keys: ['fuel', 'km', 'repairs', 'reports', 'vehicles', 'routes'] },
  { title: 'Quản lý & hợp đồng', keys: ['staff', 'labor', 'timesheet', 'branches', 'gioithieu'] },
  { title: 'Văn bản & hồ sơ', keys: ['docs', 'archive', 'scan'] },
  { title: 'Tài khoản & hệ thống', keys: ['users', 'roles', 'settings', 'ai-center', 'audit', 'account', 'support', 'giaitri'] },
];
const KHAC = 'Khác';

/**
 * Biểu tượng riêng cho từng chức năng (không mục nào dùng chung biểu tượng với mục khác).
 * Trước đây Vị trí xe / Việc của tôi / tab Điều xe dùng chung `marker`, Điều hành / Lịch 24h dùng chung
 * `calendar`, Hợp đồng / Hợp đồng lao động dùng chung `document`: nhìn nhanh trên màn hình nhỏ rất dễ lẫn.
 * Tên được ánh xạ sang các component Lucide trong MenuIcon.tsx.
 */
export const MENU_ICONS: Record<string, string> = {
  trips: 'calendar-day',        // Điều hành (lịch chạy trong ngày)
  vitri: 'location-arrow',      // Vị trí xe (định vị, khác hẳn "việc của tôi")
  driver: 'steering-wheel',     // Việc của tôi (vô lăng — việc của lái xe)
  sell: 'ticket',               // Bán vé
  charters: 'file-signature',   // Hợp đồng (ký kết)
  safety: 'shield-exclamation', // Giám sát ATGT
  fuel: 'gas-pump',             // Nhiên liệu
  km: 'road',                   // Km xe
  repairs: 'tools',             // Sửa chữa
  reports: 'chart-histogram',   // Báo cáo
  vehicles: 'bus',              // Xe
  routes: 'route',              // Tuyến
  staff: 'id-badge',            // Lái xe & nhân viên / Thông tin của tôi
  labor: 'clipboard-list',      // Hợp đồng lao động
  timesheet: 'calendar-check',  // Bảng chấm công
  branches: 'sitemap',          // Chi nhánh & phòng vé
  gioithieu: 'building',        // Giới thiệu nhà xe
  docs: 'document-signed',      // Văn bản
  archive: 'folder',            // Lưu trữ hồ sơ
  scan: 'camera',               // Scan tài liệu
  users: 'users',               // Người dùng
  roles: 'shield-check',        // Vai trò
  settings: 'settings',         // Cấu hình
  'ai-center': 'sitemap',       // AI Command Center — mạng lưới AI, khác biểu tượng bánh răng Cấu hình
  audit: 'time-past',           // Nhật ký
  account: 'user',              // Tài khoản của tôi
  support: 'headset',           // Báo sự cố
  giaitri: 'play',              // Giải trí
};

const QUICK_TITLE = 'Thường dùng';

/**
 * Lối tắt thật sự dùng nhanh: những mục KHÔNG có trên thanh tab dưới đáy.
 * Trước đây nhóm "Thường dùng" lặp lại đúng Điều hành / Vị trí xe / Việc của tôi / Bán vé — tức là
 * 4 mục đã nằm sẵn ở thanh điều hướng dưới đáy, vừa trùng lặp vừa chiếm chỗ của nhóm nghiệp vụ.
 */
export const QUICK_DEFAULT = ['scan', 'driver', 'support'];
const QUICK_MAX = 4;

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

/**
 * Lối tắt "Thường dùng": xếp theo lượt mở giảm dần, thiếu thì bổ sung theo QUICK_DEFAULT.
 * `exclude` là các mục đã có trên thanh tab dưới đáy — không lặp lại chúng ở đây nữa.
 * Chỉ lấy mục người dùng đang được phép thấy (đã lọc quyền).
 */
export function quickItems(shown: MenuItemIn[], usage: Usage, exclude: Set<string> = new Set(), max = QUICK_MAX): MenuItemIn[] {
  const byKey = new Map(shown.filter((i) => !exclude.has(i.key)).map((i) => [i.key, i] as const));
  const keys = Object.keys(usage)
    .filter((k) => (usage[k] ?? 0) > 0 && byKey.has(k))
    .sort((a, b) => (usage[b] - usage[a]) || a.localeCompare(b));
  for (const k of QUICK_DEFAULT) if (keys.length < max && byKey.has(k) && !keys.includes(k)) keys.push(k);
  return keys.slice(0, max).map((k) => byKey.get(k)!);
}

/** Gom các mục đã hiển thị (đã lọc quyền) theo nhóm; bỏ nhóm rỗng; mục lạ đưa vào "Khác". Có mục thường dùng thì thêm nhóm "Thường dùng" lên đầu. */
export function groupMenu(shown: MenuItemIn[], quick: MenuItemIn[] = []): MenuGroup[] {
  const byKey = new Map(shown.map((i) => [i.key, i] as const));
  const used = new Set<string>();
  const out: MenuGroup[] = [];
  if (quick.length) out.push({ title: QUICK_TITLE, items: quick });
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
  { key: 'vitri', label: 'Vị trí xe', icon: 'location-arrow' },
  { key: 'sell', label: 'Bán vé', icon: 'ticket' },
  { key: 'trips', label: 'Điều hành', icon: 'calendar-day' },
  { key: 'menu', label: 'Menu', icon: 'grid' },
];

/** Các tab dưới đáy người dùng thực sự thấy — dùng để loại trùng với nhóm "Thường dùng" của màn Menu. */
export function bottomTabs(shownKeys: Set<string>): MenuItemIn[] {
  return BOTTOM_TABS.filter((t) => t.key === 'menu' || shownKeys.has(t.key));
}

/** Các mục đã có lối tắt ở thanh tab dưới đáy (không lặp lại trong màn Menu). */
export function quickExcluded(shownKeys: Set<string>): Set<string> {
  return new Set(bottomTabs(shownKeys).map((t) => t.key).filter((k) => k !== 'menu'));
}
