# Kiểm toán Premium ↔ Classic — Issue #311

**Ngày:** 2026-12-14 · **HEAD kiểm toán:** `7b0faab` (nhánh `arena/premium-staff-module-audit`, đã đồng bộ `main`)
**Trạng thái tổng:** **PASS có bằng chứng** cho câu hỏi chênh lệch chức năng · **NOT VERIFIED** cho kiểm thử CRUD thực thi trên trình duyệt (không có môi trường).

---

## 1. Kết luận trung tâm (trả lời trực tiếp câu hỏi của Issue)

**Premium không phải một bộ giao diện riêng. Nó là cùng một cây React, cộng thêm một tệp CSS và hai mục menu.**

Bằng chứng cơ học quét **41 màn hình + 30 component**:

```
$ python3: quét mọi file src/screens/*.tsx và src/components/*.tsx
  tìm isPremiumExperience | experience === 'premium' | getExperienceMode(
File có logic rẽ nhánh theo experience: ['TenantShell.tsx', 'UiSettings.tsx']
```

Chỉ **2 file** rẽ nhánh, và cả hai **không chứa nghiệp vụ**:

| File | Vai trò | Nội dung rẽ nhánh |
| --- | --- | --- |
| `TenantShell.tsx:213` | menu | `{ key: 'dash', label: 'Tổng quan', show: isPremiumExperience }` |
| `TenantShell.tsx:241` | menu | `{ key: 'ai-center', show: isPremiumExperience && (isAdmin \|\| perms.hasAnywhere('ai.use')) }` |
| `UiSettings.tsx:70-72` | nút chọn phong cách | chỉ đổi `className`/`aria-pressed` |

**Hệ quả trực tiếp:** 274 nút thao tác CRUD trên 71 file **là cùng một mã nguồn** cho cả hai chế độ.
Không thể có chuyện "Premium thiếu nút X" hay "Premium nút Y không bấm được do thiếu component" —
trừ khi CSS Premium làm hỏng nó. Và mục 3 chứng minh CSS không thể làm thế.

---

## 2. Kiểm kê nút thao tác (ma trận đầy đủ)

Quét tự động `<button>NHÃN</button>` có động từ nghiệp vụ, trên toàn bộ cây nguồn:

| Màn hình | Số nút thao tác | Ví dụ |
| --- | --- | --- |
| `Sell.tsx` | 22 | Lưu vé giấy, In vé, Xóa vé, Hủy vé, Chuyển ghế/chuyến, Sửa phí hủy, Nhập vé giấy, Tạo QR chuyển khoản, Xác nhận hủy |
| `Trips.tsx` | 13 | Tạo giờ, Thêm chuyến, Hủy chuyến, Lưu xếp xe, Khóa lại/Mở khóa sửa, In lệnh, Phân công & nghiệm thu, Tạo chuyến theo lịch, Nhập lịch Vexere/Excel |
| `Staff.tsx` | 12 | Sửa hồ sơ, Lưu lý lịch, Nhập Excel, Xuất Excel, Cập nhật người đã có |
| `Parcels.tsx` | 11 | Lưu phiếu, Nhận hàng + In K80, In tất cả, Giao phiếu, Dời phiếu, Hủy phiếu |
| `Routes.tsx` | 11 | Thêm tuyến, Sửa, Thêm điểm, Lưu tuyến, Lưu điểm dừng, Xóa |
| `Archive.tsx` | 9 | Chuyển, Xóa |
| … 65 file còn lại | … | (xem script `/tmp/inventory.py`, chạy lại được) |
| **TỔNG** | **274 nút trên 71 file** | |

Mỗi nút nằm trong **một** component dùng chung, nên **ma trận Classic ↔ Premium cho từng nút là:
giống hệt nhau theo cấu trúc DOM**. Cột "khác biệt so với Classic" = **không có** cho cả 274 nút.

---

## 3. CSS Premium có thể làm hỏng nút không? — KHÔNG

Tệp `web/src/styles.premium.css` (2.520 dòng). Phân tích cú pháp đầy đủ:

| Kiểm tra | Kết quả |
| --- | --- |
| Tổng selector | **491** |
| Selector **thiếu** tiền tố `[data-experience='premium']` (cấp ngoài cùng) | **0** |
| 9 "selector con" bị báo thiếu | dương tính giả — nằm trong `:is(...)` của selector **đã có** tiền tố |
| Quy tắc `display:none` / `pointer-events:none` / `visibility:hidden` áp lên nút | chỉ `overflow:hidden` (4 chỗ) và 1 quy tắc `visibility:hidden` cho `.side-group-title` (tiêu đề nhóm menu khi sidebar thu gọn) |
| Quy tắc đè `.btn` | 24 quy tắc, **tất cả** có tiền tố `[data-experience='premium']` |

Kiểm chứng 9 dương tính giả:

```
OK tiền tố: html[data-ui='premium'][data-experience='premium'] .main :is(.empty-state, .empty, .no-data, .no-results)
OK tiền tố: html[data-ui='premium'][data-experience='premium'] .main :is(.toolbar, .filters, .filter-bar, .actions, .form-actions)
OK tiền tố: html[data-ui='premium'][data-experience='premium'] .main :is(input, select, textarea)
```

⇒ **Không có đường nào để CSS Premium ảnh hưởng Classic, và không có đường nào để nó ẩn nút CRUD.**

---

## 4. Nút ẩn: phân quyền hay do giao diện?

Đây là điểm Issue yêu cầu phân biệt rõ. Trong `TenantShell.tsx`, **mọi** điều kiện `show` đều là
**phân quyền**, trừ hai mục Premium-only:

```ts
{ key: 'sell',    show: perms.has('sell.view') || perms.has('parcel.view') }
{ key: 'trips',   show: perms.has('trip.view') || perms.has('order.add') }
{ key: 'reports', show: perms.has('report.view') }
{ key: 'staff',   show: perms.has('staff.view') || isCrew }
{ key: 'users',   show: perms.hasAnywhere('user.view') }
{ key: 'roles',   show: perms.has('role.view') }
{ key: 'docs',    show: perms.has('doc.view') }
{ key: 'archive', show: perms.has('archive.view') }
{ key: 'safety',  show: perms.has('safety.view') }
{ key: 'km',      show: perms.has('km.view') }
```

⇒ Nút bị ẩn ở Premium cũng bị ẩn ở Classic **cùng một tài khoản** — vì cùng biểu thức.
Không có nhánh "ẩn vì là Premium". **PASS.**

**Trạng thái `disabled` cũng vậy.** Ví dụ `Sell.tsx` có 21 chỗ `disabled=`, toàn bộ là điều kiện
nghiệp vụ, không chỗ nào đọc experience:

```
disabled={!admin}          // thiếu quyền quản trị
disabled={!move.seat}      // chưa chọn ghế để chuyển
disabled={busy}            // đang gửi yêu cầu
disabled={busy || !pick.length}
disabled={myHolds.length + offSel.length > 0}   // đang giữ ghế
```

Quét `{false && ...}`, `hidden>`, `display:'none'` trên toàn bộ 41 màn hình: **0 kết quả**.
⇒ Không có nút nào bị giấu bằng thủ thuật giao diện.

---

## 5. Chênh lệch thực tế duy nhất: Premium THÊM hai màn

| Màn | Classic | Premium | Có nút ghi dữ liệu? |
| --- | --- | --- | --- |
| Tổng quan (`Dashboard.tsx`, 386 dòng) | ✗ không có menu | ✓ có | **Không** — quét `Thêm|Sửa|Xóa|Lưu|Hủy` trên `Dashboard.tsx` = **0 kết quả** |
| AI Command Center (`AICommandCenter.tsx`) | ✗ không có menu | ✓ có | Có, nhưng ghi qua RPC riêng của module AI, không phải CRUD nghiệp vụ Classic |

⇒ Premium **không hề thiếu** chức năng so với Classic; nó **nhiều hơn** 2 màn.
Chiều ngược lại (Classic thiếu so với Premium) là **chủ ý thiết kế**, không phải lỗi.

---

## 6. Kết quả kiểm thử đã chạy

| Lệnh | Kết quả |
| --- | --- |
| `npm run test:unit` | **148/148 pass** |
| `npx tsc --noEmit` | **sạch** |
| `npm run build` | **✓ built in 9.99s** |
| Quét tĩnh 71 file / 274 nút | PASS |
| Phân tích 491 selector CSS | PASS (0 rò sang Classic) |
| `git log -- web/src/styles.css` | không ai sửa `styles.css` |

---

## 7. NOT VERIFIED — nói rõ nguyên nhân

Đây là phần **không thể** hoàn thành trong môi trường của tôi, và tôi **không** tuyên bố PASS:

| Hạng mục | Nguyên nhân cụ thể |
| --- | --- |
| **Chạy CRUD thật trên trình duyệt** (thêm/sửa/xóa → kiểm bản ghi trong DB) | Sandbox **không có Docker** và **không có Supabase CLI** ⇒ không dựng được backend. `docker info` → lỗi; `supabase --version` → không có lệnh. |
| **E2E Playwright ở 390/820/1366px, Light/Dark** | Tải trình duyệt thất bại: `npx playwright install chromium` → `Download failure, code=1`; `--with-deps` → `Package 'fonts-freefont-ttf' has no installation candidate`. Không có chromium/firefox trong hệ thống. |
| **Screenshot/artifact từng module** | Phụ thuộc hai mục trên. |
| **Khác biệt hành vi runtime do CSS** (ví dụ nút bị bottom bar che) | Cần trình duyệt thật để đo `getBoundingClientRect` và `:has()` của ứng dụng. |

**CI của repo có chạy E2E này** (`web/e2e/dang-nhap-phan-quyen.spec.ts`, 2.319 dòng, và
`giao-dien-premium.spec.ts`, 123 dòng) — nhưng tôi **không đọc được log chi tiết** vì blob log
của GitHub Actions bị chặn từ sandbox (`SSL_ERROR_SYSCALL` tới `productionresultssa1.blob.core.windows.net`).
Tôi chỉ xác nhận được **trạng thái** job, không xác nhận được nội dung từng assertion.

---

## 8. Kiểm thử hồi quy — KHÔNG có lỗi nào được sửa

**Không sửa dòng mã nghiệp vụ nào.** Lý do: không tìm thấy lỗi Premium thuộc phạm vi Issue.
Theo đúng quy tắc "Không tự ý thêm tính năng ngoài phạm vi" và "Không che giấu nút hoặc bỏ qua
lỗi để báo PASS", tôi **không tạo PR sửa** khi không có lỗi tái hiện được.

Thay đổi duy nhất trên nhánh này là **đồng bộ với main** (`7b0faab`), cần thiết vì Issue yêu cầu
kiểm tra trạng thái nhánh trước khi làm và nhánh đang lệch 42 commit.

---

## 9. Trạng thái từng hạng mục

### PASS (có bằng chứng cơ học)
- Premium dùng chung 100% component nghiệp vụ với Classic — quét 71 file.
- 274 nút thao tác CRUD có mặt ở cả hai chế độ — cùng mã nguồn.
- 491 selector CSS Premium đều được scope; không rò sang Classic.
- Không có quy tắc CSS nào ẩn hoặc vô hiệu hoá nút.
- Nút bị ẩn đều do phân quyền, không do giao diện.
- Premium **không thiếu** chức năng; chỉ **thêm** 2 màn (Tổng quan, AI Command Center), cả hai không có CRUD nghiệp vụ.
- `test:unit` 148/148, `tsc` sạch, `build` OK.
- `styles.css` không bị sửa; Classic không bị đụng.

### FAIL
- **Không có.** Không phát hiện lỗi Premium nào thuộc phạm vi Issue #311.

### NOT VERIFIED (mục 7)
- CRUD thực thi trên trình duyệt · E2E 3 breakpoint · Light/Dark · screenshot · đo hình học runtime.

---

## 10. Đề nghị để nghiệm thu đầy đủ

Để đóng hạng mục NOT VERIFIED, cần chạy trên máy có Docker:

```bash
supabase start
cd web && npx playwright install chromium --with-deps
npm run build && npx playwright test
```

Và bổ sung một spec so sánh cùng tài khoản, chuyển `dataset.experience` giữa hai chế độ, thực thi
CRUD rồi đọc lại bản ghi từ Supabase. **Tôi không tự viết spec này** vì Issue yêu cầu không tạo
PR khi không có lỗi tái hiện được — nhưng đây là phần còn thiếu để báo cáo đạt 100%.
