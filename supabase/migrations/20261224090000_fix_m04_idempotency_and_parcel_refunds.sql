-- M04: serialize idempotent creates and preserve the actual refund channel for parcel cancellation.
-- No production data is rewritten. Existing 4-argument set_shipment_status remains compatible (cash default);
-- updated clients pass the explicit refund method.

do $$
declare v text;
begin
  v := pg_get_functiondef('public.create_shipment(jsonb, text, uuid)'::regprocedure);
  if position('pg_advisory_xact_lock' in v) > 0 then return; end if;
  v := replace(v,
    E'  if p_request_id is not null then\n',
    E'  if p_request_id is not null then\n    perform pg_advisory_xact_lock(hashtextextended(v_tid::text || '':shipment:'' || p_request_id::text, 0));\n');
  if position('pg_advisory_xact_lock' in v) = 0 then raise exception 'Could not add shipment idempotency lock'; end if;
  execute v;
end;
$$;

do $$
declare v text;
begin
  v := pg_get_functiondef('public.hold_seat(uuid, text, uuid, uuid, uuid, uuid)'::regprocedure);
  if position('pg_advisory_xact_lock' in v) > 0 then return; end if;
  v := replace(v,
    E'  if p_request_id is not null then\n',
    E'  if p_request_id is not null then\n    perform pg_advisory_xact_lock(hashtextextended(v_tid::text || '':hold:'' || p_request_id::text, 0));\n');
  if position('pg_advisory_xact_lock' in v) = 0 then raise exception 'Could not add seat-hold idempotency lock'; end if;
  execute v;
end;
$$;

do $q$
declare v text;
begin
  v := pg_get_functiondef('public.sync_offline_sale(uuid, text, uuid, text[], uuid, uuid, integer, text, text, text, timestamp with time zone)'::regprocedure);
  if position('pg_advisory_xact_lock' in v) > 0 then return; end if;
  v := replace(v,
    '  select * into v_b from public.bookings where tenant_id = v_tid and offline_key = p_key;',
    E'  perform pg_advisory_xact_lock(hashtextextended(v_tid::text || '':offline:'' || p_key::text, 0));\n  select * into v_b from public.bookings where tenant_id = v_tid and offline_key = p_key;');
  if position('pg_advisory_xact_lock' in v) = 0 then raise exception 'Could not add offline-sale idempotency lock'; end if;
  execute v;
end;
$q$;

do $q$
declare v text;
begin
  v := pg_get_functiondef('public.sync_offline_sale(uuid, text, uuid, text[], uuid, uuid, integer, text, text, text, timestamp with time zone)'::regprocedure);
  if position('Không chọn trùng ghế trong cùng đơn' in v) > 0 then return; end if;
  v := replace(v,
    '  if p_price is null or p_price < 0 or p_price > 10000000 then',
    E'  if exists (select 1 from unnest(p_seats) as x(label) group by upper(trim(label)) having count(*) > 1) then\n'
    || E'    raise exception ''Không chọn trùng ghế trong cùng đơn'' using errcode = ''22023'';\n'
    || E'  end if;\n'
    || '  if p_price is null or p_price < 0 or p_price > 10000000 then');
  if position('Không chọn trùng ghế trong cùng đơn' in v) = 0 then raise exception 'Could not add duplicate-seat validation'; end if;
  execute v;
end;
$q$;

do $q$
declare v text;
begin
  v := pg_get_functiondef('public.sync_offline_sale(uuid, text, uuid, text[], uuid, uuid, integer, text, text, text, timestamp with time zone)'::regprocedure);
  if position('Ghế trong đơn offline không hợp lệ' in v) > 0 then return; end if;
  v := replace(v,
    '  if exists (select 1 from unnest(p_seats) as x(label) group by upper(trim(label)) having count(*) > 1) then',
    E'  if exists (select 1 from unnest(p_seats) as x(label) where nullif(trim(label), '''') is null) then\n'
    || E'    raise exception ''Ghế trong đơn offline không hợp lệ'' using errcode = ''22023'';\n'
    || E'  end if;\n'
    || '  if exists (select 1 from unnest(p_seats) as x(label) group by upper(trim(label)) having count(*) > 1) then');
  if position('Ghế trong đơn offline không hợp lệ' in v) = 0 then raise exception 'Could not add offline seat validation'; end if;
  execute v;
end;
$q$;


create or replace function public.set_shipment_status(
  p_id uuid, p_status text, p_trip_id uuid, p_reason text, p_refund_method text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_s public.shipments;
  v_txn uuid;
  v_refund_account text;
begin
  select * into v_s
  from public.shipments
  where id = p_id and tenant_id = v_tid
  for update;

  if v_tid is null or not found or not (
    app.has_permission('parcel.manage')
    or app.has_permission('trip.manage')
    or (v_s.trip_id is not null and app.is_my_trip(v_s.trip_id))
  ) then
    raise exception 'Không tìm thấy phiếu gửi hàng' using errcode = 'P0002';
  end if;

  if v_s.status in ('giao', 'huy') then
    raise exception 'Phiếu đã giao hoặc đã hủy' using errcode = '22023';
  end if;

  if p_status = 'tren_xe' then
    if p_trip_id is not null and not exists (
      select 1 from public.trips where id = p_trip_id and tenant_id = v_tid and status = 'mo'
    ) then
      raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
    end if;
    if coalesce(p_trip_id, v_s.trip_id) is null then
      raise exception 'Chọn chuyến chở hàng' using errcode = '22023';
    end if;
    update public.shipments
      set status = 'tren_xe', trip_id = coalesce(p_trip_id, trip_id)
      where id = p_id and tenant_id = v_tid;
  elsif p_status = 'den' then
    update public.shipments set status = 'den'
    where id = p_id and tenant_id = v_tid;
  elsif p_status = 'huy' then
    if not app.has_permission('parcel.manage') then
      raise exception 'Không có quyền hủy phiếu' using errcode = '42501';
    end if;
    if nullif(trim(p_reason), '') is null then
      raise exception 'Nhập lý do hủy' using errcode = '22023';
    end if;

    if v_s.fee_paid_at is not null and v_s.fee > 0 then
      if coalesce(p_refund_method, '') not in ('tien_mat', 'chuyen_khoan') then
        raise exception 'Chọn cách hoàn cước' using errcode = '22023';
      end if;
      v_refund_account := case p_refund_method
        when 'chuyen_khoan' then 'ngan_hang'
        else 'tien_mat'
      end;

      insert into public.ledger_transactions (tenant_id, kind, shipment_id, note, created_by)
      values (v_tid, 'gui_hang_hoan_cuoc', p_id, 'Hủy phiếu ' || v_s.code || ': hoàn cước', auth.uid())
      returning id into v_txn;

      insert into public.ledger_lines (tenant_id, txn_id, account, holder_id, debit, credit)
      values
        (v_tid, v_txn, 'doanh_thu_hang', null, v_s.fee::bigint, 0),
        (v_tid, v_txn, v_refund_account, auth.uid(), 0, v_s.fee::bigint);
    end if;

    update public.shipments
      set status = 'huy', cancel_reason = trim(p_reason)
      where id = p_id and tenant_id = v_tid;
  else
    raise exception 'Trạng thái không hợp lệ' using errcode = '22023';
  end if;
end;
$$;

-- Backward compatibility for older clients that still call the 4-argument RPC.
create or replace function public.set_shipment_status(p_id uuid, p_status text, p_trip_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.set_shipment_status(p_id, p_status, p_trip_id, p_reason, 'tien_mat');
end;
$$;

revoke execute on function public.set_shipment_status(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.set_shipment_status(uuid, text, uuid, text, text) to authenticated, service_role;
revoke execute on function public.set_shipment_status(uuid, text, uuid, text) from public, anon;
grant execute on function public.set_shipment_status(uuid, text, uuid, text) to authenticated, service_role;

-- Passenger and booking reads must follow module permissions, not tenant membership alone.
-- Drivers without sell/trip access can only read rows belonging to trips assigned to them.
alter policy bookings_select on public.bookings
using (
  tenant_id = app.current_tenant_id()
  and (
    app.has_permission('sell.view')
    or app.has_permission('sell.add')
    or app.has_permission('sell.edit')
    or app.has_permission('sell.delete')
    or app.has_permission('trip.view')
    or app.has_permission('trip.edit')
    or exists (
      select 1
      from public.seat_inventory s
      where s.tenant_id = bookings.tenant_id
        and s.booking_id = bookings.id
        and app.is_my_trip(s.trip_id)
    )
  )
);

alter policy seat_inventory_select on public.seat_inventory
using (
  tenant_id = app.current_tenant_id()
  and (
    app.has_permission('sell.view')
    or app.has_permission('sell.add')
    or app.has_permission('sell.edit')
    or app.has_permission('sell.delete')
    or app.has_permission('trip.view')
    or app.has_permission('trip.edit')
    or app.is_my_trip(trip_id)
  )
);


-- Gửi tại, Nhận tại và Người trả cước đều phải hợp lệ ở tầng RPC, không chỉ dựa vào HTML required.
do $q$
declare v text;
begin
  v := pg_get_functiondef('public.create_shipment(jsonb, text, uuid)'::regprocedure);
  v := replace(v,
    $old$  if (nullif(p ->> 'from_stop_id', '') is not null
      and not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'from_stop_id')::uuid))
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = nullif(p ->> 'to_stop_id', '')::uuid) then
    raise exception 'Chọn nơi nhận' using errcode = '22023';
  end if;$old$,
    $new$  if nullif(p ->> 'from_stop_id', '') is null
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'from_stop_id')::uuid)
     or nullif(p ->> 'to_stop_id', '') is null
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'to_stop_id')::uuid) then
    raise exception 'Bắt buộc chọn Gửi tại và Nhận tại hợp lệ' using errcode = '22023';
  end if;
  if (p ->> 'from_stop_id')::uuid = (p ->> 'to_stop_id')::uuid then
    raise exception 'Nơi gửi và nơi nhận phải khác nhau' using errcode = '22023';
  end if;$new$);
  if position('Bắt buộc chọn Gửi tại và Nhận tại hợp lệ' in v) = 0 then
    raise exception 'Could not enforce required shipment origin and destination';
  end if;
  execute v;
end;
$q$;

do $q$
declare v text;
begin
  v := pg_get_functiondef('public.update_shipment(uuid, jsonb, text)'::regprocedure);
  v := replace(v,
    $old$  if nullif(p ->> 'from_stop_id', '') is not null
     and not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'from_stop_id')::uuid) then
    raise exception 'Không tìm thấy nơi gửi' using errcode = 'P0002';
  end if;$old$,
    $new$  if p ? 'from_stop_id' and (nullif(p ->> 'from_stop_id', '') is null
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'from_stop_id')::uuid)) then
    raise exception 'Không tìm thấy nơi gửi' using errcode = 'P0002';
  end if;
  if p ? 'to_stop_id' and (nullif(p ->> 'to_stop_id', '') is null
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'to_stop_id')::uuid)) then
    raise exception 'Không tìm thấy nơi nhận' using errcode = 'P0002';
  end if;
  if coalesce(nullif(p ->> 'from_stop_id', '')::uuid, v_s.from_stop_id)
     = coalesce(nullif(p ->> 'to_stop_id', '')::uuid, v_s.to_stop_id) then
    raise exception 'Nơi gửi và nơi nhận phải khác nhau' using errcode = '22023';
  end if;$new$);
  if position('Không tìm thấy nơi nhận' in v) = 0 then
    raise exception 'Could not validate optional destination updates';
  end if;
  v := replace(v,
    $old$      from_stop_id = case when p ? 'from_stop_id' then nullif(p ->> 'from_stop_id', '')::uuid else from_stop_id end,
      sender_name = nullif(trim(p ->> 'sender_name'), ''),$old$,
    $new$      from_stop_id = case when p ? 'from_stop_id' then (p ->> 'from_stop_id')::uuid else from_stop_id end,
      to_stop_id = case when p ? 'to_stop_id' then (p ->> 'to_stop_id')::uuid else to_stop_id end,
      sender_name = nullif(trim(p ->> 'sender_name'), ''),$new$);
  if position('to_stop_id = case when p ?' in v) = 0 then
    raise exception 'Could not add destination update';
  end if;
  execute v;
end;
$q$;
