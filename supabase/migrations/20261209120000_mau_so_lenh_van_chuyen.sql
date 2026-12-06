-- =====================================================================
-- Quy tắc số lệnh vận chuyển theo từng nhà xe (mở, không khóa cứng).
-- - Cấu hình lưu 3 khóa: lenh.che_do ('chon' | 'mau'), lenh.chon (tick các thành phần), lenh.mau (mẫu cuối cùng).
-- - Mặc định (chưa lưu gì) = quy tắc cũ: {gio}-{ngay}-{bien3}/LVC-{hau_to}  (vd 0700-21112026-786/LVC-TGTP).
-- - Mẫu dùng các biến: {gio} HHMM · {ngay} DDMMYYYY · {ngay6} DDMMYY · {bien1}…{bien9} N số cuối biển xe ·
--   {stt} số thứ tự lệnh trong ngày (001…) · {hau_to} hậu tố công ty. Chữ và số khác giữ nguyên.
-- - Lệnh đã cấp giữ nguyên số (trigger chỉ chạy khi thêm lệnh mới). Trùng số → thêm ".2", ".3"… trước dấu "/".
-- =====================================================================

-- Mẫu → số lệnh (thay biến). Thiếu biển số thì bỏ dấu "-" thừa để ra đúng như quy tắc cũ.
create function app.render_order_no(p_tpl text, p_depart timestamptz, p_date date, p_digits text, p_stt int, p_suf text, p_tz text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v text := p_tpl;
  n int;
begin
  v := replace(v, '{gio}', to_char(p_depart at time zone p_tz, 'HH24MI'));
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

-- Trùng số: thêm ".n" trước dấu "/" đầu tiên (giống quy tắc cũ: 0700-21112026-786.2/LVC-TGTP)
create function app.order_no_suffix(p_base text, p_n int)
returns text
language sql immutable set search_path = ''
as $$
  select case when position('/' in p_base) > 0
              then left(p_base, position('/' in p_base) - 1) || '.' || p_n || substr(p_base, position('/' in p_base))
              else p_base || '.' || p_n end
$$;

-- Kiểm tra mẫu (chữ, số, - _ / . và khoảng trắng; biến đúng tên; có ít nhất một biến thay đổi theo chuyến)
create function app.check_order_rule(p_tpl text)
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
  v_rest := regexp_replace(p_tpl, '\{(gio|ngay|ngay6|stt|hau_to|bien[1-9])\}', '', 'g');
  if v_rest ~ '[{}]' then
    raise exception 'Biến không đúng: dùng {gio} {ngay} {ngay6} {bien1}…{bien9} {stt} {hau_to}' using errcode = '22023';
  end if;
  if p_tpl !~ '\{(gio|ngay|ngay6|stt|bien[1-9])\}' then
    raise exception 'Mẫu phải có ít nhất một biến đổi theo chuyến: {gio}, {ngay}, {bien3}, {stt}…' using errcode = '22023';
  end if;
  v_sample := app.render_order_no(p_tpl, '2026-11-21 07:00:00+07', date '2026-11-21', '0123456789', 1, 'TGTP', 'Asia/Ho_Chi_Minh');
  if v_sample is null or length(trim(v_sample)) = 0 then
    raise exception 'Mẫu số lệnh không tạo ra số hợp lệ' using errcode = '22023';
  end if;
  return v_sample;
end;
$$;

-- Trigger: đặt số lệnh mới theo mẫu của nhà xe (chỉ khi thêm lệnh mới)
-- Chỉ khi nhà xe đã lưu quy tắc riêng, trigger mới ghi đè order_no do save_transport_order truyền vào.
-- Hạn chế: biển số gõ tay (p_info.plate) chỉ có trong tham số của RPC nên trigger không thấy;
-- với quy tắc riêng có {bienN}, chuyến chưa xếp xe sẽ không có biển trong số.
create function app.transport_order_number()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tpl text;
  v_suf text;
  v_tz text := app.tenant_tz(new.tenant_id);
  t record;
  v_stt int;
  v_base text;
  v_no text;
  v_n int := 1;
begin
  -- Nhà xe chưa lưu quy tắc riêng: giữ nguyên cách đặt số của save_transport_order (kể cả biển gõ tay).
  if not exists (select 1 from public.tenant_settings where tenant_id = new.tenant_id and key = 'lenh.che_do') then
    return new;
  end if;
  select value #>> '{}' into v_tpl from public.tenant_settings where tenant_id = new.tenant_id and key = 'lenh.mau';
  v_tpl := coalesce(nullif(trim(v_tpl), ''), '{gio}-{ngay}-{bien3}/LVC-{hau_to}');
  select value #>> '{}' into v_suf from public.tenant_settings where tenant_id = new.tenant_id and key = 'lenh.hau_to';
  select tr.depart_at, tr.service_date, v.plate into t
  from public.trips tr left join public.vehicles v on v.tenant_id = tr.tenant_id and v.id = tr.vehicle_id
  where tr.tenant_id = new.tenant_id and tr.id = new.trip_id;
  if t.depart_at is null then raise exception 'Không tìm thấy chuyến để đặt số lệnh' using errcode = 'P0002'; end if;
  select count(*) + 1 into v_stt from public.transport_orders where tenant_id = new.tenant_id and valid_from = new.valid_from;
  v_base := app.render_order_no(v_tpl, t.depart_at, t.service_date, regexp_replace(coalesce(t.plate, ''), '\D', '', 'g'), v_stt, v_suf, v_tz);
  v_no := v_base;
  while exists (select 1 from public.transport_orders where tenant_id = new.tenant_id and order_no = v_no) loop
    v_n := v_n + 1;
    v_no := app.order_no_suffix(v_base, v_n);
  end loop;
  new.order_no := v_no;
  return new;
end;
$$;

create trigger transport_orders_so_lenh before insert on public.transport_orders
  for each row execute function app.transport_order_number();

-- Lưu quy tắc (Cấu hình → Lệnh vận chuyển). p_chon: {"gio": bool, "ngay": "8"|"6"|"", "bien": 0-9, "stt": bool}
create function public.save_order_rule(p_che_do text, p_chon jsonb, p_mau text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_parts text[] := '{}';
  v_ngay text;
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
    if coalesce((p_chon ->> 'gio')::boolean, false) then v_parts := v_parts || '{gio}'::text; end if;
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
revoke execute on function app.render_order_no(text, timestamptz, date, text, int, text, text), app.order_no_suffix(text, int),
  app.check_order_rule(text), app.transport_order_number() from public, anon, authenticated;
