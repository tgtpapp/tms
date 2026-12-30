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
                       │  config · start · health · test · reset ·    │
                       │  stop · status                               │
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
| Kết quả test | **không bao giờ** tái sử dụng cho cổng bắt buộc | luôn chạy lại theo phạm vi |

Câu cuối là cố ý: môi trường được tái sử dụng, **kết quả xanh thì không**. Nếu mã
nguồn, lockfile, cấu hình, migration hoặc dữ liệu test đổi thì test phải chạy lại.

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

Nhờ đó lần chạy thứ hai của cùng một commit (hoặc PR không đổi lockfile) khôi
phục nguyên `node_modules` thay vì `npm ci`, và `bootstrap --assert-reuse` xác
nhận điều đó thay vì tin vào suy đoán.

Quy tắc an toàn:

1. Khóa hẹp: đổi migration **không** làm mất cache dependency; đổi mã nguồn web
   **không** làm mất cache database. Nhờ vậy tái sử dụng được nhiều hơn nhưng
   không dùng lại phần đã sai.
2. Khóa đổi ở đâu thì chỉ phần đó cài/dựng lại.
3. Marker `web/node_modules/.tms-node-modules-key` ghi khóa thật sự đã cài; khôi
   phục cache mà marker lệch hoặc `npm ls --depth=0` lỗi → **cài sạch**, không
   bao giờ "tin" cache mù.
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
- **khóa file riêng** `.tms-test-env/locks/env-<id>.lock`: hai tiến trình cùng
  môi trường bị chặn; khác môi trường vẫn song song. Khóa của tiến trình đã chết
  tự được thu hồi sau TTL 45 phút (có cảnh báo, không im lặng).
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
| Danh sách project ref Production | `.github/scripts/test-env/production-refs.json` + `TMS_PRODUCTION_PROJECT_REFS` | nhận diện cả khi ref nằm trong bất kỳ biến nào |
| Chặn đích ngoài máy | `assertLocalOnly` trong `lib/guard.mjs` | chặn `start`, `reset`, `test --tier db/e2e`; fail-closed khi không xác định được host |
| Chặn lệnh thao tác dự án thật | `assertSafeCommand` | từ chối `supabase link`, `db push`, `db pull`, `db remote`, `functions deploy`, `projects`, `secrets` |
| Không secret trong workflow test | `tms-test-env.yml` | kiểm thử tự động: không có `secrets.` |
| Migration chỉ kiểm thử cục bộ | `supabase test db` trong workdir riêng | không có bước đẩy migration lên dự án thật trong môi trường test |
| Job triển khai không dùng cache | `ci.yml` | deploy/preview cài sạch dependency, không phụ thuộc cache |

`doctor` in ra ngay các biến đang trỏ ra ngoài máy — chạy trước khi làm bất cứ
việc gì trên máy có cấu hình Production.

---

## 10. Xử lý lỗi và phục hồi

| Tình huống | Dấu hiệu | Cách xử lý |
| --- | --- | --- |
| Cache dependency hỏng | `Cache node_modules trúng khóa nhưng nội dung không hợp lệ` | tự động `npm ci` lại + ghi marker mới |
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
  (chạy trong `ci.yml`, `ci-workflow-syntax.yml` và `tms-test-env.yml`).
- **Dọn dẹp máy**: `cli.mjs stop --purge`; cache CI tự hết hạn theo `retention-days`.
- Không sửa `supabase/config.toml` bằng `sed` trong workflow; dùng
  `cli.mjs config`.

---

## 12. Số liệu đo

Đo trên chính repo này (sandbox Ubuntu, Node 22.22.3; mạng registry nhanh nên
`npm ci` nhanh hơn runner GitHub — số trên CI lấy từ log của workflow):

| Bước | Lần đầu | Lần tái sử dụng | Ghi chú |
| --- | --- | --- | --- |
| `bootstrap` (dependency) | 3.2s (`npm ci` 144 gói) | **0.08s** (bỏ qua, `fingerprint-match`) | cùng commit, cùng lockfile |
| `test --tier unit` | 6.5s (toàn bộ unit test) | 6.5s | kết quả test không bao giờ tái sử dụng |
| Kiểm thử bộ công cụ | 0.9s (65 test) | 0.9s | chạy trong mọi PR đổi `.github/**` |
| Kiểm tra YAML toàn bộ workflow | 20/20 hợp lệ | — | trước khi sửa: 18/20 (2 workflow không nạp được) |

Số job được bỏ qua hợp lệ / thực sự chạy của từng PR nằm trong log job
`Xác định phạm vi thay đổi để chọn đường triển khai` và trong `plan` của
`tms-test-env.yml`; không lưu kết quả xanh vào cache.

---

## 13. Giới hạn đã biết

- Health check không thăm dò Edge Function runtime: `supabase functions serve`
  chỉ chạy trong nhánh `auth_e2e` của `ci.yml`; thêm probe sẽ làm chậm mọi PR.
- `tms-test-env.yml` chạy Supabase local (Docker) nên chỉ bật cho thay đổi công cụ
  môi trường, theo lịch và theo yêu cầu — không chạy mặc định cho mọi PR để
  không tăng thời gian CI.
- Cache `web/node_modules` (~283 MB) chỉ dùng cho job kiểm thử; job triển khai
  luôn cài sạch để bản phát hành không phụ thuộc cache.


---

## 10. Áp dụng bộ quy tắc dự án bắt buộc

Mọi lệnh vận hành của CLI môi trường (ngoại trừ `help`) phải nạp và xác thực
đầy đủ các nguồn quy tắc chuẩn trước khi thực thi:

- `CLAUDE.md`: quyền chỉ đạo, quy tắc nghiệp vụ, bảo mật, module, kiểm thử,
  CI/CD, root-cause, triển khai và giám sát.
- `AGENTS.md`: thứ tự đọc bắt buộc và quy tắc điều phối agent.
- `docs/MODULE-REGISTRY.md`: ownership và phạm vi M01–M10.
- `docs/rules/TMS-DOC-BASELINE-01.md`: quy tắc văn bản/chứng từ có điều kiện
  cho tác vụ thuộc M06.
- Tài liệu này: hợp đồng tái sử dụng, cache, cách ly, reset và bảo vệ Production.

Bộ kiểm tra nằm tại `.github/scripts/test-env/lib/policy.mjs`. Nếu thiếu tài liệu,
tài liệu rỗng, thiếu mục bắt buộc hoặc danh mục module không đầy đủ, CLI phải
**fail-closed** trước khi bootstrap/start/test/reset/stop hay lập kế hoạch.

Dấu vân tay `policy` được đưa vào fingerprint của môi trường. Mọi thay đổi quy
tắc sẽ được ghi nhận trong kế hoạch và báo cáo; không được coi một môi trường
đang dùng là đã kiểm tra theo bộ quy tắc mới nếu policy fingerprint chưa được
đọc lại. `doctor` hiển thị phiên bản, fingerprint, số module TMS/Super Admin
và các miền quy tắc đang áp dụng.

Các miền quy tắc được gắn vào môi trường gồm:

1. Quyền chủ đầu tư và thứ tự ưu tiên chỉ đạo.
2. Ownership, phạm vi module và ranh giới TMS tenant / Super Admin.
3. Multi-tenant, RLS/RBAC, Auth, secrets và quyền truy cập.
4. Tính toàn vẹn vé, ghế, tiền, idempotency và sổ cái.
5. Tái sử dụng cache/toolchain/service nhưng cô lập dữ liệu theo môi trường.
6. Production guard, migration, backup/rollback và chống thao tác phá hủy.
7. Root-cause, fail-fast, kiểm thử theo phạm vi và bảo toàn kết quả PASS còn hợp lệ.
8. SV1/SV2 version parity, replication, fencing, drift và failover.
9. Deploy đúng ứng dụng, smoke test và giám sát hậu triển khai.
10. Self-Healing/AI worker: giới hạn phạm vi, quyền, quota, vòng lặp và emergency stop.

**Giới hạn quan trọng:** policy preflight xác nhận nguồn quy tắc hiện diện, đầy đủ
và gắn fingerprint vào môi trường; nó không tự chứng minh mọi điều khoản đã được
tự động hóa thành assertion. Các guard chuyên biệt hiện có (đặc biệt Production
write guard, cách ly Supabase, health check và test scope) tiếp tục là cơ chế thực
thi. Quy tắc nào chưa có guard tự động phải được đánh dấu là kiểm tra thủ công/
NOT RUN, không được báo PASS giả.


---

### 14.1. Cổng đọc quy tắc và nghiệm thu TEST

Trước khi agent/worker bắt đầu xử lý task, phải đọc đầy đủ theo thứ tự `CLAUDE.md`,
`AGENTS.md`, `docs/MODULE-REGISTRY.md` + hướng dẫn module, rồi tài liệu này và
test/acceptance criteria trực tiếp. M06 đọc thêm baseline văn bản/chứng từ.
Ghi lại read-set, app/module scope và tier dự kiến trước source edit đầu tiên.
Thiếu file/không đọc được toàn văn/xung đột quy tắc thì BLOCKED; không tiếp tục
bằng giả định hoặc kiến thức từ phiên cũ.

Sau mỗi patch, dùng môi trường TEST cô lập cho tier phù hợp. Các lệnh nhanh như
`git diff --check`, typecheck hoặc build chỉ là preflight. Trên repair branch,
worker phải đợi CI chạy trên chính SHA của patch; chỉ CI success mới là bằng
chứng hoàn tất cổng kiểm thử. Nếu CI fail, đọc log của đúng run/SHA, sửa nguyên
nhân và lặp lại; không chạy lại các bước PASS còn hợp lệ. Nếu CI không khởi chạy,
không có kết quả hoặc timeout, trạng thái là BLOCKED/NOT RUN.

`tms-test-env.yml` là workflow xác nhận công cụ/môi trường dùng chung; nó không
thay thế `ci.yml`. `ci.yml` là cổng nghiệm thu chính thức cho PR/main và phải
chạy các test module/shared scope được classifier chọn. Khi dùng CLI cục bộ,
chạy `doctor` trước, sau đó `status/plan`, `bootstrap`, `start/health` nếu
tier cần database/browser, rồi `test --tier <tier>`; lưu report/log và không
dùng Production credentials hoặc dữ liệu Production.

## 14.2. Không ngắt quãng và khôi phục công việc

- Khi task đã rõ, agent phải tiếp tục toàn bộ chu trình sửa–kiểm thử–xác minh; không dừng sau một thao tác nhỏ để gửi báo cáo tiến độ hoặc chờ người dùng nhắc tiếp.
- Không hỏi lại có tiếp tục không đối với bước kỹ thuật thông thường trong phạm vi. Chỉ báo cáo khi hoàn tất, gặp blocker khách quan, cần phê duyệt an toàn bắt buộc hoặc chạm giới hạn vận hành thực tế.
- Khi CI/test đang chờ, tiếp tục các việc độc lập an toàn; khi thất bại, đọc log đúng SHA, sửa root cause và chạy lại kiểm tra bị ảnh hưởng. FAIL còn sửa được không phải điều kiện kết thúc.
- Trước khi timeout/quota/gián đoạn, lưu checkpoint gồm task ID, scope, read-set, branch/SHA, file đã sửa, giả thuyết đã thử, log/test/CI, bước hiện tại và bước tiếp theo. Khi resume phải tiếp tục từ checkpoint, không làm lại mù hoặc tạo task trùng.
- Chỉ kết thúc ở PASS có bằng chứng, BLOCKED có bằng chứng, ranh giới xác nhận an toàn bắt buộc hoặc giới hạn tài nguyên thực tế. Không được báo PASS giả.
- Giới hạn ChatGPT/API/GitHub Actions không thể bị vô hiệu hóa bằng tài liệu repo. Không được tuyên bố chạy nền sau khi lượt ChatGPT đã kết thúc; muốn tự chạy tiếp phải có worker/scheduler bền vững được triển khai và cấp quyền.
- Worker TMS phải có task state bền vững, resume, retry/backoff, deduplication, loop detection và emergency stop. Retry có giới hạn cấu hình; chạm giới hạn thì checkpoint và báo đúng trạng thái.

## 14. Vòng lặp sửa lỗi A→Z — bắt buộc

Đây là quy trình sửa lỗi chuẩn của TMS, áp dụng cho người vận hành, OpenCode, AI worker và Self-Healing. **Không được dừng ở việc chỉ liệt kê lỗi.**

### Chu trình bắt buộc

1. **SCAN A→Z:** quét toàn bộ file, luồng, tiêu chí nghiệm thu và test thuộc module được giao; đối chiếu CLAUDE.md, AGENTS.md, MODULE-REGISTRY.md.
2. **CLASSIFY:** phân loại lỗi theo module sở hữu, mức độ (Critical/High/Medium/Low), lớp (UI/API/DB/RLS/Auth/logic/build/runtime/security) và dependency.
3. **ROOT CAUSE:** tái hiện lỗi, thu thập log/bằng chứng, truy nguyên nguyên nhân gốc. Không sửa triệu chứng, không phỏng đoán.
4. **FIX:** sửa nguyên nhân gốc trong đúng module/ownership; sửa nhỏ nhất đủ triệt để; không đổi nghiệp vụ hoặc mở rộng phạm vi khi chưa được duyệt.
5. **RETEST A→Z:** chạy lại toàn bộ bộ test bắt buộc của module sau sửa, không chỉ chạy riêng test vừa đỏ. Chạy thêm test module phụ thuộc/shared khi có ảnh hưởng.
6. **VERIFY:** kiểm tra hồi quy, tenant isolation, RLS/RBAC, quyền, dữ liệu, build, responsive và E2E tương ứng với acceptance criteria của module.
7. **EVIDENCE:** ghi từng tiêu chí là PASS / FAIL / NOT RUN, kèm lệnh, log, commit, phạm vi và lý do. SKIP/NOT RUN không được quy đổi thành PASS.
8. **ITERATE:** nếu còn FAIL hoặc lỗi mới xuất hiện, quay lại CLASSIFY → ROOT CAUSE → FIX → RETEST. Lặp cho tới PASS hoặc BLOCKED có bằng chứng.

### Quy tắc điều phối vòng lặp

- Mặc định một worker và một repair branch chỉ phụ trách **một module**. Chỉ gộp 2–3 module khi có dependency kỹ thuật chứng minh được; trên 3 module phải có chủ đầu tư phê duyệt trước.
- Xử lý module tuần tự: module chưa PASS thì không tuyên bố hoàn tất module đó hoặc chuyển sang nghiệm thu module kế tiếp trong cùng chuỗi.
- **KHÓA PASS — BẮT BUỘC:** phần đã sửa và kiểm thử PASS được xem là phạm vi đã đóng. Các vòng lặp sau không được tự ý sửa lại, viết lại, refactor, tối ưu hóa hoặc thay đổi hành vi của phần đó. Phải giữ nguyên code và kết quả PASS đã có.
- **Chỉ được mở khóa PASS khi có căn cứ:** (a) tái hiện được lỗi mới trong chính phần đó; (b) có bằng chứng kết quả PASS trước không còn hợp lệ; hoặc (c) một thay đổi khác ảnh hưởng trực tiếp đến phần đó. Không được mở khóa chỉ vì muốn làm đẹp code, đổi kiến trúc hoặc tối ưu không nằm trong yêu cầu.
- Khi mở khóa, bắt buộc ghi rõ lý do, bằng chứng, commit/thay đổi gây ảnh hưởng, phạm vi mở khóa và bộ test cần chạy lại. Chỉ mở đúng phần bị ảnh hưởng; các phần PASS độc lập còn lại tiếp tục được bảo toàn.
- Giữ kết quả PASS trước đó nếu code, dữ liệu, cấu hình, dependency và phạm vi liên quan không thay đổi. Nếu một trong các yếu tố này thay đổi thì chạy lại đúng các kiểm tra bị ảnh hưởng; không chạy lại vô ích toàn bộ phần không đổi.
- Không bỏ test, disable assertion, nới tiêu chí, che lỗi, sửa snapshot để hợp thức hóa lỗi, hoặc báo PASS khi không có bằng chứng.
- Không tự mở PR mới nếu chưa được chủ đầu tư cho phép. Tuân theo luồng cập nhật main đã được chủ đầu tư phê duyệt; mỗi thay đổi phải có commit và kiểm thử.
- Nếu thiếu quyền, secret, dữ liệu, dịch vụ, quyết định nghiệp vụ hoặc phê duyệt: đánh dấu **BLOCKED**, chỉ rõ blocker và người/quyền cần có; không giả lập, không tự vượt rào bảo mật.
- **Không deploy Production** khi còn tiêu chí bắt buộc FAIL/NOT RUN hoặc chưa có phê duyệt triển khai rõ ràng. Sau khi được phép deploy, phải smoke test và xác minh hậu triển khai; nếu lỗi thì dừng/rollback theo quy trình được duyệt.

### Điều kiện kết thúc

- **PASS:** toàn bộ tiêu chí bắt buộc của phạm vi có bằng chứng đạt; không còn lỗi chưa xử lý; hồi quy bắt buộc đạt.
- **BLOCKED:** đã làm hết phần được phép nhưng còn phụ thuộc ngoài quyền truy cập; báo rõ bằng chứng, blocker, quyền/phê duyệt còn thiếu và bước tiếp theo.
- **FAIL:** còn lỗi có thể sửa trong phạm vi được cấp; phải tiếp tục vòng lặp.

Hợp đồng máy đọc được nằm tại .github/scripts/test-env/lib/policy.mjs (REPAIR_LOOP). doctor phải hiển thị chu trình và quy tắc; kiểm thử policy phải thất bại nếu hợp đồng hoặc tài liệu vòng lặp bị thiếu.
