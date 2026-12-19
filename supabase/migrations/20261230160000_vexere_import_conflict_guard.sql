-- Preserve strict collision checks for VeXeRe snapshot imports only.
-- Manual dispatch remains permissive per 20261219190000_simplify_dispatch_assignment_rules.sql.
-- import_schedule() sets app.nhap_lich=on; ordinary assign_trip() calls do not.

create or replace function app.vexere_import_assignment_conflict_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.nhap_lich', true) is distinct from 'on' then
    return new;
  end if;

  if tg_table_name = 'trips' then
    if new.vehicle_id is not null and exists (
      select 1
      from public.trips t
      where t.tenant_id = new.tenant_id
        and t.id <> new.id
        and t.status = 'mo'
        and t.departed_at is null
        and t.vehicle_id = new.vehicle_id
        and tstzrange(t.depart_at, t.arrive_at, '[)')
            && tstzrange(new.depart_at, new.arrive_at, '[)')
    ) then
      raise exception 'Xe đã được phân công cho chuyến khác ngoài lô VeXeRe'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if tg_table_name = 'trip_crew' then
    if new.active
       and new.role = 'lai_xe_1'
       and new.staff_id is not null
       and new.during is not null
       and exists (
         select 1
         from public.trip_crew c
         where c.tenant_id = new.tenant_id
           and c.trip_id <> new.trip_id
           and c.staff_id = new.staff_id
           and c.role = 'lai_xe_1'
           and c.active
           and c.during && new.during
       ) then
      raise exception 'Lái xe đã được phân công cho chuyến khác ngoài lô VeXeRe'
        using errcode = '23514';
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists vexere_import_vehicle_conflict_guard on public.trips;
create trigger vexere_import_vehicle_conflict_guard
before update of vehicle_id on public.trips
for each row
execute function app.vexere_import_assignment_conflict_guard();

drop trigger if exists vexere_import_driver_conflict_guard on public.trip_crew;
create trigger vexere_import_driver_conflict_guard
before insert or update of staff_id, role, active, during on public.trip_crew
for each row
execute function app.vexere_import_assignment_conflict_guard();

revoke all on function app.vexere_import_assignment_conflict_guard() from public, anon, authenticated;
