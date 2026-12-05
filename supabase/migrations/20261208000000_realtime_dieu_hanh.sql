-- Realtime cho Điều hành: chuyến, lái xe đổi (máy khác, đồng bộ Vexere) hiện ngay, không cần đổi ngày
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trips') then
      alter publication supabase_realtime add table public.trips;
    end if;
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trip_crew') then
      alter publication supabase_realtime add table public.trip_crew;
    end if;
  end if;
end $$;
