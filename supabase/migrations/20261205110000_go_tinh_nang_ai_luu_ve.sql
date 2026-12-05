-- =====================================================================
-- Gỡ tính năng "Nhắn tin cho AI để lưu vé + lịch chạy" (rollback PR #99 / #101).
-- - Xóa bảng nhật ký AI và 3 hàm ghi / xem trước / hoàn tác của khung nhắn tin AI.
-- - Trạng thái ghế trở lại như trước tính năng: giu / dat / da_tt / cho_xep / het_han / huy.
-- - Các hàm sẵn có giữ nguyên mọi bản vá sau đó, chỉ bỏ phần dành cho vé cọc / giữ chỗ.
-- - Không đụng tới vé, đơn, chuyến, sổ tiền đang có.
-- =====================================================================

drop function if exists public.ai_apply(jsonb, jsonb);
drop function if exists public.ai_undo(uuid);
drop function if exists public.ai_schedule_preview(jsonb);
drop function if exists app.ai_find_routes(uuid, text);
drop function if exists app.ai_route_swap(text);
drop function if exists app.ai_route_key(text);

-- Ghế đang ở trạng thái của tính năng cũ (nếu có) chuyển về trạng thái còn hiệu lực tương đương
update public.seat_inventory set status = case when deposit > 0 then 'dat' else 'giu' end,
       hold_until = coalesce(hold_until, now() + interval '30 minutes')
where status in ('coc', 'giu_cho');

alter table public.seat_inventory drop constraint if exists seat_inventory_coc_hold;
alter table public.seat_inventory drop constraint if exists seat_inventory_giu_cho_coc;
alter table public.seat_inventory drop constraint if exists seat_inventory_coc_tien;
alter table public.seat_inventory drop constraint seat_no_double_sale;
alter table public.seat_inventory add constraint seat_no_double_sale exclude using gist
  (tenant_id with =, trip_id with =, seat_label with =, int4range(from_idx, to_idx) with &&)
  where (status in ('giu', 'dat', 'da_tt'));
alter table public.seat_inventory drop constraint seat_inventory_status_check;
alter table public.seat_inventory add constraint seat_inventory_status_check
  check (status in ('giu', 'dat', 'da_tt', 'cho_xep', 'het_han', 'huy'));
alter table public.seat_inventory drop constraint if exists seat_inventory_cho_xep_paid;
alter table public.seat_inventory add constraint seat_inventory_cho_xep_paid check (status <> 'cho_xep' or paid_at is not null);

drop table if exists public.ai_actions;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function app.seat_lock_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  o jsonb;
  n jsonb;
  k text;
begin
  -- đang phục hồi dữ liệu cũ từ Drive: không chặn
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if app.trip_locked(new.tenant_id, new.trip_id) then
      raise exception 'Chuyến đã xuất bến: không bán thêm. Cần quản trị mở khóa' using errcode = '42501';
    end if;
    return new;
  end if;
  if not app.trip_locked(old.tenant_id, old.trip_id) and not app.trip_locked(new.tenant_id, new.trip_id) then
    return new;
  end if;
  o := to_jsonb(old);
  n := to_jsonb(new);
  for k in select jsonb_object_keys(n) loop
    continue when k in ('boarded', 'paid_at', 'paid_by', 'pay_method', 'hold_until', 'updated_at', 'status', 'printed_at', 'print_count',
                        'crew_call', 'crew_call_at', 'no_show', 'dropped', 'crew_by');
    if o -> k is distinct from n -> k then
      raise exception 'Chuyến đã xuất bến: không sửa vé. Cần quản trị mở khóa' using errcode = '42501';
    end if;
  end loop;
  if old.status is distinct from new.status
     and not ((old.status = 'dat' and new.status = 'da_tt')
              or (old.status in ('giu', 'dat') and new.status = 'het_han')) then
    raise exception 'Chuyến đã xuất bến: không hủy / đổi vé. Cần quản trị mở khóa' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function public.save_timetable(p_route_id uuid, p_direction text, p_valid_from date, p_valid_to date, p_note text,
                                                 p_items jsonb, p_stop_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  e jsonb;
  v_id uuid;
  v_time time;
  v_rule text;
  v_days int[];
  v_type uuid;
  v_biz text;
  v_saved int := 0;
  v_stopped int := 0;
  v_cancel int := 0;
  v_sid uuid;
  v_n int;
begin
  if v_tid is null or not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  if not exists (select 1 from public.routes where id = p_route_id and tenant_id = v_tid and is_active) then
    raise exception 'Không tìm thấy tuyến' using errcode = 'P0002';
  end if;
  if p_direction not in ('di', 've') then
    raise exception 'Chọn chiều chạy' using errcode = '22023';
  end if;
  if app.route_minutes(v_tid, p_route_id) <= 0 then
    raise exception 'Tuyến chưa có thời gian chạy: khai số phút đến điểm cuối ở mục Tuyến' using errcode = '22023';
  end if;
  if p_valid_to is not null and p_valid_to < coalesce(p_valid_from, app.local_today()) then
    raise exception 'Ngày kết thúc phải sau ngày bắt đầu' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' then
    raise exception 'Bảng giờ không hợp lệ' using errcode = '22023';
  end if;

  -- Bỏ giờ
  foreach v_sid in array coalesce(p_stop_ids, '{}') loop
    if exists (select 1 from public.schedules where id = v_sid and tenant_id = v_tid and route_id = p_route_id
                 and direction = p_direction and is_active) then
      perform public.stop_schedule(v_sid, app.local_today() + 1, 'Bỏ giờ khỏi lịch chạy');
      v_stopped := v_stopped + 1;
    end if;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    begin
      v_time := (e ->> 'depart_time')::time;
    exception when others then
      raise exception 'Giờ chạy không hợp lệ: %', e ->> 'depart_time' using errcode = '22023';
    end;
    if v_time is null then
      raise exception 'Thiếu giờ chạy' using errcode = '22023';
    end if;
    v_rule := coalesce(e ->> 'day_rule', 'thu');
    if v_rule not in ('thu', 'chan', 'le') then
      raise exception 'Ngày chạy không hợp lệ' using errcode = '22023';
    end if;
    v_days := case when jsonb_typeof(e -> 'days') = 'array'
                then (select array_agg(distinct x::int order by x::int) from jsonb_array_elements_text(e -> 'days') x where x ~ '^[1-7]$')
              end;
    if v_days is null and v_rule <> 'thu' then v_days := '{1,2,3,4,5,6,7}'; end if;
    if v_days is null and jsonb_typeof(e -> 'days') is null then v_days := '{1,2,3,4,5,6,7}'; end if;
    if v_rule = 'thu' and coalesce(cardinality(v_days), 0) = 0 then
      raise exception 'Giờ % chưa chọn thứ chạy', to_char(v_time, 'HH24:MI') using errcode = '22023';
    end if;
    v_type := nullif(e ->> 'vehicle_type_id', '')::uuid;
    if v_type is not null and not exists (select 1 from public.vehicle_types where id = v_type and tenant_id = v_tid) then
      raise exception 'Không tìm thấy loại xe' using errcode = 'P0002';
    end if;
    v_biz := coalesce(e ->> 'business_type', 'tuyen_co_dinh');
    if v_biz not in ('tuyen_co_dinh', 'hop_dong') then
      raise exception 'Loại hình kinh doanh không hợp lệ' using errcode = '22023';
    end if;
    if length(coalesce(e ->> 'trip_no', '')) > 20 then
      raise exception 'Số tài tối đa 20 ký tự' using errcode = '22023';
    end if;

    v_id := nullif(e ->> 'id', '')::uuid;
    if v_id is null then
      begin
        insert into public.schedules (tenant_id, route_id, direction, depart_time, days_of_week, day_rule, valid_from, valid_to, note,
                                      registered_time, trip_no, vehicle_type_id, business_type)
        values (v_tid, p_route_id, p_direction, v_time, v_days, v_rule, coalesce(p_valid_from, app.local_today()), p_valid_to,
                nullif(trim(p_note), ''), nullif(e ->> 'registered_time', '')::time, nullif(trim(e ->> 'trip_no'), ''), v_type, v_biz);
      exception when unique_violation then
        raise exception 'Giờ % đã có trong lịch chạy của tuyến này', to_char(v_time, 'HH24:MI') using errcode = '23505';
      end;
    else
      update public.schedules
      set registered_time = nullif(e ->> 'registered_time', '')::time, trip_no = nullif(trim(e ->> 'trip_no'), ''),
          days_of_week = v_days, day_rule = v_rule, business_type = v_biz, vehicle_type_id = v_type,
          valid_to = p_valid_to, note = coalesce(nullif(trim(p_note), ''), note)
      where id = v_id and tenant_id = v_tid and route_id = p_route_id and direction = p_direction and is_active;
      if not found then
        raise exception 'Không tìm thấy giờ chạy %', to_char(v_time, 'HH24:MI') using errcode = 'P0002';
      end if;
      -- Chuyến đã tạo từ ngày mai không còn đúng ngày chạy mới: hủy nếu chưa bán vé, chưa xếp xe
      update public.trips t set status = 'huy', cancel_reason = 'Đổi ngày chạy trong lịch chạy'
      where t.tenant_id = v_tid and t.schedule_id = v_id and t.status = 'mo' and t.service_date > app.local_today()
        and t.vehicle_id is null and not app.schedule_runs_on(v_rule, v_days, t.service_date)
        and not exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = t.id
                          and si.status in ('giu', 'dat', 'da_tt', 'cho_xep'));
      get diagnostics v_n = row_count;
      v_cancel := v_cancel + v_n;
      -- Loại xe mới áp cho chuyến tương lai chưa có sơ đồ ghế
      update public.trips set vehicle_type_id = v_type
      where tenant_id = v_tid and schedule_id = v_id and service_date >= app.local_today() and vehicle_type_id is null and v_type is not null;
    end if;
    v_saved := v_saved + 1;
  end loop;

  v_n := app.generate_trips_for(v_tid, case when app.auto_trips(v_tid) then app.trip_until(v_tid) else app.local_today() - 1 end, null);
  return jsonb_build_object('saved', v_saved, 'stopped', v_stopped, 'created_trips', v_n, 'cancelled_trips', v_cancel);
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function app.zalo_on_ticket()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return null; end if;
  if new.status in ('dat', 'da_tt') and (tg_op = 'INSERT' or old.status not in ('dat', 'da_tt')) then
    perform app.zalo_enqueue(new.tenant_id, 've', new.booking_id,
      coalesce((select b.customer_phone from public.bookings b where b.tenant_id = new.tenant_id and b.id = new.booking_id), new.passenger_phone));
  end if;
  return null;
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function app.notify_seats_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return null; end if;
  for r in select n.tenant_id, n.trip_id, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.status in ('dat', 'da_tt')
           group by 1, 2, 3
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id, format('Thêm %s khách %s', r.k, nullif(r.phone, '')));
    end if;
  end loop;
  return null;
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function app.notify_seats_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  -- khách mới (giữ ghế → cọc / đặt / đã thanh toán)
  for r in select n.tenant_id, n.trip_id, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.status in ('dat', 'da_tt') and o.status not in ('dat', 'da_tt')
             and n.trip_id = o.trip_id
           group by 1, 2, 3
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id, format('Thêm %s khách %s', r.k, nullif(r.phone, '')));
    end if;
  end loop;
  -- hủy vé / hết hạn giữ chỗ
  for r in select n.tenant_id, n.trip_id, n.status, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where o.status in ('dat', 'da_tt') and n.status in ('huy', 'het_han') and n.trip_id = o.trip_id
           group by 1, 2, 3, 4
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id,
        format('Khách %s %s (%s ghế)', coalesce(nullif(r.phone, ''), 'không SĐT'), case when r.status = 'huy' then 'hủy vé' else 'hết hạn giữ chỗ, đã nhả' end, r.k));
    end if;
  end loop;
  -- chuyển vé sang chuyến khác
  for r in select n.tenant_id, o.trip_id old_trip, n.trip_id new_trip, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.trip_id <> o.trip_id and n.status in ('dat', 'da_tt')
           group by 1, 2, 3, 4
  loop
    if app.trip_today(r.tenant_id, r.old_trip) then
      perform app.notify_crew(r.tenant_id, r.old_trip, format('Khách %s chuyển sang chuyến %s', coalesce(nullif(r.phone, ''), 'không SĐT'),
        coalesce(split_part(app.trip_label(r.tenant_id, r.new_trip), ' · ', 1), '?')));
    end if;
    if app.trip_today(r.tenant_id, r.new_trip) then
      perform app.notify_crew(r.tenant_id, r.new_trip, format('Thêm %s khách %s (chuyển từ chuyến %s)', r.k, coalesce(nullif(r.phone, ''), ''),
        coalesce(split_part(app.trip_label(r.tenant_id, r.old_trip), ' · ', 1), '?')));
    end if;
  end loop;
  -- lái xe báo khách thuê bao / khách báo hủy → người bán vé đó
  for r in select n.tenant_id, n.trip_id, n.crew_call, b.created_by, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone
           from new_rows n join old_rows o on o.id = n.id
           join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.crew_call in ('thue_bao', 'bao_huy') and o.crew_call is distinct from n.crew_call
           group by 1, 2, 3, 4, 5
  loop
    perform app.notify_user(r.tenant_id, r.created_by, 'lai_xe_bao', 'Lái xe báo · chuyến ' || coalesce(app.trip_label(r.tenant_id, r.trip_id), ''),
      format('Khách %s %s', coalesce(nullif(r.phone, ''), 'không SĐT'), case when r.crew_call = 'thue_bao' then 'thuê bao / không nghe máy' else 'báo hủy, cần xử lý vé' end),
      r.trip_id);
  end loop;
  return null;
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
create or replace function public.set_trip_vehicle_type(p_trip_id uuid, p_vehicle_type_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  if not exists (select 1 from public.vehicle_types where id = p_vehicle_type_id and tenant_id = v_tid) then
    raise exception 'Không tìm thấy loại xe' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.seat_inventory s where s.tenant_id = v_tid and s.trip_id = p_trip_id and s.status in ('giu', 'dat', 'da_tt')
               and not exists (select 1 from public.vehicle_type_seats v where v.tenant_id = v_tid
                                 and v.vehicle_type_id = p_vehicle_type_id and v.label = s.seat_label)) then
    raise exception 'Có vé đã bán ở ghế không có trên sơ đồ mới' using errcode = '22023';
  end if;
  update public.trips set vehicle_type_id = p_vehicle_type_id where id = p_trip_id and tenant_id = v_tid;
  if not found then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
end;
$$;

-- (bản trước tính năng, lấy từ 20261205100000 (bản mới nhất, bỏ phần vé cọc / giữ chỗ))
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
                   and s.status in ('giu', 'dat', 'da_tt')
                   and not exists (select 1 from public.vehicle_type_seats v where v.tenant_id = s.tenant_id
                                     and v.vehicle_type_id = v_type and v.label = s.seat_label)) then
        raise exception 'Xe khác loại sơ đồ ghế: có vé đã bán ở ghế không có trên xe mới' using errcode = '22023';
      end if;
      new.vehicle_type_id := v_type;
    end if;
  end if;
  return new;
end;
$$;

-- (bản trước tính năng, lấy từ 20261119110000_qr_chuyen_khoan.sql)
create or replace function public.pay_booking(p_booking_id uuid, p_ticket_ids uuid[], p_method text default 'tien_mat')
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_b public.bookings;
  v_total bigint;
  v_n int;
begin
  if v_tid is null or not app.has_permission('sell.add') then
    raise exception 'Không có quyền bán vé' using errcode = '42501';
  end if;
  if coalesce(p_method, '') not in ('tien_mat', 'chuyen_khoan') then
    raise exception 'Chọn tiền mặt hoặc chuyển khoản' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id and tenant_id = v_tid for update;
  if not found then
    raise exception 'Không tìm thấy đơn vé' using errcode = 'P0002';
  end if;
  perform app.release_expired(v_tid, null);
  with paid as (
    update public.seat_inventory set status = 'da_tt', paid_at = now(), paid_by = auth.uid(), hold_until = null, pay_method = p_method
    where tenant_id = v_tid and booking_id = p_booking_id and status = 'dat' and (p_ticket_ids is null or id = any (p_ticket_ids))
    returning price - coalesce(deposit, 0) as price
  )
  select coalesce(sum(price), 0), count(*) into v_total, v_n from paid;
  if v_n = 0 then
    if exists (select 1 from public.seat_inventory where tenant_id = v_tid and booking_id = p_booking_id and status = 'da_tt') then
      return 0;   -- đã thu rồi (bấm 2 lần)
    end if;
    raise exception 'Chỗ đặt đã hết hạn hoặc đã hủy' using errcode = '22023';
  end if;
  perform app.post_sale(v_tid, p_booking_id, v_total,
                        case p_method when 'chuyen_khoan' then 'Nhận chuyển khoản vé ' else 'Thu tiền vé ' end || v_b.code, p_method);
  return v_total;
end;
$$;

-- (bản trước tính năng, lấy từ 20261120280000_app_lai_xe_trang_thai_khach.sql)
create or replace function public.crew_collect(p_ticket_id uuid, p_method text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_s public.seat_inventory;
  v_code text;
  v_due int;
  v_m text := case when p_method = 'chuyen_khoan' then 'chuyen_khoan' else 'tien_mat' end;
begin
  select * into v_s from public.seat_inventory where id = p_ticket_id and tenant_id = v_tid for update;
  if v_tid is null or not found or not app.is_my_trip(v_s.trip_id) then
    raise exception 'Không tìm thấy vé' using errcode = 'P0002';
  end if;
  if v_s.status = 'da_tt' then return 0; end if;   -- đã thu (bấm 2 lần)
  if v_s.status <> 'dat' then raise exception 'Vé không còn hiệu lực' using errcode = '22023'; end if;
  v_due := greatest(v_s.price - coalesce(v_s.deposit, 0), 0);
  update public.seat_inventory set status = 'da_tt', paid_at = now(), paid_by = auth.uid(), hold_until = null, pay_method = v_m,
         boarded = true, no_show = false
  where id = p_ticket_id;
  select code into v_code from public.bookings where tenant_id = v_tid and id = v_s.booking_id;
  if v_due > 0 then
    perform app.post_sale(v_tid, v_s.booking_id, v_due,
      'Thu trên xe vé ' || coalesce(v_code, '') || ' ghế ' || v_s.seat_label || case when v_m = 'chuyen_khoan' then ' (chuyển khoản)' else '' end, v_m);
  end if;
  return v_due;
end;
$$;

-- (bản trước tính năng, lấy từ 20261119430000_don_nhat_ky.sql)
create or replace function app.svc_purge_audit()
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  delete from public.audit_logs a
  where a.created_at < now() - make_interval(days => greatest(30, case when a.tenant_id is null then 90
                                                                 else app.setting_int(a.tenant_id, 'nhat_ky.giu_ngay', 90) end));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- (bản trước tính năng, lấy từ 20261119090000_ban_ve_quay.sql)
create or replace function app.release_expired(p_tenant uuid, p_trip uuid default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare v_n int;
begin
  update public.seat_inventory set status = 'het_han'
  where (p_tenant is null or tenant_id = p_tenant) and (p_trip is null or trip_id = p_trip)
    and status in ('giu', 'dat') and hold_until is not null and hold_until < now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- (bản trước tính năng, lấy từ 20261122140000_bang_gia_ve.sql)
create or replace function app.reindex_route_seats(p_tenant uuid, p_route uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.seat_inventory s set from_idx = s.from_idx + 100000, to_idx = s.to_idx + 100000
  from public.trips t
  where t.tenant_id = s.tenant_id and t.id = s.trip_id and t.tenant_id = p_tenant and t.route_id = p_route
    and not app.trip_locked(t.tenant_id, t.id) and s.status in ('giu', 'dat', 'da_tt')
    and app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id) is not null
    and app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id) is not null
    and (s.from_idx, s.to_idx) is distinct from (app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
                                                 app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id));
  update public.seat_inventory s
  set from_idx = app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
      to_idx = app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id)
  from public.trips t
  where t.tenant_id = s.tenant_id and t.id = s.trip_id and t.tenant_id = p_tenant and t.route_id = p_route
    and not app.trip_locked(t.tenant_id, t.id)
    and app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id) is not null
    and app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id) is not null
    and (s.from_idx, s.to_idx) is distinct from (app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
                                                 app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id));
end;
$$;
