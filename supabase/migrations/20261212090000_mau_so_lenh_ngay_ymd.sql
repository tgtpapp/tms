-- =====================================================================
-- Số lệnh theo mẫu, cách 1 (tick): thêm lựa chọn "Ngày 6 số năm đầu (YYMMDD)" → {yymmdd}.
-- Giữ nguyên lựa chọn cũ: "8" → {ngay} (DDMMYYYY), "6" → {ngay6} (DDMMYY).
-- Thay thế (create or replace) public.save_order_rule của 20261210090000; lệnh đã cấp không đổi số.
-- =====================================================================

create or replace function public.save_order_rule(p_che_do text, p_chon jsonb, p_mau text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_parts text[] := '{}';
  v_ngay text;
  v_gio text;
  v_bien int;
  v_tpl text;
  v_sample text;
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền cấu hình' using errcode = '42501';
  end if;
  if p_che_do not in ('chon', 'mau') then
    raise exception 'Kiểu cấu hình không hợp lệ' using errcode = '22023';
  end if;
  if p_che_do = 'chon' then
    p_chon := coalesce(p_chon, '{}'::jsonb);
    -- gio: 'hhmm' (0700) | 'hh' (07) | '' (không lấy). Giá trị true cũ = hhmm.
    v_gio := lower(coalesce(p_chon ->> 'gio', ''));
    if v_gio in ('true', 'hhmm') then v_parts := v_parts || '{gio}'::text;
    elsif v_gio = 'hh' then v_parts := v_parts || '{hh}'::text;
    elsif v_gio in ('', 'false') then null;
    else raise exception 'Kiểu giờ không hợp lệ' using errcode = '22023';
    end if;
    v_ngay := coalesce(p_chon ->> 'ngay', '');
    if v_ngay = '8' then v_parts := v_parts || '{ngay}'::text;
    elsif v_ngay = '6' then v_parts := v_parts || '{ngay6}'::text;
    elsif v_ngay = 'ymd' then v_parts := v_parts || '{yymmdd}'::text;
    elsif v_ngay <> '' then raise exception 'Kiểu ngày không hợp lệ' using errcode = '22023';
    end if;
    v_bien := coalesce((p_chon ->> 'bien')::int, 0);
    if v_bien < 0 or v_bien > 9 then raise exception 'Số chữ số biển xe: 0–9' using errcode = '22023'; end if;
    if v_bien > 0 then v_parts := v_parts || ('{bien' || v_bien || '}')::text; end if;
    if coalesce((p_chon ->> 'stt')::boolean, false) then v_parts := v_parts || '{stt}'::text; end if;
    if coalesce(array_length(v_parts, 1), 0) = 0 then raise exception 'Chọn ít nhất một thành phần số lệnh' using errcode = '22023'; end if;
    v_tpl := array_to_string(v_parts, '-') || '/LVC-{hau_to}';
  else
    v_tpl := trim(coalesce(p_mau, ''));
  end if;
  v_sample := app.check_order_rule(v_tpl);
  insert into public.tenant_settings (tenant_id, key, value) values
    (v_tid, 'lenh.che_do', to_jsonb(p_che_do)),
    (v_tid, 'lenh.chon', p_chon),
    (v_tid, 'lenh.mau', to_jsonb(v_tpl))
  on conflict (tenant_id, key) do update set value = excluded.value;
  return v_sample;
end;
$$;
