-- =====================================================================
-- Phiếu đổ dầu tạo từ ảnh: chỉ lưu 1 lần.
-- Nếu cùng loại, cùng xe, cùng ngày, cùng số lít (2 số lẻ), cùng đơn giá đã có phiếu thì không lưu thêm (báo lỗi, bỏ qua).
-- Chỉ áp dụng khi app gửi p.nguon = 'anh'. Nhập tay, duyệt phiếu lái xe và nhập sổ cũ không đi qua kiểm tra này.
-- Viết lại save_fuel theo đúng trạng thái sau migration giá dầu (có market_price); chỉ thêm khối kiểm tra trùng.
-- =====================================================================
create or replace function public.save_fuel(p_id uuid, p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'bon');
  v_veh uuid := nullif(p ->> 'vehicle_id', '')::uuid;
  v_drv uuid := nullif(p ->> 'driver_id', '')::uuid;
  v_dup text;
begin
  if v_tid is null or not app.has_permission('vehicle.manage') then
    raise exception 'Không có quyền quản lý xe' using errcode = '42501';
  end if;
  if v_kind not in ('nhap', 'bon', 'ngoai') then raise exception 'Loại phiếu không hợp lệ' using errcode = '22023'; end if;
  if nullif(p ->> 'entry_date', '') is null then raise exception 'Nhập ngày' using errcode = '22023'; end if;
  if coalesce(nullif(p ->> 'liters', '')::numeric, 0) <= 0 then raise exception 'Nhập số lít' using errcode = '22023'; end if;
  if v_kind = 'nhap' then v_veh := null; v_drv := null;
    if nullif(p ->> 'unit_price', '') is null then raise exception 'Nhập đơn giá dầu nhập bồn' using errcode = '22023'; end if;
  elsif v_veh is null then raise exception 'Chọn xe' using errcode = '22023';
  end if;
  if v_veh is not null and not exists (select 1 from public.vehicles where tenant_id = v_tid and id = v_veh) then
    raise exception 'Không tìm thấy xe' using errcode = 'P0002';
  end if;
  if v_drv is not null and not exists (select 1 from public.staff_members where tenant_id = v_tid and id = v_drv) then
    raise exception 'Không tìm thấy lái xe' using errcode = 'P0002';
  end if;
  if p_id is not null and not exists (select 1 from public.fuel_entries where tenant_id = v_tid and id = p_id) then
    raise exception 'Không tìm thấy phiếu' using errcode = 'P0002';
  end if;
  if p_id is not null and (select kind from public.fuel_entries where tenant_id = v_tid and id = p_id) <> v_kind then
    raise exception 'Không đổi loại phiếu được, hãy xóa và tạo phiếu mới' using errcode = '22023';
  end if;
  -- Phiếu từ ảnh: đã có phiếu cùng loại, xe, ngày, số lít (2 số lẻ), đơn giá thì không lưu thêm
  if p_id is null and coalesce(p ->> 'nguon', '') = 'anh' then
    select code into v_dup from public.fuel_entries
     where tenant_id = v_tid and kind = v_kind and vehicle_id is not distinct from v_veh
       and entry_date = (p ->> 'entry_date')::date
       and liters = round((p ->> 'liters')::numeric, 2)
       and unit_price is not distinct from nullif(p ->> 'unit_price', '')::bigint
     limit 1;
    if v_dup is not null then
      raise exception 'Phiếu này đã có trong sổ (phiếu %), không lưu lại', v_dup using errcode = 'P0003';
    end if;
  end if;
  insert into public.fuel_entries (id, tenant_id, code, kind, entry_date, entry_time, vehicle_id, driver_id, odo_km, liters, unit_price, supplier, invoice_no, note, files, market_price)
  values (v_id, v_tid, nullif(trim(p ->> 'code'), ''), v_kind, (p ->> 'entry_date')::date, nullif(p ->> 'entry_time', '')::time, v_veh, v_drv,
          nullif(p ->> 'odo_km', '')::int, (p ->> 'liters')::numeric, nullif(p ->> 'unit_price', '')::bigint,
          nullif(trim(p ->> 'supplier'), ''), nullif(trim(p ->> 'invoice_no'), ''), nullif(trim(p ->> 'note'), ''),
          coalesce(array(select jsonb_array_elements_text(p -> 'files')), '{}'), coalesce((p ->> 'market_price')::boolean, false))
  on conflict (id) do update set entry_date = excluded.entry_date, entry_time = excluded.entry_time, vehicle_id = excluded.vehicle_id,
    driver_id = excluded.driver_id, odo_km = excluded.odo_km, liters = excluded.liters, unit_price = excluded.unit_price,
    supplier = excluded.supplier, invoice_no = excluded.invoice_no, note = excluded.note, files = excluded.files, market_price = excluded.market_price;
  return v_id;
end;
$$;

revoke execute on function public.save_fuel(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_fuel(uuid, jsonb) to authenticated;
