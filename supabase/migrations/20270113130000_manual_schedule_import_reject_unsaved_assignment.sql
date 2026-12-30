-- =====================================================================
-- Sửa: gỡ xe / lái trùng giờ KHÔNG được đụng chuyến đã xuất bến.
-- Bản 20261209000000 gỡ xe và lái của chuyến 10:00 đã chạy (30afc247…) khi có chuyến khác cùng xe trong tuyến đã đọc.
-- Chuyến đã xuất bến là lịch sử: chỉ đổi giờ / xe / lái khi nằm trong lô nhập (đúng theo Vexere), không bị gỡ ngầm.
-- Thay hàm import_schedule (cùng chữ ký, không đổi bảng).
-- =====================================================================

-- 2) Nhập lịch có đổi giờ và gỡ xe / lái chồng giờ trong tuyến đã đọc
/** p_rows: [{trip_id, vehicle_id, driver1, depart_at?, arrive_at?}] → [{trip_id, ok, warnings | error}]
    p_scope: id tuyến đã đọc trên Vexere (NULL = tự suy ra từ lô; [] = không dọn phân công ngoài lô) */
-- Keep the scoped implementation's nullable default. Remove the competing legacy
-- two-argument overload so PostgreSQL resolves two-argument calls through this
-- function's defaulted third argument without overload ambiguity.
drop function if exists public.import_schedule(jsonb, text);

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
  update public.trip_crew c set active = false
   where c.tenant_id = v_tid and c.trip_id = any(v_ids)
     and c.role = 'lai_xe_1' and c.active
     and not exists (
       select 1 from jsonb_array_elements(p_rows) e
       where (e ->> 'trip_id')::uuid = c.trip_id
         and nullif(e ->> 'driver1', '')::uuid = c.staff_id
     );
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
        -- Restore every pre-import active role. The current schema uses a
        -- partial unique index for active crew, so do not use the old three-column
        -- ON CONFLICT target (it no longer matches a full unique constraint).
        update public.trip_crew
           set active = false
         where tenant_id = v_tid and trip_id = x.trip_id and active;

        if v_old.d1 is not null then
          update public.trip_crew
             set staff_id = v_old.d1, during = tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), active = true
           where ctid = (
             select ctid from public.trip_crew
              where tenant_id = v_tid and trip_id = x.trip_id and role = 'lai_xe_1'
              limit 1
           );
          if not found then
            insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
            values (v_tid, x.trip_id, 'lai_xe_1', v_old.d1, tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true);
          end if;
        end if;
        if v_old.d2 is not null then
          update public.trip_crew
             set staff_id = v_old.d2, during = tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), active = true
           where ctid = (
             select ctid from public.trip_crew
              where tenant_id = v_tid and trip_id = x.trip_id and role = 'lai_xe_2'
              limit 1
           );
          if not found then
            insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
            values (v_tid, x.trip_id, 'lai_xe_2', v_old.d2, tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true);
          end if;
        end if;
        if v_old.px is not null then
          update public.trip_crew
             set staff_id = v_old.px, during = tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), active = true
           where ctid = (
             select ctid from public.trip_crew
              where tenant_id = v_tid and trip_id = x.trip_id and role = 'phu_xe'
              limit 1
           );
          if not found then
            insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
            values (v_tid, x.trip_id, 'phu_xe', v_old.px, tstzrange(v_old.depart_at, v_old.arrive_at, '[)'), true);
          end if;
        end if;
      end;
    end;
  end loop;
  perform set_config('app.nhap_lich', 'off', true);
  return v_out;
end;
$$;
revoke execute on function public.import_schedule(jsonb, text, uuid[]) from public, anon, authenticated;
grant execute on function public.import_schedule(jsonb, text, uuid[]) to authenticated;

