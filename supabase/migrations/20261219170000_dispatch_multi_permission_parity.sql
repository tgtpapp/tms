-- Keep multi-driver assignment permissions aligned with assign_trip().
-- Dispatchers granted order.add must not be rejected by the wrapper's stricter trip.edit check.
create or replace function public.assign_trip_multi(
  p_trip_id uuid,
  p_vehicle_id uuid,
  p_drivers uuid[],
  p_assistant uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_trip public.trips;
  v_ids uuid[];
  v_pos int;
  v_result jsonb;
  v_staff public.staff_members;
begin
  if v_tid is null or not (app.has_permission('trip.edit') or app.has_permission('order.add')) then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = p_trip_id and tenant_id = v_tid;
  if not found then raise exception 'Không tìm thấy chuyến' using errcode = 'P0002'; end if;

  v_ids := array_remove(coalesce(p_drivers, array[]::uuid[]), null);
  if cardinality(v_ids) > 20 then raise exception 'Mỗi chuyến tối đa 20 lái xe' using errcode = '22023'; end if;
  if (select count(*) from unnest(v_ids) as u(x)) <> (select count(distinct x) from unnest(v_ids) as u(x)) then
    raise exception 'Không thể chọn trùng lái xe' using errcode = '22023';
  end if;
  if p_assistant is not null and p_assistant = any(v_ids) then
    raise exception 'Một người không thể vừa lái xe vừa làm phụ xe' using errcode = '22023';
  end if;

  for v_pos in 1..cardinality(v_ids) loop
    select * into v_staff from public.staff_members where id = v_ids[v_pos] and tenant_id = v_tid;
    if not found then raise exception 'Không tìm thấy nhân viên' using errcode = 'P0002'; end if;
    if v_staff.position <> 'lai_xe' then raise exception '% không phải lái xe', v_staff.full_name using errcode = '22023'; end if;
    if not v_staff.is_active then raise exception '% đã nghỉ việc', v_staff.full_name using errcode = '22023'; end if;
    if exists (select 1 from public.trip_crew c where c.tenant_id = v_tid and c.staff_id = v_staff.id and c.active
      and c.trip_id <> p_trip_id and c.during && tstzrange(v_trip.depart_at, v_trip.arrive_at)) then
      raise exception '% đã có chuyến khác chồng giờ', v_staff.full_name using errcode = '22023';
    end if;
  end loop;

  v_result := public.assign_trip(p_trip_id, p_vehicle_id,
    case when cardinality(v_ids) >= 1 then v_ids[1] else null end,
    case when cardinality(v_ids) >= 2 then v_ids[2] else null end,
    p_assistant, p_reason);
  if coalesce((v_result->>'saved')::boolean, false) then
    for v_pos in 3..cardinality(v_ids) loop
      insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
      values (v_tid, p_trip_id, 'lai_xe_' || v_pos, v_ids[v_pos], tstzrange(v_trip.depart_at, v_trip.arrive_at), true);
    end loop;
  end if;
  return v_result;
end;
$$;
revoke all on function public.assign_trip_multi(uuid,uuid,uuid[],uuid,text) from public, anon;
grant execute on function public.assign_trip_multi(uuid,uuid,uuid[],uuid,text) to authenticated, service_role;
