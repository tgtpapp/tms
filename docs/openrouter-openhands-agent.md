# OpenRouter + OpenHands coding agent

Workflow: `.github/workflows/openrouter-agent.yml`

## Cách chạy

1. Cách nhanh: chủ repository bình luận đúng `/openrouter` trên Issue đang mở. Chỉ comment của chủ repository mới kích hoạt agent; comment trên PR hoặc của người khác bị bỏ qua.
2. Hoặc mở **Actions → OpenRouter OpenHands Coding Agent → Run workflow**, nhập số Issue đang mở và yêu cầu bổ sung nếu cần.
3. GitHub Actions lấy nội dung Issue, tạo workspace sạch từ `main`, rồi chạy OpenHands SDK.
4. OpenHands dùng OpenRouter Free Models Router (`openrouter/free`) để tự đọc repository, sửa nhiều file và chạy lệnh.
5. Workflow kiểm tra `git diff --check`, `npm run check`, unit tests; sau đó đẩy nhánh riêng và mở Draft PR.

## Secrets cần cấu hình

- `OPENROUTER_API_KEY`: GitHub Actions Secret. Không đưa key vào file, log, issue hoặc prompt.

Không cần lưu GitHub token riêng: workflow dùng `GITHUB_TOKEN` có quyền tối thiểu để lấy Issue và tạo Draft PR. Token không được truyền vào tiến trình OpenHands. Checkout không lưu credential trong Git config.

## Giới hạn an toàn

- Chỉ nhận Issue đang mở và chỉ tạo Draft PR; không merge/deploy.
- Agent chạy trên GitHub-hosted runner dùng một lần, checkout từ `main`.
- Chỉ router miễn phí `openrouter/free`; không gửi danh sách model fallback trả phí.
- Chặn agent sửa workflow/controller của chính nó, file môi trường, thư mục secrets/credentials và file khóa.
- Không cấp GitHub token cho tiến trình agent; key OpenRouter bị gỡ khỏi môi trường trước khi chạy tool.
- Bắt buộc qua CI và review độc lập trước khi merge.
- Workflow hiện được kích hoạt thủ công; chưa tự động chạy khi tạo Issue hoặc khi Arena nhận task.

OpenRouter Free Router có thể chọn model miễn phí đang khả dụng, nhưng chất lượng tool-use và giới hạn lượt phụ thuộc model/nhà cung cấp được router chọn. Nếu model miễn phí không hỗ trợ tốt coding tools hoặc hết quota, workflow sẽ dừng thay vì tự chuyển sang model trả phí.
