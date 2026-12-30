-- Prevent temporary whole-batch driver release from polluting durable crew history.
-- A failed source row restores its prior driver and must not appear as a real removal.
create or replace function app.archive_trip_crew_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $archive$
begin
  -- Batch release is only a temporary staging step for assignment swaps.
  -- Do not write it as a real removal; import_schedule records history only
  -- after the individual source row succeeds.
  if current_setting('app.nhap_lich_batch_release', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.active then
      insert into public.trip_crew_history
        (tenant_id, trip_id, role, staff_id, during, was_active, recorded_by, change_source)
      values
        (old.tenant_id, old.trip_id, old.role, old.staff_id, old.during, old.active,
         auth.uid(), case when current_setting('app.vexere_auto_apply', true) = 'on' then 'vexere' when current_setting('app.nhap_lich', true) = 'on' then 'schedule_import' else 'dispatch' end);
    end if;
    return old;
  end if;

  if old.active and (
    not new.active
    or new.staff_id is distinct from old.staff_id
    or new.during is distinct from old.during
  ) then
    insert into public.trip_crew_history
      (tenant_id, trip_id, role, staff_id, during, was_active, recorded_by, change_source)
    values
      (old.tenant_id, old.trip_id, old.role, old.staff_id, old.during, old.active,
       auth.uid(), case when current_setting('app.vexere_auto_apply', true) = 'on' then 'vexere' when current_setting('app.nhap_lich', true) = 'on' then 'schedule_import' else 'dispatch' end);
  end if;
  return new;
end;
$archive$;

revoke all on function app.archive_trip_crew_assignment() from public, anon, authenticated;

create or replace function public.import_schedule(p_rows jsonb, p_src text, p_scope uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_ids uuid[];
  v_out jsonb := '[]';
  x record;
  v_old record;
  v_t record;
  v_res jsonb;
  v_scope uuid[];
  v_source_vexere boolean := lower(coalesce(p_src, '')) like '%vexere%';
begin
  if v_tid is null or not app.can_issue_order() then raise exception 'Không có quyền xếp xe' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Dữ liệu không hợp lệ' using errcode = '22023'; end if;
  select array_agg((e ->> 'trip_id')::uuid) into v_ids from jsonb_array_elements(p_rows) e;
  -- A NULL scope means infer only the routes represented by this import batch.
  -- An explicit empty array intentionally disables cleanup outside the batch.
  if p_scope is null then
    -- NULL (legacy two-argument RPC) infers routes represented by this batch.
    -- An explicit empty array means no out-of-batch cleanup (tab sync contract).
    select coalesce(array_agg(distinct t.route_id), '{}'::uuid[]) into v_scope
    from public.trips t where t.tenant_id = v_tid and t.id = any(coalesce(v_ids, '{}'::uuid[]));
  else
    v_scope := p_scope;
  end if;
  if exists (select 1 from unnest(v_ids) i where not exists (select 1 from public.trips t where t.tenant_id = v_tid and t.id = i and t.status = 'mo')) then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
  perform set_config('app.nhap_lich', 'on', true);
  -- giữ lịch cũ để trả lại nếu dòng nào không xếp được
  create temp table if not exists nhap_lich_cu (trip_id uuid, vehicle_id uuid, d1 uuid, d2 uuid, px uuid, depart_at timestamptz, arrive_at timestamptz) on commit drop;
  delete from nhap_lich_cu where true;   -- PostgREST bật safeupdate: DELETE phải có WHERE
  insert into nhap_lich_cu (trip_id, vehicle_id, d1, d2, px, depart_at, arrive_at)
  select t.id, t.vehicle_id,
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_1' and c.active),
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_2' and c.active),
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'phu_xe' and c.active),
         t.depart_at, t.arrive_at
  from public.trips t where t.tenant_id = v_tid and t.id = any(v_ids);
  -- Giải phóng xe của các chuyến trong lô để hoán đổi nguồn không tạo xung đột giả.
  -- Chỉ gỡ lái chính nếu snapshot thực sự thay đổi người lái; không xóa dòng lịch sử.
  update public.trips set vehicle_id = null
   where tenant_id = v_tid and id = any(v_ids) and vehicle_id is not null;
  -- Release primary drivers for the whole batch so source swaps are independent
  -- of row order. Suppress per-row history here; successful rows write one final
  -- old-assignment history record after their own assignment has committed.
  perform set_config('app.nhap_lich_batch_release', 'on', true);
  update public.trip_crew c set active = false
   where c.tenant_id = v_tid and c.trip_id = any(v_ids)
     and c.role = 'lai_xe_1' and c.active
     and not exists (
       select 1 from jsonb_array_elements(p_rows) e
       where (e ->> 'trip_id')::uuid = c.trip_id
         and nullif(e ->> 'driver1', '')::uuid = c.staff_id
     );
  perform set_config('app.nhap_lich_batch_release', 'off', true);
  for x in select (e ->> 'trip_id')::uuid trip_id, nullif(e ->> 'vehicle_id', '')::uuid vehicle_id, nullif(e ->> 'driver1', '')::uuid driver1,
                   nullif(e ->> 'depart_at', '')::timestamptz depart_at, nullif(e ->> 'arrive_at', '')::timestamptz arrive_at
           from jsonb_array_elements(p_rows) e loop
    select * into v_old from nhap_lich_cu where trip_id = x.trip_id;
    begin
      -- đổi giờ theo Vexere (khối này lỗi thì cả dòng được hoàn lại, kể cả giờ)
      if x.depart_at is not null and x.arrive_at is not null then
        update public.trips set depart_at = x.depart_at, arrive_at = x.arrive_at where tenant_id = v_tid and id = x.trip_id;
        update public.trip_crew set during = tstzrange(x.depart_at, x.arrive_at) where tenant_id = v_tid and trip_id = x.trip_id;
      end if;
      -- gỡ xe / lái đang chồng giờ ở chuyến khác cùng tuyến đã đọc (chuyến không nằm trong lô này)
      if v_scope is not null then
        select * into v_t from public.trips where tenant_id = v_tid and id = x.trip_id;
        if x.vehicle_id is not null then
          update public.trips set vehicle_id = null
          where tenant_id = v_tid and status = 'mo' and departed_at is null and vehicle_id = x.vehicle_id and id <> all(v_ids)
            and route_id = any(v_scope)
            and tstzrange(depart_at, arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
        if x.driver1 is not null then
          update public.trip_crew c set active = false
          from public.trips t
          where c.tenant_id = v_tid and c.role = 'lai_xe_1' and c.staff_id = x.driver1 and c.active
            and t.tenant_id = c.tenant_id and t.id = c.trip_id
            and t.status = 'mo' and t.departed_at is null and t.id <> all(v_ids) and t.route_id = any(v_scope)
            and tstzrange(t.depart_at, t.arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
      end if;
      v_res := public.assign_trip(
        x.trip_id, x.vehicle_id, x.driver1,
        case when v_source_vexere or x.driver1 is null then null else v_old.d2 end,
        case when v_source_vexere then null else v_old.px end,
        null
      );
      if not coalesce((v_res ->> 'saved')::boolean, false) then
        v_res := public.assign_trip(
          x.trip_id, x.vehicle_id, x.driver1,
          case when v_source_vexere or x.driver1 is null then null else v_old.d2 end,
          case when v_source_vexere then null else v_old.px end,
          left(format('Nhập từ %s: %s', coalesce(nullif(trim(p_src), ''), 'lịch dán'),
                      (select string_agg(w, '; ') from jsonb_array_elements_text(v_res -> 'warnings') w)), 500)
        );
      end if;
      -- assign_trip may return saved=false without raising. Never convert that
      -- result into ok=true: the atomic wrapper must see the failure and rollback.
      if not coalesce((v_res ->> 'saved')::boolean, false) then
        raise exception '%', coalesce(nullif(v_res ->> 'error', ''), 'Không thể lưu phân công xe/lái');
      end if;
      if v_old.d1 is not null and v_old.d1 is distinct from x.driver1 then
        insert into public.trip_crew_history
          (tenant_id, trip_id, role, staff_id, during, was_active, recorded_by, change_source)
        values
          (v_tid, x.trip_id, 'lai_xe_1', v_old.d1,
           tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true, auth.uid(),
           case when v_source_vexere then 'vexere' else 'schedule_import' end);
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('trip_id', x.trip_id, 'ok', true, 'warnings', v_res -> 'warnings'));
    exception when others then
      v_out := v_out || jsonb_build_array(jsonb_build_object('trip_id', x.trip_id, 'ok', false,
               'error', case when sqlerrm ~ 'no_overlap|chồng giờ' then 'xe hoặc lái xe trùng giờ với chuyến khác' else sqlerrm end));
      -- trả lại lịch cũ của chuyến này (nếu được)
      begin
        update public.trips
           set vehicle_id = v_old.vehicle_id,
               depart_at = v_old.depart_at,
               arrive_at = v_old.arrive_at
         where tenant_id = v_tid and id = x.trip_id;
        -- A failed row must restore the complete pre-import schedule, including
        -- the time range of every still-active crew role, not only the primary driver.
        update public.trip_crew
           set during = tstzrange(v_old.depart_at, v_old.arrive_at, '[)')
         where tenant_id = v_tid and trip_id = x.trip_id and active;
        -- The nested exception block rolls back all assign_trip() writes.
        -- Only the primary role was deactivated before entering the per-row block;
        -- restore the prior active snapshot without cycling every role through
        -- inactive (which would create false history entries).
        insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
        select v_tid, x.trip_id, 'lai_xe_1', v_old.d1,
               tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true
        where v_old.d1 is not null
        on conflict (tenant_id, trip_id, role) do update
          set staff_id = excluded.staff_id, during = excluded.during, active = true;

        insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
        select v_tid, x.trip_id, 'lai_xe_2', v_old.d2,
               tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true
        where v_old.d2 is not null
        on conflict (tenant_id, trip_id, role) do update
          set staff_id = excluded.staff_id, during = excluded.during, active = true;

        insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
        select v_tid, x.trip_id, 'phu_xe', v_old.px,
               tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true
        where v_old.px is not null
        on conflict (tenant_id, trip_id, role) do update
          set staff_id = excluded.staff_id, during = excluded.during, active = true;
      end;
    end;
  end loop;
  perform set_config('app.nhap_lich', 'off', true);
  return v_out;
end;
$$;


revoke execute on function public.import_schedule(jsonb, text, uuid[]) from public, anon, authenticated;
grant execute on function public.import_schedule(jsonb, text, uuid[]) to authenticated;
notify pgrst, 'reload schema';
