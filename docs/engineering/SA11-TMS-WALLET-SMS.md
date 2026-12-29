# SA11 — TMS Wallet & SMS Billing

## Phê duyệt và phạm vi

Được chủ đầu tư phê chuẩn ngày 2026-12-29. Phân hệ thuộc Super Admin; không hiển thị ví, số dư, nạp tiền hoặc chi phí trong ứng dụng TMS tenant.

- TMS tenant chỉ khởi tạo yêu cầu OTP SMS xác minh số điện thoại và hiển thị kết quả gửi/xác minh.
- Super Admin quản lý số dư ví nền tảng, giao dịch nạp, đơn giá SMS, sổ cái chi phí và cảnh báo số dư.
- Không đọc hoặc sửa dữ liệu vận hành tenant từ phân hệ ví.
- Không tự động cộng tiền chỉ từ việc tạo/quét QR. Chỉ ghi có khi có giao dịch ngân hàng đã xác thực qua nguồn dữ liệu tin cậy.
- Không cho phép số dư âm; mỗi yêu cầu gửi có idempotency key; mọi bút toán phải truy vết được và không sửa/xóa lịch sử.

## Kiến trúc đích

1. **Wallet ledger**: số dư được tính từ sổ cái append-only; mọi nạp tiền, giữ tiền, hoàn giữ tiền và trừ phí SMS là bút toán riêng, liên kết transaction/request ID duy nhất.
2. **Deposit intents**: tạo yêu cầu nạp và mã tham chiếu duy nhất. Trạng thái ban đầu pending; chỉ webhook/API ngân hàng đã xác thực, chống replay và đối soát amount/reference mới chuyển sang credited.
3. **SMS gateway**: TMS gọi Edge Function qua phiên hợp lệ; server xác định số điện thoại và mục đích xác minh, kiểm tra hạn mức/tốc độ và số dư trước khi gửi. Không tin giá, số dư, tenant hay phí do client truyền.
4. **Charge safety**: giữ phí ước tính trong giao dịch nguyên tử trước khi gửi; xác nhận chi phí thực tế sau phản hồi provider; hoàn phần chênh lệch. Nếu gửi thất bại thì giải phóng khoản giữ. Cùng idempotency key không được gửi/trừ hai lần.
5. **Provider adapter**: khóa API chỉ ở Supabase secrets/Vault; hỗ trợ adapter thay thế, không khóa cứng nhà cung cấp trong frontend. Không bật gửi thật khi chưa cấu hình và kiểm thử provider.
6. **Admin controls**: chỉ `app.is_platform_admin()` được đọc dashboard, chỉnh đơn giá, tạo yêu cầu nạp và xem sổ cái. Mọi thao tác thay đổi đơn giá đều audit.
7. **Tenant boundary**: wallet là tài sản cấp nền tảng, không phải ví của tenant; tenant không được đọc balance/ledger.

## Thiết kế adapter kết nối sau (provider-agnostic)

Không chọn hoặc khóa cứng nhà cung cấp SMS/ngân hàng ở giai đoạn này.

- `SmsProvider.sendOtp({ phoneE164, message, idempotencyKey, callbackUrl? })` trả về `providerMessageId`, trạng thái và chi phí/đơn vị tiền nếu nhà cung cấp cung cấp.
- `SmsProvider.getDeliveryStatus(providerMessageId)` chuẩn hóa trạng thái queued/sent/delivered/failed/unknown. Webhook phải xác thực chữ ký, timestamp, nonce và chống replay.
- `BankFeed.verifyDeposit({ reference, amount, currency, bankTransactionId, occurredAt, signature })` là cổng duy nhất để xác minh tiền vào. Mỗi bank transaction ID chỉ được ghi có một lần.
- Adapter cấu hình qua secrets phía server; tuyệt đối không lưu credential trong source, frontend, log, hoặc bảng có thể đọc bởi tenant.
- Dùng mock adapter trong unit tests; mock không được bật ở Production hoặc ghi có tiền thật.

## API nội bộ đích

- `POST /functions/v1/platform-sms-otp` — yêu cầu gửi OTP; xác thực caller, chuẩn hóa E.164, kiểm tra rate limit và số dư, giữ phí nguyên tử, gọi adapter, finalize/rollback giữ phí.
- `POST /functions/v1/platform-sms-status` — nhận webhook trạng thái SMS đã xác thực; cập nhật trạng thái gửi, đối soát phí và hoàn chênh lệch.
- `POST /functions/v1/platform-wallet-deposit-webhook` — nhận sự kiện ngân hàng; xác minh chữ ký, giao dịch, mã tham chiếu, số tiền, tiền tệ và chống replay trước khi ghi có.
- `POST /functions/v1/platform-wallet` action `summary` / `ledger` / `sms_pricing` — chỉ Super Admin.
- `POST /functions/v1/platform-wallet` action `sms_pricing_update` — tạo phiên bản đơn giá mới và ghi audit.
- `POST /functions/v1/platform-wallet` action `create_deposit_intent` — tạo yêu cầu nạp pending, chưa ghi có và chưa sinh QR ngân hàng.


## Tích hợp OTP với Supabase Auth

Luồng OTP hiện dùng `supabase.auth.signInWithOtp`. Để phí SMS được quản lý bởi ví TMS, đích tích hợp là **Supabase Auth → Send SMS HTTP Hook → SA11 SMS gateway → provider adapter**. Hook thay thế cơ chế gửi SMS mặc định của Supabase Auth; vì vậy không bật hook trước khi provider adapter, secrets, wallet hold/settle/release và thử nghiệm end-to-end đã sẵn sàng.

- Hook chỉ nhận payload có chữ ký Standard Webhooks; kiểm tra `webhook-id`, timestamp và signature trên raw body trước khi đọc OTP.
- Hook endpoint phải tắt JWT verification vì sự kiện phát sinh trước khi người dùng có access token; xác thực bằng webhook signature thay thế.
- Không ghi OTP hoặc nội dung SMS vào log, ledger metadata, audit hay telemetry.
- Trước khi gọi provider, đọc đơn giá hiện hành ở server và giữ phí bằng RPC `platform_wallet_sms_hold`.
- Provider adapter phải nhận idempotency key để Auth retry không gửi lặp; gửi thành công thì gọi `platform_wallet_sms_settle`, provider từ chối chắc chắn thì gọi `platform_wallet_sms_release`. Timeout/không rõ kết quả phải giữ khoản tiền chờ đối soát, không tự hoàn tiền vì SMS có thể đã được gửi.
- Supabase Auth yêu cầu hook xử lý trong thời hạn ngắn (HTTP hook 5 giây); adapter phải đáp ứng SLA này hoặc dùng hàng đợi có cơ chế xác nhận phù hợp, không trả 200 trước khi đã nhận trách nhiệm gửi.
- Chỉ bật cấu hình Auth Hook sau khi có nhà cung cấp SMS và credential do chủ đầu tư lựa chọn; hiện tại hook chưa được cấu hình nên luồng Auth hiện hữu không bị thay đổi.

## Trạng thái triển khai

### Đã cài trên Supabase SV1

- Migration `sa11_platform_wallet_core`: tạo bảng ledger, deposit intents, bảng phiên bản đơn giá và các RPC summary/ledger/deposit intent/pricing.
- Migration `sa11_wallet_ledger_immutability`: chặn UPDATE/DELETE ledger bằng trigger.
- Migration `sa11_wallet_explicit_deny_policies`: RLS bật, thu hồi quyền đọc/ghi trực tiếp và thêm policy deny cho anon/authenticated. Super Admin truy cập qua RPC có kiểm tra `app.is_platform_admin()`.
- pgTAP đã được cài; bộ kiểm thử SA11 chạy 33 assertions: RLS, grants, quyền RPC, từ chối non-admin, ledger bất biến, giữ phí, quyết toán, hoàn phí, idempotency và chặn số dư âm. Tất cả 33 assertions PASS trên SV1.
- Edge Function `platform-wallet` đã deploy ACTIVE, `verify_jwt=true`; không sử dụng service-role key.
- Các migration và pgTAP test đã được lưu trong `supabase/migrations/` và `supabase/tests/sa11_wallet_rls_test.sql` trên main.

### Chưa triển khai — không được tuyên bố hoạt động

- Chưa có SMS provider, bank feed/webhook, QR ngân hàng thực, hoặc credential tương ứng.
- Đã có RPC `platform_wallet_sms_hold`, `platform_wallet_sms_settle`, `platform_wallet_sms_release`; chỉ `service_role` phía máy chủ được gọi. Các RPC khóa giao dịch ví, chống giữ trùng theo yêu cầu, giữ phí trước gửi, hoàn phần chưa dùng khi quyết toán và chặn số dư âm. Bộ pgTAP 33 assertions đã xác nhận luồng giữ/quyết toán/hoàn phí, retry idempotent và quyết toán chi phí bằng 0.
- Chưa có Edge Function gateway gửi OTP kết nối các RPC này với nhà cung cấp SMS. Vì vậy chưa trừ tiền SMS thực tế, chưa bảo đảm gửi SMS từ số dư ví.
- Luồng Supabase Auth `signInWithOtp` hiện tại chưa được chuyển qua ví TMS; OTP xác minh vẫn không bị ví SA11 kiểm soát.
- Deposit intent chỉ ở trạng thái pending; không có cơ chế tự ghi có.
- Chưa có luồng thử nghiệm bằng tài khoản Super Admin thật trên giao diện. CI variable `SA11_BACKEND_READY` vẫn đóng; không bật tự động deploy qua CI trước khi hoàn tất smoke test có phiên Super Admin thật.

## Quy tắc an toàn bắt buộc

- Tiền lưu bằng số nguyên VND; không dùng floating point.
- Ledger append-only; điều chỉnh bằng bút toán mới, không sửa/xóa lịch sử.
- Idempotency key duy nhất theo request; provider retry không tạo thêm khoản giữ hoặc gửi SMS lặp.
- Có giới hạn gửi theo số điện thoại, IP, tenant/account, mục đích và cửa sổ thời gian.
- Không ghi OTP, nội dung nhạy cảm, API key hoặc thông tin ngân hàng đầy đủ vào log.
- Không dùng dữ liệu giả để đánh dấu đã nạp/gửi SMS.
- Không cấu hình ngân hàng, SMS provider, secret hoặc nạp tiền thật nếu chưa có thông tin tích hợp và kiểm thử tương ứng.
