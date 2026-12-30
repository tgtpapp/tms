# VEXERE – NGUỒN CHUẨN LỊCH CHẠY / VÙNG KHÓA NGHIỆP VỤ

**Trạng thái:** PROTECTED / IMPLEMENTATION-IN-PROGRESS
**Chủ sở hữu thay đổi:** Chủ đầu tư TMS
**Nguồn chuẩn lịch:** Vé xe rẻ (Vexere)

## Quyết định nghiệp vụ

### Chỉ thị bắt buộc về quyền quyết định lịch và phân công

- Vexere là nguồn quyết định cuối cùng cho giờ, xe, lái xe, phụ xe và trạng thái chuyến trong snapshot hợp lệ. TMS không được áp đặt quy tắc điều hành riêng để chặn, trì hoãn, từ chối, tự đổi hoặc ghi đè các trường này.
- Ánh xạ lái xe phải khớp duy nhất theo tên đã chuẩn hóa trong đúng tenant. Trường `position`/trạng thái nhân sự nội bộ TMS không được phủ quyết tên lái do Vexere cung cấp; tên không khớp hoặc trùng nhiều hồ sơ thì BLOCKED vì chưa xác minh được danh tính.
- Trước khi áp dụng snapshot, gỡ phân công xe/lái/phụ xe cũ của các chuyến thuộc batch; sau đó áp dụng phân công mới đúng như snapshot. Với thay đổi giữa nhiều chuyến, xử lý theo hai pha (clear assignments for batch → apply source assignments) để không phụ thuộc thứ tự dòng.
- Áp dụng cho chuyến mới, chuyến qua giờ/đổi giờ, chuyến tăng cường, chuyến hủy, chuyến mở lại và các chuyến đổi xe/lái. Nếu Vexere hủy chuyến hoặc bỏ phân công, TMS phản ánh đúng trạng thái/phân công nguồn nhưng giữ bản ghi và lịch sử.
- Xung đột trùng xe/lái/chồng giờ chỉ là cảnh báo/audit; không được làm fail một dòng hoặc rollback lịch hợp lệ từ Vexere. Không tự gỡ phân công của chuyến khác ngoài quyết định có trong snapshot Vexere. `p_scope` trong RPC Vexere chỉ xác minh tuyến thuộc snapshot; không được dùng làm phạm vi dọn phân công ngoài batch.
- PostgreSQL không được giữ exclusion constraint vô điều kiện chặn phân công trùng giờ từ Vexere. Chính sách điều hành hiện tại đã bỏ khóa chồng giờ cho cả thao tác thủ công; đồng bộ Vexere phải tiếp tục ghi cảnh báo/audit theo nguồn và tuyệt đối không tự gỡ phân công của chuyến khác.
- Giải phóng phân công tạm thời để hoán đổi batch không phải thay đổi nghiệp vụ và không được tạo lịch sử loại bỏ giả. Chỉ ghi lịch sử phân công cũ khi dòng mới đã áp dụng thành công; dòng thất bại phải phục hồi nguyên trạng mà không thêm sự kiện lịch sử sai.
- Chỉ snapshot không xác minh được, định danh mơ hồ, sai định dạng hoặc vi phạm tenant/security boundary mới được chặn. Không dùng kiểm tra xung đột điều hành để giả dạng lỗi dữ liệu.
- Lỗi phân công riêng của một chuyến phải được cô lập: hoàn nguyên xe/giờ/toàn bộ vai trò tổ lái cũ của chính chuyến đó, không ghi lịch sử giả, rồi tiếp tục các chuyến hợp lệ khác. Chỉ lỗi snapshot/toàn cục hoặc không thể phục hồi an toàn mới rollback toàn bộ transaction.
- Vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi, ledger và lịch sử phải được bảo toàn tuyệt đối.

**Golden acceptance:** Sau mỗi snapshot hợp lệ, dữ liệu chuyến/giờ/xe/lái/phụ xe/trạng thái ở TMS khớp chính xác Vexere; bao gồm chuyến mới, chuyến tăng cường, chuyến qua giờ, hủy và mở lại. Kết quả không phụ thuộc dữ liệu phân công cũ hoặc thứ tự các dòng trong snapshot.


- Với mọi chuyến được xác định trong snapshot, TMS gỡ toàn bộ phân công xe/lái/phụ xe cũ của chính chuyến đó rồi áp đúng giá trị Vexere, kể cả NULL; không giữ lại lái phụ/phụ xe cũ khi nguồn không cung cấp.
- Chuyến mới/tăng cường, đổi giờ/qua giờ, hủy và mở lại đều theo Vexere, kể cả chuyến đã xuất bến hoặc đang có vé/phiếu gửi. Chỉ đổi trạng thái/phân công chuyến; tuyệt đối không sửa/xóa vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi, ledger hoặc lịch sử.
- Xung đột xe/lái/giờ/sơ đồ ghế là cảnh báo, không phải lý do chặn đồng bộ. Nếu sơ đồ ghế mới không tương thích vé hiện hữu, vẫn cập nhật xe vật lý theo Vexere, giữ nguyên sơ đồ ghế và vé hiện hữu, ghi cảnh báo seat_layout.
- Không dùng quy tắc điều hành TMS để từ chối snapshot. Chỉ chặn dữ liệu sai định dạng, snapshot/ngày không xác minh được, tenant sai, danh tính mơ hồ hoặc xe/lái không thể ánh xạ chính xác.
- Vexere là nguồn chuẩn duy nhất cho lịch chạy khi đồng bộ Vexere → TMS.
- TMS phải nhận thay đổi ngày, tuyến/chiều, giờ, xe, lái xe, phụ xe (nếu nguồn cung cấp), chuyến mới, hủy và mở lại theo snapshot Vexere hợp lệ.
- Quy tắc điều hành nội bộ TMS không được tự ý giữ lịch cũ hoặc ghi đè lịch nguồn.
- Khi lịch chuyến thay đổi, giữ nguyên vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi, ledger, webhook/payment references và lịch sử. Không xóa vé/giao dịch, không đổi ghế hoặc hoàn tiền tự động.
- Hủy/mở lại là cập nhật trạng thái chuyến, không xóa bản ghi.
- Không ghép theo giờ gần nhất. Nếu không có ID chuyến ổn định và bộ khóa không xác định duy nhất, BLOCKED dòng mơ hồ, không đoán.
- Xung đột sơ đồ ghế khi đổi xe có vé không chặn cập nhật xe vật lý theo Vexere: giữ nguyên vé/ghế và sơ đồ ghế gắn với vé hiện hữu, ghi cảnh báo seat_layout để điều hành xử lý.
- Đồng bộ cần idempotent, có audit, nguyên tử theo ngày/tenant và bảo đảm tenant isolation.

## Kiểm thử nghiệm thu bắt buộc

1. Đổi giờ chuyến có vé đang giữ, đã đặt và đã thanh toán.
2. Đổi xe/lái chuyến có vé; xác minh nguyên vẹn ID/nhãn ghế và liên kết vé.
3. Hủy chuyến có vé và mở lại chuyến có vé; chỉ đổi trạng thái chuyến, không thay đổi vé/giao dịch.
4. Chuyến đã xuất bến; không xóa lịch sử.
5. Phiếu gửi hàng gắn với chuyến.
6. Snapshot lặp lại không tạo trùng hoặc thay đổi ngoài ý muốn.
7. Snapshot thiếu ID, trùng chuyến, đổi giờ hoặc xung đột xe/lái.
8. Lỗi snapshot/toàn cục (cấu trúc, tenant, ngày, danh tính hoặc kết quả RPC không toàn vẹn) phải rollback toàn batch; lỗi phân công riêng từng chuyến phải giữ nguyên snapshot cũ của chuyến lỗi và tiếp tục các chuyến hợp lệ. Nếu không thể khôi phục một dòng an toàn thì rollback toàn batch.
9. Tenant A không thể cập nhật dữ liệu Tenant B.
10. Đối chiếu trước/sau toàn bộ vé, ghế, thanh toán, công nợ, ledger, phiếu gửi và audit.

## Khóa thay đổi

Các file thuộc phạm vi tối thiểu: ScheduleImport.tsx, scheduleImport.ts, tabImport.ts, tabBridge.ts, extension/vexere-tab-reader/**, mọi migration/RPC/trigger chứa Vexere hoặc sync_vexere_day, import_schedule_atomic_auto, test và tài liệu liên quan.

Không worker/AI nào được tự ý sửa/refactor/tối ưu vùng này trong nhiệm vụ khác. Chỉ mở khóa khi Chủ đầu tư trực tiếp chỉ đạo sửa chính luồng Vexere. Mọi thay đổi ngoài phạm vi bị BLOCKED.

**Lưu ý trạng thái:** tài liệu này khóa yêu cầu nghiệp vụ và phạm vi bảo vệ; chưa chứng minh code/runtime đã đạt. Chỉ được chuyển sang FROZEN / PASS sau khi toàn bộ kiểm thử và xác minh runtime đạt.