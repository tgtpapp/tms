-- Đồng bộ lịch VeXeRe của một ngày trong MỘT transaction PostgreSQL.
-- Nếu mở lại / tạo mới / xếp xe-lái / hủy bất kỳ chuyến nào lỗi,
-- exception thoát khỏi RPC và PostgreSQL rollback TOÀN BỘ ngày.
-- Không áp dụng migration này lên production trong PR; chỉ là mã nguồn chờ kiểm thử/nghiệm thu.

create function public.sync_vexere_day(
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

  -- Khóa tất cả chuyến của đúng nhà xe/ngày để tránh hai lượt đồng bộ đồng thời.
  perform 1
  from public.trips t
  where t.tenant_id = v_tid and t.service_date = p_service_date
  order by t.id
  for update;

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
        and t.service_date = p_service_date and t.status = 'huy' and t.departed_at is null
    )
  ) then
    raise exception 'Có chuyến mở lại không thuộc ngày yêu cầu hoặc không ở trạng thái đã hủy' using errcode = 'P0002';
  end if;

  -- Xác minh chuyến hủy: đúng ngày, đang mở, chưa xuất bến.
  if exists (
    select 1 from unnest(v_cancel) id
    where not exists (
      select 1 from public.trips t
      where t.id = id and t.tenant_id = v_tid
        and t.service_date = p_service_date and t.status = 'mo'
        and t.departed_at is null
    )
  ) then
    raise exception 'Có chuyến cần hủy không hợp lệ, khác ngày, đã hủy hoặc đã xuất bến' using errcode = '22023';
  end if;

  -- Khóa các vé hiện hữu liên quan trước khi kiểm tra trạng thái vé.
  perform 1
  from public.seat_inventory s
  where s.tenant_id = v_tid
    and s.trip_id = any(v_reopen || v_cancel)
    and s.status in ('giu', 'dat', 'da_tt')
  for update;

  -- Không mở lại/hủy chuyến có ghế còn hiệu lực hoặc đã thanh toán.
  if exists (
    select 1
    from public.seat_inventory s
    where s.tenant_id = v_tid
      and s.trip_id = any(v_reopen || v_cancel)
      and s.status in ('giu', 'dat', 'da_tt')
  ) then
    raise exception 'Có chuyến đang có vé giữ/chờ/đã thanh toán; dừng toàn bộ ngày để bảo toàn vé' using errcode = '23514';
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
           and (t.departed_at is null or t.edit_unlocked_at is not null)
       )
  ) then
    raise exception 'Dòng xếp xe/lái chứa chuyến không thuộc đúng ngày hoặc không hợp lệ' using errcode = 'P0002';
  end if;

  if (select count(*) from jsonb_array_elements(v_rows))
     <> (select count(distinct (e ->> 'trip_id')) from jsonb_array_elements(v_rows) e) then
    raise exception 'Danh sách xếp xe/lái có trip_id trùng' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_rows) e
    where (e ->> 'trip_id')::uuid = any(v_cancel)
  ) then
    raise exception 'Một chuyến không thể vừa xếp xe/lái vừa bị hủy trong cùng lượt đồng bộ' using errcode = '22023';
  end if;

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
    if x.vehicle_id is not null or x.driver1 is not null then
      v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
        'trip_id', v_trip_id,
        'vehicle_id', x.vehicle_id,
        'driver1', x.driver1
      ));
    end if;
  end loop;

  v_all_rows := v_rows || v_new_rows;

  -- import_schedule có cơ chế bắt lỗi từng dòng và trả ok=false.
  -- Bắt buộc kiểm tra kết quả rồi raise exception để rollback cả những dòng đã ghi trước đó.
  if jsonb_array_length(v_all_rows) > 0 then
    v_assignment_result := public.import_schedule(v_all_rows, 'Tab Vexere');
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

  -- Hủy chuyến dư sau cùng. Bất kỳ lỗi nào vẫn rollback cả tạo mới/mở lại/xếp xe.
  foreach v_trip_id in array v_cancel loop
    perform public.cancel_trip(v_trip_id, 'Không có trong lịch Vexere (tự hủy khi đọc lịch: không có xe, lái, chưa bán vé)');
  end loop;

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
