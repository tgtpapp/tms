# Menu / Điều hướng — chỉnh sửa giao diện

Ghi lại **những gì đã sửa** ở màn Menu và thanh điều hướng, kèm bằng chứng kiểm thử.

## 1. Lỗi và điểm trùng lặp đã sửa

### 1.1. Trùng lặp chức năng

| Trước | Sau |
|---|---|
| Nhóm **Thường dùng** lấy mặc định `Điều hành`, `Vị trí xe`, `Việc của tôi`, `Bán vé` — **cả 4 mục này đã nằm sẵn trên thanh tab dưới đáy**. Người dùng thấy đúng 4 mục đó hai lần trên cùng một màn hình. | `quickItems()` loại mọi mục **đã có trên thanh tab dưới đáy**. Mặc định còn `Scan tài liệu`, `Việc của tôi`, `Báo sự cố` — tức lối tắt thật sự không có ở thanh dưới. Lượt mở vẫn được ưu tiên như cũ (`menu.dung.<uid>`), kể cả mục do người dùng mở nhiều. |
| Thanh tab đáy dùng nhãn lệch với menu: **`Điều xe`** (menu gọi `Vị trí xe`), **`Vé & Hàng`** (menu gọi `Bán vé`), **`Lịch 24h`** (menu gọi `Điều hành`). Cùng một chức năng hai tên khác nhau. | Tab dùng đúng tên nghiệp vụ: **`Vị trí xe` · `Bán vé` · `Điều hành` · `Menu`**. Không đổi tên chức năng nào trong nghiệp vụ. |
| Nhóm cũ `Điều hành & bán vé` chứa cả **Báo sự cố** (việc cá nhân), `Danh mục & chi nhánh` trộn Tuyến / Xe / ATGT / Giới thiệu. | 5 nhóm theo đúng nghiệp vụ vận hành: **Điều hành & bán vé** · **Xe, nhiên liệu & chi phí** · **Quản lý & hợp đồng** · **Văn bản & hồ sơ** · **Tài khoản & hệ thống**. Mục lạ vẫn vào **Khác** — không mất chức năng nào. |
| Nút **Quét QR** trùng với nút "Quét QR" của thanh bên (bản máy tính). | Chỉ hiện khi người dùng có mục để mở; trên máy tính thu thành thẻ gọn 340px thay vì kéo hết bề ngang. |

### 1.2. Biểu tượng

| Trước | Sau |
|---|---|
| `Vị trí xe` và `Việc của tôi` **cùng** `marker`; tab `Điều xe` cũng `marker`. | `Vị trí xe` → `location-arrow`, `Việc của tôi` → `steering-wheel`. |
| `Điều hành` và tab `Lịch 24h` **cùng** `calendar`. | `Điều hành` → `calendar-day` (lịch theo ngày). |
| `Hợp đồng` và `Hợp đồng lao động` **cùng** `document`. | `Hợp đồng` → `file-signature`, `Hợp đồng lao động` → `clipboard-list`. |
| `Chi nhánh & phòng vé` và `Giới thiệu nhà xe` **cùng** `building`. | `Chi nhánh & phòng vé` → `sitemap`. |

Ngoài ra **chuẩn hóa khung biểu tượng**: mọi hàng dùng chung một ô 36×36, nét 17px, cùng màu — trước đây biểu tượng là chữ trần cỡ 18px nên các icon lệch cỡ và lệch độ dày nét.

Test `mỗi chức năng một biểu tượng riêng` chặn việc tái phát: nó so **toàn bộ** bảng icon và báo lỗi nếu có hai mục trùng.

### 1.3. Nút chuông trên header xanh

Nút tròn trắng đặc, độ tương phản cao, "nổi" hơn cả tiêu đề. Nay: nền `rgba(255,255,255,.14)`, viền mảnh `rgba(255,255,255,.34)`, icon trắng, số chưa đọc thu nhỏ có viền cùng màu header để không "nổ". Popup thông báo bên trong giữ nguyên nền đục để đọc rõ.

### 1.4. Nút nổi "Hỏi AI" đè nội dung

- **Điện thoại:** `.adm` được chừa `padding-bottom: 72px` khi có nút nổi, đủ để hàng cuối **và mũi tên `>`** không bị nút che — đo thực tế: hàng cuối kết thúc ở `y=699`, nút bắt đầu `y=740`.
- **Tablet / máy tính:** nút đặt ở góc dưới bên phải vùng nội dung (`right/bottom: 18px`), không đè thanh bên trái, không đè thanh tab (thanh tab đã ẩn ở cỡ này).

## 2. Responsive

| Cỡ | Bố cục |
|---|---|
| **< 720px (điện thoại)** | Danh sách thẻ dọc 1 cột, hàng cao tối thiểu 52px (vùng chạm ngón tay), thanh tab dưới đáy cố định 4 ô đều nhau, nhãn dài tự cắt bằng `…` thay vì đẩy tràn. |
| **720–899px (tablet)** | Màn Menu thành **lưới 2 cột**; băng tiêu đề, khối tài khoản, nút Quét QR trải hết bề ngang; nhóm cuối trải hết bề ngang. Nhóm "Thường dùng" thành **dải lối tắt ngang**. |
| **> 899px (máy tính)** | Lưới 2 cột, khung nội dung giới hạn `max-width: 1180px` (không phình như điện thoại phóng to), hover rõ ràng (`:hover` đổi nền + ô biểu tượng đảo màu), `cursor: pointer`. |
| **≥ 1400px** | 3 cột cho thoáng. |

## 3. Code

### 3.1. `web/src/lib/adminMenu.ts` (nguồn duy nhất)

```ts
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Điều hành & bán vé', keys: ['trips', 'vitri', 'driver', 'sell', 'charters', 'safety'] },
  { title: 'Xe, nhiên liệu & chi phí', keys: ['fuel', 'km', 'repairs', 'reports', 'vehicles', 'routes'] },
  { title: 'Quản lý & hợp đồng', keys: ['staff', 'labor', 'timesheet', 'branches', 'gioithieu'] },
  { title: 'Văn bản & hồ sơ', keys: ['docs', 'archive', 'scan'] },
  { title: 'Tài khoản & hệ thống', keys: ['users', 'roles', 'settings', 'ai-center', 'audit', 'account', 'support', 'giaitri'] },
];

/** Biểu tượng riêng cho từng chức năng (không mục nào dùng chung biểu tượng với mục khác). */
export const MENU_ICONS: Record<string, string> = {
  trips: 'calendar-day', vitri: 'location-arrow', driver: 'steering-wheel', sell: 'ticket',
  charters: 'file-signature', safety: 'shield-exclamation', fuel: 'gas-pump', km: 'road',
  repairs: 'tools', reports: 'chart-histogram', vehicles: 'bus', routes: 'route',
  staff: 'id-badge', labor: 'clipboard-list', timesheet: 'calendar-check', branches: 'sitemap',
  gioithieu: 'building', docs: 'document-signed', archive: 'folder', scan: 'camera',
  users: 'users', roles: 'shield-check', settings: 'settings', audit: 'time-past',
  account: 'user', support: 'headset', giaitri: 'play',
};

/** Lối tắt thật sự dùng nhanh: những mục KHÔNG có trên thanh tab dưới đáy. */
export const QUICK_DEFAULT = ['scan', 'driver', 'support'];
const QUICK_MAX = 4;

export function quickItems(shown: MenuItemIn[], usage: Usage, exclude: Set<string> = new Set(), max = QUICK_MAX): MenuItemIn[] {
  const byKey = new Map(shown.filter((i) => !exclude.has(i.key)).map((i) => [i.key, i] as const));
  const keys = Object.keys(usage)
    .filter((k) => (usage[k] ?? 0) > 0 && byKey.has(k))
    .sort((a, b) => (usage[b] - usage[a]) || a.localeCompare(b));
  for (const k of QUICK_DEFAULT) if (keys.length < max && byKey.has(k) && !keys.includes(k)) keys.push(k);
  return keys.slice(0, max).map((k) => byKey.get(k)!);
}

export const BOTTOM_TABS: MenuItemIn[] = [
  { key: 'vitri', label: 'Vị trí xe', icon: 'location-arrow' },
  { key: 'sell', label: 'Bán vé', icon: 'ticket' },
  { key: 'trips', label: 'Điều hành', icon: 'calendar-day' },
  { key: 'menu', label: 'Menu', icon: 'grid' },
];

/** Các mục đã có lối tắt ở thanh tab dưới đáy (không lặp lại trong màn Menu). */
export function quickExcluded(shownKeys: Set<string>): Set<string> {
  return new Set(bottomTabs(shownKeys).map((t) => t.key).filter((k) => k !== 'menu'));
}
```

### 3.2. `web/src/components/AdminMenu.tsx`

```tsx
// Lối tắt "Thường dùng" không lặp lại các mục đã có trên thanh tab dưới đáy.
const shownKeys = useMemo(() => new Set(shown.map((i) => i.key)), [shown]);
const quick = useMemo(
  () => quickItems(shown, readUsage(userId), quickExcluded(shownKeys)),
  [shown, shownKeys, userId],
);
const groups = useMemo(() => groupMenu(shown, quick), [shown, quick]);

// Nhóm "Thường dùng" có lớp riêng: trên tablet / máy tính thành dải lối tắt ngang,
// tránh thẻ chỉ 1–2 mục nằm cạnh thẻ 6–7 mục tạo khoảng trống lớn.
<section key={g.title} className={g.title === 'Thường dùng' ? 'adm-grp adm-quick' : 'adm-grp'} aria-label={g.title}>
```

### 3.3. CSS responsive (`web/src/styles.css`)

Ba điểm ngắt, comment rõ từng phần: `< 720px`, `720–899px`, `> 899px` (+ `≥ 1400px`). Trích phần quan trọng:

```css
/* Số đo dùng chung: một nguồn duy nhất cho kích thước icon, hàng, khoảng đệm. */
.adm, .mtab-bar {
  --adm-icon: 36px; --adm-icon-fs: 17px; --adm-row-h: 52px; --adm-gap: 12px;
  --adm-radius: 16px; --adm-max: 1180px;
}

/* Ô biểu tượng: CÙNG một khung, cùng cỡ nét, cùng màu — mọi hàng đều nhau. */
.adm-row > :first-child {
  flex: none; display: grid; place-items: center;
  width: var(--adm-icon); height: var(--adm-icon);
  border-radius: 11px; font-size: var(--adm-icon-fs);
  background: color-mix(in srgb, #1967D2 9%, var(--surface)); color: #1967D2;
}

/* Nút chuông trên nền xanh: nền bán trong suốt + viền mảnh thay cho nút tròn trắng chói. */
.adm-head .nb-btn {
  background: rgba(255, 255, 255, .14); color: #fff;
  border: 1px solid rgba(255, 255, 255, .34);
}

/* Chừa chỗ cho nút nổi "Hỏi AI" để mục cuối cùng không bị che. */
body.has-ai-fab .adm { padding-bottom: 72px; }
@media (min-width: 720px) { body.has-ai-fab .adm { padding-bottom: 56px; } }

/* ĐIỆN THOẠI (< 720px) */
@media (max-width: 719px) {
  .mtab-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 55;
    display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; }
  .mtab > span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ai-dock { bottom: calc(72px + env(safe-area-inset-bottom)); }
}

/* TABLET (720–899px) và MÁY TÍNH (> 899px) */
@media (min-width: 720px) {
  .adm { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 16px; }
  .adm-head, .adm-acc { grid-column: 1 / -1; }
  .adm-qr { grid-column: 1 / -1; max-width: 340px; }
  .adm-grp:last-child { grid-column: 1 / -1; }
  .adm-quick { grid-column: 1 / -1; display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 320px)); justify-content: start; }
}
@media (min-width: 900px) {
  .adm { max-width: 1180px; margin: 0 auto; }
  .adm-row:hover > :first-child { background: #1967D2; color: #fff; }
  .ai-dock { bottom: calc(18px + env(safe-area-inset-bottom)); right: calc(18px + env(safe-area-inset-right)); }
}
```

## 4. Kiểm thử đã chạy

| Bộ | Kết quả |
|---|---|
| `tests/unit/adminMenu.test.ts` | **13/13 đạt** (thêm 4 ca mới: chống lặp tab dưới đáy, icon riêng từng mục, nhãn tab không trùng menu, bảng nhóm mới) |
| `npm run test:unit` (toàn bộ) | **153/153 đạt** |
| `npx tsc --noEmit` | không lỗi |
| `node scripts/check-icons.mjs` | 36 biểu tượng, đều có trong Uicons (3 icon mới: `calendar-day`, `location-arrow`, `steering-wheel`, `sitemap`, `file-signature`, `clipboard-list` đã sinh lại vào `iconPacks.css`) |
| `npm run check` | **đạt** (icon + typecheck + unit + build + tiện ích) |

### Kiểm tra trực quan (Chromium thật)

Ảnh trong `docs/anh-menu/`:

| Tệp | Nội dung |
|---|---|
| `menu-di-dong.png` | 390×844 — 1 cột, thanh tab 4 ô, chuông không chói |
| `menu-tablet.png` | 820×1180 — lưới 2 cột, "Thường dùng" là dải ngang |
| `menu-may-tinh.png` | 1366×900 — khung 1180px, 2 cột, hover |
| `menu-di-dong-cuoi-danh-sach.png` | cuộn hết danh sách — hàng cuối + mũi tên `>` **không** bị nút Hỏi AI che |

Đo va chạm ở cuối danh sách (script đo trực tiếp trên DOM):

| Cỡ | Hàng cuối ↔ nút Hỏi AI | Mũi tên `>` ↔ nút Hỏi AI | Nút Hỏi AI ↔ thanh tab | Tràn ngang |
|---|---|---|---|---|
| 390×844 | không chạm | không chạm | không chạm | 0px |
| 820×1180 | không chạm | không chạm | không chạm | 0px |
| 1366×900 | không chạm | không chạm | không chạm | 0px |

## 4.1. Trạng thái nhánh

Nhánh `arena/e8d1cb8a-tms` đã được `git merge origin/main` (fast-forward lên `a396a7e`) trước khi áp phần Menu, để **không đánh mất** bản vá fail-closed Vexere và các thay đổi khác của `main`. Phần Menu được áp lại trên bản `main` (gồm cả mục `AI Command Center` mới của `main`); các tệp ngoài phạm vi Menu giữ nguyên bản `main`.

## 5. Chưa kiểm chứng

- Chưa chạy **kịch bản đầu-cuối đầy đủ** của repo (`e2e/dang-nhap-phan-quyen.spec.ts`) vì cần Supabase local; mới chạy kiểm thử đơn vị, typecheck, build và đo bố cục trên trình duyệt thật với trang dựng sẵn theo đúng DOM/CSS của app.
- `MobileTabBar.tsx` giữ nguyên mã; thay đổi nhãn/icon đến từ `BOTTOM_TABS`.
- Không có thay đổi nào ở tầng dữ liệu, quyền truy cập hay hành vi điều hướng: cùng một `onOpen`, cùng `aria-current`, cùng logic lọc quyền.

## 6. Tệp đã sửa

- `web/src/lib/adminMenu.ts` — nhóm, icon, lối tắt, tab dưới đáy
- `web/src/components/AdminMenu.tsx` — dùng lối tắt mới, lớp `adm-quick`
- `web/src/styles.css` — viết lại khối Menu/Điều hướng (3 điểm ngắt, có comment)
- `web/src/screens/TenantShell.tsx` — icon riêng cho từng mục ở thanh bên
- `web/src/iconPacks.css` — sinh lại (thêm 6 biểu tượng)
- `web/tests/unit/adminMenu.test.ts` — cập nhật + 4 ca mới
