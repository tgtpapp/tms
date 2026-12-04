-- =====================================================================
-- Văn bản: bỏ trạng thái "đã hủy", chỉ còn XÓA HẲN (theo chủ đầu tư, 2026-12-04).
-- - Gỡ hàm hủy cancel_official_doc: giao diện không gọi hàm này; không còn văn bản
--   "đã hủy" nào được giữ dòng, nên danh sách không hiện số trùng với văn bản mới.
-- - Xóa các dòng status = 'da_huy' còn lại (kiểm tra trước khi áp dụng: production không có dòng nào).
-- - Ràng buộc status chỉ còn 'hieu_luc'.
-- - Không đổi số của văn bản hiệu lực. Số đã xóa được cấp lại theo quy tắc số nhỏ nhất còn trống (app.next_free_doc_seq).
-- - Xóa được ghi vào nhật ký official_docs_audit (trigger sẵn có).
-- =====================================================================

delete from public.official_docs where status = 'da_huy';

alter table public.official_docs drop constraint official_docs_status_check;
alter table public.official_docs add constraint official_docs_status_check check (status = 'hieu_luc');

drop function if exists public.cancel_official_doc(uuid, text);
