-- Bỏ BM-01 "Kiểm tra trước chuyến" theo xe khỏi mục Sửa chữa: chức năng này đã có ở Điều hành › An toàn giao thông › Checklist trước chuyến.
-- Bảng vehicle_daily_checks (tạo ở 20261130110000) chưa có phiếu nào; migration chỉ xóa bảng khi bảng còn trống (không mất dữ liệu).
-- Biểu mẫu BM-01 in trắng trong Bộ hồ sơ năm không liên quan bảng này và vẫn giữ.

do $$
begin
  if to_regclass('public.vehicle_daily_checks') is not null
     and exists (select 1 from public.vehicle_daily_checks) then
    raise exception 'Bảng vehicle_daily_checks còn dữ liệu, không xóa';
  end if;
end $$;

drop table if exists public.vehicle_daily_checks;
