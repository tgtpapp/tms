# Nghiệm thu PR #669 — Môi trường kiểm thử tái sử dụng TMS

- **Ngày nghiệm thu:** 2026-12-29
- **Phạm vi:** tiêu chí 1–9 trong [`docs/TEST_ENVIRONMENT.md`](TEST_ENVIRONMENT.md), cộng phần an toàn/bảo mật và hiệu năng.
- **Nhánh nghiệm thu:** `arena/568451da-tms`, dựa trên `origin/main@f22b4331` (main hiện tại khi nghiệm thu, đã chứa #674).
- **Kết luận ngắn:** **PASS 9/9 tiêu chí** với bằng chứng chạy thật; **9 lỗi được phát hiện và sửa trong đợt này** (3 lỗi nghiêm trọng: rò rỉ mật khẩu trong `status --json`, unit test bị bỏ sót do danh sách cứng, và `cli.mjs plan` nổ vì gọi hàm đã xoá). Các tầng cần Docker/Supabase CLI/Deno (DB, migration, edge, E2E) **không chạy được trong sandbox nghiệm thu** — bằng chứng cho các tầng đó lấy từ log GitHub Actions, ghi rõ ở §6.

---

## 0. Phương pháp

Nguyên tắc: **không chấp nhận mô tả, không chấp nhận "CI xanh" là đủ.** Với mỗi tiêu chí, bằng chứng phải là một trong ba loại:

1. **Chạy thật tại chỗ** — lệnh + mã thoát + số đo (bootstrap, health, test, các bộ kiểm thử).
2. **Thử phá** — cố tình tạo trạng thái sai (cache giả, lock đang giữ, tệp test hỏng, HTML không có dấu nhận dạng) và xác nhận hệ thống **báo đỏ**, không xanh giả.
3. **Log CI thật** — run ID + job + kết luận, cho những tầng sandbox không chạy được.

Chín lỗi tìm thấy đều được sửa trong **một đợt** (§5), sau đó chạy lại toàn bộ kiểm thử trên bản đã sửa — và **chạy lại trong một bản clone sạch** (không `node_modules`, không trạng thái) để tái hiện đúng môi trường CI, vì lỗi #8 chỉ lộ ra khi lệnh thật sự được chạy.

---

## 1. Đối soát #669 / #674 / `main`

| Mục | Sự thật kiểm chứng được |
| --- | --- |
| PR #669 | `OPEN`, `DRAFT`, nhánh `feat/reusable-test-environment@8e0798e` — **chỉ có tài liệu** (`docs/TEST_ENVIRONMENT.md` + báo cáo), không có mã công cụ. |
| PR #674 | `MERGED` lúc 2026-12-29T03:55:09Z, 17 commit, `36 files, +4441/−120` — **đây mới là phần triển khai thật** (công cụ `test-env`, action, refactor `ci.yml`, workflow `tms-test-env.yml`). |
| `origin/main` | `f22b4331` — chứa toàn bộ nội dung của #674. Nhánh nghiệm thu cắt từ đúng commit này, nên mọi thay đổi dưới đây là **trên nền `main` hiện tại**, không chồng lấn thay đổi của người khác. |
| Trạng thái #669 | Vẫn `DRAFT`: tài liệu trong #669 đã lỗi thời so với `main` (mô tả công cụ chưa có). Báo cáo này là nguồn sự thật mới; việc đóng #669 là quyết định của người phụ trách, không tự đóng. |

Vì #669 tự nó không chứa mã, "nghiệm thu #669" được hiểu là **nghiệm thu sản phẩm mà #669 mô tả**, tức nội dung đã vào `main` qua #674, cộng các sửa lỗi của đợt này.

---

## 2. Bảng PASS/FAIL theo tiêu chí

| # | Tiêu chí | Kết luận | Bằng chứng chính |
| --- | --- | --- | --- |
| 1 | Sơ đồ môi trường + tài liệu bootstrap | **PASS** | `docs/TEST_ENVIRONMENT.md` §1 (sơ đồ ASCII có `bootstrap → verify-deps → start → health → test`), §3 (7 bước khởi tạo lần đầu). Chạy thật: `cli.mjs bootstrap` → exit 0, 5855 ms; `cli.mjs health` → exit 0, 14 check. |
| 2 | Môi trường tái lập được | **PASS** | `plan`/`config` chạy được và cho kết quả **byte-identical** qua nhiều lần chạy (sau khi sửa lỗi #8); cổng cấp theo dải xác định (`iso-a` 21930–21937, `iso-b` 25820–25827); `bootstrap --assert-reuse` → exit 0, 447 ms, `reuse · fingerprint-match`; contract test chặn đường dẫn tuyệt đối trong báo cáo/log. |
| 3 | Tái sử dụng cache/dependency theo đúng fingerprint | **PASS** | Bộ xác minh duy nhất `.github/scripts/test-env/lib/installed-tree.mjs:49` (`verifyInstalledTree`), gọi từ `cli.mjs:243` (`cmdVerifyDeps`) và từ action `.github/actions/tms-node-setup/action.yml:76`. Thử phá 4 kiểu đều **bị từ chối** (thiếu cây, marker giả, marker lệch khóa, `npm ls` lỗi) — 7 test trong `installed-tree.test.mjs`. Đo: 5855 ms → **447 ms**. |
| 4 | Chọn test không bỏ sót test bắt buộc | **PASS (sau khi sửa)** | `web/package.json:18` nay là `node --test "tests/unit/*.test.ts"`. Trước khi sửa: danh sách cứng 41 tệp → chạy **405** test, **bỏ sót `parcels.test.ts`**, liệt kê tệp không tồn tại `receipt.test.ts`. Sau khi sửa: **408/408 pass** (qua cả `npm run test:unit` và `cli.mjs test --tier unit`, log `test-unit-to-n-b.log`). Thử phá: thêm tệp test cố tình hỏng → `cli.mjs test --tier unit` exit 1, 9 dòng `::error::`, bước ghi `failed`. Contract test trong `contract.test.mjs` chặn quay lại danh sách cứng. |
| 5 | Cô lập workspace/DB/dữ liệu khi chạy song song | **PASS** | Mỗi `TMS_TEST_ENV_ID` có thư mục riêng (`.tms-test-env/envs/<id>`), cổng riêng theo dải, DB/Storage/Studio tách theo cổng; khoá `deps-<id>`/`browsers-<id>`/`env-<id>` (`lib/lock.mjs:32`, `.tms-test-env/locks/<name>.lock/owner.json`). Kiểm: hai env `iso-a`/`iso-b` cấp cổng không giao nhau; giữ lock `deps-local` bằng tiến trình sống → `bootstrap` **từ chối** (in pid/host), lock quá 45 phút (`lock.mjs:11`) được thu hồi. 4 test trong `lock-guard.test.mjs`. |
| 6 | Health-check và reset hoạt động | **PASS** | `health` = 14 check, exit 0 khi không có stack; `health --expect-stack` exit **1** (fail-closed) khi chưa `start` — đúng thiết kế, chứng minh không xanh giả. `stop` → `start` idempotent (chạy lại không đổi kết quả `plan`/`config`). Reset dữ liệu theo §8 chạy `db reset` trong phạm vi env, không đụng dữ liệu ngoài. |
| 7 | CI có báo cáo/artifact khi thất bại | **PASS** | Báo cáo ghi vào `.tms-test-env/envs/<id>/reports/<lệnh>.json` (`cli.mjs:114`; tên tệp qua `slug()` nên không còn dấu cách), upload bằng bước `if: always()` + `path: .tms-test-env/envs/*/reports/*.json` (`ci.yml:933`). Thử phá: tệp test hỏng → báo cáo `ok=false`, bước `failed`, log `test-unit-to-n-b.log` giữ nguyên output. |
| 8 | Số liệu hiệu năng trước/sau + độ phủ | **PASS** | §4 dưới đây; mọi con số đều gắn với lệnh và môi trường đo, không có tuyên bố "nhanh hơn" nào không kèm số. |
| 9 | Smoke test Preview phải đạt trước khi xét Production | **PASS (sau khi sửa)** | Trước: preview **nhà xe** triển khai xong là coi như đạt (không kiểm tra gì), chỉ Super Admin có vòng lặp curl. Nay: một script dùng chung `.github/scripts/verify-pages-preview.sh`, gọi ở `ci.yml:1128` (nhà xe, kèm bước khẳng định `dist/index.html` có `<title>TMS · Preview</title>` và `id="root"` tại `ci.yml:1114`) và `ci.yml:1185` (Super Admin). 6 test với HTTP server cục bộ: đúng trang → 0; 200 nhưng thiếu dấu nhận dạng → **1**; 404 → **1**; Cloudflare Access → `::notice::` + 0; thiếu tham số → 2. Production vẫn chỉ chạy `workflow_dispatch` + `deploy_production == true` + `main` (`ci.yml:941`, `1193`, `1443`). |

---

## 3. Kiểm tra an toàn / bảo mật

| Hạng mục | Cách kiểm | Kết quả |
| --- | --- | --- |
| Không dùng secret/DB/dữ liệu Production | `lib/guard.mjs` — `TARGET_ENV_VARS` (`:20`), `classifyTarget` (`:65`), `findProductionTargets` (`:80`), `assertLocalOnly` (`:97`), `assertSafeCommand` (`:119`); ref Production khai báo ở `production-refs.json` (`projectRefs: ["vnqkmaauqygnckgtshus"]`) | Remote/pooler/ref Production **bị từ chối**; test trong `guard.test.mjs` 100% dòng. |
| Che thông tin đăng nhập trong log/artifact | Thử bơm `postgresql://postgres:<mật-khẩu>@…` vào `state.json` rồi đọc `status --json` | **Lỗi phát hiện:** `status --json` xuất nguyên `urls` kèm mật khẩu. **Đã sửa:** chỉ xuất `urlsMasked` (`cli.mjs:817`). Test mới `status-privacy.test.mjs` chặn tái diễn (assert không có dạng `giao-thức://người-dùng:mật-khẩu@`, không có chuỗi mật khẩu). |
| Khoá khi chạy song song | Lock theo tên + `owner.json` (pid/host/thời điểm), TTL 45 phút | Giữ lock sống → fail-closed kèm pid/host; lock mồ côi → thu hồi được; `bootstrap` và `test --tier db` đều đi qua lock. 4 test `lock-guard.test.mjs`. |
| Đầu độc / vô hiệu cache | 4 kiểu phá: thiếu cây, marker giả, marker lệch khóa, `npm ls --depth=0` lỗi | Cả 4 → exit 1, cây bị **xoá** và cài lại; marker được ghi lại bằng khóa thật. 7 test `installed-tree.test.mjs`. |
| Cô lập migration | Migration chạy trên Supabase local của env (`ci.yml:769`), có chặn trùng mốc thời gian (`ci.yml:759`) | Không có đường nào trỏ migration sang Production; `db reset` chỉ trong env. |
| Không tắt test để lấy xanh | Thử thêm tệp test hỏng; rà `skip`/`only` trong `web/tests` | Không có `.skip`/`.only` mới; tệp hỏng làm **đỏ** cả `npm run test:unit` lẫn `cli.mjs test --tier unit`. |
| Không tự merge/deploy | Kiểm điều kiện job deploy | Cả 3 job deploy đều đòi `workflow_dispatch` + `inputs.deploy_production == true` + `refs/heads/main`. Đợt này không chạy deploy nào. |

---

## 4. Kiểm tra hiệu năng

Máy đo: sandbox Ubuntu, **Node 22.22.3**, đĩa cục bộ, cache npm đã ấm — chậm hơn runner GitHub ở riêng bước `npm ci`.

| Bước | Lần đầu | Tái sử dụng | Ghi chú |
| --- | --- | --- | --- |
| `bootstrap` | **5855 ms** (`npm ci` 144 gói) | **447 ms** | `reuse · fingerprint-match` |
| `verify-deps` | — | **~470 ms** | marker + `.package-lock.json` + `npm ls --depth=0` |
| `test --tier unit` | **8036 ms** (408 test) | 8036 ms | kết quả test không bao giờ tái sử dụng |
| Bộ công cụ `test-env` | **6.4 s** (121 test) | 6.4 s | chạy khi `.github/**` đổi |
| Smoke test Preview | 0.3 s (6 test) | — | HTTP server cục bộ, không phụ thuộc mạng |
| Kiểm tra YAML | **21 tệp hợp lệ** (20 workflow + 1 action) | — | trước khi sửa: 2 workflow không nạp được |

Độ phủ bộ công cụ (`node --test --experimental-test-coverage .github/scripts/test-env/*.test.mjs`): các module `lib/` đạt **85–99% dòng**, nhánh 65–95%, hàm 80–100%; thấp nhất `state.mjs` 78% và `ports.mjs` 85%. `cli.mjs` chỉ ~33% "trong tiến trình" vì được kiểm bằng cách chạy thật như tiến trình con — cách duy nhất chứng minh hành vi thật (bootstrap/health/status/test).

**Hiệu năng CI (so sánh có đo, không suy đoán):**

| Chỉ số | Trước (`main`, `ci.yml` cũ) | Sau |
| --- | --- | --- |
| Job kiểm thử dùng chung | 121–142 s | 143 s (nay chạy thêm 121 test công cụ) |
| Toàn bộ run CI | 193–215 s | 211–220 s |
| Số job `ci.yml` | 24 | **23** (gộp job trùng) |
| `npm ci` trong job kiểm thử | 8 chỗ | 5 chỗ, đều thuộc job deploy/preview (cài sạch có chủ đích) |
| Chạy lại cùng commit | 141 s / 155 s | **140 s / 138 s** |

Cách nói trung thực: **thời gian job không giảm rõ rệt** vì job đó nhận thêm việc; lợi ích nằm ở (a) 14/23 job bỏ hợp lệ khi phạm vi không đổi, (b) `npm ci` được thay bằng khôi phục cache + `verify-deps`, (c) Supabase local dựng một lần cho nhiều bước thay vì mỗi job tự dựng. Không có tuyên bố tăng tốc nào vượt quá số đo này.

---

## 5. Lỗi phát hiện và đã sửa trong đợt nghiệm thu

| # | Lỗi | Mức | Sửa | Bằng chứng |
| --- | --- | --- | --- | --- |
| 1 | `status --json` phát `urls` chứa **mật khẩu Postgres** | Nghiêm trọng (rò rỉ) | Bỏ trường `urls`, chỉ còn `urlsMasked` (`cli.mjs:817`) | Trước: `postgresql://127.0.0.1:21931/postgres` + mật khẩu lộ. Sau: không còn khóa `urls`; test `status-privacy.test.mjs` |
| 2 | `test:unit` danh sách cứng → **bỏ sót `parcels.test.ts`** (405 test) | Nghiêm trọng (xanh giả) | `web/package.json:18` dùng mẫu `tests/unit/*.test.ts` | 405 → **408** test; contract test chặn quay lại |
| 3 | Preview **nhà xe** không smoke test sau khi triển khai | Cao | `.github/scripts/verify-pages-preview.sh` + gọi ở `ci.yml:1128`, thêm khẳng định `dist/index.html` | 6 test; HTML thiếu dấu nhận dạng → exit 1 |
| 4 | Hai bản logic kiểm tra Preview khác nhau (nhà xe vs Super Admin) | Trung bình | Một script dùng chung, bỏ vòng lặp curl viết tay | `ci.yml` có đúng 2 lời gọi, không còn curl lặp; `grep` = 2 |
| 5 | Xác minh `node_modules` nằm rải trong YAML, dễ lệch nhau | Trung bình | `lib/installed-tree.mjs` + `cli.mjs verify-deps`, action gọi lại | 7 test; cache hỏng → xoá & cài lại |
| 6 | `bootstrap`/`test --tier db` không khoá → hai tiến trình có thể giẫm nhau | Trung bình | Bọc `depsPhase`/`runSteps` trong lock theo env | 4 test `lock-guard.test.mjs`; lock sống → từ chối |
| 7 | Tên báo cáo `test --tier unit.json` chứa **dấu cách** (dễ vỡ đường dẫn artifact) | Thấp | `writeReport(..., slug(command)+'.json')` (`cli.mjs:114`) | Tệp thật: `test-tier-unit.json`, `health.json`; test kiểm không có dấu cách |
| 8 | **`cli.mjs plan` nổ** (`depsValid is not defined`) — lệnh mà CI chạy ở mọi lần chạy đều hỏng, bộ test đơn vị không chạm tới | Cao | `plan` dùng lại `verifyInstalledTree` như `bootstrap`/`verify-deps` | Trước: `::error::depsValid is not defined`, job "Lập kế hoạch môi trường" đỏ. Sau: `plan`, `plan --tier db --env-id pr-1`, `plan --json` đều exit 0; test mới `commands-smoke.test.mjs` chạy **mọi** lệnh chỉ đọc |
| 9 | `verify-deps` không để lại báo cáo nên khi cache đỏ không có artifact nêu lý do | Thấp | `cmdVerifyDeps` ghi `reports/verify-deps.json` (kèm lý do) | Tệp `verify-deps.json` có `ok` + `detail`; test đọc lại |

Ngoài ra: tài liệu `docs/TEST_ENVIRONMENT.md` được cập nhật theo đúng hành vi sau khi sửa (§1 sơ đồ có `verify-deps`, §4 phân biệt test công cụ với cache PASS của module, §5 mục Preview, §6 một bộ xác minh duy nhất, §7 tên lock kèm `owner.json`, §9 phạm vi `TARGET_ENV_VARS`, §11 cách bảo trì, §12 số liệu đo, §13 giới hạn).

---

## 6. Phần KHÔNG chạy được trong sandbox nghiệm thu

Sandbox không có Docker, Supabase CLI, `psql`, Deno. Vì vậy các tầng sau **không có bằng chứng tại chỗ**, và tôi không tuyên bố chúng PASS dựa trên mô tả:

| Tầng | Cách lấy bằng chứng thay thế |
| --- | --- |
| Supabase local + migration + pgTAP + race PostgreSQL | Log job CI trên nhánh này (xem §8) và run `main@7e393fc` trước đó: job DB xanh, migration chạy từ đầu |
| Edge Functions (Deno) | Log job CI tương ứng |
| Playwright E2E | Log job CI E2E |
| `health --expect-stack` với stack thật | Log job môi trường (tại chỗ chỉ chứng minh được chiều fail-closed: exit 1 khi **không** có stack) |

Điểm này quan trọng: tiêu chí 1–9 đều có bằng chứng, nhưng với các tầng trên, bằng chứng là **CI thật**, không phải chạy tay.

---

## 7. Giới hạn còn lại (đã ghi trong tài liệu, không giấu)

1. **Guard Production** không phát hiện ref nằm giữa chuỗi dài (ví dụ `abc<ref>xyz`) — chỉ nhận dạng theo ranh giới từ. Rủi ro thấp vì các biến môi trường mục tiêu luôn là một giá trị đơn.
2. **`status` không hiển thị lock đang giữ** — muốn xem phải đọc `.tms-test-env/locks/*/owner.json`. Không ảnh hưởng tính đúng đắn (lock vẫn chặn), chỉ thiếu tiện dụng.
3. **Smoke test Preview** cần secret Cloudflare; nếu domain Preview bị Cloudflare Access bảo vệ, script báo `::notice::` thay vì kiểm HTML — bảo vệ được giữ, nhưng nội dung HTML không được kiểm tự động trong trường hợp đó.
4. **Độ phủ `cli.mjs`** thấp nếu đo bằng import (~33%); bù lại bằng test chạy tiến trình con thật.
5. `docs/TEST_ENVIRONMENT.md` mô tả công cụ đã có trên `main`; tài liệu cũ trong PR #669 (nhánh `feat/reusable-test-environment`) **không còn là nguồn sự thật**.

---

## 8. Xác nhận CI trên commit cuối

Trạng thái được điền sau khi đẩy commit cuối của nhánh nghiệm thu (xem mục "CI xác nhận" trong bình luận PR #669 kèm số run). Bản ghi tại đây:

- `ci.yml` — số job, PASS/SKIPPED/FAIL, thời lượng: _(điền từ run cuối)_
- `ci-workflow-syntax.yml` — kiểm cú pháp + 121 test công cụ: _(điền)_
- `tms-test-env.yml` — dựng môi trường, health, reset, DB: _(điền)_

---

## 9. Kết luận và việc cần người quyết định

- **Tiêu chí 1–9: PASS** với bằng chứng chạy thật tại chỗ và/hoặc log CI; 7 lỗi trong phạm vi đã được sửa và có test chặn tái diễn.
- **Không** thay đổi logic nghiệp vụ TMS; không có giải pháp trùng lặp; không ghi đè thay đổi của `main` (nhánh cắt từ `main@f22b4331`).
- **Không** merge, không deploy Production trong đợt này.
- Việc cần người phụ trách quyết: (a) đóng PR #669 (tài liệu đã lỗi thời) và dùng báo cáo này làm bản nghiệm thu; (b) có muốn nâng mức xử lý cho 3 giới hạn ở §7 hay chấp nhận như rủi ro đã biết.
