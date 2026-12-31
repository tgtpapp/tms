-- Vexere ticket snapshot safety: serialize with trip departure, validate all source identities
-- before writes, and never mass-cancel tickets from a partial/ambiguous snapshot.
-- Replaces the ticket RPC body originally introduced in 20261207000000.
-- Existing ticket, booking, payment and shipment rows are never deleted by this migration.
-- =====================================================================
-- Khóa xuất bến cho đồng bộ vé Vexere (bổ sung cho 20261207000000):
-- chuyến đã có departed_at thì sync_vexere_tickets phải từ chối toàn bộ,
-- kể cả khi status còn 'mo'. Trước đây hàm chỉ chặn status <> 'mo' nên
-- vé vẫn tạo/cập nhật/hủy được trên chuyến đã chạy — trái quy tắc
-- "khóa xuất bến" và làm mất đối soát sau xuất bến.
-- Đồng thời khóa dòng chuyến (FOR UPDATE) để tuần tự hóa với thao tác
-- xuất bến / sync_vexere_day đang giữ khóa chuyến.
-- Phần còn lại giữ nguyên 20261207000000_ve_vexere_khoa_ghe_sdt.sql.
-- =====================================================================

create or replace function public.sync_vexere_tickets(p_trip_id uuid, p_tickets jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_trip public.trips;
  v_first uuid; v_last uuid;
  e jsonb;
  v_ref text; v_tt text; v_label text; v_from uuid; v_to uuid; v_fi int; v_ti int;
  v_price int; v_dep bigint; v_phone text; v_name text; v_note text; v_status text; v_don text; v_tra text;
  v_b uuid; v_row public.seat_inventory;
  v_sk text; v_phone_k text;
  v_seen text[] := '{}';
  v_new int := 0; v_upd int := 0; v_huy int := 0; v_same int := 0; v_n int;
  v_err jsonb := '[]'::jsonb;
begin
  if v_tid is null or not app.has_permission('sell.add') then
    raise exception 'Không có quyền bán vé' using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = p_trip_id and tenant_id = v_tid for update;
  if not found then raise exception 'Không tìm thấy chuyến' using errcode = 'P0002'; end if;
  if v_trip.status <> 'mo' then raise exception 'Chuyến đã hủy' using errcode = '22023'; end if;
  if v_trip.departed_at is not null then raise exception 'Chuyến đã xuất bến' using errcode = '22023'; end if;
  if v_trip.vehicle_type_id is null then
    raise exception 'Chuyến chưa có sơ đồ ghế' using errcode = '22023';
  end if;
  if jsonb_typeof(p_tickets) is distinct from 'array' then
    raise exception 'Danh sách vé không hợp lệ' using errcode = '22023';
  end if;

  -- Validate the entire snapshot before the first write. A partial/malformed
  -- snapshot must never be interpreted as "missing tickets" by the final sweep.
  if exists (
    select 1
    from jsonb_array_elements(p_tickets) as x(ticket)
    where jsonb_typeof(x.ticket) is distinct from 'object'
       or coalesce(x.ticket ->> 'tt', '') not in ('tt', 'coc', 'giu', 'huy')
       or (
         nullif(trim(x.ticket ->> 'id'), '') is null
         and nullif(app.seat_key(coalesce(x.ticket ->> 'ghe', '')), '') is null
       )
  ) then
    raise exception 'Snapshot vé Vexere thiếu định danh/ghế hoặc có trạng thái không hợp lệ; không ghi dữ liệu' using errcode = '22023';
  end if;

  -- A repeated source identity or repeated active seat makes the snapshot
  -- ambiguous. Fail before writes instead of creating duplicate tickets.
  if exists (
    select 1
    from (
      select case
        when nullif(trim(x.ticket ->> 'id'), '') is not null
          then 'id:' || trim(x.ticket ->> 'id')
        else 'seat:' || app.seat_key(coalesce(x.ticket ->> 'ghe', ''))
             || ':' || coalesce(regexp_replace(coalesce(x.ticket ->> 'sdt', ''), '[^0-9]', '', 'g'), '')
      end as source_key
      from jsonb_array_elements(p_tickets) as x(ticket)
    ) identities
    group by source_key
    having count(*) > 1
  ) then
    raise exception 'Snapshot vé Vexere có định danh trùng; không ghi dữ liệu' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_tickets) as x(ticket)
    where x.ticket ->> 'tt' in ('tt', 'coc', 'giu')
    group by app.seat_key(coalesce(x.ticket ->> 'ghe', ''))
    having count(*) > 1
  ) then
    raise exception 'Snapshot vé Vexere có nhiều vé cùng ghế; không ghi dữ liệu' using errcode = '22023';
  end if;

  -- điểm đầu / cuối theo chiều chạy (dùng khi không nhận ra điểm đón / trả)
  select stop_id into v_first from public.route_stops where tenant_id = v_tid and route_id = v_trip.route_id
  order by case when v_trip.direction = 'di' then seq else -seq end limit 1;
  select stop_id into v_last from public.route_stops where tenant_id = v_tid and route_id = v_trip.route_id
  order by case when v_trip.direction = 'di' then -seq else seq end limit 1;
  if v_first is null or v_first = v_last then
    raise exception 'Tuyến chưa có điểm dừng' using errcode = '22023';
  end if;

  for e in select x from jsonb_array_elements(p_tickets) x loop
    -- khóa vé: mã vé Vexere nếu có; không có thì theo chuyến + ghế + SĐT
    v_sk := app.seat_key(coalesce(e ->> 'ghe', ''));
    v_phone_k := nullif(regexp_replace(coalesce(e ->> 'sdt', ''), '[^0-9]', '', 'g'), '');
    if nullif(trim(e ->> 'id'), '') is not null then
      v_ref := 'vexere:' || trim(e ->> 'id');
    elsif v_sk is null or v_sk = '' then
      v_err := v_err || jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Thiếu ký hiệu ghế');
      continue;
    else
      v_ref := 'vexere:' || p_trip_id::text || ':' || v_sk || ':' || coalesce(v_phone_k, '');
    end if;
    v_seen := v_seen || v_ref;
    v_tt := coalesce(e ->> 'tt', '');
    v_b := null; v_row := null;
    select id into v_b from public.bookings where tenant_id = v_tid and ext_ref = v_ref;
    -- vé cũ (khóa bằng mã vé) của đúng ghế + SĐT trong chuyến này: gán khóa mới, không tạo bản sao
    if v_b is null and nullif(trim(e ->> 'id'), '') is null and v_phone_k is not null then
      select s.booking_id into v_b from public.seat_inventory s
        join public.bookings bk on bk.tenant_id = s.tenant_id and bk.id = s.booking_id
      where s.tenant_id = v_tid and s.trip_id = p_trip_id and app.seat_key(s.seat_label) = v_sk
        and s.passenger_phone = v_phone_k and bk.channel = 'vexere' and s.status in ('giu', 'dat', 'da_tt')
      order by s.created_at desc limit 1;
      if v_b is not null then
        update public.bookings set ext_ref = v_ref where id = v_b and tenant_id = v_tid;
      end if;
    end if;
    if v_b is not null then
      select * into v_row from public.seat_inventory
      where tenant_id = v_tid and booking_id = v_b and status in ('giu', 'dat', 'da_tt') order by created_at desc limit 1;
    end if;

    if v_tt not in ('tt', 'coc', 'giu') then          -- vé hủy trên Vexere
      if v_row.id is not null then
        update public.seat_inventory set status = 'huy' where id = v_row.id;
        v_huy := v_huy + 1;
      end if;
      continue;
    end if;

    -- ghế: theo ký hiệu (A2 = A02), không có thì theo vị trí tầng / hàng / cột
    select label into v_label from public.vehicle_type_seats
    where tenant_id = v_tid and vehicle_type_id = v_trip.vehicle_type_id and is_sellable
      and app.seat_key(label) = app.seat_key(e ->> 'ghe') limit 1;
    if v_label is null and (e ->> 'hang') ~ '^\d+$' and (e ->> 'cot') ~ '^\d+$' then
      select label into v_label from public.vehicle_type_seats
      where tenant_id = v_tid and vehicle_type_id = v_trip.vehicle_type_id and is_sellable
        and deck = coalesce(nullif(e ->> 'tang', '')::int, 1) and row_no = (e ->> 'hang')::int and col_no = (e ->> 'cot')::int;
    end if;
    if v_label is null then
      v_err := v_err || jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Ghế không có trên sơ đồ xe của chuyến');
      continue;
    end if;

    -- điểm đón / trả: theo mã hoặc tên điểm trên tuyến, không nhận ra thì lấy đầu / cuối tuyến
    select rs.stop_id into v_from from public.route_stops rs join public.stops s on s.tenant_id = rs.tenant_id and s.id = rs.stop_id
    where rs.tenant_id = v_tid and rs.route_id = v_trip.route_id
      and (upper(s.code) = upper(coalesce(e ->> 'tu_ma', '')) or app.stop_key(s.name) = app.stop_key(e ->> 'tu_ten')) limit 1;
    select rs.stop_id into v_to from public.route_stops rs join public.stops s on s.tenant_id = rs.tenant_id and s.id = rs.stop_id
    where rs.tenant_id = v_tid and rs.route_id = v_trip.route_id
      and (upper(s.code) = upper(coalesce(e ->> 'den_ma', '')) or app.stop_key(s.name) = app.stop_key(e ->> 'den_ten')) limit 1;
    v_from := coalesce(v_from, v_first); v_to := coalesce(v_to, v_last);
    v_fi := app.stop_idx(v_tid, v_trip.route_id, v_trip.direction, v_from);
    v_ti := app.stop_idx(v_tid, v_trip.route_id, v_trip.direction, v_to);
    if v_fi is null or v_ti is null or v_ti <= v_fi then
      v_from := v_first; v_to := v_last;
      v_fi := app.stop_idx(v_tid, v_trip.route_id, v_trip.direction, v_from);
      v_ti := app.stop_idx(v_tid, v_trip.route_id, v_trip.direction, v_to);
    end if;

    v_price := case when (e ->> 'gia') ~ '^\d+$' and (e ->> 'gia')::bigint between 1 and 100000000 then (e ->> 'gia')::int end;
    if v_price is null then
      begin
        v_price := public.fare_for(v_trip.route_id, v_from, v_to, v_trip.service_date);
      exception when others then v_price := 0;
      end;
    end if;
    v_dep := case when v_tt = 'coc' and (e ->> 'coc') ~ '^\d+$' then least((e ->> 'coc')::bigint, v_price) else 0 end;
    v_phone := nullif(regexp_replace(coalesce(e ->> 'sdt', ''), '[^0-9]', '', 'g'), '');
    v_name := nullif(left(trim(coalesce(e ->> 'ten', '')), 120), '');
    v_note := nullif(left(trim(coalesce(e ->> 'ghi_chu', '')), 300), '');
    v_don := nullif(left(trim(coalesce(e ->> 'don', '')), 300), '');
    v_tra := nullif(left(trim(coalesce(e ->> 'tra', '')), 300), '');
    v_status := case when v_tt = 'tt' then 'da_tt' else 'dat' end;

    if v_row.id is not null and v_row.trip_id = p_trip_id then
      if v_row.seat_label = v_label and v_row.from_stop_id = v_from and v_row.to_stop_id = v_to and v_row.status = v_status
         and v_row.price = v_price and v_row.deposit = v_dep and v_row.passenger_phone is not distinct from v_phone
         and v_row.passenger_name is not distinct from v_name and v_row.pickup_note is not distinct from v_don
         and v_row.dropoff_note is not distinct from v_tra
         and (select note from public.bookings where id = v_b) is not distinct from v_note then
        v_same := v_same + 1;
        continue;
      end if;
      begin
        update public.seat_inventory set seat_label = v_label, from_stop_id = v_from, to_stop_id = v_to, from_idx = v_fi, to_idx = v_ti,
          price = v_price, deposit = v_dep, status = v_status, hold_until = null,
          keep_reason = case v_tt when 'tt' then null when 'coc' then 'Vexere: cọc' else 'Vexere: giữ chỗ' end,
          paid_at = case when v_status = 'da_tt' then coalesce(paid_at, now()) end,
          paid_by = case when v_status = 'da_tt' then coalesce(paid_by, auth.uid()) end,
          passenger_name = v_name, passenger_phone = v_phone, pickup_note = v_don, dropoff_note = v_tra
        where id = v_row.id;
        update public.bookings set customer_phone = v_phone, customer_name = v_name, note = v_note where id = v_b;
        v_upd := v_upd + 1;
      exception when exclusion_violation then
        v_err := v_err || jsonb_build_object('ghe', v_label, 'loi', 'Ghế đã có người trên TMS, không đổi được');
      end;
      continue;
    end if;

    begin
      if v_row.id is not null then          -- vé chuyển sang chuyến khác trên Vexere
        update public.seat_inventory set status = 'huy' where id = v_row.id;
      end if;
      if v_b is null then
        insert into public.bookings (tenant_id, code, channel, ext_ref, customer_phone, customer_name, note, created_by)
        values (v_tid, app.new_booking_code(v_tid), 'vexere', v_ref, v_phone, v_name, v_note, auth.uid())
        returning id into v_b;
      end if;
      insert into public.seat_inventory (tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id, from_idx, to_idx,
                                         price, deposit, status, hold_until, keep_reason, paid_at, paid_by,
                                         passenger_name, passenger_phone, pickup_note, dropoff_note, created_by)
      values (v_tid, v_b, p_trip_id, v_label, v_from, v_to, v_fi, v_ti, v_price, v_dep, v_status, null,
              case v_tt when 'tt' then null when 'coc' then 'Vexere: cọc' else 'Vexere: giữ chỗ' end,
              case when v_status = 'da_tt' then now() end, case when v_status = 'da_tt' then auth.uid() end,
              v_name, v_phone, v_don, v_tra, auth.uid());
      v_new := v_new + 1;
    exception when exclusion_violation then
      v_err := v_err || jsonb_build_object('ghe', v_label, 'loi', 'Ghế đã bán ở TMS, không ghi đè');
    end;
  end loop;

  -- A row-level error (e.g. an unknown seat or a seat already held at the counter)
  -- means this response is not a complete authoritative snapshot. Keep all unseen
  -- existing Vexere tickets untouched; only sweep when every row was applied cleanly.
  if jsonb_array_length(v_err) = 0 and jsonb_array_length(p_tickets) > 0 then
    update public.seat_inventory s set status = 'huy'
    from public.bookings b
    where s.tenant_id = v_tid and s.trip_id = p_trip_id and s.status in ('giu', 'dat', 'da_tt')
      and b.tenant_id = s.tenant_id and b.id = s.booking_id and b.channel = 'vexere' and b.ext_ref is not null
      and not (b.ext_ref = any (v_seen));
    get diagnostics v_n = row_count;
    v_huy := v_huy + v_n;
  end if;

  return jsonb_build_object(
    'moi', v_new,
    'cap_nhat', v_upd,
    'huy', v_huy,
    'giu_nguyen', v_same,
    'loi', v_err,
    'quet_huy_bo_qua', jsonb_array_length(v_err) > 0 or jsonb_array_length(p_tickets) = 0
  );
end;
$$;

revoke execute on function public.sync_vexere_tickets(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sync_vexere_tickets(uuid, jsonb) to authenticated, service_role;
