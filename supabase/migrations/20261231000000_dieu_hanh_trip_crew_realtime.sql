-- Điều hành: màn hình Chuyến chỉ nạp lại khi tổ lái thuộc chuyến của ngày đang xem.
-- Sự kiện realtime DELETE chỉ có khóa chính nếu bảng dùng REPLICA IDENTITY mặc định, nên client không biết chuyến
-- để lọc. FULL đưa đủ cột (kể cả trip_id) vào sự kiện xóa / cập nhật. Chỉ đổi cách ghi nhật ký thay đổi, không đổi dữ liệu.
-- Hoàn tác (nếu cần): alter table public.trip_crew replica identity default;
alter table public.trip_crew replica identity full;
