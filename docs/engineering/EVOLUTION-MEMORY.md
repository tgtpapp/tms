# Evolution Memory — AI Coding Agents

> Chỉ dành cho coding agents trong repository. Đây là tri thức kỹ thuật có nguồn gốc; không phải bộ nhớ runtime của TMS và tuyệt đối không chứa dữ liệu, credential hoặc nội dung riêng của tenant.

## Cách sử dụng

1. Đọc `AGENTS.md` và `CLAUDE.md` trước khi làm việc.
2. Tìm theo module, lỗi, công cụ và workflow liên quan; chỉ đọc mục phù hợp.
3. Ghi bài học có giá trị tái sử dụng sau sự cố/thử nghiệm; không ghi nhật ký thao tác vụn vặt.
4. Phân biệt rõ **Đã xác nhận**, **Giả thuyết**, **Chưa kiểm chứng**. Gắn liên kết commit, PR hoặc workflow khi có.
5. Trạng thái hiện tại của PR, branch, CI và deploy phải được kiểm tra trực tiếp trên GitHub; các ghi chép bên dưới là lịch sử, không phải trạng thái hiện hành.

## Mẫu ghi bài học

- **ID / Ngày:**
- **Nhiệm vụ / phạm vi:**
- **Triệu chứng và bằng chứng:**
- **Nguyên nhân gốc:** (ghi rõ mức độ xác nhận)
- **Giải pháp đã thử:**
- **Kết quả:**
- **Known-good baseline / rollback:**
- **Bài học tái sử dụng:**
- **Phòng ngừa cho lần sau:**
- **Liên kết bằng chứng:**

---

## EM-001 — OpenHands agent bị chặn bởi Python bytecode và policy automation

- **Ngày / phạm vi:** 2026-12-17; workflow/CI của PR #320 và issue #404.
- **Bằng chứng:** workflow run [50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037) thất bại ở job coding-agent với thông báo agent không được sửa đường dẫn sinh tự động `.github/scripts/__pycache__/`. Log cũng ghi nhận terminal có dấu hiệu chờ nhập tương tác và soft-timeout.
- **Nguyên nhân:** **Đã xác nhận:** controller từ chối workspace diff chứa `.github/scripts/__pycache__/`. **Chưa xác nhận:** chính xác lệnh nào sinh bytecode và nguyên nhân cụ thể của terminal soft-timeout; không quy kết khi chưa có log đủ.
- **Bài học tái sử dụng:** không nới policy chặn automation chỉ để làm CI xanh. Với nhiệm vụ sửa workflow, khai báo allowlist chính xác cho các file được phép; kiểm tra cả đường dẫn được phép lẫn bị cấm. Quyền của agent và publisher phải nhất quán, nhưng controller và các guardrail Production vẫn phải được bảo vệ.
- **Phòng ngừa:** dùng `PYTHONDONTWRITEBYTECODE=1` hoặc `python -B` khi phù hợp; ignore `__pycache__/` và `*.py[cod]`; dọn artifact trong `finally`; trước publish kiểm tra `git status --short` và toàn bộ diff. Đặt `PAGER=cat`, `GIT_PAGER=cat`, `GH_PAGER=cat`, `TERM=dumb`, `CI=1` trong runner phù hợp; dùng timeout hữu hạn, lệnh non-interactive và giới hạn output.
- **Trạng thái lịch sử:** thay đổi được thử trên PR #320 tại thời điểm ghi nhận chưa được CI/controller xác nhận. Không dùng ghi chép này để kết luận trạng thái hiện tại của PR #320.
- **Liên kết:** [Issue #404](https://github.com/tgtpapp/tms/issues/404), [PR #320](https://github.com/tgtpapp/tms/pull/320), [Workflow run 50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037).
