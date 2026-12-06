-- =====================================================================
-- Số lệnh theo mẫu: thêm biến {hh} (giờ 2 số, vd 07) bên cạnh {gio} (HHMM, vd 0700).
-- Nhà xe chọn giờ HHMM hoặc HH trong mục Quy tắc số lệnh. Mặc định vẫn HHMM.
-- Migration này thay thế (create or replace) 3 hàm của 20261209120000; lệnh cũ không đổi số.
-- =====================================================================

create or replace function app.render_order_no(p_tpl text, p_depart timestamptz, p_date date, p_digits text, p_stt int, p_suf text, p_tz text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v text := p_tpl;
  n int;
begin
  v := replace(v, '{gio}', to_char(p_depart at time zone p_tz, 'HH24MI'));
  v := replace(v, '{hh}', to_char(p_depart at time zone p_tz, 'HH24'));
  v := replace(v, '{ngay}', to_char(p_date, 'DDMMYYYY'));
  v := replace(v, '{ngay6}', to_char(p_date, 'DDMMYY'));
  for n in 1..9 loop
    v := replace(v, '{bien' || n || '}', right(coalesce(p_digits, ''), n));
  end loop;
  v := replace(v, '{stt}', lpad(p_stt::text, 3, '0'));
  v := replace(v, '{hau_to}', coalesce(p_suf, ''));
  v := regexp_replace(v, '-+(/|$)', '\1', 'g');
  return v;
end;
$$;

create or replace function app.check_order_rule(p_tpl text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_rest text;
  v_sample text;
begin
  if p_tpl is null or length(trim(p_tpl)) = 0 or length(p_tpl) > 80 then
    raise exception 'Mẫu số lệnh: từ 1 đến 80 ký tự' using errcode = '22023';
  end if;
  if p_tpl !~ '^[A-Za-z0-9 _./{}-]+$' then
    raise exception 'Mẫu số lệnh chỉ dùng chữ, số, khoảng trắng và - _ / . ' using errcode = '22023';
  end if;
  v_rest := regexp_replace(p_tpl, '\{(gio|hh|ngay|ngay6|stt|hau_to|bien[1-9])\}', '', 'g');
  if v_rest ~ '[{}]' then
    raise exception 'Biến không đúng: dùng {gio} {hh} {ngay} {ngay6} {bien1}…{bien9} {stt} {hau_to}' using errcode = '22023';
  end if;
  if p_tpl !~ '\{(gio|hh|ngay|ngay6|stt|bien[1-9])\}' then
    raise exception 'Mẫu phải có ít nhất một biến đổi theo chuyến: {gio}, {hh}, {ngay}, {bien3}, {stt}…' using errcode = '22023';
  end if;
  v_sample := app.render_order_no(p_tpl, '2026-11-21 07:00:00+07', date '2026-11-21', '0123456789', 1, 'TGTP', 'Asia/Ho_Chi_Minh');
  if v_sample is null or length(trim(v_sample)) = 0 then
    raise exception 'Mẫu số lệnh không tạo ra số hợp lệ' using errcode = '22023';
  end if;
  return v_sample;
end;
$$;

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

revoke execute on function public.save_order_rule(text, jsonb, text) from public, anon;
grant execute on function public.save_order_rule(text, jsonb, text) to authenticated;
