-- =====================================================================
-- Văn bản: thêm mẫu "Giấy xác nhận + giấy giới thiệu người điều khiển xe vi phạm" (2 phần: giấy xác nhận, giấy giới thiệu).
-- - Mã GX, dãy số riêng GX theo năm: 001/2026/GX-<hậu tố>, không trùng, không dùng lại.
-- - Các dãy số cũ (QD, CV, TB, QDTV, HDBX, KH) giữ nguyên.
-- =====================================================================
alter table public.doc_counters drop constraint doc_counters_code_check;
alter table public.doc_counters add constraint doc_counters_code_check check (code in ('QD', 'CV', 'TB', 'HDLD', 'HDTX', 'QDTV', 'HDBX', 'KH', 'GX'));

alter table public.official_docs drop constraint official_docs_code_check;
alter table public.official_docs add constraint official_docs_code_check check (code in ('QD', 'CV', 'TB', 'QDTV', 'HDBX', 'KH', 'GX'));

alter table public.official_docs drop constraint official_docs_template_check;
alter table public.official_docs add constraint official_docs_template_check
  check (template in ('qd_bo_nhiem', 'qd_atgt', 'qd_giam_sat', 'cong_van', 'quyet_dinh', 'thong_bao', 'word_qd', 'word_cv', 'word_tb', 'qd_thoi_viec', 'hd_bai_xe', 'qd_bd_nam', 'ke_hoach_bd', 'giay_xac_nhan'));

-- Ánh xạ mẫu → mã văn bản trong save_official_doc (vá theo mẫu 20261130120000)
do $$
declare f record; v text;
begin
  select pr.oid into f from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace where n.nspname = 'public' and pr.proname = 'save_official_doc';
  v := pg_get_functiondef(f.oid);
  if position('when ''ke_hoach_bd'' then ''KH''' in v) = 0 then
    raise exception 'Không tìm thấy chỗ ánh xạ loại văn bản';
  end if;
  v := replace(v, 'when ''ke_hoach_bd'' then ''KH''', 'when ''ke_hoach_bd'' then ''KH'' when ''giay_xac_nhan'' then ''GX''');
  execute v;
end;
$$;
revoke execute on function public.save_official_doc(uuid, text, date, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_official_doc(uuid, text, date, text, uuid, jsonb, uuid) to authenticated, service_role;
