-- =====================================================================
-- Thêm loại lệnh "làm mới tab Vexere" (lam_moi_tab) bên cạnh "đọc lịch" (doc_lich_tab).
-- Dùng khi trang Vexere bị treo, hiện dữ liệu cũ, hoặc đang ở sai trang: điện thoại gửi lệnh,
-- máy văn phòng tải lại đúng tab Vexere rồi báo lại đã làm mới trang nào.
-- Idempotent: chạy lại an toàn.
-- =====================================================================

alter table public.extension_commands drop constraint if exists extension_commands_kind_check;
alter table public.extension_commands add constraint extension_commands_kind_check
  check (kind in ('doc_lich_tab', 'lam_moi_tab'));

comment on column public.extension_commands.kind is
  'doc_lich_tab: đọc lịch tab Vexere và nhập chuyến; lam_moi_tab: chỉ tải lại tab Vexere';
