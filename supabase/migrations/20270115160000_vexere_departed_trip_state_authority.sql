-- Permit Vexere-authoritative state transitions on departed trips without
-- weakening ordinary/manual dispatch locks. The override is transaction-local
-- and enabled only inside the fully validated Vexere day-sync RPC.
create or replace function app.trip_lock_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Vexere's authenticated source-sync RPC may update status on departed trips.
  -- The flag is transaction-local and is set only after tenant/date/identity validation.
  if current_setting('app.vexere_auto_apply', true) = 'on' then
    return new;
  end if;
  -- nhập lịch: cho đổi xe (và loại xe theo xe) và giờ chạy; tuyến / trạng thái vẫn khóa
  if app.importing_schedule() and new.route_id is not distinct from old.route_id
     and new.status is not distinct from old.status then
    return new;
  end if;
  if old.departed_at is not null and old.edit_unlocked_at is null and new.departed_at is not null
     and (new.vehicle_id is distinct from old.vehicle_id or new.vehicle_type_id is distinct from old.vehicle_type_id
          or new.depart_at is distinct from old.depart_at or new.arrive_at is distinct from old.arrive_at
          or new.status is distinct from old.status or new.route_id is distinct from old.route_id) then
    raise exception 'Chuyến đã xuất bến: không sửa xe / giờ / trạng thái. Cần quản trị mở khóa' using errcode = '42501';
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.sync_vexere_day(p_service_date date, p_reopen_ids uuid[] DEFAULT '{}'::uuid[], p_adds jsonb DEFAULT '[]'::jsonb, p_rows jsonb DEFAULT '[]'::jsonb, p_cancel_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_cancelled_count integer := 0;
  x record;
  v_trip_id uuid;
  v_tz text;
  v_prev_vexere_auto_apply text := current_setting('app.vexere_auto_apply', true);
  v_min integer;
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

  -- Khóa chuyến trước khi kiểm tra trạng thái và vé. Trigger bán/chuyển ghế
  -- cũng khóa chuyến, nên không thể thêm vé theo sơ đồ cũ sau khi đã kiểm tra.
  -- Sắp thứ tự ID để các giao dịch lấy cùng bộ khóa theo thứ tự nhất quán.
  perform 1
  from public.trips t
  where t.tenant_id = v_tid
    and t.service_date = p_service_date
    and (t.id = any(v_reopen) or t.id = any(v_cancel)
         or t.id in (select (e ->> 'trip_id')::uuid from jsonb_array_elements(v_rows) e))
  order by t.id
  for update;

  -- Xác minh mọi chuyến mở lại thuộc đúng ngày/tenant và đang ở trạng thái hủy.
  if exists (
    select 1 from unnest(v_reopen) as r(id)
    where not exists (
      select 1 from public.trips t
      where t.id = r.id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'huy'
    )
  ) then
    raise exception 'Có chuyến mở lại không thuộc ngày yêu cầu hoặc không ở trạng thái đã hủy' using errcode = 'P0002';
  end if;

  -- Xác minh chuyến hủy: đúng tenant/ngày; chuyến đã hủy được xử lý idempotent.
  if exists (
    select 1 from unnest(v_cancel) as c(id)
    where not exists (
      select 1 from public.trips t
      where t.id = c.id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status in ('mo', 'huy')
    )
  ) then
    raise exception 'Có chuyến cần hủy không thuộc ngày yêu cầu hoặc không ở trạng thái nguồn hợp lệ' using errcode = '22023';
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
           and (t.status = 'mo' or t.id = any(v_reopen))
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
  ) then
    raise exception 'Một chuyến không thể vừa xếp xe/lái vừa bị hủy trong cùng lượt đồng bộ' using errcode = '22023';
  end if;
  -- Kiểm tra lại trong DB sau khi đã khóa chuyến: preflight phía client có thể đã cũ.
  -- Khóa các dòng vé liên quan trong lúc đổi xe; trigger chỉ ghi cảnh báo khi sơ đồ ghế không tương thích.

  perform 1
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.status in ('giu', 'dat', 'da_tt')
    and exists (
      select 1
      from jsonb_array_elements(v_rows) e
      join public.trips t on t.id = (e ->> 'trip_id')::uuid
      where t.id = s.trip_id
        and (nullif(e ->> 'vehicle_id', '')::uuid is distinct from t.vehicle_id)
    )
  for update;

  -- app.check_trip_type_change() áp xe vật lý theo Vexere, giữ nguyên sơ đồ ghế/vé và ghi cảnh báo.



  -- Enable the narrowly scoped trip-lock override only after all payload, tenant,
  -- date and exact-trip checks have succeeded. Restore any caller value before return.
  perform pg_catalog.set_config('app.vexere_auto_apply', 'on', true);

  -- Mở lại chuyến trong cùng transaction; lỗi ở bất kỳ chuyến nào sẽ rollback toàn bộ.
  foreach v_trip_id in array v_reopen loop
    update public.trips set status = 'mo', cancel_reason = null, updated_at = now()
     where tenant_id = v_tid and id = v_trip_id and status = 'huy';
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
    -- Vexere is allowed to create its source trip even when the route is
    -- administratively inactive or the caller lacks the manual trip.add grant.
    -- Tenant ownership, route identity, direction, date/time and configured duration
    -- are still validated; this does not create or mutate route master data.
    if not exists (
      select 1 from public.routes r
      where r.id = x.route_id and r.tenant_id = v_tid
    ) then
      raise exception 'Tuyến nguồn Vexere không thuộc nhà xe hiện tại' using errcode = 'P0002';
    end if;
    v_min := app.route_minutes(v_tid, x.route_id);
    if v_min <= 0 then
      raise exception 'Tuyến Vexere chưa có thời lượng cấu hình để tạo giờ đến' using errcode = '22023';
    end if;
    v_tz := app.tenant_tz(v_tid);
    insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, note)
    values (v_tid, x.route_id, x.direction, p_service_date,
      (p_service_date + x.depart_time::time) at time zone v_tz,
      ((p_service_date + x.depart_time::time) at time zone v_tz) + make_interval(mins => v_min),
      coalesce(nullif(trim(x.note), ''), 'Tăng cường'))
    returning id into v_trip_id;
    v_created := array_append(v_created, v_trip_id);
    v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
      'trip_id', v_trip_id,
      'vehicle_id', x.vehicle_id,
      'driver1', x.driver1
    ));
  end loop;

  v_all_rows := v_rows || v_new_rows;

  -- Reset phân công cũ của các chuyến mà snapshot nguồn yêu cầu hủy.
  -- Các vé/ghế/thanh toán/giao dịch không bị đụng tới.
  if cardinality(v_cancel) > 0 then
    update public.trips
       set vehicle_id = null
     where tenant_id = v_tid and id = any(v_cancel) and status in ('mo', 'huy');
    update public.trip_crew
       set active = false
     where tenant_id = v_tid and trip_id = any(v_cancel) and active;
  end if;

  -- Lỗi nghiệp vụ của một dòng được trả riêng; các dòng hợp lệ vẫn được áp dụng.
  -- Chỉ payload sai cấu trúc, sai tenant/ngày/identity hoặc kết quả RPC không toàn vẹn
  -- mới chặn toàn bộ snapshot. Xung đột xe/lái chỉ là cảnh báo.
  if jsonb_array_length(v_all_rows) > 0 then
    v_assignment_result := public.import_schedule(v_all_rows, 'Tab Vexere', '{}'::uuid[]);
    if v_assignment_result is null or jsonb_typeof(v_assignment_result) is distinct from 'array' then
      raise exception 'RPC nhập phân công trả về dữ liệu không hợp lệ; rollback toàn bộ ngày' using errcode = '23514';
    end if;

    if jsonb_array_length(v_assignment_result) <> jsonb_array_length(v_all_rows)
       or (select count(distinct e ->> 'trip_id') from jsonb_array_elements(v_assignment_result) e)
          <> jsonb_array_length(v_all_rows)
       or exists (
         select 1
         from jsonb_array_elements(v_all_rows) expected
         where not exists (
           select 1 from jsonb_array_elements(v_assignment_result) actual
           where actual ->> 'trip_id' = expected ->> 'trip_id'
         )
       ) then
      raise exception 'Kết quả xếp xe/lái không khớp đầy đủ danh tính chuyến trong snapshot; rollback toàn bộ ngày'
        using errcode = '23514';
    end if;

    -- Chỉ vô hiệu hóa vai trò nội bộ trên những chuyến đã áp dụng thành công.
    -- Chuyến lỗi giữ nguyên phân công cũ để không bị sửa dở dang.
    update public.trip_crew
       set active = false
     where tenant_id = v_tid
       and trip_id in (
         select (e ->> 'trip_id')::uuid
         from jsonb_array_elements(v_assignment_result) e
         where coalesce((e ->> 'ok')::boolean, false)
       )
       and role in ('lai_xe_2', 'phu_xe')
       and active;
  end if;

  -- Áp dụng trạng thái hủy do Vexere cung cấp; giữ nguyên toàn bộ vé và lịch sử.
  -- Không xóa vé/ghế/thanh toán/giao dịch; chỉ thay trạng thái chuyến và gỡ phân công.
  if cardinality(v_cancel) > 0 then
    update public.trips
       set status = 'huy',
           vehicle_id = null,
           cancel_reason = 'Không có trong lịch Vexere (thiếu xe hoặc lái; đồng bộ nguồn chuẩn)'
     where tenant_id = v_tid
       and id = any(v_cancel)
       and status in ('mo', 'huy');
    get diagnostics v_cancelled_count = row_count;
    if v_cancelled_count <> cardinality(v_cancel) then
      raise exception 'Chỉ hủy mềm được %/% chuyến; rollback toàn bộ ngày', v_cancelled_count, cardinality(v_cancel)
        using errcode = '23514';
    end if;
    update public.trip_crew
       set active = false
     where tenant_id = v_tid and trip_id = any(v_cancel) and active;
  end if;

  perform pg_catalog.set_config('app.vexere_auto_apply', coalesce(v_prev_vexere_auto_apply, 'off'), true);

  return jsonb_build_object(
    'service_date', p_service_date,
    'created_trip_ids', to_jsonb(v_created),
    'reopened_trip_ids', to_jsonb(v_reopen),
    'cancelled_trip_ids', to_jsonb(v_cancel),
    'assignment_results', v_assignment_result,
    'atomic', false,
    'partial_success', exists (
      select 1 from jsonb_array_elements(v_assignment_result) e
      where coalesce((e ->> 'ok')::boolean, false) is not true
    )
  );
end;
$function$;

revoke execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) to authenticated;

notify pgrst, 'reload schema';


-- Preserve each ended crew assignment before it is deactivated, replaced, or deleted.
-- The live table keeps its stable (tenant_id, trip_id, role) key; this archive stores
-- every prior assignment without changing existing application read contracts.
-- Historical assignments remain in the archive; only active rows must be unique per person/trip.
alter table public.trip_crew
  drop constraint if exists trip_crew_tenant_id_trip_id_staff_id_key;
create unique index if not exists trip_crew_active_staff_per_trip
  on public.trip_crew (tenant_id, trip_id, staff_id)
  where active;

create table if not exists public.trip_crew_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  trip_id uuid not null,
  role text not null,
  staff_id uuid not null,
  during tstzrange not null,
  was_active boolean not null,
  recorded_at timestamptz not null default now(),
  recorded_by uuid,
  change_source text not null default 'dispatch'
);
create index if not exists trip_crew_history_trip_idx
  on public.trip_crew_history (tenant_id, trip_id, recorded_at desc);
alter table public.trip_crew_history enable row level security;
revoke all on public.trip_crew_history from public, anon, authenticated;
grant select on public.trip_crew_history to authenticated;
drop policy if exists trip_crew_history_tenant_read on public.trip_crew_history;
create policy trip_crew_history_tenant_read on public.trip_crew_history
  for select to authenticated using (tenant_id = app.current_tenant_id());

create or replace function app.archive_trip_crew_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $archive$
begin
  if tg_op = 'DELETE' then
    if old.active then
      insert into public.trip_crew_history
        (tenant_id, trip_id, role, staff_id, during, was_active, recorded_by, change_source)
      values
        (old.tenant_id, old.trip_id, old.role, old.staff_id, old.during, old.active,
         auth.uid(), case when current_setting('app.nhap_lich', true) = 'on' then 'schedule_import' else 'dispatch' end);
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
       auth.uid(), case when current_setting('app.nhap_lich', true) = 'on' then 'schedule_import' else 'dispatch' end);
  end if;
  return new;
end;
$archive$;
revoke all on function app.archive_trip_crew_assignment() from public, anon, authenticated;
drop trigger if exists trip_crew_archive_history on public.trip_crew;
create trigger trip_crew_archive_history
before update or delete on public.trip_crew
for each row execute function app.archive_trip_crew_assignment();

-- Keep one live row per role (the legacy primary key), archive the old assignment,
-- then upsert the current snapshot. Never DELETE crew rows during reassignment.
create or replace function public.assign_trip(
  p_trip_id uuid, p_vehicle_id uuid, p_driver1 uuid, p_driver2 uuid, p_assistant uuid, p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $assign$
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

  -- Archive only roles that are actually removed or replaced.
  update public.trip_crew c
     set active = false
   where c.tenant_id = v_tid and c.trip_id = v_trip.id and c.active
     and not exists (
       select 1
       from (values
         (p_driver1, 'lai_xe_1'::text),
         (p_driver2, 'lai_xe_2'::text),
         (p_assistant, 'phu_xe'::text)
       ) as wanted(staff_id, role)
       where wanted.role = c.role and wanted.staff_id = c.staff_id
     );

  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select v_tid, v_trip.id, x.role, x.staff_id, v_range, true
  from (values
    (p_driver1, 'lai_xe_1'::text),
    (p_driver2, 'lai_xe_2'::text),
    (p_assistant, 'phu_xe'::text)
  ) as x(staff_id, role)
  where x.staff_id is not null
  on conflict (tenant_id, trip_id, role) do update
    set staff_id = excluded.staff_id,
        during = excluded.during,
        active = true;

  return jsonb_build_object('saved', true, 'warnings', '[]'::jsonb);
end;
$assign$;

revoke execute on function public.assign_trip(uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.assign_trip(uuid, uuid, uuid, uuid, uuid, text) to authenticated;
