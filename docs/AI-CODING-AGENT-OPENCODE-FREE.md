# TMS AI Code Agent — OpenCode Free

## Mục tiêu

Super Admin gửi yêu cầu kỹ thuật đã duyệt. Edge Function xác minh Owner, tạo GitHub Issue có marker riêng; GitHub Actions chạy OpenCode Console Free trên workspace tạm, tạo nhánh riêng và Draft PR. Không tự merge, deploy Production, chạy migration Production hoặc đọc dữ liệu vận hành của tenant.

## Luồng duy nhất

1. Super Admin lưu/duyệt yêu cầu trong hàng đợi.
2. `platform-code-agent` xác minh token Owner và tạo Issue có marker `tms-opencode-free-task`.
3. Workflow `.github/workflows/opencode-issue-agent.yml` chỉ nhận Issue do Owner `tgtpapp` tạo.
4. Runner xoay vòng 11 model OpenCode Free theo thứ tự cấu hình trong `.github/scripts/opencode_free_model_rotation.py`.
5. Runner kiểm tra patch, loại file tạm, chạy kiểm tra phù hợp và tạo Draft PR.
6. CI đầy đủ kiểm tra lại. Khi CI thất bại, workflow auto-repair đọc log đã lọc credential, tạo patch mới, chạy kiểm tra và đẩy commit vào cùng nhánh PR; giới hạn tối đa 2 lượt cho mỗi PR.

## Nguyên tắc xoay model

- Chỉ dùng model coding miễn phí thuộc OpenCode Console.
- Chỉ ghi nhận model thắng khi chính lượt gọi đó tạo thay đổi mới so với fingerprint workspace ngay trước lượt gọi.
- Exit code 0 nhưng không có thay đổi mới không được coi là thành công.
- Quota/rate-limit/timeout được phép chuyển model; lỗi xác thực, thiếu quyền hoặc cấu hình sai phải dừng ngay và báo nguyên nhân, không xoay để che lỗi.
- Patch dở được giữ để model kế tiếp tiếp tục; patch cũ không được gán nhầm thành kết quả của model sau.
- Timeout từng model 150 giây; tổng thời gian workflow có giới hạn.
- Không fallback sang model trả phí hoặc nhà cung cấp khác.
- Summary phải ghi model, thứ tự, kết quả và thời gian của từng lượt.

## Tự sửa CI

- Chỉ xử lý CI thất bại của PR cùng repository, base `main`, nhánh `opencode/task-*`, đúng SHA thất bại; bỏ qua PR fork hoặc PR đã đổi head.
- Ghi nhận lượt retry trước khi bắt đầu xử lý để runner bị hủy vẫn tiêu thụ ngân sách.
- Mỗi PR tối đa 2 lượt tự sửa; không lặp vô hạn.
- Log phải được lọc token/credential trước khi đưa vào model.
- Agent chỉ sửa code; workflow kiểm tra diff, đường dẫn được bảo vệ, typecheck/unit/build/extension checks trước khi commit.
- Checkout auto-repair không lưu credential; tuyệt đối không cấp GitHub write token cho `npm ci`, build scripts hoặc test scripts. Token chỉ xuất hiện ở bước commit/push sau khi code không tin cậy đã chạy xong.
- Commit chỉ được coi là bản sửa thành công khi CI mới chạy lại và PASS. Tạo patch hoặc đẩy commit không đồng nghĩa đã chữa xong lỗi.
- Workflow `workflow_run` chỉ được GitHub kích hoạt sau khi workflow tương ứng tồn tại trên nhánh mặc định. Vì vậy lần đầu đưa cơ chế này vào sử dụng cần merge có kiểm soát; không tuyên bố auto-repair đã hoạt động trước thời điểm đó.

## Ranh giới bảo mật

- Không đọc `.env`, khóa, token, secrets hoặc dữ liệu Production.
- Không cho agent sửa workflow, hướng dẫn gốc, migration hoặc lockfile.
- Không cho agent tự push/merge/deploy; bước tin cậy của GitHub Actions thực hiện commit/PR sau khi kiểm tra.
- Không truy cập dữ liệu vé, khách hàng, nhân viên, tiền hoặc hồ sơ tenant.
- Không thay đổi RLS/RBAC, tenant isolation hay hành vi bảo mật để làm CI xanh giả.
- Không dùng Gemini cho coding/review.
- Không dùng Arena hoặc OpenRouter trong coding-agent. OpenRouter nếu được cấu hình ở sản phẩm TMS thì chỉ thuộc luồng AI nghiệp vụ tenant riêng, không phải provider viết code.

## Trạng thái nghiệm thu

Chỉ đánh dấu hoàn tất khi:
- Unit tests của model rotation PASS.
- Workflow lint/validation PASS.
- CI E2E của PR PASS, bao gồm test đã thất bại trước đó.
- Có bằng chứng log cho một lượt model tạo patch mới và một lượt CI auto-repair xử lý lỗi thực tế (nếu có lỗi).
- Không có workflow, secret hoặc route coding cũ còn hoạt động.
