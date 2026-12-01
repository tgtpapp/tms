-- Xóa hẳn văn bản (theo yêu cầu nhà xe: nút "Hủy" đổi thành "Xóa").
-- - Chỉ người có quyền xóa văn bản (doc.delete) mới xóa được; chỉ xóa trong nhà xe của mình.
-- - Xóa là mất bản ghi. Số đã cấp KHÔNG được cấp lại: bộ đếm doc_counters giữ nguyên (app.next_doc_no),
--   nên sổ sẽ có chỗ trống đúng với số đã xóa.
-- - Thay đổi được ghi vào nhật ký (official_docs_audit).

create function public.delete_official_doc(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('doc.delete') then
    raise exception 'Không có quyền xóa văn bản' using errcode = '42501';
  end if;
  delete from public.official_docs where tenant_id = v_tid and id = p_id;
  if not found then
    raise exception 'Không tìm thấy văn bản' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.delete_official_doc(uuid) from public, anon, authenticated;
grant execute on function public.delete_official_doc(uuid) to authenticated, service_role;
