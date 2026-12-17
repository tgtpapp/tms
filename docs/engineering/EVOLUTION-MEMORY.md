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
- **Nguyên nhân gốc:**
  - **Đã xác nhận — lỗi dọn dẹp:** controller chỉ gọi cleanup_generated_artifacts() sau khi run_agent() kết thúc bình thường. Khi OpenHands ném lỗi do hết lượt, luồng thoát trước bước dọn dẹp; file cache còn lại và bị validator nhìn thấy.
  - **Đã xác nhận — lỗi phân quyền/nhiệm vụ:** task #404 yêu cầu sửa workflow/script trong .github, nhưng validate_changed_paths() của controller từ chối toàn bộ đường dẫn bắt đầu bằng .github. Agent được giao việc vượt quá quyền mà controller cho phép; kể cả khi hết lỗi cache, task vẫn không thể hoàn thành.
  - **Đã xác nhận — lệch policy giữa Agent và Publisher:** workflow ban đầu checkout một revision controller cho Agent và một revision cũ khác cho Publisher. Sau khi nới allowlist cho đúng 5 file, Publisher vẫn dùng validator cũ và sẽ từ chối bundle chứa thay đổi .github. Đã đồng bộ hai pin và thêm test đảm bảo chúng luôn giống nhau.
  - **Chưa xác nhận hoàn toàn — terminal:** log có cảnh báo thiếu PS1 metadata, sau đó Pattern not found (press RETURN), terminal soft-timeout và Agent chạm giới hạn 35 lượt. Chưa chứng minh được một lệnh duy nhất là nguyên nhân; khả năng output diff quá dài/pager tương tác cần kiểm chứng.
  - **Chưa xác nhận — nguồn tạo bytecode:** log chứng minh thư mục cache tồn tại, nhưng chưa xác định chính xác lệnh nào sinh ra nó. Không được gán nguyên nhân cho riêng py_compile khi chưa có bằng chứng.
- **Giải pháp đã thử:** Trên PR #320, thêm allowlist chính xác 5 file automation thuộc task #404; vẫn chặn controller, test controller và mọi đường dẫn .github khác. Chuyển dọn dẹp cache vào chuỗi finally, bổ sung __pycache__/ và *.py[cod] vào ignore, tắt pager/terminal tương tác, giới hạn output và mount controller read-only. Đây là thay đổi đã commit nhưng **chưa được CI/controller run xác nhận**.
- **Kết quả:** Run [50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037) thất bại; không publish được code ứng dụng. PR #320 vẫn Draft, chưa nghiệm thu. Run [50100554647](https://github.com/tgtpapp/tms/actions/runs/50100554647) được tạo cho push nhưng không có job; không được tính là kiểm thử thành công.
- **Known-good baseline / rollback:** Không sửa main; giữ PR #320 riêng trên fix/ci-explicit-production-deploy. HEAD hiện tại phải luôn lấy trực tiếp từ GitHub trước khi tiếp tục; không force-push, không merge/deploy.
- **Bài học tái sử dụng:** Quyền Agent phải khớp chính xác phạm vi task. Không giao việc sửa CI cho Agent bị cấm sửa CI. Giữ policy theo allowlist file cụ thể, không mở quyền toàn bộ .github. Dọn dẹp transient artifact phải nằm trong finally, không phụ thuộc việc Agent thành công. Không chạy lại nguyên prompt khi terminal đã lặp lỗi; trước hết sửa môi trường, giới hạn output và xác nhận quyền.
- **Phòng ngừa cho lần sau:** Trước khi chạy Python, đặt PYTHONDONTWRITEBYTECODE=1 và dùng python -B khi phù hợp; thêm ignore rule cho cache; dọn cache cả khi exception. Đặt PAGER=cat, GIT_PAGER=cat, GH_PAGER=cat, TERM=dumb, CI=1; dùng lệnh non-interactive, timeout hữu hạn, không dump full diff. Với task automation, khai báo allowlist chính xác và test cả đường được phép lẫn đường bị cấm. Trước khi retry, chạy policy tests và xác minh đúng workflow ref; issue_comment chạy workflow mặc định, không được giả định nó dùng bản workflow đang nằm trong PR branch. Chỉ dùng workflow dispatch trỏ đúng branch khi cần chạy bản workflow mới.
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

- 2026-12-17: Khởi tạo Evolution Memory và ghi nhận sự cố OpenHands #320. Bổ sung phân tích sau khi đọc controller source, task #404 và log chi tiết; nguồn tạo bytecode và nguyên nhân terminal vẫn còn mở.
