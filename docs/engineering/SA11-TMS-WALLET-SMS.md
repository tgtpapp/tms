# SA11 — TMS Wallet & SMS Billing

## Phê duyệt và phạm vi

Được chủ đầu tư phê chuẩn ngày 2026-12-29. Phân hệ thuộc Super Admin; không hiển thị ví, số dư, nạp tiền hoặc chi phí trong ứng dụng TMS tenant.

- TMS tenant chỉ khởi tạo yêu cầu OTP SMS xác minh số điện thoại và hiển thị kết quả gửi/xác minh.
- Super Admin quản lý số dư ví nền tảng, QR nạp tiền, giao dịch nạp, đơn giá SMS, sổ cái chi phí, lịch sử gửi và cảnh báo số dư.
- Không đọc hoặc sửa dữ liệu vận hành tenant từ phân hệ ví.
- Không tự động cộng tiền chỉ từ việc tạo/quét QR. Chỉ ghi có khi có giao dịch ngân hàng đã xác thực qua nguồn dữ liệu tin cậy.
- Không cho phép số dư âm; mỗi yêu cầu gửi có idempotency key; mọi bút toán phải truy vết được và không sửa/xóa lịch sử.

## Kiến trúc đích

1. **Wallet ledger**: số dư được tính từ sổ cái append-only; mọi nạp tiền, giữ tiền, hoàn giữ tiền và trừ phí SMS là bút toán riêng, liên kết transaction/request ID duy nhất.
2. **Deposit intents**: tạo yêu cầu nạp và VietQR chứa mã tham chiếu duy nhất. Trạng thái ban đầu pending; chỉ webhook/API ngân hàng đã xác thực, chống replay và đối soát amount/reference mới chuyển sang credited.
3. **SMS gateway**: TMS gọi Edge Function qua phiên hợp lệ; server xác định số điện thoại và mục đích xác minh, kiểm tra hạn mức/tốc độ và số dư trước khi gửi. Không tin giá, số dư, tenant hay phí do client truyền.
4. **Charge safety**: giữ phí ước tính trong giao dịch nguyên tử trước khi gửi; xác nhận chi phí thực tế sau phản hồi provider; hoàn phần chênh lệch. Nếu gửi thất bại thì giải phóng khoản giữ. Cùng idempotency key không được gửi/trừ hai lần.
5. **Provider adapter**: khóa API chỉ ở Supabase secrets/Vault; hỗ trợ adapter thay thế, không khóa cứng nhà cung cấp trong frontend. Không bật gửi thật khi chưa cấu hình và kiểm thử provider.
6. **Admin controls**: chỉ `app.is_platform_admin()` được đọc dashboard, chỉnh đơn giá, tạo QR và xem sổ cái. Mọi thao tác thay đổi đơn giá/đối soát đều audit.
7. **Tenant boundary**: wallet là tài sản cấp nền tảng, không phải ví của tenant; tenant chỉ được phép yêu cầu OTP qua gateway và không được đọc balance/ledger.

## Trạng thái tích hợp

- Chưa có wallet/ledger/SMS gateway trong code hiện tại.
- OTP Super Admin hiện dùng Supabase Auth `signInWithOtp` trực tiếp; luồng này chưa có bước pre-check ví TMS và không thể tự động chuyển phí vào ví chỉ bằng cách thêm màn hình quản trị.
- Cần thay bằng gateway OTP có kiểm soát trước khi gửi, hoặc tích hợp một Auth SMS hook có khả năng kiểm tra số dư trước khi provider gửi.
- QR VietQR chỉ tạo lệnh thanh toán; cần kết nối nguồn xác nhận giao dịch ngân hàng/provider để tự động ghi có an toàn.

## Cổng phát hành

Không cấu hình thông tin ngân hàng, API thanh toán, SMS provider, secret, nạp tiền thật hoặc deploy migration Production khi chưa có thông tin tích hợp và kiểm tra an toàn tương ứng. Không dùng dữ liệu giả để đánh dấu đã nạp/gửi SMS.
