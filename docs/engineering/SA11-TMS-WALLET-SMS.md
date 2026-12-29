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

## Thiết kế adapter kết nối sau (provider-agnostic)

Không chọn hoặc khóa cứng nhà cung cấp SMS/ngân hàng ở giai đoạn này. Xây hợp đồng adapter nội bộ để có thể cắm nhà cung cấp sau mà không đổi giao diện ví hoặc luồng nghiệp vụ:

- `SmsProvider.sendOtp({ phoneE164, message, idempotencyKey, callbackUrl? })` trả về `providerMessageId`, trạng thái và chi phí/đơn vị tiền nếu nhà cung cấp cung cấp. Không nhận API key từ client.
- `SmsProvider.getDeliveryStatus(providerMessageId)` chuẩn hóa trạng thái queued/sent/delivered/failed/unknown. Webhook phải xác thực chữ ký, timestamp, nonce và chống replay.
- `BankFeed.verifyDeposit({ reference, amount, currency, bankTransactionId, occurredAt, signature })` là cổng duy nhất để xác minh tiền vào. Mỗi bank transaction ID chỉ được ghi có một lần.
- Adapter cấu hình qua secrets phía server; tuyệt đối không lưu credential trong source, frontend, log, hoặc bảng có thể đọc bởi tenant.
- Trước khi chọn provider, dùng mock adapter trong unit tests; mock không được bật ở Production hoặc ghi có tiền thật.

### API nội bộ đề xuất

- `POST /functions/v1/platform-sms-otp` — yêu cầu gửi OTP; xác thực caller, chuẩn hóa E.164, kiểm tra rate limit và số dư, giữ phí nguyên tử, gọi adapter, finalize/rollback giữ phí.
- `POST /functions/v1/platform-sms-status` — nhận webhook trạng thái SMS đã xác thực; cập nhật trạng thái gửi, đối soát phí và hoàn chênh lệch.
- `POST /functions/v1/platform-wallet-deposit-webhook` — nhận sự kiện ngân hàng; xác minh chữ ký, giao dịch, mã tham chiếu, số tiền, tiền tệ và chống replay trước khi ghi có.
- `POST /functions/v1/platform-wallet` action `summary` / `ledger` / `sms_pricing` — chỉ Super Admin; trả số dư, sổ cái và đơn giá.
- `POST /functions/v1/platform-wallet` action `sms_pricing_update` — chỉ Super Admin; tạo phiên bản đơn giá mới và ghi audit qua RPC; không sửa giá đã áp dụng cho giao dịch cũ.
- `POST /functions/v1/platform-wallet-deposit-intent` — chỉ Super Admin; tạo QR và mã tham chiếu nạp tiền, trạng thái pending.

### Phần đã triển khai trong mã nguồn

- Super Admin có màn hình SA11 riêng với các khu vực tổng quan, yêu cầu nạp, cước SMS và sổ cái; tenant app không có giao diện ví.
- Edge Function `platform-wallet` kiểm tra Bearer session và `is_platform_admin` từ `my_account_context`, sau đó chỉ gọi các RPC backend; không sử dụng service-role key. API có thao tác cập nhật đơn giá OTP qua RPC riêng.
- CI có mapping deploy cho `platform-wallet` nhưng mặc định giữ deploy ở trạng thái chặn; chỉ bật khi biến GitHub `SA11_BACKEND_READY=true` sau khi migration/RPC đã được xác minh.
- API hiện định nghĩa các RPC contract `platform_wallet_summary`, `platform_wallet_ledger_list`, `platform_wallet_deposit_intent_create` và `platform_wallet_sms_pricing_get`. Các RPC phải được tạo bằng migration trước khi bật endpoint.
- UI không tự tạo số dư; yêu cầu nạp có idempotency key, giới hạn số tiền, trạng thái pending và thông báo rõ số dư chưa thay đổi.
- Unit tests kiểm tra số nguyên VND, giữ/settle/hoàn hold, chống chi vượt số dư và khóa idempotency OTP.

### Các quyết định an toàn bắt buộc

- Lưu tiền theo số nguyên đơn vị nhỏ nhất (VND đồng); không dùng floating point. Đơn giá có phiên bản và được snapshot vào từng giao dịch.
- Giao dịch ví thực hiện bằng RPC/transaction nguyên tử; kiểm tra số dư và tạo hold trong cùng transaction để không thể chi vượt số dư khi có hai OTP đồng thời.
- Idempotency key duy nhất theo request; provider retry không tạo thêm khoản giữ hoặc gửi SMS lặp.
- Ledger append-only; điều chỉnh bằng bút toán đảo/điều chỉnh mới, không UPDATE/DELETE lịch sử tài chính.
- Có giới hạn gửi theo số điện thoại, IP, tenant/account, mục đích và cửa sổ thời gian; không cho phép dùng gateway làm dịch vụ SMS tùy ý.
- Không ghi OTP, nội dung nhạy cảm, API key hoặc thông tin ngân hàng đầy đủ vào log.
- Khi provider không trả chi phí thực tế, áp dụng đơn giá TMS đã cấu hình; ghi rõ đây là phí nội bộ, không giả làm chi phí nhà cung cấp.

## Trạng thái tích hợp

- Đã có giao diện Super Admin, domain helper/test và Edge Function API nguồn trong repository. Backend RPC/migration chưa được cài trên Supabase; do đó các API chưa hoạt động và UI phải hiển thị trạng thái chưa sẵn sàng.
- OTP Super Admin hiện dùng Supabase Auth `signInWithOtp` trực tiếp; luồng này chưa có bước pre-check ví TMS. Không tuyên bố SMS OTP của Supabase Auth đã được trừ từ ví TMS cho tới khi chuyển qua gateway kiểm soát hoặc Auth hook phù hợp.
- Chưa kết nối nhà cung cấp SMS hay nguồn giao dịch ngân hàng; không yêu cầu người dùng cung cấp credential ở giai đoạn thiết kế.
- QR VietQR chỉ tạo lệnh thanh toán; cần kết nối nguồn xác nhận giao dịch ngân hàng/provider để tự động ghi có an toàn.

## Cổng phát hành

Không cấu hình thông tin ngân hàng, API thanh toán, SMS provider, secret, nạp tiền thật hoặc deploy migration Production khi chưa có thông tin tích hợp và kiểm tra an toàn tương ứng. Không dùng dữ liệu giả để đánh dấu đã nạp/gửi SMS.
