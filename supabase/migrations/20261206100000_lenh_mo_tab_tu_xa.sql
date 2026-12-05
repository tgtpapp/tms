-- =====================================================================
-- Hàng đợi lệnh "đọc lịch từ tab Vexere" để điều khiển từ xa (điện thoại -> máy tính văn phòng).
-- - Điện thoại (hoặc chat trên máy khác) thêm một dòng với status = 'cho'.
-- - Tiện ích trên máy văn phòng (đăng nhập tài khoản có quyền điều hành) nghe realtime, nhận dòng
--   (status 'dang_xu_ly'), đọc tab VeXeRe, nhập chuyến mới, rồi ghi kết quả (status 'xong' hoặc 'loi').
-- - Chỉ thêm chuyến mới; chuyến đã có chỉ được báo lại trong kết quả.
-- - Idempotent: chạy lại an toàn (chạy tay trên SQL Editor rồi để CI db push sau này vẫn không lỗi).
-- =====================================================================

create table if not exists public.extension_commands (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id),
  kind         text not null default 'doc_lich_tab' check (kind in ('doc_lich_tab')),
  hint         text not null default '' check (char_length(hint) <= 100),
  status       text not null default 'cho' check (status in ('cho', 'dang_xu_ly', 'xong', 'loi')),
  requested_by uuid default auth.uid(),
  claimed_by   uuid,
  result       jsonb,
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists extension_commands_queue_idx on public.extension_commands (tenant_id, status, created_at);

alter table public.extension_commands enable row level security;

-- Xem: người xem lịch hoặc quản lý chuyến (điện thoại theo dõi kết quả, tiện ích lấy lệnh)
drop policy if exists extension_commands_select on public.extension_commands;
create policy extension_commands_select on public.extension_commands for select to authenticated
  using (tenant_id = app.current_tenant_id() and (app.has_permission('trip.view') or app.has_permission('trip.manage')));

-- Thêm lệnh: chỉ người điều hành được đưa lệnh vào hàng đợi, và lệnh mới phải ở trạng thái 'cho'
drop policy if exists extension_commands_insert on public.extension_commands;
create policy extension_commands_insert on public.extension_commands for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('trip.manage') and status = 'cho' and result is null);

-- Nhận / ghi kết quả lệnh: người điều hành cùng nhà xe
drop policy if exists extension_commands_update on public.extension_commands;
create policy extension_commands_update on public.extension_commands for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('trip.manage'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('trip.manage'));

revoke all on public.extension_commands from public, anon, authenticated;
grant select, insert, update on public.extension_commands to authenticated;
grant all on public.extension_commands to service_role;

-- Realtime: điện thoại và tiện ích nhận thay đổi ngay (không cần làm mới)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'extension_commands') then
    alter publication supabase_realtime add table public.extension_commands;
  end if;
end $$;
