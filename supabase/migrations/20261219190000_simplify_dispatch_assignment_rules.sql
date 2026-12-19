-- Điều hành chủ động phân công: bỏ các khóa trùng lịch và kiểm tra hồ sơ/hoạt động
-- ở thao tác xếp xe. Giữ phân quyền, tenant isolation, FK và role guard.
alter table public.trips drop constraint if exists trips_vehicle_no_overlap;
alter table public.trip_crew drop constraint if exists trip_crew_no_overlap;

create or replace function public.assign_trip(
  p_trip_id uuid, p_vehicle_id uuid, p_driver1 uuid, p_driver2 uuid, p_assistant uuid, p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_trip public.trips;
  v_range tstzrange;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;

  select * into v_trip
  from public.trips
  where id = p_trip_id and tenant_id = v_tid
  for update;
  if not found then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
  if v_trip.status <> 'mo' then
    raise exception 'Chuyến đã hủy, mở lại trước khi xếp' using errcode = '22023';
  end if;
  if p_driver1 is null and p_driver2 is not null then
    raise exception 'Chọn lái xe 1 trước lái xe 2' using errcode = '22023';
  end if;
  if (p_driver1 is not null and (p_driver1 = p_driver2 or p_driver1 = p_assistant))
     or (p_driver2 is not null and p_driver2 = p_assistant) then
    raise exception 'Một người không thể giữ 2 vai trò trên cùng chuyến' using errcode = '22023';
  end if;

  if p_vehicle_id is not null and not exists (
    select 1 from public.vehicles
    where id = p_vehicle_id and tenant_id = v_tid
  ) then
    raise exception 'Không tìm thấy xe trong nhà xe này' using errcode = 'P0002';
  end if;

  v_range := tstzrange(v_trip.depart_at, v_trip.arrive_at, '[)');
  update public.trips
  set vehicle_id = p_vehicle_id,
      assign_note = nullif(trim(coalesce(p_reason, '')), ''),
      updated_at = now()
  where id = v_trip.id and tenant_id = v_tid;

  delete from public.trip_crew
  where tenant_id = v_tid and trip_id = v_trip.id;

  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select v_tid, v_trip.id, x.role, x.staff_id, v_range, true
  from (values
    (p_driver1, 'lai_xe_1'),
    (p_driver2, 'lai_xe_2'),
    (p_assistant, 'phu_xe')
  ) as x(staff_id, role)
  where x.staff_id is not null;

  return jsonb_build_object('saved', true, 'warnings', '[]'::jsonb);
end;
$function$;

create or replace function public.assign_trip_multi(
  p_trip_id uuid, p_vehicle_id uuid, p_drivers uuid[], p_assistant uuid, p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_ids uuid[];
  v_result jsonb;
  v_pos integer;
  v_trip public.trips;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;

  select * into v_trip from public.trips
  where id = p_trip_id and tenant_id = v_tid for update;
  if not found then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;

  v_ids := array_remove(coalesce(p_drivers, array[]::uuid[]), null);
  if cardinality(v_ids) > 20 then
    raise exception 'Mỗi chuyến tối đa 20 lái xe' using errcode = '22023';
  end if;
  if cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) as u(x)) then
    raise exception 'Không thể chọn trùng lái xe' using errcode = '22023';
  end if;
  if p_assistant is not null and p_assistant = any(v_ids) then
    raise exception 'Một người không thể vừa lái xe vừa làm phụ xe' using errcode = '22023';
  end if;

  v_result := public.assign_trip(
    p_trip_id, p_vehicle_id,
    case when cardinality(v_ids) >= 1 then v_ids[1] else null end,
    case when cardinality(v_ids) >= 2 then v_ids[2] else null end,
    p_assistant, p_reason
  );

  if coalesce((v_result->>'saved')::boolean, false) then
    for v_pos in 3..cardinality(v_ids) loop
      insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
      values (v_tid, p_trip_id, 'lai_xe_' || v_pos,
              v_ids[v_pos], tstzrange(v_trip.depart_at, v_trip.arrive_at, '[)'), true);
    end loop;
  end if;
  return v_result;
end;
$function$;
