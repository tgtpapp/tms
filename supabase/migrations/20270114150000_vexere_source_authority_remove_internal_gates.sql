-- Vexere source-authority correction.
-- Apply Vexere schedule/assignment/status as received. Keep tickets, seats,
-- passenger records, payments, shipments and dispatch history untouched.
-- Tenant/date/identity validation remains mandatory.

alter table public.vexere_assignment_conflicts
  drop constraint if exists vexere_assignment_conflicts_conflict_type_check;
alter table public.vexere_assignment_conflicts
  add constraint vexere_assignment_conflicts_conflict_type_check
  check (conflict_type in ('vehicle', 'driver', 'seat_layout'));

drop trigger if exists trips_guard_vexere_auto_assignment on public.trips;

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
  v_errors text;
  v_cancelled_count integer := 0;
  x record;
  v_trip_id uuid;
  v_tz text;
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

  -- import_schedule có cơ chế bắt lỗi từng dòng và trả ok=false.
  -- Bắt buộc kiểm tra kết quả rồi raise exception để rollback cả những dòng đã ghi trước đó.
  if jsonb_array_length(v_all_rows) > 0 then
    -- NULL tự suy ra phạm vi tuyến trong import_schedule và có thể gỡ phân công
    -- của chuyến ngoài batch. Mảng rỗng giữ nguyên mọi chuyến ngoài batch;
    -- xung đột với chúng phải làm RPC thất bại và rollback.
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

  return jsonb_build_object(
    'service_date', p_service_date,
    'created_trip_ids', to_jsonb(v_created),
    'reopened_trip_ids', to_jsonb(v_reopen),
    'cancelled_trip_ids', to_jsonb(v_cancel),
    'assignment_results', v_assignment_result,
    'atomic', true
  );
end;
$function$;


create or replace function app.check_trip_type_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_type uuid;
begin
  if new.vehicle_id is distinct from old.vehicle_id and new.vehicle_id is not null then
    select vehicle_type_id into v_type from public.vehicles where id = new.vehicle_id and tenant_id = new.tenant_id;
    if new.vehicle_type_id is null then
      new.vehicle_type_id := v_type;
    elsif v_type <> new.vehicle_type_id then
      if exists (select 1 from public.seat_inventory s where s.tenant_id = new.tenant_id and s.trip_id = new.id
                   and s.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt')
                   and not exists (select 1 from public.vehicle_type_seats v where v.tenant_id = s.tenant_id
                                     and v.vehicle_type_id = v_type and v.label = s.seat_label)) then
        if current_setting('app.nhap_lich', true) = 'on' then
          -- Vexere's vehicle assignment wins. Preserve the existing ticket seat-layout
          -- snapshot and record a warning; never mutate or reject existing tickets.
          insert into public.vexere_assignment_conflicts (
            tenant_id, service_date, source_trip_id, conflicting_trip_id,
            conflict_type, conflicting_route_name, overlap_during, details
          ) values (
            new.tenant_id, new.service_date, new.id, new.id,
            'seat_layout', '(sơ đồ ghế giữ theo vé hiện hữu)',
            tstzrange(new.depart_at, new.arrive_at, '[)'),
            jsonb_build_object('source', 'Vexere', 'vehicle_id', new.vehicle_id,
              'current_vehicle_type_id', old.vehicle_type_id, 'source_vehicle_type_id', v_type,
              'reason', 'Ghế vé hiện hữu không có trên sơ đồ xe nguồn')
          )
          on conflict (tenant_id, source_trip_id, conflicting_trip_id, conflict_type)
          do update set last_seen_at = now(), resolved_at = null,
                        details = excluded.details, overlap_during = excluded.overlap_during;
          new.vehicle_type_id := old.vehicle_type_id;
          return new;
        end if;
        raise exception 'Xe khác loại sơ đồ ghế: có vé đã bán ở ghế không có trên xe mới' using errcode = '22023';
      end if;
      new.vehicle_type_id := v_type;
    end if;
  end if;
  return new;
end;
$$;




-- Vexere rows are authoritative for the complete assignment tuple. The current
-- parser only supplies driver1; never carry old driver2/assistant into the new source state.
do $migration$
declare
  v_definition text;
  v_old text := 'case when x.driver1 is null then null else v_old.d2 end, v_old.px';
  v_new text := 'case when lower(coalesce(p_src, '''')) like ''%vexere%'' then null else case when x.driver1 is null then null else v_old.d2 end end, case when lower(coalesce(p_src, '''')) like ''%vexere%'' then null else v_old.px end';
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb, text, uuid[])'::regprocedure
  ) into v_definition;
  if position(v_old in v_definition) = 0 then
    raise exception 'Không tìm thấy đoạn giữ lái phụ/phụ xe cũ trong import_schedule';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$migration$;


-- The separate auto-apply UI path uses import_schedule_atomic_auto(). For that
-- transaction only, Vexere's reopen/cancel states win even when trips have tickets,
-- shipments or departure history. Manual imports retain their existing protections.
do $vexere_auto$
declare
  v_definition text;
  v_reopen_guard text := $old$
    if v_departed_at is not null
       or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
       or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
      raise exception 'Chuyến đã hủy còn lịch sử xuất bến, vé hoặc hàng; không tự khôi phục: %', v_trip_id
        using errcode = '23514';
    end if;
    perform public.reopen_trip(v_trip_id);
$old$;
  v_reopen_new text := $new$
    if current_setting('app.vexere_auto_apply', true) = 'on' then
      update public.trips set status = 'mo', cancel_reason = null, updated_at = now()
       where tenant_id = v_tid and id = v_trip_id and status = 'huy';
    else
      if v_departed_at is not null
         or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
         or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
        raise exception 'Chuyến đã hủy còn lịch sử xuất bến, vé hoặc hàng; không tự khôi phục: %', v_trip_id
          using errcode = '23514';
      end if;
      perform public.reopen_trip(v_trip_id);
    end if;
$new$;
  v_cancel_guard text := $old$
    if v_departed_at is not null
       or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
       or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
      raise exception 'Chuyến đã xuất bến hoặc còn vé/hàng; không được tự hủy: %', v_trip_id
        using errcode = '23514';
    end if;
    perform public.cancel_trip(
      v_trip_id,
      coalesce(nullif(trim(p_cancel_reason), ''), 'Không có tài xế trong lịch nhập')
    );
$old$;
  v_cancel_new text := $new$
    if current_setting('app.vexere_auto_apply', true) = 'on' then
      update public.trips
         set status = 'huy', vehicle_id = null,
             cancel_reason = coalesce(nullif(trim(p_cancel_reason), ''), 'Hủy theo nguồn Vexere'),
             updated_at = now()
       where tenant_id = v_tid and id = v_trip_id and status = 'mo';
      update public.trip_crew set active = false
       where tenant_id = v_tid and trip_id = v_trip_id and active;
    else
      if v_departed_at is not null
         or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
         or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
        raise exception 'Chuyến đã xuất bến hoặc còn vé/hàng; không được tự hủy: %', v_trip_id
          using errcode = '23514';
      end if;
      perform public.cancel_trip(
        v_trip_id,
        coalesce(nullif(trim(p_cancel_reason), ''), 'Không có tài xế trong lịch nhập')
      );
    end if;
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  ) into v_definition;
  if position(v_reopen_guard in v_definition) = 0 then
    raise exception 'Không tìm thấy guard reopen của import_schedule_atomic';
  end if;
  if position(v_cancel_guard in v_definition) = 0 then
    raise exception 'Không tìm thấy guard cancel của import_schedule_atomic';
  end if;
  v_definition := replace(v_definition, v_reopen_guard, v_reopen_new);
  v_definition := replace(v_definition, v_cancel_guard, v_cancel_new);
  execute v_definition;
end;
$vexere_auto$;


-- Auto-apply may create source trips without the manual trip.add entitlement and
-- must not reject a Vexere-mapped route solely because TMS marked it inactive.
do $vexere_new_trip$
declare
  v_definition text;
  v_old_permission text := $old$if jsonb_array_length(coalesce(p_new_trips, '[]'::jsonb)) > 0 and not app.has_permission('trip.add') then
    raise exception 'Không có quyền tạo chuyến mới' using errcode = '42501';
  end if;$old$;
  v_new_permission text := $new$if jsonb_array_length(coalesce(p_new_trips, '[]'::jsonb)) > 0
     and not app.has_permission('trip.add')
     and current_setting('app.vexere_auto_apply', true) is distinct from 'on' then
    raise exception 'Không có quyền tạo chuyến mới' using errcode = '42501';
  end if;$new$;
  v_old_route text := $old$not exists (select 1 from public.routes r
                      where r.id = x.route_id and r.tenant_id = v_tid and r.is_active)$old$;
  v_new_route text := $new$not exists (select 1 from public.routes r
                      where r.id = x.route_id and r.tenant_id = v_tid
                        and (r.is_active or current_setting('app.vexere_auto_apply', true) = 'on'))$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_full(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ) into v_definition;
  if position(v_old_permission in v_definition) = 0 or position(v_old_route in v_definition) = 0 then
    raise exception 'Không tìm thấy guard tạo chuyến mới trong import_schedule_atomic_full';
  end if;
  v_definition := replace(v_definition, v_old_permission, v_new_permission);
  v_definition := replace(v_definition, v_old_route, v_new_route);
  execute v_definition;
end;
$vexere_new_trip$;


-- Collision warnings include historical/past trips too; a departure timestamp is
-- not a reason to omit an overlap warning or to reject the source assignment.
do $vexere_conflicts$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'app.vexere_import_assignment_conflict_guard()'::regprocedure
  ) into v_definition;
  if position('and t.departed_at is null' in v_definition) = 0 then
    raise exception 'Không tìm thấy bộ lọc chuyến đã xuất bến trong conflict guard';
  end if;
  v_definition := replace(v_definition, 'and t.departed_at is null', '');
  execute v_definition;
end;
$vexere_conflicts$;

revoke all on function app.check_trip_type_change() from public, anon, authenticated;
notify pgrst, 'reload schema';
