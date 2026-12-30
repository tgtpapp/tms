-- Vexere source-of-truth: schedule sync may update trips with tickets/shipments/departure history.
-- Ticket/payment/shipment rows are never rewritten; seat-layout compatibility remains enforced.
-- Vexere is the source of truth for schedule fields. Ticket, shipment and
-- departure history rows remain attached to the same trip and are never deleted.
create or replace function public.import_schedule_atomic(
  p_rows jsonb,
  p_src text,
  p_scope uuid[] default '{}'::uuid[],
  p_reopen_ids uuid[] default '{}'::uuid[],
  p_cancel_ids uuid[] default '{}'::uuid[],
  p_cancel_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_warnings jsonb;
  v_trip_id uuid;
  v_tid uuid := app.current_tenant_id();
  v_unlock_ids uuid[] := '{}'::uuid[];
  v_was_locked boolean;
  v_previous_vexere_context text := current_setting('app.vexere_authoritative_sync', true);
  v_previous_snapshot_fingerprint text := current_setting('app.vexere_snapshot_fingerprint', true);
  v_snapshot_fingerprint text;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền đồng bộ lịch' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) is distinct from 'array'
     or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 500
     or cardinality(coalesce(p_reopen_ids, '{}'::uuid[])) > 500
     or cardinality(coalesce(p_cancel_ids, '{}'::uuid[])) > 500 then
    raise exception 'Dữ liệu đồng bộ không hợp lệ hoặc vượt quá 500 chuyến' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_reopen_ids, '{}'::uuid[])) <>
       (select count(distinct r.id) from unnest(coalesce(p_reopen_ids, '{}'::uuid[])) as r(id))
     or cardinality(coalesce(p_cancel_ids, '{}'::uuid[])) <>
       (select count(distinct c.id) from unnest(coalesce(p_cancel_ids, '{}'::uuid[])) as c(id))
     or coalesce(p_reopen_ids, '{}'::uuid[]) && coalesce(p_cancel_ids, '{}'::uuid[])
     or exists (
       select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
       where nullif(e ->> 'trip_id', '')::uuid = any(coalesce(p_cancel_ids, '{}'::uuid[]))
         and coalesce((e ->> 'cancel_after_assignment')::boolean, false) is not true
     )
     or exists (
       select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
       where coalesce((e ->> 'cancel_after_assignment')::boolean, false) is true
         and not (nullif(e ->> 'trip_id', '')::uuid = any(coalesce(p_cancel_ids, '{}'::uuid[])))
     ) then
    raise exception 'Danh sách chuyến bị trùng hoặc xung đột' using errcode = '22023';
  end if;

  -- Lock every affected trip before checking tickets/shipments or changing status.
  perform t.id
  from public.trips t
  where t.tenant_id = v_tid
    and (
      t.id = any(coalesce(p_reopen_ids, '{}'::uuid[]))
      or t.id = any(coalesce(p_cancel_ids, '{}'::uuid[]))
      or exists (
        select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
        where nullif(e ->> 'trip_id', '')::uuid = t.id
      )
    )
  order by t.id
  for update;

  -- Reopen the same trip row without calling legacy reopen_trip, which DELETEs crew history.
  foreach v_trip_id in array coalesce(p_reopen_ids, '{}'::uuid[]) loop
    select (t.departed_at is not null and t.edit_unlocked_at is null)
      into v_was_locked
    from public.trips t
    where t.id = v_trip_id and t.tenant_id = v_tid and t.status = 'huy'
    for update;
    if not found then
      raise exception 'Không tìm thấy chuyến đã hủy để khôi phục: %', v_trip_id using errcode = 'P0002';
    end if;
    if v_was_locked then
      update public.trips
      set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
      where tenant_id = v_tid and id = v_trip_id;
    end if;
    update public.trips
    set status = 'mo', cancel_reason = null, vehicle_id = null,
        assign_note = left(format('Đồng bộ nguồn Vexere · snapshot:%s', left(coalesce(current_setting('app.vexere_snapshot_fingerprint', true), 'unknown'), 12)), 500)
    where tenant_id = v_tid and id = v_trip_id and status = 'huy';
    update public.trip_crew
    set active = false
    where tenant_id = v_tid and trip_id = v_trip_id and active;
    if v_was_locked then
      update public.trips
      set edit_unlocked_at = null, edit_unlocked_by = null
      where tenant_id = v_tid and id = v_trip_id;
    end if;
  end loop;

  -- A departed trip is temporarily unlocked only inside this transaction.
  -- The original lock state is restored before commit.
  select coalesce(array_agg(distinct t.id), '{}'::uuid[])
    into v_unlock_ids
  from public.trips t
  where t.tenant_id = v_tid
    and t.departed_at is not null
    and t.edit_unlocked_at is null
    and exists (
      select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
      where nullif(e ->> 'trip_id', '')::uuid = t.id
    );

  update public.trips
  set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
  where tenant_id = v_tid and id = any(v_unlock_ids);

  -- Assign/update only schedule fields. import_schedule keeps all ticket,
  -- passenger, payment, shipment and ledger rows intact.
  perform set_config(
    'app.vexere_authoritative_sync',
    case when lower(coalesce(p_src, 'vexere')) like '%vexere%' then 'on' else 'off' end,
    true
  );
  if current_setting('app.vexere_authoritative_sync', true) = 'on' then
    v_snapshot_fingerprint := md5(
      coalesce(p_rows, '[]'::jsonb)::text || '|' ||
      coalesce(p_reopen_ids, '{}'::uuid[])::text || '|' ||
      coalesce(p_cancel_ids, '{}'::uuid[])::text
    );
    perform set_config('app.vexere_snapshot_fingerprint', v_snapshot_fingerprint, true);
  end if;
  v_result := public.import_schedule(
    coalesce(p_rows, '[]'::jsonb),
    coalesce(p_src, 'Vexere'),
    case
      when lower(coalesce(p_src, 'vexere')) like '%vexere%' then '{}'::uuid[]
      else coalesce(p_scope, '{}'::uuid[])
    end
  );

  if jsonb_typeof(v_result) is distinct from 'array'
     or jsonb_array_length(v_result) <> jsonb_array_length(coalesce(p_rows, '[]'::jsonb))
     or exists (
       select 1 from jsonb_array_elements(v_result) r
       where coalesce((r ->> 'ok')::boolean, false) is not true
     ) then
    raise exception 'Có dòng phân công lỗi; rollback toàn bộ đồng bộ Vexere: %', v_result
      using errcode = '23514';
  end if;
  if current_setting('app.vexere_authoritative_sync', true) = 'on' then
    v_warnings := app.vexere_assignment_warnings(coalesce(p_rows, '[]'::jsonb), v_tid);
    select coalesce(jsonb_agg(
      case when w.warnings is not null
        then jsonb_set(r, '{warnings}', coalesce(r -> 'warnings', '[]'::jsonb) || w.warnings, true)
        else r end
    ), '[]'::jsonb)
    into v_result
    from jsonb_array_elements(v_result) r
    left join lateral (
      select e -> 'warnings' as warnings
      from jsonb_array_elements(v_warnings) e
      where e ->> 'trip_id' = r ->> 'trip_id'
      limit 1
    ) w on true;
  end if;

  -- Soft-cancel according to Vexere. Keep trip_id, vehicle history, departure
  -- history, tickets, seat labels, shipments, payments and ledger unchanged.
  if cardinality(coalesce(p_cancel_ids, '{}'::uuid[])) > 0
     and not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều chỉnh lịch chuyến theo Vexere' using errcode = '42501';
  end if;

  foreach v_trip_id in array coalesce(p_cancel_ids, '{}'::uuid[]) loop
    if not exists (
      select 1 from public.trips t
      where t.id = v_trip_id and t.tenant_id = v_tid and t.status = 'mo'
    ) then
      raise exception 'Không tìm thấy chuyến đang mở để hủy: %', v_trip_id using errcode = 'P0002';
    end if;

    if exists (
      select 1 from public.trips t
      where t.id = v_trip_id and t.tenant_id = v_tid
        and t.departed_at is not null and t.edit_unlocked_at is null
    ) then
      update public.trips
      set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
      where id = v_trip_id and tenant_id = v_tid;
      v_unlock_ids := array_append(v_unlock_ids, v_trip_id);
    end if;

    update public.trips
    set status = 'huy',
        cancel_reason = left(coalesce(nullif(trim(p_cancel_reason), ''), 'Cập nhật trạng thái theo Vexere') || ' · snapshot:' || left(coalesce(current_setting('app.vexere_snapshot_fingerprint', true), 'unknown'), 12), 500)
    where id = v_trip_id and tenant_id = v_tid and status = 'mo';

    update public.trip_crew
    set active = false
    where tenant_id = v_tid and trip_id = v_trip_id;
  end loop;

  -- Restore the exact locked state that existed before this sync.
  update public.trips
  set edit_unlocked_at = null, edit_unlocked_by = null
  where tenant_id = v_tid and id = any(v_unlock_ids)
    and departed_at is not null;

  perform set_config('app.vexere_authoritative_sync', coalesce(v_previous_vexere_context, 'off'), true);
  perform set_config('app.vexere_snapshot_fingerprint', coalesce(v_previous_snapshot_fingerprint, ''), true);
  return v_result;
end;
$;

revoke all on function public.import_schedule_atomic(jsonb, text, uuid[], uuid[], uuid[], text) from public, anon;
grant execute on function public.import_schedule_atomic(jsonb, text, uuid[], uuid[], uuid[], text) to authenticated;

-- Ticket preservation is enforced by the existing vehicle-type/layout trigger.
-- This trigger must not veto Vexere's assignment merely because a trip has tickets,
-- shipments or departure history; it never mutates those records.
create or replace function app.guard_vexere_auto_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.vexere_auto_apply', true), 'off') <> 'on' then
    return new;
  end if;
  -- Only the trusted Vexere transaction may bypass this auto-apply guard.
  -- Other automatic imports keep the existing protection for departed/ticketed/shipped trips.
  if current_setting('app.vexere_authoritative_sync', true) = 'on' then
    return new;
  end if;
  if new.departed_at is not null
     or exists (
       select 1 from public.seat_inventory si
       where si.tenant_id = new.tenant_id and si.trip_id = new.id
         and si.status in ('giu', 'dat', 'da_tt', 'cho_xep')
     )
     or exists (
       select 1 from public.shipments sh
       where sh.tenant_id = new.tenant_id and sh.trip_id = new.id
     ) then
    raise exception 'Auto-apply bị chặn: chuyến đã xuất bến hoặc có vé/phiếu gửi: %', new.id
      using errcode = '23514';
  end if;
  return new;
end;
$;
revoke execute on function app.guard_vexere_auto_assignment() from public, anon, authenticated;

-- Keep seat-layout validation inclusive of tickets awaiting seat assignment.
create or replace function app.check_trip_type_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type uuid;
begin
  if new.vehicle_id is distinct from old.vehicle_id and new.vehicle_id is not null then
    select vehicle_type_id into v_type
    from public.vehicles
    where id = new.vehicle_id and tenant_id = new.tenant_id;

    -- Validate every live ticket seat even when the previous trip has no vehicle_type_id.
    -- A missing/unknown layout on the new vehicle cannot prove compatibility, so fail closed.
    if exists (
      select 1
      from public.seat_inventory s
      where s.tenant_id = new.tenant_id
        and s.trip_id = new.id
        and s.status in ('giu', 'dat', 'da_tt', 'cho_xep')
        and not exists (
          select 1 from public.vehicle_type_seats v
          where v.tenant_id = s.tenant_id
            and v.vehicle_type_id = v_type
            and upper(trim(v.label)) = upper(trim(s.seat_label))
        )
    ) then
      raise exception 'Xe mới không có đủ ghế tương thích; giữ nguyên xe hiện tại để bảo toàn vé/ghế' using errcode = '23514';
    end if;
    new.vehicle_type_id := v_type;
  end if;
  return new;
end;
$$;


-- Restore the transaction-local auto-apply flag after the nested RPC. This keeps
-- callers/tests from inheriting a privileged context after the Vexere operation ends.
create or replace function public.import_schedule_atomic_auto(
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
security invoker
set search_path = ''
as $vexere_auto$
declare
  v_result jsonb;
  v_previous_auto_context text := current_setting('app.vexere_auto_apply', true);
begin
  perform set_config('app.vexere_auto_apply', 'on', true);
  v_result := public.import_schedule_atomic_full(
    p_rows, p_src, p_scope, p_reopen_ids, p_cancel_ids, p_cancel_reason,
    p_new_routes, p_new_vehicles, p_new_staff, p_new_trips
  );
  perform set_config('app.vexere_auto_apply', coalesce(v_previous_auto_context, 'off'), true);
  return v_result;
end;
$vexere_auto$;

-- Preserve crew assignment history during Vexere imports. The legacy import_schedule
-- deletes/recreates crew rows through assign_trip; this replacement uses active=false
-- for superseded assignments and inserts new active rows, retaining historical records.
create or replace function public.import_schedule(
  p_rows jsonb,
  p_src text,
  p_scope uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $vexere_import$
declare
  v_tid uuid := app.current_tenant_id();
  v_ids uuid[];
  v_out jsonb := '[]'::jsonb;
  x record;
  v_old record;
  v_t record;
  v_res jsonb;
  v_scope uuid[];
  v_driver2 uuid;
  v_assistant uuid;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền xếp xe' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Dữ liệu không hợp lệ' using errcode = '22023';
  end if;
  select array_agg((e ->> 'trip_id')::uuid) into v_ids from jsonb_array_elements(p_rows) e;
  if coalesce(cardinality(v_ids), 0) <>
     (select count(distinct nullif(e ->> 'trip_id', '')::uuid) from jsonb_array_elements(p_rows) e) then
    raise exception 'Danh sách chuyến nhập bị thiếu hoặc trùng trip_id' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.trip_crew c
    where c.tenant_id = v_tid and c.trip_id = any(coalesce(v_ids, '{}'::uuid[])) and c.active
    group by c.trip_id, c.role
    having count(*) > 1
  ) then
    raise exception 'Chuyến có nhiều phân công đang hoạt động cho cùng vai trò; cần đối soát trước khi đồng bộ' using errcode = '23514';
  end if;
  if p_scope is null then
    select coalesce(array_agg(distinct t.route_id), '{}'::uuid[]) into v_scope
    from public.trips t
    where t.tenant_id = v_tid and t.id = any(coalesce(v_ids, '{}'::uuid[]));
  else
    v_scope := p_scope;
  end if;
  if exists (
    select 1 from unnest(v_ids) i
    where not exists (
      select 1 from public.trips t
      where t.tenant_id = v_tid and t.id = i and t.status = 'mo'
    )
  ) then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;

  perform set_config('app.nhap_lich', 'on', true);
  create temp table if not exists nhap_lich_cu (
    trip_id uuid, vehicle_id uuid, d1 uuid, d2 uuid, px uuid
  ) on commit drop;
  delete from nhap_lich_cu where true;
  insert into nhap_lich_cu
  select t.id, t.vehicle_id,
    (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_1' and c.active limit 1),
    (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_2' and c.active limit 1),
    (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'phu_xe' and c.active limit 1)
  from public.trips t where t.tenant_id = v_tid and t.id = any(v_ids);

  update public.trips set vehicle_id = null
  where tenant_id = v_tid and id = any(v_ids) and vehicle_id is not null;

  if current_setting('app.vexere_authoritative_sync', true) is distinct from 'on' then
    delete from public.trip_crew
    where tenant_id = v_tid and trip_id = any(v_ids) and role = 'lai_xe_1';
  end if;

  for x in
    select
      (e ->> 'trip_id')::uuid as trip_id,
      nullif(e ->> 'vehicle_id', '')::uuid as vehicle_id,
      nullif(e ->> 'driver1', '')::uuid as driver1,
      nullif(e ->> 'depart_at', '')::timestamptz as depart_at,
      nullif(e ->> 'arrive_at', '')::timestamptz as arrive_at
    from jsonb_array_elements(p_rows) e
  loop
    select * into v_old from nhap_lich_cu where trip_id = x.trip_id;
    begin
      if x.depart_at is not null and x.arrive_at is not null then
        update public.trips
        set depart_at = x.depart_at, arrive_at = x.arrive_at
        where tenant_id = v_tid and id = x.trip_id;

        if current_setting('app.vexere_authoritative_sync', true) = 'on' then
          update public.trip_crew
          set during = tstzrange(x.depart_at, x.arrive_at, '[)')
          where tenant_id = v_tid and trip_id = x.trip_id and active;
        else
          update public.trip_crew
          set during = tstzrange(x.depart_at, x.arrive_at, '[)')
          where tenant_id = v_tid and trip_id = x.trip_id;
        end if;
      end if;

      if v_scope is not null
         and current_setting('app.vexere_authoritative_sync', true) is distinct from 'on' then
        select * into v_t from public.trips where tenant_id = v_tid and id = x.trip_id;
        if x.vehicle_id is not null then
          update public.trips set vehicle_id = null
          where tenant_id = v_tid and status = 'mo' and departed_at is null
            and vehicle_id = x.vehicle_id and id <> all(v_ids)
            and route_id = any(v_scope)
            and tstzrange(depart_at, arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
        if x.driver1 is not null then
          delete from public.trip_crew c using public.trips t
          where c.tenant_id = v_tid and c.role = 'lai_xe_1' and c.staff_id = x.driver1
            and t.tenant_id = c.tenant_id and t.id = c.trip_id
            and t.status = 'mo' and t.departed_at is null and t.id <> all(v_ids)
            and t.route_id = any(v_scope)
            and tstzrange(t.depart_at, t.arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
      end if;

      if current_setting('app.vexere_authoritative_sync', true) = 'on' then
        -- Vexere owns driver1. Retain secondary crew unless they duplicate the
        -- source driver or another retained role; retire only conflicting roles.
        v_driver2 := case
          when x.driver1 is null or x.driver1 = v_old.d2 then null
          else v_old.d2
        end;
        v_assistant := case
          when x.driver1 = v_old.px or v_driver2 = v_old.px then null
          else v_old.px
        end;
        if x.vehicle_id is not null and not exists (
          select 1 from public.vehicles v
          where v.id = x.vehicle_id and v.tenant_id = v_tid
        ) then
          raise exception 'Không tìm thấy xe trong nhà xe này' using errcode = 'P0002';
        end if;
        update public.trips
        set vehicle_id = x.vehicle_id,
            assign_note = left(format('Đồng bộ nguồn %s · snapshot:%s', coalesce(nullif(trim(p_src), ''), 'Vexere'), left(coalesce(current_setting('app.vexere_snapshot_fingerprint', true), 'unknown'), 12)), 500),
            updated_at = now()
        where tenant_id = v_tid and id = x.trip_id;

        -- Retire only changed active crew rows; never DELETE historical assignments.
        update public.trip_crew c
        set active = false
        where c.tenant_id = v_tid and c.trip_id = x.trip_id and c.active
          and (
            (c.role = 'lai_xe_1' and c.staff_id is distinct from x.driver1)
            or (c.role = 'lai_xe_2' and c.staff_id is distinct from v_driver2)
            or (c.role = 'phu_xe' and c.staff_id is distinct from v_assistant)
          );

        insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
        select v_tid, x.trip_id, a.role, a.staff_id,
          tstzrange(coalesce(x.depart_at, t.depart_at), coalesce(x.arrive_at, t.arrive_at), '[)'), true
        from public.trips t
        cross join (values
          ('lai_xe_1'::text, x.driver1),
          ('lai_xe_2'::text, v_driver2),
          ('phu_xe'::text, v_assistant)
        ) as a(role, staff_id)
        where t.tenant_id = v_tid and t.id = x.trip_id and a.staff_id is not null
          and not exists (
            select 1 from public.trip_crew active_crew
            where active_crew.tenant_id = v_tid and active_crew.trip_id = x.trip_id
              and active_crew.role = a.role and active_crew.staff_id = a.staff_id
              and active_crew.active
          );

        v_res := jsonb_build_object('saved', true, 'warnings', '[]'::jsonb);
      else
        v_res := public.assign_trip(
          x.trip_id, x.vehicle_id, x.driver1,
          case when x.driver1 is null then null else v_old.d2 end,
          v_old.px, null
        );
        if not coalesce((v_res ->> 'saved')::boolean, false) then
          v_res := public.assign_trip(
            x.trip_id, x.vehicle_id, x.driver1,
            case when x.driver1 is null then null else v_old.d2 end,
            v_old.px,
            left(format('Nhập từ %s: %s',
              coalesce(nullif(trim(p_src), ''), 'lịch dán'),
              (select string_agg(w, '; ') from jsonb_array_elements_text(v_res -> 'warnings') w)
            ), 500)
          );
        end if;
      end if;

      if not coalesce((v_res ->> 'saved')::boolean, false) then
        raise exception '%', coalesce(nullif(v_res ->> 'error', ''), 'Không thể lưu phân công xe/lái');
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'trip_id', x.trip_id, 'ok', true, 'warnings', v_res -> 'warnings'
      ));
    exception when others then
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'trip_id', x.trip_id, 'ok', false,
        'error', case when sqlerrm ~ 'no_overlap|chồng giờ'
          then 'xe hoặc lái xe trùng giờ với chuyến khác' else sqlerrm end
      ));
      begin
        update public.trips set vehicle_id = v_old.vehicle_id
        where tenant_id = v_tid and id = x.trip_id;
        if current_setting('app.vexere_authoritative_sync', true) is distinct from 'on' then
          insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during)
          select v_tid, t.id, 'lai_xe_1', v_old.d1, tstzrange(t.depart_at, t.arrive_at, '[)')
          from public.trips t
          where v_old.d1 is not null and t.tenant_id = v_tid and t.id = x.trip_id;
        end if;
      exception when others then
        null;
      end;
    end;
  end loop;
  perform set_config('app.nhap_lich', 'off', true);
  return v_out;
end;
$vexere_import$;

-- Vexere is the authoritative schedule source. Only this trusted transaction-local
-- context bypasses overlap rejection; ordinary/manual assignment keeps the guard.
create or replace function app.vexere_import_assignment_conflict_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $vexere_guard$
declare
  v_conflict_trip_id uuid;
  v_conflict_route_name text;
  v_conflict_depart_at timestamptz;
  v_conflict_arrive_at timestamptz;
begin
  if current_setting('app.nhap_lich', true) is distinct from 'on' then
    return new;
  end if;
  if current_setting('app.vexere_authoritative_sync', true) = 'on' then
    return new;
  end if;

  if tg_table_name = 'trips' then
    if new.vehicle_id is not null then
      select t.id, coalesce(r.name, '(không rõ tuyến)'), t.depart_at, t.arrive_at
        into v_conflict_trip_id, v_conflict_route_name, v_conflict_depart_at, v_conflict_arrive_at
      from public.trips t
      left join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
      where t.tenant_id = new.tenant_id
        and t.id <> new.id
        and t.status = 'mo'
        and t.departed_at is null
        and t.vehicle_id = new.vehicle_id
        and tstzrange(t.depart_at, t.arrive_at, '[)')
            && tstzrange(new.depart_at, new.arrive_at, '[)')
      order by t.depart_at, t.id
      limit 1;

      if found then
        raise exception 'Xe bị trùng giờ với chuyến % (%): %–%',
          v_conflict_trip_id, v_conflict_route_name,
          to_char(v_conflict_depart_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI'),
          to_char(v_conflict_arrive_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI')
          using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'trip_crew' then
    if new.active and new.role = 'lai_xe_1' and new.staff_id is not null and new.during is not null then
      select c.trip_id, coalesce(r.name, '(không rõ tuyến)'), t.depart_at, t.arrive_at
        into v_conflict_trip_id, v_conflict_route_name, v_conflict_depart_at, v_conflict_arrive_at
      from public.trip_crew c
      join public.trips t on t.tenant_id = c.tenant_id and t.id = c.trip_id
      left join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
      where c.tenant_id = new.tenant_id
        and c.trip_id <> new.trip_id
        and c.staff_id = new.staff_id
        and c.role = 'lai_xe_1'
        and c.active
        and c.during && new.during
      order by t.depart_at, c.trip_id
      limit 1;

      if found then
        raise exception 'Lái xe bị trùng giờ với chuyến % (%): %–%',
          v_conflict_trip_id, v_conflict_route_name,
          to_char(v_conflict_depart_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI'),
          to_char(v_conflict_arrive_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI')
          using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  return new;
end;
$vexere_guard$;

revoke execute on function app.vexere_import_assignment_conflict_guard() from public, anon, authenticated;

-- Conflicts are warnings, not reasons to keep a stale schedule. They are returned
-- alongside each successful Vexere assignment so the operator can resolve them.
create or replace function app.vexere_assignment_warnings(p_rows jsonb, p_tid uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $vexere_warnings$
  select coalesce(jsonb_agg(jsonb_build_object('trip_id', q.trip_id, 'warnings', q.warnings)), '[]'::jsonb)
  from (
    select t.id as trip_id,
      jsonb_agg(to_jsonb(c.message)) filter (where c.message is not null) as warnings
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) e(trip_id uuid, cancel_after_assignment boolean)
    join public.trips t on t.id = e.trip_id and t.tenant_id = p_tid
    left join lateral (
      select format('Xe %s trùng giờ với chuyến %s', coalesce((select v.plate from public.vehicles v where v.tenant_id = t.tenant_id and v.id = t.vehicle_id), t.vehicle_id::text), other.id) as message
      from public.trips other
      where t.vehicle_id is not null
        and other.tenant_id = t.tenant_id and other.id <> t.id
        and other.status = 'mo'
        and other.vehicle_id = t.vehicle_id
        and tstzrange(other.depart_at, other.arrive_at, '[)') && tstzrange(t.depart_at, t.arrive_at, '[)')
      union all
      select format('Lái xe %s trùng giờ với chuyến %s', coalesce((select sm.full_name from public.staff_members sm where sm.tenant_id = mine.tenant_id and sm.id = mine.staff_id), mine.staff_id::text), other.trip_id) as message
      from public.trip_crew mine
      join public.trip_crew other
        on other.tenant_id = mine.tenant_id and other.trip_id <> mine.trip_id
       and other.staff_id = mine.staff_id and other.role = 'lai_xe_1'
       and other.active and other.during && mine.during
      where mine.tenant_id = t.tenant_id and mine.trip_id = t.id
        and mine.role = 'lai_xe_1' and mine.active
    ) c on true
    where not coalesce(e.cancel_after_assignment, false)
    group by t.id
    having count(c.message) > 0
  ) q;
$vexere_warnings$;
revoke execute on function app.vexere_assignment_warnings(jsonb, uuid) from public, anon, authenticated;


create or replace function public.sync_vexere_day(
  p_service_date date,
  p_reopen_ids uuid[] default '{}'::uuid[],
  p_adds jsonb default '[]'::jsonb,
  p_rows jsonb default '[]'::jsonb,
  p_cancel_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_reopen uuid[] := coalesce(p_reopen_ids, '{}'::uuid[]);
  v_cancel uuid[] := coalesce(p_cancel_ids, '{}'::uuid[]);
  v_adds jsonb := coalesce(p_adds, '[]'::jsonb);
  v_rows jsonb := coalesce(p_rows, '[]'::jsonb);
  v_all_rows jsonb;
  v_new_rows jsonb := '[]'::jsonb;
  v_created uuid[] := '{}'::uuid[];
  v_assignment_result jsonb := '[]'::jsonb;
  v_errors text;
  v_warnings jsonb;
  x record;
  v_trip_id uuid;
  v_unlock_ids uuid[] := '{}'::uuid[];
  v_was_locked boolean;
  v_previous_vexere_context text := current_setting('app.vexere_authoritative_sync', true);
  v_previous_snapshot_fingerprint text := current_setting('app.vexere_snapshot_fingerprint', true);
  v_snapshot_fingerprint text;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền đồng bộ lịch' using errcode = '42501';
  end if;
  if p_service_date is null then
    raise exception 'Thiếu ngày cần đồng bộ' using errcode = '22023';
  end if;
  if jsonb_typeof(v_adds) is distinct from 'array' or jsonb_typeof(v_rows) is distinct from 'array' then
    raise exception 'Dữ liệu đồng bộ phải là mảng JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(v_adds) > 500 or jsonb_array_length(v_rows) > 500
     or cardinality(v_reopen) > 500 or cardinality(v_cancel) > 500 then
    raise exception 'Dữ liệu đồng bộ vượt quá 500 chuyến' using errcode = '22023';
  end if;

  -- Serialize mọi lượt đồng bộ cùng tenant/ngày, kể cả khi ngày chưa có dòng trips.
  -- Khóa advisory transaction được giữ đến COMMIT/ROLLBACK và lấy trước row lock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_tid::text || ':' || p_service_date::text, 0)
  );

  -- Payload tạo chuyến phải có khóa hợp lệ và duy nhất ngay trong chính request.
  if exists (
    select 1
    from jsonb_to_recordset(v_adds) as a(
      route_id uuid, direction text, depart_time text,
      vehicle_id uuid, driver1 uuid, note text
    )
    where a.route_id is null
       or a.direction not in ('di', 've')
       or nullif(trim(a.depart_time), '') is null
  ) then
    raise exception 'Payload chuyến mới thiếu tuyến/chiều/giờ hợp lệ' using errcode = '22023';
  end if;

  -- Cast sang time để PostgreSQL xác thực định dạng giờ; lỗi cast sẽ rollback RPC.
  if exists (
    select 1
    from jsonb_to_recordset(v_adds) as a(route_id uuid, direction text, depart_time text)
    group by a.route_id, a.direction, a.depart_time::time
    having count(*) > 1
  ) then
    raise exception 'Payload có chuyến mới trùng tuyến/chiều/ngày/giờ' using errcode = '22023';
  end if;

  -- Sau khi đã lấy advisory lock, đối chiếu lại DB hiện tại thay vì tin snapshot client cũ.
  -- Nếu request thứ hai chờ request thứ nhất, nó sẽ thấy chuyến vừa được tạo và dừng an toàn.
  if exists (
    select 1
    from jsonb_to_recordset(v_adds) as a(route_id uuid, direction text, depart_time text)
    join public.trips t
      on t.tenant_id = v_tid
     and t.service_date = p_service_date
     and t.route_id = a.route_id
     and t.direction = a.direction
     and (t.depart_at at time zone 'Asia/Ho_Chi_Minh')::time = a.depart_time::time
  ) then
    raise exception 'Chuyến mới trong snapshot đã tồn tại trong TMS sau khi khóa đồng bộ; tải lại lịch và đối chiếu trước khi thử lại' using errcode = '23505';
  end if;

  -- Không cho lặp ID hoặc vừa mở lại vừa hủy cùng một chuyến.
  if cardinality(v_reopen) <> (select count(distinct r.id) from unnest(v_reopen) as r(id))
     or cardinality(v_cancel) <> (select count(distinct c.id) from unnest(v_cancel) as c(id))
     or v_reopen && v_cancel then
    raise exception 'Danh sách chuyến bị trùng hoặc xung đột' using errcode = '22023';
  end if;

  -- Xác minh mọi chuyến mở lại thuộc đúng ngày/tenant và đang ở trạng thái hủy.
  if exists (
    select 1 from unnest(v_reopen) id
    where not exists (
      select 1 from public.trips t
      where t.id = id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'huy'
    )
  ) then
    raise exception 'Có chuyến mở lại không thuộc ngày yêu cầu hoặc không ở trạng thái đã hủy' using errcode = 'P0002';
  end if;

  -- Xác minh chuyến cần hủy: đúng tenant/ngày và đang mở; giữ nguyên lịch sử xuất bến.
  if exists (
    select 1 from unnest(v_cancel) id
    where not exists (
      select 1 from public.trips t
      where t.id = id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'mo'
    )
  ) then
    raise exception 'Có chuyến cần hủy không hợp lệ, khác ngày hoặc đã hủy' using errcode = '22023';
  end if;

  -- Các dòng xếp xe/lái hiện hữu phải thuộc đúng ngày và là chuyến đang mở,
  -- hoặc là chuyến sẽ được mở lại trong transaction này.
  if exists (
    select 1
    from jsonb_array_elements(v_rows) e
    where nullif(e ->> 'trip_id', '') is null
       or not exists (
         select 1 from public.trips t
         where t.id = (e ->> 'trip_id')::uuid
           and t.tenant_id = v_tid and t.service_date = p_service_date
           and (t.status = 'mo' or t.id = any(v_reopen) or t.id = any(v_cancel))
       )
  ) then
    raise exception 'Dòng xếp xe/lái chứa chuyến không thuộc đúng ngày hoặc không hợp lệ' using errcode = 'P0002';
  end if;

  if (select count(*) from jsonb_array_elements(v_rows))
     <> (select count(distinct ((e ->> 'trip_id')::uuid)) from jsonb_array_elements(v_rows) e) then
    raise exception 'Danh sách xếp xe/lái có trip_id trùng' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_rows) e
    where (e ->> 'trip_id')::uuid = any(v_cancel)
      and coalesce((e ->> 'cancel_after_assignment')::boolean, false) is not true
  ) or exists (
    select 1 from jsonb_array_elements(v_rows) e
    where coalesce((e ->> 'cancel_after_assignment')::boolean, false) is true
      and not ((e ->> 'trip_id')::uuid = any(v_cancel))
  ) then
    raise exception 'Dòng vừa cập nhật lịch vừa Hủy phải có cờ cancel_after_assignment hợp lệ' using errcode = '22023';
  end if;
  -- Stable fingerprint for this exact tenant/day snapshot; audit rows record its prefix.
  v_snapshot_fingerprint := md5(
    p_service_date::text || '|' || v_adds::text || '|' || v_rows::text ||
    '|' || v_reopen::text || '|' || v_cancel::text
  );
  perform set_config('app.vexere_snapshot_fingerprint', v_snapshot_fingerprint, true);

  -- Mở lại chuyến trong cùng transaction; lỗi ở bất kỳ chuyến nào sẽ rollback toàn bộ.
  foreach v_trip_id in array v_reopen loop
    select (t.departed_at is not null and t.edit_unlocked_at is null)
      into v_was_locked
    from public.trips t
    where t.id = v_trip_id and t.tenant_id = v_tid
      and t.service_date = p_service_date and t.status = 'huy'
    for update;
    if not found then
      raise exception 'Không tìm thấy chuyến đã hủy để mở lại: %', v_trip_id using errcode = 'P0002';
    end if;
    if v_was_locked then
      update public.trips
      set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
      where tenant_id = v_tid and id = v_trip_id;
    end if;
    -- Preserve crew history: retire old active assignments rather than DELETE rows.
    update public.trips
    set status = 'mo', cancel_reason = null, vehicle_id = null
    where tenant_id = v_tid and id = v_trip_id and status = 'huy';
    update public.trip_crew
    set active = false
    where tenant_id = v_tid and trip_id = v_trip_id and active;
    if v_was_locked then
      update public.trips
      set edit_unlocked_at = null, edit_unlocked_by = null
      where tenant_id = v_tid and id = v_trip_id;
    end if;
  end loop;

  -- Tạo chuyến mới và gom phân công xe/lái vào cùng lô import_schedule.
  for x in
    select *
    from jsonb_to_recordset(v_adds) as a(
      route_id uuid,
      direction text,
      depart_time text,
      vehicle_id uuid,
      driver1 uuid,
      note text
    )
  loop
    v_trip_id := public.add_extra_trip(
      x.route_id, x.direction, p_service_date, x.depart_time::time, x.note
    );
    update public.trips
    set assign_note = left(format('Đồng bộ nguồn Vexere · snapshot:%s', left(v_snapshot_fingerprint, 12)), 500)
    where tenant_id = v_tid and id = v_trip_id;
    v_created := array_append(v_created, v_trip_id);
    if x.vehicle_id is not null or x.driver1 is not null then
      v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
        'trip_id', v_trip_id,
        'vehicle_id', x.vehicle_id,
        'driver1', x.driver1
      ));
    end if;
  end loop;

  v_all_rows := v_rows || v_new_rows;

  -- Serialize ticket/shipment writes against schedule changes and temporarily unlock
  -- departed trips only inside this transaction. The original lock is restored below.
  perform t.id
  from public.trips t
  where t.tenant_id = v_tid
    and (
      t.id = any(v_cancel)
      or exists (
        select 1 from jsonb_array_elements(v_all_rows) e
        where nullif(e ->> 'trip_id', '')::uuid = t.id
      )
    )
  order by t.id
  for update;

  select coalesce(array_agg(distinct t.id), '{}'::uuid[])
    into v_unlock_ids
  from public.trips t
  where t.tenant_id = v_tid
    and t.departed_at is not null
    and t.edit_unlocked_at is null
    and (
      t.id = any(v_cancel)
      or exists (
        select 1 from jsonb_array_elements(v_all_rows) e
        where nullif(e ->> 'trip_id', '')::uuid = t.id
      )
    );

  update public.trips
  set edit_unlocked_at = now(), edit_unlocked_by = auth.uid()
  where tenant_id = v_tid and id = any(v_unlock_ids);

  -- import_schedule có cơ chế bắt lỗi từng dòng và trả ok=false.
  -- Bắt buộc kiểm tra kết quả rồi raise exception để rollback cả những dòng đã ghi trước đó.
  if jsonb_array_length(v_all_rows) > 0 then
    perform set_config('app.vexere_authoritative_sync', 'on', true);
    v_assignment_result := public.import_schedule(v_all_rows, 'Tab Vexere', '{}'::uuid[]);
    if v_assignment_result is null or jsonb_typeof(v_assignment_result) is distinct from 'array' then
      raise exception 'RPC nhập phân công trả về dữ liệu không hợp lệ; rollback toàn bộ ngày' using errcode = '23514';
    end if;
    select string_agg(
      coalesce(e ->> 'error', 'lỗi không xác định') || ' (trip_id=' || coalesce(e ->> 'trip_id', '?') || ')',
      '; '
    )
    into v_errors
    from jsonb_array_elements(v_assignment_result) e
    where coalesce((e ->> 'ok')::boolean, false) is not true;

    if v_errors is not null then
      raise exception 'Xếp xe/lái thất bại; rollback toàn bộ ngày: %', v_errors using errcode = '23514';
    end if;

    if jsonb_array_length(v_assignment_result) <> jsonb_array_length(v_all_rows) then
      raise exception 'Kết quả xếp xe/lái không đủ số dòng; rollback toàn bộ ngày' using errcode = '23514';
    end if;
    v_warnings := app.vexere_assignment_warnings(v_all_rows, v_tid);
    select coalesce(jsonb_agg(
      case when w.warnings is not null
        then jsonb_set(r, '{warnings}', coalesce(r -> 'warnings', '[]'::jsonb) || w.warnings, true)
        else r end
    ), '[]'::jsonb)
    into v_assignment_result
    from jsonb_array_elements(v_assignment_result) r
    left join lateral (
      select e -> 'warnings' as warnings
      from jsonb_array_elements(v_warnings) e
      where e ->> 'trip_id' = r ->> 'trip_id'
      limit 1
    ) w on true;
  end if;

  -- Hủy mềm theo Vexere nhưng giữ nguyên vé, ghế, thanh toán, phiếu gửi và lịch sử.
  if cardinality(v_cancel) > 0 and not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều chỉnh lịch chuyến theo Vexere' using errcode = '42501';
  end if;
  foreach v_trip_id in array v_cancel loop
    if not exists (
      select 1 from public.trips t
      where t.id = v_trip_id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'mo'
    ) then
      raise exception 'Có chuyến cần hủy không hợp lệ, khác ngày hoặc đã hủy: %', v_trip_id using errcode = '22023';
    end if;
    update public.trips
    set status = 'huy',
        cancel_reason = left(format('Vexere xác nhận hủy chuyến · snapshot:%s', left(coalesce(current_setting('app.vexere_snapshot_fingerprint', true), 'unknown'), 12)), 500)
    where id = v_trip_id and tenant_id = v_tid and status = 'mo';
    update public.trip_crew
    set active = false
    where tenant_id = v_tid and trip_id = v_trip_id;
  end loop;

  update public.trips
  set edit_unlocked_at = null, edit_unlocked_by = null
  where tenant_id = v_tid and id = any(v_unlock_ids)
    and departed_at is not null;

  perform set_config('app.vexere_authoritative_sync', coalesce(v_previous_vexere_context, 'off'), true);
  perform set_config('app.vexere_snapshot_fingerprint', coalesce(v_previous_snapshot_fingerprint, ''), true);

  return jsonb_build_object(
    'service_date', p_service_date,
    'created_trip_ids', to_jsonb(v_created),
    'reopened_trip_ids', to_jsonb(v_reopen),
    'cancelled_trip_ids', to_jsonb(v_cancel),
    'assignment_results', v_assignment_result,
    'atomic', true
  );
end;
$$;

revoke execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) to authenticated;
