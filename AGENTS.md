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
- Ordinary application-code/configuration changes explicitly assigned by the owner may be pushed to `main` and deployed to the matching Production application immediately after required release gates pass; do not ask for a second deployment confirmation or stop at Preview. Follow `CLAUDE.md` sections 22 and 22.1, including the immediate trigger and post-deploy verification rules. This standing authorization does not authorize changing secrets/credentials, production business data, billing, permissions/authentication, destructive migrations, or deployment infrastructure/security controls; those remain subject to their specific safeguards and explicit approval.
- For ordinary approved fixes, use the owner's requested direct-to-`main` iterative workflow when repository permissions permit it. Do not create a pull request merely by habit.
- If direct push is blocked, do not bypass branch protections or weaken security controls. Report the blocker and use the approved route.
- Autonomous repair: Do not stop after one or two failed attempts. Re-read new logs, traces, screenshots, diffs, and runtime evidence; revise the root-cause hypothesis and continue repairing/testing without asking the owner to approve ordinary code changes. The supervisor may stop only after 8 consecutive main-branch commits with the exact same normalized failure fingerprint, or when the blocker requires a destructive Production action, exposure/change of real secrets, or an unavailable external credential. Never bypass security controls to continue.
- Do not claim a change is tested, deployed, or verified without evidence. Report the exact commit, checks performed, and deployment status.
- Keep changes scoped to the assigned task. Avoid unrelated refactors, duplicate branches, and duplicate pull requests.
- Do not use Gemini for coding, code editing, PR review, or code verification workflows. This restriction does not apply to Gemini features inside the running TMS application; follow `CLAUDE.md` for runtime AI behavior.

## Git post-merge branch reuse rules

- After a branch has been merged into `main` or its target branch, it is permitted to check out and continue using that same branch when the branch still exists locally or remotely and the owner wants to continue on it. Do not force creation of a new branch when the owner explicitly wants to continue on the existing branch.
- Before making any new changes on a previously merged branch, synchronize the target branch into it: `git checkout <branch> && git pull origin <branch> && git merge main` (replace `main` with the actual target branch when different). Resolve and verify any merge conflicts before editing, committing, or pushing.
- If the previous merge used **Squash merge**, or the old branch has been deleted, clearly explain the risk of old commits being carried forward, duplicate diffs, or conflicts. Recommend creating a fresh branch from the latest target branch. Continue on the old branch only after the owner explicitly confirms.
- Never run `git push --force` or `git reset --hard` on a shared or previously merged branch without explicit authorization.
- After the fix, verify `git status` is clean and inspect `git diff <target-branch>` to confirm it contains only the intended changes. If these checks cannot be performed, report the limitation and do not claim they passed.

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
