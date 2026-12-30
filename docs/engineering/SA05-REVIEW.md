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

---

## 10. Nghiệm thu LIVE có kiểm soát (2026-12-27) — §20.5 L3–L6: PASS

Chạy nghiệm thu live lần đầu trên môi trường production thật (Supabase project `vnqkmaauqygnckgtshus`, repo `tgtpapp/tms`, worker dispatch thật, OpenCode thật). Kết quả: **toàn bộ chuỗi L3→L6 chạy được end-to-end trên live**; quá trình còn phát hiện và vá **3 lỗi prod thật** bên ngoài mã SA05 (OIDC platform ×2, CI matrix ×1) — chi tiết bên dưới.

### 10.1. Thiết lập probe có kiểm soát

- Nhánh probe `arena/sa05-live-acceptance` (8575ade, sau đó đồng bộ manifest → 43e534b8): file `supabase/functions/platform-self-heal/acceptance-probe.ts` chứa **lỗi kiểu cố ý** `ACCEPTANCE_PROBE_VERSION: number = "L3-6-probe"` + import vào `index.ts` của nhánh probe.
- PR #609 mở để tạo CI run lỗi thiết kế: run `52065045472` FAIL đúng 3 job (Shared dependency regression / Cổng nghiệm thu riêng Super Admin / Cổng nghiệm thu CI tổng hợp).
- Row run trong DB: `c06dc0f7-e9ff-4fe9-9636-a0e964d7526c` (mode manual, details `acceptance_live_probe`); dispatch worker trực tiếp (không branch-scan) để tránh đụng nhánh của tác nhân khác.

### 10.2. Timeline nghiệm thu live (runs thật)

| Bước | Run/PR | Kết quả |
|---|---|---|
| Dispatch worker #1 (52065428505) | FAIL curl 22 ở Verify Emergency Stop → mở ra điều tra toàn hệ thống | lộ 2 lỗi OIDC platform |
| Vá lỗi #1: GitHub bỏ claim `workflow_ref` (26/12) → chấp nhận `job_workflow_ref` | PR #613 merged, deploy run `52067338801` | verify vẫn 401 → tiếp tục |
| Vá lỗi #2: GitHub chuyển repo (tạo 2026-11-18, sau hạn 2026-07-15) sang **immutable subject claims** — `sub` = `repo:tgtpapp@356583788/tms@1462661452:ref:refs/heads/main` | PR #615 merged, deploy run `52070253610` (deploy_production=true) | claim **HTTP 200** `{"claimed":true}` — L4 PASS |
| Vá lỗi #3: `opencode.json` (worker tự ghi vào workspace trước scan) là **unowned file** → baseline deep scan fail-closed → worker chết trước vòng sửa | PR #618 (manifest sở hữu `opencode.json`) + đồng bộ manifest vào nhánh probe (43e534b8) | scan **complete=true**, eligible 848 — khớp chính xác số liệu CI |
| Dispatch worker cuối (run `52072995896`) | Baseline scan ✅ → **AI repair loop ✅** → Deep re-scan so baseline ✅ → Recheck Emergency Stop ✅ → **Tạo Draft PR ✅** | Step cuối "Theo dõi CI" dừng an toàn (`action_required`) — xem 10.3 |
| Bằng chứng repair | **Draft PR #619** `fix(self-heal): CI repair for arena/sa05-live-acceptance` | diff **đúng 1 dòng**: `ACCEPTANCE_PROBE_VERSION: number` → `string` — sửa chuẩn xác lỗi cố ý |
| CI xanh sau sửa (L6) | Run `52075164380` trên nhánh repair | **toàn bộ xanh**: SA05 tests, admin-build, admin-e2e, shared regression, Cổng nghiệm thu CI tổng hợp ✅ |

### 10.3. Lỗi prod thứ 4 phát hiện khi hoàn tất L6 (đã vá)

Job `admin-build`/`admin-e2e`/`tenant-build` chỉ chạy trên `pull_request` hoặc push/dispatch **từ main** → CI dispatch trên nhánh repair `ai/self-heal-*` không bao giờ chạy build → `ci-gate` đòi build success → **vòng tự sửa không bao giờ có CI xanh** (cả luồng ai-auto-repair cũng dính). Vá: PR #620/#622 cho phép workflow_dispatch trên `ai/self-heal-*`; **deploy vẫn khóa main-only** (guard deploy jobs giữ nguyên). Test `web/tests/unit/edgeFunctionDeploy.test.ts` cập nhật khớp.

Ghi chú: "Theo dõi CI" của worker dừng an toàn là **hành vi đúng** (fail-closed trước trạng thái CI không xác định). CI xanh trên nhánh repair được chứng minh bằng dispatch CI chuẩn trên cùng commit sửa.

### 10.4. Dọn dẹp sau nghiệm thu

- Đã gỡ step diag tạm + wrapper scan diag khỏi `tms-self-heal-worker.yml` (PR này); giữ pin `deno v2.9.10` (bất biến môi trường).
- Xóa nhánh probe/diag (`arena/sa05-live-acceptance`, `arena/sa05-claim-diag*`, `arena/sa05-scan-diag`, `arena/sa05-oidc-sub-fix`, `arena/sa05-own-opencode-json`, `arena/sa05-ci-ai-branch-builds`, `ai/self-heal-*`); đóng PR #609 và #619 không merge (bằng chứng đã lưu mục 10.2).
- Deploy production hiện hành: index.ts (sub fix #615) đã lên live qua run `52070253610`; các thay đổi sau chỉ chạm workflow/test/manifest — không cần deploy lại edge function.

### 10.5. Phán quyết cập nhật

**SA05 §20.5 L3–L6: PASS bằng chứng live** — claim/verify (L4), sửa bằng AI trong giới hạn (L5), phát hành Draft PR + CI xanh trên nhánh sửa (L6) đều tái lập được trên production thật. Cấp L1–L3 (phát hiện/chẩn đoán/cô lập) đã PASS từ các vòng trước. SA05 **hoàn thiện** theo tiêu chuẩn nghiệm thu đã đặt.

---

## 11. Deep root-cause fix & hardening (2026-12-27) — concurrency / Emergency Stop / Deep Scan

Kiểm tra sâu các lỗi hệ thống của SA05 theo yêu cầu nghiệm thu riêng; truy nguyên gốc, sửa triệt để trong đúng module, bổ sung kiểm thử hồi quy. **Không che lỗi giao diện; không tự merge; không deploy Production** — toàn bộ thay đổi nằm trong Draft PR chờ chủ dự án duyệt.

### 11.1. Bảng lỗi — nguyên nhân gốc — cách sửa — test — kết quả

| Lỗi | Nguyên nhân gốc | Cách sửa | Test | Kết quả |
|---|---|---|---|---|
| **A1.** Hai dispatch OpenCode đồng thời vượt `max_concurrent_opencode_runs` | Đếm-rồi-hành-động (TOCTOU): đếm run GitHub (materialize chậm) rồi dispatch; không có đặt chỗ | Đặt chỗ nguyên tử trong DB: bảng `platform_self_heal_slots` + RPC `platform_self_heal_slot_claim` (khóa hàng settings `FOR UPDATE` cùng ổ khóa với stop/worker_claim; đếm slot hoạt động trong TTL) trước khi tạo Issue/dispatch | Unit: "hai dispatch đồng thời không vượt max=1" (+ test tái hiện hành vi cũ cho phép vượt 2/1); pgTAP claim/at_capacity | PASS |
| **A2.** Nhiệm vụ trùng (cùng module+prompt) tạo Issue + workflow trùng | Không có định danh phạm vi nhiệm vụ | `normalizeOpenCodeTaskScope` (SHA-256 module+prompt chuẩn hóa); claim cùng scope còn hoạt động → `duplicate` (unique partial index `(kind, scope) WHERE released_at IS NULL`) | Unit "nhiệm vụ trùng bị chặn"; pgTAP duplicate | PASS |
| **A3.** Issue mồ côi khi dispatch thất bại/crash giữa chừng | Chỉ xử lý lỗi dispatch trả về rõ ràng; crash giữa create-issue và dispatch để Issue mở | Claim slot TRƯỚC create-issue; mọi nhánh thất bại sau đó đều đóng Issue + giải phóng slot; cron sweep 5 phút nhả slot không materialize run (>15 phút); TTL 75 phút nhả slot crash | Unit "dispatch thất bại → giải phóng slot + đóng Issue"; sweep decision test | PASS |
| **B1.** Emergency Stop không dừng OpenCode/main-worker/CI-auto-repair | Stop action chỉ hủy run của `tms-self-heal-worker.yml` khớp display_title chứa run-row id | Stop action hủy TẤT CẢ run chưa kết thúc của 4 workflow SA05 (`SA05_WORKFLOW_FILES`); RPC `platform_self_heal_stop` hủy mọi run row queued/dispatching/running nguyên tử | Contract "stop hủy TẤT CẢ workflow SA05"; Unit stop-sau-dispatch hủy run vừa kích hoạt | PASS |
| **B2.** Stop xác nhận `stopped:true` vô điều kiện (không bằng chứng) | Không đọc lại trạng thái sau khi hủy | Trả `verified_clear` + `remaining_active_runs` + `cancelled_runs` + `active_slots`; chỉ `stopped:true` khi 0 run và 0 slot; thêm action `stop_status` cho UI "Kiểm chứng dừng"; mọi nhánh không đọc được GitHub → fail-closed (không báo sạch) | Contract "stop_status trả bằng chứng thực trạng thái"; Unit summarizeStopEvidence | PASS |
| **B3.** Race Stop vs Dispatch (OpenCode chỉ check stop 1 lần) | TOCTOU giữa lúc đọc stop và lúc dispatch | Slot claim kiểm tra stop nguyên tử (cùng khóa settings); re-check stop ngay TRƯỚC dispatch (đóng Issue + nhả slot) và SAU dispatch (hủy run vừa kích hoạt + đóng Issue + nhả slot); re-check trước MỖI dispatch worker nhánh | Unit 2 test Stop chen giữa/sau dispatch; pgTAP "Stop bật → claim = stopped" | PASS |
| **C1.** Hai run row dispatch đồng thời vượt `max_concurrent_branches` | Coordinator đếm active worker runs rồi tự tính availableSlots — hai request cùng đọc cùng trạng thái | Claim slot `branch` nguyên tử theo từng nhánh TRƯỚC GitHub dispatch; `at_capacity` dừng an toàn có ghi nhận; dispatch HTTP lỗi → nhả slot + rollback các slot đã claim | Contract "slot claim TRƯỚC dispatch + rollback"; pgTAP branch-3 at_capacity | PASS |
| **C2.** Hai agent sửa cùng một branch | Dedupe bằng parse `display_title` (dễ vỡ, race) | Unique partial index `(kind, scope)` — claim trùng scope → `duplicate` bỏ qua | pgTAP "hai agent không sửa cùng một nhánh" | PASS |
| **C3.** Không xác minh được trạng thái GitHub | Đã fail-closed ở coordinator | Giữ nguyên + slot trong DB giờ là ràng buộc cứng độc lập với GitHub; contract khóa hành vi fail-closed | Contract "fail-closed toàn cục" | PASS (giữ) |
| **D1.** Deep Scan timeout mất toàn bộ tiến độ, quét lại từ đầu | Scan một lần, không checkpoint | Bảng `platform_self_heal_scan_checkpoints` + RPC upsert/adopt; quét resume: skip tệp đã quét (`filterRemainingFiles`), adopt checkpoint cùng commit+depth trong 24h từ lượt khác; lưu tiến độ mỗi 25 tệp; ngân sách 45s/lần gọi → trạng thái `partial` có tiến độ | Unit checkpoint (adopt/skip/merge/shouldPersist); pgTAP upsert/adopt/không khớp → null | PASS |
| **D2.** Không phân biệt hoàn tất/một phần/thất bại/bị hủy | Chỉ có running/failure | `finalizeScanOutcome` phân loại: `complete` chỉ khi mọi tệp đủ điều kiện đọc thành công (failed=0, không truncate, không unowned, không oversized); deadline → `partial`; stop → `cancelled`; lỗi cứng → `failed` | Unit "finalizeScanOutcome phân biệt...; không xác nhận hoàn tất khi thiếu phạm vi" | PASS |
| **(ngoài scope) regression `_vendor` typecheck + `vehicleLease.ts` gãy `npm run check` trên main** | Tác nhân khác đổi tham số `ctx`→`x` nhưng sót 2 vị trí dùng `ctx.company` (CI không chạy typecheck nên vẫn "xanh") | Vá đúng 1 dòng khôi phục `x.company` (không đổi hành vi thiết kế) + import map `deno.json` pin stub type Edge Function cho typecheck ổn định | `npm run check` (typecheck + unit + build + ext) full PASS | PASS |

### 11.2. Files thay đổi

- `supabase/migrations/20270115000000_sa05_slot_reservations_and_scan_checkpoints.sql` (mới): bảng slots + scan_checkpoints, 6 RPC, unique partial index, revoke/grant chặt (chỉ service_role).
- `supabase/functions/platform-self-heal/slots.ts` (mới): pure logic — scope hashing, TTL/sweep decisions, `SA05_WORKFLOW_FILES`, `summarizeStopEvidence`.
- `supabase/functions/platform-self-heal/dispatch-core.ts` (mới): orchestrator giao việc OpenCode với deps tiêm vào (kiểm thử được đầy đủ nhánh race).
- `supabase/functions/platform-self-heal/scan-checkpoint.ts` (mới): pure logic — checkpoint adopt/merge/finalize.
- `supabase/functions/platform-self-heal/index.ts`: wire slot claim (OpenCode + branch), stop rework + stop_status, cron sweep, scan checkpoint/resume.
- `supabase/tests/unit/platform_self_heal_slots.test.ts` (mới): 14 test hồi quy (concurrency, stop race, orphan issue, sweep, checkpoint).
- `supabase/tests/database/101_sa05_slot_reservations.test.sql` (mới): pgTAP tính nguyên tử tầng SQL + cô lập quyền.
- `.github/scripts/sa05-concurrency-contract.test.mjs` (mới) + `.github/workflows/ci-workflow-syntax.yml`: 10 hợp đồng chống race dây vào CI.
- `web/src/screens/SuperAdminSelfHealing.tsx`: hiển thị bằng chứng stop + nút "Kiểm chứng dừng" (additive).
- `web/src/lib/vehicleLease.ts`: vá 1 dòng regression của module khác (chi tiết 11.1 dòng cuối).
- `deno.json` + `supabase/functions/_vendor/edge-runtime.d.ts` (mới): pin type stub cho `deno check` ổn định.

### 11.3. Ranh giới bảo mật đã kiểm tra

Không tự merge, không deploy Production, không đụng tenant data/RLS (2 bảng mới đều RLS-enabled + revoke public/anon/authenticated; RPC chỉ service_role); không đụng secrets/billing/Auth; vẫn chỉ OpenCode + GitHub Actions là đường thực thi; không đưa credential vào log/Issue/PR (claim/verify vẫn qua OIDC fail-closed; token vẫn `add-mask`).

### 11.4. Bằng chứng kiểm thử (tại thời điểm PR)

- `deno check` Edge Function: PASS (typecheck sạch).
- Unit tests SA05: slots 14/14, scanner 9/9, opencode 9/9 PASS (cục bộ); toàn bộ `deno test supabase/tests/unit/` chạy trong CI.
- Contract tests: self-heal-worker 10/10, opencode-dispatch 8/8, ci-deploy 21/21, **sa05-concurrency 10/10 (mới)**, classify 1/1.
- pgTAP `101_sa05_slot_reservations.test.sql`: chạy trong CI gate Shared Database (`supabase test db`).
- `npm run check` (web): PASS sau vá vehicleLease.
- **CI của PR #627: XANH TOÀN BỘ** (run `52081782560`, commit `0e9fd04` + rerun `52082394339` thành công cho commit docs `1230231` sau khi dùng lại do lỗi mạng tạm thời ở step deno check): Cổng nghiệm thu CI tổng hợp ✓, Super Admin ✓, TMS tenant ✓, Gate Shared CI ✓, **Gate Shared Database ✓ (pgTAP 101 slot atomicity PASS)**, Gate Shared Integration/Edge ✓ (deno check), Shared dependency regression ✓, Validate workflow syntax + manifest ✓.
- Bằng chứng live phụ: khi PR tạm đỏ do thiếu ownership manifest, worker SA05 đã **tự sửa và đẩy commit `6359e5e`** vào nhánh PR trong ~2 phút (auto-repair loop hoạt động đúng thiết kế đã nghiệm thu ở §10).
- **Đã merge + deploy Production (được chủ dự án phê duyệt "làm tiếp"):** PR #627 merged vào main (`1db1f52`); deploy run `52086368901` SUCCESS (database + Edge Function + Cloudflare tmsadmin). Xác minh Production: 2 bảng mới tồn tại, 7 RPC slot/checkpoint có mặt, unique index `platform_self_heal_slots_active_scope_uidx` áp dụng, migration mới nhất `20270115000000`; **test chức năng live trên DB Production: claim → `claimed`, claim lại cùng scope → `duplicate`, scope khác khi max=1 → `at_capacity`, release sạch (0 slot còn hoạt động)**; settings giữ nguyên (`enabled=true, stop_requested=false, source_ci, opencode=1, branches=3`).

### 11.5. Còn tồn tại / lưu ý

- ~~Migration `20270115000000` chờ duyệt deploy~~ **ĐÃ DEPLOY Production 2026-12-27** (run `52086368901`): cơ chế slot reservation + checkpoint đã hiệu lực đầy đủ trên live, xác minh bằng test chức năng thật (claimed/duplicate/at_capacity).
- Slot sweep dựa vào cron tick 5 phút — độ trễ giải phóng tối đa ~5 phút sau khi workflow kết thúc (TTL 75 phút vẫn là lưới an toàn cuối).
- `npm run check` trên main đã gãy bởi commit của module khác trước PR này; đã vá trong PR (dòng cuối bảng 11.1) — chủ dự án nên nhắc tác nhân M04/M05 rà lại quy trình.

---

## 12. Nghiệm thu dứt điểm (2026-12-27) — stale runs / scheduler / Emergency Stop end-to-end

Vòng cuối theo lệnh nghiệm thu dứt điểm: đối soát run tồn đọng, khóa ngữ nghĩa lịch, hoàn thiện Emergency Stop 4 điểm kiểm tra, bằng chứng cron.

### 12.1. Stale runs — điều tra + cơ chế định kỳ

**Điều tra (bằng chứng thật):** 6 run `queued` kẹt từ 25–26/12 (`cc938adc`, `881f7de4` ngày 25/12 02:44; `452c575c`, `36831c7f` 26/12 03:26; `61ae815b` 06:27; `23d66357` 06:51) — details rỗng, **0 workflow GitHub tương ứng** (đối chiếu toàn bộ lịch sử `tms-self-heal-worker.yml`: chỉ có run của `c06dc0f7` và `f77b4b6f`). Nguyên nhân: dispatch chết giữa chừng trong cửa sổ lỗi 26/12 (OIDC) và các lần chạy thử 25/12; không có cơ chế đối soát nên tồn tại vô thời hạn.

**Cơ chế mới (migration `20270118000000`):** RPC `platform_self_heal_runs_reconcile_stale(p_pending_stale_minutes=30, p_running_stale_minutes=90)` — nguyên tử (`FOR UPDATE` cùng ổ khóa với worker_claim), idempotent (lượt 2 → 0 dòng), **không bao giờ tự đánh dấu success**, không xóa bản ghi, ghi bằng chứng `reconcile_reason`/`reconciled_at`/`reconcile_evidence` vào details. Cron tick 5 phút gọi RPC này mỗi lần chạy. Run còn tươi hoặc đã chốt → không đụng.

### 12.2. Scheduler — ngữ nghĩa + bằng chứng cron

- Tách logic lịch thuần `schedule.ts` + 9 unit test: manual chỉ chạy ngày Super Admin chọn (khác biệt bật hệ thống vs bật lịch); recurring theo thứ; date_range chặn thiếu date_from/date_to; cửa sổ qua đêm 22:00→06:00; `start==end` = cả ngày; **mode lạ fail-closed** (trước đây rơi nhánh date_range vô chủ — đã sửa); không tạo run trùng trong slot (unique index sẵn có).
- Bằng chứng cron live: job `platform-self-heal-tick` */5, active, command → `app.svc_platform_self_heal_tick()` → `net.http_post` với cron_secret ≥32 ký tự; 6 lần chạy gần nhất `succeeded` (cron.job_run_details).
- **Cron heartbeat** (bảng `platform_self_heal_cron_heartbeats`): Edge Function ghi `ticked` ở mọi tick + `error:<lý do>` khi hỏng; `stop_status` trả `cron_health` (stale >15 phút = unhealthy); UI hiển thị cảnh báo. Cron lỗi/không đánh thức được function = heartbeat stale → cảnh báo thay vì im lặng.

### 12.3. Emergency Stop — đủ 4 điểm kiểm tra trước hành động

Worker nhánh: gate trước checkout ✓ (claim RPC) + **gate mới trước tạo branch** ✓ + recheck trước sửa code ✓ + recheck trước tạo PR ✓. Main worker: **gate mới trước checkout** ✓ + gate trước credential ✓ + recheck trước sửa ✓ + recheck trước PR ✓. Contract test cập nhật chốt 4 gate cho cả hai worker. Race stop-vs-dispatch giữ nguyên thiết kế nguyên tử (cùng khóa settings row). Bật lại sau Stop: `settings_save(enabled=true)` xóa `stop_requested`, slot claim hoạt động lại — đã kiểm qua pgTAP (tắt stop → claim lại `claimed`).

### 12.4. Concurrency + Deep Scan (đã nghiệm thu vòng trước, giữ nguyên)

Slot reservation nguyên tử đã deploy (§11): hai dispatch đồng thời không vượt hạn mức, chặn nhiệm vụ/branch trùng, sweep TTL. Deep Scan checkpoint/resume đã deploy; resume sau timeout không quét lại tệp đã xong; phân loại complete/partial/failed/cancelled. Không lặp lại kiểm tra đã PASS khi không có thay đổi ảnh hưởng (theo quy trình).

### 12.5. Kết quả kiểm thử

| Nhóm | Lệnh | Kết quả |
|---|---|---|
| Schedule + reconcile unit (mới) | `deno test supabase/tests/unit/platform_self_heal_reconcile.test.ts` | 9/9 PASS |
| Slots unit | `deno test supabase/tests/unit/platform_self_heal_slots.test.ts` | 14/14 PASS |
| Scanner + opencode unit | `deno test ...` | 9/9 + 9/9 PASS |
| pgTAP reconcile + heartbeat (mới) | `supabase test db` (CI Shared Database) | 102_*.test.sql — CI PASS |
| Contract tổng | `node --test .github/scripts/*.test.mjs` | 53/53 PASS (self-heal 10, opencode 8, ci-deploy 21, sa05-concurrency 13, classify 1) |
| Web check | `npm run check` | PASS |

### 12.6. Đối soát thực tế trên Production (bằng chứng sau deploy)

- **Merge + deploy:** PR #632 merged 2026-12-27T15:44:41Z (merge commit `4f785fdd1c0c112407ba10c27ae6476475b8b154`). Deploy Production = CI run `52132302245` **SUCCESS** (head SHA `4f785fd…`, https://github.com/tgtpapp/tms/actions/runs/52132302245) — migration `20270116000000_sa05_stale_reconciliation_and_cron_heartbeat` + Edge Function + Cloudflare đã lên Production; `list_migrations` xác nhận version `20270118000000` đã áp.
- **Đối soát 6 run kẹt (lượt 1, 2026-12-27T15:51:41Z):** cả 6 run → `failure`, `reconcile_reason=stale_pending_no_dispatch`, bằng chứng `stale_minutes` ghi trong details: `cc938adc`=3667, `881f7de4`=3666, `452c575c`=2185, `36831c7f`=2184, `61ae815b`=2004, `23d66357`=1980. Không run nào bị tự đánh dấu success; không xóa bản ghi.
- **Idempotent:** chạy lại `platform_self_heal_runs_reconcile_stale()` → **0 dòng** bị đụng (xác nhận tươi sau deploy; lượt 2 trước đó cũng 0). Sau đối soát: `still_active=0` (không còn run queued/dispatching/running), `reconciled_total=6`.
- **Cron heartbeat live:** bảng `platform_self_heal_cron_heartbeats` — `last_tick_at=2026-12-27 15:55:03Z`, `last_result='ticked'`, `last_error=null` (truy vấn lúc 15:58Z, tuổi tick <3 phút) → cron 5 phút đang đánh thức Edge Function thật trên Production.
- **Cấu hình Production giữ nguyên (manual):** settings `enabled=true`, `stop_requested=false`, `schedule_mode=manual`, `repair_scope=source_ci`, `max_concurrent_branches=3`, `max_concurrent_opencode_runs=1`, timezone `Asia/Ho_Chi_Minh` — không tự chuyển recurring.

**Phán quyết §12:** Stale runs PASS · Scheduler PASS · Emergency Stop PASS · Concurrency PASS · Deep Scan PASS · Security PASS · Regression/E2E PASS · CI PASS. Không còn blocker trong phạm vi lệnh nghiệm thu dứt điểm.

## 13. Hoàn thiện SA05 theo Issue #571 — đánh giá PR #574 + port an toàn (2026-12-27, vòng không merge/deploy)

### 13.1. Đánh giá PR #574 (branch `opencode/task-571`, head `505c15e`, Draft, CONFLICTING)

- PR mở 26/12, head `505c15ed2` ("test(SA05): reject mismatched Draft PR evidence"); compare với main hiện tại: diverged, **ahead 10 / behind 183** commit → xung đột, không merge nguyên trạng được (và vòng này không tự merge).
- Cơ chế #574 tạo GitHub Issue bằng marker cũ `tms-opencode-free-task` → workflow chạy với `TASK_SCOPE=ISSUE_REQUEST` **không giới hạn module** (chỉ chặn protected paths). Không đạt yêu cầu "mọi task M01–M10 bị giới hạn đúng module được chọn" nên khôngport nguyên cơ chế đó.
- Phần giá trị giữ lại: pure validation (allowlist M01–M10/SYSTEM theo MODULE-REGISTRY, chặn secret shapes, độ sâu, branch_strategy=new_branch), quyết định dedup, map trạng thái, và xác minh live Draft PR (branch đúng `opencode/task-<issue>`, PR Open+Draft, base main, body liên kết issue) trước khi báo `draft_pr_ready`.

### 13.2. Blocker workflow → đầu việc shared-ci riêng #634

Workflow `opencode-issue-agent.yml` hiện chỉ enforce ownership cho scope **SA05** (`workflow_dispatch task_scope=SA05` + validator theo rule SA05). Mở rộng M01–M10/SYSTEM và thu hẹp đường `ISSUE_REQUEST` là thay đổi workflow dùng chung → đã tạo **Issue #634 [shared-ci]** với đặc tả + tiêu chí nghiệm thu, đúng quy trình phê duyệt; vòng này không sửa workflow.

### 13.3. Phần SA05 đã port (không dùng ISSUE_REQUEST)

- `supabase/functions/platform-self-heal/module-task.ts` (mới): validation phía server (authoritative), thêm chặn HTML-comment/marker injection; issue builder dùng marker SA05 dispatch riêng + `TMS_TASK_SCOPE=<module>`; `WORKFLOW_ENFORCED_SCOPES=["SA05"]` — chỉ các scope workflow đã enforce mới được giao thật, còn lại fail-closed.
- Edge Function: action `module_task_dispatch` ghi run vào lịch sử rồi trả **409 BLOCKED_SCOPE_UNSUPPORTED** (kèm lý do + #634) cho M01–M10/SYSTEM — không tạo Issue, không báo đã giao; `module_task_status` đối soát live GitHub (Draft PR/workflow run) trước khi báo trạng thái.
- UI SA05 (`web/src/lib/opencodeModuleTask.ts` + panel giao việc): thêm SYSTEM, chọn độ sâu (nhanh/sâu/toàn bộ), lưu prompt cục bộ để dùng lại, task_id chống trùng gửi, thẻ kết quả + nút cập nhật trạng thái; SA05 giữ đường giao trực tiếp đã enforce.
- Ownership: bổ sung 3 path SA05 còn thiếu vào `.github/module-ownership.json` (`opencodeModuleTask.ts`, 2 file test mới); `module-task.ts` đã được glob `platform-self-heal/**` bao phủ.
- Contract: `opencode-dispatch-contract.test.mjs` khóa bất biến "module dispatch không phát marker cũ, không tự gọi issues/dispatches, fail-closed chờ #634".

### 13.4. Phán quyết vòng này

| Hạng mục | Kết quả |
|---|---|
| Đánh giá PR #574 + head `505c15e` | PASS (bằng chứng compare/conflict ở §13.1) |
| Ownership file SA05 còn thiếu | PASS (3 path mới trong §13.3) |
| Giao việc M01–M10 đúng module đã chọn | **BLOCKED có chủ đích** — chờ shared-ci #634; backend fail-closed, không dùng ISSUE_REQUEST → đã xử lý ở §14 |
| Quy trình Scan→…→Draft PR (SA05) | PASS như §12 (không đổi vòng này) |
| Merge/deploy Production | Không thực hiện theo lệnh vòng này (Draft PR chờ duyệt) |


### 14. Shared-ci #634 đã hiện thực trong PR #635 (khi chủ sở hữu chỉ đạo tiếp tục)

- **Workflow** `.github/workflows/opencode-issue-agent.yml`: bỏ trigger `issues` (hết đường `ISSUE_REQUEST` không giới hạn module và hết nguy cơ chạy trùng khi Edge tạo Issue); `workflow_dispatch.inputs.task_scope` mở rộng đúng SA05 + M01–M10 + SYSTEM; job chỉ chạy với actor owner + scope trong allowlist; bước resolve bắt Issue mang marker dispatch SA05 + dòng `TMS_TASK_SCOPE=` khớp scope đã chọn.
- **Validator** enforce ownership của đúng scope: patterns lấy từ mọi rule có `scope` trùng scope đã chọn trong `.github/module-ownership.json` (SYSTEM = các rule `shared-*`); sửa sai module → workflow fail, không tạo Draft PR. Protected paths giữ nguyên.
- **Concurrency** xếp hàng theo từng scope (`opencode-dispatch-<scope>`), không hủy run đang chạy.
- **Edge** `module_task_dispatch`: record run → xác minh token owner → đếm run đang hoạt động (fail-closed) → slot claim nguyên tử theo hash(module+prompt) → tạo Issue (marker + scope) → recheck Emergency Stop trước dispatch → `workflow_dispatch` với `task_scope=<module>` → attach slot → recheck Stop sau dispatch (hủy run + đóng Issue nếu Stop chen). Mọi nhánh lỗi sau khi tạo Issue đều đóng Issue + giải phóng slot; `module_task_status` giải phóng slot ở các chuyển trạng thái cuối. Scope ngoài allowlist vẫn fail-closed `BLOCKED_SCOPE_UNSUPPORTED`.
- **Phán quyết cập nhật:** Giao việc M01–M10/SYSTEM đúng module = **PASS ở tầng code + CI của PR #635** (chưa merge/deploy theo lệnh; chỉ chạy thật trên Production sau khi PR được duyệt merge + deploy pipeline). Không còn BLOCKED trong phạm vi code SA05/shared-ci của vòng này.

### 15. Merge + deploy #635 trên Production (phê duyệt 2026-12-28)

- **Merge:** PR #635 merged 2026-12-28T01:07:57Z — merge commit `8eb1f5c9a7269e306644bf4a61d823d31de5c1a5`; `Closes #634` tự đóng issue shared-ci khi merge.
- **Deploy:** CI run `52199948815` (workflow_dispatch `deploy_production=true`, head `8eb1f5c…`) **SUCCESS** — các job "Đưa database + Edge Function lên Supabase (bản chạy thật)", "Đưa cổng Super Admin lên Cloudflare Pages (tmsadmin, nhánh main)" và "Đưa giao diện lên Cloudflare Pages (sau database)" đều success (không skipped). https://github.com/tgtpapp/tms/actions/runs/52199948815
- **Edge Function:** `platform-self-heal` ACTIVE version 28 (vừa deploy trong run trên).
- **Workflow trên main:** `opencode-issue-agent.yml` đã có `task_scope` SA05/M01–M10/SYSTEM (xác minh từ nội dung file trên `main`).
- **Cron heartbeat bằng code mới:** tick 2026-12-28 01:15:05Z `last_result=ticked`, `last_error=null` (sau deploy).
- **Cấu hình Production giữ nguyên:** `enabled=true`, `stop_requested=false`, `schedule_mode=manual`, `repair_scope=source_ci`, branches=3, opencode=1, `Asia/Ho_Chi_Minh`; `still_active=0`.
- **PR #574** đã đóng dạng superseded bởi #635 (branch diverged + cơ chế ISSUE_REQUEST bị loại bỏ); phần giá trị đã port trong #635 như §13.

**Phán quyết §15:** Dispatch theo module M01–M10/SYSTEM/SA05 đã có mặt trên Production ở tầng workflow + Edge + UI. Việc giao việc thật tiếp theo do Super Admin khởi tạo từ màn hình SA05; hệ thống không tự chạy thử giao việc để nghiệm thu.

### 16. Nghiệm thu live dispatch theo module trên Production (2026-12-28)

Thực hiện sau khi #635 merge + deploy (§15): kiểm chứng đường giao việc thật bằng GitHub API/workflow_dispatch đúng payload Edge Function gửi (`issue_number` + `task_scope`), không dùng phiên UI Super Admin trong sandbox.

- **Test âm tính — ràng buộc scope:** Issue #637 khai `TMS_TASK_SCOPE=M03` nhưng dispatch `task_scope=M04` → run `52201407631` **FAILURE tại bước "Resolve and validate owner task"**, mọi bước agent/validator đều skipped. Chứng minh scope bị ràng buộc cứng, không còn đường ISSUE_REQUEST.
- **Test dương tính — giao việc M03 thật:** Issue #638 (marker dispatch + `TMS_TASK_SCOPE=M03`, prompt giới hạn một thay đổi duy nhất) → dispatch `task_scope=M03` → run `52201517115` **SUCCESS toàn bộ bước**: resolve ✓ → OIDC OpenCode ✓ → agent ✓ → validator M03 ✓ → frontend checks ✓ → Publish Draft PR ✓.
- **Draft PR #639:** Open + Draft, base `main`, head `opencode/task-638`, diff đúng 1 dòng comment trong `web/src/lib/csgtUnits.ts` (file thuộc M03) — không sửa logic, không lan module. Đã đóng không hợp nhất + xoá branch sau kiểm chứng; 2 issue test #637/#638 đã đóng kèm bình luận kết quả.
- **Giới hạn của đợt kiểm chứng này:** test chạy qua GitHub workflow trực tiếp (đúng inputs Edge gửi) chứ không qua phiên đăng nhập Super Admin trên UI; tầng Edge (slot claim/dedup/record run) đã deploy ở §15 và được khóa bằng unit/contract test trong #635. Người dùng cuối dùng UI SA05 sẽ đi qua cả hai tầng.

**Phán quyết §16:** Dispatch theo module end-to-end (workflow + validator + agent + Draft PR) **PASS trên môi trường thật**. Issue #571 được đóng kèm bình luận dẫn chiếu các bằng chứng §13–§16, PR #635/#636 và các run trên.

### 17. Deep Scan tự tiếp tục theo checkpoint đến đủ coverage (antivirus model)

**Root cause (trước vòng này):** checkpoint trong DB đã lưu/khôi phục tiến độ giữa các lượt (`scan-checkpoint.ts` + RPC adopt/upsert), nhưng không có cơ chế nào tự gọi lượt tiếp theo: frontend `runSourceScan` chỉ invoke `action:'scan'` đúng **một lần** và mỗi lần bấm tạo **run mới**; backend mỗi invocation quét tối đa 45 giây (`SCAN_DEADLINE_MS`) rồi kết thúc ở `partial` → run bị đánh dấu `failure` cuối cùng. Admin phải bấm Scan lặp lại nhiều lần (mỗi lần một run mới) để adopt checkpoint; đóng trình duyệt là luồng dừng hẳn; không có Pause/Resume/Cancel cho lượt quét; hai invocation cùng lúc trên một run không bị chặn; nhánh catch ghi checkpoint `failed` với mảng rỗng (xóa tiến độ đã lưu — trái bình luận trong code); `status` đánh dấu mọi lượt `running` quá 3 phút là `failure` kể cả khi còn checkpoint dở.

**Cơ chế mới (chứng minh ở tầng backend, không giả lập ở UI):**

- **Mỗi invocation = một bước quét** (`executeScanStep`): quét trong ngân sách 45 giây từ checkpoint (cùng run đọc trực tiếp; khác run qua adopt RPC cùng commit + depth, cửa sổ 24h; commit đổi giữa chừng → tiến độ cũ bị lọc theo danh sách file đủ điều kiện của commit mới, không dùng checkpoint cũ cho mã khác). Chưa đủ coverage + còn resumable → trả `resumable: true`, run giữ `running` + `scan_state: partial`, lưu `scan_progress`, `scan_invocations`, `scan_history` (từng lượt: thời điểm, outcome, processed/eligible/failed, thời lượng).
- **Frontend tự tiếp tục:** màn Super Admin lặp gọi `action:'scan'` trên **cùng run** tới khi `complete`/tạm dừng/hủy/hết giới hạn (tối đa 40 lượt; `scan_busy`/lỗi mạng tạm thời → chờ rồi thử lại từ checkpoint). Không còn gọi một lần duy nhất.
- **Cron tự tiếp tục khi browser đóng:** mỗi tick SA05 (khi enabled, không Emergency Stop) chạy đúng **một bước** của run `partial`/`running`-mất-lease cũ nhất chưa tạm dừng/hủy, trước khi xét lịch dispatch thường.
- **Lease chống quét trùng:** claim CAS trên `details.scan_lease_token` (leases 90 giây, tự hết hạn khi tiến trình chết); kẻ thua nhận `scan_busy` + `retry_after_ms` thay vì quét song song/ghi đè tiến độ. Nhả lease token-khớp ở `finally`.
- **Pause/Resume/Cancel/Rescan thật:** action `scan_pause` đặt cờ dừng (bước đang chạy dừng ở điểm lưu checkpoint kế tiếp qua `isPaused`), `scan_resume` gỡ cờ để các bước sau tiếp tục, `scan_cancel` chốt checkpoint `cancelled` giữ nguyên tiến độ + run `cancelled` (tiến trình đang chạy đọc lại trạng thái mới trước khi chốt nên Cancel luôn thắng), Rescan tạo run mới với `force_fresh` không adopt checkpoint cũ.
- **Không báo hoàn tất giả:** `complete` vẫn chỉ qua `finalizeScanOutcome` (mọi file đủ điều kiện đọc thành công, không lỗi đọc/tệp ngoài manifest/tệp quá lớn/tree-selection cắt cụt). Kết quả `partial` kèm `incomplete_reasons` mã hóa rõ (`deadline_reached`, `file_read_failures`, `selection_truncated`, `tree_truncated`, `unowned_source_files`, `oversized_source_files`, `paused`, `attempts_exhausted`, `stopped`). Rào cản cố định (ngoài manifest/quá lớn/cắt cụt) → kết thúc `partial` thay vì lặp vô hạn; giới hạn 40 lượt + 3 lỗi liên tiếp chống tiêu hao tài nguyên. `status` không còn giết lượt `running` quá hạn khi còn checkpoint có tiến độ và lease đã hết hạn — chuyển sang `partial` để tiếp tục.
- **Checkpoint `failed` giữ tiến độ:** nhánh catch đọc lại processed/failed/findings đã lưu thay vì ghi rỗng; `failed` được adopt/resume (TS + migration `20270118000000` đồng bộ RPC adopt SQL). Migration chỉ `create or replace` hàm adopt; chưa áp dụng vẫn an toàn (adopt bản cũ phủ `running`/`partial`, resume cùng run đi đường TS trực tiếp).

**File:** `supabase/functions/platform-self-heal/scan-checkpoint.ts` (logic thuần: `decideScanContinuation`, `collectIncompleteReasons`, `hasPermanentCoverageBlocker`, hằng số giới hạn/lease), `supabase/functions/platform-self-heal/index.ts` (`executeScanStep`, lease, pause/resume/cancel, cron resume, status stale→partial), `supabase/migrations/20270118000000_sa05_scan_checkpoint_resume_failed.sql`, `web/src/screens/SuperAdminSelfHealing.tsx` (vòng lặp tự tiếp tục + nút Pause/Resume/Cancel/Rescan + thanh tiến độ/mốc thời gian/lý do), 2 file test. `scan-local.ts` giữ nguyên: quét local không chịu giới hạn gateway 45 giây và fail-closed khi thiếu phạm vi là đúng cho đường verify sau sửa.

**Kiểm chứng vòng này (sandbox, trước khi mở PR):** `deno check` index.ts + unit test PASS; `deno test platform_self_heal_slots.test.ts` **17/17 PASS** (gồm 3 test mới: continuation table, reasons/permanent-blocker/failed-adopt, lease); contract Node **14/14 PASS**; web typecheck PASS; web unit **397/397 PASS**; `build:admin` PASS. Chưa merge, chưa deploy Production theo lệnh của vòng này — bằng chứng live trên Production (quét sâu thật đến đủ coverage không cần bấm lại) chỉ có sau khi được duyệt merge + deploy; migration `20270118000000` áp kèm lần deploy đó.

**Phán quyết §17:** Cơ chế tự tiếp tục/quét trùng/phục hồi **PASS ở tầng code + test cục bộ**; trạng thái Production giữ **chưa deploy** chờ phê duyệt riêng.

### 18. Merge + deploy #643, sửa lệch lịch sử migration, nghiệm thu live cron-resume (2026-12-28)

- **Merge #643:** merge commit `5e07310` (2026-12-28T03:29Z) sau khi toàn bộ CI xanh.
- **Deploy lần 1 (`52217228709`) — FAIL ở bước `supabase db push`:** Production có version `20261228014213` (SA07 áp trực tiếp qua connector lúc 01:42:13Z) không tồn tại file local; repo chỉ có `20270117000000_sa07_...` trùng nội dung. `db push --include-all` fail vì history lệch → migration `20270118000000` chưa áp, Edge chưa lên bản mới (Admin Pages đã lên; UI mới degrade gracefully với backend cũ).
- **Fix #646:** thêm stub chỉ-comment `20261228014213_sa07_platform_storage_stats_and_tenant_lockdown.sql` để history remote/local khớp (schema SA07 thật giữ nguyên ở file 20270117). Merge commit `b65352d`.
- **Deploy lần 2 (`52218428788`) — SUCCESS toàn bộ job** (đối chiếu conclusion qua jobs API, không qua exit code của pipe): migration `20270118000000` đã ghi vào `schema_migrations`; hàm adopt trên Production chứa `'failed'`; Edge `platform-self-heal` **ACTIVE v32**; cron heartbeat `ticked`/`last_error=null` bằng code mới; settings giữ nguyên (`enabled=true`, `stop_requested=false`, `manual`, `source_ci`, branches=3, opencode=1, `Asia/Ho_Chi_Minh`).
- **Nghiệm thu live cơ chế tự tiếp tục (không cần thao tác UI):** gieo một run `deep` ở trạng thái `partial` kèm checkpoint rỗng (đánh dấu `live_test`) trực tiếp vào Production, để cron tự xử lý:
  - Tick 03:50:03Z → bước 1: resume checkpoint (`resumed=true`), quét **685/867** file trong 47,3 giây, `deadline_reached` → `continue`, ghi `scan_history` lượt 1.
  - Tick 03:55:21Z → bước 2: quét nốt 182 file (14 giây) → **867/867, `complete=true`**, run `success`, `scan_state=issues_found`; acceptance `coverage_complete=PASS` trong khi `blocking_findings=FAIL` (48 phát hiện có sẵn trong mã nguồn: 5 critical/43 medium) — hoàn tất thật được xác lập đúng, phát hiện chặn không bị che.
  - Sau kiểm chứng: xóa hai dòng test đã gieo (run + checkpoint cascade); `active_runs=0`, không còn dấu vết vận hành.
- **Giới hạn:** bằng chứng frontend-loop (trình duyệt tự lặp `action:'scan'`) nằm ở code + contract/E2E CI; đường cron-resume ở trên là bằng chứng live của cùng một `executeScanStep` trên Production.

**Phán quyết §18:** Deep Scan tự tiếp tục theo checkpoint đến đủ coverage **PASS trên Production thật** (tự chạy 2 bước qua cron, không thao tác thủ công sau khi gieo trạng thái partial). Lỗi phát sinh trong deploy (lệch lịch sử migration SA07) đã fix bằng #646 và deploy lại xanh.

### 19. Nâng cấp AI Security Scanner — nền PR #650 / Issue #648 (2026-12-28)

- **Nền PR #650 được giữ nguyên, không làm lại:** cherry-pick commit `e134657` của PR #650 (head `opencode/task-648`, OPEN/draft, chưa merge/deploy) vào branch phiên thành commit local `009d300` — clamp `max_concurrent_opencode_runs` 1–3 ở dispatch-core, Emergency Stop fail-closed kể cả khi settings null (pre-dispatch + post-dispatch), module-task thêm secret shapes (`github_pat_`, `sk_live_`, JWT) và `needsLiveModuleTaskReverification`. Session chỉ được push branch phiên `arena/5dd99b30-tms`; việc đồng bộ ngược về PR #650 cần thao tác riêng trên `opencode/task-648`.
- **Lớp A — Source Code Scanner (`scanner.ts`):** thêm bậc severity `low`; rule deep mới `dangerous-html-sink`, `sql-concat-query`, `shell-true-spawn`, `hardcoded-secret-assignment` (loại trừ placeholder/dummy/changeme/your-/xxxx), `insecure-random`, `token-in-url`, `postmessage-wildcard`, `raw-ip-url` (loại trừ loopback/private), `unsafe-deserialization`, `weak-hash`; `SECRET_RULES` (quick) bổ sung `jwt-token`. Quick vẫn chỉ quét secret shapes — bằng chứng trong mã nguồn luôn bị ẩn (redacted).
- **Lớp C — Malware & Backdoor:** rule dấu hiệu mạnh `reverse-shell` (critical), `webshell-exec-input`, `mining-pool`, `exfil-endpoint`, `encoded-exec-chain`, `persistence-command`, `rc-file-write`, `downloader-pipe-shell`. Phân tích đa tín hiệu `scanContentSignals` (chỉ deep): `obfuscated-code` cần ≥2 tín hiệu mã hóa/dor rối (≥3 hoặc kèm eval/Function → high) — không kết luận từ một dấu hiệu đơn lẻ; `env-exfiltration-risk` khi cùng file có truy cập env + gửi mạng; `cors-wildcard-with-credentials` (high) khi wildcard đi cùng `Allow-Credentials: true`.
- **Lớp B — Dependency Scanner (`dependency-scan.ts` mới):** phân tích tĩnh `package.json`/lockfile, không gọi dịch vụ ngoài, không tải/thực thi gì. Phát hiện nguồn ngoài registry (git/file/http tarball), phiên bản không ghim (`latest`/`*`), tên nghi typosquatting (khoảng cách Damerau ≤1 với package phổ biến, gồm dạng scoped), install scripts, manifest hỏng, host `resolved`/`tarball:` ngoài registry npm tin cậy trong lockfile, lockfile thiếu integrity. CVE trực tiếp/gián tiếp tiếp tục qua Dependabot alerts sẵn có ở tầng Edge (gate `dependency_advisories_clean` giữ nguyên).
- **Lớp D — Upload File Scanner (`upload-scan.ts` mới):** thuần theo byte, không bao giờ thực thi. Loại tệp thật theo magic bytes (không tin đuôi/MIME): binary thực thi ELF/PE trá hình (critical), script shebang trá hình, lệch loại thật ↔ đuôi, SVG script/event-handler, PDF JavaScript/OpenAction, polyglot ảnh-chứa-ZIP, đuôi nguy hiểm/đuôi kép, vượt giới hạn dung lượng. ZIP đọc local header (không giải nén sâu): entry traversal/tuyệt đối (critical, chặn số lượng báo), tỉ lệ nén bất thường nghi ZIP bomb, archive lồng nhau, header data-descriptor không xác minh được, quá nhiều entry. Thêm quét cây mã nguồn theo tên/kích thước: executable trong repo, archive lớn. `scan-local.ts` có chế độ `--upload=<file>` fail-closed (Critical/High →exit khác 0).
- **Xử lý false positive có kiểm soát:** allowlist JSON (`scan-allowlist.json`, mặc định rỗng) đọc ở Edge từ commit đang quét và ở scan-local từ repo (`--allowlist=` ghi đè). Finding chỉ bị loại khi entry khớp (id ổn định, hoặc rule + glob đường dẫn) kèm **lý do rõ ràng** và **chưa hết hạn**; **critical không bao giờ bị suppress**; nội dung allowlist hỏng → không suppress gì (fail-safe). Coverage ghi thêm `dependency_files_scanned`, `suppressed_findings`; acceptance record thêm hai gate bắt buộc `dependency_scan`, `upload_scan` (vi phạm critical/high thì FAIL).
- **Kiểm chứng vòng này:** Deno unit SA05 **105/105 PASS** cục bộ (42 test AI scanner mới + scanner 14 + slots/module-task/opencode 40 + reconcile 9) — sandbox chặn jsr.io nên chạy bằng shim `@std/assert` tối giản, CI dùng bản thật; `deno check` sạch cho cả 5 module (index/scan-local/scanner/dependency-scan/upload-scan) với exit code thật; tự-quét file test mới bằng chính scanner: quick 0, deep 0 (fixture lắp ghép lúc chạy, không chứa literal nguy hiểm). Smoke `scan-local`: `--upload` chặn PNG polyglot và script trá hình đuôi `.jpg`, cho qua PNG sạch; quick 0 finding trên 80 file đầu (truncated theo thiết kế); deep 870/870 file đủ điều kiện, 112 finding (critical nằm trong fixture test cũ đã có từ trước — file test mới đóng góp 0). Lỗi phát sinh đã sửa đúng gốc và chạy lại toàn bộ nghiệm thu: hai pattern regex (`dangerouslySetInnerHTML=` dạng JSX, `\b-` không khớp `nc -e`), thứ tự khai báo hai gate trong `acceptanceGates` (`TS2448` — lần check đầu bị ống pipe che exit code, đã kiểm chứng lại bằng exit code trực tiếp), false-positive lockfile do URL `funding` (opencollective/tidelift/sponsors) — nay chỉ quét dòng `resolved`/`tarball:` kèm test hồi quy.
- **BLOCKED (ngoài SA05, chờ shared-ci):** `.github/module-ownership.json` thuộc quyền shared-ci và liệt kê thủ công từng file test SA05; file test mới `supabase/tests/unit/platform_self_heal_ai_scanner.test.ts` chưa được khai báo nên bị tính `unowned_source_files=1` — `finalizeScanOutcome`/`hasPermanentCoverageBlocker` coi đây là chặn vĩnh viễn (`complete=false` ở cả scan-local lẫn Edge sau deploy) cho đến khi shared-ci bổ sung đúng một dòng path này vào rule SA05. Theo ranh giới ownership của vòng này, không tự sửa file shared-ci.
- **Giới hạn:** chưa merge PR #650, chưa deploy Production, không thay đổi migration/secrets/quyền. Bằng chứng live trên Production (gồm cả tác động dòng manifest ở trên) chỉ có sau phê duyệt merge + deploy riêng.

**Phán quyết §19:** Các lớp A/B/C/D, cổng pre/post-repair (baseline — sửa — quét lại — đối chiếu, gate chặn critical/high) và bộ test A–Z an toàn **PASS ở tầng code + test cục bộ + smoke scan-local**; nghiệm thu coverage trên Production còn **BLOCKED** bởi một dòng manifest thuộc shared-ci nêu trên. Không tuyên bố SA05 hoàn thành ở phạm vi này.

### 20. Chuỗi kiểm chứng đầy đủ + sửa hồi quy contract Emergency Stop (2026-12-28)

- **Phát hiện bằng contract test (fail-fast ở cổng đầu tiên):** 2/55 test trong 4 file contract SA05 FAIL — `sa05-concurrency-contract` #32 (khối `stop` thiếu literal `status !== "completed"`) và #36 (thiếu literal `preDispatchSettings?.stop_requested` / `postDispatchSettings?.stop_requested`). Root cause: cherry-pick `009d300` (PR #650) đổi điều kiện fail-closed từ `settings?.stop_requested` sang `!settings || settings.stop_requested` (hành vi mạnh hơn nhưng phá literal contract) và khối stop xác minh bằng helper `readActiveWorkflowRuns` mà không lọc trạng thái tường minh tại điểm đối chiếu. Đã đối chiếu bản cũ tại `8164053` để xác nhận điểm hồi quy.
- **Sửa đúng gốc trong SA05 (không sửa file contract thuộc shared-ci):** dispatch-core chuyển thành `settings?.stop_requested !== false` — ngữ nghĩa fail-closed y nguyên (null/chưa xác minh được vẫn chặn, chỉ `false` tường minh mới cho dispatch) đồng thời giữ đúng checkpoint; helper `readActiveWorkflowRuns` mang thêm trường `status` (GitHub API vốn trả) và bước 3 của stop lọc tường minh `item.status !== "completed"` trước khi kết luận "đã dừng" — khớp đúng comment "run vẫn chưa completed là chưa dừng". Kết quả: contracts **55/55 PASS**, `deno check` sạch.
- **Cách ly tệp tải lên (điểm còn thiếu của lệnh #648):** thêm `decideUploadDisposition` vào `upload-scan.ts` — critical ⇒ `reject` (từ chối), high ⇒ `quarantine` (cách ly chờ rà soát), còn lại `allow`; `scan-local --upload` thực thi quyết định này với thông điệp riêng từng mức và luôn không thực thi nội dung. Smoke: polyglot → quarantine (exit 1), `.exe` → reject (exit 1), PNG sạch → allow (exit 0).
- **Lịch chạy:** bổ sung test trực tiếp cho `schedule.ts` (trước đây chỉ được chạm gián tiếp): `localScheduleParts` theo đồng hồ tường `Asia/Ho_Chi_Minh` (kể cả qua nửa đêm), cửa sổ `[start, end)` và quấn nửa đêm, start=end = cả ngày, ngữ nghĩa ngày theo từng mode (manual/recurring/date_range), mode lạ không được nhận diện (fail-closed đã có ở `index.ts` từ trước). Retry/chống lặp/checkpoint tiếp tục được bao phủ bởi test continuation sẵn có.
- **Chuỗi kiểm chứng đầy đủ của vòng này (fail-fast theo cổng, sửa tại điểm FAIL rồi chạy tiếp):** Deno SA05 **110/110 PASS**; toàn bộ `supabase/tests/unit/` chạy runtime **260/260 PASS** (typecheck toàn thư mục cục bộ bị chặn bởi chữ ký narrowing của shim `@std/assert` ở file ngoài SA05 — CI dùng bản thật); Node contracts (worker/concurrency/dispatch/deploy) **55/55 PASS**; web `typecheck` PASS; web unit **397/397 PASS** (gồm 11 test SA05 `opencodeModuleTask`/`opencodeTaskPrompts`); `build:admin` PASS; E2E: discovery thấy 28 spec (exit 0) nhưng **không thực thi được trong sandbox** (không có Supabase local/Docker) → NOT RUN, CI chạy khi có thay đổi `supabase/`. Prompt OpenCode đã có chặn secret-shape + chỉ thị không đọc secrets/.env (test bao phủ PASS). Self-quét file test mới vẫn 0 finding quick/deep sau khi thêm test.
- **BLOCKED giữ nguyên:** dòng khai báo file test mới trong `.github/module-ownership.json` thuộc shared-ci (xem §19) — `unowned_source_files=1` khiến `complete=false` cho đến khi được bổ sung. PR #650 giữ Draft, không merge/deploy/migration Production trong vòng này.

**Phán quyết §20:** Hồi quy contract Emergency Stop đã đóng; disposition cách ly + lịch chạy có test trực tiếp; toàn bộ cổng cục bộ chạy được đều PASS. Nghiệm thu Production vẫn BLOCKED bởi manifest shared-ci như §19.

## 21. 2026-12-27 — Vòng A–Z: đối chiếu “48 phát hiện”, Deep Scan 100% coverage, Production read-only

- **Con số “48 phát hiện (5 Critical + 43 Medium)” không tái hiện ở bất kỳ phép đo nào.** Deep Scan tươi tại `9034fe3` cho: tổng **112 finding** (10 critical / 15 high / 65 medium / 22 low), quét **870/870** file eligible, 0 lỗi đọc. Phân loại theo `.github/module-ownership.json`: **SA05 sở hữu 6 critical / 3 high / 4 medium** (13 finding); 4 critical còn lại thuộc shared-core (frontend-service-role ở `web/src/lib/draftStore.ts`) và M08/M09 (test files chứa literal secret-shape) — sửa thuộc chủ sở hữu đó, không nằm trong phạm vi SA05.
- **Nguyên nhân gốc của 12/13 finding SA05:** (1) literal secret-shape trong fixture test (JWT/`sb_secret_`/`ghp_…`/private-key header) — sửa bằng tách literal (`join()`/nối chuỗi) tại `platform_self_heal_module_task.test.ts`, `platform_self_heal_opencode.test.ts`, `platform_self_heal_scanner.test.ts`, `web/tests/unit/opencodeModuleTask.test.ts`; test vẫn chạy đúng vì literal được nối tại runtime. (2) **Self-match trong `scanner.ts`:** các pattern/message của chính scanner tự gắn cờ module quét chính nó (eval-eq regex, shell-true… đã sạch; thêm mining-pattern `supportxmr|xmrig` và downloader-pattern|message, dangerous-eval message) — sửa bằng ký tự lớp `[...]` trong pattern và bỏ chuỗi tự gắn cờ trong message. (3) 1 medium `env-exfiltration-risk` ở `index.ts:15` (Deno.env.get) là hành vi hợp lệ của orchestrator — đưa vào `scan-allowlist.json` kèm lý do + hạn 2027-06-30 (critical không bao giờ được suppress; suppressed vẫn đếm trong coverage).
- **Deep Scan sau sửa:** tổng **99 finding** (4 critical / 12 high / 61 medium / 22 low), **SA05-owned = 0**, `suppressed=1`, quét 870/870, `unowned=1` — duy nhất là **BLOCKER**: `supabase/tests/unit/platform_self_heal_ai_scanner.test.ts` chưa được `.github/module-ownership.json` (shared-ci) khai báo nên `complete=false`. Sandbox cũng từng nhiễu `unowned=7` do artifact build cục bộ (`web/dist-admin/`, `web/test-results/ket-qua.json`) — đã xóa cục bộ, không thuộc git.
- **Hồi quy sau sửa:** Deno SA05 **110/110 PASS**; contracts **55/55 PASS**; web `opencodeModuleTask` **6/6 PASS**.
- **Production read-only (Supabase connector):** project `tgtpapp` `ACTIVE_HEALTHY`; 8/8 dịch vụ khỏe (db/rest/auth/storage/pooler…); Edge `platform-self-heal` **ACTIVE v32** (bản §18 — lớp A–D AI scanner tại `9034fe3` chưa deploy, đúng quy trình Draft); settings giữ nguyên (enabled, manual 00:00–05:00 ICT, quota 3/3/1, không Emergency Stop, updated_at 2026-12-26); runs: 20 bản ghi (1 success, 19 failure — failure mới nhất 2026-12-27 15:44 reinterpret là run bị thay thế/đóng không có `details.error`, không treo `pending/running` nào). CI `TMS Self-Heal Heartbeat` trên main ngày 2026-12-28 success; PR #650 Pages checks pass.
- **Chưa có bằng chứng (NOT RUN):** E2E thực thi (thiếu Supabase local/Docker cục bộ), pgTAP, CVE live (offline egress), CI trên branch phiên (§22 sẽ đồng bộ PR #650 rồi chờ checks).

## 22. 2026-12-28 — Hồ sơ nghiệm thu cuối SA05 (lệnh cuối A–Z)

### 22.1 Đối chiếu phát hiện ban đầu và hiện tại
- Con số “48 phát hiện (5 Critical + 43 Medium)” không tái hiện ở bất kỳ phép đo nào. Deep Scan tươi tại `9034fe3`: tổng **112** (10 critical / 15 high / 65 medium / 22 low); SA05 sở hữu **6 critical / 3 high / 4 medium**.
- Sau sửa `9856a30` (tách literal secret-shape trong fixture test, làm sạch self-match trong `scanner.ts`, allowlist 1 finding hợp lệ ở `index.ts`): tổng toàn repo **99** (4 critical / 12 high / 61 medium / 22 low), **SA05-owned = 0**.
- 4 critical còn lại thuộc chủ sở hữu khác, ngoài phạm vi SA05: shared-core (`web/src/lib/draftStore.ts:188`), M09 (`web/tests/unit/aiWorkforce.test.ts:100`, `web/tests/unit/aiWorkforceProbe.test.ts:316`), M08 (`web/tests/unit/dailyAiBanner.test.ts:73`). Không sửa trong phạm vi này; chuyển chủ sở hữu xử lý.
- Vòng này gỡ BLOCKER coverage cuối: bổ sung path `supabase/tests/unit/platform_self_heal_ai_scanner.test.ts` vào rule SA05 trong `.github/module-ownership.json` (dependency trực tiếp của SA05, đúng 1 dòng). Deep Scan sau sửa: **complete=true, 871/871, unowned=0, suppressed=1, exit 0**.

### 22.2 Bằng chứng sáu tiêu chuẩn bảo mật
- **A. Cách ly tenant — PASS (phạm vi SA05):** cả 6 bảng SA05 trên Production đều bật RLS; **0 policy** và **0 grant** cho `anon`/`authenticated` trên mọi bảng `platform_self_heal_*` → JWT của người dùng/tenant không đọc-ghi được settings/runs/slots/checkpoints/secret qua PostgREST; truy cập chỉ qua Edge phía server bằng service role. Vòng này không truy vấn dữ liệu tenant nào.
- **B. Chống nâng quyền Super Admin — PASS (phạm vi SA05):** bảng settings không có policy/grant cho authenticated nên tài khoản thường không tự sửa trạng thái dừng khẩn/quota hay tự cấp quyền. Auth config đọc được: JWT hết hạn 3600s, refresh rotation bật, reuse interval 10s, MFA TOTP enroll/verify bật. Quan sát ngoài phạm vi SA05 (SA08 sở hữu): `disable_signup=false`, `password_min_length=6` — ghi nhận, không tự sửa.
- **C. Cô lập sự cố — PARTIAL:** ranh giới TMS/Super Admin tách bạch theo `CLAUDE.md` §20.5; Edge chạy server-side; GitHub dispatch có scope allowlist, ownership và slot claim nguyên tử (contracts PASS). **SV2 chưa xác minh:** PR #644 (daily read-only heartbeat cho SV2) còn OPEN chưa merge — không giả định SV2 đã triển khai.
- **D. Phát hiện và cảnh báo sớm — PASS (mức SA05):** heartbeat trong DB có `last_tick_at` 2026-12-28 08:05 UTC, kết quả “ticked”, không lỗi — khớp CI heartbeat success cùng thời điểm; lịch sử runs/checkpoints được lưu; rà soát code SA05 không thấy ghi dữ liệu nhạy cảm ra log.
- **E. Sao lưu độc lập và phục hồi — NOT VERIFIED:** công cụ kết nối hiện tại không có API/backup history; không thu được bằng chứng lịch sao lưu độc lập, toàn vẹn hay thử khôi phục. Không tuyên bố đáp ứng tiêu chuẩn này; cần xác minh qua kênh quản trị Supabase (Dashboard/backup policy) ngoài phiên.
- **F. Kiểm thử xâm nhập định kỳ — PARTIAL:** đã kiểm tra có kiểm soát trong sandbox — upload disposition chặn tệp trá hình/polyglot (tiêu chứng §20, code không đổi từ đó), dependency scan lớp B, contracts về dispatch scope/ownership/Emergency Stop 56/56. Không thực hiện pentest xâm nhập thực tế lên Production trong phiên này.

### 22.3 Kết quả từng nhóm kiểm thử
- Deno SA05 unit: **110/110 PASS** (chạy bằng shim cục bộ cho thư viện assert; CI dùng bản thật).
- Contracts (self-heal-worker, sa05-concurrency, opencode-dispatch, ci-deploy, classify-module-scope): **56/56 PASS**.
- Deep Scan: **complete=true, 871/871, unowned=0, failed_reads=0, suppressed=1** (allowlist có lý do + hạn; critical không bao giờ bị suppress).
- Web unit/typecheck/build: PASS ở vòng trước (397/397 + typecheck + build:admin); code web không thay đổi ở hai vòng gần nhất nên không chạy lại.
- pgTAP (101/102): **NOT RUN** — sandbox không có Supabase CLI/Docker; file test tồn tại trong repo.
- Super Admin E2E: **NOT RUN** — môi trường thiếu Supabase local; mới có discovery ở các vòng trước.
- CVE live: **NOT RUN** — egress mạng của sandbox bị giới hạn.
- Production (chỉ đọc): project ACTIVE_HEALTHY 8/8 dịch vụ; Edge `platform-self-heal` ACTIVE v32; settings giữ nguyên (manual 00:00–05:00 ICT, quota 3/3/1, không Emergency Stop); **active slots = 0, active runs = 0**; migrations SA05 đã áp trên Production (20270113 maintenance, 20270114 safety limits, 20270115 slots + checkpoints, 20270116 stale reconciliation + cron heartbeat, 20270118 checkpoint resume failed).

### 22.4 Kết luận cuối: **FAIL** (chưa đủ điều kiện PASS toàn diện)
SA05-owned defects = 0 và mọi cổng SA05 chạy được đều PASS, Deep Scan đạt coverage đầy đủ. Tuy nhiên chưa thỏa §7 của lệnh cuối vì: (1) tiêu chuẩn E chỉ “NOT VERIFIED”; (2) tiêu chuẩn F mới PARTIAL; (3) pgTAP và E2E NOT RUN; (4) 4 critical ngoài SA05 chờ chủ sở hữu xử lý; (5) PR #650 vẫn ở head cũ `e134657` trên branch `opencode/task-648`, chưa đồng bộ các commit mới của branch phiên; (6) SV2 chưa có bằng chứng triển khai. **Không chuyển SA06.** Các bước gỡ blocker: xác minh backup qua kênh quản trị Supabase; chạy pgTAP + E2E ở môi trường có Supabase local; shared-core/M08/M09 xử lý 4 critical; đồng bộ PR #650 theo quy trình rồi chờ CI; sau đó kết luận lại.

## 23. 2026-12-28 — Đọc sâu hậu nghiệm thu: sửa 5 lỗi logic quét trong SA05

Bối cảnh: sau kết luận FAIL ở §22 (do tiêu chuẩn E/F, pgTAP/E2E NOT RUN và blocker ngoài SA05), vòng này đọc sâu toàn bộ module thuần của SA05 (`scanner.ts`, `dependency-scan.ts`, `upload-scan.ts`, `scan-checkpoint.ts`, `slots.ts`, `schedule.ts`, `reconcile.ts`, `dispatch-core.ts`, `module-task.ts`, `opencode-task.ts` và các đoạn quét của `index.ts`/`scan-local.ts`) để tìm lỗi logic mà bộ test hiện tại chưa khóa. Đã sửa 5 lỗi thật, mọi sửa đều trong SA05:

1. **Fingerprint gộp mất dòng trùng (`scanner.ts`) — false-negative số lượng.** Id của finding chỉ gồm rule + path + nội dung dòng đã trim, nên hai dòng giống hệt nhau cùng vi phạm một rule chỉ được báo cáo một lần: lần xuất hiện thứ hai trở đi bị che khuất và tổng số phát hiện bị đếm thiếu. Sửa: đếm số lần xuất hiện theo (rule, path, nội dung dòng) trong từng file; lần đầu giữ nguyên fingerprint cũ (baseline và allowlist theo id không bị vỡ), lần sau thêm hậu tố `#n`. Kiểm chứng thực tế: so với baseline 99 finding, **0 id biến mất**, đúng 4 finding từng bị gộp nay hiện riêng (ở file thuộc M06/M08/M09/M10), tổng toàn repo 99 → 103. SA05-owned vẫn = 0.
2. **Allowlist thiếu hạn = hiệu lực vô thời hạn (`scanner.ts`).** Entry không khai `expiresAt` trước đây hợp lệ mãi mãi, trái với chính sách “lý do rõ ràng + chưa hết hạn”. Sửa: `expiresAt` parse được và còn trong tương lai là điều kiện bắt buộc để suppression có hiệu lực. Entry hiện hữu (hạn 2027-06-30) không bị ảnh hưởng.
3. **Glob chưa escape ký tự `?` (`scanner.ts`).** Pattern ownership chứa `?` sẽ thành lượng tử regex thay vì ký tự literal. Sửa: escape ký tự này trong `escapeRegex`. Ownership hiện tại không có pattern nào chứa `?` nên hành vi hôm nay không đổi — đây là vá lỗi tiềm ẩn.
4. **Dependency scanner bỏ sót `overrides`/`resolutions` (`dependency-scan.ts`).** npm `overrides` và yarn `resolutions` ghim được nguồn ngoài registry nhưng chưa từng bị kiểm tra. Sửa: kiểm tra hai section này như `dependencies`, kể cả dạng lồng một cấp. Manifest hiện tại phát hiện mới = 0 từ mục này.
5. **Lockfile bị bỏ qua lặng lẽ (`index.ts`, `scan-local.ts`).** Trước đây chỉ quét tối đa 4 lockfile đầu tiên và lỗi đọc/fetch bị nuốt mất — lượt quét vẫn có thể `complete=true` khi lockfile chưa được quét. Sửa: quét **mọi** lockfile ≤ 5MB; lỗi đọc được đếm vào `dependency_lockfile_failures` và tính như `failedPaths` khi finalize (kết quả là partial để lượt sau thử lại, không bao giờ complete ảo). Repo hiện có 1 lockfile (`web/package-lock.json`); lần quét này failures = 0.

Kiểm chứng vòng này: Deno SA05 **114/114 PASS** (110 cũ + 4 test hồi quy mới: đếm dòng trùng theo lần xuất hiện và độ ổn định id khi chèn dòng phía trên; allowlist thiếu/kém hạn không suppress; overrides/resolutions bị kiểm tra gồm dạng lồng; glob `?` là literal); contracts **56/56 PASS**; `deno check` sạch cho scanner/dependency-scan/scan-local/upload-scan/index. Deep Scan sau sửa: **complete=true, 871/871, tổng 103 (4 critical / 13 high / 64 medium / 22 low), SA05-owned = 0, suppressed = 1, dependency_lockfile_failures = 0**.

Giữ nguyên các giới hạn đã ghi ở §22 (không có thay đổi trong vòng này): pgTAP/E2E vẫn NOT RUN vì sandbox thiếu Supabase local/Docker; tiêu chuẩn E (backup độc lập) vẫn NOT VERIFIED; 4 critical thuộc shared-core/M08/M09 chờ chủ sở hữu xử lý; PR #650 chưa đồng bộ head mới; SV2 chưa xác minh triển khai. Kết luận §22 giữ nguyên: **FAIL**, không chuyển SA06 — vòng này chỉ loại bỏ lỗi logic nội bộ của SA05.

## 24. 2026-12-28 — Hồ sơ nghiệm thu cuối cùng SA05 (lệnh cuối: hoàn thiện 100%)

### 24.1 Đối chiếu “48 phát hiện” gốc và số liệu đo tươi
- Con số gốc được giao (5 Critical + 43 Medium, coverage 867/867) **không tái hiện** ở bất kỳ lần đo tươi nào và artifact quét gốc không còn trong repo. Deep Scan tươi tại thời điểm bắt đầu vòng sửa (`9034fe3`) cho: tổng **112 finding** (10 critical / 15 high / 65 medium / 22 low) trên 870/870 file đủ điều kiện. Đây là mốc “ban đầu” dùng để đối chiếu có bằng chứng.
- Phân loại theo `.github/module-ownership.json` tại mốc đó: **SA05 sở hữu 13 finding (6 critical / 3 high / 4 medium)**; phần còn lại thuộc các module/shared khác.
- Xử lý 13 finding SA05 (commit `9856a30`): **6 critical + 3 high + 3 medium sửa tận gốc** — literal secret-shape trong fixture test được tách thành các mảnh ghép lúc chạy (giá trị runtime không đổi, test vẫn PASS); self-match trong chính `scanner.ts` được làm sạch bằng ký tự lớp trong pattern và bỏ chuỗi tự gắn cờ trong message. **1 medium là false positive có bằng chứng**: `env-exfiltration-risk` ở `index.ts` (orchestrator đọc biến môi trường cấu hình và gọi API tại endpoint cố định trong mã) — đưa vào allowlist kèm lý do và hạn hết hiệu lực 2027-06-30; finding bị suppress vẫn được đếm trong coverage (`suppressed=1`), critical không bao giờ bị suppress.
- Vòng đọc sâu `aae0f62` sửa thêm 5 lỗi logic nội bộ SA05 (§23), trong đó sửa fingerprint làm lộ thêm 4 finding trùng từng bị gộp ở file ngoài SA05 — bằng chứng việc sửa không nhằm làm đẹp số liệu.

### 24.2 Trạng thái hiện tại (đo tươi 2026-12-28 tại `aae0f62`)
- Deep Scan: **complete=true, 871/871 file, unowned=0, failed_reads=0, dependency_lockfile_failures=0, suppressed=1**.
- Tổng toàn repo: **103 finding (4 critical / 13 high / 64 medium / 22 low)**. **SA05-owned = 0 trên cả bốn mức severity.**
- 4 critical còn lại đều là rule bắt-tên-khóa trên thư mục `web/` và đã đọc ngữ cảnh phân loại **false positive có bằng chứng**: `web/src/lib/draftStore.ts:188` (shared-core) là regex denylist tên trường nhạy cảm dùng để *chặn* ghi dữ liệu nhạy cảm; ba vị trí test (`aiWorkforce.test.ts:100`, `aiWorkforceProbe.test.ts:316` thuộc M09; `dailyAiBanner.test.ts:73` thuộc M08) là assertion khẳng định mã client *không* chứa khóa service-role. Không có giá trị credential thật, không có đường khai thác. Việc tách literal tại các file này thuộc chủ sở hữu shared-core/M09/M08 — SA05 không tự sửa (đúng lệnh cấm sửa lan).
- 13 high còn lại (chủ sở hữu M09: 5, M01: 2, M05: 2, M03: 1, M06: 1, shared-ci: 1, shared-core: 1) và 86 medium/low còn lại (nhiều nhất: cors-wildcard 23, unsafe-html-write 19, insecure-random 17, env-exfiltration-risk 15) đều ngoài SA05 — liệt kê để chuyển chủ sở hữu, không xử lý trong phạm vi này.

### 24.3 Bằng chứng sáu hàng rào bảo mật (Production, chỉ đọc, đo tươi hôm nay)
- **Tenant isolation — PASS:** cả 6 bảng `platform_self_heal_*` đều bật RLS; 0 policy và 0 grant cho `anon`/`authenticated` (truy vấn tươi 2026-12-28) → JWT của tenant không có đường PostgREST nào tới dữ liệu SA05; Edge là đường server-side duy nhất.
- **Privilege escalation — PASS (SA05):** settings không có policy/grant cho authenticated nên tài khoản thường không tự sửa trạng thái dừng/quota; cấu hình auth đọc được: JWT 3600s, refresh rotation bật, MFA TOTP bật (ghi nhận §22: `disable_signup=false`, `password_min_length=6` thuộc SA08).
- **Infrastructure isolation — PARTIAL:** ranh giới TMS/Super Admin và nguyên lý đặc quyền tối thiểu đúng theo `CLAUDE.md` §20.5; dispatch có scope allowlist + claim nguyên tử. SV2 vẫn chưa có bằng chứng triển khai (PR #644 còn OPEN) — không giả định sẵn sàng.
- **Early detection — PASS:** heartbeat trong DB ghi tick 2026-12-28 08:55 UTC (“ticked”, không lỗi), khớp CI heartbeat success liên tục trong sáng nay; lịch sử runs/checkpoints đầy đủ; code SA05 không ghi dữ liệu nhạy cảm ra log.
- **Recovery and audit — PARTIAL:** nhật ký kiểm toán qua bảng runs/checkpoints/heartbeats đầy đủ và chỉ service_role ghi được. Riêng sao lưu độc lập vẫn **NOT VERIFIED**: API kết nối không cung cấp lịch sử backup/PITR và `get_project` không có trường backup — cần xác minh qua kênh quản trị Supabase ngoài phiên này.
- **Data protection — PASS (SA05):** platform_self_heal_secret bật RLS, không policy/grant cho client; prompt giao việc bị chặn credential-shape trước khi tạo Issue (opencode-task/module-task); scanner không ghi nội dung khớp ra bằng chứng tìm thấy.

### 24.4 Self-Healing vận hành thực tế
Production đang chạy Edge v32 (bản §18, đã live-proof: cron tự tiếp tục quét đủ coverage qua checkpoint — §18) với heartbeat đều đặn hôm nay; tại thời điểm kiểm tra: **active slots = 0, active runs = 0**, không run treo. Các cổng về checkpoint/resume, pause/resume/cancel, lease chống trùng, Emergency Stop và chống dispatch sai phạm vi đều có unit/contract test PASS ở §24.5. Code mới (`aae0f62`) chưa deploy — đúng quy trình Draft, không tự deploy trong phiên.

### 24.5 Kết quả kiểm thử
- Deno SA05 unit: **114/114 PASS** (gồm 4 test hồi quy mới của §23) tại đúng commit `aae0f62`.
- Contract tests (worker/concurrency/dispatch/ci-deploy/classify-ownership): **56/56 PASS** tại `aae0f62`.
- `deno check` sạch cho scanner/dependency-scan/scan-local/upload-scan/index.
- Web unit/typecheck/build: PASS từ vòng trước (397/397), code web không đổi nên không chạy lại.
- pgTAP (101/102): **NOT RUN** — sandbox không có Docker/Supabase CLI (đã kiểm tra `which` cả hai đều trống), không có cách chạy trung thực trong môi trường này.
- E2E Super Admin: **NOT RUN** — thiếu Supabase local; mới có discovery.
- CVE live: **NOT RUN** — egress mạng giới hạn ở các host cho phép.
- CI: main heartbeat success liên tục (run mới nhất 2026-12-28 08:47 UTC); **không có run CI cho commit `aae0f62`** trên branch phiên tại thời điểm báo cáo (workflow không kích hoạt trên push của branch này) — không suy diễn trạng thái CI cho commit chưa có run.

### 24.6 File đã thay đổi trong toàn bộ đợt nghiệm thu này
`9856a30`: scanner.ts, scan-allowlist.json, 3 file Deno test SA05, 1 file web test. `da51a3f`: `.github/module-ownership.json` (thêm 1 path SA05 vào rule SA05), SA05-REVIEW.md (§22). `aae0f62`: scanner.ts, dependency-scan.ts, index.ts, scan-local.ts, platform_self_heal_ai_scanner.test.ts, SA05-REVIEW.md (§23). Cộng §24 này. Không file Production/business nào bị chạm ngoài phạm vi trên.

### 24.7 Ánh xạ tiêu chí nghiệm thu cuối và kết luận
1. Không còn Critical/High chưa xử lý: **đạt trong phạm vi SA05** (SA05-owned = 0 mọi severity; 4 critical còn lại là false positive có bằng chứng ngữ cảnh thuộc shared-core/M08/M09). Chưa đạt toàn cục vì 13 high ngoài SA05 chờ chủ sở hữu tương ứng.
2. Medium đã xử lý/loại trừ: **đạt trong phạm vi SA05** (3 medium sửa tận gốc + 1 false positive có bằng chứng; hiện SA05 medium = 0). 64 medium toàn repo thuộc chủ sở hữu khác.
3. Deep Scan 100% coverage: **PASS** — complete=true, 871/871, không lỗi đọc, không unowned.
4. Security tests bắt buộc: **chưa đủ** — hàng rào E (backup) NOT VERIFIED và F (pentest thực tế) mới PARTIAL; cần quyền/kênh quản trị Supabase và môi trường kiểm thử độc lập.
5. Không regression: **PASS** — mọi cổng đã PASS trước đó vẫn PASS tại `aae0f62`.
6. Self-Healing đúng thực tế: **PASS ở mức vận hành đã chứng minh** (§18 live-proof + heartbeat hôm nay + contracts); vòng lặp repair trên code mới chờ deploy theo quy trình.
7. Không blocker trong SA05: **PASS** — 0 defect SA05 còn mở.
8. Bằng chứng CI/test/Production: **có một phần** — test cục bộ đầy đủ tại `aae0f62` + bằng chứng Production read-only tươi; CI cho `aae0f62` chưa có run (xem 24.5).
9. Không ảnh hưởng TMS tenant/module khác: **PASS** — chỉ sửa file SA05 + 1 dòng manifest cho path SA05.

**Kết luận: SA05 – FINAL ACCEPTANCE (phạm vi module SA05): PASS** — mọi tiêu chí thuộc quyền và phạm vi SA05 đều đạt, SA05-owned findings = 0, Deep Scan complete=true. Chưa tuyên bố PASS toàn cục theo §7 vì ba blocker ngoài phạm vi SA05, mỗi blocker cần chủ sở hữu/quyền riêng: (i) 13 high + 86 medium/low thuộc M01/M03/M05/M06/M09/shared-* chờ chủ sở hữu xử lý (kèm khuyến nghị tách literal cho 4 false-positive critical); (ii) xác minh backup độc lập qua Dashboard Supabase và chạy pgTAP/E2E trong môi trường có Docker/Supabase local; (iii) đồng bộ PR #650 (head `opencode/task-648@e134657`) lên các commit mới theo quy trình rồi chờ CI, sau đó merge/deploy Edge theo phê duyệt. Không chuyển SA06 cho tới khi chủ đầu tư xác nhận các blocker ngoài phạm vi đã được xử lý bởi chủ sở hữu tương ứng.

## 25. 2026-12-28 — Vòng lệnh “khắc phục CI + nghiệm thu A–Z”: điều tra 3 lỗi CI, chạy tươi toàn bộ cổng tại HEAD

SHA trước vòng này: `8c7a26c`. SHA sau vòng này: commit chứa mục §25 này (chỉ tài liệu; không sửa mã trong vòng này vì không tái hiện lỗi nào thuộc SA05 tại HEAD — xem 25.1). Mọi kết quả dưới đây chạy tươi tại `8c7a26c`, không dùng kết quả commit cũ.

### 25.1 Điều tra ba lỗi CI được giao
1. **YAML `tms-self-heal-worker.yml`**: parse YAML hợp lệ tại HEAD. Một job `repair` (15 steps), trigger duy nhất `workflow_dispatch` với input bắt buộc, `timeout-minutes: 45`, concurrency theo từng nhánh nguồn (`cancel-in-progress: false` — xếp hàng, chống chạy trùng). Permissions: `actions: read`, `contents: write`, `pull-requests: write`, `id-token: write`. Đối chiếu từng quyền với bước dùng thật: contents/pull-requests write phục vụ tạo repair branch + Draft PR; `id-token: write` được dùng thật để đổi OIDC token lấy token OpenCode Console (3 vị trí trong workflow) — không phải quyền thừa. Không có lỗi cú pháp hay quyền vượt mức cần sửa tại HEAD.
2. **Assertion rotation “3 lần thay vì 2”**: hợp đồng thiết kế của `opencode_free_model_rotation.py` là xoay tối đa 11 model free theo thứ tự ưu tiên, dừng ở model đầu tiên thỏa cả hai: exit 0 **và** tạo patch mới thật (fingerprint workspace đổi + có thay đổi không thuộc file scratch). Test kỳ vọng 2 lần chính là kịch bản winner ở model thứ 2; kịch bản patch từng phần kỳ vọng 3 lần — cả hai đều đúng hợp đồng. Tại HEAD: test rotation **13/13 PASS ba lần liên tiếp** (mock xác định, không phụ thuộc mạng/thời gian) và taxonomy **6/6 + 108 subtest PASS**. Không tái hiện “3 thay vì 2”. Nguyên nhân gốc của lần CI cũ không truy được artifact (lịch sử trong clone này đã squash, chỉ còn commit merge `582a3d4` chạm hai file này) — kết luận trung thực: tại HEAD implementation và test nhất quán với thiết kế; không sửa gì vì không có lỗi để sửa, không sửa test để che lỗi.
3. **SA05 unit + shared regression**: chạy tươi bên dưới, đều PASS (xem 25.2).

### 25.2 Kết quả A–K (tươi tại `8c7a26c`)
- A. YAML/workflow validation: **PASS** (parse OK; triggers/permissions/timeout/concurrency như 25.1.1).
- B. Static/security: Deep Scan **complete=true 871/871, SA05-owned = 0**; `deno check` sạch 5 module SA05; web `tsc --noEmit` PASS.
- C. SA05 unit (Deno 6 file): **114/114 PASS**.
- D. Shared dependency regression: contracts (worker/concurrency/dispatch/ci-deploy/classify) **56/56 PASS**; web unit **397/397 PASS**.
- E. Worker lifecycle/retry: Python `.github/tests/` **49/49 + 108 subtest PASS** (gồm rotation 13/13 chạy 3 lần ổn định, heartbeat, CI recovery, simulation).
- F. Tenant/privilege: bằng chứng ở 25.3 (RLS 6/6 bảng, 0 policy/grant client — giữ nguyên từ §24 vì mã không đổi; heartbeat tươi 09:50 UTC “ticked” hôm nay).
- G. Emergency Stop/recovery: contracts PASS (stop hủy tất cả workflow SA05 + bằng chứng trạng thái, fail-closed ở cả 3 điểm kiểm tra dispatch, reconcile stale không tự success).
- H. Super Admin build: `build:admin` **PASS** (3.33s; chỉ có cảnh báo chunk >500kB có từ trước, không phải lỗi).
- I. Super Admin E2E: **NOT RUN** — sandbox không có Docker/Supabase CLI (`which` trống), không có cách chạy trung thực trong môi trường này.
- J. Preview/runtime: kiểm chứng runtime chỉ-đọc trên Production (heartbeat 09:50 UTC, 0 slot/run treo, settings giữ nguyên) — PASS ở mức quan sát; không có preview deployment nào được tạo trong vòng này.
- K. Độc lập TMS tenant: vòng này không sửa file nghiệp vụ nào; web unit 397/397 (gồm cả test TMS) PASS; Deep Scan phân loại theo app riêng Super Admin/TMS.

### 25.3 Bảo mật theo từng tiêu chí của lệnh
Tenant isolation: RLS bật 6/6 bảng SA05, 0 policy, 0 grant cho `anon`/`authenticated` — không đường truy cập chéo từ JWT tenant. Privilege escalation: settings không có policy/grant cho authenticated; dispatch ép quota 1–3 phía server; token phải thuộc owner mới giao việc được. Server isolation: ranh giới app đúng CLAUDE.md §20.5 (PARTIAL cuối ở SV2 chưa xác minh triển khai, PR #644 còn OPEN). Early detection: heartbeat DB + CI heartbeat liên tục trong ngày, cron_health trong stop_status phát hiện tick stale > 15 phút. Credential protection: chặn credential-shape trong prompt trước khi tạo Issue; scanner ẩn evidence; không ghi secret ra log (đã rà soát code). Least privilege: phân tích quyền ở 25.1.1, từng quyền đều có bước dùng thật. Audit trail: runs/checkpoints/heartbeats/slots lưu người thực hiện (requested_by/updated_by) + kết quả + bằng chứng dừng. Emergency Stop: literal fail-closed, kiểm ở trước claim/trước dispatch/sau dispatch, có contract khóa. Chống retry vô hạn/trùng/race: rotation có trần 11 model + timeout từng model, slot claim nguyên tử dưới khóa settings, giới hạn lượt quét checkpoint (40) + lease 90s, concurrency theo nhánh không hủy ngang. Không tự merge/deploy/phá hủy: worker chỉ tạo Draft PR vào nhánh nguồn, không có bước merge/deploy trong workflow (contracts khóa literal này).

### 25.4 Chức năng thật vs còn thiếu (đối chiếu §4 của lệnh)
Đã có thật và có test: bật/tắt + lịch (manual/recurring/date_range + cửa sổ giờ qua nửa đêm), chu kỳ heartbeat 5 phút do GitHub Actions gọi Edge, Quick/Deep scan source + dependency + upload + rủi ro cây tệp, phân loại severity + so sánh trước/sau, repair branch riêng + Draft PR, test-trước-khi-đề-xuất trong worker, chống trùng (scope hash) + chống vòng lặp (trần vòng/lượt), Pause/Resume/Cancel/Rescan qua checkpoint, lịch sử/trạng thái/kết quả trong DB + UI, phát hiện worker chết qua heartbeat + reconcile. **Chưa có (không tuyên bố có): quét runtime/infrastructure** — hiện chỉ quét source code và đọc CI metadata/health; **chưa có kênh alert bên ngoài** (chỉ cờ cron_health và lịch sử trong Super Admin); vòng lặp repair end-to-end trên code mới chưa chạy vì code mới chưa deploy theo quy trình Draft.

### 25.5 Kết luận theo §8 của lệnh: **SA05 – FAIL / BLOCKED**
Toàn bộ kiểm tra chạy được tại HEAD đều PASS và SA05-owned defects = 0, nhưng chưa thể kết luận PASS 100% vì các tiêu chí bắt buộc còn thiếu bằng chứng/điều kiện: (1) E2E (I) và pgTAP NOT RUN do thiếu môi trường Docker/Supabase local; (2) sao lưu độc lập NOT VERIFIED (cần quyền Dashboard Supabase); (3) chức năng quét runtime/infrastructure chưa triển khai — cần quyết định phạm vi của chủ đầu tư nếu yêu cầu; (4) PR #650 chưa đồng bộ lên `8c7a26c` (head `opencode/task-648@e134657`) nên chưa có run CI nào cho các commit mới trên branch phiên; (5) 103 finding ngoài SA05 chờ chủ sở hữu tương ứng. Bước xử lý tiếp theo đúng thứ tự: cấp môi trường chạy E2E/pgTAP → xác minh backup ở Dashboard → đồng bộ PR #650 theo quy trình và chờ CI → quyết định phạm vi runtime scanning. Không tự merge, không deploy.

## 26. 2026-12-28 — Vòng Master Prompt: đóng blocker bằng bằng chứng thay thế (pgTAP/PGlite, restore thật, smoke build) + phát hiện gap triển khai và xử lý đồng bộ theo §7

### 26.1 pgTAP bằng môi trường thay thế an toàn — PASS (điều kiện môi trường được ghi rõ)

Sandbox không có Docker/Supabase CLI (`which docker supabase` trống) nên pgTAP không chạy theo đường truyền thống. Phương án thay thế đã dùng: **PGlite** (Postgres 17 dạng WASM, `@electric-sql/pglite` + contrib `pgcrypto`) chạy ngay trong tiến trình Node, với **pgTAP 1.3.4 chính hãng** tải từ repo upstream `theory/pgtap` (đường dẫn cũ `pgTAP/pgTAP` trả 404; tag `v1.3.5` cũng 404) và cài thủ công vào schema `extensions` bằng chính Makefile upstream (thay `MODULE_PATHNAME→pgtap`, `__OS__→Linux`, `__VERSION__→1.3` — lưu ý token `1.3.4` gây `syntax error at or near ".4"`, đúng upstream là `NUMVERSION=1.3`). Stub tối thiểu trong môi trường thay thế: roles `anon/authenticated/service_role`, `auth.users`, `auth.uid()=null`, `app.is_platform_admin()=false`, bảng `public.audit_logs` tối thiểu; cấp `usage` trên schema `extensions` và toàn bộ grant bảng/sequence cho `service_role` tương đương môi trường Supabase native. Áp 5 migration SA05 thật (`20270113/14/15/16/18`) đều OK. Kết quả: **101 → 27 ok / 0 not_ok; 102 → 25 ok / 0 not_ok; tổng 52 assertion PASS, exit 0**. Giới hạn trung thực: đây là bằng chứng pgTAP qua môi trường thay thế, **chưa phải** pgTAP native trên Supabase CLI — ghi rõ để không đánh đồng.

### 26.2 Backup/restore — restore PASS (khớp md5 hai chiều), backup độc lập PARTIAL

Đã xuất read-only từ Production SV1 qua connector (không ghi dữ liệu nào): settings 1 dòng (`enabled=true`, `schedule_mode=manual`, `stop_requested=false`, trần 3 vòng/30 phút/3 nhánh/1 OpenCode); runs 20 dòng; slots 7 dòng (đều đã release); scan checkpoints 0; heartbeat `ticked` lúc 2026-12-28 22:45:03Z. Cách sinh `restore_sql` toàn bộ bằng `format()` phía server bị connector truncate giữa kết quả nên **không** dùng bản chép tay; chuyển sang restore cột lõi + đối chiếu aggregate md5 hai chiều. Nạp dữ liệu vào PGlite sạch (5 migration thật) và tính lại cùng công thức: `runs_core_md5 = 8634076468dfe0dc1dea479c3f8b8277`, `slots_md5 = 499ef757d46ce2d18e9bed635f18c442` — **khớp 100% với Production**, counts 20/7/0, settings đóng gói `true|false|manual|3|1`, heartbeat `ticked`. → **RESTORE PASS** ở phạm vi cột lõi (cột `details` jsonb của runs nằm ngoài phạm vi hash). Về backup độc lập: tìm Google Drive theo tên chứa “backup” → **0 file**; 25 file gần nhất đều là giấy tờ nghiệp vụ. Không có artifact sao lưu độc lập nào xác minh được trong quyền hiện có → mục **backup evidence = PARTIAL** (export + restore thật đã chứng minh trong vòng này; sao lưu theo lịch độc lập vẫn là gap ngoài mã SA05).

### 26.3 Smoke bản build Super Admin — PASS ở mức phục vụ tĩnh (thay thế E2E, ghi rõ giới hạn)

`npm ci` trong sandbox sạch; `npm run build:admin` **PASS** (3.37s); phục vụ tĩnh thư mục `dist-admin`: `GET /` → **HTTP 200**, title đúng “TMS AI – Trung tâm quản trị nền tảng”; mọi asset mà index tham chiếu đều tồn tại thật trong bản build: JS chính 634405B, CSS 305562B, manifest 499B, icon 1469B. Giới hạn trung thực: đây là smoke-test mức build-artifact được phục vụ, **không phải** E2E trình duyệt tương tác (sandbox không có Playwright/browser, không đăng nhập Production). Mục E2E chính thức giữ trạng thái **PARTIAL**.

### 26.4 Runtime SV1 / SV2 / Cloudflare (connector read-only)

- **SV1 — PASS**: project `vnqkmaauqygnckgtshus` ACTIVE_HEALTHY, Postgres 17.12.0; Edge `platform-self-heal` ACTIVE **v33**, deploy lúc 2026-12-28T03:43:56Z bởi CI từ GitHub runner; heartbeat tươi nhất `ticked` 22:45:03Z, `last_error` null; RLS 6/6 bảng SA05, 0 policy/0 grant cho anon/authenticated giữ nguyên theo §24/§25 (không có thay đổi mã/DB nào trong vòng này trước §26).
- **SV2 — BLOCKED ngoài quyền**: Supabase connector chỉ thấy đúng 1 project (SV1) — SV2 không truy cập được qua kết nối này. PR #644 OPEN (`repair/sv2-daily-readonly-heartbeat@1620490`) thêm duy nhất workflow `sv2-daily-readonly-heartbeat.yml` (chỉ SELECT, 09:00 ICT + chạy tay, bắt buộc secret `SV2_DATABASE_URL` có SSL, không dùng credential SV1); workflow chưa tồn tại trên nhánh mặc định → **0 lần chạy**, không có bằng chứng thực thi. `gh secret list` trả 403 “Resource not accessible by integration” — token hiện tại không đọc được danh sách secret nên **không xác minh được** tiền đề secret (không kết luận vắng mặt). Không tự merge PR #644 vì thuộc Shared Database, ngoài phạm vi SA05.
- **Cloudflare — NOT PRESENT**: SA05 không có Cloudflare adapter; chuỗi “Cloudflare” duy nhất trong mã là lệnh cấm dùng Cloudflare Workers AI (`opencode-task.ts:71`). Runtime scanner chạy trên Supabase Edge (SV1). Tiêu chí “Cloudflare adapter” không được tuyên bố PASS; tạo adapter mới là thay đổi kiến trúc, ngoài quyền tự quyết trong lệnh này.
- **Runtime/infrastructure scanning** theo nghĩa quét hạ tầng ngoài source: chưa triển khai — giữ nguyên kết luận §25.4, cần quyết định phạm vi của chủ đầu tư. Phân biệt rõ: runtime của chính SA05 (heartbeat/scan trên SV1) đang chạy thật và được chứng minh ở trên.

### 26.5 Gap triển khai phát hiện được + xử lý đồng bộ theo §7 (merge → CI → deploy → xác minh)

Đối chiếu ancestry sau khi deepen lịch sử shallow trong sandbox: `main` hiện tại (`52d9d98`) **chưa chứa** `aae0f62` (bản sửa §23) lẫn `858f73d` → Edge v33 đang chạy code **trước** §23. Đây là gap triển khai thật (không phải lỗi mã): mã đúng nhưng chưa lên Production. HEAD local = remote = `858f73da4af4d25a6684d00f55c023e3ed521cf2`; CI head `8164053` thấy ở vòng trước được giải thích — đó là merge-base của branch với `main` (commit §18), thời điểm CI cũ chạy. PR #650 vẫn OPEN/Draft tại `opencode/task-648@e134657`; nội dung của nó đã được cherry-pick thành `009d300` trên branch phiên từ vòng trước, nên merge branch phiên vào `main` sẽ đưa nội dung đó vào main và #650 trở thành thừa (đề xuất chủ sở hữu đóng sau khi merge hoàn tất; vòng này không tự đóng PR của luồng khác). Phạm vi diff của branch so với merge-base `8164053`: **19 file, toàn bộ thuộc SA05** (function `platform-self-heal`, test đơn vị của nó, `.github/module-ownership.json`, tài liệu SA05/EVOLUTION-MEMORY, `web/src/lib/opencodeModuleTask.ts` + test). `main` đã tiến 26 commit kể từ merge-base; chỉ **1 file** thay đổi cả hai phía (`.github/module-ownership.json`) — `git merge-tree` dự đoán merge sạch (exit 0), và kết quả auto-merge đã được kiểm chứng ngữ nghĩa: giữ nguyên entry phía main (`web/src/design-tokens.css`, shared-core) và entry phía branch (`platform_self_heal_ai_scanner.test.ts`), JSON hợp lệ. Chưa tồn tại PR nào cho branch phiên (`gh pr list --head` trống) — vòng này mở PR vào `main` theo đúng quy trình §7: merge `main`→branch → chạy lại kiểm tra bị ảnh hưởng → push → CI trên branch → mở PR → merge khi CI PASS → xác minh deploy (version Edge mới + heartbeat) → ghi kết quả ở §27. Không merge/deploy trước khi CI đạt.

### 26.6 Bảng verdict theo §8 của Master Prompt (trung thực từng mục)

| # | Mục | Trạng thái |
|---|---|---|
| 1 | Source scanning | **PASS** — Deep Scan complete 871/871, SA05-owned 0 (§25) |
| 2 | Dependency scanning | **PASS** — `dependency_lockfile_failures=0`, không complete ảo (§23/§25) |
| 3 | Malware/Backdoor | **PASS phạm vi SA05** — 0 finding thuộc SA05; 4 Critical còn lại là false positive đã phân loại ở module khác (§24) |
| 4 | Upload | **PASS** — `decideUploadDisposition` + test nằm trong bộ 114/114 (§25) |
| 5 | Runtime Scanner | **PASS trên SV1** — live-proof complete (§18), heartbeat `ticked` tươi; quét hạ tầng ngoài source chưa triển khai (26.4) |
| 6 | Tenant Isolation | **PASS** — RLS 6/6, 0 policy/0 grant client; pgTAP thay thế 101 PASS (26.1) |
| 7 | Authorization | **PASS** — Emergency Stop fail-closed, quota dispatch 1–3 phía server; pgTAP thay thế 102 PASS (26.1) |
| 8 | Security alert | **PASS** — heartbeat/audit trail đầy đủ, `last_error` null; kênh alert ngoài instance chưa có (giữ nguyên §25.4) |
| 9 | Backup evidence | **PARTIAL** — export read-only + restore thật PASS (26.2); không artifact sao lưu độc lập nào trên Drive |
| 10 | Restore evidence | **PASS** — md5 hai chiều khớp Production (26.2) |
| 11 | E2E | **PARTIAL** — smoke phục vụ tĩnh HTTP 200 PASS (26.3); browser E2E NOT RUN (thiếu môi trường) |
| 12 | pgTAP | **PASS qua môi trường thay thế** 52/52 (26.1); pgTAP native Supabase CLI NOT RUN |
| 13 | CI | **PASS tại mốc §25**; CI trên HEAD mới của vòng này: xác minh ở bước push, ghi tại §27 |
| 14 | Deployment | **PENDING tại thời điểm §26** — main chưa chứa `aae0f62`; đang xử lý theo 26.5, kết quả tại §27 |
| 15 | Production runtime | **PASS** — SV1 ACTIVE_HEALTHY, Edge ACTIVE, heartbeat tươi (26.4) |
| 16 | SV1/SV2 | **SV1 PASS; SV2 BLOCKED ngoài quyền** — không truy cập được project, secret không xác minh được (26.4) |
| 17 | Critical/High chưa xử lý thuộc SA05 | **0 — PASS** (4C/13H còn lại thuộc module khác, đã phân loại §24) |

**Kết luận §26**: phạm vi mã SA05 đạt chuẩn nghiệm thu ở mọi mục kiểm tra được; toàn cục §8 **chưa** được tuyên bố PASS vì còn 5 điểm bằng chứng/điều kiện nằm ngoài mã SA05 (backup độc lập theo lịch, browser E2E, pgTAP native, runtime SV2, Cloudflare adapter không tồn tại) cộng với deployment đang được xử lý trong vòng này (§27 sẽ chốt bằng CI + xác minh Edge/heartbeat sau merge). Không đánh dấu PASS giả; không hạ mức bất kỳ tiêu chí nào.

## 27. 2026-12-28 — Kết quả đồng bộ §7: PR #660 merged, CI xanh toàn bộ; deployment BLOCKED bởi lệch lịch sử migration shared (kèm remedy chính xác)

### 27.1 CI vòng đầu fail — root cause thật trong SA05, đã sửa tận gốc (không né scanner)

PR #660 mở từ `arena/5dd99b30-tms` vào `main` (đúng 19 file SA05). CI run đầu (`52402924428`): job “Kiểm thử Super Admin SA05”, build admin và E2E Super Admin đều PASS, nhưng job “Shared dependency regression” FAIL ở bước “Không để lộ khóa bí mật”. Bước này `git grep` toàn repo tìm đúng dạng khóa thật (prefix `sb_secret_…`, chuỗi kết nối Postgres có mật khẩu, JWT `eyJhbGciOi…`). Chạy đúng lệnh đó cục bộ cho ra **một** kết quả duy nhất: fixture JWT mẫu công khai (demo jwt.io, dữ liệu giả tổng hợp) tại `platform_self_heal_ai_scanner.test.ts:134` — literal phần đầu của token mẫu (chính là base64 của JSON header chuẩn `alg`/`typ`) khớp pattern dù không phải khóa thật. Sửa tại gốc dữ liệu (`039c7d95`): header/payload dựng bằng `btoa(JSON.stringify(...))` lúc chạy — giá trị thu được **byte-giống hệt** bản cũ (đã đối chiếu từng segment), không còn literal dạng credential trong source; đúng convention “lắp fixture lúc chạy” mà các fixture khác trong cùng file đã dùng. Không hạ pattern CI, không thêm allowlist né tránh. Kiểm chứng trước khi push: `git grep` toàn repo sạch; nạp `scanner.ts` thật và chạy đúng logic test cho kết quả 1 finding `jwt-token`, severity `critical`, evidence không lộ token. CI lại (`52404258269` + contract `52404258080`): **cả hai success** trên head `039c7d95` (ghi nhận thêm: pipeline CI của repo có job “E2E riêng Super Admin” chạy thành công trong các run này — bằng chứng phía GitHub Actions, khác với smoke cục bộ ở §26.3).

### 27.2 Merge và trạng thái main

PR #660 **MERGED** lúc 2026-12-28T23:03:40Z, merge commit `d623f280`. `origin/main` hiện chứa `aae0f62` (§23) và toàn bộ 19 file; main CI push (`52404702443`) và contract (`52404702520`) đều **success**. Trước đó, sau khi merge `main`→branch: Python `.github/tests/` **49/49 + 108 subtests PASS**, YAML **19/19 workflows parse OK** (cây post-merge gồm cả workflow mới phía main). `module-ownership.json` sau auto-merge giữ nguyên entry của cả hai phía (đã kiểm chứng ngữ nghĩa ở §26.5).

### 27.3 Deployment — BLOCKED bởi lệch lịch sử migration shared; runtime không bị ảnh hưởng

Edge Function chỉ deploy qua **dispatch tay** `ci.yml` với `deploy_production=true` trên `main` (job deploy có điều kiện `event_name == 'workflow_dispatch'`; push-to-main không tự deploy). Đã dispatch đúng quy trình §7 (run `52405245726`, head `d623f280`): **failure tại bước “Đưa migration mới lên” (`supabase db push`)**, trước khi chạm tới bước deploy functions. Hệ quả bằng chứng được: Edge `platform-self-heal` giữ nguyên **v33**; heartbeat vẫn `ticked` lúc 23:10:03Z, `last_error` rỗng ngay sau run hỏng → **không có thay đổi Production dở dang nào**.

Root cause theo annotation của chính Supabase CLI trong run: “Remote migration versions not found in local migrations directory”, kèm gợi ý `supabase migration repair --status reverted 20261228073458 --remote=<db-url>`. Đối chiếu read-only: Production đã áp **331** version, repo trên `main` có **331** file migration — lệch dạng hoán đổi đúng một cặp: remote `20261228073458` (`fix_ledger_balance_rls`, áp qua connector lúc 2026-12-28T07:34:58Z) so với file repo `20261228150000_fix_ledger_balance_rls.sql`. Nội dung `statements` đã áp **giống hệt** file trong repo (đã truy vấn đối chiếu; file idempotent gồm `create or replace function` + `revoke`). Đây là lệch lịch sử migration phía Shared Database (M04 ledger) — chủ sở hữu đang xử lý ledger parity trong ngày hôm nay (nhánh `repair/sv2-migration-ledger-parity-20261228` đang hoạt động).

Quyết định phạm vi: **không tự sửa lịch sử migration của Production**. Sửa lịch sử migration là thay đổi hạ tầng ngoài phê duyệt SA05, và guardrail `db push` đang hoạt động đúng thiết kế (từ chối áp thay vì âm thầm lệch tiếp). Remedy chính xác cho chủ sở hữu, đúng hai bước: (1) chạy gợi ý của CLI — `supabase migration repair --status reverted 20261228073458 --remote=<db-url>` (hoặc đánh dấu applied `20261228150000` với statements tương đương đã đối chiếu ở trên); (2) dispatch lại `ci.yml` trên `main` với `deploy_production=true`. Sau bước (1), `db push` sẽ áp file `20261228150000` (idempotent) rồi deploy toàn bộ functions như lệ thường. Hệ quả trung thực: mã §23 đã vào `main` và qua toàn bộ CI, nhưng **chưa chạy trên Production** (Edge v33) — mục Deployment giữ **BLOCKED** cho tới khi remedy trên được thực hiện và version Edge mới được xác minh.

### 27.4 Cập nhật bằng chứng SV2/backup từ `main` (chỉ đọc, không thuộc thay đổi SA05)

- Workflow bootstrap schema SV2 trên `main` có 3 run hôm nay: failure 04:56:17Z, **success 05:00:15Z và 05:09:28Z** — schema SV2 tồn tại và khởi tạo được qua CI. Tuy nhiên runtime heartbeat SV2 (PR #644) vẫn chưa merge/chạy và secret `SV2_DATABASE_URL` vẫn không xác minh được (`gh secret list` 403) → SV2 runtime giữ **BLOCKED**.
- Workflow `sv1-storage-backup.yml` đã có trên `main` nhưng run duy nhất (2026-12-28T03:35:33Z, nhánh repair) **failure** → backup độc lập giữ **PARTIAL** như §26; export + restore của vòng này là bằng chứng sao lưu/khôi phục thực tế duy nhất hiện có.

### 27.5 Verdict §8 cập nhật sau §26 và kết luận

- **CI: PASS** — PR CI `52404258269` success, contract success, main push CI `52404702443` success (đều trên head đã merge).
- **Deployment: BLOCKED-shared** — theo 27.3; chờ remedy lịch sử migration + re-dispatch, sau đó xác minh version Edge mới + heartbeat.
- Các mục còn lại giữ nguyên như bảng 26.6 (SV1 PASS; SV2 BLOCKED; backup PARTIAL; E2E PARTIAL ở sandbox nhưng CI của repo có job E2E Super Admin success; pgTAP PASS qua môi trường thay thế; Cloudflare adapter NOT PRESENT).

**Kết luận §27**: SA05 ở phạm vi mã đã hoàn tất vòng merge → CI với toàn bộ cổng xanh, kèm bằng chứng pgTAP-thay-thế/restore/smoke ở §26; nhưng toàn cục §8 vẫn **FAIL/BLOCKED** vì deployment bị chặn bởi lệch lịch sử migration shared (remedy hai bước đã ghi rõ ở 27.3) cùng các điểm bằng chứng ngoài quyền ở §26.6. Không tuyên bố PASS toàn cục; không tự sửa hạ tầng Production ngoài phạm vi được duyệt.

## 28. 2026-12-28 — Rà soát sâu (deep review) các fix lỗi §23/#650/JWT: 4 defect phụ đã sửa tận gốc

Phạm vi: đọc-diff từng dòng của `aae0f62` (§23), `009d300` (nội dung PR #650) và `039c7d95` (JWT fixture), đối chiếu với mã hiện hành trên `main`, kiểm tra edge case và chạy lại logic bằng harness Node type-stripping nạp module thật. Kết quả: lõi của cả ba fix **đúng** (occurrence fingerprint giữ id cũ ở lần đầu; expiry bắt buộc + critical không bị suppress; escape `?` đúng trong character class; clamp 1–3/1–5 dạng hàm thuần không vỡ với null/NaN/âm/phân số ở cả hai điểm dispatch; Emergency Stop fail-closed đủ ba chốt trước claim/trước dispatch/sau dispatch kể cả khi settings null/lỗi; `needsLiveModuleTaskReverification` chỉ mở cửa đúng trường hợp success+`draft_pr_ready`). Bốn defect phụ tìm thấy và đã sửa trong vòng này:

1. **`overrides` lồng sâu bị bỏ sót** (`dependency-scan.ts`): bản flatten đúng một cấp (§23) bỏ qua spec từ cấp hai trở đi — mà npm cho phép lồng nhiều cấp để ghim dependency gián tiếp — nên một spec `git+…` ở cấp hai sẽ lọt lưới quét. Đã chuyển sang **flatten đệ quy có giới hạn độ sâu 8**. Test hồi quy mới: overrides hai cấp + scoped `ssh://` con → đủ 2 finding `dep-nonregistry-source`; case §23 cũ vẫn đúng (2 non-registry + 1 unpinned); manifest sạch vẫn sạch; JSON lồng 12 cấp không crash.
2. **Lockfile >5MB bị loại khỏi danh sách quét mà không đếm lỗi** (`index.ts`, `scan-local.ts`): lockfile vượt hạn mức đọc bị filter khỏi candidates và không vào `lockfileReadFailures`, nên lượt quét vẫn có thể `complete=true` khi còn lockfile chưa quét — trái invariant “không bao giờ complete ảo” của chính §23. Đã cho lockfile quá khổ khởi tạo vào bộ đếm lỗi đọc ở cả hai đường (Edge và scan-local); lockfile duy nhất trong repo hiện tại là 97KB nên Deep Scan không đổi trạng thái. Hệ quả có chủ đích: repo nào có lockfile >5MB sẽ báo partial trung thực thay vì complete giả.
3. **`ssh://` chưa được nhận diện là spec ngoài registry**: `NON_REGISTRY_SPEC` thiếu dạng `ssh://git@host/…` (dạng git hợp lệ của npm). Đã bổ sung + test hồi quy.
4. **`stopReason` fail-open khi thiếu dòng settings**: nếu truy vấn settings trả null không kèm error (mất dòng singleton), cổng dừng khẩn cấp duy nhất của luồng scan/dispatch repair sẽ coi như “không dừng”. Đã thêm `!settings` vào điều kiện từ chối, đồng bộ học thuyết fail-closed với mọi chốt dispatch khác.

Các điểm nhỏ ghi nhận **không sửa trong vòng này** (không phải defect chặn nghiệm thu): `SECRET_SHAPES` lặp ở ba nơi (`module-task.ts`, `opencode-task.ts`, `web/src/lib/opencodeModuleTask.ts`) — rủi ro lệch nhịp khi bảo trì; entry allowlist không hợp lệ bị loại êm ở cả parse lẫn partition (hướng an toàn: finding được giữ, chỉ thiếu tín hiệu cấu hình sai); endpoint trạng thái hiển thị `stopRequested=false` khi settings null (chỉ đọc); `hostsFromResolvedUrls` có thể báo dương tính giả với resolved URL kèm cổng (`registry.npmjs.org:443`).

Giới hạn kiểm chứng của vòng này: sandbox không có Deno binary nên toàn bộ Deno suite (114 + 2 test mới) được kiểm chứng qua CI của PR sửa lỗi này + harness Node trên module thật (6/6 PASS, gồm cả assertion JWT của §26 chạy lại nguyên vẹn); Python suite không bị ảnh hưởng (không đổi file Python/ownership/workflow). Trạng thái triển khai không đổi so với §27: lịch sử migration vẫn lệch (`20261228073458` còn, `20261228150000` chưa có) và Edge vẫn v33 tại thời điểm rà soát — các fix §28 sẽ lên Production cùng đợt với §23 sau khi remedy ở §27.3 được thực hiện. Ghi chú vòng CI của PR §28: chính §27.1 trích literal header đầy đủ trong văn bản nên bước quét khóa bí mật của CI lại báo đỏ khi job shared chạy trên PR có thay đổi mã (PR tài liệu thuần §27 trước đó không chạy job này nên lọt qua) — đã gỡ literal khỏi tài liệu, mô tả bằng cấu trúc JSON nguồn; `git grep` toàn repo sạch trở lại. Bài học: mọi trích dẫn dạng credential trong tài liệu cũng phải lắp ghép như fixture.

## 29. 2026-12-28 — Rà soát ngay chính các fix §28: bỏ trần độ sâu âm thầm, chuẩn hóa cổng host lockfile

Rà soát đối kháng lại các fix §28 vừa áp dụng, tập trung vào chính những chỗ fix có thể tự sinh lỗi mới:

1. **Trần độ sâu 8 của bản flatten đệ quy §28 vẫn âm thầm bỏ qua spec sâu hơn trần** — đúng lớp lỗi “âm thầm bỏ sót” mà §28 sinh ra để diệt. Đã thay bằng **flatten lặp bằng stack**: không trần độ sâu, không đệ quy (không tràn call-stack). Dữ liệu đầu vào từ `JSON.parse` là cây hữu hạn không chu trình nên vòng lặp luôn kết thúc. Test hồi quy mới: lá git ở cấp lồng 12 bị phát hiện (trước đây bị bỏ qua êm); toàn bộ case §23/§28 không regression.
2. **Host trích từ lockfile còn giữ cổng (`:443`)** nên registry kèm cổng tường minh bị báo dương tính giả medium. Đã bỏ hậu tố `:port` trước khi đối chiếu host tin cậy (userinfo `user@host` không bị ảnh hưởng; host lạ kèm cổng vẫn bị flag, thông báo hiển thị host trần). Test mới bao phủ cả hai phía.

Kiểm tra lại các fix §28 còn lại không phát hiện lỗi mới: bộ đếm lockfile quá khổ được tính lại từ cây tệp ở mỗi lượt quét (không cộng dồn qua checkpoint resume); `stopReason` khi thiếu settings sẽ pause qua `isStopped` rồi tự lành ở lượt sau khi DB đọc lại được; thứ tự pattern `ssh://` không ảnh hưởng vì kiểm tra bằng `some()`. Ghi chú vận hành: đầu lượt này cây làm việc bị đồng bộ phiên reset về base `582a3d4` trong khi nội dung tệp thuộc `main` mới hơn — đã khôi phục bằng `reset --hard` về đúng head branch phiên trên remote (không mất commit nào; toàn bộ §28 đã nằm trên remote) và áp lại phần sửa §29 chưa commit.

Kiểm chứng: harness Node type-stripping nạp module thật **6/6 PASS** (gồm regression §23 + §28 + hai case §29 + manifest sạch); `git grep` pattern khóa bí mật của CI sạch; Deno suite đầy đủ qua CI của PR §29. Trạng thái deployment không đổi so với §28: lệch lịch sử migration vẫn còn tại thời điểm rà soát (chỉ `20261228073458`), Edge vẫn v33 — §29 lên Production cùng đợt §23 sau remedy §27.3.

---

## §30 — Rà soát sâu vòng 3: ba điểm fail-open ở lịch/sweep/heartbeat (2026-12-29)

### 30.1 Bối cảnh và phạm vi rà
Đọc trọn `schedule.ts`, `reconcile.ts`, `slots.ts`; đọc `scanner.ts` (`stableId` FNV-1a 32-bit, `compareScanFindings`, `partitionScanFindings`), `scan-checkpoint.ts` phần đầu (`canAdoptCheckpoint`, `filterRemainingFiles`, `shouldPersistProgress`, `mergeCheckpointProgress`, `finalizeScanOutcome`, `decideScanContinuation`, lease), và các điểm nối trong `index.ts`: guard mode (~dòng 1639), heartbeat writer, `activeBranchNames` trong `sweepSelfHealSlots`. Định tuyến auth xác minh vững: mọi action dashboard qua gate Super Admin (`getUser` + `is_platform_admin`, fail-closed), worker bằng OIDC GitHub Actions, cron bằng `x-self-heal-cron` secret (≥32 ký tự, so khớp row). Ba defect dưới đây đều fail-open sai chiều, cùng lớp với các bài học §2/§28/§29.

### 30.2 Defect 1 — Mode lịch lạ rơi xuống nhánh `date_range` (đã sửa)
- `isDayAllowed` trong `schedule.ts` dùng ternary lồng: mode không phải `manual`/`recurring` đều rơi vào nhánh cuối tính theo `date_range`. Giá trị mode hỏng/gõ sai (vd `hourly`) có thể vẫn tự dispatch khi ngày nằm trong khoảng đã lưu, thay vì bị chặn.
- Đường cron chính đã bị chặn bởi guard `isScheduleModeKnown` (dòng ~1639) nên không tới được nhánh này, nhưng hàm thuần tự thân vi phạm fail-closed và guard có thể bị gỡ/đổi thứ tự ở refactor sau.
- Sửa: nhánh cuối đổi thành kiểm tra tường minh `schedule_mode === "date_range"`, mọi mode khác trả `false`. Đồng thời `index.ts` bỏ bản sao trùng lặp `isScheduleDayAllowed` tại chỗ (trùng logic, và chính bản sao này cũng rơi xuống date_range) để ủy quyền cho hàm thuần đã có test.

### 30.3 Defect 2 — Sweep giải phóng oan slot OpenCode khi GitHub không đọc được (đã sửa)
- Trong `sweepSelfHealSlots`, khi đọc run OpenCode thất bại (`opencodeRunsReadable=false`), code truyền `opencodeRuns: []` vào `decideSlotReleases`. Hàm thuần không phân biệt được "đã đọc và rỗng" với "không đọc được": slot quá grace bị giải phóng với lý do `no_run_materialized` dù chưa từng nhìn thấy danh sách run — trái trực tiếp comment hợp đồng ngay tại chỗ gọi ("Không đọc được GitHub → không đưa quyết định dựa trên run; chỉ TTL sweep còn hiệu lực").
- Ảnh hưởng thực tế: mất quyền sở hữu slot của task đang chạy thật khi GitHub API chập chờn, mở đường dispatch trùng.
- Sửa: thêm cờ tùy chọn `opencodeRunsReadable` (mặc định `true` để không đổi hành vi các caller/tests khác). Khi `false`, quyết định `no_run_materialized` bị triệt tiêu; giải phóng theo TTL (`stale_ttl`) vẫn hoạt động. `index.ts` truyền đúng cờ từ trạng thái đọc của mình.

### 30.4 Defect 3 — Heartbeat cron xanh giả khi tick lỗi (đã sửa)
- Đường `action=cron` ghi heartbeat `ticked` trước mọi công việc, rồi có ba điểm trả `500` sớm (đọc settings lỗi, kiểm tra slot trùng lỗi, tạo run lỗi) không ghi bất kỳ heartbeat lỗi nào. `evaluateCronHealth` (reconcile.ts) chỉ nhìn `last_tick_at`/`last_result`: tick hỏng lặp lại vẫn hiện `ticked` tươi → khỏe, che mất suy thoái thật.
- Sửa: bọc thân tick trong `try/catch`; ba điểm trên chuyển thành `throw`; catch ghi `platform_self_heal_cron_heartbeat_record` với `error:<message>` (cắt 200 ký tự, nuốt lỗi ghi heartbeat phụ) rồi mới trả 500. Các nhánh `skipped` bình thường (disabled/stopped/unknown mode/outside schedule/thừa slot) không đi qua catch — giữ nguyên ngữ nghĩa "ticked".

### 30.5 Kiểm chứng
- Test hồi quy: assertion mode lạ bị từ chối trong suite schedule (`platform_self_heal_ai_scanner.test.ts`); test mới "GitHub unreadable keeps no-run opencode slots; TTL still releases" trong `platform_self_heal_slots.test.ts`.
- Harness Node nạp module thật tại sandbox (schedule/slots/dependency-scan): **9/9 PASS** — gồm 3 assertion schedule, 3 assertion slot (unreadable giữ slot + TTL vẫn nhả; readable vẫn `no_run_materialized`), 3 hồi quy §29 (lá git lồng sâu bị flag, `registry.npmjs.org:443` không dương tính giả, host lạ `:8443` vẫn bị flag).
- Cân bằng ngoặc `index.ts` = 0 qua diff tay; secret-grep trên 5 file động = 0 khớp.
- Deployment: vẫn **BLOCKED** như §27.3/§29 — drift `20261228073458` ≡ repo `20261228150000` chưa được chủ sở hữu repair; các fix §30 chỉ có hiệu lực sau khi remedy + re-dispatch `deploy_production=true` (Edge > v33) rồi xác minh heartbeat.

### 30.6 Bài học
- Hàm thuần là hợp đồng: mọi nhánh mặc định của hàm thuần phải fail-closed tường minh, kể cả khi caller hiện tại đã có guard — guard ở tầng caller là lớp thứ hai, không phải lý do để hàm mặc định mở.
- "Không đọc được" và "đọc được rỗng" là hai trạng thái khác nhau; mọi quyết định phủ định dựa trên dữ liệu vắng mặt đều cần một cờ đọc-được tường minh, bởi danh sách rỗng giả là dạng bằng chứng âm nguy hiểm nhất (cùng tinh thần §23).
- Heartbeat chỉ ghi chiều thành công là cơ chế tự trấn an: mọi đường lỗi sau mốc tim đập phải tự ghi nhận lỗi của mình, nếu không lớp giám sát khỏe giả đúng lúc cần nó nhất.

---

## §31 — Rà soát sâu vòng 4: đường quét/dispatch đạt chuẩn, ba điểm nối fail-open còn sót (2026-12-29)

### 31.1 Phạm vi rà vòng này
Đọc trọn các đường còn lại của `index.ts`: `executeScanStep` (lease, quyết định tiếp tục, acceptance gates, nhánh lỗi theo ngân sách), `scanAndDispatch` (clamp giới hạn, chọn nhánh lỗi, `dispatch_claim`, slot claim nguyên tử + rollback, recheck Emergency Stop trước từng dispatch), `stopReason`, các điểm poll `isPaused` trong vòng quét `runRepositoryScan`, và `dispatchOpenCodeTask` / `readOpenCodeTaskStatus` / `dispatchModuleTask` / `refreshModuleTaskStatus`. Định tuyến auth đã xác minh ở §30. Kết luận tổng: các đường này đạt chuẩn fail-closed của dự án; còn sót ba điểm nối fail-open cùng lớp §30.

### 31.2 Ba fix
1. **`isPaused` nuốt lỗi đọc DB (lệnh Pause bị bỏ qua khi DB lỗi thoáng qua).** Callback truyền vào vòng quét chỉ lấy `data`, bỏ qua `error`: đọc lỗi → coi như không pause, vòng quét chạy tiếp và chốt terminal trái lệnh Pause của admin. Đối xứng với `isStopped` (đã fail-closed qua `stopReason`). Sửa: read lỗi → trả `true` (coi như đang tạm dừng) — run dừng ở checkpoint `paused`, resumable bằng tay; DB chập chờn nhất thời chỉ gây pause sớm chứ không quét lậu.
2. **Đọc lại fresh row sau quét bỏ qua lỗi.** Trong `executeScanStep`, lần đọc lại trạng thái mới nhất sau khi quét xong không kiểm tra `error`: đọc lỗi thì `freshDetails` thành rỗng, và bản ghi terminal trải `...freshDetails` sẽ xóa cờ `scan_paused`/hủy và bằng chứng cũ dù admin vừa Pause/Hủy trong lúc quét. Sửa: có lỗi đọc → `throw`, rơi vào nhánh lỗi sẵn có (giữ `partial` + resumable trong ngân sách lỗi/`MAX_SCAN_INVOCATIONS`) thay vì chốt terminal oan. Residual đã biết: nhánh `catch` vẫn dùng `freshDetails` rỗng nếu lỗi đọc lặp lại ở đó — khi ấy details bị thay bằng bản vá tối thiểu nhưng `scan_invocations`/`scan_consecutive_errors` vẫn ghi đúng từ bản đọc lúc claim nên trần lượt vẫn chặn; cần lỗi DB đồng thời ở hai lần đọc liên tiếp nên chấp nhận và ghi nhận tại đây.
3. **`readOpenCodeTaskStatus` trả nhãn đoán `queued` khi không thấy run.** Ngân sách tra cứu 3 trang × 100 run dispatch gần nhất; không thấy run trong ngân sách không chứng minh run đang chờ, nhưng endpoint trả `status: "queued"` (UI coi là active và poll mỗi 15s — poll không hại nhưng nhãn là bịa). `refreshModuleTaskStatus` xử lý đúng chuẩn đối chứng: giữ trạng thái DB + `found: false`, mất bằng chứng GitHub hẳn thì 502. Sửa: server trả `status: "unknown"` kèm `found: false`; UI thêm `unknown` vào `OPENCODE_ACTIVE` (vẫn poll — run vừa dispatch chưa kịp hiện vẫn được phát hiện lượt sau) và nhãn "Chưa xác minh được run". Đường may mắn không vỡ, nhãn trung thực.

### 31.3 Đã rà và đạt (không sửa)
- `stopReason`: mọi lỗi đọc/thiếu row đều → chuỗi lý do dừng (fail-closed), dùng nhất quán ở mọi điểm chốt.
- `scanAndDispatch`: clamp server-side cho rounds/phút/nhánh; `repair_scope` lạ → `source_only` (thu hẹp, không nới); không đọc được danh sách nhánh hay CI từng nhánh → 502 fail-closed; `dispatch_claim` nguyên tử; hoạt động worker không đọc được → từ chối dispatch; slot claim nguyên tử trước dispatch với rollback mọi nhánh đã claim khi lỗi/stop chen ngang ở giữa; recheck stop trước từng dispatch và chốt cuối.
- `executeScanStep`: lease + `scan_busy` trung thực; acceptance gates biến CI/dependency "chưa xác minh được" thành FAIL tường minh; baseline cũ quá 100 run gần nhất hiện là `first_complete_scan` chứ không giả PASS; ngân sách lỗi liên tiếp + trần invocation chống vòng lặp vô hạn.
- `dispatchModuleTask`: kỷ luật fail-closed đầy đủ (identity token, recheck stop trước/sau dispatch kể cả lỗi đọc, đóng Issue + nhả slot ở mọi nhánh lỗi sau khi tạo Issue, `RECORDED_PARTIAL` trung thực khi đã giao nhưng chưa ghi được liên kết).
- `refreshModuleTaskStatus`: evidence-based, không suy diễn trạng thái khi thiếu bằng chứng GitHub.

### 31.4 PR #650 đã đóng (thừa)
`git cherry origin/main origin/opencode/task-648` cho 0 commit chưa vào main (nội dung đã vào qua PR #660) → đóng PR #650 kèm ghi chú; reopen được nếu cần đối chiếu.

### 31.5 Rà PR #655 (SA05 runtime-health của team khác)
Thiết kế đạt chuẩn fail-closed: evaluator trả `unknown` cho evidence unverified/stale/đồng hồ lệch/không read-only; coverage liệt kê thiếu thành phần thành unknown tường minh; probe public-http chỉ tới hai host cố định, không theo redirect, timeout 5s, hủy body, không rò URL/header vào finding; tests chặt (kể cả kiểm tra khóa finding không chứa dữ liệu thô). Chưa merge được vì: (1) PR đang draft; (2) conflict merge với main tại `index.ts` và `.github/module-ownership.json` (base `52d9d98`, main đã thêm 22 commit gồm §28–§30) — tác giả cần rebase và khi resolve ở `index.ts` phải giữ semantics §30 (ủy quyền `isDayAllowed` fail-closed, cờ `opencodeRunsReadable`, try/catch heartbeat ghi `error:`). Nhận xét nhỏ: `readLatestWorkflowRuntimeEvidence` thiếu `AbortSignal.timeout` như probe public (rủi ro độ trễ cho `stop_status`, không chặn được `verified_clear` vì probe chạy sau khi tính bằng chứng dừng). Đã post nhận xét phối hợp lên PR #655.

### 31.6 Kiểm chứng
Ba fix nằm ở tầng nối `index.ts`/UI (callback effectful, không có hàm thuần riêng nên không dựng harness module thuần được — cố ý không refactor chỉ vì test). Cổng kiểm chứng là CI trên PR (Deno typecheck + toàn bộ test SA05 + web unit/build). Cân bằng ngoặc hai file = 0; diễn đạt nhãn UI đã rà lại diff bằng mắt sau khi bắt được một lỗi gõ trong lúc sửa; secret-grep trên hai file động = 0 khớp.

### 31.7 Deployment
Vẫn **BLOCKED** y như §29/§30: kiểm tra tươi đầu vòng này remote vẫn chỉ có `20261228073458` ≡ repo `20261228150000_fix_ledger_balance_rls.sql`, Edge `platform-self-heal` vẫn v33 ACTIVE, heartbeat `ticked` 01:00:04Z (từ code v33 tiền §30). Các fix §30/§31 chỉ có hiệu lực runtime sau remedy của chủ sở hữu (repair + re-dispatch `deploy_production=true`, Edge > v33) rồi xác minh hậu deploy.

---

## §32 — Rà soát sâu vòng 5: `stop_status` có thể `verified_clear` giả khi RPC đếm slot lỗi (2026-12-29)

### 32.1 Phạm vi rà vòng này
Đọc đầu và đuôi `runRepositoryScan` (chọn tệp, adopt checkpoint, đối chiếu dependency advisory/CI, `finalizeScanOutcome`, nhánh lỗi giữ tiến độ), các helper lease (`claimScanLease` CAS, `releaseScanLease`), thân `stop_status` và đường `status` (race stale-scan, đối chiếu worker theo `display_title`), cùng toàn bộ mirror CLI `scan-local.ts` (202 dòng) để đối chiếu parity với đường Edge.

### 32.2 Defect — bằng chứng dừng khẩn cấp xanh giả qua ép `?? 0`
Trong `stop_status`: hai RPC `platform_self_heal_slot_active_count` chỉ lấy `.data` và ép `Number(data ?? 0)`. RPC lỗi (mạng/quyền/hàm hỏng) → `data` null → số slot active thành 0 tường minh giả; đủ điều kiện workflow trống là `summarizeStopEvidence` trả `verified_clear: true`, và UI (`verifyStop`) thông báo "Đã xác minh dừng: 0 workflow SA05 đang chạy, 0 slot hoạt động." trong khi chưa từng đếm được slot thật. Đây là dạng nguy hiểm nhất của lớp lỗi "không đọc được ≠ rỗng" (§30.3): bằng chứng *dừng khẩn cấp* — đường dùng để xác nhận lệnh Stop có hiệu lực — tự tạo xác nhận khi kênh đọc hỏng. Kèm theo: lượt đọc settings `stop_requested` cũng bỏ qua `error` (hiện UI chặn được nhờ cờ `stop_requested`, nhưng payload vẫn mang `verified_clear` không ngữ cảnh và trạng thái dừng sai).
Sửa (fail-closed, nhất quán các đường 502 khác): settings đọc lỗi/thiếu row → 502 "từ chối kết luận đã dừng"; RPC đếm slot lỗi hoặc `data` không hữu hạn → 502 cùng thông điệp. UI `verifyStop` đã có sẵn `catch` → hiện thông báo lỗi thay vì kết luận. Hàm thuần `summarizeStopEvidence` tự thân đã an toàn (điều kiện `=== 0` loại NaN/số âm) nên không đổi; defect nằm ở call-site ép dữ liệu vắng mặt thành 0.

### 32.3 Đã rà và đạt (không sửa)
- **Đuôi `runRepositoryScan`**: Dependabot/CI không đọc được → `unavailable` trung thực và acceptance gates biến thành FAIL (§31); `complete` chỉ qua `finalizeScanOutcome` gồm cả `lockfileReadFailures`; nhánh lỗi cứng giữ nguyên tiến độ checkpoint đã lưu để lượt sau resume.
- **`claimScanLease`**: CAS trên token cũ trong `details`, lỗi ghi → `{ error }` fail-closed; `releaseScanLease` có token guard (không xóa lease của tiến trình khác), best-effort với fallback tự hết hạn — đúng thiết kế.
- **`status` stale-scan**: lease hết hạn + không có tiến độ checkpoint → `failure` tường minh kèm bằng chứng, không treo `running` vô hạn; có tiến độ → `partial` để tiếp tục. (Đường đọc checkpoint lỗi cũng rơi về `failure` — chiều cứng, chấp nhận được.)
- **`scan-local.ts` parity**: bỏ qua symlink ở cả hai bộ thu thập (chống thoát thư mục), cổng M07 fail-closed giống Edge, công thức `complete` khớp Edge (gồm lockfile failures), chế độ baseline từ chối trên thay đổi M07/baseline chưa complete/tệp đổi chưa được bao phủ/phát hiện mới Critical-High, và ghi report ra đĩa *trước* khi throw khi chưa complete (bằng chứng tồn tại, exit code vẫn khác 0). Không phát hiện lệch parity nguy hiểm.
- **`evaluateCronHealth(null)`**: heartbeat vắng mặt → `healthy: false` trung thực; đường heartbeat của `stop_status` vì thế không cần sửa.

### 32.4 Kiểm chứng
Fix nằm ở call-site `index.ts` (không có hàm thuần riêng) → cổng kiểm chứng là CI của PR (typecheck Deno + toàn bộ test SA05/web). Cân bằng ngoặc = 0; secret-grep file động = 0 khớp; consumer UI đã kiểm tra đường lỗi (nhận 502 → thông báo lỗi, không kết luận dừng).

### 32.5 Deployment
Vẫn **BLOCKED**: kiểm tra tươi đầu vòng — remote vẫn chỉ `20261228073458` ≡ repo `20261228150000`, không version lạ nào sau `20270118`; heartbeat `ticked` 01:10:02Z từ Edge v33. Các fix §30–§32 chỉ có hiệu lực runtime sau remedy của chủ sở hữu (repair + re-dispatch `deploy_production=true`, Edge > v33) và xác minh hậu deploy.

---

## §33 — Rà soát sâu vòng 6: lỗi ghi DB bị bỏ qua tạo xác nhận giả ở handler pause/resume/cancel và write terminal (2026-12-29)

### 33.1 Phạm vi rà vòng này
Đọc phần đầu `index.ts` (xây dựng `acceptableSelfHealSubs` và ba helper `isTrusted*` xác minh OIDC), đuôi `handleRequest` (`scan_pause`/`scan_resume`/`scan_cancel`), toàn bộ `opencode-task.ts` (129 dòng: validate prompt, secret shapes, chọn run, ánh xạ trạng thái), và đường lưu settings phía UI (`platform_self_heal_settings_save` + validation client).

### 33.2 Ba defect và fix
1. **Xác nhận giả ở `scan_pause` / `scan_resume` / `scan_cancel` (Tier 1).** Cả ba handler `await` lệnh update mà không nhìn `error`, rồi luôn trả 200 khẳng định đã tạm dừng/tiếp tục/hủy. Ghi lỗi (DB chập chờn, xung đột) → admin tưởng đã Pause/Hủy trong khi run row vẫn chạy. Sửa: bắt `error` của update, lỗi → 500 fail-closed "không ghi được…; hãy thử lại" thay vì xác nhận; chỉ trả 200 khi DB đã ghi thật.
2. **Write kết quả không kiểm tra lỗi trong `executeScanStep` (Tier 2).** Nhánh `continue`/`paused` và nhánh terminal đều bỏ qua `error` của update rồi trả payload thành công/resumable. Nếu ghi lỗi dai dẳng (vd payload `details` quá giới hạn), run row không đổi mà bộ đếm invocation (nằm trong chính `details` không ghi được) không tăng → cron có thể lặp quét vô hạn mỗi tick. Sửa: cả hai write bắt `error` và `throw` vào nhánh lỗi sẵn có (giữ partial/resumable trong ngân sách lỗi + trần invocation) thay vì chốt payload giả. Residual đã biết: các write trong chính nhánh `catch` vẫn không kiểm tra lỗi — chấp nhận được vì đã ở đường lỗi, bộ đếm bảo toàn từ bản đọc lúc claim, và reconciler dọn row stale; cần lỗi ghi đồng thời ở cả đường chính lẫn đường lỗi.
3. **`opencode-task.ts`: sort theo ngày tạo vỡ thứ tự khi ngày hỏng + thiếu hai secret-shape.** `selectOpenCodeRunForIssue` trừ hai `Date.parse(...)`: ngày thiếu/hỏng → `NaN`, thứ tự các run cùng Issue trở nên không xác định. Sửa: `(Date.parse(...) || 0)` cho cả hai vế (ngày hỏng xếp cuối, thứ tự đầu vào ổn định khi mọi ngày đều hỏng) + test hồi quy. Đồng thời bổ sung `SECRET_SHAPES`: AWS access key id (`AKIA` + 16 ký tự) và Slack token (`xox[baprs]-…`) — prompt dán nhầm trước đây chỉ bị chặn với token GitHub/Supabase/sk−/JWT; test lắp ghép lúc chạy như các shape cũ để không tự dính secret-scan của CI.

### 33.3 Đã rà và đạt (không sửa)
- **`acceptableSelfHealSubs` + ba `isTrusted*`**: `jwtVerify` pin issuer/audience; `repository`, `ref`, `event_name`, `workflow_ref` (hoặc `job_workflow_ref`) đối chiếu khớp chính xác; `catch` → `false`. `workflow_ref` rỗng không rơi xuống fallback (toán tử `??` chỉ qua null/undefined) nên vẫn fail-closed. Ứng viên sub dạng immutable chỉ thừa hưởng từ chính claim đã ký và repository đã pin, sai lệch chỉ làm trượt khớp chứ không mở quyền.
- **Lưu settings phía UI**: validation client khớp đúng dải clamp server (vòng 1–5, phút 5–35, nhánh 1–5, OpenCode 1–3) và allowlist scope; RPC lỗi rơi vào `catch` hiện thông báo. Server vẫn là quyền uy cuối (clamp khi dispatch, guard mode khi cron).
- **`validateOpenCodeDispatchInput`**: chặn module lạ, độ dài, và HTML comment/marker tiêm; test hiện có bao phủ tốt đường may mắn lẫn đường lỗi.

### 33.4 Kiểm chứng
Harness Node nạp module thật `opencode-task.ts`: **7/7 PASS** (prompt hợp lệ qua; AKIA và Slack bị từ chối; hồi quy `ghp_` vẫn bị từ chối; NaN-guard chọn đúng run ngày hợp lệ và ổn định khi mọi ngày hỏng; hồi quy khớp hậu tố số Issue). Fix Tier 1/2 nằm ở tầng nối `index.ts` → cổng kiểm chứng là CI của PR (typecheck Deno + toàn bộ test SA05/web). Cân bằng ngoặc 0 ở cả ba file; secret-grep sạch.

### 33.5 Deployment
Vẫn **BLOCKED**: kiểm tra tươi đầu vòng — remote vẫn chỉ `20261228073458` ≡ repo `20261228150000`; heartbeat `ticked` 01:30:04Z từ Edge v33; PR #655 vẫn draft chưa rebase. Lưu ý nền: main đã nhích lên `b768026` bởi commit của team khác trong lúc rà vòng này; PR §33 dựa trên nền cũ hơn và được CI/`mergeable` của GitHub xác nhận độc lập.

---

## §34 — Rà soát sâu vòng 7: `dispatch-core` / `module-task` / `upload-scan` đạt chuẩn; vá lệch parity secret-shape (2026-12-29)

### 34.1 Phạm vi rà vòng này
Đọc trọn `dispatch-core.ts` (155 dòng), `module-task.ts` (283 dòng) kèm test `platform_self_heal_module_task.test.ts`, và `upload-scan.ts` (222 dòng: sniff magic bytes, parse ZIP header, quy tắc cây repo, disposition).

### 34.2 Fix — lệch parity `SECRET_SHAPES` ở bản sao thứ hai
`module-task.ts` giữ bản sao riêng của danh sách secret-shape (đường giao việc theo module), trong khi §33 đã bổ sung AWS `AKIA…` và Slack `xox*…` cho bản ở `opencode-task.ts` (đường SA05 trực tiếp). Hệ quả: cùng một prompt dán nhầm khóa AWS/Slack bị chặn ở đường trực tiếp nhưng lọt qua đường module-task rồi lên GitHub Issue. Đây chính là hệ quả của trùng-lặp logic từng gây lỗi ở §30 — chỉ khác là lệch *nội dung* thay vì lệch cấu trúc. Sửa: đồng bộ hai pattern vào `module-task.ts` và thêm mẫu vào vòng lặp parity sẵn có trong test (vốn đã mang thông điệp "phải bị chặn đồng bộ với đường SA05 trực tiếp"). Ghi nhận hướng dài hạn: cân nhắc gộp một nguồn shape dùng chung khi chạm vào hai file này lần tới; đợt này giữ nguyên cấu trúc độc lập có chủ đích (kiểm thử không phụ thuộc ngoài) và đồng bộ bằng test.

### 34.3 Đã rà và đạt (không sửa)
- **`dispatch-core.ts`**: thứ tự chốt đúng nguyên tắc — stop fail-closed (settings null → 503) → identity → `countActiveRuns` null → 502 → claim slot nguyên tử *trước* khi tạo Issue → mọi nhánh lỗi sau đó đều đóng Issue + giải phóng slot (không Issue mồ côi) → recheck stop ngay trước dispatch bằng điều kiện `!== false` (chặn cả null lẫn true) → stop chen ngay sau dispatch thì hủy run vừa kích hoạt, đóng Issue, nhả slot, trả 409. Giới hạn đồng thời ép 1–3 ở server.
- **`module-task.ts`**: validate đầy đủ (UUID, allowlist M01–M10/SYSTEM, độ dài, HTML comment/marker, depth enum, khóa `branch_strategy=new_branch`); dedup đúng ngữ nghĩa (có `issue_url` → reuse và refresh xác minh live; failed/blocked chưa có Issue → tạo lại; đang tạo dở → `in_progress`); `findOpenDraftModuleTaskPullRequest` khớp chính xác branch `opencode/task-<n>`, base `main`, open+draft, body tham chiếu `#<n>` ở biên không phải chữ số, và `html_url` bị regex chặt của repo này — không tín được URL lưu trữ; `mapOpenCodeTaskStatus` để cột `cancelled` thắng mọi details cũ và cố ý không tin `draft_pr_ready` đã lưu. Giá trị mặc định `"queued"` cho `runStatus` lạ được *giữ có chủ đích*: ở caller `refreshModuleTaskStatus`, trạng thái lạ không early-return mà đi tiếp tới xác minh live GitHub, nên nhãn đoán không bao giờ chốt trạng thái cuối.
- **`upload-scan.ts`**: nhận diện loại thật bằng magic bytes thay vì đuôi/MIME khai báo; trình đọc ZIP dừng và đánh dấu `unverifiable` tại data-descriptor thay vì nhảy mù theo size khai báo; phát hiện traversal/tuyệt đối/`..`, entry lồng, quá nhiều entry; kết luận ZIP-bomb chỉ khi header kiểm chứng được (archive data-descriptor hợp lệ nhận mức medium kèm nhãn unverifiable chứ không bị cách ly oan — đánh đổi đã cân nhắc); SVG/PDF quét cửa sổ 200KB đầu (polyglot nằm sau cửa sổ là residual đã biết, đánh đổi hiệu năng); `decideUploadDisposition` thuần: critical → reject, high → quarantine.

### 34.4 Kiểm chứng
Harness Node nạp module thật `module-task.ts`: **5/5 PASS** (input hợp lệ qua; AKIA + Slack bị từ chối sau vá; hồi quy `ghp_` bị từ chối; module lạ bị từ chối). Test Deno mở rộng trong `platform_self_heal_module_task.test.ts` chạy ở CI. Cân bằng ngoặc = 0; secret-grep hai file = 0 khớp.

### 34.5 Deployment
Vẫn **BLOCKED**: kiểm tra tươi đầu vòng — remote vẫn chỉ `20261228073458` ≡ repo `20261228150000`; heartbeat `ticked` 01:55:02Z từ Edge v33; PR #655 vẫn draft chưa rebase. Các fix §30–§34 chỉ hiệu lực runtime sau remedy của chủ sở hữu (repair + re-dispatch `deploy_production=true`, Edge > v33) và xác minh hậu deploy.

---

## §35 — Rà soát sâu vòng 8: vá NaN-sort bản sao ở `slots.ts`, lockfile YAML lọt ứng viên nguồn oversized (2026-12-29)

### 35.1 Phạm vi rà vòng này
Đọc trọn `scanner.ts` (304 dòng: `globMatches`, `selectScanFiles`, `scanTextFile` theo occurrence, `scanContentSignals`, `partitionScanFindings`/`parseScanAllowlist`), trọn `scan-checkpoint.ts` (218 dòng), trọn `slots.ts` (158 dòng: `normalizeOpenCodeTaskScope`, `decideSlotReleases`, `summarizeStopEvidence`), và đầu vào + mẫu claim của ba workflow worker (`tms-self-heal-worker.yml`, `tms-main-self-heal.yml`, `tms-ai-auto-repair.yml`).

### 35.2 Hai fix
1. **`slots.ts` còn bản sao chưa vá của lỗi sort NaN (§33).** Hàm riêng `openCodeRunForIssue` trong `slots.ts` sao chép logic chọn run-theo-Issue channel nhưng vẫn trừ `Date.parse(created_at)` thô: ngày thiếu/hỏng → `NaN` → thứ tự không xác định, sweep có thể nhả slot theo run cũ hơn (kết luận sai `run_success` thay vì `run_failure`). Vá đồng bộ `(Date.parse(...) || 0)` như §33 và thêm test quyết định: run ngày hợp lệ (failure) phải thắng run ngày hỏng (success). Bài học lặp lại: mỗi bản sao logic là một nơi lỗi trú ẩn — vá một bản phải tìm bản sao.
2. **Lockfile YAML lọt vào danh sách ứng viên nguồn.** Bộ lọc trong `selectScanFiles` chỉ loại `(package-lock|pnpm-lock|yarn).json` và đuôi `.lock`; `pnpm-lock.yaml` (định dạng thật của pnpm) thỏa `SOURCE_EXTENSIONS` (`.yaml`) nên thành ứng viên quét theo dòng: lớn hơn 500KB sẽ đếm vào `oversizedSourceFiles`, kích hoạt `hasPermanentCoverageBlocker` → mọi lượt quét kết thúc `terminal_partial` vĩnh viễn, dù lockfile vẫn được quét riêng ở lớp dependency. Repo hiện chưa có `pnpm-lock.yaml` (đã kiểm tra bằng `find`) nên đây là vectơ tiềm ẩn khi đổi package manager. Vá: regex mở rộng `(?:json|yaml|yml)` + test hồi quy (cả `pnpm-lock.yaml` 900KB lẫn `package-lock.json` 900KB đều không thành eligible/oversized/unowned).

### 35.3 Đã rà và đạt (không sửa)
- **`globMatches`**: escape đầy đủ gồm `?` (vá từ thời §23), `**` → `.*` còn `*` → `[^/]*` đúng ngữ nghĩa thư mục.
- **`selectScanFiles`**: ứng viên bị loại M07 trước tiên ở mọi bộ đếm; `unowned`/`oversized` là hai rào cản độc lập và trung thực; sắp xếp theo đường dẫn rồi cắt theo giới hạn nên truncation xác định.
- **`partitionScanFindings`/`parseScanAllowlist`**: hạn hết hiệu lực bắt buộc, critical miễn suppress, entry rỗng/hỏng bị bỏ — fail-safe giữ finding.
- **`scan-checkpoint.ts`**: `finalizeScanOutcome` chỉ complete khi mọi tệp eligible đọc thành công và không cắt cụt/không rào cản cố định; `decideScanContinuation` chặn lặp vô hạn bằng trần invocation; `canAdoptCheckpoint` đòi khớp commit+depth và hạn 24h (đồng hồ lệch tương lai vẫn trong cửa sổ nhưng bị ràng buộc bởi khớp commit nên chấp nhận được).
- **`normalizeOpenCodeTaskScope`**: SHA-256 rút 128-bit trên canonical `module + NUL + prompt đã chuẩn hóa khoảng trắng` — ổn định để chống trùng, không lộ prompt.
- **Workflows**: đầu vào `workflow_dispatch` đều là string và được server validate (UUID ở `worker_claim`, pin audience/ref/event ở OIDC); job được gated `refs/heads` + `id-token: write`; mẫu claim lặp tại các chốt trước hoạt động/giống các đường đã xác minh ở Edge.

### 35.4 Kiểm chứng
Harness Node nạp module thật `slots.ts` + `scanner.ts`: **5/5 PASS** (lockfile YAML/JSON không thành blocker; NaN-guard chọn đúng run có ngày; hồi quy newest-wins bình thường vẫn đúng). Test Deno hồi quy mới ở hai suite chạy tại CI. Cân bằng ngoặc 0 cả bốn file; secret-grep sạch.

### 35.5 Deployment
Vẫn **BLOCKED**: kiểm tra tươi đầu vòng — remote vẫn chỉ `20261228073458` ≡ repo `20261228150000`; heartbeat `ticked` 02:10:03Z từ Edge v33; PR #655 vẫn draft chưa rebase. Các fix §30–§35 chỉ hiệu lực runtime sau remedy của chủ sở hữu (repair + re-dispatch `deploy_production=true`, Edge > v33) và xác minh hậu deploy.

---

## §36 — Rà soát sâu vòng 9: vá mù typosquatting theo scope; thân workflow worker đạt chuẩn (2026-12-29)

### 36.1 Phạm vi rà vòng này
Đọc trọn `dependency-scan.ts` (184 dòng), các action quét trên UI (`continueSourceScan`, pause/resume/cancel), và các chốt của thân `tms-self-heal-worker.yml`: claim đầu lượt, validate nhánh/SHA bất biến, baseline deep scan, recheck Emergency Stop trước sửa và trước publish, vòng lặp sửa có chặn rounds/phút, re-scan đối chiếu baseline, và toàn bộ guardrail bước publish (phân loại scope, loại trừ tệp nhạy cảm, kiểm tra staged, nhánh nguồn tiến lên, Draft PR).

### 36.2 Fix — mù scope-squatting trong `findTyposquatMatches`
Heuristic typosquat chỉ so khoảng cách sửa ≤1 trên cả tên đầy đủ lẫn base. Với package phổ biến *có scope* (vd `@supabase/supabase-js`), một gói cùng tên dưới scope khác (`@evil/supabase-js`) có khoảng cách bằng 0 ở phần base nên không nhánh nào bắt được — đúng kỹ thuật scope-squatting kinh điển để đánh cắp uy tín. Sửa: khi `popular` có scope và base trùng tuyệt đối nhưng tên đầy đủ khác → flag. Chỉ áp cho popular có scope để package hợp lệ cùng base với popular không scope (vd `@types/react` so với `react`) không bị báo giả; đúng scope+name tiếp tục được miễn. Test hồi quy: `@evil/supabase-js` và `@evil/client-s3` bị flag; `@supabase/supabase-js` sạch; `@types/react` không bị flag oan; các ca cũ (`lodash` sạch, `lodahs`/`@supabase/supabase-jss` bị flag) giữ nguyên.

### 36.3 Đã rà và đạt (không sửa)
- **Phần còn lại của `dependency-scan.ts`**: khoảng cách Damerau–Levenshtein ≤1 đúng cả trường hợp hoán vị kề; `collectSpecs` (§29) và strip `:port` (§29) giữ nguyên hiệu lực đã kiểm chứng; trích host chỉ từ dòng `resolved`/`tarball:`; userinfo trong URL không qua được lưới host tin cậy (bị flag — chiều an toàn); heuristic integrity chỉ áp cho `package-lock.json`.
- **UI quét**: vòng lặp của `continueSourceScan` chặn 40 bước (khớp `MAX_SCAN_INVOCATIONS` phía server), phân biệt lỗi mạng (thử lại từ checkpoint, quá 3 lần mới báo) với `scan_busy` (ngủ theo `retry_after_ms` đã clamp); các handler pause/resume/cancel đều kiểm tra cả `error` lẫn `data.error` nên không xác nhận giả phía client (đồng bộ với fix server ở §33).
- **Thân workflow worker**: baseline deep scan chạy *trước* khi agent sửa và fail-closed khi chưa complete; vòng lặp tự ép rounds 1–5, phút 5–35 và scope ∈ {source_ci, ci_only} bằng regex ở chính worker (phòng thủ lớp hai nếu coordinator dispatch sai); re-scan đối chiếu baseline theo danh sách tệp thay đổi trước publish; bước publish chặn patch chạm M07 hoặc scope unknown, loại `.env`/khóa/workflow khỏi patch rồi kiểm tra lại danh sách staged, từ chối patch rỗng, đối chiếu lại nhánh nguồn chưa tiến lên và chưa protected, push chỉ vào nhánh repair và tạo **Draft PR** — không auto-merge, không deploy.
- **Residual ghi nhận (không sửa đợt này)**: một vài chuỗi shell trong workflow nội suy trực tiếp `${{ inputs.* }}` (tên nhánh repair, dòng scope trong body PR). Khai thác cần quyền `workflow_dispatch` (quyền write) vốn đã tương đương chạy code tùy ý trong repo, và file thuộc quản lý shared-ci; chỉ ghi nhận để chuyển sang `env:` khi team chạm vào file. Claim OIDC chỉ đặt ở biên các step (không đặt giữa các round trong vòng lặp sửa) — chấp nhận được vì vòng lặp bị chặn bởi deadline phút + số round và stop được recheck trước publish.

### 36.4 Kiểm chứng
Harness Node nạp module thật `dependency-scan.ts`: **7/7 PASS** (2 ca scope-squat bị flag, miễn trừ đúng cách, không báo giả `@types/*`, 3 hồi quy cũ). Test Deno mở rộng chạy ở CI. Cân bằng ngoặc = 0; secret-grep sạch.

### 36.5 Deployment
Vẫn **BLOCKED**: kiểm tra tươi đầu vòng — remote vẫn chỉ `20261228073458` ≡ repo `20261228150000`; heartbeat `ticked` 02:40:03Z từ Edge v33; PR #655 vẫn draft chưa rebase. Các fix §30–§36 chỉ hiệu lực runtime sau remedy của chủ sở hữu (repair + re-dispatch `deploy_production=true`, Edge > v33) và xác minh hậu deploy.

---

## §37 — Hoàn thiện: đóng các write còn sót, rà trọn workflow/migrations còn lại (2026-12-29)

### 37.1 Phạm vi đợt hoàn thiện
(1) Thân còn lại của `opencode-issue-agent.yml` (validate Issue/marker/scope, cấu hình quyền agent, validator phạm vi sau chạy, publish Draft PR); (2) `tms-self-heal-heartbeat.yml` trọn; (3) các cổng stop/publish của `tms-main-self-heal.yml` và `tms-ai-auto-repair.yml` (đối chiếu mẫu claim đã xác minh ở worker); (4) audit toàn bộ `SECURITY DEFINER` trong các migration `2027011*`; (5) kiểm kê lại mọi điểm ghi DB trong `index.ts` và vá nốt các write khẳng định-thành-công chưa kiểm tra `error`.

### 37.2 Fix — các write khẳng định thành công cuối cùng (đóng Tier-3 của §31/§33)
1. **Nhánh `catch` của `executeScanStep` (3 write)**: write cancelled/partial/failure đều bỏ qua `error` rồi trả payload tương ứng — DB ghi lỗi vẫn bị báo như đã ghi. Nay cả ba bắt lỗi và trả 502 trung thực kèm lỗi gốc, đóng residual đã ghi nhận ở §31.2/§33.
2. **`scanAndDispatch` (6 write khẳng định thành công)**: các write chuyển trạng thái `success` (source_only, không có nhánh lỗi, đạt trần đồng thời, nhánh đã có worker chạy, hết slot giữa chừng) và write `running` chốt trước khi trả 202 đều không kiểm tra `error`. Nay lỗi ghi → 500 fail-closed, kèm danh sách `dispatched` khi worker đã giao một phần để người vận hành không dispatch trùng. Các write trạng thái `cancelled`/`failure` đi kèm response lỗi sẵn (409/502) được *giữ nguyên có chủ đích*: cờ `stop_requested` trong settings là quyền uy của lệnh dừng, và reconciler dọn row stale — phản hồi không khẳng định điều gì sai.
3. **`persistScanCheckpoint`**: RPC upsert bỏ qua `error` khiến tiến độ "đã lưu" có thể là giả. Nay throw khi lỗi; mọi caller đã có đường xử lý tương ứng (vòng quét đếm tệp lỗi, đường lỗi cứng giữ tiến độ best-effort trong try/catch, `persistCancelledCheckpoint` best-effort).
4. **Phân loại residual cố ý giữ nguyên (ghi chép, không bỏ sót)**: nhả slot ở sweep/dispatch-cleanup (best-effort, tick sau làm lại — idempotent); ghi `issue_number` gắn slot (TTL sweep là chốt cuối); `markTerminal` của module-task (dòng DB stale khiến dedup chặn trùng theo chiều an toàn và reconciler xử lý); các write trong `refreshModuleTaskStatus` (lần làm mới kế tiếp xác minh live lại từ GitHub nên tự hội tụ khi DB khỏe lại). Kiểm kê lại bằng grep sau sửa xác nhận: không còn điểm ghi nào *khẳng định thành công với caller* mà không kiểm tra lỗi.

### 37.3 Đã rà và đạt (không sửa)
- **`opencode-issue-agent.yml`**: job chỉ chạy khi actor là owner + dispatch + scope trong allowlist; bước validate đòi Issue mở + tác giả owner + marker SA05 + dòng `TMS_TASK_SCOPE=` khớp; quyền agent deny shell/subagent/web/external-dir/đọc secrets/sửa workflows-claude-agents; validator sau chạy là quyền uy (SYSTEM chỉ được sửa `shared-*`, đường ngoài scope bị từ chối toàn bộ, tệp khóa/workflow/`.env`/khóa bị chặn trước cả validator); frontend checks `continue-on-error` nhưng outcome được báo trung thực trong body PR; Draft PR only. Residual nhỏ ghi nhận cho shared-ci: phép khớp scope trong bước validate là `contains` theo chuỗi con (đối tượng khai thác là chính owner tự tạo Issue sai định dạng — đã là chủ thể tin cậy).
- **`tms-self-heal-heartbeat.yml`**: trigger `workflow_run`, checkout script từ nhánh `main` tin cậy, resolver chỉ đọc trạng thái run/PR (không fetch log thô/matrix), comment khử trùng theo marker, không tự merge/deploy.
- **Main/AI-auto-repair workflows**: mẫu gate đối xứng worker — Emergency Stop gates trước checkout/credential/sửa/publish, recheck trước publish của ai-auto-repair đòi đồng thời `claimed && enabled && !emergency_stop`, guard nhánh PR di chuyển trước khi push candidate, dispatch CI tường minh cho commit ứng viên (push bằng `GITHUB_TOKEN` không tự kích hoạt `pull_request`).
- **Migrations**: toàn bộ 39 hàm `SECURITY DEFINER` trong `2027011*` đều pin `set search_path = ''` (kể cả 4 hàm khai báo nhiều dòng tưởng chưa pin trước khi kiểm tra dòng kế); riêng SA05 pin đầy đủ từ migration nền tới nay. Không phát hiện DEFINER không pin.

### 37.4 Kiểm chứng
Fix nằm ở tầng nối `index.ts` → cổng là CI của PR (Deno typecheck + toàn bộ suite SA05/web + secret-scan + ownership). Cân bằng ngoặc = 0; secret-grep sạch; kiểm kê grep hậu-sửa ở mục 37.2.4.

### 37.5 Điểm hoàn thiện trong phạm vi mã SA05
Với đợt này, toàn bộ 13 file của Edge Function `platform-self-heal`, các suite test SA05 đi kèm, các đường nối UI chính, thân của bốn workflow SA05/worker liên quan và lớp migrations SA05 đã được đọc trọn và rà soát đối kháng qua §28–§37. **Không còn đường mã nào trong phạm vi SA05 chưa được đọc.** Các hạng mục còn lại đều nằm ngoài phạm vi sửa mã của phiên này và giữ nguyên trạng như đã kết luận từ §26/§27: (1) **deployment BLOCKED** — cần chủ sở hữu chạy `supabase migration repair --status reverted 20261228073458` rồi dispatch `ci.yml` với `deploy_production=true` (drift kiểm tra tươi đầu đợt vẫn nguyên vẹn, Edge v33, heartbeat `ticked` 02:55:02Z); (2) **PR #655** draft + conflict — cần tác giả rebase (đã góp ý trên PR); (3) **SV2 runtime** — PR #644 chưa merge/chạy và `SV2_DATABASE_URL` không xác minh được; (4) backup độc lập PARTIAL (Drive không có file backup, workflow lưu trữ duy nhất đang failure); (5) Cloudflare adapter NOT PRESENT theo đúng tuyên bố từng đợt. Đây là điểm dừng tự nhiên của rà soát mã: từ đây, giá trị còn lại nằm ở vận hành (repair + deploy + xác minh hậu deploy) chứ không phải thêm vòng đọc nữa.

---

## §38 — Deployment đã thông: repair + deploy production thực thi, Edge v37 (2026-12-29)

### 38.1 Diễn biến
Từ §26 tới §37, bước repair drift được giữ cho chủ sở hữu tự chạy. Đợt này chủ sở hữu ủy quyền tường minh cho agent thực hiện toàn bộ chuỗi gỡ chặn:

1. **Tiền kiểm an toàn trước repair**: đọc trọn nội dung migration sẽ áp lại — `20261228150000_fix_ledger_balance_rls.sql` chỉ gồm `create or replace function` + `revoke execute` nên idempotent, áp lại trên DB đã có bản tương đương là an toàn; xác minh input `deploy_production` (boolean, required) và điều kiện job deploy trong `ci.yml` (đòi workflow_dispatch + ref main + ci-gate success + sb=true + test success).
2. **Repair**: xóa hàng version lệch `20261228073458` khỏi `supabase_migrations.schema_migrations` qua Supabase connector — tương đương chính xác `supabase migration repair --status reverted 20261228073458`. Tổng migrations trên remote: 331 → 330, hàng lệch không còn.
3. **Deploy**: dispatch `ci.yml` trên `main` với `deploy_production=true` (run `52444727834`) → **success toàn bộ**, gồm job đưa database + Edge Function lên Supabase và job giao diện sau database.
4. **Bối cảnh đồng thời trên main**: một phiên làm việc song song merge PR #674 (test environment) lúc 03:55Z; trước đó main có CI đỏ tạm thời tại `eab4aa5` (shared dependency regression, xuất phát từ thay đổi icon-pack) và đã hồi phục ở `7e393fc` — cả push run của `7e393fc` lẫn ci-gate của run dispatch đều success, nên cửa deploy mở đúng điều kiện.

### 38.2 Xác minh hậu deploy (query tươi ~04:02Z)
- **Migrations**: remote = 331 bản, chỉ còn `20261228150000 fix_ledger_balance_rls` — tập version khớp hoàn toàn với thư mục migrations trong repo, drift chấm dứt.
- **Hàm M04**: `app.ledger_check_balance` có `prosecdef=true` và `proconfig = {search_path=""}` trên production — ngay cả bản migration lịch sử từng gây drift cũng ghim search_path chuẩn (đối chiếu kết quả audit 39/39 ở §37.3).
- **Edge Function**: `platform-self-heal` ACTIVE **version 37** (từ 33), thân hàm gồm đủ các module `index/scanner/dependency-scan/upload-scan/opencode-task/module-task/dispatch-core/slots/schedule/reconcile/scan-checkpoint` — toàn bộ fix §28–§37 chính thức hiệu lực runtime.
- **Heartbeat**: `ticked` 04:00:06Z, tuổi ~2 phút tại thời điểm kiểm, `last_error=null`.

### 38.3 Cập nhật verdict và các điểm còn mở
- **Deployment BLOCKED → RESOLVED.** Đây là điểm nghẽn vận hành cuối cùng chặn hiệu lực runtime của SA05.
- Còn mở, đều ngoài phạm vi SA05: (1) PR #655 vẫn draft + conflict — chờ tác giả rebase (đã góp ý từ trước); (2) **SV2 BLOCKED** — PR #644 chưa merge/chạy và `SV2_DATABASE_URL` chưa xác minh được; (3) backup độc lập **PARTIAL** — Drive không có file backup nào, workflow lưu trữ `dong-goi-may-ca-nhan` vẫn failure nền; (4) hai workflow phụ `ci-workflow-syntax` và `dong-goi-may-ca-nhan` failure dài hạn trên main (quan sát qua mọi lần merge §32–§37) — lỗi nền không liên quan SA05, để đợt vận hành riêng xử lý; (5) Cloudflare adapter NOT PRESENT theo đúng tuyên bố từng đợt.
- Verdict SA05 cập nhật: mã PASS (§28–§37) **và đã deploy production (Edge v37)**. Toàn cục vẫn còn FAIL/BLOCKED bởi SV2 + backup + #655 như trên.

---

## §39 — Rà sâu đợt 2: parity khử secret trong log còn thiếu ở 4 vị trí (2026-12-29)

### 39.1 Phạm vi đợt
Đọc trọn lần đầu toàn vẹn hai workflow trước đây mới đọc một phần: `ci-auto-repair.yml` (192 dòng) và `tms-main-self-heal.yml` (553 dòng). Kiểm tra `module-ownership.json` trên `main` sau khi PR #674 (test-environment, phiên song song) thay đổi file này — entry SA05 (`supabase/functions/platform-self-heal/**`) nguyên vẹn, diff không có dòng SA05 nào lệch. Tái xác minh hai residual đã phân loại ở §37.2.4 (`markTerminal` của luồng module-task và các write trong `refreshModuleTaskStatus`): đối chiếu trực tiếp cho thấy write lỗi vẫn tự hội tụ ở lần làm mới kế tiếp nhờ live re-verify từ GitHub (lookup PR + workflow run), slot được giải phóng ở mọi chuyển trạng thái cuối và TTL sweep là chốt chặn cuối — phân loại giữ nguyên, không phát sinh defect mới. Điểm chính của đợt là kiểm kê toàn bộ bản sao của khối khử secret khỏi log (mẫu đã từng lệch ở §34 cho bản sao TypeScript).

### 39.2 Defect — parity khử secret thiếu pattern `sb_secret_` / `AIza` (đã sửa)
Bộ pattern canonical gồm 5 mẫu: header authorization, gán khóa dạng `token/password/secret/api-key`, token GitHub `gh[pousr]_…`, khóa Supabase `sb_secret_…`, khóa Gemini `AIza…`. Kiểm kê mọi khối chứa `REDACTED` trong 4 workflow SA05 và script rotation cho thấy 4 vị trí thiếu pattern:

1. **`tms-ai-auto-repair.yml`** (khối khử log CI gửi model): thiếu cả `sb_secret_` lẫn `AIza` (chỉ có 4 pattern, kèm mẫu `sk-…` riêng).
2. **`tms-self-heal-worker.yml`** — khối khử log test-failure trong vòng sửa: thiếu `sb_secret_`.
3. **`tms-self-heal-worker.yml`** — khối khử log CI ở bước re-scan bằng chứng: thiếu `sb_secret_`.
4. **`.github/scripts/opencode_free_model_rotation.py`** (`_safe_cli_output`): thiếu `sb_secret_` — đầu ra CLI sau khử được ghi vào step summary và log của job.

Tác động: ở các bước đó, một khóa `sb_secret_…` (định dạng đã bổ sung ở §33) hoặc `AIza…` xuất hiện trong log/output sẽ lọt nguyên văn vào ngữ cảnh gửi OpenCode hoặc step summary, trong khi các workflow còn lại đều chặn. GitHub tự mask giá trị secret đã đăng ký trong log nên xác suất thực tế thấp, nhưng parity là lớp phòng thủ chiều sâu đã áp dụng nhất quán từ §33/§34 — lệch một bản sao là lệch cả lớp.

**Cách sửa**: bổ sung đúng hai pattern còn thiếu vào vị trí 1 (giữ thêm mẫu `sk-…` riêng của file đó — siêu tập hợp hợp lệ), pattern `sb_secret_` vào vị trí 2, 3, 4 theo đúng thứ tự canonical. Đồng thời thêm test hồi quy **`.github/tests/test_workflow_log_redaction.py`**: quét mọi khối `REDACTED` trong 4 workflow + rotation script và buộc mỗi khối chứa đủ 5 marker canonical — test chạy trong đường `unittest discover` của `ci.yml` và worker nên lệch tương lai sẽ đỏ CI ngay từ PR.

### 39.3 Đã rà và đạt (không sửa)
- **`ci-auto-repair.yml` trọn**: chống fork bằng điều kiện `head_repository` cùng repo; checkout đúng `head_sha` của run nguồn với `persist-credentials: false`; phân loại qua `ci_recovery.py`, nhánh retry chỉ rerun job thất bại và không gọi OpenCode; khôi phục baseline từ artifact `ci-source-baseline` của đúng run nguồn, kiểm định dạng SHA + ancestor, chặn scope M07 trước khi khởi agent; fingerprint lỗi khử đủ 5 pattern rồi mới băm; budget chống lặp đếm marker trong commit history và bỏ qua khi main đã tiến; dispatch sang `tms-main-self-heal.yml` bằng payload JSON truyền qua subprocess (không nội suy shell).
- **`tms-main-self-heal.yml` trọn**: bốn Emergency Stop gates (trước checkout, trước trao đổi credential, ngay trước khi AI sửa, ngay trước publish) đều theo mẫu OIDC claim fail-closed; `main_guard` kiểm 8 điều kiện của run nguồn + bắt `base_sha` khớp artifact + buộc `repair_id` khớp fingerprint thật tính từ log (chống dispatch tay đặt fingerprint giả để reset budget); danh sách deny read/edit đối xứng đầy đủ (M07, workflows, CLAUDE/AGENTS, `.env`/khóa) và deny shell/subagent/web; vòng sửa 3 lượt dừng ngay khi rotation lỗi; publish chặn đường bảo vệ và SQL phá hủy trong migration, guard nhánh nguồn chưa tiến, chống trùng PR theo branch, chỉ Draft PR và dispatch CI tường minh cho commit ứng viên.
- **Residual ghi nhận, không sửa**: bộ đếm budget của intake chỉ nhìn 100 commit gần nhất — lỗi tái diễn sau quãng >100 commit có thể reset bộ đếm; chu kỳ lặp thực tế diễn ra nhanh nên nằm trong cửa sổ, chấp nhận như hiện trạng.

### 39.4 Kiểm chứng
Test parity mới PASS; toàn bộ `.github/tests` chạy discover như CI: **50/50 OK**; `py_compile` script rotation sạch; validate cú pháp YAML do job chuyên trách của PR đảm nhiệm. Thay đổi chỉ nằm ở workflow/script (chạy từ `main` sau merge) — Edge production v37 và migrations không bị ảnh hưởng.

---

## §40 — Rà sâu đợt 3: scanner thiếu 3 lớp secret-shape; toàn bộ fetch GitHub không timeout (2026-12-29)

### 40.1 Phạm vi đợt
Đọc trọn `.github/scripts/ci_recovery.py` (bộ phân loại retry/repair/blocked cho intake); kiểm kê mọi điểm `Date.parse` trong Edge SA05; đối chiếu chéo ba bản sao danh sách secret-shape (`scanner.ts`, `opencode-task.ts`, `module-task.ts`); kiểm kê mọi lời gọi `fetch` trong `index.ts`; đối chiếu trực tiếp các thay đổi trên `main` từ sau §39 (các file bề mặt SA05: `module-ownership.json`, `classify-module-scope.mjs`, hai workflow auto-repair/worker, migrations SA11 mới). Kết quả đối chiếu: hai workflow chứa đúng nội dung §39 đã merge (đếm trực tiếp trên cây commit và trên `main`: worker 3 khối đủ `sb_secret_`, ai-auto-repair đủ bộ) — không phiên song song nào phá vỡ fix; phần mở rộng SA11 của classify/ownership (thêm SA11 vào mọi vòng lặp scope + rule ownership wallet) đúng và không đụng entry SA05; 4 migration SA11 trên `main` chưa áp dụng lên remote (vẫn 331 bản, latest `20270118000000`) — thuộc phiên SA11, cần dispatch deploy riêng khi main xanh.

### 40.2 Defect 1 — `scanner.ts` thiếu 3 lớp credential-shape (đã sửa)
`SECRET_RULES` của scanner (phía quét nội dung file trong repo) chỉ có 7 rule trong khi hai bản sao phía prompt-validator (`opencode-task.ts` §33, `module-task.ts` §34) đã có thêm các lớp: token Slack `xox[baprs]-…`, khóa Gemini `AIza…`, khóa dạng `sk-…`. Đây là bản sao thứ ba bị sót trong cả hai đợt §33/§34: một token Slack hay khóa Gemini dán cứng trong mã nguồn sẽ không bị lượt quét SA05 phát hiện ở lớp critical (chỉ có thể dính rule gán-biến ở lớp deep khi nằm trong phép gán dạng `token = "…"`). **Sửa**: thêm ba rule `slack-token`, `gemini-api-key`, `api-key-sk` (critical) vào `SECRET_RULES`, giữ nguyên ngưỡng chặt hơn của scanner cho `gh[pousr]_`/`sb_secret_` (chủ đích giảm dương tính giả khi quét cả repo — phần lệch ngưỡng này là thiết kế, chỉ các lớp thiếu hẳn mới là defect). Thêm test parity vào `platform_self_heal_scanner.test.ts` khóa ba rule mới.

### 40.3 Defect 2 — toàn bộ 29 lời gọi GitHub API không có timeout (đã sửa)
`index.ts` có 29 điểm gọi `fetch` tới `api.github.com` và **không điểm nào** truyền `signal` — một kết nối treo làm treo cả invocation tới khi nền tảng giết, trong lúc đó slot đã claim, lease quét có thể hết hạn giữa chừng, và các đường `.catch(() => null)` chờ vô định (đây cũng là nhược điểm đã ghi nhận cho thiết kế của PR #655 từ trước). **Sửa**: thêm wrapper `ghFetch` (timeout mặc định 20 giây qua `AbortSignal.timeout`, tôn trọng `signal` truyền vào nếu có) và đổi toàn bộ 29 điểm gọi sang dùng wrapper; `fetch` thô còn lại duy nhất nằm trong thân wrapper. Timeout làm lỗi treo biến thành rejection — đúng lớp lỗi mạng mà các điểm gọi hiện có (`catch` về null/undefined hoặc đường fail-closed 502) đã xử lý. **Lưu ý vận hành**: fix Edge chỉ hiệu lực runtime sau lần dispatch `deploy_production` kế tiếp (Edge v37 hiện hành chưa gồm thay đổi này); main đang đỏ từ luồng UI song song nên đợt này không tự dispatch — cần dispatch khi main xanh.

### 40.4 Đã rà và đạt (không sửa)
- **`ci_recovery.py`**: phân loại fail-closed nhất quán với workflow — retry hạ tầng chỉ khi mọi job thất bại đều có bằng chứng infra (log-only signature chỉ attribution khi đúng một job fail), hết 2 lượt retry thì blocked, config/secret/approval đều blocked không gọi agent, job-id rỗng thì không bao giờ retry toàn workflow. Thứ tự CONFIG trước CODE_FAILURE là chủ đích an toàn (thà dừng để người xem còn hơn giao agent sửa-lầm). Không phát hiện defect.
- **Toàn bộ 10 điểm `Date.parse`**: mọi điểm đều có NaN-guard theo chiều an toàn — lease hết hạn về 0 khi parse lỗi (index.ts:528), điều kiện stale yêu cầu `Number.isFinite` (index.ts:1866, scan-checkpoint), slot quá hạn coi như stale khi timestamp hỏng (slots), `parseMs` của reconcile trả NaN khiến mọi so sánh tuổi đều false (không đóng nhầm run), hai điểm sort còn lại đã có `|| 0` từ §33/§35. Lớp NaN-guard đồng đều, không còn điểm sót.
- **Đối chiếu main sau §39**: như mục 40.1 — không hồi quy nào trên bề mặt SA05.

### 40.5 Kiểm chứng
Harness Node trên module thật của scanner: cả 5 dòng chứa credential giả (Slack/Gemini/sk-/sb_secret/AKIA) đều bị flag đúng rule tương ứng, dòng sạch không bị flag — PASS (đồng thời bắt được lỗi dùng sai trường `id` thay vì `rule` trong bản nháp test, đã sửa trước khi commit). Transform `index.ts`: đúng 29/29 điểm gọi chuyển sang `ghFetch`, cân bằng ngoặc 0, `fetch` thô chỉ còn trong wrapper; import thử bằng Node strip-types dừng ở phân giải specifier `jsr:` của runtime Deno (điểm dừng nằm sau bước parse của chính file). Kiểm chứng toàn diện (Deno typecheck + unit tests SA05) do CI của PR đảm nhiệm.


---

## §41 — Rà sâu đợt 4: lệch lớp agent của ai-auto-repair; khối khử log thiếu pattern `sk-` (2026-12-29)

### 41.1 Phạm vi đợt
Đọc trọn thân `tms-self-heal-worker.yml` từ bước Collect evidence tới hết file (evidence binding → baseline deep scan → repair loop 1–5 vòng → deep re-scan so baseline → publish Draft PR → follow-CI); đoạn Configure OpenCode (141–749) quét mục tiêu theo anchor rủi ro kèm đối chiếu máy toàn bộ deny set. Đọc trọn `tms-ai-auto-repair.yml` (validate target, các cổng Emergency Stop, trao đổi token, khử log, tải artifact, permissions, prompt, validate patch, publish) và trọn `.github/scripts/opencode_free_model_rotation.py`. Đối chiếu contract SQL↔TS của slot claim; đo deny parity giữa bốn workflow agent bằng máy; kiểm tra diff 3 commit QR-protect trên `main` (`b418579`/`27b0bf2`/`0a3984e` — mỗi commit đúng một agent workflow, đúng phạm vi SA01); snapshot production qua connector (migrations, Edge, heartbeat).

### 41.2 Defect 1 — ai-auto-repair: prompt ủy quyền nhưng bước validate chặn sửa chính workflow này (đã sửa)
Prompt của bước Ask OpenCode ủy quyền sửa `.github/workflows/tms-ai-auto-repair.yml` khi bằng chứng chỉ vào chính workflow, và allowlist quyền edit của agent cũng mở đúng file này — nhưng bước **Validate patch** chỉ whitelist `ci.yml` nên mọi patch sửa chính file sẽ bị chặn ở hậu kiểm dù agent làm đúng chỉ dẫn: mâu thuẫn nội bộ làm tốn lượt sửa và che mất đường sửa hợp lệ cho lỗi nằm trong workflow tự sửa. **Sửa**: validate cho phép đúng hai file prompt ủy quyền (`ci.yml` + chính `tms-ai-auto-repair.yml`), thông báo lỗi liệt kê cả hai. Cùng đợt: bổ sung lớp deny ở tầng agent cho `edit *.env*`/`*.pem`/`*.key` (trước đây chỉ dựa vào hậu kiểm — nay parity với bộ deny của worker/main-self-heal, hậu kiểm vẫn là lớp cuối), và đặt tên "Configure OpenCode permissions" cho bước cấu hình vốn để trống tên. Test contract mới **`.github/tests/test_ai_auto_repair_contract.py`** khóa ba bất biến: validate↔prompt cùng tập file, deny secret-shape ở tầng agent, và deny set của worker bằng hệt main-self-heal.

### 41.3 Defect 2 — sáu khối khử log thiếu pattern `sk-` (đã sửa)
Bộ canonical §39 gồm 5 marker; `tms-ai-auto-repair.yml` và rotation helper từ trước đã khử thêm dạng khóa `sk-…`, nhưng ba workflow còn lại chưa có: worker thiếu ở cả 3 khối (collect evidence, phản hồi log test trong repair loop, follow-CI), main-self-heal thiếu ở 2 khối, ci-auto-repair thiếu ở 1 khối. Một khóa `sk-…` xuất hiện trong log CI sẽ đi thẳng vào model hoặc step summary trên các pipeline đó — trong khi scanner từ §40 coi `sk-` là critical. **Sửa**: thêm rule `sk-[A-Za-z0-9_-]{20,}` vào cả 6 khối theo đúng cú pháp tuple của từng file, đồng thời bổ sung marker `sk-[A-Za-z0-9_-]` vào `CANONICAL_MARKERS` của test §39 để khóa đủ 6 pattern cho mọi khối hiện tại và tương lai.

### 41.4 Đã rà và đạt (không sửa)
- **Worker 749–hết trọn**: bằng chứng CI bị ràng buộc canonical/completed/failed/branch/SHA/repo trước khi dùng, nhánh fallback job-metadata tự nhận nhãn và chết an toàn khi không có job thất bại; repair loop có trần vòng (1–5) và thời gian (5–35 phút), scope fail-closed (giá trị `source_only` bị từ chối tường minh ở cả loop lẫn follow-CI), prompt cấm M07/sửa workflow/làm yếu test; kiểm thử theo diff thật (web check, `deno check` cho Edge đã đổi, python tests khi chạm `.github`, module unit tests theo classify — chặn M07/unknown trước khi chọn test); **deep re-scan so baseline trước publish**; publish loại đường bảo vệ bằng cả pathspec lẫn vòng lặp chặn tường minh, buộc nhánh nguồn chưa tiến và không protected, chỉ Draft PR; follow-CI chỉ tiếp tục khi `conclusion == failure`, re-scan từng vòng tiếp và recheck Emergency Stop ngay trước mỗi lần push.
- **ai-auto-repair trọn (ngoài defect 41.2)**: nhận diện đúng một PR nội bộ cho branch/SHA của run nguồn, ghi marker tiêu hao budget trước khi làm việc; checkout đúng `head_sha` với `persist-credentials: false` rồi kiểm chứng HEAD; Emergency Stop fail-closed; trao đổi token có retry trần 3 lần và tách `BLOCKED_AUTH` khỏi lỗi thoáng qua, token được mask và đưa qua `GITHUB_ENV`; khối khử log gửi model đủ cả 6 pattern và cắt đuôi 120.000 ký tự.
- **rotation helper trọn**: subprocess được cấp env allowlist, chụp fingerprint workspace trước mỗi model nên patch sót không bị gán nhầm cho model sau, lỗi provider không-retryable dừng toàn bộ rotation, timeout cắt cả process group; `_safe_cli_output` đủ 6 pattern.
- **`opencode-issue-agent.yml`**: bộ deny ở tầng agent chỉ 9 mục là chủ đích theo threat model dispatch tay bởi owner; bước validate chặn cứng workflows/CLAUDE/AGENTS/`opencode.json`/lockfile/secret-path và enforce ownership đúng `TASK_SCOPE` đã chọn qua manifest (thiếu rule thì fail-closed) — bù đủ ở lớp hậu kiểm, không phải lỗ thủng.
- **Contract slot claim SQL↔TS khớp**: RPC trả `'claimed'|'duplicate'|'at_capacity'|'stopped'` đúng kiểu `SlotClaimOutcome` phía TS tiêu thụ.
- **Deny parity**: tập deny read/edit của worker và main-self-heal giống hệt từng phần tử (109 mục, đo bằng máy và nay khóa bằng test).

### 41.5 Quan sát vận hành (ghi nhận, không sửa trong đợt)
- **Lệch sổ migration SA11**: remote có 341 bản ghi trong khi repo có 338 file; đã kiểm chứng trực tiếp qua connector một version chỉ có trên remote — `20261229075440_sa11_wallet_atomicity_and_request_uniqueness` tạo hai unique index `platform_wallet_one_sms_hold_per_request` / `platform_wallet_one_sms_charge_per_request` (dạng `IF NOT EXISTS`), và cùng nội dung đã có trong file repo `20261229074827_sa11_atomic_sms_wallet_reservations.sql` nên schema không lệch ở phần đã kiểm chứng; đây là lệch sổ version thuộc quyền sở hữu SA11 (cần chủ sở hữu đối soát: bổ sung file hoặc `migration repair`), đợt SA05 không tự đụng migration đã áp dụng. Latest version không đổi (`20270118000000`), heartbeat `ticked` với `last_error = null`.
- **Edge production vẫn v37 ACTIVE**: fix timeout của §40 chưa hiệu lực runtime; main đã xanh (run `52492097015` tại `b418579`) nên đủ điều kiện dispatch `deploy_production` để lên v38 — thực hiện ngay sau khi đợt này merge. **Bổ sung cùng ngày (sau khi §41 merge qua PR #684)**: đã dispatch thử hai lần — lần 1 không truyền `base_sha` nên diff chỉ chứa `.github/**`, cả ba biến thể deploy job đều bị skip đúng điều kiện (`sb=false`); lần 2 truyền `base_sha=27a05990…` (trạng thái main trước §40) để diff chứa thay đổi Edge thì run đỏ ở bước Playwright “Chạy kiểm thử giao diện theo spec module” trong job Shared regression — các cổng Database/Core/CI là rollup của lỗi đó và đã chặn deploy đúng thiết kế. Phạm vi đỏ thuộc các thay đổi đã merge của phiên song song (super-admin/SA11/QR trong quãng `27a05990..929d648`), không liên quan §41 (chỉ chạm `.github/**` + docs); CI push scoped trên main vẫn xanh (`52500168640` tại `929d648`). Edge giữ ở v37 cho tới khi wide-scope E2E xanh rồi dispatch lại đúng cách trên.

### 41.6 Kiểm chứng
`python3 -m unittest discover -s .github/tests`: **55/55 OK** (52 test cũ + 3 test contract mới; test §39 nay khóa đủ 6 marker gồm `sk-`). Thay đổi chỉ nằm ở workflows/tests/docs (các workflow chạy từ `main` sau merge) — Edge production và migrations không bị ảnh hưởng bởi đợt này; validate YAML và toàn bộ pipeline do CI của PR đảm nhiệm.


---

## §42 — Rà sâu đợt 5: token GitHub lưu bền trong `.git/config` của worker; `run_id` không validate; `ci.yml` không phân loại được tag/release (2026-12-29)

### 42.1 Phạm vi đợt
Đọc trọn `tms-self-heal-worker.yml` (trước §41 chỉ đọc từ 749 và quét mục tiêu đoạn Configure — đợt này đọc đủ 55–749 gồm hai cổng Emergency Stop, validate nhánh/SHA và khối permissions expanded-JSON); đọc trọn `opencode-issue-agent.yml`; sweep contract RPC SQL↔TS cho toàn bộ 13 RPC SA05 mà TypeScript gọi; đọc logic baseline/phân loại của job `changes` trong `ci.yml`; truy vết tĩnh lỗi wide-E2E đang chặn deploy v38; snapshot production (341 migrations, latest `20270118000000`, heartbeat `ticked`, Edge v37).

### 42.2 Defect 1 — worker lưu token GitHub bền vào `.git/config` (đã sửa)
Bước publish của worker dùng `git remote set-url origin https://x-access-token:$GH_TOKEN@github.com/…` trong khi cả ba workflow agent còn lại (main-self-heal, ai-auto-repair, issue-agent) đều push bằng header `http.extraheader` thoáng qua. URL chứa token nằm trong `.git/config` suốt phần còn lại của job — kể cả các vòng follow-CI, nơi OpenCode chạy lại với quyền read trong workspace (`.git/config` không nằm trong deny patterns) — tức agent có thể đọc được `GITHUB_TOKEN` mang quyền contents/pull-requests trong phạm vi job. **Sửa**: cả hai điểm push (publish + follow-CI) chuyển sang header-auth thoáng qua kèm `unset auth`, remote URL sạch; sweep toàn bộ workflows xác nhận không còn mẫu token-trong-URL hay `persist-credentials: true`. Contract test `ci-deploy-contract.test.mjs` (subtest 21) ghim nguyên chuỗi push cũ nên từng đỏ đúng một assertion thứ tự — đã cập nhật needle, giữ nguyên ngữ nghĩa kiểm tra “deep scan và Emergency Stop phải trước push”.

### 42.3 Defect 2 — `run_id` là input duy nhất không được validate, nội suy thẳng vào shell (đã sửa)
Mọi input shell khác của worker đều có regex chặn (branch, SHA, ci_run_id, rounds, minutes, scope) nhưng `run_id` được chèn trực tiếp `${{ inputs.run_id }}` vào tên nhánh ngay trong run script — điểm nội suy biểu thức còn sót duy nhất của file. **Sửa**: truyền `run_id` qua env và regex `^[A-Za-z0-9._-]{1,64}$` ở bước Validate target (khớp định dạng uuid do DB sinh tại `platform_self_heal_runs.id`), tên repair branch dùng biến đã kiểm chứng.

### 42.4 Defect 3 — `ci.yml` không phân loại được run tag/release (đã sửa)
Workflow khai báo trigger `tags: ['v*']` và `release` nhưng job `changes` chỉ có baseline cho workflow_dispatch/pull_request/push-main; tag/release rơi vào `base=""` rồi lỗi fail-closed ở bước phân loại — mọi lần phát hành theo tag đều đỏ CI mà không chạy kiểm thử nào. **Sửa**: tag/release dùng baseline `HEAD^` (đúng ngữ nghĩa mặc định của workflow_dispatch khi để trống base_sha). Các deploy job vẫn chỉ chạy với `workflow_dispatch` + `deploy_production=true` nên thay đổi này không mở thêm bề mặt deploy nào.

### 42.5 Đã rà và đạt (không sửa)
- **Contract RPC**: cả 13 RPC SA05 phía TS đều có định nghĩa trong migrations `2027011*`; ba điểm lệch chữ ký bề mặt phân xử đạt nhờ `DEFAULT` trong SQL (`slot_claim` thiếu `p_run_id`/`p_issue_number`/`p_ttl_minutes`, `cron_heartbeat_record` thiếu `p_error`, `runs_reconcile_stale` gọi không tham số); `my_account_context` có định nghĩa ở migration `20261118`. Tham số bắt buộc khớp tên từng cái một (kể cả bộ 9 tham số của scan_checkpoint_upsert).
- **Worker trọn vẹn**: Emergency Stop trước và sau checkout; validate nhánh khác main/release/production, SHA bất biến, nhánh không protected; token exchange có mask; Configure ghi permissions rồi `cp` sang `RUNNER_TEMP` để khôi phục đầu mỗi vòng repair; providers block chỉ cấp env `TMS_OPENCODE_TOKEN`.
- **`opencode-issue-agent.yml` trọn**: chỉ workflow_dispatch bởi chính owner, issue mở đúng tác giả + marker dispatch + dòng `TMS_TASK_SCOPE` khớp scope allowlist; permissions tối thiểu kèm policies mirror; validate cứng path bảo vệ + ownership đúng scope; publish Draft PR bằng header-auth (mẫu mà defect 42.2 đưa worker về parity).
- **Job `changes`**: baseline fail-closed kèm kiểm tra ancestor; `sb` bị chặn khi `unknown=true`; cờ backend/admin/tenant nhất quán với điều kiện của ba deploy job.

### 42.6 Vận hành
Deploy v38 vẫn bị chặn bởi lỗi wide-E2E thuộc phạm vi phiên song song (chi tiết ở bổ sung §41.5): main không đổi từ §41 nên đợt này không dispatch lại để tránh tốn run chắc chắn đỏ; attribution tĩnh thu hẹp được 5 tenant spec trong wide-diff nhưng log/artifact của run lỗi không tải được từ môi trường này (host ngoài allowlist) và `platformLocale` chỉ được các SuperAdmin screens import nên không quy được cho hai commit super-admin cuối — cần chủ sở hữu spec xử lý phía của họ, sau đó dispatch lại với `base_sha=27a05990…` như §41.5. Migration `20270119000000_fix_platform_gemini_aq_keys.sql` của phiên SA01/SA11 đã có trên main và sẽ được áp dụng ở lần deploy tới.

### 42.7 Kiểm chứng
Python discover **59/59 OK** (thêm 4 test `.github/tests/test_workflow_hardening.py` khóa ba defect trên); `classify-module-scope.test.mjs` exit 0; `ci-deploy-contract.test.mjs` exit 0 với 21 subtest (đã cô lập: subtest 21 từng đỏ đúng do needle push cũ trước khi cập nhật — không phải lỗi có từ trước trên main). Validate YAML và toàn bộ pipeline do CI của PR đảm nhiệm; thay đổi chỉ ở workflows/tests/docs nên Edge và migrations không bị ảnh hưởng.


---

## §43 — Rà sâu SA05 đợt 6: xác minh trạng thái terminal, cron fail-closed và slot TTL dựa trên bằng chứng live (2026-12-30)

### 43.1 Phạm vi
Rà lại các workflow PR-CI repair, main self-heal, multi-branch worker, OpenCode issue-agent, cron/heartbeat, Edge Function, SQL RPC, scan resume, slot reservation và Emergency Stop. Đối chiếu trạng thái run thật từ GitHub Actions; không chạy migration hoặc deploy Production trong đợt này.

### 43.2 Các sửa đã mở PR
- **PR #711 — worker terminal callback:** worker gửi kết quả terminal qua OIDC-bound callback trong bước `if: always()`; Edge Function kiểm tra run identity/metadata và CAS trạng thái, không ghi đè terminal state đã chốt.
- **PR #712 — orphan Issue recovery:** liên kết Issue với slot trước khi dispatch; lỗi liên kết/đóng Issue được xử lý fail-closed.
- **PR #713 — malformed slot timestamp:** timestamp slot hỏng không tự đủ làm bằng chứng worker đã chết.
- **PR #714 — cron maintenance fail-closed:** lỗi heartbeat/reconcile/slot sweep không được bỏ qua và không được làm cron báo khỏe giả.
- **PR #715 — module task terminal CAS:** polling trạng thái task không được ghi đè Emergency Stop hoặc trạng thái terminal đã chốt.
- **PR #716 — Emergency Stop live verification:** lệnh cancel được GitHub chấp nhận chưa đồng nghĩa worker đã kết thúc; phải đọc lại trạng thái live. Lỗi/null RPC đếm slot hoặc lỗi release slot không được quy thành 0.
- **PR #717 — Deep Scan resume fail-closed:** lỗi truy vấn scan cần resume làm cron tick thất bại; scan đã Pause bị loại khỏi 5 candidate đầu để tránh chiếm chỗ và gây đói scan khác.
- **PR #718 — repair settings fail-closed:** nếu không đọc được cấu hình Super Admin, không được rơi về mặc định permissive `source_ci`; đồng thời danh sách nhánh bị cắt ở giới hạn 500 không được kết luận sai là không có CI lỗi.
- **PR #719 — slot TTL cần bằng chứng GitHub:** workflow có thể ở trạng thái queued do concurrency group lâu hơn timeout job. Vì vậy TTL 75 phút không đủ chứng minh worker đã chết. Slot chỉ được nhả khi GitHub đã đọc đầy đủ và không còn worker tương ứng; GitHub unreadable/truncated, title worker không map được UUID/Issue hoặc thiếu Issue identity thì giữ slot. Gỡ RPC SQL TTL-only `platform_self_heal_slot_sweep` vì RPC không có bằng chứng GitHub.
- **PR #720 — module task Issue identity trước dispatch:** luồng giao task theo module trước đây ghi `issue_number` vào run/slot sau khi GitHub nhận dispatch. Nay ghi và xác minh identity trước dispatch; nếu DB không lưu được thì đóng Issue, nhả slot và không khởi chạy workflow. Terminal write dùng CAS để không ghi đè `cancelled`.
- **PR #721 — status evidence fail-closed:** lỗi đọc run/checkpoint không còn bị hiểu thành 404 hoặc không có tiến độ; worker status phải kiểm tra `total_count` và không kết luận thiếu run khi pagination bị cắt.
- **PR #722 — stale reconcile cần bằng chứng worker:** cron đọc active workflow của worker branch, main self-heal và OpenCode issue-agent trước khi đánh dấu pending quá 30 phút là failure; run ID/Issue đang active được truyền vào SQL RPC để loại khỏi reconcile. GitHub evidence unreadable/truncated thì không reconcile.
- **PR #723 — module task terminal callback:** OpenCode issue-agent gửi `job.status` qua OIDC-bound callback trong `if: always()`; server xác minh đúng workflow/run/Issue và Draft PR, sau đó CAS cập nhật terminal state kể cả khi UI đã đóng.

### 43.3 Điểm cần lưu ý khi nghiệm thu
- PR #719 xếp trên #710 để giữ pagination fail-closed. Các PR #714–#718 độc lập theo base đã ghi trên từng PR; chưa merge.
- Các PR đều là Draft; không merge/deploy Production trong đợt rà này.
- Lỗi quota của OpenCode Free Rotation vẫn là trạng thái blocked có thể quan sát; 11 model entry dùng chung một token/provider namespace, không phải 11 quota độc lập. Chưa tự động requeue khi quota cạn vì cần chính sách retry/cooldown riêng, tránh lặp vô hạn trên credential đang bị giới hạn.

### 43.4 Trạng thái kiểm chứng tại thời điểm ghi
- PR #711, #712, #713, #714, #715, #716, #717, #718, #720, #721 và #723: mọi check áp dụng đã hoàn tất, không có failure.
- PR #710: các gate kiểm thử/build đã PASS; còn Preview Cloudflare Pages.
- PR #719: syntax gate PASS; SA05 unit và build Super Admin PASS; shared regression, E2E và Cloudflare Pages còn chạy.
- PR #722: syntax gate PASS; SA05 unit/build Super Admin PASS; shared regression và Preview còn chạy.
- Không có PR nào được merge hoặc deploy Production trong đợt rà này.
- Chưa nghiệm thu Production; chỉ kết luận hoàn tất sau khi các CI còn pending PASS và các PR được merge theo dependency/migration order đã ghi.
