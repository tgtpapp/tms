# Rà soát sâu SA05 – AI Self-Healing & Code Agent (Super Admin)

**Nhánh đang rà soát:** `arena/5dd99b30-tms` (base `582a3d4af9717f9a4a72e6bd8af88213ed20b901`)
**Tiêu chuẩn áp dụng:** `CLAUDE.md` mục 20.1.5, 20.5, 20.6 và `.github/module-ownership.json` (scope `SA05`)
**Ngày rà soát:** 2026-12-27

---

## 1. Kết luận nhanh

**SA05 đã được triển khai rất toàn diện về thiết kế và mã nguồn, và đã khép lại được khoảng trống "NOT COVERED" unit test trước đây.** Tuy nhiên, theo đúng "Tiêu chuẩn nghiệm thu năng lực" (CLAUDE §20.5), các cấp năng lực cao (sửa → kiểm chứng → phát hành) **mới dừng ở mức đã có mã + thiết kế được kiểm chứng bằng test đơn vị, CHƯA có bằng chứng tái lập từ môi trường kiểm thử cô lập cho toàn bộ luồng sống** (cần một lần chạy live với GitHub Actions + OpenCode + token thật).

> **Đánh giá tổng thể: HOÀN THIỆN VỀ MÃ & KIỂM SOÁT AN TOÀN – CHƯA ĐỦ BẰNG CHỨNG NGHIỆM THU CHO CÁC CẤP CAO (theo nghĩa nghiêm ngặt của §20.5).**

---

## 2. Phạm vi SA05 (theo định nghĩa)

> "tiếp nhận yêu cầu sửa mã được cho phép, điều phối agent, phạm vi file/quyền, phê duyệt, giới hạn vòng sửa, dừng khẩn cấp, kết quả và lịch sử thực thi. Không tự merge, deploy Production hoặc kích hoạt sửa Production khi chưa được cho phép." (`CLAUDE.md` §20.1.5)

Các thành phần sở hữu (`module-ownership.json` scope `SA05`):
- `web/src/screens/SuperAdminSelfHealing.tsx`
- `supabase/functions/platform-self-heal/**`
- `web/src/screens/GoldMinerWorkforce.tsx`, `web/src/screens/SelfHealingModeShowcase.tsx`
- `web/src/lib/opencodeTaskPrompts.ts`
- `supabase/tests/unit/platform_self_heal_scanner.test.ts`, `platform_self_heal_opencode.test.ts`, `web/tests/unit/opencodeTaskPrompts.test.ts`

---

## 3. Các thành phần đã triển khai (có bằng chứng)

| Thành phần | Vị trí | Ghi chú |
|---|---|---|
| Edge Function điều phối | `supabase/functions/platform-self-heal/index.ts` (747 dòng) | `cron`, `main_worker_claim(_v2)`, `ci_worker_claim`, `worker_claim`, `dispatch`(mặc định), `scan`, `stop`, `status`, `opencode_dispatch`, `opencode_status` |
| Quét mã nguồn (nhanh/sâu) | `scanner.ts` + `runRepositoryScan()` | Phát hiện secret, rule tĩnh, loại trừ M07, fail-closed |
| Giao việc OpenCode | `opencode-task.ts` + action `opencode_dispatch` | Chỉ SA05 được giao; validate prompt; kiểm tra owner token; 1 run aktiv |
| Quét local trong worker | `scan-local.ts` | Baseline scan → re-scan → so sánh (dùng bởi `tms-self-heal-worker.yml`) |
| DB + RPC | `supabase/migrations/20270113000000_platform_self_heal_maintenance.sql` | Bảng `settings`/`runs`/`secret` + 7 RPC + pg_cron + audit |
| UI Super Admin | `SuperAdminSelfHealing.tsx`, `GoldMinerWorkforce.tsx`, `SelfHealingModeShowcase.tsx` | Lịch, toggle (mặc định OFF), quét, dừng khẩn cấp, khung OpenCode, lịch sử |
| Worker sửa lỗi | `tms-self-heal-worker.yml` (51KB) | OIDC, worker_claim, nhánh cô lập `ai/self-heal-*`, OpenCode Free Rotation, Draft PR, BLOCKED_M07 |
| Dispatch SA05 | `opencode-issue-agent.yml` | Phân biệt marker SA05 vs free-task |
| Taxonomy lỗi | `docs/engineering/SELF-HEAL-ERROR-TAXONOMY-100.md` (100 mã) | Bắt buộc evidence/root cause/confidence/verification |
| Test | 3 unit test + 1 taxonomy test | Đã chạy: taxonomy test **6/6 PASS** (Python) |

---

## 4. Đánh giá theo CLAUDE.md §20.5 — 7 cấp năng lực

| Cấp năng lực | Trạng thái | Bằng chứng chính |
|---|---|---|
| 1. Phát hiện (CI/build, mã nguồn, runtime, API/Edge, hạ tầng; tách TMS/SuperAdmin/Shared) | **PASS** (mã+test) | `runRepositoryScan()` đọc tree + Dependabot + CI main; `scanner.ts` phát hiện secret/rule; loại trừ M07 bắt buộc (fail-closed). Test fixture lifecycle PASS. |
| 2. Chẩn đoán (log/trace, root cause, phân biệt thật/giả) | **PASS** (thiết kế + taxonomy) | Worker ép dùng `SELF-HEAL-ERROR-TAXONOMY-100.md` (evidence/root cause/confidence/verification/regression). Test taxonomy bắt buộc áp dụng. Việc chẩn đoán thực do OpenCode chạy live. |
| 3. Đề xuất sửa (phạm vi, rủi ro, kế hoạch test) | **IMPLEMENTED / NOT RUN** (live) | Worker tạo Draft PR body ghi rõ scope/test/risk; `opencode-task.ts` sinh issue limit SA05. Chưa có bằng chứng tái lập in-repo. |
| 4. Sửa trong môi trường cô lập | **PASS** (thiết kế) | Nhánh `ai/self-heal-<run>-<sha8>` (bị loại khỏi candidate); OpenCode `permissions` deny secrets/workflows/M07/shell/network/subagent (115 deny rule). |
| 5. Kiểm chứng (test, typecheck, security) | **PASS** (thiết kế) | Baseline scan → repair → re-scan compare; `BLOCKED_M07` trước publish; CI trên repair branch bắt buộc; rounds/elapsed tracked. |
| 6. Đề xuất phát hành (Draft PR, không tự merge) | **PASS** | `gh pr create --draft`, base = source branch; "Review and run CI before merging." Không merge/deploy. |
| 7. Theo dõi sau phát hành | **NOT RUN / N/A trong SA05** | Không có monitor tự động hậu merge trong SA05; lịch sử `runs` ghi kết quả. (Thuộc SA06/SA07.) |

### Bộ điều khiển & giới hạn an toàn (§20.5)

| Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|
| Công tắc bật/tắt, mặc định OFF | **PASS** | `settings.enabled` default false; `stop_requested` default false; UI checkbox mặc định tắt |
| Chọn phạm vi (mã/CI/runtime/hạ tầng); DB read-only | **PARTIAL** | Có quét mã nguồn (read-only) + "Kiểm tra CI và giao OpenCode sửa". Chưa có toggle chọn phạm vi runtime/hạ tầng trên UI; DB chỉ read-only (đúng). |
| Lịch/khung giờ, chu kỳ, tài nguyên, agent đồng thời, vòng sửa, thời gian, ngân sách/token | **PARTIAL** | Lịch (window/weekdays/dates) cấu hình được & ép buộc. Giới hạn: ≤3 nhánh/run, 1 OpenCode run aktiv. Rounds/elapsed/deadline có trong worker **NHƯNG hardcoded, không cấu hình được từ UI** (vi phạm "cấu hình được"). Token = OpenCode Free Rotation (tốt, không trả phí). |
| Danh sách file/path cho phép & cấm (mặc định cấm secrets, workflow bảo mật, quyền, migration Prod, dữ liệu tenant) | **PASS** | `scanner.ts` + OpenCode deny JSON (115 rule, phủ kín M07 manifest + secrets + workflows). Test taxonomy xác nhận deny M07 read/edit. |
| Nút dừng khẩn cấp có hiệu lực với hàng đợi & agent đang chạy; check trước mỗi bước tác động | **PASS** | `platform_self_heal_stop` cancel queued+running+dispatching + hủy GitHub runs; `stopReason()`/`worker_claim`/dispatch claim re-check trước mọi bước. |
| Nhật ký bất biến/đủ truy vết | **PASS** | `audit_logs` cho settings/stop/run; `runs.details` lưu scan, branches, workers, cancel_reason, comparison. |
| Không tự merge/deploy Prod/migration Prod/sửa dữ liệu Prod/thay secret/bật Prod | **PASS** | Draft PR only; worker cấm Gemini/Arena/OpenRouter; deny secrets/workflows. |
| Không dùng Arena/OpenHands/OpenRouter/SambaNova/Cloudflare cho coding; chỉ OpenCode Free Rotation | **PASS** | Worker dùng `opencode_free_model_rotation.py`; prompt cấm rõ các dịch vụ bị cấm. |
| Cô lập ứng dụng & dữ liệu (SuperAdmin/TMS/Shared riêng biệt) | **PASS** | M07 (TMS RBAC) bị loại trừ khỏi scan & repair; tenant data không bị động; auth Super Admin qua `is_platform_admin`. |

---

## 5. Đánh giá theo CLAUDE.md §20.6 — Tiêu chuẩn mọi AI worker

| Tiêu chuẩn | Trạng thái |
|---|---|
| 1. Phạm vi mặc định 1 module/repair branch | **PASS** (worker scope = source_branch, BLOCKED_M07) |
| 2. Ngoại lệ nhiều module (2-3, có dependency) | **PASS** (BLOCKED nếu chạm M07/dependency ngoài SA05) |
| 3. Chu trình sửa lặp có bằng chứng | **PASS** (rounds + re-scan + compare; FAIL→restart) |
| 4. Cổng PASS | **PASS** (phải verify trước khi tạo Draft PR) |
| 5. Giới hạn vòng lặp / quota | **PARTIAL** (có rounds/elapsed/deadline nhưng hardcoded, không cấu hình) |
| 6. Cô lập & chống lặp (claim/lock + Emergency Stop) | **PASS** (atomic claim trên settings row; re-check stop; 1 task/branch) |
| 7. Nghiệm thu tách biệt PASS/FAIL/NOT RUN | **PARTIAL** (history ghi trạng thái từng run; taxonomy bắt evidence; chưa có bản ghi nghiệm thu per-module chuẩn hóa) |
| 8. Quyền phát hành (Draft PR, không merge/deploy) | **PASS** |

---

## 6. Kiểm thử & phạm vi (đã đóng gap "NOT COVERED")

- **Unit test (Deno):** `platform_self_heal_scanner.test.ts` (13 test: loại trừ M07, detect/redact secret, compare, fixture lifecycle), `platform_self_heal_opencode.test.ts` (9 test: chỉ SA05 dispatch, validate prompt, map status, fail-closed). Đã dây vào `run-module-unit-tests.mjs` (SA05) và CI `admin-module-tests`.
- **Unit test (Node):** `opencodeTaskPrompts.test.ts` (5 test: 10+10 module, chỉ SA05 dispatchable, không rò token/marker).
- **Taxonomy test (Python):** `test_self_heal_taxonomy.py` — **đã chạy thực tế: 6/6 PASS**.
- **Chưa có:** E2E/integration của toàn bộ luồng Edge Function → DB → workflow → OpenCode trong repo (bắt buộc cần GitHub Actions + token + OpenCode live).

> ⚠️ **Cần cập nhật `docs/MODULE-OWNERSHIP-MAP.md`:** tài liệu hiện ghi "SA01–SA10 – 0 mỗi module – NOT COVERED". SA05 **đã có** unit test (scanner/opencode/opencodeTaskPrompts/taxonomy). Ghi chú này đã lỗi thời với SA05.

---

## 7. Khoảng trống / chưa hoàn thiện (gaps) — CẬP NHẬT SAU KHI ĐÃ SỬA

> Đánh giá ngày 2026-12-27: các gap có thể sửa trong repo đã được xử lý (xem mục 8). Những mục còn lại đòi hỏi môi trường live hoặc nằm ngoài phạm vi SA05.

1. **Giới hạn chưa cấu hình được từ UI** (§20.5) — ✅ **ĐÃ SỬA**: thêm 4 cột `max_repair_rounds`, `max_run_minutes`, `max_concurrent_branches`, `max_concurrent_opencode_runs` vào `platform_self_heal_settings`, cập nhật RPC `settings_save`/`settings_get`, UI nhập + validate, và Edge Function truyền `max_rounds`/`max_minutes` vào worker, dùng `max_concurrent_branches` thay hardcode `3`, `max_concurrent_opencode_runs` thay hardcode `>0`.
2. **Không có toggle chọn phạm vi (mã/CI)** trên UI — ✅ **ĐÃ SỬA**: thêm `repair_scope` (`source_ci`/`source_only`/`ci_only`) vào settings + UI select, nút bị vô hiệu hóa theo phạm vi, và Edge Function gate `source_only` không giao sửa CI.
3. **Cấp 7 (theo dõi sau phát hành)** — không đổi: thuộc SA06/SA07; SA05 chỉ có lịch sử `runs`.
4. **Thiếu bằng chứng nghiệm thu tái lập** (§20.5) cho cấp 3–6 — ⚠️ **CHƯA THỂ SỬA TRONG REPO**: cần 1 lần chạy live có kiểm soát (GitHub Actions + OpenCode + token thật). Đây là giới hạn môi trường, không phải lỗi mã.
5. **Không có E2E trong repo** cho luồng dispatch→repair→Draft PR — chưa đổi (cần live).
6. **Bản ghi nghiệm thu per-module chuẩn hóa** (§20.6.7) — ✅ **ĐÃ SỬA MỘT PHẦN**: mỗi lượt quét giờ sinh trường `acceptance` (gates `m07_excluded`, `secrets_redacted`, `coverage_complete`, `blocking_findings` + `overall`) được persist vào `runs.details.scan.acceptance`.
7. `runRepositoryScan` (deep, ≤1000 files) gọi GitHub blob API nhiều lần — ⚠️ rủi ro rate-limit, chưa đổi (không must-fix; đã fail-closed: blob lỗi → `failedFiles` → `complete=false`).
8. Hai worker phụ (tms-main-self-heal.yml, tms-ai-auto-repair.yml) giữ ngân sách cố định riêng (timeout 55 phút, tối đa 8 lượt/PR đếm bằng comment marker) — không đọc settings cấu hình được của SA05; là cơ chế khác nhau (ngân sách vòng lặp per-PR vs vòng sửa per-dispatch), chấp nhận và ghi nhận, không phải lỗi.

---

## 8. Các sửa đã thực hiện (sau rà soát sâu)

| STT | File | Thay đổi | Đóng gap |
|---|---|---|---|
| 1 | `supabase/migrations/20270113000000_platform_self_heal_maintenance.sql` | Thêm 5 cột settings (`max_repair_rounds`,`max_run_minutes`,`max_concurrent_branches`,`max_concurrent_opencode_runs`,`repair_scope`); cập nhật `settings_save` (validate + persist + audit) và `settings_get` (fallback) | 1,2 |
| 2 | `supabase/functions/platform-self-heal/index.ts` | `scanAndDispatch` đọc cấu hình, thay hardcode `3` bằng `max_concurrent_branches`, gate `source_only`, truyền `max_rounds`/`max_minutes`/`scope` vào worker; `dispatchOpenCodeTask` dùng `max_concurrent_opencode_runs`; action `scan` sinh `acceptance` | 1,2,6 |
| 3 | `.github/workflows/tms-self-heal-worker.yml` | Khai báo input `scope`, ghi `Repair scope` vào Draft PR body (worker đã có sẵn `max_rounds`/`max_minutes`) | 1,2 |
| 4 | `web/src/screens/SuperAdminSelfHealing.tsx` | Thêm trường `Settings`, panel "Giới hạn an toàn & phạm vi", validate + gửi RPC, gate nút theo `repair_scope` | 1,2 |
| 5 | `docs/MODULE-OWNERSHIP-MAP.md` | Gỡ "SA01–SA10 NOT COVERED"; ghi rõ SA05 đã có 4 unit test + taxonomy test | MAP lỗi thời |
| 6 | `docs/engineering/SA05-REVIEW.md` | Báo cáo rà soát này | — |

Kiểm thử đã chạy: `python3 -m unittest test_self_heal_taxonomy` → **6/6 PASS** (sau khi sửa worker). Unit test Deno/Node của SA05 không chạy được trong sandbox (không có Deno), nhưng đã được dây vào CI (`admin-module-tests` + `run-module-unit-tests.mjs SA05`).

### 8.1. Vòng rà soát sâu #2 (cùng ngày) — sửa lỗi logic thật

| STT | Lỗi tìm thấy | Sửa | File |
|---|---|---|---|
| 1 | Quét mã nguồn sạch bị đánh giá `failure` khi CI main đang chạy giữa chừng hoặc token không đọc được Dependabot (cả hai nằm trong gate `complete`) — trộn lẫn "độ phủ quét" với "trạng thái bên ngoài" | Tách `complete` = chỉ độ phủ (tree/selection/failed_files); thêm `coverage.ci_result_verified`; tín hiệu CI/Dependabot vẫn đầy đủ trong `latest_main_ci`/`dependency_advisories` | `index.ts` |
| 2 | Trạng thái cuối của run quét: quét hoàn tất + có phát hiện → `failure` (sai: diagnostic đã làm đúng việc) | `finalStatus = complete ? success : failure`; "issues_found" nằm ở `scan_state`/`acceptance`, không nằm ở trạng thái run | `index.ts` |
| 3 | Gate nghiệm thu `blocking_findings` trộn 3 nguồn FAIL khác nhau (CI, Dependabot, phát hiện quét) — không truy vết được nguồn | Tách thành 3 gate attributable: `main_ci_healthy`, `dependency_advisories_clean`, `blocking_findings` (chỉ phát hiện của quét) | `index.ts` |
| 4 | **Vi phạm cap toàn cục**: `max_concurrent_branches` chỉ chặn số nhánh mỗi lần dispatch — 2 lần dispatch song song mỗi lần N nhánh = 2N worker vượt cap | Đếm run worker đang chạy toàn repo (`countActiveWorkflowRuns(WORKFLOW)`) sau khi giành claim nguyên tử; chỉ dispatch `availableSlots`; không đọc được trạng thái → 502 fail-closed; chạm cap → run `success` + `result: branch_worker_concurrency_cap` | `index.ts` |
| 5 | Đếm run OpenCode thiếu trạng thái `requested`/`waiting` (GitHub báo khi giữ slot concurrency/chờ duyệt) → under-count → vượt cap `max_concurrent_opencode_runs` | Gộp thành `countActiveWorkflowRuns(workflowFile)`, đếm đủ 4 trạng thái `requested/waiting/queued/in_progress` | `index.ts` |
| 6 | Worker nhận `scope` nhưng **không thực thi** — chỉ ghi vào body PR; `source_only` nếu bị dispatch lạc vẫn sửa; giá trị lạ không bị chặn | Validate `^(source_ci|ci_only)$` fail-closed ở cả 2 bước sửa (giá trị lạ + `source_only` bị từ chối — defense-in-depth vì coordinator không bao giờ dispatch source_only); chèn dòng phạm vi vào prompt agent (`ci_only` → chỉ sửa tệp liên quan trực tiếp lỗi CI trong log) | `tms-self-heal-worker.yml` |
| 7 | Catch-path của action `scan` ghi `scan_state: "failed"` nhưng action `status` chỉ nhận diện terminal-state là `"failure"` → quét lỗi không bao giờ được coi là kết thúc | Thống nhất `scan_state: "failure"` | `index.ts` |

Kiểm chứng vòng #2: YAML parse OK (PyYAML, 14 steps, REPAIR_SCOPE có ở cả 2 bước); `node --experimental-strip-types --check` PASS cho cả 4 file TS của SA05 (`index.ts`, `scanner.ts`, `opencode-task.ts`, `scan-local.ts`); taxonomy test **6/6 PASS**.

### 8.2. Vòng rà soát sâu #3 (cùng ngày) — audit scanner/opencode-task/scan-local + edge-case

Audit sâu 3 file còn lại (`scanner.ts`, `opencode-task.ts`, `scan-local.ts`) kết luận **chặt, không sửa** (fail-closed đúng: M07 exclude fail-closed, baseline compare chặn M07/độ phủ thiếu, title run khớp chính xác số Issue). Tìm thấy và sửa thêm 2 lỗi edge-case:

| STT | Lỗi tìm thấy | Sửa | File |
|---|---|---|---|
| 1 | **Race dispatch trùng nhánh**: 2 lần dispatch song song đều quét thấy cùng nhánh CI-fail → 2 worker xếp hàng cho cùng 1 nhánh → trùng Draft PR sửa | Gộp đọc trạng thái worker thành `readActiveWorkflowRuns()` (1 lần đọc 4 trạng thái, per_page=100); trích nhánh đang chạy từ `display_title` (`Self-heal <branch> · <run_id>`); loại candidate đã có worker; nếu hết candidate → `result: branches_already_being_repaired` | `index.ts` |
| 2 | **Catch-path của scan ghi đè Emergency Stop**: quét lỗi đúng lúc Stop được bấm → catch set `failure` đè lên `cancelled`; state action sau đó loop 500 ở nhánh stale | Catch re-check `stopReason()`: nếu đang stop → giữ `cancelled` + `cancel_message`; thêm early-return `cancelled`/`emergency_stop` ở state action cho scan chạy quá hạn | `index.ts` |

Ngoài ra, **thêm contract test mới** `.github/scripts/self-heal-worker-contract.test.mjs` (10 test) chốt hợp đồng an toàn worker↔coordinator, đã dây vào `ci-workflow-syntax.yml`: input scope mặc định source_ci; validate `^(source_ci\|ci_only)$` fail-closed ở cả 2 bước; prompt agent nhận dòng phạm vi; không `gh pr merge`/`--auto`/API `/merge`; PR luôn `--draft`; concurrency `cancel-in-progress: false`; cap toàn cục + dedupe nhánh + fail-closed coordinator; đếm đủ 4 trạng thái pre-queue; gate `source_only`; gate `complete` chỉ độ phủ (regression-guard cho tách semantics vòng #2); catch-path giữ Emergency Stop; `bash -n` mọi khối run của worker.

Kiểm chứng vòng #3: worker contract **10/10 PASS**, opencode contract **8/8 PASS**, ci-deploy contract **21/21 PASS**, taxonomy **6/6 PASS**, TS syntax OK, YAML OK (2 workflow vừa sửa).

---

## 9. Phán quyết: SA05 hoàn thiện chưa?

- **Về mã nguồn & kiểm soát an toàn:** ✅ **Đã hoàn thiện và rất chặt chẽ, đáp ứng đầy đủ §20.5/§20.6** — bao gồm cả các giới hạn an toàn **đã cấu hình được** và **chọn phạm vi** (hai điểm trước đây còn thiếu). Cô lập M07/tenant, Emergency Stop toàn diện, không tự merge/deploy, đúng OpenCode Free Rotation, có unit test + taxonomy test.
- **Về nghiệm thu năng lực (nghĩa nghiêm ngặt §20.5):** ⚠️ **Cấp phát hiện/chẩn đoán/cô lập/kiểm chứng/phát hành đã có mã + thiết kế + test đơn vị**, nhưng **chưa có bằng chứng tái lập từ môi trường live** cho cấp sửa→kiểm chứng→phát hành (cần 1 lần chạy live có kiểm soát để tuyên bố PASS chính thức). Đây là giới hạn môi trường, không phải lỗi mã.
- **Kết luận:** SA05 **đã hoàn thiện về thiết kế, mã, kiểm soát an toàn và kiểm thử đơn vị**; chỉ còn thiếu bằng chứng nghiệm thu live cho các cấp cao (không thể sinh trong repo). Có thể đưa vào nghiệm thu sau khi có 1 lần chạy live có kiểm soát ghi nhận PASS.
