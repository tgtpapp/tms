-- =====================================================================
-- Gợi ý lệnh "cập nhật từ vé xe rẻ" khi không ghi ngày gửi danh sách 14 ngày
-- (ví dụ "vexere ngay:2026-12-05,...,2026-12-18" ≈ 165 ký tự), vượt giới hạn cũ 100 ký tự
-- nên hàng đợi báo lỗi extension_commands_hint_check. Tăng giới hạn lên 400.
-- Idempotent: chạy lại an toàn.
-- =====================================================================

alter table public.extension_commands drop constraint if exists extension_commands_hint_check;
alter table public.extension_commands add constraint extension_commands_hint_check check (char_length(hint) <= 400);
