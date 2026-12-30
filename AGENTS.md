# Repository instructions for AI coding agents

## Mandatory first step

Before inspecting, planning, editing, testing, reviewing, committing, or deploying any code in this repository:

1. Read the complete root-level `CLAUDE.md`. It is the canonical source of project rules and approved business decisions. Read `CLAUDE.md` once at the start of a session and apply it throughout; re-read only if the file changes or when switching to a different module.
2. Read the relevant module entry in `docs/MODULE-REGISTRY.md` (if present) and any linked module-specific instructions.
3. Treat these instructions as mandatory. Do not override, weaken, or silently reinterpret `CLAUDE.md`.
4. If instructions conflict, stop and report the exact conflict. Do not guess.

## Mandatory read-before-work and TEST gate

Before any agent reads task-specific source/logs, plans, edits, runs commands, or delegates work:
1. Read the complete root `CLAUDE.md` first (including its highest-priority rules).
2. Read this complete `AGENTS.md`.
3. Read `docs/MODULE-REGISTRY.md`, identify the owning app/module, and read the linked module instructions. For M06, also read `docs/rules/TMS-DOC-BASELINE-01.md`.
4. Read `docs/TEST_ENVIRONMENT.md` and the relevant test/acceptance instructions before choosing a test command.
5. Confirm the read set and scope in the task record/log before the first source edit. If any mandatory file is missing, unreadable, or conflicts with another rule, stop the affected work and report the exact blocker; do not guess.

After a code/config/test change, local quick checks are provisional only. Run the appropriate isolated TEST tier(s) and the canonical CI required checks for the changed scope. A self-healing worker may report success only after the CI run for the exact repaired commit completes successfully; a patch, typecheck, build, or local unit test alone is not final acceptance. Keep PASS/FAIL/NOT RUN evidence and never convert skipped tests into PASS.

## Work and delivery rules

- Follow the repository's architecture, security, tenant-isolation, authorization, data-integrity, UI, and business rules in `CLAUDE.md`.
- Never expose secrets, tenant credentials, personal data, or production data in code, prompts, logs, commits, or test fixtures.
- Do not change production data, secrets, billing, permissions, authentication, destructive migrations, or deployment infrastructure/configuration without explicit owner approval. If a task genuinely requires changes to RLS, authentication, permissions, or destructive migrations, draft the migration/proposal file only and stop for explicit owner approval before applying it to the database. This restriction does not require separate approval for ordinary application code commits and Production deployments already authorized by `CLAUDE.md` section 10; do not reinterpret it as a PR, Preview, or manual-approval gate.
- For ordinary approved fixes, use the owner's requested direct-to-`main` iterative workflow when repository permissions permit it. Do not create a pull request merely by habit.
- If direct push is blocked, do not bypass branch protections or weaken security controls. Report the blocker and use the approved route.
- Autonomous repair: Do not stop after one or two failed attempts. Re-read new logs, traces, screenshots, diffs, and runtime evidence; revise the root-cause hypothesis and continue repairing/testing without asking the owner to approve ordinary code changes. The supervisor may stop only after 8 consecutive main-branch commits with the exact same normalized failure fingerprint, or when the blocker requires a destructive Production action, exposure/change of real secrets, or an unavailable external credential. Never bypass security controls to continue.
- Do not claim a change is tested, deployed, or verified without evidence. Report the exact commit, checks performed, and deployment status.
- Keep changes scoped to the assigned task. Avoid unrelated refactors, duplicate branches, and duplicate pull requests.
- Do not use Gemini for coding, code editing, PR review, or code verification workflows. This restriction does not apply to Gemini features inside the running TMS application; follow `CLAUDE.md` for runtime AI behavior.

## Continuous execution — mandatory

- Once a clear task is accepted, keep executing the full safe workflow. Do not stop after a small patch, one file, one test, or a progress note.
- Do not ask the owner to say “continue” for ordinary in-scope engineering steps. Do not send fragmented progress reports while useful work remains; report only at completion, a genuine blocker, a mandatory safety approval point, or a platform/resource limit.
- On test/CI failure, inspect the exact run and commit, repair the root cause, and rerun affected checks. While independent jobs are pending, continue safe independent work and return to the pending jobs.
- Persist a resumable checkpoint: task/scope, read-set, branch and SHA, changed files, attempted hypotheses, test/CI evidence, current step and next step. Resume from that checkpoint after interruption; do not restart blindly or duplicate work.
- Stop only at verified PASS, a genuine external blocker, a mandatory safety approval boundary, or an actual platform/configured resource limit. A FAIL that remains fixable in scope means continue.
- Platform limits cannot be overridden by repository instructions. Never claim background execution after a ChatGPT turn ends. If a turn is cut off, preserve the exact continuation point and resume when execution is available.
- TMS agents should use durable task state, bounded retry/backoff, deduplication, loop detection and emergency stop. Reaching a configured limit means checkpoint + explicit status, not false success.
- This section supplements, and must not weaken, CLAUDE.md section 20.9 or any security, ownership, TEST/CI and Production guard.

## Fast delivery across the entire TMS ecosystem

Áp dụng cho mọi module và mọi loại thay đổi: Super Admin, Điều hành, AI Center, nhân sự, lịch xe, vé, tài chính, tích hợp trình duyệt và các ứng dụng liên quan.

- Chọn con đường ngắn nhất an toàn: xác định nguyên nhân → sửa đúng phạm vi → kiểm tra theo rủi ro → triển khai theo quy trình đã được cho phép → xác nhận trên ứng dụng thực tế.
- Tự phân loại phạm vi ảnh hưởng; không bắt người dùng quyết định lại mức kiểm thử cho từng thay đổi thông thường.
- Sửa giao diện nhỏ: chạy kiểm tra frontend nhanh và kiểm tra đúng màn hình bị ảnh hưởng.
- Sửa chức năng/API/tích hợp: kiểm thử luồng và hợp đồng liên quan.
- Sửa xác thực, phân quyền, RLS, tenant isolation, dữ liệu, tiền/vé hoặc migration: giữ đầy đủ các kiểm tra bảo mật, toàn vẹn dữ liệu và migration liên quan.
- Chạy song song các job độc lập; tận dụng cache và kết quả PASS còn hợp lệ. Không chạy lại kiểm thử không bị ảnh hưởng trên cùng đầu vào/commit.
- Chỉ build module riêng khi cấu trúc dự án thực sự hỗ trợ build độc lập; nếu dùng chung bundle hoặc dependency thì phải kiểm tra phần dùng chung bị ảnh hưởng.
- Không để lỗi không liên quan chặn một thay đổi độc lập đã đạt các điều kiện phát hành. Không được bỏ qua required checks, ci-gate, kiểm tra bảo mật hoặc full pipeline bắt buộc trên main/release/Production theo CLAUDE.md mục 12.
- Khi đủ điều kiện, tiếp tục push/deploy theo quyền và quy trình đã được CLAUDE.md cho phép; không thêm vòng PR, preview hay phê duyệt trung gian chỉ vì thói quen.
- Sau triển khai, xác minh đúng commit/phiên bản và chức năng thực tế; không đồng nhất trạng thái build, push hoặc deploy với nghiệm thu.
- Báo cáo ngắn: nội dung sửa, kiểm tra đã chạy/kế thừa, commit, trạng thái deploy và lỗi còn lại. Không báo cáo tiến độ dài hoặc tuyên bố PASS khi chưa có bằng chứng.

Mục tiêu: mọi yêu cầu sửa đổi trên toàn TMS phải được xử lý nhanh gọn, không kiểm tra trùng lặp, nhưng tuyệt đối không đánh đổi an toàn dữ liệu, bảo mật hoặc độ tin cậy Production.

## Agent acknowledgement

At the start of each task, state that `AGENTS.md` and the applicable `CLAUDE.md` rules were read. If the tool cannot access either file, stop and ask for the instructions rather than proceeding from assumptions.

## Module and engineering memory references

- Read `docs/MODULE-REGISTRY.md` when assigning, locating, or changing a module. Treat GitHub as the live source of truth for branch and PR status; registry status is an index that must be refreshed when work changes.
- Search `docs/engineering/EVOLUTION-MEMORY.md` for relevant module, error, tool, or workflow lessons. Use only relevant entries and distinguish confirmed causes from hypotheses.
- Before publishing, inspect `git status --short` and the complete diff. Remove generated files (including Python bytecode/cache) unless required by the task. Do not weaken repository automation protections to make a publish pass.
- Use non-interactive commands in agent runners, bounded timeouts, and explicit defaults. Avoid commands that wait for terminal input or dump unbounded output.
- When a failure or meaningful new technique yields a reusable lesson, update Evolution Memory using its template. Keep it repository-only; never place tenant or user memory in this file.
