-- Luồng đọc VeXeRe realtime dành riêng cho AI; tuyệt đối không gọi bộ import lịch.
alter table public.extension_commands drop constraint if exists extension_commands_kind_check;
alter table public.extension_commands
  add constraint extension_commands_kind_check
  check (kind in ('doc_lich_tab', 'ai_read_vexere'));

-- Bảo đảm client realtime nhận INSERT/UPDATE của hàng đợi.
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
