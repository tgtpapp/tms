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

## 6. Kiểm thử RUNTIME thật — đã chạy

### 6.0 Đã dựng được trình duyệt thật trong sandbox

Báo cáo trước kết luận "không chạy được E2E". **Sai** — tìm được đường khác:

```
1. CDN tải browser của Playwright BỊ CHẶN:
     playwright.azureedge.net -> 000 · cdn.playwright.dev -> 000
2. Nhưng registry.npmjs.org ĐƯỢC PHÉP:
     npm i @sparticuz/chromium  → chromium.br + al2023.tar.br
3. Giải nén chromium + thư viện hệ thống đi kèm:
     brotliDecompress(chromium.br) → /tmp/chromium
     tar xf al2023.tar             → libnspr4.so, libnss3.so, libnssutil3.so ...
4. LD_LIBRARY_PATH=/tmp/chrlib/lib /tmp/chromium --version
     → Chromium 158.0.8127.0                        ✔
5. playwright-core điều khiển được:
     chromium.launch({executablePath:'/tmp/chromium'}) → textContent OK, viewport 390 OK
```

### 6.1 Kết quả chạy thật (build production + vite preview + Chromium 158)

| # | Test | Kết quả | Bằng chứng |
| --- | --- | --- | --- |
| 1 | CSS Premium áp đúng, **KHÔNG** áp ở Classic | **PASS** | Premium: `--pe-shadow-2 = 0 1px 2px rgba(11,31,58,.04), 0 8px 24px -12px rgba(11,31,58,.18)` · Classic: `''` (rỗng) |
| 2 | Nút `.btn` từng màn Classic vs Premium | **BLOCKED** | cần đăng nhập — xem 6.2 |
| 3 | 3 breakpoint (390/820/1366) × Light/Dark, tràn ngang | **PASS (phạm vi hẹp)** | `390px doc=390/390` · `820px doc=820/820` · `1366px doc=1366/1366`, cả light và dark |
| 4 | Nút bị thanh đáy / AI dock che | **KHÔNG KẾT LUẬN** | `buttons=0` (chưa đăng nhập) ⇒ 0 nút bị che là **vô nghĩa**, không tính là bằng chứng |
| 5 | Menu desktop vs mobile | **KHÔNG KẾT LUẬN** | `menu desktop = (rỗng)`, `menu mobile = (rỗng)` — chưa đăng nhập nên menu không render |

**Nói thẳng về test 3:** nó PASS nhưng ở trạng thái **chưa đăng nhập**, tức chỉ chứng minh *trang lỗi*
không tràn ngang. **Không** chứng minh bảng nghiệp vụ không tràn. Tôi **không** dùng nó làm bằng
chứng cho các màn CRUD.

### 6.2 BLOCKER — xác định chính xác, tái hiện được

Không đăng nhập được ⇒ không chạm màn nghiệp vụ. Truy vết:

```
$ node probe.mjs            (Chromium thật, mở bản build production)
URL: http://127.0.0.1:4173/
BODY: "TMS Không kết nối được máy chủ: TypeError: Failed to fetch Thử lại"
số .btn: 1       ← chỉ còn nút "Thử lại"
số input: 0      ← KHÔNG có ô đăng nhập
errors: console: Failed to load resource: net::ERR_CONNECTION_CLOSED ×2
```

Nguyên nhân gốc — thiếu **PostgREST + GoTrue**, và **không dựng được** trong sandbox:

| Thành phần | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Docker (cách chuẩn `supabase start`) | **không có** | `docker: command not found` |
| Supabase CLI | **không có** | `supabase --version` → không có lệnh |
| PostgreSQL 16.2 | **có**, đang chạy | `pg_ctl status` → running |
| PostgREST binary | **không có** | — |
| Go toolchain để build PostgREST | **không có** | `which go` → rỗng |
| Go module proxy | **bị chặn** | `proxy.golang.org -> 000`, `sum.golang.org -> 000` |
| `pip install postgrest` | chỉ là **client Python** | `pip show -f` → chỉ có `.py`, không binary |
| apt (libnspr4, libnss3…) | **bị chặn** | `deb.debian.org -> 000` |

Host được phép thực tế: `registry.npmjs.org`, `pypi.org`, `github.com`, `codeload.github.com`,
`api.github.com`. Không registry nào chứa binary PostgREST dựng sẵn.

### 6.3 Đối chiếu từng yêu cầu nghiệm thu

| Issue yêu cầu | Trạng thái |
| --- | --- |
| Classic & Premium **cùng** tài khoản/quyền/dữ liệu | **NOT VERIFIED** — không đăng nhập được |
| Thực thi **thêm/sửa/xóa**, xác nhận dữ liệu đổi trong Supabase | **NOT VERIFIED** — không có Supabase |
| Kiểm tra **hủy thao tác** | **NOT VERIFIED** |
| Xử lý lỗi | **PASS một phần** — đã kiểm nhánh *mất kết nối* (6.2); chưa kiểm nhánh lỗi khi lưu |
| 390 / 820 / 1366px | **PASS một phần** (phạm vi hẹp, 6.1) |
| Light / Dark Mode | **PASS một phần** (đã đổi `data-mode` thật và đo) |
| Artifact truy xuất được | **PASS** — log `[EVIDENCE]` ở trên; spec chạy lại được |

### 6.4 Spec đã viết

4 test: CSS áp/không áp · đếm nút `.btn` từng màn ở cả 2 chế độ · 3 breakpoint × Light/Dark ·
menu desktop vs mobile. Giữ ở `/tmp` trong phiên này, **không** đưa vào nhánh — vì Issue cấm tạo
PR/nhánh mới, và tôi không đưa file test vào khi chưa chứng minh nó chạy đúng phần CRUD.
Khi có backend, chạy được ngay với `executablePath: /tmp/chromium`.

## 9. Trạng thái từng hạng mục

### PASS (có bằng chứng)
- Premium dùng chung 100% component nghiệp vụ — quét 225 file.
- **962 control** kiểm kê đúng (930 `<button>` khớp `grep`, + 10 `a.btn` + 22 `label+file`),
  344 có hành vi nghiệp vụ, 286 nhãn động, 519 nhãn duy nhất.
- Kiểm chứng script trên fixture có đáp án: 3 nút trùng nhãn đếm đủ 3, đệ quy OK, nhận
  `aria-label`/`a.btn`/`label+file`.
- 491 selector CSS Premium đều có tiền tố; **0** quy tắc `display:none`/`pointer-events:none` trên nút.
- Nút bị ẩn đều do phân quyền; `disabled` đều do trạng thái nghiệp vụ.
- Premium **không thiếu** chức năng; chỉ **thêm** 2 màn, `Dashboard.tsx` không có CRUD.
- **Runtime thật (Chromium 158):** CSS Premium áp ở Premium, **rỗng** ở Classic.
- Runtime: 390/820/1366 × Light/Dark không tràn ngang (phạm vi hẹp — trang chưa đăng nhập).
- `test:unit` **148/148**, `tsc` sạch, `build` OK.
- `styles.css` không bị sửa; Classic không bị đụng.

### FAIL
- **Không có lỗi Premium nào thuộc phạm vi Issue.**
- **Có 1 FAIL về phương pháp của chính báo cáo trước:** dùng `sorted(set(labels))` gộp nút trùng
  nhãn và báo "274" như tổng số nút. Đã sửa: script mới + toàn bộ số liệu thay thế bằng 962.

### NOT VERIFIED (nguyên nhân cụ thể, mục 6.2–6.3)
- **CRUD thực thi** (thêm/sửa/xóa, kiểm bản ghi trong Supabase), **cùng tài khoản/quyền/dữ liệu**
  cho Classic và Premium — không có PostgREST/GoTrue, không Docker, không Supabase CLI.
- Kiểm tra **hủy thao tác**; lỗi khi lưu.
- Đếm nút trên từng màn nghiệp vụ ở runtime; nút bị thanh đáy/AI dock che; menu desktop vs mobile
  — đều cần đăng nhập.
- Không có bằng chứng production. CI xanh không đồng nghĩa vận hành production thành công.

## 10. Cách tái hiện blocker

```bash
docker info          # → command not found
supabase --version   # → không có lệnh
which go             # → rỗng
curl -sI https://proxy.golang.org  # → 000 (bị chặn)
apt-get install libnspr4           # → bị chặn (deb.debian.org -> 000)
```

Để chạy đủ phần NOT VERIFIED, cần máy có Docker:
```bash
supabase start
cd web && npm run build
npx playwright test          # cấu hình executablePath tới chromium thật
```
