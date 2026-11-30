-- =====================================================================
-- Máy tính đăng nhập được cả bằng số điện thoại + mật khẩu và bằng mã QR (không còn bị ép chỉ QR).
-- - Trước đây app.desktop_qr_required (migration 20261126120000) bắt máy tính chỉ dùng QR khi nhà xe bật
--   "bao_mat.may_tinh_qr". Hàm này là nguồn duy nhất của lớp ép đó (app.session_ok, device_hello, pending_devices,
--   approve_device đều hỏi qua hàm này), nên chỉ cần cho trả false là máy tính đăng nhập bằng mật khẩu đi theo
--   quy tắc chung như điện thoại: vẫn chịu công tắc "Duyệt thiết bị lạ" (Cấu hình › Bảo mật, Người dùng).
-- - Cài đặt cũ bao_mat.may_tinh_qr vẫn nằm trong tenant_settings (không xóa dữ liệu), không còn tác dụng.
-- - Giữ nguyên các hàm khác (login_policy, allow_desktop_password, cột pw_desktop_until…) để không đổi cấu trúc đã chạy.
-- =====================================================================

create or replace function app.desktop_qr_required(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$ select false $$;
