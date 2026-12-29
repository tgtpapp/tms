# BÁO CÁO NGHIỆM THU BẢO VỆ AN NINH TMS — A→Z

- **Ngày:** 2026-12-29 (giờ Việt Nam)
- **Phạm vi:** Kiểm tra, sửa, kiểm thử và hoàn thiện cơ chế bảo vệ nhanh TMS theo lệnh của chủ đầu tư (A–E + cổng chặn triển khai).
- **Nhánh làm việc:** `arena/fc1bf6a8-tms` (bám `main` @ `b63541a4`). Không tạo PR. Không đổi branch protection. Không sửa Auth/hạ tầng Production ngoài phạm vi.
- **Tổng kết nhanh:** 45 hạng mục kiểm tra · 41 PASS (trong đó 5 hạng mục được sửa/bổ sung trong đợt này rồi mới PASS) · 1 FAIL đang xử lý (backup đêm E2) · 3 BLOCKED (C7-runtime, E5, G6) — không che giấu, ghi rõ căn cứ bên dưới.

---

## 1. A — Kiểm soát thay đổi code

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| A1 | Đọc CLAUDE.md (633 dòng), AGENTS.md, MODULE-REGISTRY.md, MODULE-OWNERSHIP-MAP.md, `.github/module-ownership.json` | PASS | Đã đọc toàn bộ trước khi sửa |
| A2 | Diff từng file của đợt sửa này | PASS | 9 file, 100% thuộc scope `shared-ci`; `classify-module-scope.mjs` trả `unknown=false`, `unmatched=[]` |
| A3 | Ma trận ownership 21 module không suy rộng sai scope | PASS | `classify-module-scope.test.mjs` 87/87 PASS; matrix validate exit 0 |
| A4 | Quét mã lạ/obfuscation/eval/curl-bash/base64 | PASS | Chỉ `eval "$(supabase status -o env)"` ở 2 workflow dựng Supabase local (đầu ra CLI cục bộ, an toàn); không có chuỗi mã hóa khả nghi |
| A5 | Ghi nhận commit, người sửa, thời điểm | PASS | 2 commit: `eb6cd101` (gate + test + lockfile) và commit đợt 2 (backup alert + drift monitor), tác giả làm việc trên nhánh arena, không đụng `main` |

## 2. B — Phòng chống mã độc và cửa hậu

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| B1 | Secret toàn kho 1.062 file (private key, AWS/GitHub/Slack/Stripe/Google/Supabase, JWT, DB URL có mật khẩu) | PASS | `git grep` + `security-full-scan.mjs`: 0 phát hiện; các `AIza…FakeKey…` chỉ nằm trong file test (cho phép theo đường dẫn) |
| B2 | Tệp `.env` thật trong kho | PASS | Chỉ `.env.example`, `.env.production`, `.env.admin` — 100% biến `VITE_*` công khai; khóa Supabase là dạng `sb_publishable_*` (thiết kế công khai) |
| B3 | Private key / PEM trong kho | PASS | 0 file |
| B4 | Dependency npm (19 trực tiếp, 206 trong lockfile) | PASS | Toàn bộ tên miền chuẩn (react, vite, supabase-js, pdfjs…); `npm audit --omit=dev --audit-level=critical`: 0 lỗ hổng |
| B5 | 2 entry lockfile thiếu hash integrity (`lucide-react`, `material-symbols`) | **ĐÃ SỬA** | Đã thêm integrity lấy trực tiếp từ `registry.npmjs.org` (khớp giá trị chính thức); chỉ 4 dòng đổi; `npm ci` chạy lại PASS |
| B6 | Script cài đặt đáng ngờ (postinstall) | PASS | Chỉ `esbuild`, `fsevents` (hợp lệ) |
| B7 | Workflow Actions: `pull_request_target`, `write-all`, chèn mã từ fork | PASS | 0 workflow dùng `pull_request_target`; mọi workflow có `permissions:` tối thiểu; luồng tự-repair giới hạn `head_repository.full_name == github.repository` (chặn fork) |
| B8 | Cổng chặn secret bổ sung: quét TOÀN KHO mỗi lần CI (không chỉ diff) | **ĐÃ THÊM** | `security-full-scan.mjs` chạy trong job `changes` (bước 2, sau quick gate) của `ci.yml` — mọi push/PR/dispatch |
| B9 | Chứng minh gate chặn thật (không chỉ đọc code) | PASS | Tạo commit chứa token giả → quick gate exit 1, full-scan exit 1 (không in giá trị); đã dọn commit thử nghiệm |
| B10 | Hành vi gate + contract chuỗi chặn có regression test | **ĐÃ THÊM** | `security-quick-gate.test.mjs` 7/7 PASS (repo git tạm: chặn secret/PEM/.env, PASS khi sạch, fail-closed exit 2 khi thiếu baseline); `security-gate-contract.test.mjs` 15/15 PASS |
| B11 | XSS ở `dangerouslySetInnerHTML` / innerHTML | PASS | Mọi đường vào đều qua `sanitizeHtml` (DOMParser + allowlist, bỏ script/on*/javascript:, chặn style nguy hiểm); WordEditor paste qua `cleanPaste` → `sanitizeHtml` |
| B12 | Path traversal / upload nguy hiểm (Edge Function `tep`) | PASS | Tên tệp bắt buộc `UUID/loại/tên`, từ chối `..`, prefix phải trùng `tenant_id`, ghi qua user client (RLS), quyền `settings.edit` cho lệnh chuyển kho |

## 3. C — Bảo vệ dữ liệu và phân quyền

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| C1 | RLS trên toàn bộ bảng | PASS | 340 migration, 151 bảng public.* — 100% có `ENABLE ROW LEVEL SECURITY` (full-scan); ngoại lệ duy nhất theo thiết kế: bảng nền tảng `tenants/platform_admins/...` và `app.backup_secret` (đã thu hồi toàn bộ grant) |
| C2 | Policy lấy tenant từ phiên, không từ client | PASS | Chuẩn `app.current_tenant_id()` đọc từ `auth.uid()`; policy storage khóa `foldername[1] = tenant_id` |
| C3 | Grant cho `anon` trên bảng nghiệp vụ | PASS | 0 |
| C4 | Hàm `SECURITY DEFINER` khóa `search_path` | PASS | 100% (0 cảnh báo còn lại sau sửa parser) |
| C5 | Tenant không tự nâng thành Super Admin | PASS | `app.is_platform_admin()` đọc bảng `platform_admins` theo `auth.uid()`; `assign_role` chặn tự gán, chặn vượt quyền (`my_tenant_permissions`), vai trò phải thuộc tenant của người gọi; `admin-users` Edge Function phân quyền qua RPC server-side |
| C6 | Xác thực server-side ở Edge Function `--no-verify-jwt` | PASS | Mọi hàm kiểm tra lại Bearer → user client (RLS áp dụng) → RPC quyền; không tin tham số client |
| C7 | Kiểm thử truy cập chéo tenant | PASS (thiết kế) / BLOCKED (chạy) | 29/100 file pgTAP chứa kịch bản chéo tenant; chạy thật cần Docker/Supabase local — CI job `test` sẽ chạy khi push (sandbox không có Docker) |
| C8 | Độc lập TMS Tenant ↔ Super Admin | PASS | 2 entrypoint, 2 build, 2 gate, 2 dự án Cloudflare Pages riêng; build/E2E/deploy không gạch chéo |

## 4. D — Bảo vệ SV1 và SV2

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| D1 | Credential SV1/SV2 tách bạch, chống nhầm đích | PASS | `sv2-schema-bootstrap.yml` chặn `SV2_DATABASE_URL` không trỏ đúng project SV2; `khoi-phuc.yml` chặn khôi phục đè lên project đang chạy |
| D2 | SV1 là nguồn chuẩn; SV2 dựng từ migration chuẩn | PASS | Bootstrap chỉ nhận migration từ repo; có parity: số migration, extension, RLS, grants, 6 bucket private |
| D3 | Bootstrap SV2 chạy thật | PASS | Run 2026-12-28 trên `main` conclusion=success (GitHub Actions) |
| D4 | Cảnh báo khi hai máy chủ lệch cấu hình (drift) | **ĐÃ THÊM (trước đây thiếu)** | Workflow mới `sv1-sv2-drift.yml`: hằng ngày 02:30 VN, READ-ONLY (chỉ SELECT), đối chiếu migration/bảng/RLS/hàm/extension; lệch → `::error::` + issue cảnh báo; không failover tự động |
| D5 | Không tự failover / không đổi primary | PASS | Không tồn tại bước tự chuyển primary; workflow mới thuần read-only |
| D6 | Secrets không vào log/GitHub | PASS | `::add-mask::` cho URL DB; script backup lược DETAIL/CONTEXT/URL trước khi in |

## 5. E — Backup và khôi phục

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| E1 | Cơ chế backup đêm (DB + Storage + Neon) | PASS (thiết kế) | `sao-luu-dem.yml`: cron 01:00 VN; Drive theo tenant + Neon full; SHA-256 manifest có chữ ký `app.backup_sig` |
| E2 | **Backup đêm đang FAIL thật** | **FAIL — đang xử lý** | 16 đêm liên tiếp fail (từ 13/12, run cuối 29/12 01:26 VN). Nguyên nhân hiển thị qua annotation: bản Neon lệch số dòng `repair_orders` (96/95), `repair_items` (224/223) + lỗi pg_restore (chi tiết đã bị lược). Bước hỏng: “Đóng gói, kiểm SHA-256 và lưu tệp Storage vào Drive từng nhà xe” (từ 13/12) |
| E3 | Cung bằng chứng nguyên nhân gốc cho E2 | **ĐÃ CẢI THIỆN — còn cần 1 đêm chạy** | Đã vá: `sao_luu_storage.py` giờ phát `::error::` annotation kèm loại lỗi (đã lược URL/khóa/dữ liệu); pg_restore errors cũng thành `::error::`; chạy sau sẽ đọc được nguyên nhân chính xác qua GitHub API mà không cần tải raw log |
| E4 | Cảnh báo khi backup fail | **ĐÃ THÊM (trước đây im lặng)** | Step cuối `sao-luu-dem.yml`: `if: failure()` → tạo issue “Cảnh báo: Sao lưu mỗi đêm FAIL” (dedupe bằng tìm kiếm issue mở); trước đây fail 16 đêm không có issue nào |
| E5 | Diễn tập khôi phục (restore drill) | BLOCKED (chưa chạy phiên này) | Bằng chứng lịch sử: 3 lần drill success 22/11 (GitHub Actions). Việc chạy lại drill cần workflow_dispatch trên `main` (tốn ~60 phút CI; để chủ đầu tư bấm khi muốn) — không tự kích từ nhánh arena |
| E6 | Không khai báo PASS khi chưa có bằng chứng | PASS | Mọi kết luận trên đều kèm bằng chứng run/test/scan |

## 6. Cơ chế chặn triển khai

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| G1 | Quick gate chạy đầu tiên trong job `changes`, trước phân loại | PASS | Contract test + đọc `ci.yml` |
| G2 | Full-scan toàn kho cũng trong job `changes` | **ĐÃ THÊM** | Mọi job (kể cả deploy) đứng sau job `changes` |
| G3 | Secret → job changes đỏ → `ci-gate` đỏ → deploy bị skip | PASS | `ci-gate` assert `CHANGES_RESULT == success`; contract test khóa chuỗi này; chứng minh hành vi bằng commit giả (B9) |
| G4 | Deploy Production cần phê duyệt tay | PASS | `deploy`/`admin-deploy`/`web`/`web-fast` yêu cầu `workflow_dispatch` + `inputs.deploy_production == true` + `test` success + `ci-gate` success |
| G5 | tmsadmin (Super Admin): CI là đường deploy duy nhất | PASS | Deploy job tự tắt Cloudflare Git auto-deploy (`production_deployments_enabled = False`, “CI deploy only”) |
| G6 | thinhphat (TMS tenant): Git auto-deploy đang BẬT theo quyết định của chủ đầu tư | **RỦI RO CÒN LẠI** | Commit `ca20d86e` (20/12, bởi tgtpapp) chủ ý bật lại Git auto-deploy — push thẳng `main` sẽ được Cloudflare tự dựng không qua gate GitHub. Đây là “lane nhanh” theo CLAUDE §22. **Đề xuất:** chủ đầu tư cân nhắc tắt Git integration cho production thinhphat (như tmsadmin) để gate chặn tuyệt đối, hoặc chấp nhận rủi ro có kiểm soát |
| G7 | Preview PR không chạm Production | PASS | Backend giả lập `preview-disabled.invalid`; đứng sau gate riêng từng app |
| G8 | SA11 SMS/Ví vẫn fail-closed | PASS | `platform-wallet` chỉ deploy khi `vars.SA11_BACKEND_READY == true`; không bật SMS thật |

## 7. Kết quả kiểm thử đã chạy (sandbox, cùng đầu vào commit)

| Bộ test | Kết quả |
|---|---|
| `web` unit tests (`npm run test:unit`) | 407/407 PASS |
| `web` typecheck (`tsc --noEmit`) | PASS |
| `web` build (`vite build --mode ci`) | PASS (14,9s) |
| `npm audit --omit=dev --audit-level=critical` | 0 lỗ hổng |
| `npm ci` (sau khi vá lockfile) | PASS |
| Python CI tests (`.github/tests`) | 59/59 PASS |
| test-env tooling tests | 87/87 PASS |
| `security-quick-gate.test.mjs` (hành vi gate) | 7/7 PASS |
| `security-gate-contract.test.mjs` (chuỗi chặn + alerting + drift) | 15/15 PASS |
| `ci-deploy-contract.test.mjs` | 21/21 PASS |
| `classify-module-scope.test.mjs` + matrix | 87/87 + 1/1 PASS |
| opencode/self-heal/sa05 contracts | 10/10, 14/14, 14/14 PASS |
| `security-full-scan.mjs` toàn kho | PASS (0 secret, 0 bảng thiếu RLS, 0 grant anon, 0 hàm thiếu search_path) |
| Chặn secret bằng commit giả (2 lớp gate) | BLOCKED đúng như thiết kế (exit 1) |
| pgTAP 100 file DB / Deno unit / E2E Playwright | BLOCKED (sandbox không Docker/Deno/Playwright) — CI sẽ chạy trên push vì diff là `shared-ci` |

## 8. Lỗi CRITICAL/HIGH đã xử lý

1. **HIGH — Supply chain:** 2 entry lockfile không có hash integrity (npm sẽ không xác minh tarball) → đã thêm hash từ registry chính thức.
2. **HIGH — Quan sát được (operational):** backup đêm fail 16 đêm không tạo cảnh báo nào → đã thêm issue alert + annotation lỗi; **chưa kết luận được nguyên nhân gốc của E2** (cần 1 đêm chạy sau merge để annotation lộ loại lỗi; hoặc chủ đầu tư mở log run trên GitHub).
3. **MEDIUM→ĐÃ SỬA:** full-scan có thể bị đánh lừa bằng cách nhét chữ “fake” vào secret thật → allowlist giờ chỉ theo đường dẫn test.
4. **MEDIUM — Thiếu cơ chế:** không có kiểm tra drift SV1↔SV2 định kỳ → đã thêm workflow read-only + cảnh báo.

## 9. Rủi ro còn tồn tại (không che giấu)

- **Backup đêm chưa khôi phục:** cần bằng chứng từ lần chạy kế tiếp (sau khi các sửa alerting/annotation được merge lên `main`). Nếu nguyên nhân là hết dung lượng Google Drive hoặc Apps Script bị thu hồi token thì cần thao tác của chủ đầu tư ở Drive/Gmail — ngoài quyền của agent.
- **thinhphat Git auto-deploy** bypass gate GitHub (G6) — chờ quyết định của chủ đầu tư.
- Actions pin theo major tag (không SHA) — rủi ro supply-chain thấp, mọi action đều từ tổ chức chính chủ; chưa đổi để tránh churn 21 workflow.
- E2/pgTAP/Deno test chỉ chạy được trên runner CI (push lên `main`), không chạy được trong sandbox này.

## 10. BLOCKED — cần gì, ở đâu, ai làm

| Việc | Cần | Ai |
|---|---|---|
| Xác định nguyên nhân gốc backup đêm | Chạy `sao-luu-dem` (tự chạy 01:00 VN) sau khi đợt sửa này lên `main`; đọc annotation mới qua Actions API; hoặc mở raw log run 52425162902 | CI + chủ đầu tư (nếu cần mở Drive/Apps Script) |
| Restore drill mới | Bấm chạy workflow `khoi-phuc.yml` để trống project_ref (diễn tập, không đụng Production) | Chủ đầu tư |
| Nghiệm thu tenant isolation runtime | Push đợt sửa lên `main` → CI job `test` chạy pgTAP chéo tenant | CI |
| Tắt Git auto-deploy thinhphat (nếu quyết định siết) | Cloudflare Dashboard → project thinhphat → Settings → Git integration | Chủ đầu tư |

## 11. Kết luận

- **Tổng:** 45 hạng mục kiểm tra: **41 PASS** (5 hạng mục được sửa/bổ sung trong đợt này), **1 FAIL** (E2 — backup đêm đang fail thật; đã lắp cơ chế lộ nguyên nhân + cảnh báo), **3 BLOCKED** (C7-runtime, E5, G6).

**Không công bố “HOÀN THÀNH toàn bộ”:** bảo vệ mã nguồn, gate chặn triển khai, RLS/phân quyền tĩnh, giám sát drift và cảnh báo backup đã đạt PASS có bằng chứng; backup đêm thực tế còn FAIL 1 hạng mục đang theo dõi, đúng yêu cầu không tuyên bố PASS thay cho bước chưa thực hiện.
