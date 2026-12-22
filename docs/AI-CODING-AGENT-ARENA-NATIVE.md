# TMS AI Coding Agent – OpenCode Free (Arena/OpenRouter đã loại bỏ)

**Trạng thái:** Arena API và OpenRouter đã bị loại bỏ khỏi coding agent theo yêu cầu #460. Coding agent chỉ dùng OpenCode CLI với model miễn phí đã được allowlist.

## 1. Bộ máy hiện tại

- Workflow nhận task tự động qua GitHub Issues: job `opencode-free-agent` trong `.github/workflows/openhands-issue-agent.yml`.
- Điều kiện nhận task: Issue đang mở, do chủ repo tạo, có dấu nhận diện `<!-- tms-opencode-free-task -->`.
- Model duy nhất được allowlist: `opencode/deepseek-v4.1-flash-free`.
- Bắt buộc GitHub Actions secret `OPENCODE_API_KEY`; nếu thiếu, workflow dừng ngay và không fallback sang nhà cung cấp trả phí.
- Agent chỉ được đọc/sửa file trong repository; bị chặn shell, subagent, web, external directory, file secret và sửa workflow/CLAUDE.md/AGENTS.md.
- Workflow kiểm tra diff, chặn đường dẫn bảo vệ, chạy kiểm tra frontend liên quan và tạo Draft PR. Không tự merge hoặc deploy Production.

## 2. Entrypoint legacy đã vô hiệu hóa

Các entrypoint coding-agent cũ đã được thay bằng fail-closed guard, không đọc credential và không gọi API bên ngoài:

- `.github/scripts/arena_openhands_agent.py`
- `.github/scripts/openrouter_fix.py`

Nếu workflow legacy còn gọi các entrypoint này, script dừng với mã lỗi rõ ràng và không thực hiện lời gọi mạng nào.

## 3. Phần OpenRouter của runtime AI nghiệp vụ (giữ nguyên)

OpenRouter vẫn được dùng cho fallback runtime AI của TMS (Gemini là chính, Super Admin bật fallback theo tenant), không thuộc coding agent:

- `supabase/functions/_shared/ai_chat.ts`
- `supabase/functions/ai-chat/index.ts`
- `supabase/functions/ai-task-worker/index.ts`
- `web/src/lib/aiWorkforce.ts`, `web/src/screens/AICommandCenter.tsx`, `web/src/screens/SuperAdminTenants.tsx`, `web/src/lib/superAdmin.ts`
- Cột `openrouter_fallback_enabled` trong migration runtime AI
- `.github/workflows/ci.yml` đồng bộ secret `OPENROUTER_API_KEY`/`OPENROUTER_MODEL` cho AI Center

Không xóa hoặc thay đổi các phần runtime này trong phạm vi coding-agent.
