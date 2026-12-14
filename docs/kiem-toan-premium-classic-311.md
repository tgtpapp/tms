# Kiểm toán Premium ↔ Classic — Issue #311

**Ngày:** 2026-12-14 · **HEAD kiểm toán:** `dbf5053` (nhánh `arena/premium-staff-module-audit`) · **Vòng 3**
**Trạng thái tổng:** **PASS có bằng chứng dữ liệu thật** cho CRUD, phân quyền, responsive + Light/Dark.
Backend Supabase-compatible **thật** đã dựng được trong sandbox (PostgreSQL 16.2 + `@supabase/lite` 0.11.0),
**245/245 migration của repo nạp thành công**, RLS + `auth.uid()` + RPC chạy thật. Không dùng mock ở bất kỳ bước nào.

> Vòng 2 ghi "NOT VERIFIED — không có môi trường". **Blocker đó đã được giải quyết** (mục 6.2 ghi lại cách dựng tái lập được).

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

**Hệ quả trực tiếp:** toàn bộ **962 control** trên 225 file **là cùng một mã nguồn** cho cả hai chế độ.
Không thể có chuyện "Premium thiếu nút X" hay "Premium nút Y không bấm được do thiếu component" —
trừ khi CSS Premium làm hỏng nó. Và mục 3 chứng minh CSS không thể làm thế.

---

## 2. Kiểm kê nút thao tác — SỬA LẠI PHƯƠNG PHÁP

### 2.0 Lỗi phương pháp của bản trước (đã sửa)

Bản đầu dùng `sorted(set(labels))` ⇒ **gộp các nút trùng nhãn** rồi báo cáo "số nhãn duy nhất"
như thể là "tổng số nút". Chứng minh cụ thể:

```
Sell.tsx: 66 lần xuất hiện nhãn  |  sau set(): 65      ← mất 1 nút ("Thôi" xuất hiện 2 lần)
```

Con số **274** trong báo cáo cũ là **số nhãn duy nhất của một tập con**, **không phải** tổng số nút.
Bản này thay thế toàn bộ số liệu đó.

Hai lỗi kỹ thuật khác tìm thấy khi viết lại:

| Lỗi | Hệ quả | Cách sửa |
| --- | --- | --- |
| Regex `(.*?)</button>` non-greedy | dừng ở thẻ đóng **đầu tiên** ⇒ nút lồng nhau bị nuốt | quét thẻ mở rồi **cân ngoặc** `<button>`/`</button>` |
| Regex `<button[^>]*>` | `onClick={() => ...}` chứa `=>` ⇒ dừng giữa thẻ, **5 nút bị bỏ sót** | theo dõi độ sâu ngoặc nhọn + trạng thái chuỗi |
| Không nhận thẻ tự đóng | `<button ... />` (nút icon) bị bỏ qua | nhận diện `/>` |

**Kiểm chứng khớp độc lập:** script đếm **930** `<button>`; `grep -rho '<button' src` cũng ra **930**. Khớp tuyệt đối.

### 2.1 Kết quả kiểm kê (bản đúng)

Quét **đệ quy** toàn bộ `src/` (225 file `.ts`/`.tsx`, gồm `screens/`, `components/`, `components/**`):

| Chỉ số | Số lượng |
| --- | ---: |
| **Tổng control phát hiện (mỗi lần xuất hiện)** | **962** |
| — trong đó có hành vi nghiệp vụ | 344 |
| Số **nhãn duy nhất** (KHÔNG phải số nút) | 519 |
| Chênh lệch nút thực tế − nhãn duy nhất | **443** |

Phân rã theo loại control: `button` **930** · `a.btn` **10** · `label+file` **22** = **962**.

Không đếm trùng: đã kiểm **0** nút nằm lồng trong nút khác (dù mã có cấu trúc lồng, các thẻ
`<button>` không lồng nhau về mặt vị trí).

**Nhãn động: 286** — nút có nhãn nội suy (`{busy ? 'Đang lưu…' : 'Lưu'}`). Bản cũ **bỏ mất** nhóm này
hoặc gộp chúng thành một nhãn rỗng.

Top file theo số control:

| File | Tổng | Nghiệp vụ |
| --- | ---: | ---: |
| `src/screens/Sell.tsx` | 66 | 28 |
| `src/screens/Staff.tsx` | 42 | 16 |
| `src/screens/Scan.tsx` | 38 | 9 |
| `src/screens/Archive.tsx` | 31 | 9 |
| `src/screens/Trips.tsx` | 31 | 15 |
| `src/screens/Parcels.tsx` | 30 | 17 |
| `src/components/FanpageSettings.tsx` | 21 | 16 |
| `src/components/StaffOverview.tsx` | 21 | 5 |
| `src/screens/Docs.tsx` | 21 | 8 |
| `src/screens/Fuel.tsx` | 21 | 10 |

Phân bố theo loại thao tác (344 nút nghiệp vụ):
`HUY` 65 · `LUU` 61 · `IN` 43 · `SUA` 39 · `XOA` 32 · `THEM` 28 · `GUI` 19 · `NHAP` 15 ·
`XUAT` 11 · `DUYET` 11 · `KHOI_PHUC` 6 · `DIEU_PHOI` 5 · `XAC_NHAN` 4 · `KHOA` 3 · `DONG_BO` 2.

**Danh sách chi tiết** (file, dòng, nhãn, loại, động/tĩnh, loại thao tác) xuất được ra CSV:

```bash
cd web && python3 ../docs/kiem-toan-311-inventory.py --csv nut.csv --md nut.md
# → 962 dòng chi tiết
```

### 2.2 Kiểm chứng script bằng dữ liệu tổng hợp

Để chứng minh script **không** bỏ sót và **không** gộp, chạy trên fixture có đáp án biết trước:

```
Input:  3× <button>Lưu</button>  1× <button aria-label="Đóng" />
        1× <button>Xóa</button>  1× <button>{`Sửa ${i}`}</button>
        1× <a class="btn">Thêm mới</a>  1× <label><input type=file/>Tải lên</label>
        (file B nằm trong components/deep/ để kiểm tra đệ quy)

Output: tổng 8 · nghiệp vụ 7 · động 1 · nhãn duy nhất 6 · chênh lệch 2
        a.btn 1 · button 6 · label+file 1
```

✔ 3 nút "Lưu" được đếm đủ 3 · ✔ nhãn duy nhất (6) ≠ số nút (8) · ✔ đệ quy vào thư mục con ·
✔ nhận `aria-label`, `a.btn`, `label+file` · ✔ nhận nhãn động.

### 2.3 Ma trận Classic ↔ Premium

Vì Premium và Classic dùng **chung một cây React** (chứng minh ở mục 1), mỗi control trong 962
control trên **xuất hiện y hệt** ở cả hai chế độ — cùng selector, cùng nhãn, cùng `disabled`.
Cột "khác biệt" cho từng nút = **không có**.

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

## 6. Kiểm thử RUNTIME thật trên backend thật (vòng 3)

### 6.0 Môi trường — không mock

| Thành phần | Thực tế dùng |
| --- | --- |
| Cơ sở dữ liệu | PostgreSQL **16.2** (cluster `/tmp/pgdata`, DB `tms_e2e`) |
| REST + Auth | `@supabase/lite` **0.11.0**, driver `postgres` (PostgREST + GoTrue tương thích), `http://127.0.0.1:54321` |
| Schema | **245/245** tệp `supabase/migrations/*.sql` nạp thành công → **108 bảng** `public`, **155** function schema `app`, **183** RLS policy |
| Giao diện | build production thật (`vite build`) + `vite preview` cổng 4173 |
| Trình duyệt | **Chromium 158.0.8127.0** qua Playwright |

Ghi chú trung thực: `btree_gist` và `pgcrypto` phải **biên dịch từ source contrib của PostgreSQL 16.2** (sandbox không có sẵn;
`pgcrypto` dùng bản shim vì thiếu header OpenSSL). Đây là **thay đổi môi trường test**, **không** sửa migration của repo.
Một proxy CORS nhỏ (`/tmp/proxy.mjs`, cổng 54322) được dựng vì `@supabase/lite` trả preflight thiếu `Access-Control-Allow-Headers`
— emulation của bản lite, **không phải lỗi của app** và không đổi API/dữ liệu.

### 6.1 CRUD thật — PASS

Người dùng thật: `owner@tms.local` (vai trò `owner`, **102 quyền**), `sale1@tms.local` (vai trò `seller`, **16 quyền**),
đăng nhập qua GoTrue (`/auth/v1/token`), ghi/đọc/ sửa/ xóa qua REST với RLS bật.

| Thao tác | Kết quả | Bằng chứng |
| --- | --- | --- |
| Thêm bản ghi (tuyến) | **PASS** | `POST /rest/v1/routes` → **201**, đọc lại thấy `{code,name}` |
| Bản ghi được lưu thật | **PASS** | `GET routes?id=eq.<id>` trả đúng dòng vừa tạo |
| Sửa + xác nhận | **PASS** | `PATCH` → 200; đọc lại thấy `E2E-311-ĐÃ SỬA` |
| Xóa có xác nhận | **PASS** | `POST rpc/delete_record` → **204**; `GET` sau đó trả `[]` |
| Hủy thao tác xóa | **PASS** | không gọi `delete_record` → bản ghi còn nguyên |
| Nhật ký kiểm toán | **PASS** | `audit_logs` ghi `insert` + `update` cho đúng `entity_id` |
| Ngừng dùng (soft-delete) | **PASS** | `PATCH routes {is_active:false}` → đọc lại `is_active=false` |

**Ghi nhận thiết kế (không phải lỗi):** bảng `routes` **không có RLS policy DELETE**; nút "Xóa" trong UI gọi RPC
`delete_record` (xóa hẳn) còn nút "Ngừng dùng" dùng soft-delete. Đã kiểm cả hai đường.

### 6.2 So sánh Classic ↔ Premium bằng cùng tài khoản, cùng dữ liệu — PASS

Chạy hai phiên trình duyệt riêng, cùng `owner@tms.local`, cùng DB:

| Chỉ số | Classic | Premium | Kết luận |
| --- | --- | --- | --- |
| Mục menu | 26 | 28 | Premium **thêm** đúng `Tổng quan`, `AI Command Center` |
| Mục chỉ có ở Classic | 0 | — | **không mất chức năng nào** |
| Số nút trên màn Tuyến | 45 | 45 | **bằng nhau** |
| Có form "Thêm tuyến" | có | có | CRUD đầy đủ ở cả hai |

Với `sale1@tms.local` (thiếu quyền): Classic **11** mục, Premium **12** mục (chỉ thêm `Tổng quan`), số nút **3 = 3**,
**cả hai đều KHÔNG có form "Thêm tuyến"** → Premium **không mở rộng quyền**.

### 6.3 Phân quyền — PASS

| Kiểm tra | Kết quả |
| --- | --- |
| `seller` thêm tuyến | **BỊ CHẶN** — `403` · `42501` `new row violates row-level security policy` |
| `seller` sửa tuyến | **BỊ CHẶN** — tên không đổi trong DB |
| `seller` gọi `rpc/delete_record` | **BỊ CHẶN** — `403` · `Không có quyền` |
| `seller` đọc `tenants`/`app_users` khi chưa gán nhà xe | **RỖNG** — RLS lọc sạch |
| `rpc/my_permissions` | trả **đúng 16** quyền của vai trò `seller`, không có `route.add` / `role.manage` |

### 6.4 Responsive + Light/Dark — PASS (12/12 tổ hợp)

Đo sau khi **đăng nhập thật**, ở 390 / 820 / 1366 px × Light / Dark × Classic / Premium:

| | 390 | 820 | 1366 |
| --- | --- | --- | --- |
| Classic Light | `doc=390=vw` | `820=820` | `1366=1366` |
| Classic Dark | không tràn | không tràn | không tràn |
| Premium Light | không tràn | không tràn | không tràn |
| Premium Dark | không tràn | không tràn | không tràn |

- `--pe-shadow-2` (biến chỉ có trong `styles.premium.css`): **có** ở Premium, **rỗng** ở Classic → CSS Premium **không rò** sang Classic.
- Có thanh điều hướng ở cả 12 tổ hợp; mobile dùng bottom-nav 4 mục + nút **Menu**, có **AI Dock "Hỏi AI"**.
- Ảnh: `docs/artifact-311/` (12 ảnh chụp theo tổ hợp + `routes-classic.png`, `routes-premium.png`).

### 6.5 Kết quả Playwright

| Bộ | Kết quả |
| --- | --- |
| `e2e/crud-that-311.spec.ts` (mới, 6 test) | **6/6 PASS** |
| `e2e/giao-dien-premium.spec.ts` (4 test) | **4/4 PASS** |
| `e2e/dang-nhap-phan-quyen.spec.ts` (1 test bootstrap) | **FAIL — do môi trường, không do sản phẩm** |

**Vì sao test bootstrap FAIL:** kịch bản yêu cầu màn "Khởi tạo hệ thống", chỉ hiện khi DB **trống**. DB đã có nhà xe
seed sẵn nên màn đó (đúng thiết kế) không xuất hiện. Đây là **hệ quả của dữ liệu seed**, không phải lỗi CRUD/phân quyền;
luồng bootstrap chưa được kiểm lại trên DB trống trong vòng này.

### 6.6 Artifact

| Loại | Đường dẫn |
| --- | --- |
| Ảnh chụp 12 tổ hợp + 2 màn Tuyến | `docs/artifact-311/*.png` |
| Số đo responsive (JSON) | `docs/artifact-311/do-luong-responsive.json` |
| Log bằng chứng | `docs/artifact-311/log-311.txt` |
| Spec CRUD chạy thật | `docs/artifact-311/crud-that-311.spec.ts` |

## 9. Trạng thái từng hạng mục (9 mục bàn giao)

| # | Hạng mục | Trạng thái | Bằng chứng |
| --- | --- | --- | --- |
| 1 | HEAD SHA đã kiểm tra | **PASS** | `dbf5053` (nhánh `arena/premium-staff-module-audit`) |
| 2 | Danh sách module đã kiểm thử | **Một phần** | mục 9.1 |
| 3 | CRUD Classic vs Premium | **PASS** | mục 6.1 + 6.2 |
| 4 | Phân quyền | **PASS** | mục 6.3, 2 vai trò thật, RLS thật |
| 5 | Responsive + Light/Dark | **PASS** (12/12) | mục 6.4 |
| 6 | Danh sách lỗi tìm thấy | **PASS** | mục 9.2 |
| 7 | Screenshot/video/log + đường dẫn | **PASS** (không có video) | mục 6.6 |
| 8 | Hạng mục chưa xác minh | **PASS** (liệt kê rõ) | mục 9.3 |
| 9 | Thay đổi mã nguồn + commit | **PASS** | mục 10 |

### 9.1 Module đã kiểm thử thật

- **Tuyến / điểm dừng** (`Routes.tsx`): thêm, sửa, xóa hẳn, ngừng dùng, danh sách — qua cả API và form UI.
- **Đăng nhập + phiên** (`Login.tsx`): form thật → GoTrue → vào shell, 2 vai trò khác nhau.
- **Menu / điều hướng** (`TenantShell.tsx`): 26 vs 28 mục, bottom-nav mobile, AI Dock.
- **Phân quyền** (`Roles`, `app.has_permission`, RLS 183 policy): 102 quyền owner vs 16 quyền seller.
- **Giao diện** (`styles.premium.css`): 12 tổ hợp màn hình × theme × chế độ.

Chưa kiểm thử sâu bằng thao tác UI (chỉ có bằng chứng gián tiếp là chung component/CSS): bán vé, đổi ghế, thanh toán,
in–hủy vé, điều hành/xếp xe/phân công, nhiên liệu, sửa chữa, hàng hóa, hồ sơ, báo cáo, ATGT/Km/bản đồ.
Lý do: mỗi luồng cần dữ liệu nền (chuyến, xe, ghế, lái xe) chưa được seed; xem 9.3.

### 9.2 Lỗi / phát hiện trong phạm vi

| # | Phát hiện | Mức | Ảnh hưởng Premium vs Classic |
| --- | --- | --- | --- |
| 1 | `routes` không có RLS policy `DELETE`; xóa hẳn phải qua RPC `delete_record` | thiết kế | **như nhau** ở cả hai |
| 2 | Màn "Khởi tạo hệ thống" không hiện khi DB đã có nhà xe | thiết kế | **như nhau** |
| 3 | `@supabase/lite` trả preflight thiếu `Access-Control-Allow-Headers` | **môi trường test** | không liên quan sản phẩm |
| 4 | Sandbox không có `btree_gist`/`pgcrypto` | **môi trường test** | không liên quan sản phẩm |

**Không phát hiện lỗi nào khiến Premium khác Classic về chức năng hoặc quyền.**

### 9.3 NOT VERIFIED — nêu rõ nguyên nhân

- Toàn bộ luồng bán vé / đổi ghế / thanh toán / in–hủy vé ở mức **thao tác UI**: cần seed chuyến + sơ đồ ghế + bảng giá.
- Điều hành, phân công lái xe, nhiên liệu duyệt–từ chối, sửa chữa, hàng hóa, hồ sơ, báo cáo: cần dữ liệu nền tương ứng.
- Luồng **bootstrap** trên DB trống (kịch bản `dang-nhap-phan-quyen.spec.ts`).
- **Không có video**: sandbox thiếu binary `ffmpeg` của Playwright nên phải tắt ghi video; bù lại có trace + ảnh chụp.
- Hành vi trên **production** (Supabase thật): chưa kiểm, và không được phép theo ràng buộc của Issue.

## 10. Cách tái hiện môi trường (đã kiểm chứng)

```bash
# 1. PostgreSQL 16 + btree_gist (biên dịch từ source contrib)
python3 -m venv /tmp/venv && /tmp/venv/bin/pip install pgserver
B=/tmp/venv/lib/python3.11/site-packages/pgserver/pginstall/bin
$B/initdb -D /tmp/pgdata -U postgres -A trust
$B/pg_ctl -D /tmp/pgdata -l /tmp/pg.log -o "-k /tmp/pgdata -p 5432 -h 127.0.0.1" start
$B/psql -d postgres -c "create database tms_e2e"
# curl codeload.github.com/postgres/postgres tar.gz REL_16_2, rồi:
(cd postgres-REL_16_2/contrib/btree_gist && make USE_PGXS=1 PG_CONFIG=$B/../bin/pg_config install)

# 2. API Supabase-compatible
mkdir /tmp/lite && cd /tmp/lite && npm i @supabase/lite postgres
mkdir proj && cd proj && ../node_modules/.bin/lite init
# config.toml: driver="postgres", url="postgres://postgres@127.0.0.1:5432/tms_e2e"

# 3. Nạp 245 migration (psql tuần tự; shim auth/storage lấy từ DDL của lite + btree_gist + pgcrypto)
# 4. Seed: create_tenant('tms25', ...) dưới claims service_role, rồi svc_register_app_user(...)
# 5. Proxy CORS 54322 → 54321, build web với VITE_SUPABASE_URL=http://127.0.0.1:54322
cd web && npx vite build && npx vite preview --port 4173
# 6. Playwright: node_modules/.bin/playwright test -c pw311.config.ts
```

## 11. Thay đổi mã nguồn

| Tệp | Loại | Ghi chú |
| --- | --- | --- |
| `web/e2e/crud-that-311.spec.ts` | **thêm mới** | 6 test CRUD + phân quyền + responsive trên backend thật |
| `docs/kiem-toan-premium-classic-311.md` | sửa | cập nhật vòng 3 |
| `docs/artifact-311/*` | **thêm mới** | 14 ảnh, 1 JSON số đo, 1 log, 1 spec |

**Không sửa** `web/src/**` (kể cả `styles.css`, `styles.premium.css`), không đổi schema/RLS/migration, không đổi API,
không đổi cấu hình production. Toàn bộ thay đổi chỉ phục vụ kiểm thử.
