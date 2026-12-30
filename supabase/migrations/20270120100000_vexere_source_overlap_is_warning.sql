-- Replace the unconditional exclusion constraint with a concurrency-safe trigger.
-- Manual dispatch still rejects overlapping staff assignments. A validated Vexere
-- source transaction may store the exact source assignment and rely on the warning
-- trigger for operator visibility; it must not clear or rewrite another trip.
alter table public.trip_crew
  drop constraint if exists trip_crew_no_overlap;

create or replace function app.guard_trip_crew_no_overlap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.active or new.staff_id is null or new.during is null then
    return new;
  end if;

  -- Serialize all writes for the same tenant/staff pair. This preserves the
  -- exclusion constraint's concurrency guarantee after replacing it with a
  -- source-aware check.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.tenant_id::text || ':' || new.staff_id::text, 0)
  );

  -- The validated Vexere RPC is authoritative. Its overlap is recorded by
  -- app.vexere_import_assignment_conflict_guard(), not rejected here.
  if current_setting('app.vexere_auto_apply', true) = 'on' then
    return new;
  end if;

  if exists (
    select 1
    from public.trip_crew c
    where c.tenant_id = new.tenant_id
      and c.staff_id = new.staff_id
      and c.active
      and c.trip_id <> new.trip_id
      and c.during && new.during
  ) then
    raise exception 'Nhân sự đã được phân công chuyến chồng giờ'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

revoke all on function app.guard_trip_crew_no_overlap() from public, anon, authenticated;
drop trigger if exists trip_crew_guard_no_overlap on public.trip_crew;
create trigger trip_crew_guard_no_overlap
  before insert or update of tenant_id, staff_id, during, active
  on public.trip_crew
  for each row execute function app.guard_trip_crew_no_overlap();

notify pgrst, 'reload schema';
