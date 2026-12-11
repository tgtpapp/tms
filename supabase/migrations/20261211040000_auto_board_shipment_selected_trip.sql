-- Khi nhân viên chọn chuyến ngay lúc nhận hàng, phiếu được gắn đúng chuyến và chuyển trạng thái Đã lên xe ngay.
-- Không chọn chuyến thì phiếu vẫn ở trạng thái Đã nhận, chờ xếp xe sau.
create or replace function public.create_shipment(p jsonb, p_method text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
  v_code text;
  v_trip public.trips;
  v_fee int;
  v_payer text := coalesce(p ->> 'fee_payer', 'nguoi_gui');
begin
  if v_tid is null or not app.has_permission('parcel.add') then
    raise exception 'Không có quyền gửi hàng' using errcode = '42501';
  end if;
  if p_request_id is not null then
    select id, code into v_id, v_code from public.shipments where tenant_id = v_tid and request_id = p_request_id;
    if found then return jsonb_build_object('id', v_id, 'code', v_code, 'repeated', true); end if;
  end if;
  if nullif(p ->> 'trip_id', '') is not null then
    select * into v_trip from public.trips where id = (p ->> 'trip_id')::uuid and tenant_id = v_tid and status = 'mo';
    if not found then
      raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
    end if;
  end if;
  if (nullif(p ->> 'from_stop_id', '') is not null
      and not exists (select 1 from public.stops where tenant_id = v_tid and id = (p ->> 'from_stop_id')::uuid))
     or not exists (select 1 from public.stops where tenant_id = v_tid and id = nullif(p ->> 'to_stop_id', '')::uuid) then
    raise exception 'Chọn nơi nhận' using errcode = '22023';
  end if;
  if v_payer not in ('nguoi_gui', 'nguoi_nhan') then
    raise exception 'Chọn người trả cước' using errcode = '22023';
  end if;
  if v_payer = 'nguoi_gui' and coalesce(p_method, '') not in ('tien_mat', 'chuyen_khoan') then
    raise exception 'Chọn cách thu cước' using errcode = '22023';
  end if;
  v_fee := coalesce((p ->> 'fee')::int, -1);
  begin
    insert into public.shipments (tenant_id, code, trip_id, service_date, from_stop_id, to_stop_id, sender_name, sender_phone,
                                  receiver_name, receiver_phone, description, packages, weight_kg, declared_value, fee, fee_payer,
                                  fee_paid_at, cod_amount, note, request_id, created_by, status)
    values (v_tid, app.new_shipment_code(v_tid), v_trip.id, coalesce(v_trip.service_date, nullif(p ->> 'service_date', '')::date, app.local_today()),
            nullif(p ->> 'from_stop_id', '')::uuid, (p ->> 'to_stop_id')::uuid, nullif(trim(p ->> 'sender_name'), ''),
            nullif(regexp_replace(coalesce(p ->> 'sender_phone', ''), '[^0-9]', '', 'g'), ''), nullif(trim(p ->> 'receiver_name'), ''),
            nullif(regexp_replace(coalesce(p ->> 'receiver_phone', ''), '[^0-9]', '', 'g'), ''), nullif(trim(coalesce(p ->> 'description', '')), ''),
            coalesce((p ->> 'packages')::int, 1), nullif(p ->> 'weight_kg', '')::numeric, nullif(p ->> 'declared_value', '')::int,
            v_fee, v_payer, case when v_payer = 'nguoi_gui' then now() end, coalesce((p ->> 'cod_amount')::int, 0),
            nullif(trim(p ->> 'note'), ''), p_request_id, auth.uid(), case when v_trip.id is not null then 'tren_xe' else 'nhan' end)
    returning id, code into v_id, v_code;
  exception when check_violation then
    raise exception 'Kiểm tra lại: SĐT người gửi / nhận 10 số, mô tả hàng, số kiện, cước, thu hộ' using errcode = '22023';
  end;
  if v_payer = 'nguoi_gui' then
    perform app.post_parcel(v_tid, v_id, 'cuoc', v_fee, p_method, 'Cước gửi hàng ' || v_code);
  end if;
  return jsonb_build_object('id', v_id, 'code', v_code, 'repeated', false);
end;
$function$;
