# Evolution Memory — AI Coding Agents

> Phạm vi: chỉ dành cho AI coding agents làm việc trong repository `tgtpapp/tms`. Không thuộc runtime của ứng dụng TMS và không chứa bộ nhớ người dùng/tenant.

## Cách sử dụng

1. Luôn đọc `AGENTS.md` và `CLAUDE.md` trước khi làm việc.
2. Tìm theo module, lỗi, công cụ và workflow liên quan; chỉ đọc các mục phù hợp.
3. Ghi bài học sau sự cố hoặc thử nghiệm có giá trị lâu dài, không ghi mọi thao tác.
4. Ghi rõ trạng thái bằng chứng: **Đã xác nhận**, **Giả thuyết**, hoặc **Chưa kiểm chứng**.
5. Giữ log chi tiết lớn ở artifact/log có thời hạn; file này chỉ giữ tri thức đã làm sạch và có thể tái sử dụng.

## Mẫu ghi bài học

- **ID / Ngày:**
- **Nhiệm vụ / phạm vi:**
- **Triệu chứng và bằng chứng:**
- **Nguyên nhân gốc:** (đã xác nhận / giả thuyết / chưa rõ)
- **Giải pháp đã thử:**
- **Kết quả:** (đã xác nhận / chưa kiểm chứng)
- **Known-good baseline / rollback:**
- **Bài học tái sử dụng:**
- **Phòng ngừa cho lần sau:**
- **Liên kết bằng chứng:** PR / issue / workflow run / commit

---

## EM-001 — OpenHands agent bị chặn bởi thư mục Python bytecode

- **ID / Ngày:** EM-001 / 2026-12-17
- **Nhiệm vụ / phạm vi:** Tiếp tục PR #320 qua OpenHands Issue Agent, issue #404; xử lý workflow/CI Production Guard.
- **Triệu chứng và bằng chứng:** Workflow run [50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037) thất bại ở job coding-agent. Log nêu: `Agent may not modify repository automation: .github/scripts/__pycache__/`. Trước đó terminal xuất hiện `Invalid pattern (press RETURN)` và soft timeout. Không có commit mới được publish lên PR #320; HEAD vẫn là `e4ad4d367f85e9b8e46688ff4f7b4d021226beb9` tại lần kiểm tra sau run.
- **Nguyên nhân gốc:** **Chưa xác nhận hoàn toàn.** Đã xác nhận controller từ chối workspace diff có đường dẫn `.github/scripts/__pycache__/`. Có khả năng lệnh Python/test đã sinh bytecode trong workspace; cần kiểm tra log đầy đủ và lệnh thực thi để xác nhận. Prompt/terminal cũng có dấu hiệu một thao tác tương tác chờ nhập, nhưng chưa đủ bằng chứng xác định lệnh gây ra.
- **Giải pháp đã thử:** Agent run hiện tại thất bại; chưa có thay đổi nào được publish. Không nới policy chặn sửa repository automation.
- **Kết quả:** Đã xác nhận run thất bại; PR #320 không đổi HEAD, vẫn Draft và chưa nghiệm thu.
- **Known-good baseline / rollback:** Giữ nguyên PR #320 tại HEAD nêu trên; không force-push, không rebase, không merge/deploy.
- **Bài học tái sử dụng:** Phải phân biệt file nguồn với file sinh tự động trước khi publish diff. Không được làm suy yếu controller policy để cho phép thư mục bytecode. Agent phải chạy lệnh non-interactive; mọi thao tác yêu cầu stdin cần được loại bỏ hoặc cấu hình tự động.
- **Phòng ngừa cho lần sau:** Trước khi chạy Python, dùng `PYTHONDONTWRITEBYTECODE=1` hoặc `python -B` khi phù hợp; thêm/kiểm tra ignore rule cho `__pycache__/` và `*.py[cod]`; trước publish chạy `git status --short` và rà soát diff, loại bỏ file cache sinh tự động. Dùng lệnh có cờ non-interactive, timeout hữu hạn; không gọi editor/prompt tương tác trong agent runner. Trước khi retry phải kiểm tra controller có tạo bytecode hay không và xác minh workspace sạch ngoài các file được giao.
- **Liên kết bằng chứng:** [Issue #404](https://github.com/tgtpapp/tms/issues/404), [PR #320](https://github.com/tgtpapp/tms/pull/320), [Workflow run 50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037).

## Lịch sử cập nhật

- 2026-12-17: Khởi tạo Evolution Memory và ghi nhận sự cố OpenHands #320 làm bài học đầu tiên. Phân tích nguyên nhân vẫn mở cho đến khi kiểm tra được lệnh sinh `__pycache__` và nguồn thao tác terminal tương tác.
