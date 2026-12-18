-- =====================================================================
-- Vé xe rẻ (Vexere) là chuẩn: chuyến có trong nguồn nhưng thiếu xe hoặc
-- lái được GIỮ MỞ (status = 'mo'), gỡ xe và phân công để phản ánh đúng
-- việc thiếu phân công theo nguồn, thay vì hủy mềm / ẩn.
--
--  1) p_unassigned_ids: chuyến hiện có trong snapshot nguồn mà thiếu xe
--     hoặc lái. RPC giữ status='mo', gỡ xe, deactivate phân công, dọn
--     lý do hủy cũ. Vé / ghế / thanh toán / giao dịch không bị đụng.
--     Chuyến đã xuất bến không được đưa vào danh sách này (client
--     không gửi; RPC vẫn xác minh và từ chối).
--  2) p_rows có thể chứa depart_at / arrive_at: đổi giờ chuyến theo
--     nguồn. Chỉ chuyến chưa xuất bến hoặc đã được quản trị mở khóa
--     (edit_unlocked_at) mới được đổi giờ; còn lại rollback toàn ngày.
--  3) p_scope (tuyến đã đọc) được truyền vào import_schedule để gỡ
--     xe / lái đang chồng giờ ở chuyến cùng tuyến CHƯA xuất bến, tránh
--     ghi đè phân công hoặc vùng thời gian gây overlap.
--  4) Chuyến không còn trong nguồn (ngày đầy đủ) vẫn được hủy mềm
--     qua p_cancel_ids; chuyến mới thiếu phân công được tạo status='mo'.
--
-- Hàm cũ sync_vexere_day được thay bằng bản có tham số p_unassigned_ids
-- (mặc định rỗng = hành vi cũ về danh sách). Không đổi bảng.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.sync_vexere_day(p_service_date date, p_reopen_ids uuid[] DEFAULT '{}'::uuid[], p_adds jsonb DEFAULT '[]'::jsonb, p_rows jsonb DEFAULT '[]'::jsonb, p_cancel_ids uuid[] DEFAULT '{}'::uuid[], p_unassigned_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_reopen uuid[] := coalesce(p_reopen_ids, '{}'::uuid[]);
  v_cancel uuid[] := coalesce(p_cancel_ids, '{}'::uuid[]);
  v_unassigned uuid[] := coalesce(p_unassigned_ids, '{}'::uuid[]);
  v_adds jsonb := coalesce(p_adds, '[]'::jsonb);
  v_rows jsonb := coalesce(p_rows, '[]'::jsonb);
  v_all_rows jsonb;
  v_new_rows jsonb := '[]'::jsonb;
  v_created uuid[] := '{}'::uuid[];
  v_assignment_result jsonb := '[]'::jsonb;
  v_errors text;
  v_cancelled_count integer := 0;
  v_unassigned_count integer := 0;
  v_scope uuid[];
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
     or cardinality(v_reopen) > 500 or cardinality(v_cancel) > 500
     or cardinality(v_unassigned) > 500 then
    raise exception 'Dữ liệu đồng bộ vượt quá 500 chuyến' using errcode = '22023';
  end if;

  -- Serialize mọi lượt đồng bộ cùng tenant/ngày, kể cả khi ngày chưa có dòng trips.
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

  -- Không cho lặp ID hoặc xung đột giữa các danh sách.
  if cardinality(v_reopen) <> (select count(distinct r.id) from unnest(v_reopen) as r(id))
     or cardinality(v_cancel) <> (select count(distinct c.id) from unnest(v_cancel) as c(id))
     or cardinality(v_unassigned) <> (select count(distinct u.id) from unnest(v_unassigned) as u(id))
     or v_reopen && v_cancel
     or v_reopen && v_unassigned
     or v_cancel && v_unassigned then
    raise exception 'Danh sách chuyến bị trùng hoặc xung đột' using errcode = '22023';
  end if;

  -- Khóa chuyến trước khi kiểm tra trạng thái và vé. Trigger bán/chuyển ghế
  -- cũng khóa chuyến, nên không thể thêm vé theo sơ đồ cũ sau khi đã kiểm tra.
  -- Sắp thứ tự ID để các giao dịch lấy cùng bộ khóa theo thứ tự nhất quán.
  perform 1
  from public.trips t
  where t.tenant_id = v_tid
    and t.service_date = p_service_date
    and (t.id = any(v_reopen) or t.id = any(v_cancel) or t.id = any(v_unassigned)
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

  -- Xác minh chuyến giữ mở thiếu phân công: đúng ngày, trạng thái mo hoặc
  -- đã bị hủy mềm vì thiếu phân công trước đó, chưa xuất bến.
  if exists (
    select 1 from unnest(v_unassigned) as u(id)
    where not exists (
      select 1 from public.trips t
      where t.id = u.id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.departed_at is null
        and t.status in ('mo', 'huy')
    )
  ) then
    raise exception 'Có chuyến cần giữ mở thiếu phân công không hợp lệ, khác ngày, đã xuất bến' using errcode = '22023';
  end if;

  -- Chỉ bảo vệ vé của chuyến cần mở lại. Chuyến thiếu xe/lái được giữ mở;
  -- seat_inventory, thanh toán và giao dịch được giữ nguyên, không xóa/chuyển.
  perform 1
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.trip_id = any(v_reopen)
    and s.status in ('giu', 'dat', 'da_tt')
  for update;

  if exists (
    select 1
    from public.seat_inventory s
    where s.tenant_id = v_tid
      and s.trip_id = any(v_reopen)
      and s.status in ('giu', 'dat', 'da_tt')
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

  -- Một chuyến không vừa xếp xe/lái vừa bị giữ mở thiếu phân công / hủy.
  if exists (
    select 1 from jsonb_array_elements(v_rows) e
    where (e ->> 'trip_id')::uuid = any(v_cancel) or (e ->> 'trip_id')::uuid = any(v_unassigned)
  ) then
    raise exception 'Một chuyến không thể vừa xếp xe/lái vừa bị giữ mở/hủy trong cùng lượt đồng bộ' using errcode = '22023';
  end if;

  -- Đổi giờ: chuyến đã xuất bến mà chưa được quản trị mở khóa không được đổi giờ.
  if exists (
    select 1
    from jsonb_array_elements(v_rows) e
    join public.trips t on t.id = (e ->> 'trip_id')::uuid and t.tenant_id = v_tid
    where nullif(e ->> 'depart_at', '') is not null
      and t.departed_at is not null
      and t.edit_unlocked_at is null
  ) then
    raise exception 'Có chuyến đã xuất bến chưa được mở khóa; không đổi giờ theo nguồn' using errcode = '42501';
  end if;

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

  -- Mở lại chuyến trong cùng transaction; lỗi ở bất kỳ chuyến nào sẽ rollback toàn bộ.
  foreach v_trip_id in array v_reopen loop
    perform public.reopen_trip(v_trip_id);
  end loop;

  -- Tạo chuyến mới. Chuyến mới thiếu phân công được tạo status='mo'
  -- (phản ánh đúng nguồn), không cần tạo rồi hủy.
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
    end if;
  end loop;

  v_all_rows := v_rows || v_new_rows;

  -- p_scope: các tuyến có trong snapshot nguồn (chuyến mới + chuyến trong
  -- batch), để import_schedule gỡ xe / lái chồng giờ ở chuyến cùng tuyến
  -- chưa xuất bến, tránh ghi đè phân công ngoài lô.
  select array_agg(distinct r) into v_scope
  from (
    select (e ->> 'route_id')::uuid as r from jsonb_array_elements(v_adds) e
    union
    select t.route_id from public.trips t
    where t.tenant_id = v_tid and t.service_date = p_service_date
      and t.id in (select (e ->> 'trip_id')::uuid from jsonb_array_elements(v_rows) e)
  ) s;

  -- Reset phân công của chuyến giữ mở thiếu phân công và chuyến dư.
  -- Vé/ghế/thanh toán/giao dịch không bị đụng tới.
  if cardinality(v_unassigned) > 0 then
    update public.trips
       set vehicle_id = null,
           status = 'mo',
           cancel_reason = null
     where tenant_id = v_tid and id = any(v_unassigned) and status in ('mo', 'huy') and departed_at is null;
    update public.trip_crew
       set active = false
     where tenant_id = v_tid and trip_id = any(v_unassigned) and active;
  end if;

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
    v_assignment_result := public.import_schedule(v_all_rows, 'Tab Vexere', v_scope);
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

  -- Hủy mềm/ẩn các chuyến không còn trong snapshot đầy đủ. Không xóa
  -- vé/ghế/thanh toán/giao dịch; chỉ thay trạng thái chuyến và gỡ phân công.
  if cardinality(v_cancel) > 0 then
    update public.trips
       set status = 'huy',
           vehicle_id = null,
           cancel_reason = 'Không có trong lịch Vexere (không còn trong nguồn; đồng bộ nguồn chuẩn)'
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

  -- Kiểm tra lại chuyến giữ mở thiếu phân công đã đúng trạng thái mo.
  if cardinality(v_unassigned) > 0 then
    select count(*) into v_unassigned_count
    from public.trips t
    where t.tenant_id = v_tid and t.id = any(v_unassigned) and t.status = 'mo';
    if v_unassigned_count <> cardinality(v_unassigned) then
      raise exception 'Chuyến giữ mở thiếu phân công không đạt trạng thái mở; rollback toàn bộ ngày' using errcode = '23514';
    end if;
  end if;

  return jsonb_build_object(
    'service_date', p_service_date,
    'created_trip_ids', to_jsonb(v_created),
    'reopened_trip_ids', to_jsonb(v_reopen),
    'cancelled_trip_ids', to_jsonb(v_cancel),
    'unassigned_trip_ids', to_jsonb(v_unassigned),
    'assignment_results', v_assignment_result,
    'atomic', true
  );
end;
$function$;

revoke execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[], uuid[]) to authenticated;
