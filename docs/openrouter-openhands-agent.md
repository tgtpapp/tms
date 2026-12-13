# OpenRouter + OpenHands coding agent

Workflow: `.github/workflows/openrouter-agent.yml`

## Cách chạy

1. Cách nhanh: thành viên có quyền OWNER hoặc MEMBER bình luận đúng `/openrouter` trên Issue đang mở. Comment trên PR hoặc comment từ tài khoản không đủ quyền sẽ không kích hoạt agent.
2. Hoặc mở **Actions → OpenRouter OpenHands Coding Agent → Run workflow**, nhập số Issue đang mở và yêu cầu bổ sung nếu cần.
3. GitHub Actions lấy nội dung Issue, tạo workspace sạch từ `main`, rồi chạy OpenHands SDK.
4. OpenHands dùng OpenRouter Free Models Router (`openrouter/openrouter/free`) để đọc repository, sửa nhiều file và chạy lệnh.
5. Wrapper kiểm tra đường dẫn thay đổi, chặn file nhạy cảm và automation, sau đó commit thay đổi. Workflow chạy `npm run check` và unit tests trước khi đẩy nhánh riêng và mở Draft PR.

## Secrets cần cấu hình

- `OPENROUTER_API_KEY`: GitHub Actions Secret. Không đưa key vào file, log, issue hoặc prompt.

Không cần lưu GitHub token riêng: workflow dùng `GITHUB_TOKEN` có quyền tối thiểu để lấy Issue và tạo Draft PR. Token không được truyền vào tiến trình OpenHands. Checkout không lưu credential trong Git config; OpenRouter key được gỡ khỏi môi trường trước khi tool thực thi.

## Giới hạn an toàn

- Chỉ nhận Issue đang mở và chỉ tạo Draft PR; không merge/deploy.
- Agent chạy trên GitHub-hosted runner dùng một lần, checkout từ `main`.
- Chỉ chấp nhận router miễn phí `openrouter/openrouter/free`; không gửi danh sách model fallback trả phí.
- Chặn agent sửa workflow/controller trong `.github`, file môi trường, thư mục secrets/credentials và file khóa.
- Từ chối rename/copy trong phiên agent để tránh bỏ sót kiểm tra đường dẫn.
- Bắt buộc qua CI và review độc lập trước khi merge.
- Workflow chỉ chạy khi người có quyền comment `/openrouter` trên Issue hoặc khi được dispatch thủ công; không tự động chạy khi Arena nhận task.

OpenRouter Free Router có thể chọn model miễn phí đang khả dụng, nhưng chất lượng tool-use và giới hạn lượt phụ thuộc model/nhà cung cấp được router chọn. Nếu model miễn phí không hỗ trợ tốt coding tools hoặc hết quota, workflow sẽ dừng thay vì tự chuyển sang model trả phí.

## Trạng thái nghiệm thu

CI và Gemini Review cần xanh trên đúng HEAD hiện tại. Chưa có bằng chứng E2E gọi OpenRouter thật và tạo Draft PR; không coi workflow là đã chạy thành công cho tới khi có run ID, model thực tế và PR thử nghiệm.
