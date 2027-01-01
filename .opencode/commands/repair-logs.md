---
description: Đọc log lỗi TMS và sửa từng lỗi nhỏ, xác minh xong mới chuyển lỗi tiếp theo
agent: log-repairer
---
Thực hiện quy trình sửa lỗi dựa trên log trong repository TMS.

Đầu vào người dùng: $ARGUMENTS

Nếu đầu vào có đường dẫn log, tên test/build hoặc GitHub Actions run ID, chỉ dùng nguồn đó trước. Nếu để trống hoặc ghi "tiếp tục", đọc checkpoint `.opencode/repair-state/checkpoint.json` rồi tiếp tục hàng đợi chưa hoàn thành; nếu chưa có checkpoint thì tìm log mới nhất trong phạm vi hẹp của repo.

Yêu cầu:
- Đọc và tuân thủ đầy đủ `AGENTS.md`, `CLAUDE.md`; tra module/ownership và test protocol liên quan.
- Đọc log có chọn lọc, khử bí mật, không dump toàn bộ log/repo vào context.
- Sửa theo thứ tự: mỗi lần chỉ một lỗi gốc hoặc nhóm lỗi cùng nguyên nhân; hoàn tất sửa + test + xác minh lỗi gốc hết trước khi chuyển lỗi kế tiếp.
- Mặc định tối đa 5 lỗi độc lập trong một lần gọi để tiết kiệm quota; có thể giảm theo yêu cầu người dùng. Không cố nhồi thêm khi context/quota gần hết.
- Sau mỗi lỗi hoàn tất, ghi checkpoint và `completed.md`; lỗi chưa xong phải giữ nguyên trạng thái và bước tiếp theo chính xác.
- Bảo vệ thay đổi có sẵn của người dùng; không sửa M07, workflow, CLAUDE/AGENTS, migration, secrets, auth/RLS, dữ liệu Production hoặc self-healing platform. Nếu bị chạm ranh giới, ghi BLOCKED và tiếp tục lỗi độc lập khác nếu an toàn.
- Không refactor, không sửa tràn lan, không xóa/skip/nới test, không commit/push/merge/deploy.
- Kết thúc bằng báo cáo ngắn: số lỗi đã hoàn tất, từng test PASS/FAIL/NOT RUN, lỗi đang chờ, blocker và checkpoint để tiếp tục.
