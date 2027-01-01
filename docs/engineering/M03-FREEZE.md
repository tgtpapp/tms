# M03 + VeXeRe integration — FROZEN

**Trạng thái:** FROZEN sau nghiệm thu PR sửa lỗi năm mới và luồng Ctrl+A/C/V.  
**Phạm vi nghiệp vụ:** M03 — Điều hành vận tải.  
**Phạm vi tích hợp được đóng băng cùng:** M10 — `extension/vexere-tab-reader` và adapter đọc tab Vexere.

## Quy tắc khóa

1. Không sửa, refactor, format lại, đổi hành vi, đổi giao diện, thay dependency, thay test, đổi cấu hình hoặc cập nhật generated extension bundle thuộc phạm vi đóng băng.
2. Không cho phép agent, worker, bot, contributor hoặc PR thông thường thay đổi các đường dẫn được liệt kê trong `.github/scripts/m03-freeze-guard.mjs`.
3. Chỉ mở khóa khi **chủ sở hữu repo `tgtpapp`** chủ động tạo PR và gắn nhãn `m03-unfreeze-approved`. Sau khi thay đổi được nghiệm thu, phải đóng băng lại ngay.
4. Lỗi ngoài phạm vi đóng băng không được dùng làm lý do chỉnh sửa M03/M10.
5. Bản vá bảo mật khẩn cấp cũng phải có phê duyệt mở khóa rõ ràng; không tự ý sửa nóng.
6. Giữ nguyên hợp đồng Ctrl+A → Ctrl+C → Ctrl+V. Luồng tự động chỉ được đọc thụ động; không tự đổi ngày, bộ lọc, phân trang, tải lại tab hoặc thao tác DOM điều hướng.

## Bằng chứng đóng băng

- Danh sách đường dẫn được khóa nằm trong `.github/scripts/m03-freeze-guard.mjs`.
- `.github/CODEOWNERS` chỉ định chủ sở hữu repo cho các đường dẫn bị khóa.
- `.github/workflows/m03-freeze-guard.yml` kiểm tra mọi PR sau khi tài liệu này đã có trên nhánh đích.
- Không coi CODEOWNERS hoặc workflow riêng lẻ là thay thế cho GitHub Ruleset. Để chặn cả direct push, ruleset của `main` phải yêu cầu PR, yêu cầu review từ Code Owners và yêu cầu check `M03 Freeze Guard`. Quyền quản trị ruleset được quản lý riêng ở GitHub.

## Tiêu chí chỉ mở khóa có kiểm soát

- PR do `tgtpapp` tạo.
- Có nhãn `m03-unfreeze-approved` được chủ sở hữu chủ động gắn.
- PR chỉ chứa thay đổi đúng mục tiêu đã phê duyệt.
- Có test hồi quy riêng cho M03 và M10; mọi test Ctrl phải PASS.
- Sau khi merge và xác minh, bỏ nhãn mở khóa và giữ trạng thái FROZEN.
