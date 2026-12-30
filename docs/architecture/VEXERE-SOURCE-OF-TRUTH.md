# VEXERE – NGUỒN CHUẨN LỊCH CHẠY / VÙNG KHÓA NGHIỆP VỤ

**Trạng thái:** PROTECTED / IMPLEMENTATION-IN-PROGRESS
**Chủ sở hữu thay đổi:** Chủ đầu tư TMS
**Nguồn chuẩn lịch:** Vé xe rẻ (Vexere)

## Quyết định nghiệp vụ

- Vexere là nguồn chuẩn duy nhất cho lịch chạy khi đồng bộ Vexere → TMS.
- TMS phải nhận thay đổi ngày, tuyến/chiều, giờ, xe, lái xe, phụ xe (nếu nguồn cung cấp), chuyến mới, hủy và mở lại theo snapshot Vexere hợp lệ.
- Quy tắc điều hành nội bộ TMS không được tự ý giữ lịch cũ hoặc ghi đè lịch nguồn.
- Khi lịch chuyến thay đổi, giữ nguyên vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi, ledger, webhook/payment references và lịch sử. Không xóa vé/giao dịch, không đổi ghế hoặc hoàn tiền tự động.
- "Chưa xếp xe" / "Chưa xếp lái" là trạng thái phân công, không phải Hủy: gỡ đúng trường xe/lái thiếu, giữ chuyến hoạt động. Chỉ trạng thái **Hủy** tường minh mới hủy chuyến; dòng vắng snapshot hoặc ô trống không xác nhận không được suy diễn.
- Hủy/mở lại là cập nhật trạng thái chuyến, không xóa bản ghi. Khi thay đổi phân công, không DELETE bản ghi `trip_crew` cũ; đánh dấu `active=false` và tạo bản ghi phân công mới nếu cần để giữ lịch sử tổ lái. Audit log phải giữ dấu nguồn Vexere, fingerprint snapshot và thời điểm cập nhật (`updated_at`) để truy vết chính xác payload đã áp dụng.
- Không ghép theo giờ gần nhất. Nếu giờ thay đổi, chỉ được nhận diện lại bằng khóa tuyến/ngày + xe/lái nguồn khi tổ hợp đó khớp duy nhất một chuyến (ưu tiên cặp xe+lái; nếu một trường thay đổi thì trường còn lại phải duy nhất). Nếu không xác định duy nhất, BLOCKED toàn bộ đồng bộ ngày. Nếu header báo Hủy nhưng dòng Hủy bị ẩn/không đọc được, snapshot không hợp lệ và cũng BLOCKED toàn bộ ngày.
- Xung đột định danh không duy nhất hoặc sơ đồ xe mới không thể bảo toàn vé/ghế phải BLOCKED và rollback toàn bộ đồng bộ ngày/tenant. Xung đột trùng giờ xe/lái không chặn lịch nguồn: ghi theo Vexere, không sửa chuyến khác để nhường tài nguyên và trả cảnh báo rõ ràng cho điều hành.
- Đồng bộ cần idempotent, có audit, nguyên tử theo ngày/tenant và bảo đảm tenant isolation.

## Kiểm thử nghiệm thu bắt buộc

1. Đổi giờ chuyến có vé đang giữ, đã đặt và đã thanh toán.
2. Đổi xe/lái chuyến có vé; xác minh nguyên vẹn ID/nhãn ghế và liên kết vé.
3. Hủy chuyến có vé và mở lại chuyến có vé; chỉ đổi trạng thái chuyến, không thay đổi vé/giao dịch.
4. Chuyến đã xuất bến; không xóa lịch sử.
5. Phiếu gửi hàng gắn với chuyến.
6. Snapshot lặp lại không tạo trùng hoặc thay đổi ngoài ý muốn.
7. Snapshot thiếu ID, trùng chuyến, đổi giờ hoặc xung đột xe/lái.
8. Rollback toàn batch khi có lỗi dữ liệu thực sự.
9. Tenant A không thể cập nhật dữ liệu Tenant B.
10. Đối chiếu trước/sau toàn bộ vé, ghế, thanh toán, công nợ, ledger, phiếu gửi và audit.

## Khóa thay đổi

Các file thuộc phạm vi tối thiểu: ScheduleImport.tsx, scheduleImport.ts, tabImport.ts, tabBridge.ts, tabCommandDate.ts, extension/vexere-tab-reader/**, mọi migration/RPC/trigger chứa Vexere hoặc sync_vexere_day, import_schedule_atomic_auto, test và tài liệu liên quan.

Không worker/AI nào được tự ý sửa/refactor/tối ưu vùng này trong nhiệm vụ khác. Chỉ mở khóa khi Chủ đầu tư trực tiếp chỉ đạo sửa chính luồng Vexere. Mọi thay đổi ngoài phạm vi bị BLOCKED.

**Lưu ý trạng thái:** tài liệu này khóa yêu cầu nghiệp vụ và phạm vi bảo vệ; chưa chứng minh code/runtime đã đạt. Chỉ được chuyển sang FROZEN / PASS sau khi toàn bộ kiểm thử và xác minh runtime đạt.