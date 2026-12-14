# Bố cục Sidebar + nút Ghim + hệ màu Premium SaaS — kết quả kiểm thử

Phạm vi: **chỉ giao diện Premium**. Giao diện Classic không bị chỉnh sửa bất kỳ nội dung nào.

## 1. Tệp thay đổi

| Tệp | Thay đổi |
|---|---|
| `web/src/styles.premium.css` | **Chỉ thêm** mục `24` (~475 dòng) ở cuối tệp + sửa 3 chỗ đã ghi rõ. Toàn bộ 2520 dòng cũ giữ nguyên. |

Không sửa: `web/src/styles.css`, `web/src/screens/TenantShell.tsx`, `web/src/components/UiSettings.tsx`,
`web/src/main.tsx`, không đổi DOM, không đổi logic, không đổi nghiệp vụ/phân quyền/dữ liệu.

## 2. Lỗi gốc đo được TRƯỚC khi sửa (bản commit `a68f111`)

| Trạng thái | Bề rộng sidebar | `.main` bắt đầu | Chồng lấn | Nền sidebar |
|---|---|---|---|---|
| Ghim | 258px | 258px | 0px | `#0F172A` (navy) |
| **Bỏ ghim** | **258px** | **68px** | **190px** | `#0F172A` |

→ Hai lỗi đúng như báo cáo:
1. Sidebar navy đậm cạnh nội dung trắng = "nửa đen nửa trắng".
2. Bỏ ghim: sidebar `position: fixed` rộng 258px **đè lên nội dung 190px** (`.main` chỉ chừa 68px bằng `margin-left`).

## 3. Kết quả SAU khi sửa

### 3.1 Bố cục & nút Ghim

| Trạng thái | Sidebar | `.main` | Chồng lấn | Nút Ghim |
|---|---|---|---|---|
| Ghim | 288px | 1078px | **0px** | 34×34, trong sidebar |
| Bỏ ghim (thu gọn) | 76px | 1290px | **0px** | 32×32, trong sidebar |
| Hover để mở tạm | 76px | 1290px | **0px** | bấm được |
| Bấm Ghim khi đang thu gọn | → 288px | → 1078px | 0px | `aria-pressed=true` |

- Lưới 2 cột `grid-template-columns: 288px minmax(0,1fr)`, thu gọn `76px`, `transition 200ms`.
- Nút Ghim `position: absolute` góc trên phải `.side-brand`, `z-index: 60`, luôn hiển thị ở mọi trạng thái
  (bản cũ ẩn khi thu gọn ⇒ không có đường ghim lại).
- Nhãn menu dài nhất ("Chi nhánh & phòng vé") nay nằm **1 dòng**, không cắt chữ.
- Bỏ hẳn `margin-left: 68px` sót lại từ bố cục `position: fixed`.

### 3.2 Màu sắc (đo bằng `getComputedStyle`)

| Thành phần | Light | Dark |
|---|---|---|
| Sidebar | `#F8FAFC` ✓ | `#0F172A` ✓ |
| Nền nội dung | `#F1F5F9` ✓ | `#0F172A` ✓ |
| Thẻ cài đặt | `#FFFFFF` ✓ | `#1E293B` ✓ |
| Viền phân cách | `#E2E8F0` ✓ | `#1E293B` ✓ |
| Bo góc thẻ / bóng | `12px` / `rgba(15,23,42,.05)` ✓ | `12px` |
| Mục menu đang chọn | tint `#ECFDF5`, chữ `#047857`, thanh chỉ báo 3px | tint tối, chữ màu chủ đạo |
| Segmented control | rãnh `#F1F5F9`, mục chọn nền trắng | rãnh `#0B1220`, mục chọn `#1E293B` |

Nhãn nhóm `.ux-sec h4`: 11.2px, weight 600, letter-spacing 1.12px, uppercase — đúng yêu cầu.

### 3.3 Tương phản (WCAG)

| Phần tử | Light | Dark |
|---|---|---|
| Nút Ghim đang ghim | 3.86:1 | **5.17:1** |
| Mục menu đang chọn | 5.06:1 | **8.77:1** |
| Quét toàn bộ nút/nhãn nền đặc | — | **0 phần tử dưới 3:1** |

Đã sửa: ở chế độ tối `theme.ts` nâng độ sáng `--primary`, nên nền đặc + chữ trắng bị chìm
(1.35:1 ở ô "hôm nay" của lịch). Nay dùng token đậm `--pe-acc-solid` cho mọi bề mặt tô đặc.

### 3.4 Classic KHÔNG bị ảnh hưởng (bằng chứng runtime)

Tắt (disable) toàn bộ stylesheet Premium khi đang ở Classic và so sánh computed style của
12 phần tử (`.sidebar`, `.side-pin`, `.main`, `.card`, `.side-link.on`, `.side-brand`, `.topbar`,
`.ai-fab`, `.seg`, `.ux-sec`, `body`, `.item`):

```
premiumRuleHitsInClassic: 0
diffs: []
```

→ Đã tải stylesheet mà **không một dòng nào khớp** DOM Classic. Nút Ghim Classic vẫn 30×30,
thẻ Classic vẫn 14px, sidebar Classic vẫn trong suốt như bản gốc.

## 4. Hồi quy

| Kiểm tra | Kết quả |
|---|---|
| `npx tsc --noEmit` | ĐẠT |
| `npm run test:unit` | 58 pass / 0 fail |
| `npm run build` | ĐẠT |
| `npm run check` (icon + tsc + unit + build + ext + zip) | ĐẠT — `1.2.37, 10 tệp, 77 KB` |
| Tràn ngang 1366 / 1024 / 390 × light+dark | **0px** (6/6) |

## 5. Ảnh

`docs/artifact-ui-premium/01-light-ghim.png` … `05-light-ghim-active.png`
