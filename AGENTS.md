# Repository instructions for AI coding agents

## Mandatory first step

Before inspecting, planning, editing, testing, reviewing, committing, or deploying any code in this repository:

1. Read the complete root-level `CLAUDE.md`. It is the canonical source of project rules and approved business decisions. Read `CLAUDE.md` once at the start of a session and apply it throughout; re-read only if the file changes or when switching to a different module.
2. Read the relevant module entry in `docs/MODULE-REGISTRY.md` (if present) and any linked module-specific instructions.
3. Treat these instructions as mandatory. Do not override, weaken, or silently reinterpret `CLAUDE.md`.
4. If instructions conflict, stop and report the exact conflict. Do not guess.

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

## Test scope isolation (mandatory)
- When the owner selects specific Playwright E2E files, run only those files with `npm run test:ui:scope -- e2e/<file>.spec.ts [e2e/<another-file>.spec.ts]` from `web/`.
- The scoped runner rejects an empty target and paths outside `web/e2e/*.spec.ts`; it invokes Playwright with `--no-deps`. Never replace a scoped request with bare `npx playwright test`, `npm run test:ui`, or `npm run check`.
- Do not add Playwright project dependencies merely to sequence unrelated test projects. Shared setup belongs in fixtures/global setup, not by making one module's full suite a dependency of another.
- Run the full suite only when the owner explicitly requests Full Test/full regression or when the required main/release CI gate runs. Shared build/typecheck steps may still be needed, but do not execute unrelated module test suites during a scoped run.

## ALL JOB module isolation (mandatory)
- Every task, agent run, repair loop, review, build, and test must stay within the assigned M01–M10 module and its directly required dependencies. Do not scan, modify, build, or test unrelated modules by default.
- Select source files, unit tests, E2E specs, Edge Functions, and CI jobs from the changed paths and the module registry. Do not run all module tests because one module changed.
- Shared components, package manifests/lockfiles, database migrations, shared RPC/contracts, and shared CI scripts are explicit cross-module dependencies. Expand only to the minimum affected consumers and record the dependency reason; never infer that every module is affected.
- Super Admin and TMS tenant previews/builds remain independent. Admin-only changes must not trigger tenant Preview; tenant-only changes must not trigger Super Admin Preview. Shared UI/dependency changes may trigger both.
- CI keeps its stable required workflow/job present. Scope filtering is performed inside the job; skipped steps are acceptable only when the classifier proves their paths are unrelated. Full regression remains mandatory on main/release/Production gates or when the owner explicitly requests Full Test.
- AI repair workflows must use `.github/scripts/validate-changed-scope.sh` for changed web/extension files. Reuse installed dependencies while the lockfile fingerprint is unchanged; do not rerun `npm ci` or `npm run check` on every repair round. Full web checks remain mandatory for package manifest/lockfile changes and main/release gates.
- If a cross-module dependency is technically required, state the exact shared path/contract and the minimum affected scope before expanding the work. Do not let unrelated module failures be attributed to the assigned module.
