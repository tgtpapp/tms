-- Keep dispatch actions available for historical trips. Past dates are valid for
-- correcting operational records; vehicle and crew overlap guards remain unchanged.

create or replace function public.add_extra_trip(p_route_id uuid, p_direction text, p_date date, p_time time, p_note text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_tz text;
  v_min int;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('trip.manage') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  if not exists (select 1 from public.routes where id = p_route_id and tenant_id = v_tid and is_active) then
    raise exception 'Không tìm thấy tuyến' using errcode = 'P0002';
  end if;
  v_min := app.route_minutes(v_tid, p_route_id);
  if v_min <= 0 then
    raise exception 'Tuyến chưa có thời gian chạy: khai số phút đến điểm cuối ở mục Tuyến' using errcode = '22023';
  end if;
  if p_direction not in ('di', 've') or p_date is null or p_time is null then
    raise exception 'Chọn chiều, ngày và giờ xuất bến' using errcode = '22023';
  end if;

  v_tz := app.tenant_tz(v_tid);
  insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, note)
  values (v_tid, p_route_id, p_direction, p_date, (p_date + p_time) at time zone v_tz,
          ((p_date + p_time) at time zone v_tz) + make_interval(mins => v_min), coalesce(nullif(trim(p_note), ''), 'Tăng cường'))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.reopen_trip(p_trip_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_trip public.trips;
  v_was_locked boolean;
begin
  if v_tid is null or not app.has_permission('trip.manage') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;

  select * into v_trip
  from public.trips
  where tenant_id = v_tid and id = p_trip_id and status = 'huy'
  for update;
  if not found then
    raise exception 'Không tìm thấy chuyến đã hủy' using errcode = 'P0002';
  end if;

  -- A departed trip that is locked must be temporarily unlocked for the guarded
  -- status/vehicle update and crew cleanup. Restore its original lock state below.
  v_was_locked := v_trip.departed_at is not null and v_trip.edit_unlocked_at is null;
  if v_was_locked then
    update public.trips
    set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
    where tenant_id = v_tid and id = p_trip_id;
  end if;

  -- Reopening never reassigns the old vehicle or crew: either may now be on another trip.
  update public.trips
  set status = 'mo', cancel_reason = null, vehicle_id = null
  where tenant_id = v_tid and id = p_trip_id and status = 'huy';
  delete from public.trip_crew where tenant_id = v_tid and trip_id = p_trip_id;

  if v_was_locked then
    update public.trips
    set edit_unlocked_at = null, edit_unlocked_by = null
    where tenant_id = v_tid and id = p_trip_id;
  end if;
end;
$$;
