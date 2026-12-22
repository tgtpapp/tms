# Owner request: #467 — Hoàn thiện Super Admin AI Code Agent sau PR #466

<!-- tms-opencode-free-task -->
## Nhiệm vụ tiếp nối PR #466 — hoàn thiện Super Admin AI Code Agent

Người quản trị đã duyệt tiếp tục xử lý các blocker. Làm việc trên nhánh mới từ main, kiểm tra PR #466 và không tự merge/deploy.

### A. Xác minh trạng thái CI / action_required
- Điều tra CI run 50991395399 và Supervisor Watchdog run 50991395406.
- Phân biệt rõ workflow bị chặn bởi approval/environment policy với lỗi test/build. Không báo đây là lỗi code nếu GitHub chưa khởi chạy job.
- Không tự thay đổi repository/environment protection hoặc bỏ qua approval.
- Ghi rõ thao tác owner cần làm nếu GitHub bắt buộc phê duyệt workflow.

### B. Xử lý lỗi preview tmsadmin
- Truy nguyên log/check cụ thể của tmsadmin, xác định là build, deploy, domain config hay environment.
- Nếu có lỗi code/config trong phạm vi repository, sửa nguyên nhân gốc và thêm test phù hợp.
- Không thay đổi production secrets, Cloudflare production settings hoặc deploy production.

### C. Rà soát PR #466 trước nghiệm thu
- Kiểm tra migration, RPC, Edge Function, frontend và các tests có khớp schema/tên bảng/hàm hiện có không.
- Đặc biệt xác minh app.support_code_agent_redact, public.platform_code_requests, app.is_platform_admin(), audit_logs và quyền service_role.
- Chạy Deno check/test, web typecheck/unit test, SQL/pgtap nếu môi trường hỗ trợ. Không bịa kết quả; nếu không chạy được thì ghi rõ.
- Kiểm tra UI Super Admin có gọi đúng Edge Function/RPC, theo dõi task và xử lý lỗi thật không.
- Kiểm tra GitHub token chỉ nằm server-side, tạo Issue đúng marker để workflow OpenCode free thực sự chạy; không gọi Arena/OpenRouter/Gemini để coding.
- Kiểm tra chống trùng, rate limit, khóa workspace, timeout và trạng thái không bị treo.
- Không chạy migration production hoặc đọc/sửa dữ liệu tenant.

### D. Quy trình
- Đọc đầy đủ CLAUDE.md, AGENTS.md, MODULE-REGISTRY và EVOLUTION-MEMORY.
- Chỉ dùng model coding miễn phí đã xác minh qua OpenCode.
- Chỉ sửa phần liên quan; giữ nguyên các kiểm tra đã đạt nếu không bị ảnh hưởng.
- Tạo Draft PR, liên kết PR #466 và báo cáo ngắn: nguyên nhân, file sửa, test thực chạy, blocker còn lại.
- Không merge, không deploy production, không sửa secrets hoặc cài đặt bảo vệ GitHub.\n