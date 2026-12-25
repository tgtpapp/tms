-- Keep every object created by a manual M03 import in the same database transaction
-- as trip creation, assignment, reopen and soft cancellation.
-- The six-argument RPC remains for existing callers; this exact ten-argument
-- overload is used by the manual import UI.
create or replace function public.import_schedule_atomic_full(
  p_rows jsonb,
  p_src text,
  p_scope uuid[],
  p_reopen_ids uuid[],
  p_cancel_ids uuid[],
  p_cancel_reason text,
  p_new_routes jsonb,
  p_new_vehicles jsonb,
  p_new_staff jsonb,
  p_new_trips jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_tz text;
  v_min int;
  x record;
  v_trip_id uuid;
  v_result jsonb;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền nhập lịch điều hành' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_new_routes, '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_new_vehicles, '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_new_staff, '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_new_trips, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Dữ liệu nhập lịch không hợp lệ' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 500
     or jsonb_array_length(coalesce(p_new_routes, '[]'::jsonb)) > 500
     or jsonb_array_length(coalesce(p_new_vehicles, '[]'::jsonb)) > 500
     or jsonb_array_length(coalesce(p_new_staff, '[]'::jsonb)) > 500
     or jsonb_array_length(coalesce(p_new_trips, '[]'::jsonb)) > 500 then
    raise exception 'Dữ liệu nhập lịch vượt quá 500 dòng' using errcode = '22023';
  end if;

  -- Serialize imports for this tenant so two M03 imports cannot both pass
  -- preflight and create the same route/vehicle/trip concurrently.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('m03-manual-import:' || v_tid::text, 0)
  );

  if jsonb_array_length(coalesce(p_new_routes, '[]'::jsonb)) > 0 and not app.has_permission('route.add') then
    raise exception 'Không có quyền tạo tuyến mới' using errcode = '42501';
  end if;
  if jsonb_array_length(coalesce(p_new_vehicles, '[]'::jsonb)) > 0 and not app.has_permission('vehicle.add') then
    raise exception 'Không có quyền tạo xe mới' using errcode = '42501';
  end if;
  if jsonb_array_length(coalesce(p_new_staff, '[]'::jsonb)) > 0 and not app.has_permission('staff.add') then
    raise exception 'Không có quyền tạo lái xe mới' using errcode = '42501';
  end if;
  if jsonb_array_length(coalesce(p_new_trips, '[]'::jsonb)) > 0 and not app.has_permission('trip.add') then
    raise exception 'Không có quyền tạo chuyến mới' using errcode = '42501';
  end if;

  -- Insert master data inside this transaction. Any later error rolls all of it back.
  for x in
    select * from jsonb_to_recordset(coalesce(p_new_routes, '[]'::jsonb))
      as r(id uuid, code text, name text)
  loop
    if x.id is null or nullif(trim(x.code), '') is null or nullif(trim(x.name), '') is null then
      raise exception 'Thông tin tuyến mới không hợp lệ' using errcode = '22023';
    end if;
    insert into public.routes (id, tenant_id, code, name)
    values (x.id, v_tid, trim(x.code), trim(x.name));
  end loop;

  for x in
    select * from jsonb_to_recordset(coalesce(p_new_vehicles, '[]'::jsonb))
      as v(id uuid, plate text, vehicle_type_id uuid)
  loop
    if x.id is null or nullif(trim(x.plate), '') is null
       or not exists (select 1 from public.vehicle_types vt
                      where vt.id = x.vehicle_type_id and vt.tenant_id = v_tid and vt.is_active) then
      raise exception 'Thông tin xe mới hoặc loại xe không hợp lệ' using errcode = '22023';
    end if;
    insert into public.vehicles (id, tenant_id, plate, vehicle_type_id)
    values (x.id, v_tid, trim(x.plate), x.vehicle_type_id);
  end loop;

  for x in
    select * from jsonb_to_recordset(coalesce(p_new_staff, '[]'::jsonb))
      as s(id uuid, full_name text, position text, joined_on date, note text)
  loop
    if x.id is null or nullif(trim(x.full_name), '') is null or x.joined_on is null
       or coalesce(x.position, 'lai_xe') <> 'lai_xe' then
      raise exception 'Thông tin lái xe mới không hợp lệ' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.staff_members sm
      where sm.tenant_id = v_tid and sm.position = 'lai_xe'
        and lower(trim(sm.full_name)) = lower(trim(x.full_name))
    ) then
      raise exception 'Lái xe % vừa được thêm hoặc đã tồn tại; tải lại danh sách và chọn đúng hồ sơ', x.full_name
        using errcode = '23505';
    end if;
    perform public.save_staff(x.id, jsonb_build_object(
      'full_name', trim(x.full_name),
      'position', 'lai_xe',
      'joined_on', x.joined_on,
      'note', x.note
    ));
  end loop;

  v_tz := app.tenant_tz(v_tid);
  for x in
    select * from jsonb_to_recordset(coalesce(p_new_trips, '[]'::jsonb))
      as t(id uuid, route_id uuid, direction text, service_date date, depart_time text, note text)
  loop
    if x.id is null or x.direction not in ('di', 've') or x.service_date is null
       or nullif(trim(x.depart_time), '') is null
       or not exists (select 1 from public.routes r
                      where r.id = x.route_id and r.tenant_id = v_tid and r.is_active) then
      raise exception 'Thông tin chuyến mới không hợp lệ' using errcode = '22023';
    end if;
    v_min := app.route_minutes(v_tid, x.route_id);
    if v_min <= 0 then
      raise exception 'Tuyến chưa có thời gian chạy' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.trips t
      where t.tenant_id = v_tid and t.route_id = x.route_id
        and t.direction = x.direction and t.service_date = x.service_date
        and (t.depart_at at time zone v_tz)::time = x.depart_time::time
    ) then
      raise exception 'Chuyến % đã được tạo bởi thao tác khác; tải lại lịch và đối chiếu', x.depart_time
        using errcode = '23505';
    end if;
    insert into public.trips (id, tenant_id, route_id, direction, service_date, depart_at, arrive_at, note)
    values (x.id, v_tid, x.route_id, x.direction, x.service_date,
      (x.service_date + x.depart_time::time) at time zone v_tz,
      ((x.service_date + x.depart_time::time) at time zone v_tz) + make_interval(mins => v_min),
      coalesce(nullif(trim(x.note), ''), 'Tăng cường'));
  end loop;

  -- Reuse the existing guarded RPC for reopen + assignment + cancellation.
  -- It raises on any failed assignment/cancel, rolling back master data above too.
  v_result := public.import_schedule_atomic(
    coalesce(p_rows, '[]'::jsonb), p_src, coalesce(p_scope, '{}'::uuid[]),
    coalesce(p_reopen_ids, '{}'::uuid[]), coalesce(p_cancel_ids, '{}'::uuid[]), p_cancel_reason
  );
  return v_result;
end;
$$;

revoke all on function public.import_schedule_atomic_full(jsonb, text, uuid[], uuid[], uuid[], text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.import_schedule_atomic_full(jsonb, text, uuid[], uuid[], uuid[], text, jsonb, jsonb, jsonb, jsonb) to authenticated;


-- Serialize active ticket writes with trip cancellation.
-- The cancellation RPC locks the trip row before checking seat_inventory. Every
-- insert/update that makes a ticket active must take the same lock first, so a
-- concurrent ticket cannot slip in between the cancellation check and status flip.
create or replace function app.lock_active_ticket_trip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip_status text;
begin
  if new.status not in ('giu', 'dat', 'da_tt', 'cho_xep') then
    return new;
  end if;

  -- Lock both source and destination in stable UUID order when a ticket moves.
  if tg_op = 'UPDATE' then
    perform t.id
    from public.trips t
    where t.tenant_id = new.tenant_id
      and t.id = any (array[old.trip_id, new.trip_id])
    order by t.id
    for update;
  else
    perform t.id
    from public.trips t
    where t.tenant_id = new.tenant_id and t.id = new.trip_id
    for update;
  end if;

  select t.status into v_trip_status
  from public.trips t
  where t.tenant_id = new.tenant_id and t.id = new.trip_id;

  if not found then
    raise exception 'Không tìm thấy chuyến của vé' using errcode = 'P0002';
  end if;
  if v_trip_status <> 'mo' then
    raise exception 'Không thể tạo hoặc chuyển vé vào chuyến đã hủy' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function app.lock_active_ticket_trip() from public, anon, authenticated;
drop trigger if exists seat_inventory_lock_active_trip on public.seat_inventory;
create trigger seat_inventory_lock_active_trip
  before insert or update of status, trip_id on public.seat_inventory
  for each row execute function app.lock_active_ticket_trip();


-- Serialize shipment assignment with trip cancellation as well.
-- Any shipment attached to a trip blocks automatic cancellation, regardless
-- of shipment status. Inserts and trip_id changes must therefore lock the
-- same trip row before the cancellation RPC checks public.shipments.
create or replace function app.lock_shipment_trip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip_status text;
begin
  if tg_op = 'UPDATE' then
    perform t.id
    from public.trips t
    where t.tenant_id = new.tenant_id
      and t.id = any (array[old.trip_id, new.trip_id])
    order by t.id
    for update;
  elsif new.trip_id is not null then
    perform t.id
    from public.trips t
    where t.tenant_id = new.tenant_id and t.id = new.trip_id
    for update;
  end if;

  if new.trip_id is not null then
    select t.status into v_trip_status
    from public.trips t
    where t.tenant_id = new.tenant_id and t.id = new.trip_id;

    if not found then
      raise exception 'Không tìm thấy chuyến của phiếu gửi hàng' using errcode = 'P0002';
    end if;
    if v_trip_status <> 'mo' then
      raise exception 'Không thể gắn phiếu gửi hàng vào chuyến đã hủy' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function app.lock_shipment_trip() from public, anon, authenticated;
drop trigger if exists shipments_lock_trip on public.shipments;
create trigger shipments_lock_trip
  before insert or update of trip_id on public.shipments
  for each row execute function app.lock_shipment_trip();
