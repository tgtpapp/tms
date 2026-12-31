-- Vexere is authoritative for schedule and assignment data.
-- Assignment collisions are recorded for operations; they must never reject a valid
-- Vexere snapshot or roll back unrelated rows in the same tenant/day batch.

create table if not exists public.vexere_assignment_conflicts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  service_date date not null,
  source_trip_id uuid not null,
  conflicting_trip_id uuid not null,
  conflict_type text not null check (conflict_type in ('vehicle', 'driver')),
  vehicle_id uuid,
  staff_id uuid,
  conflicting_route_name text,
  overlap_during tstzrange not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  details jsonb not null default '{}'::jsonb,
  constraint vexere_assignment_conflicts_unique
    unique (tenant_id, source_trip_id, conflicting_trip_id, conflict_type)
);

create index if not exists vexere_assignment_conflicts_tenant_date_idx
  on public.vexere_assignment_conflicts (tenant_id, service_date, resolved_at);

alter table public.vexere_assignment_conflicts enable row level security;
drop policy if exists vexere_assignment_conflicts_tenant_read on public.vexere_assignment_conflicts;
create policy vexere_assignment_conflicts_tenant_read
  on public.vexere_assignment_conflicts
  for select to authenticated
  using (tenant_id = app.current_tenant_id());

revoke all on public.vexere_assignment_conflicts from public, anon, authenticated;
grant select on public.vexere_assignment_conflicts to authenticated;

comment on table public.vexere_assignment_conflicts is
  'Operational warnings when Vexere-authoritative vehicle/driver assignments overlap. Does not block source sync.';

create or replace function app.vexere_import_assignment_conflict_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_range tstzrange;
begin
  -- This guard is intentionally scoped to the Vexere import transaction.
  -- Manual dispatch keeps its existing behavior.
  if current_setting('app.nhap_lich', true) is distinct from 'on' then
    return new;
  end if;

  if tg_table_name = 'trips' then
    if new.vehicle_id is null then
      update public.vexere_assignment_conflicts
         set resolved_at = now(), last_seen_at = now()
       where tenant_id = new.tenant_id
         and source_trip_id = new.id
         and conflict_type = 'vehicle'
         and resolved_at is null;
      return new;
    end if;

    v_range := tstzrange(new.depart_at, new.arrive_at, '[)');

    -- Close stale warnings for this source trip before recording its current state.
    update public.vexere_assignment_conflicts
       set resolved_at = now(), last_seen_at = now()
     where tenant_id = new.tenant_id
       and source_trip_id = new.id
       and conflict_type = 'vehicle'
       and resolved_at is null
       and conflicting_trip_id not in (
         select t.id
         from public.trips t
         where t.tenant_id = new.tenant_id
           and t.id <> new.id
           and t.status = 'mo'
           and t.departed_at is null
           and t.vehicle_id = new.vehicle_id
           and tstzrange(t.depart_at, t.arrive_at, '[)') && v_range
       );

    insert into public.vexere_assignment_conflicts (
      tenant_id, service_date, source_trip_id, conflicting_trip_id,
      conflict_type, vehicle_id, conflicting_route_name, overlap_during,
      details
    )
    select new.tenant_id, new.service_date, new.id, t.id,
           'vehicle', new.vehicle_id, coalesce(r.name, '(không rõ tuyến)'),
           tstzrange(t.depart_at, t.arrive_at, '[)') * v_range,
           jsonb_build_object('source', 'Vexere', 'source_trip_id', new.id,
                              'conflicting_trip_id', t.id)
    from public.trips t
    left join public.routes r
      on r.tenant_id = t.tenant_id and r.id = t.route_id
    where t.tenant_id = new.tenant_id
      and t.id <> new.id
      and t.status = 'mo'
      and t.departed_at is null
      and t.vehicle_id = new.vehicle_id
      and tstzrange(t.depart_at, t.arrive_at, '[)') && v_range
    on conflict (tenant_id, source_trip_id, conflicting_trip_id, conflict_type)
    do update set last_seen_at = now(), resolved_at = null,
                  service_date = excluded.service_date,
                  vehicle_id = excluded.vehicle_id,
                  conflicting_route_name = excluded.conflicting_route_name,
                  overlap_during = excluded.overlap_during,
                  details = excluded.details;

    -- Vexere's source assignment is accepted even when the same vehicle is
    -- already present on another overlapping TMS trip.
    return new;
  end if;

  if tg_table_name = 'trip_crew' then
    if not new.active or new.role <> 'lai_xe_1' or new.staff_id is null or new.during is null then
      update public.vexere_assignment_conflicts
         set resolved_at = now(), last_seen_at = now()
       where tenant_id = new.tenant_id
         and source_trip_id = new.trip_id
         and conflict_type = 'driver'
         and resolved_at is null;
      return new;
    end if;

    update public.vexere_assignment_conflicts
       set resolved_at = now(), last_seen_at = now()
     where tenant_id = new.tenant_id
       and source_trip_id = new.trip_id
       and conflict_type = 'driver'
       and resolved_at is null
       and conflicting_trip_id not in (
         select c.trip_id
         from public.trip_crew c
         where c.tenant_id = new.tenant_id
           and c.trip_id <> new.trip_id
           and c.staff_id = new.staff_id
           and c.role = 'lai_xe_1'
           and c.active
           and c.during && new.during
       );

    insert into public.vexere_assignment_conflicts (
      tenant_id, service_date, source_trip_id, conflicting_trip_id,
      conflict_type, staff_id, conflicting_route_name, overlap_during,
      details
    )
    select new.tenant_id, t_new.service_date, new.trip_id, c.trip_id,
           'driver', new.staff_id, coalesce(r.name, '(không rõ tuyến)'),
           c.during * new.during,
           jsonb_build_object('source', 'Vexere', 'source_trip_id', new.trip_id,
                              'conflicting_trip_id', c.trip_id, 'staff_id', new.staff_id)
    from public.trip_crew c
    join public.trips t on t.tenant_id = c.tenant_id and t.id = c.trip_id
    join public.trips t_new on t_new.tenant_id = new.tenant_id and t_new.id = new.trip_id
    left join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
    where c.tenant_id = new.tenant_id
      and c.trip_id <> new.trip_id
      and c.staff_id = new.staff_id
      and c.role = 'lai_xe_1'
      and c.active
      and c.during && new.during
    on conflict (tenant_id, source_trip_id, conflicting_trip_id, conflict_type)
    do update set last_seen_at = now(), resolved_at = null,
                  service_date = excluded.service_date,
                  staff_id = excluded.staff_id,
                  conflicting_route_name = excluded.conflicting_route_name,
                  overlap_during = excluded.overlap_during,
                  details = excluded.details;

    -- The driver's Vexere assignment is stored as received; the overlap is
    -- visible as an operational warning instead of an import failure.
    return new;
  end if;

  return new;
end;
$function$;

revoke all on function app.vexere_import_assignment_conflict_guard() from public, anon, authenticated;
notify pgrst, 'reload schema';
