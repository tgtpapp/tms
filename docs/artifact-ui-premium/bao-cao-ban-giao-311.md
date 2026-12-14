# Báo cáo bàn giao #311 — Premium UI (bố cục Sidebar, nút Ghim, hệ màu SaaS)

Người thực hiện: AI Engineer (Arena) · Ngày: 2026-12-14
**Chưa được nghiệm thu.** Mọi kết luận dưới đây là tự báo cáo, chờ ChatGPT xác nhận độc lập.

---

## 0. Vị trí tệp prompt trước đó — ĐÍNH CHÍNH

Đính chính quan trọng: tệp `docs/artifact-ui-premium/prompt-bao-cao-chatgpt.md` **chưa từng được commit**
ở lần bàn giao trước. Lỗi của tôi: tôi tạo tệp sau commit `37c61a9` và không `git add`.

Bằng chứng tại thời điểm kiểm: `git status --porcelain` trả `?? docs/artifact-ui-premium/prompt-bao-cao-chatgpt.md`
(untracked) và `git log --all -- <đường dẫn>` trả rỗng (chưa từng nằm trong lịch sử).

⇒ Vì vậy ChatGPT **không thể** tìm thấy tệp trên GitHub — đúng như phản hồi. Đã khắc phục trong commit
bổ sung của lần bàn giao này (xem mục 9).

---

## 1. Nhánh / commit chính xác

| Mục | Giá trị |
|---|---|
| Nhánh | `arena/e8d1cb8a-tms` |
| Commit | `37c61a956efed8c47b9fff14b79885054b965a49` (`37c61a9`) |
| Đã push | Có — `git rev-parse HEAD` == `git rev-parse origin/arena/e8d1cb8a-tms` == `37c61a956efed…` |
| Tác giả / thời điểm | tgtpapp · 2026-12-14 04:20:57 +0000 |
| Base phiên | `0a054da` (merge PR #95) |

Đường dẫn GitHub trực tiếp:

- Thư mục artifact: https://github.com/tgtpapp/tms/tree/arena/e8d1cb8a-tms/docs/artifact-ui-premium
- `ket-qua.md`: https://github.com/tgtpapp/tms/blob/arena/e8d1cb8a-tms/docs/artifact-ui-premium/ket-qua.md
- `prompt-bao-cao-chatgpt.md`: https://github.com/tgtpapp/tms/blob/arena/e8d1cb8a-tms/docs/artifact-ui-premium/prompt-bao-cao-chatgpt.md
- `bao-cao-ban-giao-311.md` (tệp này): https://github.com/tgtpapp/tms/blob/arena/e8d1cb8a-tms/docs/artifact-ui-premium/bao-cao-ban-giao-311.md
- Commit: https://github.com/tgtpapp/tms/commit/37c61a956efed8c47b9fff14b79885054b965a49

> Các link prompt/báo cáo chỉ sống sau khi commit bổ sung của lần này được push; nếu 404 nghĩa là chưa push xong.

**Không có bản trùng ở nhánh khác:** `git log --all -- docs/artifact-ui-premium/prompt-bao-cao-chatgpt.md`
trả rỗng trước lần commit này, tức tệp chỉ tồn tại duy nhất tại nhánh trên.

---

## 2. Phạm vi thay đổi — có kiểm chứng

Commit `37c61a9` chứa **đúng 7 đường dẫn**:

```
web/src/styles.premium.css
docs/artifact-ui-premium/ket-qua.md
docs/artifact-ui-premium/01-light-ghim.png
docs/artifact-ui-premium/02-light-thu-gon.png
docs/artifact-ui-premium/03-light-giao-dien.png
docs/artifact-ui-premium/04-dark-giao-dien.png
docs/artifact-ui-premium/05-light-ghim-active.png
```

Kiểm tra loại trừ (câu lệnh + kết quả thật):

```
$ git show --name-only --format="" 37c61a9 | grep -vE "^docs/artifact-ui-premium/|^web/src/styles.premium.css$"
(không có kết quả)                      → không có tệp lạ

$ git show --name-only --format="" 37c61a9 | grep -c "web/src/styles.css"
0                                        → KHÔNG sửa styles.css

$ git show --name-only --format="" 37c61a9 | grep -cE "supabase/|\.tsx$|TenantShell"
0                                        → KHÔNG chạm mã nguồn nghiệp vụ
```

Không đổi DOM, không đổi logic, không đổi nghiệp vụ / phân quyền / schema / RLS / secrets / production.
Không chạm Issue #314. Không merge, không deploy, không tạo PR, không chuyển #318.

---

## 3. Lỗi gốc đo được trước khi sửa

| Trạng thái | Bề rộng sidebar | `.main` bắt đầu | Chồng lấn | Nền sidebar |
|---|---|---|---|---|
| Ghim | 258px | 258px | 0px | `#0F172A` navy |
| **Bỏ ghim** | **258px** | **68px** | **190px** | `#0F172A` navy |

Nguyên nhân: `.sidebar { position: fixed; width: 258px }` khi bỏ ghim, trong khi `.main` chỉ chừa
`margin-left: 68px` ⇒ sidebar đè nội dung 190px. Cộng sidebar navy cạnh nội dung trắng = "nửa đen nửa trắng".
Nút Ghim bị `display:none` khi thu gọn ⇒ không có đường ghim lại.

---

## 4. Kết quả sau sửa (đo bằng Playwright + getComputedStyle)

### 4.1 Bố cục & nút Ghim

| Trạng thái | Sidebar | `.main` | Chồng lấn | Nút Ghim |
|---|---|---|---|---|
| Ghim | 288px | 1078px | **0px** | 34×34, trong sidebar |
| Bỏ ghim (thu gọn) | 76px | 1290px | **0px** | 32×32, trong sidebar |
| Hover mở tạm | 76px | 1290px | **0px** | bấm được |
| Bấm Ghim khi thu gọn | → 288px | → 1078px | **0px** | `aria-pressed=true` |

Cách làm: `.shell` → `grid-template-columns: 288px minmax(0,1fr)`; thu gọn `76px`; `transition 200ms`;
`.sidebar` sticky trong luồng lưới; bỏ `margin-left:68px`. Nút Ghim `position:absolute` góc trên phải
`.side-brand`, `z-index:60`, luôn hiển thị.

### 4.2 Màu

| Thành phần | Light | Dark |
|---|---|---|
| Sidebar | `#F8FAFC` | `#0F172A` |
| Nền nội dung | `#F1F5F9` | `#0F172A` |
| Thẻ | `#FFFFFF` | `#1E293B` |
| Viền phân cách | `#E2E8F0` | `#1E293B` |
| Bo góc / bóng thẻ | 12px / `rgba(15,23,42,.05)` | 12px |
| Mục đang chọn | tint `#ECFDF5`, chữ `#047857`, thanh 3px | tint tối, chữ màu chủ đạo |

### 4.3 Tương phản

| Phần tử | Light | Dark |
|---|---|---|
| Ghim active | 3.86:1 | **5.17:1** |
| Mục menu chọn | 5.06:1 | **8.77:1** |
| Quét nút tô đặc | — | **0 phần tử < 3:1** |

### 4.4 Bằng chứng Classic không bị ảnh hưởng (runtime)

Mở app ở Classic → disable **toàn bộ** stylesheet Premium → so computed style 12 phần tử
(`.sidebar`, `.side-pin`, `.main`, `.card`, `.side-link.on`, `.side-brand`, `.topbar`, `.ai-fab`,
`.seg`, `.ux-sec`, `body`, `.item`):

```
premiumRuleHitsInClassic: 0
diffs: []
```

Bổ sung: Ghim Classic vẫn 30×30, thẻ Classic vẫn 14px, sidebar Classic vẫn trong suốt như gốc.

---

## 5. Kiểm thử đã chạy — câu lệnh + exit code

| Lệnh | Exit code | Kết quả |
|---|---|---|
| `npx tsc --noEmit` | **0** | không lỗi |
| `npm run test:unit` | **0** | 58 pass / 0 fail |
| `npm run check` (icon→tsc→unit→build→ext→zip) | **0** | `1.2.37, 10 tệp, 77 KB` |
| Playwright: bố cục + Ghim (6 bước A–F) | 0 | chồng lấn 0px mọi trạng thái |
| Playwright: tương phản light/dark | 0 | số liệu mục 4.3 |
| Playwright: quét nút tương phản thấp | 0 | 0 phần tử |
| Playwright: Classic isolation | 0 | `diffs: []` |
| Playwright: tràn ngang 1366/1024/390 × sáng+tối | 0 | 0px cả 6 tổ hợp |

### CI trên đúng HEAD — ĐÃ CÓ

| Mục | Giá trị |
|---|---|
| Workflow | `CI` |
| Run ID | `49211713666` |
| SHA | `37c61a956efed8c47b9fff14b79885054b965a49` (khớp HEAD) |
| Kết luận | **success** |
| Thời lượng | 5m04s |
| URL | https://github.com/tgtpapp/tms/actions/runs/49211713666 |

Các bước đạt đáng chú ý: `Typecheck + build`, `Không để lộ khóa bí mật`, `Kiểm tra kiểu Edge Function`,
`Chạy kiểm thử giao diện` (Playwright), `Ảnh chụp giao diện để soát bố cục`.
Hai bước deploy ở trạng thái `skipped` — **không có deploy nào xảy ra**.

---

## 6. PASS / FAIL / NOT VERIFIED

| # | Hạng mục | Kết luận | Căn cứ |
|---|---|---|---|
| 1 | Sidebar và nội dung không đè nhau (mọi trạng thái) | **PASS** | chồng lấn 0px; CI success |
| 2 | Nội dung tự co giãn, transition 200ms | **PASS** | grid + `transition: grid-template-columns .2s` |
| 3 | Nút Ghim góc trên phải, ≥32×32, z-index cao, không bị che | **PASS** | 34×34 / 32×32, `z-index:60`, hit-test trúng |
| 4 | Thu gọn → hover ổn định → bấm Ghim khoá mở → bấm nữa thu gọn | **PASS** | kịch bản A–F, `aria-pressed` đúng |
| 5 | Sidebar sáng `#F8FAFC`, chữ `#334155`, icon `#64748B`, viền `#E2E8F0` | **PASS** | getComputedStyle |
| 6 | Nền nội dung `#F1F5F9` | **PASS** | getComputedStyle |
| 7 | Thẻ trắng, viền mảnh, bo 12px, bóng `rgba(15,23,42,.05)` | **PASS** | getComputedStyle |
| 8 | Mục đang chọn: tint + màu chủ đạo + thanh chỉ báo | **PASS** | getComputedStyle |
| 9 | Segmented control, tab, checkbox, "Hỏi AI" cùng hệ màu | **PASS** | getComputedStyle |
| 10 | Typography phân cấp, nhãn nhóm uppercase tracking rộng | **PASS** | 11.2px/600/1.12px |
| 11 | Chế độ Tối đồng bộ Dark Slate `#0F172A`/`#1E293B` | **PASS** | getComputedStyle |
| 12 | Classic không bị chỉnh sửa | **PASS** | disable sheet → `diffs: []` |
| 13 | Không sửa `web/src/styles.css` | **PASS** | `grep -c` = 0 |
| 14 | Không sửa mã nguồn nghiệp vụ ngoài phạm vi | **PASS** | danh sách tệp commit |
| 15 | Giữ nguyên chức năng/logic/nội dung | **PASS** | 58/58 unit, CI success, không đổi DOM |
| 16 | CI xanh trên đúng HEAD | **PASS** | run 49211713666, success |
| 17 | **Nhãn menu hiển thị 100% không cắt chữ** | **PASS (có điều kiện)** | 0 nhãn cắt/2 dòng ở sidebar 288px — nhưng chỉ đo ở 1 cỡ chữ mặc định, xem mục 7 |
| 18 | Tràn ngang 0px ở 3 kích thước × 2 chế độ | **PASS** | 6/6 |
| 19 | Thiết bị thật (iOS/Android) | **NOT VERIFIED** | chỉ Chromium headless |
| 20 | Firefox / Safari (`:has()`, `color-mix()`) | **NOT VERIFIED** | chưa chạy |
| 21 | Icon pack `glassy` kết hợp Premium | **NOT VERIFIED** | chưa chạy (ghi nhận `styles.premium.css` **không** còn luật `icon-pack` nào — cần kiểm vì `styles.css` dòng ~2873 có) |
| 22 | `data-out` (dùng ngoài trời) + `data-den` ở mọi màn | **NOT VERIFIED** | mới kiểm trên vài màn |
| 23 | Hành vi production | **NOT VERIFIED** | không được phép |

**Không có hạng mục FAIL nào được ghi nhận ở lần này**, nhưng xem mục 8 — có hạng mục của vòng
nghiệm thu trước thuộc nhánh khác chưa xử lý.

---

## 7. Vấn đề tồn tại / rủi ro đã biết

1. **Rủi ro cao nhất — tôi từng ghi đè nhầm `web/src/styles.premium.css`** bằng bản nháp 626 dòng
   trong khi bản thật 2520 dòng / 46 mục. Đã khôi phục chính xác từ commit gốc (diff rỗng) rồi mới
   thêm "mục 24" (513 dòng) vào cuối. **Đề nghị nghiệm thu kiểm: tệp commit phải còn đủ 46 mục cũ +
   mục 24.** Đây là điểm tôi không thể tự bảo chứng.
2. Nhãn sidebar không cắt chữ chỉ đúng ở cỡ chữ mặc định (sidebar 288px, nhãn dài nhất cần 199px /
   có 199px khả dụng). Nếu người dùng chọn cỡ chữ **Lớn / Rất lớn**, chưa đo lại.
3. `.main { width:0 }` ở mục 17 của tệp CSS là hack cho flex; nay tôi override bằng `width:auto`
   trong lưới. Nếu sau này ai đổi lại `.shell` sang flex, cần rà lại chỗ này.
4. `:has()` và `color-mix()` là điều kiện hiển thị; trình duyệt cũ sẽ mất một phần styling (không vỡ logic).

---

## 8. Blocker — cần người có thẩm quyền quyết định

### 8.1 Hai nhánh khác nhau của #311

Phát hiện khi đối chiếu phản hồi nghiệm thu vòng 4 (comment `2026-12-14T04:51:44Z`, "CHƯA ĐẠT"):
các tệp ChatGPT yêu cầu sửa **không nằm trên nhánh này**.

| Tệp ChatGPT nêu | Nhánh `arena/e8d1cb8a-tms` (nhánh này) | Nhánh `arena/premium-staff-module-audit` |
|---|---|---|
| `web/e2e/crud-that-311.spec.ts` | **KHÔNG có** | có |
| `docs/kiem-toan-premium-classic-311.md` | **KHÔNG có** | có |
| commit `ba39b96` | **không phải tổ tiên** | chính là HEAD |

⇒ 8 hạng mục ChatGPT yêu cầu (credential hardcode, test xoá/huỷ qua UI thật, CRUD parity
Classic↔Premium, responsive assertion, báo cáo khớp HEAD, artifact DB tái lập được, fail-fast
script, CI đúng HEAD) đều thuộc **nhánh kia**. Tôi không tự ý sửa vì:
- phiên này bị ràng buộc chỉ làm việc trên `arena/e8d1cb8a-tms`;
- không được tạo nhánh/PR mới;
- không chuyển sang Issue/nhánh khác khi chưa được phép.

**Đề nghị:** chỉ định rõ nhánh nào là nhánh nghiệm thu chính thức của #311. Nếu là
`arena/premium-staff-module-audit`, cần một phiên làm việc trên nhánh đó.

### 8.2 Diverged với `main`

| Mục | Giá trị |
|---|---|
| ahead (`origin/main..HEAD`) | **1413** commit |
| behind (`HEAD..origin/main`) | **1** commit |
| Commit main đi trước | `a68f111` — `fix(tms-ai-02.5): guard revoked agent status` |
| `git merge-base HEAD origin/main` | **rỗng** (không có tổ tiên chung trong repo cục bộ) |
| Trạng thái | **diverged** |

`a68f111` chỉ chạm `.github/scripts/*` + `.github/workflows/*` (đã kiểm bằng `git show --stat`),
**không chạm** `web/src/styles.premium.css` hay bất kỳ tệp frontend nào ⇒ xung đột gần như chắc chắn
không xảy ra, nhưng tôi **không tự merge/rebase `main`** vì vượt quyền phê duyệt.

Phương án đề xuất (cần duyệt trước khi làm):
1. `git fetch origin main` rồi **merge `origin/main` vào nhánh hiện tại** (không rebase lịch sử đã
   push, không force-push) — giữ nguyên mọi commit đã bàn giao.
2. Chạy lại `npm run check` + CI, xác nhận vẫn xanh.
3. Chỉ sau đó mới tính chuyện PR.

### 8.3 Công việc chưa commit bị treo trong stash

Khi rebase lên remote trước đó, 10 tệp chưa commit từ trước (nhóm AI: `ai_chat.ts`,
`TenantShell.tsx`, `Settings.tsx`, `Parcels.tsx`, `package.json`, …) xung đột với commit AI vừa
landing. Tôi **không tự merge logic của người khác**; chúng nằm nguyên trong `stash@{0}`
(`wip-khac-khong-lien-quan`). Cần người phụ trách nhóm AI quyết định.

---

## 9. Tệp đã đưa lên repo trong lần bàn giao này

- `docs/artifact-ui-premium/prompt-bao-cao-chatgpt.md` — tệp bị thiếu ở lần trước
- `docs/artifact-ui-premium/bao-cao-ban-giao-311.md` — tệp này
- `docs/artifact-ui-premium/log-check.txt` — log `npm run check` (exit code 0)
- `docs/artifact-ui-premium/log-ci-49211713666.txt` — danh sách bước CI của run `49211713666`

---

## 10. Việc chưa hoàn thành

- Chưa xử lý 8 hạng mục nghiệm thu vòng 4 (thuộc nhánh khác — xem 8.1).
- Chưa đồng bộ `main` vào nhánh (chờ duyệt — xem 8.2).
- Chưa giải quyết stash công việc AI (xem 8.3).
- Chưa kiểm thiết bị thật / Firefox / Safari / icon pack glassy / cỡ chữ lớn (mục 6, #19–23).

## 11. Xác nhận tuân thủ

- Không merge, không deploy, không tạo PR.
- Không chuyển sang Issue #318.
- Không chạm Issue #314.
- Không sửa `web/src/styles.css`, không đổi giao diện Classic.
- **Không tự tuyên bố #311 hoàn thành.** Kết luận nghiệm thu thuộc về ChatGPT.
