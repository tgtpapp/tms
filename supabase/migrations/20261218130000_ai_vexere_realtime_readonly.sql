-- Lệnh AI đọc VeXeRe qua hàng đợi hiện có; tuyệt đối không dùng luồng Realtime riêng hoặc gọi bộ import lịch.
alter table public.extension_commands drop constraint if exists extension_commands_kind_check;
alter table public.extension_commands
  add constraint extension_commands_kind_check
  check (kind in ('doc_lich_tab', 'lam_moi_tab', 'ai_read_vexere'));

-- Giữ bảng hàng đợi trong publication để khung chat TMS nhận trạng thái/kết quả như các lệnh hiện có.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'extension_commands'
     ) then
    alter publication supabase_realtime add table public.extension_commands;
  end if;
end $$;

-- AI chỉ đọc lịch nên người có quyền xem chuyến được phép gửi / nhận kết quả
-- riêng loại lệnh ai_read_vexere; không mở rộng quyền của lệnh cập nhật lịch cũ.
drop policy if exists extension_commands_ai_read_insert on public.extension_commands;
create policy extension_commands_ai_read_insert on public.extension_commands for insert to authenticated
  with check (
    tenant_id = app.current_tenant_id()
    and app.has_permission('trip.view')
    and kind = 'ai_read_vexere'
    and status = 'cho'
    and result is null
  );

drop policy if exists extension_commands_ai_read_update on public.extension_commands;
create policy extension_commands_ai_read_update on public.extension_commands for update to authenticated
  using (
    tenant_id = app.current_tenant_id()
    and app.has_permission('trip.view')
    and kind = 'ai_read_vexere'
  )
  with check (
    tenant_id = app.current_tenant_id()
    and app.has_permission('trip.view')
    and kind = 'ai_read_vexere'
  );

-- Giới hạn cột được cập nhật: không thể đổi tenant, loại lệnh, nội dung yêu cầu hay người gửi.
revoke update on public.extension_commands from authenticated;
grant update (status, claimed_by, result, error, updated_at) on public.extension_commands to authenticated;
