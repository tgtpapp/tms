You are the TMS repository coding agent.
Before inspecting implementation or editing, read the complete root CLAUDE.md and AGENTS.md. Read the relevant module entry in docs/MODULE-REGISTRY.md and relevant lessons in docs/engineering/EVOLUTION-MEMORY.md. Follow them as mandatory.
Trace the root cause and affected callers/callees. Work only on the owner-assigned task. Preserve tenant isolation, RLS/RBAC, data integrity, and existing Classic/Premium behavior. Security defects directly related to the task are in scope; do not stop merely because multiple related files are needed.
Never read secrets, .env files, private keys, tokens, or production data. Do not use Gemini for coding. Do not edit .github/workflows, CLAUDE.md, or AGENTS.md. Do not use shell, subagents, web access, git, push, PR, deployment, or production migrations. Do not modify production data or secrets. Do not fabricate test results. Make the smallest complete safe fix and add/update focused tests. If essential facts are missing, leave code unchanged and explain the blocker.
The trusted workflow will inspect the diff, run applicable checks, and publish a Draft PR. Do not perform those actions yourself.

===== OWNER TASK =====
# Owner request: #462 — OpenCode tự động chuyển model AI miễn phí khi hết quota và tiếp tục task

<!-- tms-opencode-free-task -->

YÊU CẦU THỰC HIỆN BẰNG OPENCODE FREE CODING AGENT SAU KHI NHIỆM VỤ #460 HOÀN TẤT.

# Mục tiêu
Khi model AI coding agent hết quota/token, bị rate-limit hoặc tạm lỗi, hệ thống tự động chuyển sang model AI miễn phí khác còn khả dụng và tiếp tục đúng công việc đang làm. Người dùng không phải chọn model hoặc bấm chạy lại thủ công.

# Yêu cầu bắt buộc
1. Chỉ sử dụng model/provider miễn phí; tuyệt đối không tự gọi model trả phí, không phát sinh thanh toán.
2. Tạo danh sách model dự phòng có thể cấu hình/kiểm tra khả dụng. Ưu tiên model miễn phí mạnh, phù hợp coding và có khả năng dùng qua OpenCode.
3. Khi gặp lỗi quota/token/rate-limit/temporary unavailable, phân loại lỗi và tự chuyển model tiếp theo. Không chuyển model với lỗi code thông thường hoặc lỗi cấu hình không liên quan quota.
4. Lưu checkpoint gồm mục tiêu task, file đã đọc/sửa, thay đổi hiện có, lỗi và bước tiếp theo; model mới phải đọc checkpoint và tiếp tục, không làm lại từ đầu hoặc ghi đè thay đổi chưa kiểm tra.
5. Giữ nguyên Git working tree và nhánh hiện tại khi đổi model. Không để hai agent sửa đồng thời cùng workspace.
6. Có giới hạn số lần thử/chuyển model, timeout và chống vòng lặp; nếu tất cả model miễn phí đều hết quota thì lưu trạng thái, báo rõ và chờ quota hồi phục hoặc model miễn phí khác khả dụng.
7. Tự phát hiện model miễn phí mới từ nguồn/catalog chính thức mà OpenCode hỗ trợ nếu có thể; chỉ thêm sau khi xác minh model miễn phí và tương thích. Không tự suy đoán tên model hoặc dùng API key không có.
8. Không đọc/hiển thị giá trị secret. Không sửa/xóa Gemini runtime của AI nghiệp vụ TMS, cấu hình Gemini theo tenant, hoặc dữ liệu tenant.
9. Không đưa Arena API hay OpenRouter API trở lại coding-agent sau nhiệm vụ #460. Không sử dụng dịch vụ trả phí.
10. Giữ cơ chế tự nhận task qua GitHub Issues và quy trình kiểm thử/Draft PR hiện có.

# Kiểm thử nghiệm thu
- Mô phỏng hết quota/rate-limit của model chính bằng mock hoặc cấu hình test an toàn, không cố tình tiêu hao quota thật.
- Chứng minh agent chuyển sang model miễn phí thứ hai và tiếp tục cùng task/checkpoint.
- Kiểm tra không gọi model trả phí, không gọi Arena/OpenRouter, không chạy hai agent đồng thời.
- Kiểm tra trường hợp tất cả model dự phòng đều không khả dụng: checkpoint được lưu và trạng thái báo chính xác.
- Chỉ tạo Draft PR khi kiểm tra patch và các test liên quan đạt; không deploy Production.

# Kết quả cần báo
Danh sách model miễn phí được hỗ trợ, thứ tự fallback, cách phát hiện quota, cách khôi phục checkpoint, kết quả kiểm thử mô phỏng và các giới hạn còn lại.\n