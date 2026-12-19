-- Enforce dispatch crew roles against the employee's assigned position.
-- The UI picker is not a security boundary; keep the same rule in PostgreSQL.
create or replace function app.trip_crew_role_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position text;
begin
  if app.importing_schedule() then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  select s.position into v_position
  from public.staff_members s
  where s.tenant_id = new.tenant_id
    and s.id = new.staff_id;

  if not found then
    raise exception 'Nhân viên không thuộc nhà xe của chuyến' using errcode = '23503';
  end if;

  if new.role in ('lai_xe_1', 'lai_xe_2') or new.role ~ '^lai_xe_[3-9][0-9]*$' then
    if v_position <> 'lai_xe' then
      raise exception 'Chỉ nhân viên có chức vụ Lái xe mới được phân công lái xe' using errcode = '22023';
    end if;
  elsif new.role = 'phu_xe' then
    if v_position <> 'phu_xe' then
      raise exception 'Chỉ nhân viên có chức vụ Phụ xe mới được phân công phụ xe. Hãy cập nhật chức vụ trong bảng Nhân viên trước.' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trip_crew_role_guard on public.trip_crew;
create trigger trip_crew_role_guard
before insert or update of role, staff_id, tenant_id
on public.trip_crew
for each row execute function app.trip_crew_role_guard();

revoke all on function app.trip_crew_role_guard() from public, anon, authenticated;
