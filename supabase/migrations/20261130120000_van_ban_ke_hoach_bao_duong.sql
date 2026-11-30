-- =====================================================================
-- Văn bản: thêm 2 mẫu của Bộ hồ sơ bảo dưỡng 2026 (chuyển từ bộ hồ sơ năm sang mục Văn bản):
-- - qd_bd_nam  : HS-01 Quyết định ban hành kế hoạch bảo dưỡng, sửa chữa năm (mã QĐ, dãy số QĐ).
-- - ke_hoach_bd: HS-02 Kế hoạch tổng thể bảo dưỡng, sửa chữa năm (mã KH, dãy số riêng KH theo năm).
-- Số văn bản không dùng lại; các dãy số cũ (QD, CV, TB, QDTV, HDBX) giữ nguyên.
-- =====================================================================
alter table public.doc_counters drop constraint doc_counters_code_check;
alter table public.doc_counters add constraint doc_counters_code_check check (code in ('QD', 'CV', 'TB', 'HDLD', 'HDTX', 'QDTV', 'HDBX', 'KH'));

alter table public.official_docs drop constraint official_docs_code_check;
alter table public.official_docs add constraint official_docs_code_check check (code in ('QD', 'CV', 'TB', 'QDTV', 'HDBX', 'KH'));

alter table public.official_docs drop constraint official_docs_template_check;
alter table public.official_docs add constraint official_docs_template_check
  check (template in ('qd_bo_nhiem', 'qd_atgt', 'qd_giam_sat', 'cong_van', 'quyet_dinh', 'thong_bao', 'word_qd', 'word_cv', 'word_tb', 'qd_thoi_viec', 'hd_bai_xe', 'qd_bd_nam', 'ke_hoach_bd'));

-- Ánh xạ mẫu → mã văn bản trong save_official_doc (vá theo mẫu 20261128060000; mã KH hiển thị nguyên, không đổi thành chữ khác)
do $$
declare f record; v text;
begin
  select pr.oid into f from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace where n.nspname = 'public' and pr.proname = 'save_official_doc';
  v := pg_get_functiondef(f.oid);
  if position('when ''hd_bai_xe'' then ''HDBX''' in v) = 0 then
    raise exception 'Không tìm thấy chỗ ánh xạ loại văn bản';
  end if;
  v := replace(v, 'when ''hd_bai_xe'' then ''HDBX''', 'when ''hd_bai_xe'' then ''HDBX'' when ''qd_bd_nam'' then ''QD'' when ''ke_hoach_bd'' then ''KH''');
  execute v;
end;
$$;
