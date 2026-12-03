-- =====================================================================
-- Văn bản: cấp số thứ tự theo số nhỏ nhất còn trống (đảo ngược quy tắc "không dùng lại").
-- - Áp dụng cho mọi loại văn bản trong save_official_doc (QD, CV, TB, QDTV, HDBX, KH, GX).
--   Hợp đồng (HDLD, HDTX) dùng app.next_doc_no như cũ, không đổi.
-- - Số của văn bản ĐÃ HỦY hoặc ĐÃ XÓA được cấp lại: văn bản mới lấy số thứ tự nhỏ nhất
--   mà không có văn bản "hiệu lực" nào đang giữ. Ví dụ: 001, 002, 003; hủy 002 → văn bản mới là 002.
-- - Ràng buộc duy nhất chuyển từ (tenant, code, year, seq) sang chỉ áp dụng cho văn bản "hiệu lực",
--   để văn bản đã hủy (vẫn giữ dòng, để tra cứu) không chặn việc cấp lại số đó.
-- - Hàm cấp số khóa theo nhà xe × loại × năm (advisory lock trong giao dịch) → không trùng khi 2 người cấp cùng lúc.
-- - Số đã hủy vẫn hiện trong danh sách với trạng thái "Đã hủy", nên có thể trùng chuỗi số với văn bản mới cấp lại.
-- - Dữ liệu cũ không đổi: mọi dòng hiện có đều giữ nguyên số.
-- =====================================================================

-- 1) Ràng buộc duy nhất chỉ với văn bản hiệu lực
alter table public.official_docs drop constraint official_docs_tenant_id_code_year_seq_key;
create unique index official_docs_seq_hieu_luc_uidx on public.official_docs (tenant_id, code, year, seq) where status = 'hieu_luc';

-- 2) Hàm tìm số nhỏ nhất còn trống trong dãy (loại × năm) của nhà xe
create function app.next_free_doc_seq(p_tid uuid, p_code text, p_year int)
returns int
language plpgsql volatile security definer set search_path = ''
as $$
declare v_seq int;
begin
  perform pg_advisory_xact_lock(hashtextextended('official_docs:' || p_tid::text || ':' || p_code || ':' || p_year::text, 0));
  -- max+1 luôn còn trống, nên luôn tìm được số
  select min(g.n) into v_seq
  from generate_series(1, (select coalesce(max(d.seq), 0) + 1 from public.official_docs d
                           where d.tenant_id = p_tid and d.code = p_code and d.year = p_year and d.status = 'hieu_luc')) as g(n)
  where not exists (select 1 from public.official_docs d
                    where d.tenant_id = p_tid and d.code = p_code and d.year = p_year and d.status = 'hieu_luc' and d.seq = g.n);
  return v_seq;
end;
$$;
revoke execute on function app.next_free_doc_seq(uuid, text, int) from public, anon, authenticated;

-- 3) save_official_doc: thay đoạn cấp số bằng app.next_free_doc_seq (giữ nguyên phần còn lại của hàm đang chạy)
do $$
declare f record; v text; i_start int; i_end int;
begin
  select pr.oid into f from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace where n.nspname = 'public' and pr.proname = 'save_official_doc';
  v := pg_get_functiondef(f.oid);
  i_start := position('    v_seq := app.next_doc_no(v_tid, v_code, v_year);' in v);
  i_end := position('    v_label := case v_code' in v);
  if i_start = 0 or i_end = 0 or i_end < i_start then
    raise exception 'Không tìm thấy đoạn cấp số trong save_official_doc';
  end if;
  v := substring(v from 1 for i_start - 1)
       || '    v_seq := app.next_free_doc_seq(v_tid, v_code, v_year);' || E'\n'
       || substring(v from i_end);
  execute v;
end;
$$;
revoke execute on function public.save_official_doc(uuid, text, date, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_official_doc(uuid, text, date, text, uuid, jsonb, uuid) to authenticated, service_role;
