# TMS Reusable Test Environment

Môi trường kiểm thử dùng chung của TMS: cài một lần, dùng lại cho mọi PR và mọi
workflow; chỉ chạy lại phần thực sự bị ảnh hưởng; cách ly dữ liệu theo từng PR;
không bao giờ chạm Production.

Tài liệu này mô tả **hệ thống đang chạy thật trong repo**. Không có mục nào là
đề xuất cho tương lai; mỗi cơ chế đều có mã nguồn, kiểm thử và workflow tương ứng.

---

## 1. Kiến trúc

```
                       ┌──────────────────────────────────────────────┐
                       │  .github/scripts/test-env/cli.mjs  (1 CLI)   │
                       │  doctor · fingerprint · plan · bootstrap ·   │
                       │  verify-deps · config · start · health ·     │
                       │  test · reset · stop · status                │
                       └───────────────┬──────────────────────────────┘
                                       │ đọc/ghi
        ┌──────────────────────────────┼────────────────────────────────────┐
        │                              │                                    │
┌───────▼────────┐          ┌──────────▼─────────┐              ┌───────────▼──────────┐
│ Trạng thái     │          │ Workdir Supabase   │              │ Báo cáo & log        │
│ .tms-test-env/ │          │ .../envs/<id>/     │              │ .../reports/*.json   │
│ envs/<id>/     │          │ supabase/config.toml│             │ .../logs/*.log       │
│ state.json     │          │  ├ migrations →    │              └──────────────────────┘
└───────┬────────┘          │  ├ functions →     │
        │                   │  └ tests →         │
        │                   └──────────┬─────────┘
        │                              │
        │                    ┌─────────▼──────────┐
        │                    │ Supabase local      │  docker project riêng:
        │                    │ api / db / rest /   │  tms_test_<env-id>
        │                    │ auth                │  dải cổng riêng
        │                    └─────────┬──────────┘
        │                              │
┌───────▼──────────────────────────────▼───────────────────────────────────────┐
│ Công cụ sẵn có của repo (KHÔNG nhân bản):                                     │
│  npm run test:unit · deno test supabase/tests/unit · supabase test db         │
│  supabase/tests/integration/vexere-auto-apply-concurrency.sh · Playwright     │
│  .github/scripts/classify-module-scope.mjs (chọn phạm vi theo ownership)      │
│  .github/scripts/run-module-unit-tests.mjs · .github/scripts/list-module-e2e.mjs  │
│  .github/scripts/supabase-start.sh (khởi động có thử lại)                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

Bốn lớp, mỗi lớp một trách nhiệm:

| Lớp | Tệp | Trách nhiệm |
| --- | --- | --- |
| CLI môi trường | `.github/scripts/test-env/cli.mjs` | Vòng đời môi trường: bootstrap, start, health, test, reset, stop |
| Thư viện con | `.github/scripts/test-env/lib/` | Dấu vân tay, cổng, khóa, trạng thái, cấu hình Supabase, health, guard, báo cáo, tầng test |
| Hành động dùng chung | `.github/actions/tms-node-setup/action.yml` | Setup Node + cache dependency + trình duyệt cho mọi workflow |
| Workflow | `.github/workflows/tms-test-env.yml` | Chạy và nghiệm thu môi trường; gọi lại được từ workflow khác (`workflow_call`) |

Workflow `ci.yml` vẫn là **cổng nghiệm thu chính thức** cho PR. Nó dùng chung
công cụ môi trường ở các điểm: sinh cấu hình Supabase, health check, SQL bootstrap,
kiểm thử bộ công cụ. Việc chọn test theo module (đã có từ trước) được giữ nguyên
và là nguồn duy nhất để quyết định phần nào cần chạy.

---

## 2. Công cụ và dịch vụ

| Thành phần | Công cụ | Ghi chú |
| --- | --- | --- |
| Frontend | Node 22, npm (lockfile `web/package-lock.json`), Vite 7 | build/lint/typecheck/unit test |
| Unit test giao diện | `node --test` (Node test runner) | `npm run test:unit` |
| Backend/Edge | Deno 2 (`deno test`, `deno check`) | `supabase/tests/unit/` |
| Database | PostgreSQL 17 trong Supabase local, pgTAP | `supabase test db` |
| API/RLS | Supabase local (Kong, Auth, REST, Postgres) | cùng compose của Supabase CLI |
| Trình duyệt | Playwright chromium | cache theo phiên bản Playwright |
| Migration | `supabase/migrations/` | kiểm thử trên database cục bộ trước khi xét Production |
| CI/CD | GitHub Actions | `ci.yml`, `tms-test-env.yml`, `ci-workflow-syntax.yml` |
| Log/báo cáo | `.tms-test-env/envs/<id>/{reports,logs}` + artifact | lưu 7 ngày |

Phiên bản Supabase CLI cố định bằng `SUPABASE_CLI_VERSION` (không hỏi bản mới
nhất mỗi lần chạy) để môi trường tái lập được.

---

## 3. Khởi tạo lần đầu

Trên máy cá nhân (cần Node 22, Docker Desktop, Supabase CLI, Deno, `psql`):

```bash
# 1. Chỉ đọc: xem dấu vân tay, khóa cache, cảnh báo Production
node .github/scripts/test-env/cli.mjs doctor

# 2. Cài dependency theo đúng lockfile (bỏ qua nếu đã cài đúng khóa)
node .github/scripts/test-env/cli.mjs bootstrap

# 3. Cấp cổng riêng + workdir Supabase cách ly + khởi động database/Auth/REST
node .github/scripts/test-env/cli.mjs start

# 4. Kiểm tra mọi thành phần trước khi chạy test
node .github/scripts/test-env/cli.mjs health --expect-stack

# 5. Chạy kiểm thử
node .github/scripts/test-env/cli.mjs test --tier unit
node .github/scripts/test-env/cli.mjs test --tier db
node .github/scripts/test-env/cli.mjs test --tier e2e

# 6. Dọn dẹp (giữ dữ liệu cho lần sau)
node .github/scripts/test-env/cli.mjs stop
```

Trên CI, `bootstrap` được chạy bởi workflow; không ai phải cài tay.

**Cổng được cấp theo mã môi trường**, không theo thứ tự chạy. Mã mặc định:
`pr-<số PR>` trên pull request, `run-<run id>` cho push/khác, `local` trên máy.
Mọi cổng của một môi trường nằm trong một dải 10 cổng bắt đầu từ 20000
(`api`, `db`, `studio`, `pooler`, `localSmtp`, `analytics`, `edgeInspector`,
`preview`, `adminPreview`). Cùng một PR luôn nhận cùng dải → lần chạy sau dùng
lại đúng môi trường, PR khác nhận dải khác → không tranh cổng.

---

## 4. Tái sử dụng cho PR tiếp theo

Nguyên tắc: **xem trạng thái trước, làm sau**.

```bash
node .github/scripts/test-env/cli.mjs status       # đang có gì, lần chạy trước ra sao
node .github/scripts/test-env/cli.mjs plan --tier unit --changed-since origin/main
```

`plan` in ra: module bị ảnh hưởng, bước sẽ chạy, cổng sẽ dùng, và thành phần nào
sẽ được **tái sử dụng** thay vì chạy lại.

Các cấp tái sử dụng:

| Thành phần | Điều kiện dùng lại | Khi không đạt |
| --- | --- | --- |
| `npm ci` | khóa `deps` trùng + `web/node_modules` còn hợp lệ | cài sạch lại, ghi khóa mới |
| Trình duyệt Playwright | khóa `browsers` trùng + thư mục `~/.cache/ms-playwright` có chromium | tải lại chromium |
| Supabase local | khóa `database` trùng + stack đang chạy + health đạt | khởi động lại (có thử lại 3 lần) |
| Bản dựng web | khóa `build` trùng + `web/dist/index.html` có mặt | typecheck + build lại |
| Kết quả test của **bộ công cụ môi trường** | **không bao giờ** | luôn chạy lại |
| Dấu PASS unit test theo module (`ci.yml`) | chỉ khi dấu vân tay đầu vào trùng tuyệt đối | chạy lại toàn bộ unit test của module |

Hai dòng cuối khác nhau có chủ đích, nên nói rõ:

- **Bộ công cụ môi trường** (`.github/scripts/test-env/*.test.mjs`) chạy lại mỗi
  lần, kể cả khi vừa chạy xanh ở lần trước — nó là thứ quyết định "tin cái gì",
  nên không được tự tin vào chính mình.
- **Dấu PASS unit test theo module** trong `ci.yml` do
  `.github/scripts/module-test-fingerprint.mjs` quyết định. Hash gồm: ownership
  manifest, bộ phân loại, runner unit test, chính script fingerprint,
  `.github/workflows/ci.yml`, `web/package-lock.json`, `deno.lock` và **toàn bộ tệp
  thuộc module** (mã nguồn + test). Đổi bất kỳ đầu vào nào → khóa khác → chạy lại.
  Cổng nghiệm thu (`ci-gate`) vẫn đánh giá lại mỗi lần chạy; dấu PASS chỉ bỏ qua
  phần *thực thi* test đã chứng minh là giống hệt.

Trên GitHub Actions, ba cầu nối giữa các lần chạy:

1. `actions/setup-node` cache npm (đã có sẵn trong repo).
2. `.github/actions/tms-node-setup` cache `web/node_modules` + khóa Playwright.
3. Cache `.tms-test-env/envs/<id>` trong `tms-test-env.yml` giữ `state.json`, nên
   lần chạy sau biết ngay "đã cài gì, khóa nào" và bỏ qua đúng phần không đổi.

---

## 5. Chạy test cục bộ và trên CI

### Các tầng

| Tầng | Lệnh | Chạy khi |
| --- | --- | --- |
| `unit` | `cli.mjs test --tier unit` | mọi thay đổi giao diện; theo module nếu có `--modules`/`--changed-since` |
| `edge` | `cli.mjs test --tier edge` | đổi `supabase/functions/**` |
| `db` | `cli.mjs test --tier db` | đổi `supabase/migrations/**`, `config.toml`, `seed.sql` |
| `e2e` | `cli.mjs test --tier e2e` | đổi luồng nghiệp vụ trọng yếu (Playwright) |
| `all` | `cli.mjs test --tier all` | kiểm tra đầy đủ theo lịch hoặc trước phát hành |

Chọn theo phạm vi thay đổi:

```bash
node .github/scripts/test-env/cli.mjs test --tier unit --changed-since origin/main
node .github/scripts/test-env/cli.mjs test --tier db --changed-since "$(git merge-base HEAD origin/main)"
```

Việc chọn dùng lại đúng ba script sẵn có của repo
(`classify-module-scope`, `run-module-unit-tests`, `list-module-e2e.mjs`) nên không
thể lệch với `ci.yml`.

Nguyên tắc không bỏ sót: `db` **không** được thu hẹp theo module vì mọi migration
đều ảnh hưởng toàn bộ pgTAP; `e2e` chạy đúng spec của module bị ảnh hưởng, cộng
spec `shared-auth` khi chạm xác thực.

### Kiểm tra Preview trước khi xét Production

Mọi bản Preview của PR phải **mở được thật** rồi mới được coi là ứng viên phát
hành. Cả hai cổng dùng chung một script: `.github/scripts/verify-pages-preview.sh`.

```bash
bash .github/scripts/verify-pages-preview.sh "https://pr-123.thinhphat.pages.dev/" '<title>TMS · Preview</title>' 'Preview nhà xe'
bash .github/scripts/verify-pages-preview.sh "https://pr-123.tmsadmin.pages.dev/" '<title>TMS AI – Trung tâm quản trị nền tảng</title>' 'Preview Super Admin'
```

Script đợi tối đa `PREVIEW_ATTEMPTS × PREVIEW_DELAY` giây (mặc định 12 × 5s) và chỉ
đạt khi HTTP 200 **và** HTML chứa đúng dấu nhận dạng. Trang bị Cloudflare
Access/Zero Trust được giữ nguyên bảo vệ: script báo `::notice::` và không đòi HTML
công khai, nhưng vẫn đỏ nếu nhận 200 mà nội dung là trang lạ. Preview trả 404/500
hoặc hết thời gian chờ → job đỏ, không có "preview xanh hình thức".

Chuỗi cổng trước Production: Preview smoke (PR) → merge vào `main` → `ci-gate`
trên `main` → chỉ khi **dispatch thủ công** với `deploy_production=true` mới có
triển khai, và job triển khai còn tự kiểm tra URL Production sau khi đẩy.

### Trên CI

- `ci.yml` — cổng nghiệm thu của PR (theo module, shared gates, `ci-gate`).
- `tms-test-env.yml` — môi trường chuẩn: `tooling-tests → plan → environment → recovery → gate`.
  Chạy khi sửa công cụ môi trường, theo lịch hằng ngày và theo yêu cầu.
  Gọi lại được từ workflow khác qua `workflow_call` với các đầu vào
  `env_id`, `tier`, `full_stack`, `isolation_probe`, `recovery_probe`.

---

## 6. Cache

### Điều kiện vô hiệu hóa cache

Khóa cache là **dấu vân tay nội dung**, không phải tên nhánh.

| Khóa | Đầu vào | Vô hiệu hóa khi |
| --- | --- | --- |
| `deps` | `web/package.json`, `web/package-lock.json`, phiên bản Node, hệ điều hành | nâng/hạ thư viện, đổi Node, đổi runner OS |
| `nodeModules` | như `deps` + marker nội dung `.tms-node-modules-key` | như trên, hoặc marker không khớp/cây dependency hỏng |
| `browsers` (Playwright) | phiên bản `playwright`/`@playwright/test` trong lockfile, hệ điều hành | nâng Playwright, đổi runner OS |
| `database` | `supabase/config.toml`, `supabase/seed.sql`, toàn bộ `supabase/migrations/**` | thêm/sửa migration, đổi cấu hình/seed |
| `build` | `web/src/**`, `web/public/**`, `web/index.html`, `web/admin.html`, `web/vite.config.ts`, `web/tsconfig.json`, `web/package*.json`, `web/.env.production`, `web/.env.admin`, `web/scripts/**`, `extension/vexere-tab-reader/**` | sửa mã nguồn/cấu hình dựng/dependency |
| `edge` | `supabase/functions/**`, `deno.json`, `deno.lock`, `supabase/config.toml` | sửa Edge Function hoặc manifest Deno |
| `tooling` | `.github/scripts/test-env/` | sửa chính bộ công cụ |

Nơi dùng đúng các khóa này:

| Nơi dùng | Cache | Khóa |
| --- | --- | --- |
| `tms-test-env.yml` (job môi trường) | `web/node_modules` | `steps.fingerprint.outputs.cache-key-node-modules` |
| `tms-test-env.yml` (tầng e2e) | `~/.cache/ms-playwright` | `cache-key-playwright` |
| `tms-test-env.yml` | trạng thái `.tms-test-env/envs/<envId>` | `tms-test-env-state-<envId>-<hash>` + `restore-keys` |
| `ci.yml` + mọi job Node | `web/node_modules`, `~/.npm`, browser | đầu ra `fingerprint` của `.github/actions/tms-node-setup` |
| Mọi nơi trước khi dùng lại `node_modules` | — | `cli.mjs verify-deps --expect-key <khóa>` (marker + `.package-lock.json` + `npm ls --depth=0`) |

Nhờ đó lần chạy thứ hai của cùng một commit (hoặc PR không đổi lockfile) khôi
phục nguyên `node_modules` thay vì `npm ci`, và `bootstrap --assert-reuse` xác
nhận điều đó thay vì tin vào suy đoán.

Quy tắc an toàn:

1. Khóa hẹp: đổi migration **không** làm mất cache dependency; đổi mã nguồn web
   **không** làm mất cache database. Nhờ vậy tái sử dụng được nhiều hơn nhưng
   không dùng lại phần đã sai.
2. Khóa đổi ở đâu thì chỉ phần đó cài/dựng lại.
3. Marker `web/node_modules/.tms-node-modules-key` ghi khóa thật sự đã cài. Việc
   kiểm tra nằm ở **một chỗ duy nhất**: `.github/scripts/test-env/lib/installed-tree.mjs`
   qua lệnh `cli.mjs verify-deps` (marker khớp khóa + có
   `node_modules/.package-lock.json` + `npm ls --depth=0` sạch). Cả `bootstrap`
   lẫn `.github/actions/tms-node-setup` đều gọi đúng lệnh này — không có bản sao
   logic thứ hai để lệch nhau. Không đạt → xoá cây hỏng rồi cài sạch.
4. Cache không phải nguồn chân lý: kết quả test không được cache; mất cache chỉ
   làm chậm, không làm sai.
5. Cache cũ tự bị GitHub loại khi quá hạn/quá dung lượng, và mọi khóa đổi khi
   tăng `FINGERPRINT_VERSION` trong `.github/scripts/test-env/lib/fingerprint.mjs`.

---

## 7. Cô lập dữ liệu

Mỗi mã môi trường có:

- **docker project riêng**: `project_id = tms_test_<env-id>` → container, network,
  volume riêng. `supabase db reset` trong môi trường A không chạm môi trường B.
- **dải cổng riêng** (xem mục 3) → hai lần chạy song song không tranh cổng
  API/DB/Studio/preview.
- **workdir riêng** `.tms-test-env/envs/<id>/supabase/` chứa `config.toml` sinh
  riêng; `migrations/`, `functions/`, `tests/`, `seed.sql` là liên kết tới repo
  (đặt `TMS_TEST_ENV_WORKDIR_MODE=copy` nếu hệ thống không hỗ trợ symlink).
- **thư mục log/báo cáo riêng** để truy vết theo PR.
- **khóa file riêng** trong `.tms-test-env/locks/`: `<ten>.lock/owner.json` (pid,
  host, thời điểm). Ba khóa: `deps-<id>` (cài/xác minh dependency — **kể cả nhánh
  tái sử dụng**, vì nếu tiến trình khác đang `npm ci` thì cây dependency đang bị
  ghi dở), `browsers-<id>`, `env-<id>` (start/reset/stop và các tầng test cần
  database). Hai tiến trình cùng môi trường → chặn; khác môi trường → vẫn song
  song. Khóa của tiến trình đã chết tự được thu hồi sau TTL 45 phút (có cảnh báo,
  không im lặng).
- **concurrency ở GitHub Actions**: `tms-test-env-<pr|ref>`; PR mới huỷ lần chạy
  cũ của chính nó, không huỷ môi trường của PR khác.

Không có dữ liệu Production, không có secret Production trong bất kỳ bước nào;
`tms-test-env.yml` không dùng `secrets.` (có kiểm thử ràng buộc).

---

## 8. Reset dữ liệu

```bash
node .github/scripts/test-env/cli.mjs reset      # db reset + migration + seed + trigger CI + health
```

Trình tự thực tế: `supabase db reset` trong **workdir của môi trường** → áp dụng
`.github/scripts/test-env/sql/ci-bootstrap-allowlist.sql` (để fixture pgTAP/E2E
tạo được Super Admin đầu tiên) → health check lại Auth/DB.

`start` cũng áp trigger đó ngay sau khi stack sẵn sàng (giống bước tương ứng trong
`ci.yml`), nên `test --tier db` và `test --tier e2e` có đúng fixture. Thiếu `psql`
thì bước này được báo `SKIP`, và pgTAP/E2E sẽ đỏ với lỗi rõ ràng thay vì xanh giả.

Chốt an toàn:

- `reset` từ chối chạy nếu chưa có stack của chính môi trường đó.
- `reset` đi qua `assertLocalOnly`: bất kỳ biến nào trỏ ra ngoài máy (Supabase
  thật, pooler, project ref Production) đều bị chặn **trước khi** xoá gì.
- File SQL bootstrap ghi rõ chỉ dùng cho database cục bộ; `ci.yml` dùng đúng tệp
  đó thay vì chép SQL hai lần.

Xoá hẳn môi trường (khi cần dựng lại từ đầu):

```bash
node .github/scripts/test-env/cli.mjs stop --purge
```

---

## 9. Bảo vệ Production

| Cơ chế | Ở đâu | Hành vi |
| --- | --- | --- |
| Danh sách project ref Production | `.github/scripts/test-env/production-refs.json` + `TMS_PRODUCTION_PROJECT_REFS` | nhận diện ref kể cả khi nó nằm lẫn trong một URL/chuỗi của các biến đích (danh sách `TARGET_ENV_VARS`) |
| Chặn đích ngoài máy | `assertLocalOnly` trong `lib/guard.mjs` | chặn `start`, `reset`, `test --tier db/e2e`; fail-closed khi không xác định được host |
| Chặn lệnh thao tác dự án thật | `assertSafeCommand` | từ chối `supabase link`, `db push`, `db pull`, `db remote`, `functions deploy`, `projects`, `secrets` |
| Không secret trong workflow test | `tms-test-env.yml` | kiểm thử tự động: không có `secrets.` |
| Migration chỉ kiểm thử cục bộ | `supabase test db` trong workdir riêng | không có bước đẩy migration lên dự án thật trong môi trường test |
| Job triển khai không dùng cache | `ci.yml` | deploy/preview cài sạch dependency, không phụ thuộc cache |

`doctor` in ra ngay các biến đang trỏ ra ngoài máy — chạy trước khi làm bất cứ
việc gì trên máy có cấu hình Production.

Phạm vi quét là `TARGET_ENV_VARS` (`SUPABASE_URL`, `SUPABASE_DB_URL`,
`DATABASE_URL`, `PGHOST`, `PGHOSTADDR`, `VITE_SUPABASE_URL`, `SUPABASE_REST_URL`,
`TMS_TEST_DB`, `DB_URL`, `SUPABASE_PROJECT_REF`, `SUPABASE_PROJECT_ID`) — đúng
những biến mà Supabase CLI/psql/Playwright dùng để chọn đích. Biến không nằm trong
danh sách này không thể đổi đích ghi dữ liệu, nên không bị chặn (tránh chặn nhầm
máy có cấu hình Production cho việc khác).

---

## 10. Xử lý lỗi và phục hồi

| Tình huống | Dấu hiệu | Cách xử lý |
| --- | --- | --- |
| pgTAP đỏ ở `99_bao_mat` ("chính sách RLS mở cho anon / public") | `want: {}` · `have: <tên policy>` | migration mới tạo policy cho `anon`/`public`; sửa policy (chỉ `authenticated`) hoặc nới quy tắc — **không** sửa môi trường để che |
| Cache dependency hỏng | `Cache node_modules trúng khóa nhưng nội dung không hợp lệ` / `node_modules không dùng được: marker lệch khóa|npm ls --depth=0 lỗi` | xoá cây hỏng → `npm ci` lại → ghi marker mới |
| Trạng thái môi trường hỏng | `state.json` không đọc được | coi như trạng thái rỗng → cài/dựng lại (không báo xanh giả) |
| Stack treo | `health` FAIL `supabase-api`/`supabase-db` | `start --force` khởi động lại sạch (có thử lại 3 lần) |
| Khóa của tiến trình chết | `Đã thu hồi khóa cũ của tiến trình đã chết` | tự thu hồi sau TTL, không cần can thiệp tay |
| Cổng bị chiếm | `Không còn dải cổng trống...` | tự nhảy dải kế tiếp; nếu hết, đổi mã môi trường |
| Thiếu công cụ (docker/deno/psql) | `SKIP ... không có ... trong PATH` | chỉ đỏ khi `--require` khai báo bắt buộc |
| Test thất bại | `report.json` + log theo bước | xem log trong `.tms-test-env/envs/<id>/logs/`, artifact `test-env-<id>` |
| Workflow không nạp được | `invalid workflow file` | đã sửa 2 workflow bị gộp dòng; `ci-workflow-syntax.yml` kiểm tra lại mọi YAML |

Kịch bản phục hồi được kiểm thử tự động: job `recovery` trong
`.github/workflows/tms-test-env.yml` cố tình làm hỏng `state.json` và marker cache,
rồi **yêu cầu** bootstrap phải cài sạch lại — nếu nó báo "REUSE" thì job đỏ.

Xem báo cáo môi trường:

```bash
node .github/scripts/test-env/cli.mjs status --json
cat .tms-test-env/envs/local/reports/health.json
```

---

## 11. Bảo trì

- **Thêm bước môi trường mới**: thêm lệnh trong `cli.mjs` + kiểm thử trong
  `.github/scripts/test-env/` + một dòng trong tài liệu này (kiểm thử hợp đồng
  bắt buộc tài liệu và CLI khớp nhau).
- **Đổi cách tính khóa cache**: tăng `FINGERPRINT_VERSION` để mọi khóa cũ mất
  hiệu lực một lần, tránh tái sử dụng sai.
- **Mã môi trường từ tên nhánh**: `node .github/scripts/test-env/cli.mjs env-id --env-id "<tên>"`
  in ra mã đã chuẩn hóa (bỏ `/`, viết thường) — workflow dùng chính lệnh này để
  matrix, cache key và artifact trỏ về cùng một thư mục trạng thái.
- **Supabase CLI đổi tên dịch vụ**: cập nhật `SECTION_PORT_KEYS` (ví dụ CLI 3.x
  thay `inbucket` bằng `local_smtp`; phát `[inbucket]` sẽ làm `supabase start` dừng).
- **Thêm dịch vụ Supabase có cổng**: thêm slot trong `SERVICE_SLOTS`
  (`.github/scripts/test-env/lib/ports.mjs`) và `SECTION_PORT_KEYS`
  (`lib/supabase-config.mjs`) — không sửa `sed` ở bất kỳ workflow nào.
- **Thêm project Production mới**: thêm ref vào `production-refs.json`.
- **Kiểm thử bộ công cụ**: `node --test .github/scripts/test-env/*.test.mjs`
  (chạy trong `ci.yml`, `ci-workflow-syntax.yml` và `tms-test-env.yml`). Đo độ
  phủ: `node --test --experimental-test-coverage .github/scripts/test-env/*.test.mjs`.
- **Xác minh dependency**: `node .github/scripts/test-env/cli.mjs verify-deps`
  (thêm `--expect-key <khóa>` khi cần kiểm tra đúng khóa cụ thể). Đây là chỗ duy
  nhất quyết định "node_modules còn dùng được"; đừng viết lại logic này ở YAML.
- **Smoke test Preview**: `.github/scripts/verify-pages-preview.sh` dùng cho cả hai
  cổng; thêm cổng mới thì thêm một lời gọi, không viết vòng lặp curl riêng.
- **Quét khóa bí mật**: `node --test .github/scripts/test-env/secret-scan.test.mjs` (cùng bộ quét
  với bước "Không để lộ khóa bí mật" trong `ci.yml`). Tài liệu cũng bị quét — đừng viết nguyên văn
  một chuỗi kết nối có mật khẩu.
- **Chẩn đoán khi đỏ**: `util.pickFailureLines` chọn dòng `not ok`/kết luận TAP trước khi
  in chú thích — đừng quay lại kiểu "in đuôi log", vì `supabase test db` in NOTICE sau cùng.
- **Spec E2E**: `list-module-e2e.mjs` nhận cả danh sách tệp đã đổi, nên spec thuộc phạm vi
  dùng chung vẫn chạy khi chính mã nó kiểm thử thay đổi. `ci.yml` tính danh sách này một lần ở
  job `changes` (`e2e_specs`) rồi job E2E dùng lại — đừng tính lần thứ hai ở nơi khác.
- **Unit test giao diện**: `web/package.json` dùng mẫu `tests/unit/*.test.ts`
  (không liệt kê từng tệp) để tệp mới tự được chạy; kiểm thử hợp đồng chặn việc
  quay lại danh sách cứng.
- **Dọn dẹp máy**: `cli.mjs stop --purge`; cache CI tự hết hạn theo `retention-days`.
- Không sửa `supabase/config.toml` bằng `sed` trong workflow; dùng
  `cli.mjs config`.

---

## 12. Số liệu đo

Đo trên chính repo này (sandbox Ubuntu, Node 22.22.3, đĩa cục bộ, cache npm đã ấm;
runner GitHub chậm hơn ở bước `npm ci`). Ngày đo: 2026-12-29.

| Bước | Lần đầu | Lần tái sử dụng | Ghi chú |
| --- | --- | --- | --- |
| `bootstrap` (dependency) | **5.9s** (`npm ci` 144 gói) | **0.45s** (bỏ qua cài, `reuse · fingerprint-match`) | cùng commit, cùng lockfile |
| `cli.mjs verify-deps` | — | **0.45s** | marker + `.package-lock.json` + `npm ls --depth=0` |
| `test --tier unit` | **8.0s** (408 test) | 8.0s | kết quả test không bao giờ tái sử dụng |
| Kiểm thử bộ công cụ | **6.9s** (130 test) | 6.9s | chạy mỗi lần `.github/**` đổi |
| `health` | 0.1s (14 check) | — | fail-closed khi `--expect-stack` mà chưa `start` |
| Smoke test Preview | 0.3s (6 test, HTTP server cục bộ) | — | không phụ thuộc mạng |
| Kiểm tra YAML toàn bộ | **21 tệp hợp lệ** (20 workflow + 1 action) | — | trước khi sửa: 2 workflow không nạp được |

Độ phủ kiểm thử của bộ công cụ (`--experimental-test-coverage`): các module trong
`.github/scripts/test-env/lib/` đạt **85–99% dòng** (thấp nhất `state.mjs` 78%),
nhánh 65–95%, hàm 80–100%. `cli.mjs` có độ phủ "trong tiến trình" thấp (~33%) vì
được kiểm bằng cách chạy thật như tiến trình con (bootstrap/health/status/test),
không phải bằng import — đó là cách duy nhất chứng minh hành vi thật.

Số liệu CI (GitHub Actions, cùng phạm vi thay đổi `.github/**` + `supabase/config.toml`):

| Chỉ số | Trước (main, `ci.yml` cũ) | Sau (nhánh môi trường) |
| --- | --- | --- |
| Job `Shared dependency regression` | 121–142s | 143s (kèm thêm 130 test công cụ) |
| Toàn bộ run CI | 193–215s | 211–220s |
| Số job trong `ci.yml` | 24 | **23** (gộp job trùng) |
| `npm ci` trong job kiểm thử | 8 chỗ | còn 5 chỗ, đều thuộc job deploy/preview (cài sạch có chủ đích) |
| Lần chạy lại cùng commit (job môi trường) | 141s / 155s | **140s / 138s** |
| Bước `npm ci (web)` khi cache trúng | luôn chạy | `SKIPPED · reuse · fingerprint-match` |

Kết luận trung thực: thời gian job **không giảm rõ rệt** vì job đó còn chạy thêm bộ
kiểm thử công cụ; phần tiết kiệm nằm ở (a) job không chạy khi phạm vi không đổi
(14/23 job bỏ hợp lệ), (b) `npm ci` được thay bằng khôi phục cache + `verify-deps`,
(c) môi trường Supabase được dựng một lần cho nhiều bước thay vì mỗi job tự dựng.

## 13. Giới hạn đã biết

- Health check không thăm dò Edge Function runtime: `supabase functions serve`
  chỉ chạy trong nhánh `auth_e2e` của `ci.yml`; thêm probe sẽ làm chậm mọi PR.
- `tms-test-env.yml` chạy Supabase local (Docker) nên chỉ bật cho thay đổi công cụ
  môi trường, theo lịch và theo yêu cầu — không chạy mặc định cho mọi PR để
  không tăng thời gian CI.
- Cache `web/node_modules` (~283 MB) chỉ dùng cho job kiểm thử; job triển khai
  luôn cài sạch để bản phát hành không phụ thuộc cache.
- Smoke test Preview cần secret `CLOUDFLARE_API_TOKEN` (chỉ job Preview dùng). Nếu
  domain Preview bị Cloudflare Access bảo vệ, script báo `::notice::` và không đòi
  HTML công khai — bảo vệ được giữ nguyên, nhưng nghĩa là nội dung HTML không được
  kiểm tra tự động trong trường hợp đó.
- Một số nhánh IO chưa có test đơn vị: `npm ls` thật trong `installed-tree.mjs`,
  `isPortFree` mở socket thật. Chúng được kiểm bằng chạy thật trên CI (job môi
  trường) chứ không phải unit test; danh sách này nằm trong báo cáo độ phủ.

### Kiểm tra kiểu bộ kiểm thử giao diện

`tsconfig.json` của `web` chỉ `include` `src`, nên lỗi kiểu trong `web/e2e/**` (ví dụ
dùng một hàm chưa import) trước đây chỉ xuất hiện khi job E2E chạy xong sau ~10 phút.
Nay có cấu hình riêng:

```bash
cd web && npm run typecheck:e2e   # tsc --noEmit -p e2e
```

CI chạy lệnh này ngay trước bước «Chạy kiểm thử giao diện theo spec module» để lỗi
loại này đỏ trong vài giây.

Tiện ích dùng chung của spec nằm ở `web/e2e/helpers.ts`: `mtabButton`/`mtabLabels`
(chọn tab dưới đáy theo **span nhãn** — icon ligature cũng là chữ nằm trong nút) và
`expectColor`/`expectColorValue` (so màu theo kênh, chấp nhận cả `rgb(…)` và
`color(srgb …)`).

