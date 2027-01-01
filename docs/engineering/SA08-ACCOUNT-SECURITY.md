# SA08 – Bảo mật tài khoản Super Admin

## Phạm vi

- Chỉ tài khoản Chủ đầu tư tối cao `tgtp.app@gmail.com` được mời, phê duyệt, cấp/sửa quyền, tạm khóa/mở khóa và thu hồi tài khoản Super Admin phụ.
- Tài khoản phụ chỉ nhận quyền tường minh theo từng phân hệ với hai mức `view` và `manage`; `manage` bao gồm `view`. Đây là quyền theo phân hệ, chưa phải ma trận cấp quyền riêng cho từng nút/thao tác nghiệp vụ.
- Phân hệ quản trị tài khoản SA08 không được ủy quyền cho tài khoản phụ.
- Email được xác minh trước khi Chủ đầu tư phê duyệt. Trước thời điểm phê duyệt, người được mời không có dòng trong `platform_admins` và không thể truy cập Control Center.
- **Tạm khóa** giữ nguyên membership và quyền đã cấp nhưng làm `app.is_platform_admin()` trả về false; toàn bộ quyền nền tảng bị chặn. **Mở khóa** khôi phục đúng bộ quyền cũ. Cả hai thao tác cần lý do và ghi audit riêng.
- **Thu hồi** là thao tác khác: xóa membership và cascade các quyền module; muốn cấp lại phải mời và phê duyệt lại.
- Tài khoản Chủ đầu tư được neo theo user ID sau khi nhận diện email chính; trigger database bảo vệ membership và cấm cả việc tạm khóa tài khoản tối cao.

## Supabase Auth – cấu hình cần xác nhận trước khi phát hành

Các URL callback của Super Admin phải được cấu hình trong **Authentication → URL Configuration** của đúng project được dùng bởi `tmsadmin`:

- Site URL: `https://tmsadmin.pages.dev`
- Redirect URL: `https://tmsadmin.pages.dev/**`
- Redirect URL cho Cloudflare Pages Preview: `https://*.tmsadmin.pages.dev/**`
- Local E2E: `http://127.0.0.1:4174/**` và `http://localhost:4174/**`

Không dùng `thinhphat.pages.dev` làm callback cho SA. Tenant app và Super Admin là hai ứng dụng riêng.

Nếu URL SA không nằm trong allowlist, Supabase Auth có thể chuyển liên kết khôi phục/mời về Site URL mặc định, khiến người dùng quay về tenant TMS thay vì trang SA.

- Kiểm tra template **Invite user** và **Reset password**: dùng `{{ .ConfirmationURL }}` để giữ redirect đích mà ứng dụng gửi lên; không hard-code `{{ .SiteURL }}` trỏ về tenant TMS.

## Đổi mật khẩu

- Frontend tạo một Supabase Auth client tạm thời với `persistSession: false` để xác minh mật khẩu hiện tại bằng `signInWithPassword`. Chỉ chấp nhận khi Auth trả về session hợp lệ và user ID trùng khớp phiên Super Admin đang đăng nhập.
- Sau xác minh, frontend gọi `updateUser({ password, current_password })` trên phiên gốc. Thuộc tính `current_password` là lớp bảo vệ bổ sung nếu project bật tùy chọn Auth **Require current password when updating user password**; luồng không phụ thuộc riêng vào tùy chọn này.
- Client xác minh không lưu session, không thay thế phiên Super Admin gốc; mật khẩu không được lưu hoặc ghi log.
- Kiểm thử bắt buộc: mật khẩu sai không được gọi `updateUser`; mật khẩu đúng phải trả về session đúng user ID rồi mới cập nhật. E2E phải kiểm tra payload và kết quả, sau đó kiểm thử email thật trên môi trường Preview trước nghiệm thu.
- Email recovery là luồng riêng: session recovery hợp lệ được phép đặt mật khẩu mới mà không yêu cầu mật khẩu cũ.
- Mật khẩu/OTP không được ghi vào audit, log ứng dụng hoặc bảng nghiệp vụ.

## Luồng mời tài khoản phụ

1. Chủ đầu tư nhập email tại Super Admin.
2. Edge Function kiểm tra bearer session và gọi RPC owner-only trước khi dùng Auth Admin gửi thư mời.
3. Người nhận mở liên kết từ email, xác minh địa chỉ và tự đặt mật khẩu.
4. Tài khoản ở trạng thái chờ phê duyệt; chưa có quyền Super Admin.
5. Chủ đầu tư chọn quyền xem/quản lý theo phân hệ rồi phê duyệt.
6. Backend chỉ thêm membership sau khi kiểm tra email đã xác minh và lời mời còn hạn.
7. Thu hồi tài khoản xóa membership; quyền module được cascade. Chủ đầu tư không thể bị thu hồi.

## Thứ tự phát hành

1. Xác nhận Auth URL allowlist và tùy chọn yêu cầu mật khẩu hiện tại trên đúng project.
2. Rà soát và phê duyệt migration SA08.
3. Áp dụng migration sau khi có phê duyệt riêng; migration không được tự chạy trên SV1/Production chỉ vì PR mở.
4. Deploy Edge Function `platform-admin-accounts`.
5. Deploy giao diện Super Admin và chạy E2E trên domain SA.
6. Kiểm thử email thật và xác minh quyền bằng tài khoản phụ trước khi nghiệm thu.

PR này chỉ thay đổi mã nguồn và workflow mapping. Không áp dụng migration, không thay đổi Auth settings, không deploy Edge Function hoặc Production từ phiên làm việc này.
