# Tự động phục hồi CI (#515) — hợp đồng nối workflow

> Trạng thái: **engine + test đã được thêm**. Hai workflow intake hiện có gọi script qua giao diện CLI cũ (`--jobs/--conclusion/--run-attempt/--log`); PR này giữ adapter tương thích để không làm gãy caller. Chưa có bằng chứng end-to-end cho chuỗi Detective → OpenCode → Draft PR → CI hoặc heartbeat; không báo PASS cho các phần đó.
> (+ `.github/tests/test_ci_recovery.py`, chạy qua `python3 -m unittest discover -s .github/tests`
> trong job CI hiện có). **Chưa có bằng chứng sống** trên GitHub cho tới khi workflow nối
> bên dưới được áp dụng và một failure mô phỏng được xử lý thật. Không báo PASS cho phần này
> khi chưa có run đó.

## Vì sao trước đây vẫn phải bấm Rerun tay

| Trigger hiện có | Chỉ xử lý | Thiếu |
|---|---|---|
| `ci-auto-repair.yml` | `CI` trên `main`, `conclusion == failure`, push/workflow_dispatch | PR, `action_required`, cancelled/timeout; không phân loại — lỗi hạ tầng cũng giao sửa code trên `main` |
| `tms-ai-auto-repair.yml` | `CI` của PR `opencode/task-*` hoặc PR #385/#489, `failure` | PR thường/cũ khác; sửa trực tiếp trên nhánh PR (không qua Detective → Draft PR riêng) |
| `ci_recovery.py` (bản cũ) | — | Không caller, không test; chỉ đọc tên job/step nên không thấy annotation/log; `startup_failure` xếp nhầm `code_failure` |

## Quyết định (`classify_run` → `Decision`)

| Category | Action | Ý nghĩa |
|---|---|---|
| `approval_blocked` | `report_blocked` (BLOCKED) | `action_required`/`waiting`/approval trong annotation. Không bypass, không tự cấp quyền |
| `permission_blocked` | `report_blocked` (BLOCKED) | Thiếu quyền/token/OIDC theo annotation tường minh (HTTP 401/403, token exchange…). Không dùng secret/token mới |
| `config_blocked` | `report_blocked` (BLOCKED) | `startup_failure`, workflow/secret/cấu hình thiếu |
| `cancelled_superseded` | `noop` | Bị hủy/thay thế bởi lượt mới hơn — retry sẽ đua với lượt mới |
| `not_completed` / `skipped` | `noop` | Chưa xong / bị lọc phạm vi hợp lệ |
| `infrastructure_transient`, `timeout_transient` | `retry_failed_jobs` | Chỉ retry job thất bại, tối đa `MAX_RETRY_ATTEMPTS=2` lần chạy, backoff 60s/180s |
| `code_failure` | `dispatch_self_heal` | Chuỗi bắt buộc: `detective` (chỉ đọc) → `opencode_draft_pr` (branch riêng) → `ci_rerun`. Không merge, không deploy Production |
| `success` | `noop` (PASS) | Không đụng job đã PASS trên cùng commit |

`Decision` còn mang `app_scope` (`super_admin`/`tms_tenant`/`shared`/`unknown`, theo job
thất bại — CLAUDE.md mục 7A: lỗi một app không gán sang app kia) và đúng một `owner_action`
khi BLOCKED.

## Wiring workflow hiện có và phần còn thiếu

Hai workflow `.github/workflows/ci-auto-repair.yml` (main) và `.github/workflows/tms-ai-auto-repair.yml` (PR) là caller của engine legacy. PR này giữ adapter CLI để bảo toàn hợp đồng caller. Các workflow vẫn cần nâng cấp riêng để tiêu thụ đầy đủ JSON quyết định, enforce `eligible.allowed`, ghi heartbeat upsert, lưu idempotency bền vững và chứng minh chuỗi Detective → OpenCode → Draft PR → CI. Những phần đó chưa được nghiệm thu sống.
Workflow nối vào phải thỏa:

```yaml
on:
  workflow_run:
    workflows: ["CI"]
    types: [completed, waiting]   # waiting = đang chờ duyệt (action_required)
permissions:                      # tối thiểu, tách theo job nếu tách được
  actions: write                  # rerun failed jobs cho nhánh retryable
  contents: read
  issues: write                   # heartbeat comment
  pull-requests: write            # heartbeat comment trên PR
concurrency:
  group: tms-ci-recovery-pr-${{ ... }}  # hoặc -main; lấy từ ci_recovery.concurrency_group()
  cancel-in-progress: false
```

Luồng trong job:

1. Lấy run + jobs + annotation của job thất bại (`gh run view`, `gh api .../check-runs/{id}/annotations`),
   bỏ qua event do chính heartbeat comment của bot tạo ra (`should_ignore_bot_event` —
   chống vòng lặp do bot comment).
2. `python3 .github/scripts/ci_recovery.py classify --run-json @run.json --jobs-json @jobs.json
   --repo <repo> --pr-number <n> --fingerprint <fp> --head-sha <sha>` kèm `--prior-action`
   cho mọi idempotency key đã ghi nhận. Chỉ hành động khi `eligible.allowed`; head đã di
   chuyển thì truyền `--stale-head` (phải `false` mới dispatch).
3. `retry.allowed` → chờ `retry.backoff_seconds` rồi rerun **failed jobs only**
   (`gh run rerun <id> --failed`). Hết hạn mức thì báo FAIL kèm fingerprint, không lặp vô hạn.
4. `self_heal.allowed` → tạo nhiệm vụ **TMS Error Detective (chỉ đọc)** trước; chỉ khi
   Detective kết luận lỗi code mới giao OpenCode sửa trên branch riêng → Draft PR → CI chạy lại.
   Chặn trùng bằng `self_heal_idempotency_key` (cùng repo+SHA+fingerprint chỉ dispatch một lần)
   và dừng khi cùng fingerprint đã sửa ≥ 8 lần (`fingerprint_loop_guard`).
5. BLOCKED → không retry, không dispatch; comment đúng `owner_action` duy nhất cần chủ repo làm.
6. Heartbeat: upsert **một** comment chứa `status_comment` (marker `<!-- tms-ci-recovery:… -->`,
   trạng thái PASS/FAIL/BLOCKED/RUNNING, link run/PR/Issue) thay vì comment mới mỗi lần.

Không trigger cho fork PR (ghi quyền), không tự merge, không deploy Production, không đụng
secrets/billing/auth/migration phá hủy, không dùng provider cấm theo CLAUDE.md mục 20.5.
