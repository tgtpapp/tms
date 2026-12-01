-- Giấy xác nhận / giới thiệu: số CCCD, ngày cấp, nơi cấp của giám đốc lấy từ Cài đặt › Thông tin công ty
-- (tenant_private). Bảng này chỉ người có quyền cấu hình đọc được, nên người soạn văn bản
-- (có quyền thêm/sửa văn bản) đọc qua hàm này: chỉ trả ba trường CCCD, chỉ trong nhà xe của mình.

create function public.doc_company_director()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when app.has_permission('doc.add') or app.has_permission('doc.edit') then
    (select jsonb_build_object('cccd', p.director_id_no, 'cccd_on', p.director_id_date, 'cccd_by', p.director_id_place)
     from public.tenant_private p where p.tenant_id = app.current_tenant_id())
  end
$$;

revoke execute on function public.doc_company_director() from public, anon, authenticated;
grant execute on function public.doc_company_director() to authenticated, service_role;
