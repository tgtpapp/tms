-- Protect ticketed trips from automatic VeXeRe soft-cancellation.
-- Future snapshots still preserve trips absent from the source; explicitly unassigned trips
-- may be soft-cancelled only when no active ticket exists and the trip has not departed.
-- The database rechecks this under the same trip-row lock used by ticket writes.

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
        and t.service_date = p_service_date and t.status = 'huy' and t.departed_at is null
    )
  ) then
    raise exception 'Có chuyến mở lại không thuộc ngày yêu cầu hoặc không ở trạng thái đã hủy' using errcode = 'P0002';
  end if;

  -- Xác minh chuyến hủy: đúng ngày, đang mở, chưa xuất bến.
  if exists (
    select 1 from unnest(v_cancel) as c(id)
    where not exists (
      select 1 from public.trips t
      where t.id = c.id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'mo'
        and t.departed_at is null
    )
  ) then
    raise exception 'Có chuyến cần hủy không hợp lệ, khác ngày, đã hủy hoặc đã xuất bến' using errcode = '22023';
  end if;

  -- Chuyến nằm trong danh sách hủy mềm cũng phải không còn vé hiệu lực.
  -- Khóa các dòng vé sau khi đã khóa chuyến để chặn race với thao tác bán/giữ vé.
  perform 1
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.trip_id = any(v_cancel)
    and s.status in ('giu', 'dat', 'da_tt', 'cho_xep')
  for update;

  select s.trip_id into v_trip_id
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.trip_id = any(v_cancel)
    and s.status in ('giu', 'dat', 'da_tt', 'cho_xep')
  order by s.trip_id
  limit 1;

  if found then
    raise exception 'Không thể hủy mềm chuyến % vì còn vé hiệu lực; giữ nguyên chuyến và dừng đồng bộ', v_trip_id
      using errcode = '23514';
  end if;

  -- Chỉ bảo vệ vé của chuyến cần mở lại; vé hiệu lực cũng chặn tự khôi phục.
  perform 1
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.trip_id = any(v_reopen)
    and s.status in ('giu', 'dat', 'da_tt', 'cho_xep')
  for update;

  if exists (
    select 1
    from public.seat_inventory s
    where s.tenant_id = v_tid
      and s.trip_id = any(v_reopen)
      and s.status in ('giu', 'dat', 'da_tt', 'cho_xep')
  ) then
    raise exception 'Có chuyến cần mở lại đang có vé giữ/chờ/đã thanh toán; dừng để bảo toàn vé' using errcode = '23514';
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
  -- Khóa các dòng vé liên quan trong lúc đổi xe; trigger kiểm tra tương thích sơ đồ ghế.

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

  -- Trigger app.check_trip_type_change() vẫn từ chối xe mới có nhãn ghế không tương thích;
  -- dữ liệu và trạng thái vé không bị sửa hoặc xóa.



  -- Mở lại chuyến trong cùng transaction; lỗi ở bất kỳ chuyến nào sẽ rollback toàn bộ.
  foreach v_trip_id in array v_reopen loop
    perform public.reopen_trip(v_trip_id);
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
    v_created := array_append(v_created, v_trip_id);
    if x.vehicle_id is not null and x.driver1 is not null then
      v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
        'trip_id', v_trip_id,
        'vehicle_id', x.vehicle_id,
        'driver1', x.driver1
      ));
    else
      -- Lịch nguồn có giờ nhưng thiếu một trong hai phân công: tạo dấu vết chuyến
      -- rồi đưa vào danh sách hủy mềm/ẩn trong cùng transaction.
      v_cancel := array_append(v_cancel, v_trip_id);
    end if;
  end loop;

  v_all_rows := v_rows || v_new_rows;

  -- Reset phân công cũ của các chuyến bị thiếu xe/lái hoặc không còn trong snapshot.
  -- Các vé/ghế/thanh toán/giao dịch không bị đụng tới.
  if cardinality(v_cancel) > 0 then
    update public.trips
       set vehicle_id = null
     where tenant_id = v_tid and id = any(v_cancel) and status = 'mo' and departed_at is null;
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

  -- Hủy mềm/ẩn các chuyến thiếu xe hoặc lái, hoặc không còn trong snapshot đầy đủ.
  -- Không xóa vé/ghế/thanh toán/giao dịch; chỉ thay trạng thái chuyến và gỡ phân công.
  if cardinality(v_cancel) > 0 then
    update public.trips
       set status = 'huy',
           vehicle_id = null,
           cancel_reason = 'Không có trong lịch Vexere (thiếu xe hoặc lái; đồng bộ nguồn chuẩn)'
     where tenant_id = v_tid
       and id = any(v_cancel)
       and status = 'mo'
       and departed_at is null;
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

revoke execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[]) to authenticated;


-- Report the exact conflicting trip instead of claiming every collision is outside
-- the Vexere batch. During a batch, an earlier row may already have been assigned.
CREATE OR REPLACE FUNCTION app.vexere_import_assignment_conflict_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_conflict_trip_id uuid;
  v_conflict_route_name text;
  v_conflict_depart_at timestamptz;
  v_conflict_arrive_at timestamptz;
begin
  if current_setting('app.nhap_lich', true) is distinct from 'on' then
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
          v_conflict_trip_id,
          v_conflict_route_name,
          to_char(v_conflict_depart_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI'),
          to_char(v_conflict_arrive_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI')
          using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'trip_crew' then
    if new.active
       and new.role = 'lai_xe_1'
       and new.staff_id is not null
       and new.during is not null then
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
          v_conflict_trip_id,
          v_conflict_route_name,
          to_char(v_conflict_depart_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI'),
          to_char(v_conflict_arrive_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI')
          using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  return new;
end;
$function$;

-- Refresh PostgREST after the import RPC and trigger function definitions change.
NOTIFY pgrst, 'reload schema';
