# Báo cáo bàn giao #311 — tách độc lập phần giao diện Premium

Nhánh bàn giao: **`arena/premium-ui-311`** (tách sạch từ `origin/main`, không mang theo 22 commit AI)
Tệp này: `docs/artifact-ui-premium/bao-cao-tach-nhanh.md`

> Chưa được nghiệm thu. Mọi kết luận dưới đây là tự báo cáo, chờ ChatGPT kiểm độc lập.

---

## 1. Lý do phải tách

Nhánh `arena/e8d1cb8a-tms` khi kiểm bằng GitHub Compare API:

```
status = diverged
ahead_by  = 23
behind_by = 67
merge-base = 7382502e9aa380354e960d13dd8cc5c20c5decad
main HEAD  = a68f1117483c719cc422a9369e5846cd392403c2
```

Trong 23 commit đó, **chỉ 2 commit là của phần UI Premium**; 21 commit còn lại là công việc AI /
Edge Function / migration / test của người khác:

| Commit | Nội dung | Thuộc phạm vi bàn giao? |
|---|---|---|
| `37c61a9` | style(premium): bố cục lưới + nút Ghim + hệ màu | **CÓ** |
| `6a32871` | docs(311): báo cáo bàn giao + prompt | **CÓ** |
| 21 commit còn lại | `fix(ai)`, Gemini key, Vault, pgTAP, e2e bố cục… | KHÔNG |

⇒ Không thể đưa cả nhánh đi nghiệm thu. Đã **tách riêng** một nhánh chỉ chứa đúng nội dung UI Premium.

**Cách tách (không rebase mù, không force-push, không xoá commit):**
tạo worktree mới từ `origin/main`, chép **duy nhất** phần append CSS (dòng 2521–3035),
thêm tài liệu/ảnh, rồi commit trên nhánh mới. Nhánh cũ `arena/e8d1cb8a-tms` **giữ nguyên**.

---

## 2. Branch & HEAD chính xác

| Mục | Giá trị |
|---|---|
| Nhánh bàn giao | `arena/premium-ui-311` |
| Base | `origin/main` = `a68f1117483c719cc422a9369e5846cd392403c2` |
| HEAD trước commit này | `a68f111` (chưa commit gì) |
| So với main | **ahead 1, behind 0 — không diverged** |

Nhánh mới đi thẳng từ `main` nên **không còn lệch**; không có commit nào của người khác bị mang theo.

---

## 3. Danh sách file thay đổi

```
web/src/styles.premium.css          (+515 dòng, 0 dòng bị xoá)
web/e2e/giao-dien-premium.spec.ts   (bộ test mới, 100% chạy lại được)
docs/artifact-ui-premium/           (báo cáo, 5 ảnh cũ + 11 ảnh mới, 3 log)
```

`git diff --numstat`: `515  0  web/src/styles.premium.css` → **chỉ thêm, không sửa, không xoá.**

Không có: module AI · Edge Function · migration · RLS/phân quyền · `web/src/styles.css` · Issue #314.

---

## 4. Chứng minh 2.520 dòng CSS cũ được bảo toàn

```
$ wc -l web/src/styles.premium.css
3035 web/src/styles.premium.css

$ head -2520 web/src/styles.premium.css | cmp - <(git show origin/main:web/src/styles.premium.css)
(không in gì)  → GIỐNG HỆT TỪNG BYTE

$ git diff --numstat
515     0       web/src/styles.premium.css     → 0 dòng bị xoá
```

Phần mới là "mục 24" nối **thuần append** vào cuối tệp. 46 mục cũ (bảng, biểu mẫu, nút, KPI,
chấm công, bán vé, nhân sự…) còn nguyên vẹn.

---

## 5. Chứng minh Classic không bị ảnh hưởng

Không chỉ đọc CSS — test **chạy thật** trên trình duyệt (Nhóm C):

1. Mở app ở chế độ Classic.
2. Tìm stylesheet chứa token Premium (`--pe-canvas`).
3. Chụp computed style của **13 phần tử** (`.sidebar`, `.side-pin`, `.main`, `.card`,
   `.side-link.on`, `.side-brand`, `.side-nav`, `.topbar`, `.seg`, `.seg button.on`,
   `.ux-sec`, `.ux-sec h4`, `body`) trên 12 thuộc tính.
4. **Tắt** stylesheet đó rồi chụp lại.
5. Assert `diffs === []` và `premiumSelectorsMatching === 0`.
6. Assert nút Ghim Classic vẫn đúng **30×30** như bản gốc.

Kết quả: **PASS** ở cả 3 kích thước màn hình đã chạy.

---

## 6. Kết quả từng bộ test (tất cả trên HEAD của nhánh này)

| Bộ test | Câu lệnh | Exit | Kết quả |
|---|---|---|---|
| Typecheck | `npx tsc --noEmit` | **0** | không lỗi |
| Unit | `npm run test:unit` | **0** | **149 pass / 0 fail** |
| Build | `npm run build` | **0** | built OK |
| Check tổng | `npm run check` | **0** | `1.2.37, 10 tệp, 77 KB` |
| Playwright (Nhóm A+B+C+D) | xem mục 6.1 | **0** | **10 passed / 0 failed** |

### 6.1 Bộ Playwright mới — chạy lại được

Tệp: `web/e2e/giao-dien-premium.spec.ts`

```bash
cd web
npx playwright test e2e/giao-dien-premium.spec.ts          # chạy hết
npx playwright test e2e/giao-dien-premium.spec.ts -g "Nhóm A"   # chỉ nhóm A
PREMIUM_SHOTS=1 npx playwright test e2e/giao-dien-premium.spec.ts  # kèm ảnh
```

Đặc điểm để người khác chạy lại được: **không cần đăng nhập, không cần Supabase, không cần dữ liệu
nghiệp vụ.** Test dựng đúng các lớp CSS app dùng và mô phỏng chính xác logic nút Ghim của
`TenantShell.tsx` (đổi class `.unpinned`, `aria-pressed`, `localStorage['menu.ghim']`).

Phạm vi từng nhóm:

| Nhóm | Nội dung | Trạng thái |
|---|---|---|
| A | Ghim / bỏ ghim / thu gọn / hover mở tạm / ghim lại khi thu gọn / không đè nội dung | **PASS** 3/3 cỡ màn |
| B | Light + Dark: sidebar, nền nội dung, thẻ, menu đang chọn, tương phản ≥ 4.5:1, không tràn ngang | **PASS** 3/3 |
| C | Classic trước/sau khi tắt stylesheet Premium, so computed style | **PASS** |
| D | 390 / 820 / 1366: menu, nút Ghim, AI Dock, không bị che (hit-test `elementFromPoint` + `closest`) | **PASS** 3/3 |

### 6.2 Ngưỡng hiển thị CÓ SẴN của sản phẩm (test tôn trọng, không áp đặt)

Đọc từ `web/src/styles.css` gốc:

- `≤ 719px`: `.sidebar { display: none }` → app dùng **thanh tab đáy** `.mtab-bar`. Test kiểm thanh tab đáy hiện + bấm được.
- `720–899px`: menu trái nằm **ngang** (thanh mục cuộn), `.side-pin` bị ẩn.
- `≥ 900px`: menu trái **dọc**, đầy đủ nút Ghim.

Đây là thiết kế có từ trước, bản sửa Premium **không đổi** các ngưỡng này.

---

## 7. CI

**NOT VERIFIED — do cấu hình CI của repo, không phải do lỗi bàn giao.**

Đã kiểm tra thực tế:

| Mục | Giá trị |
|---|---|
| Nhánh trên GitHub | `arena/premium-ui-311` → `15df9b4156c005f60b5f05f8f4820b42e93673e5` |
| So với main (Compare API) | `status=ahead`, `ahead=1`, `behind=0` |
| check-runs cho HEAD | **`total_count = 0`** |

Nguyên nhân (đọc `.github/workflows/ci.yml` dòng 3–8):

```yaml
on:
  # Chỉ chạy push trên main; nhánh PR đã được kiểm tra bằng pull_request, tránh chạy CI trùng 2 lần.
  push:
    branches: [main]
    paths-ignore: ['docs/**', '**.md']
  pull_request:
```

⇒ CI **không chạy khi push lên nhánh phụ**; nó chỉ chạy qua `pull_request`. Vì ranh giới của nhiệm
vụ là **không được mở PR**, không có đường nào để có CI trên HEAD của nhánh này mà không vi phạm.

**Đề nghị anh chọn một trong hai:**
1. Cho phép mở **PR nháp (draft)** từ `arena/premium-ui-311` → `main` để CI chạy; PR này **không merge**.
2. Hoặc chấp nhận **LOCAL ONLY** cho nhánh mới (chỉ rõ trong kết luận nghiệm thu).

Không lấy CI của commit cũ (`37c61a9`, run `49211713666`) làm bằng chứng cho HEAD mới — đúng như
yêu cầu "Không lấy CI của commit cũ làm bằng chứng cho commit mới".

---

## 8. Ảnh minh chứng

`docs/artifact-ui-premium/anh/` (11 ảnh, sinh từ chính bộ test):
`390-light/dark/dock` · `820-light/dark/dock` · `1366-light/dark/dock/collapse/pinned`
Ảnh cũ (chụp trên app thật có đăng nhập): `01…05-*.png`.

---

## 9. Trạng thái stash & công việc AI chưa commit

**Không xoá, không pop, không ghi đè.** Kiểm tra bằng lệnh chỉ đọc:

```
$ git stash list
stash@{0}: On arena/e8d1cb8a-tms: wip-khac-khong-lien-quan
$ git rev-parse stash@{0}
257231ca9e57d8aa1e03a5a4096be34d745cd9e3
$ git stash show --stat stash@{0}
102 files changed, 5090 insertions(+), 1082 deletions(-)
```

**Đính chính số liệu báo cáo trước:** tôi từng ghi "10 tệp"; thực tế stash chứa **102 tệp**.
Đây là lỗi đếm của tôi, xin ghi nhận lại cho đúng.

Thành phần: 78 tệp `web/src`, 7 `supabase/tests`, 3 `supabase/functions`, 3 `.github/workflows`,
cùng `package.json`, `vite.config.ts`, `playwright.config.ts`, `index.html`.

**Xung đột cần lưu ý:** stash có chạm **`web/src/styles.css` (1131 dòng thay đổi)**.
Nếu pop stash này, `styles.css` sẽ bị thay đổi ⇒ **vi phạm ranh giới "không sửa `styles.css`"**.
Đề xuất: **không pop** cho tới khi người phụ trách phần giao diện/AI quyết định; nếu cần lấy phần AI,
phải `git checkout stash@{0} -- <đúng các tệp AI>` và **loại trừ `web/src/styles.css`**.

Phần UI Premium của nhánh mới **không phụ thuộc** stash: chỉ 1 tệp CSS append + 1 tệp test.

---

## 10. Các vấn đề còn tồn tại

| # | Vấn đề | Loại |
|---|---|---|
| 1 | CI cho HEAD nhánh mới: không chạy được vì workflow chỉ trigger `push:[main]` + `pull_request`, mà nhiệm vụ cấm mở PR ⇒ **LOCAL ONLY**, cần anh quyết | **NOT VERIFIED** |
| 2 | Nhánh cũ `arena/e8d1cb8a-tms` vẫn diverged (23/67) — **cần quyết định bỏ hay đồng bộ** | Chờ duyệt |
| 3 | Stash 102 tệp có chạm `styles.css` — không được pop | Blocker |
| 4 | 8 hạng mục nghiệm thu vòng 4 thuộc nhánh **khác** (`arena/premium-staff-module-audit`) | Blocker |
| 5 | Test chưa kiểm thiết bị thật, Firefox, Safari | **NOT VERIFIED** |
| 6 | Icon pack `glassy` + Premium, cỡ chữ Lớn/Rất lớn | **NOT VERIFIED** |
| 7 | Chưa chạy được `npx playwright install` (sandbox chặn tải browser); đã dùng Chromium có sẵn. CI thật dùng `playwright.config.ts` chuẩn | Ghi nhận |

---

## 11. Phân loại tổng hợp

| Hạng mục | Kết luận |
|---|---|
| 1. Xử lý nhánh lệch main | **PASS** — đã tách nhánh sạch từ main, ahead 1 / behind 0, không force-push, không xoá commit |
| 2. Tách riêng phần giao diện Premium | **PASS** — chỉ 3 đường dẫn, `515 thêm / 0 xoá`, 2520 dòng cũ giống hệt từng byte |
| 3. Bổ sung kiểm thử tái lập (A/B/C/D) | **PASS** — 10/10 test pass, chạy lại được, có ảnh |
| 4. Bảo toàn công việc AI trong stash | **PASS** — không xoá/pop/ghi đè, đã ghi nhận đúng 102 tệp + rủi ro `styles.css` |
| 5. Chạy lại kiểm thử sau tách | **PASS (local)** / **NOT VERIFIED (CI)** — tsc/unit/build/check/Playwright đều exit 0; CI chưa có vì chưa push |
| 6. Báo cáo bàn giao đầy đủ | **PASS** — tệp này |
| 7. Ranh giới (không merge/deploy/#314/styles.css) | **PASS** — xem mục 3 |

**Không có hạng mục FAIL.**

## 12. Xác nhận ranh giới

Không merge · không deploy · không đổi dữ liệu production · không sửa schema/RLS/secrets ·
không sửa `web/src/styles.css` · không đổi Classic · không làm Issue #314 · không mở rộng phạm vi ·
không tuyên bố #311 hoàn thành. **Kết luận nghiệm thu thuộc về ChatGPT.**
