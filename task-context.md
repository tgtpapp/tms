# Owner request: #460 — Loại bỏ hoàn toàn Arena API và OpenRouter khỏi coding agent

<!-- tms-opencode-free-task -->

YÊU CẦU THỰC HIỆN BẰNG OPENCODE FREE CODING AGENT.

Mục tiêu: loại bỏ Arena API và OpenRouter API khỏi hệ thống coding-agent của repo TMS vì hai hướng thử nghiệm này không được tiếp tục sử dụng.

Phạm vi:
1. Đọc CLAUDE.md, AGENTS.md, docs/MODULE-REGISTRY.md và docs/engineering/EVOLUTION-MEMORY.md trước khi sửa.
2. Rà soát toàn repo các workflow, scripts, cấu hình, tài liệu và code còn tích hợp/gọi Arena API hoặc OpenRouter API dành cho coding agent.
3. Xóa hoặc vô hiệu hóa các luồng gọi Arena API/OpenRouter API, token/env/config riêng và fallback tương ứng; không để workflow tự gọi lại hai dịch vụ này.
4. Giữ OpenCode CLI với model miễn phí đã được allowlist và cơ chế tiếp nhận task tự động qua GitHub Issues.
5. Không thay đổi Gemini runtime của TMS dành cho AI nghiệp vụ/AI Center; không xóa cấu hình Gemini của tenant.
6. Không xóa hoặc thay đổi OpenRouter/Arena nếu chúng được dùng cho chức năng nghiệp vụ khác ngoài coding agent mà chưa chứng minh được phạm vi; báo rõ vị trí và lý do.
7. Không đọc/hiển thị giá trị secret. Kiểm tra tên biến môi trường và nơi tham chiếu. Nếu có GitHub Actions secret Arena/OpenRouter không thể xóa qua repo workflow, liệt kê chính xác tên secret để chủ repo xóa thủ công; không giả vờ đã xóa.
8. Không đụng dữ liệu Production, database, migrations, tenant data hoặc deploy.

Kiểm tra:
- Tìm kiếm toàn repo để xác nhận không còn đường chạy Arena/OpenRouter trong coding-agent.
- Chạy các kiểm tra liên quan đến workflow/config và kiểm tra cú pháp cần thiết.
- Chỉ sửa các file cần thiết, không refactor ngoài phạm vi.
- Tạo Draft PR, ghi rõ file thay đổi, kiểm tra đã chạy, những secret cần chủ repo xóa thủ công (nếu có).
- Nếu không thể hoàn thành an toàn, không tạo patch giả; báo rõ nguyên nhân.

Yêu cầu cuối: sau thay đổi, coding agent chỉ dùng OpenCode free model; không gọi Arena API, không gọi OpenRouter API, không yêu cầu trả phí.\n